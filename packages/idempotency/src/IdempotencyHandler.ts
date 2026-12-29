import type {
  JSONValue,
  MiddyLikeRequest,
} from '@aws-lambda-powertools/commons/types';
import { search } from '@aws-lambda-powertools/jmespath';
import type { Handler } from 'aws-lambda';
import {
  IdempotencyDurableStepName,
  IdempotencyRecordStatus,
  MAX_RETRIES,
} from './constants.js';
import { copyResponse } from './copyResponse.js';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyInconsistentStateError,
  type IdempotencyItemAlreadyExistsError,
  IdempotencyPersistenceLayerError,
  IdempotencyUnknownError,
} from './errors.js';
import type { IdempotencyConfig } from './IdempotencyConfig.js';
import { isMissingIdempotencyKey } from './isMissingIdempotencyKey.js';
import type { BasePersistenceLayer } from './persistence/BasePersistenceLayer.js';
import type { IdempotencyRecord } from './persistence/IdempotencyRecord.js';
import type { IdempotencyRecordIdentity } from './types/BasePersistenceLayer.js';
import type {
  AnyFunction,
  DurableStepContext,
  IdempotencyHandlerOptions,
} from './types/IdempotencyOptions.js';

/**
 * @internal
 *
 * Class that handles the idempotency lifecycle.
 *
 * This class is used under the hood by the Idempotency utility
 * and provides several methods that are called at different stages
 * to orchestrate the idempotency logic.
 */
export class IdempotencyHandler<Func extends AnyFunction> {
  /**
   * The arguments passed to the function.
   *
   * For example, if the function is `foo(a, b)`, then `functionArguments` will be `[a, b]`.
   * We need to keep track of the arguments so that we can pass them to the function when we call it.
   */
  readonly #functionArguments: unknown[];
  /**
   * The payload to be hashed.
   *
   * This is the argument that is used for the idempotency.
   */
  #functionPayloadToBeHashed: JSONValue;
  /**
   * The identity of the idempotency record, resolved from the payload before
   * the operation starts.
   *
   * It is passed to the persistence calls that follow, so they all target the
   * same record even if the wrapped function mutated the payload in the meantime.
   */
  #recordIdentity?: IdempotencyRecordIdentity;
  /**
   * The ARN of the durable execution being handled, if any.
   *
   * It is stored as the owner of the record, so that a later invocation of the same
   * execution can tell its own record apart from the record of another execution.
   */
  #durableExecutionArn?: string;
  /**
   * The durable context of the execution being handled, if any.
   *
   * The persistence calls made after the wrapped function settles run as durable
   * steps of this context, so that the execution is not suspended while they are in flight.
   */
  #durableContext?: DurableStepContext;
  /**
   * Reference to the function to be made idempotent.
   */
  readonly #functionToMakeIdempotent: AnyFunction;
  /**
   * Idempotency configuration options.
   */
  readonly #idempotencyConfig: IdempotencyConfig;
  /**
   * Key prefix resolved by the persistence store for this operation.
   */
  readonly #resolvedKeyPrefix: string;
  /**
   * Persistence layer used to store the idempotency records.
   */
  readonly #persistenceStore: BasePersistenceLayer;
  /**
   * The `this` context to be used when calling the function.
   *
   * When decorating a class method, this will be the instance of the class.
   */
  readonly #thisArg?: Handler;

  public constructor(options: IdempotencyHandlerOptions) {
    const {
      functionToMakeIdempotent,
      functionPayloadToBeHashed,
      idempotencyConfig,
      functionArguments,
      persistenceStore,
      keyPrefix,
      operationName,
      thisArg,
    } = options;
    this.#functionToMakeIdempotent = functionToMakeIdempotent;
    this.#functionPayloadToBeHashed = functionPayloadToBeHashed;
    this.#idempotencyConfig = idempotencyConfig;
    this.#functionArguments = functionArguments;
    this.#thisArg = thisArg;

    this.#persistenceStore = persistenceStore;

    this.#persistenceStore.configure({
      config: this.#idempotencyConfig,
      keyPrefix,
      functionName: operationName,
    });
    this.#resolvedKeyPrefix = this.#persistenceStore.idempotencyKeyPrefix;
  }

  /**
   * Takes an idempotency key and returns the idempotency record from the persistence layer.
   *
   * If a response hook is provided in the idempotency configuration, it will be called before returning the response.
   *
   * If the idempotency record is not COMPLETE, then it will throw an error based on the status of the record.
   *
   * The response is copied, so that a caller changing it does not change what the next
   * replay of the same record returns.
   *
   * @param idempotencyRecord The idempotency record stored in the persistence layer
   * @returns The result of the function if the idempotency record is in a terminal state
   */
  public determineResultFromIdempotencyRecord(
    idempotencyRecord: IdempotencyRecord
  ): JSONValue {
    if (idempotencyRecord.getStatus() === IdempotencyRecordStatus.EXPIRED) {
      throw new IdempotencyInconsistentStateError(
        'Item has expired during processing and may not longer be valid.'
      );
    }
    if (idempotencyRecord.getStatus() === IdempotencyRecordStatus.INPROGRESS) {
      if (
        idempotencyRecord.inProgressExpiryTimestamp &&
        idempotencyRecord.inProgressExpiryTimestamp < Date.now()
      ) {
        throw new IdempotencyInconsistentStateError(
          'Item is in progress but the in progress expiry timestamp has expired.'
        );
      }
      throw new IdempotencyAlreadyInProgressError(
        `There is already an execution in progress with idempotency key: ${idempotencyRecord.idempotencyKey}${
          idempotencyRecord.sortKey &&
          idempotencyRecord.sortKey !== idempotencyRecord.idempotencyKey
            ? ` and sort key: ${idempotencyRecord.sortKey}`
            : ''
        }`
      );
    }

    const response = copyResponse(idempotencyRecord.getResponse());

    // If a response hook is provided, call it to allow the user to modify the response
    if (this.#idempotencyConfig.responseHook) {
      return this.#idempotencyConfig.responseHook(response, idempotencyRecord);
    }

    return response;
  }

  /**
   * Execute the handler and return the result.
   *
   * If the handler fails, the idempotency record will be deleted.
   * If it succeeds, the idempotency record will be updated with the result.
   *
   * In a durable execution, the persistence call runs as a durable step. The wrapped
   * function can settle while one of its durable operations is still pending, for example
   * the losing side of a race against a timeout. The SDK would then suspend the
   * invocation while the persistence call is in flight, delaying the end of the
   * execution until that operation completes.
   *
   * @returns The result of the function execution
   */
  public async getFunctionResult(): Promise<ReturnType<Func>> {
    let result: ReturnType<Func>;
    try {
      result = await this.#functionToMakeIdempotent.apply(
        this.#thisArg,
        this.#functionArguments
      );
    } catch (error) {
      await this.#runAfterFunction(
        IdempotencyDurableStepName.DELETE_IN_PROGRESS,
        this.#deleteInProgressRecord
      );
      throw error;
    }
    await this.#runAfterFunction(IdempotencyDurableStepName.SAVE_SUCCESS, () =>
      this.#saveSuccessfulResult(result)
    );

    return result;
  }

  /**
   * Entry point to handle the idempotency logic.
   *
   * Before the handler is executed, we need to check if there is already an
   * execution in progress for the given idempotency key. If there is, we
   * need to determine its status and return the appropriate response or
   * throw an error.
   *
   * If there is no execution in progress, we need to save a record to the
   * idempotency store to indicate that an execution is in progress.
   *
   * In some rare cases, when the persistent state changes in small time
   * window, we might get an `IdempotencyInconsistentStateError`. In such
   * cases we can safely retry the handling a few times.
   */
  public async handle({
    isReplay,
    durableExecutionArn,
    durableContext,
  }: {
    isReplay?: boolean;
    durableExecutionArn?: string;
    durableContext?: DurableStepContext;
  } = {}): Promise<ReturnType<Func>> {
    this.#durableExecutionArn = durableExecutionArn;
    this.#durableContext = durableContext;
    // early return if we should skip idempotency completely
    if (this.shouldSkipIdempotency()) {
      return await this.#functionToMakeIdempotent.apply(
        this.#thisArg,
        this.#functionArguments
      );
    }

    let e: Error | undefined;
    for (let retryNo = 0; retryNo <= MAX_RETRIES; retryNo++) {
      try {
        const { isIdempotent, result } =
          await this.#saveInProgressOrReturnExistingResult({ isReplay });
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the stored result is the one the wrapped function returned
        if (isIdempotent) return result as ReturnType<Func>;

        return await this.getFunctionResult();
      } catch (error) {
        if (!(error instanceof Error))
          throw new IdempotencyUnknownError(
            'An unknown error occurred while processing the request.',
            { cause: error }
          );
        if (
          error.name === 'IdempotencyInconsistentStateError' &&
          retryNo < MAX_RETRIES
        ) {
          // Retry
          continue;
        }
        // Retries exhausted or other error
        e = error;
        break;
      }
    }
    throw e;
  }

  /**
   * Handle the idempotency operations needed after the handler has returned.
   *
   * When the handler returns successfully, we need to update the record in the
   * idempotency store to indicate that the execution has completed and
   * store its result.
   *
   * To avoid duplication of code, we expose this method so that it can be
   * called from the `after` phase of the Middy middleware.
   *
   * @param response The response returned by the handler.
   */
  public async handleMiddyAfter(response: unknown): Promise<void> {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Middy types the response as unknown, but it is the one the handler returned
    await this.#saveSuccessfulResult(response as ReturnType<Func>);
  }

  /**
   * Handle the idempotency operations needed after the handler has returned.
   *
   * Before the handler is executed, we need to check if there is already an
   * execution in progress for the given idempotency key. If there is, we
   * need to determine its status and return the appropriate response or
   * throw an error.
   *
   * If there is no execution in progress, we need to save a record to the
   * idempotency store to indicate that an execution is in progress.
   *
   * In some rare cases, when the persistent state changes in small time
   * window, we might get an `IdempotencyInconsistentStateError`. In such
   * cases we can safely retry the handling a few times.
   *
   * @param request The request object passed to the handler.
   * @param callback Callback function to cleanup pending middlewares when returning early.
   */
  public async handleMiddyBefore(
    request: MiddyLikeRequest,
    callback: (request: MiddyLikeRequest) => Promise<void>
  ): Promise<ReturnType<Func> | undefined> {
    for (let retryNo = 0; retryNo <= MAX_RETRIES; retryNo++) {
      try {
        const { isIdempotent, result } =
          await this.#saveInProgressOrReturnExistingResult();
        if (isIdempotent) {
          await callback(request);

          // biome-ignore lint/nursery/noUnsafeTypeAssertion: the stored result is the one the wrapped function returned
          return result as ReturnType<Func>;
        }
        break;
      } catch (error) {
        if (
          error instanceof Error &&
          error.name === 'IdempotencyInconsistentStateError' &&
          retryNo < MAX_RETRIES
        ) {
          // Retry
          continue;
        }
        // Retries exhausted or other error
        throw error;
      }
    }
  }

  /**
   * Handle the idempotency operations needed when an error is thrown in the handler.
   *
   * When an error is thrown in the handler, we need to delete the record from the
   * idempotency store.
   *
   * To avoid duplication of code, we expose this method so that it can be
   * called from the `onError` phase of the Middy middleware.
   */
  public async handleMiddyOnError(): Promise<void> {
    await this.#deleteInProgressRecord();
  }

  /**
   * Setter for the payload to be hashed to generate the idempotency key.
   *
   * This is useful if you want to use a different payload than the one
   * used to instantiate the `IdempotencyHandler`, for example when using
   * it within a Middy middleware.
   *
   * @param functionPayloadToBeHashed The payload to be hashed to generate the idempotency key
   */
  public setFunctionPayloadToBeHashed(
    functionPayloadToBeHashed: JSONValue
  ): void {
    this.#functionPayloadToBeHashed = functionPayloadToBeHashed;
  }

  /**
   * Avoid idempotency if the payload selected by the eventKeyJmesPath expression cannot
   * identify the request and throwOnNoIdempotencyKey is false.
   *
   * It uses the same predicate as the key generator, so that a selection that would be
   * hashed into a record shared by unrelated requests is skipped instead.
   */
  public shouldSkipIdempotency(): boolean {
    if (!this.#idempotencyConfig.isEnabled()) return true;

    if (
      this.#idempotencyConfig.eventKeyJmesPath !== '' &&
      !this.#idempotencyConfig.throwOnNoIdempotencyKey
    ) {
      const selection = search(
        this.#idempotencyConfig.eventKeyJmesPath,
        this.#functionPayloadToBeHashed,
        this.#idempotencyConfig.jmesPathOptions
      );

      return isMissingIdempotencyKey(selection);
    }

    return false;
  }

  /**
   * Restore this operation's key prefix on the persistence store.
   *
   * Operations sharing a store reconfigure its prefix on construction, so it
   * is re-applied immediately before each call that hashes a key.
   */
  readonly #applyKeyPrefix = (): void => {
    this.#persistenceStore.idempotencyKeyPrefix = this.#resolvedKeyPrefix;
  };

  /**
   * Run a persistence call made after the wrapped function settles.
   *
   * In a durable execution the call runs as a durable step without retries. The SDK
   * records a failed call as a failed step, and the original error is rethrown in place
   * of the error the SDK builds from it, so callers get the same error as outside a
   * durable execution.
   *
   * @param stepName The name of the durable step
   * @param persistenceCall The persistence call to run
   */
  readonly #runAfterFunction = async (
    stepName: string,
    persistenceCall: () => Promise<void>
  ): Promise<void> => {
    if (this.#durableContext === undefined) {
      return await persistenceCall();
    }
    let persistenceError: unknown;
    try {
      await this.#durableContext.step(
        stepName,
        async () => {
          try {
            await persistenceCall();
          } catch (error) {
            persistenceError = error;
            throw error;
          }
        },
        { retryStrategy: () => ({ shouldRetry: false }) }
      );
    } catch (error) {
      // A step replayed from its checkpoint fails without running the persistence call
      throw persistenceError ?? error;
    }
  };

  /**
   * Delete an in progress record from the idempotency store.
   *
   * This is called when the handler throws an error.
   */
  readonly #deleteInProgressRecord = async (): Promise<void> => {
    try {
      await this.#persistenceStore.deleteRecord(
        this.#functionPayloadToBeHashed,
        { identity: this.#recordIdentity, owner: this.#durableExecutionArn }
      );
    } catch (error) {
      if (this.#leaveRecordOfAnotherExecution(error)) return;
      throw new IdempotencyPersistenceLayerError(
        'Failed to delete record from idempotency store',
        { cause: error }
      );
    }
  };

  /**
   * Save an in progress record to the idempotency store or return an stored result.
   *
   * Before returning a result, we might neede to look up the idempotency record
   * and validate it to ensure that it is consistent with the payload to be hashed.
   */
  readonly #saveInProgressOrReturnExistingResult = async ({
    isReplay,
  }: {
    isReplay?: boolean;
  } = {}): Promise<{
    isIdempotent: boolean;
    result: JSONValue;
  }> => {
    const returnValue: {
      isIdempotent: boolean;
      result: JSONValue;
    } = {
      isIdempotent: false,
      result: undefined,
    };
    try {
      this.#applyKeyPrefix();
      // Resolve the identity before attempting acquisition so that it is also
      // available when the function runs without acquiring a record (replay).
      this.#recordIdentity = this.#persistenceStore.getRecordIdentity(
        this.#functionPayloadToBeHashed
      );
      await this.#persistenceStore.saveInProgress(
        this.#functionPayloadToBeHashed,
        // A durable execution can be suspended past the end of this invocation,
        // so the remaining time of the invocation is not its deadline.
        this.#durableExecutionArn === undefined
          ? this.#idempotencyConfig.lambdaContext?.getRemainingTimeInMillis()
          : undefined,
        {
          identity: this.#recordIdentity,
          owner: this.#durableExecutionArn,
        }
      );

      return returnValue;
    } catch (error) {
      if (!(error instanceof Error))
        throw new IdempotencyUnknownError(
          'An unknown error occurred while processing the request.',
          { cause: error }
        );
      if (error.name === 'IdempotencyItemAlreadyExistsError') {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: matched by name, as instanceof would miss errors from another copy of the package
        let idempotencyRecord = (error as IdempotencyItemAlreadyExistsError)
          .existingRecord;
        if (idempotencyRecord === undefined) {
          // If the error doesn't include the existing record, we need to fetch
          // it from the persistence layer. In doing so, we also call the processExistingRecord
          // method to validate the record and cache it in memory.
          this.#applyKeyPrefix();
          idempotencyRecord = await this.#getExistingRecord();
        } else {
          // If the error includes the existing record, we can use it to validate
          // the record being processed and cache it in memory.
          idempotencyRecord = this.#persistenceStore.processExistingRecord(
            idempotencyRecord,
            this.#functionPayloadToBeHashed
          );
        }

        if (
          idempotencyRecord === undefined ||
          this.#isOwnInProgressRecord(idempotencyRecord, isReplay)
        ) {
          return returnValue;
        }

        returnValue.isIdempotent = true;
        returnValue.result =
          this.determineResultFromIdempotencyRecord(idempotencyRecord);

        return returnValue;
      }
      throw new IdempotencyPersistenceLayerError(
        'Failed to save in progress record to idempotency store',
        { cause: error }
      );
    }
  };

  /**
   * Read the record that made the save of the in progress record fail.
   *
   * A record deleted between the save and the read leaves the two calls with
   * inconsistent results, which the retry of the caller resolves, rather than with
   * an error about a record that no longer exists.
   */
  readonly #getExistingRecord = async (): Promise<
    IdempotencyRecord | undefined
  > => {
    try {
      return await this.#persistenceStore.getRecord(
        this.#functionPayloadToBeHashed
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === 'IdempotencyItemNotFoundError'
      ) {
        throw new IdempotencyInconsistentStateError(
          'An existing idempotency record was deleted before we could fetch it.'
        );
      }
      throw error;
    }
  };

  /**
   * Whether an existing record is the in-progress record of the durable execution being
   * handled, in which case the execution resumes the function instead of being rejected.
   *
   * A record without an owner was written by a version that did not store owners, so during
   * a replay it is still treated as the record of the execution being replayed.
   *
   * @param idempotencyRecord The idempotency record stored in the persistence layer
   * @param isReplay Whether the durable execution is replaying
   */
  readonly #isOwnInProgressRecord = (
    idempotencyRecord: IdempotencyRecord,
    isReplay?: boolean
  ): boolean => {
    if (idempotencyRecord.getStatus() !== IdempotencyRecordStatus.INPROGRESS) {
      return false;
    }
    if (idempotencyRecord.owner === undefined) {
      return isReplay === true;
    }

    return idempotencyRecord.owner === this.#durableExecutionArn;
  };

  /**
   * Leave the record alone when a write made after the function ended was refused because
   * another durable execution took the record over after it expired.
   *
   * The work of this execution is already done, so it logs a warning and keeps its own
   * result or error. For any other error it returns `false`, and the caller handles it.
   *
   * @param error The error thrown by the persistence layer
   */
  readonly #leaveRecordOfAnotherExecution = (error: unknown): boolean => {
    if (
      this.#durableExecutionArn === undefined ||
      !(error instanceof Error) ||
      error.name !== 'IdempotencyItemAlreadyExistsError'
    ) {
      return false;
    }
    console.warn(
      'The idempotency record expired while this durable execution was running and now belongs to another durable execution, so it was left unchanged. Set expiresAfterSeconds to at least the execution timeout.'
    );

    return true;
  };

  /**
   * Save a successful result to the idempotency store.
   *
   * This is called when the handler returns successfully.
   *
   * @param result The result returned by the handler.
   */
  readonly #saveSuccessfulResult = async (
    result: ReturnType<Func>
  ): Promise<void> => {
    try {
      await this.#persistenceStore.saveSuccess(
        this.#functionPayloadToBeHashed,
        result,
        { identity: this.#recordIdentity, owner: this.#durableExecutionArn }
      );
    } catch (error) {
      if (this.#leaveRecordOfAnotherExecution(error)) return;
      throw new IdempotencyPersistenceLayerError(
        'Failed to update success record to idempotency store',
        { cause: error }
      );
    }
  };
}
