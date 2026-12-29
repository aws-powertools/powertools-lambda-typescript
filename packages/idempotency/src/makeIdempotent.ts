import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import type { Context, Handler } from 'aws-lambda';
import { IdempotencyConfig } from './IdempotencyConfig.js';
import { IdempotencyHandler } from './IdempotencyHandler.js';
import type {
  AnyFunction,
  DurableStepContext,
  IdempotencyLambdaHandlerOptions,
  ItempotentFunctionOptions,
} from './types/IdempotencyOptions.js';

const isContext = (arg: unknown): arg is Context => {
  return (
    arg !== undefined &&
    arg !== null &&
    typeof arg === 'object' &&
    'getRemainingTimeInMillis' in arg &&
    typeof arg.getRemainingTimeInMillis === 'function'
  );
};

const isDurableContext = (arg: unknown): arg is DurableStepContext => {
  return (
    arg !== undefined &&
    arg !== null &&
    typeof arg === 'object' &&
    'step' in arg &&
    typeof arg.step === 'function'
  );
};

const isFnHandler = (
  fn: AnyFunction,
  args: Parameters<AnyFunction>
): fn is Handler => {
  // get arguments of function
  return (
    fn !== undefined &&
    fn !== null &&
    typeof fn === 'function' &&
    (isContext(args[1]) || isDurableContext(args[1]))
  );
};

const isOptionsWithDataIndexArgument = (
  options: unknown
): options is IdempotencyLambdaHandlerOptions & {
  dataIndexArgument: number;
} => {
  return (
    options !== undefined &&
    options !== null &&
    typeof options === 'object' &&
    'dataIndexArgument' in options
  );
};

/**
 * Function wrapper to make any function idempotent.
 *
 * The `makeIdempotent` function is a higher-order function that takes another function and returns a new version of that function with idempotency behavior.
 * This means that if the function is called multiple times with the same input, it will return the same result without re-executing the original function logic.
 *
 * By default, the entire first argument is hashed to create the idempotency key. You can customize this behavior:
 * - Use {@link IdempotencyConfig.eventKeyJmesPath | `eventKeyJmesPath`} to hash only a subset of the payload
 * - Use {@link ItempotentFunctionOptions | `ItempotentFunctionOptions`}`.dataIndexArgument` to hash a different function argument
 *
 * A function is treated as a Lambda handler, and its context registered on the configuration,
 * only when `dataIndexArgument` is not set: setting it declares an arbitrary function whose
 * other arguments are ordinary data, so register the Lambda context yourself with
 * {@link IdempotencyConfig.registerLambdaContext | `registerLambdaContext()`}.
 *
 * **Using a subset of the payload**
 *
 * @example
 * ```typescript
 * import { makeIdempotent, IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
 * import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
 *
 * const processRecord = (record: Record<string, unknown>): unknown => {
 *   // your processing logic
 *   return result;
 * };
 *
 * const processIdempotently = makeIdempotent(processRecord, {
 *   persistenceStore: new DynamoDBPersistenceLayer({ tableName: 'idempotency-table' }),
 *   config: new IdempotencyConfig({
 *     eventKeyJmesPath: 'transactionId', // hash only this field as idempotency key
 *   }),
 * });
 *
 * export const handler = async (event: { records: Record<string, unknown>[] }) => {
 *  for (const record of event.records) {
 *    // use the idempotent function
 *    const result = await processIdempotently(record);
 *    // ... do something with the result
 *   }
 * };
 *```
 *
 * **Using a different function argument (useful for multi-parameter functions)**
 *
 * @example
 * ```typescript
 * import { makeIdempotent } from '@aws-lambda-powertools/idempotency';
 * import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
 *
 * const processRecord = (userId: string, record: Record<string, unknown>): unknown => {
 *   // your processing logic
 *   return result;
 * };
 *
 * const processIdempotently = makeIdempotent(processRecord, {
 *   persistenceStore: new DynamoDBPersistenceLayer({ tableName: 'idempotency-table' }),
 *   dataIndexArgument: 1, // hash the record (second argument) instead of the userId (first)
 * });
 *
 * export const handler = async (event: { records: Record<string,unknown>[]; userId: string }) => {
 *  for (const record of event.records) {
 *    const userId = event.userId;
 *    // use the idempotent function
 *    const result = await processIdempotently(userId, record);
 *    // ... do something with the result
 *   }
 * };
 * ```
 *
 * @param fn - the function to make idempotent
 * @param options - the options to configure the idempotency behavior
 */
function makeIdempotent<Func extends AnyFunction>(
  fn: Func,
  options: ItempotentFunctionOptions<Parameters<Func>>
): (...args: Parameters<Func>) => ReturnType<Func> {
  const { persistenceStore, config, keyPrefix } = options;
  const idempotencyConfig = config ?? new IdempotencyConfig({});

  if (!idempotencyConfig.isEnabled()) return fn;

  // `operationName` is only part of the options of a function that is not a handler
  const operationName =
    'operationName' in options
      ? options.operationName?.trim() || undefined
      : undefined;

  return function (this: Handler, ...args: Parameters<Func>): ReturnType<Func> {
    const dataIndexArgument = isOptionsWithDataIndexArgument(options)
      ? options.dataIndexArgument
      : undefined;
    const isHandler = dataIndexArgument === undefined && isFnHandler(fn, args);
    // The durable flags are read only from a context that the durable execution SDK
    // provides, so that ordinary function arguments cannot alter the replay behavior
    const durableContext = isDurableContext(args[1]) ? args[1] : undefined;

    if (isHandler) {
      // If it's a durable context, retrieve the lambdaContext property
      // Otherwise use the context
      idempotencyConfig.registerLambdaContext(
        durableContext?.lambdaContext ?? args[1]
      );
    }
    const functionPayloadToBeHashed: JSONValue = args[dataIndexArgument ?? 0];

    const isReplay = durableContext?.durableExecutionMode === 'ReplayMode';
    const durableExecutionArn =
      durableContext?.executionContext?.durableExecutionArn;

    const result = new IdempotencyHandler({
      functionToMakeIdempotent: fn,
      idempotencyConfig: idempotencyConfig,
      persistenceStore: persistenceStore,
      keyPrefix: keyPrefix,
      // Handler records keep the prefix of the Lambda function alone, so that the
      // records written by earlier versions remain valid
      operationName: isHandler ? undefined : operationName,
      functionArguments: args,
      functionPayloadToBeHashed,
      thisArg: this,
    }).handle({
      isReplay,
      durableExecutionArn,
      // Only a durable execution runs its persistence calls as durable steps
      durableContext:
        durableExecutionArn === undefined ? undefined : durableContext,
    });

    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the public signature keeps the return type of the wrapped function, but the result is always a promise
    return result as ReturnType<Func>;
  };
}

export { makeIdempotent };
