import { createHash, type Hash } from 'node:crypto';
import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { getStringFromEnv } from '@aws-lambda-powertools/commons/utils/env';
import { LRUCache } from '@aws-lambda-powertools/commons/utils/lru-cache';
import { search } from '@aws-lambda-powertools/jmespath';
import type { JMESPathParsingOptions } from '@aws-lambda-powertools/jmespath/types';
import { IdempotencyRecordStatus } from '../constants.js';
import { copyResponse } from '../copyResponse.js';
import { deepSort } from '../deepSort.js';
import {
  IdempotencyItemAlreadyExistsError,
  IdempotencyKeyError,
  IdempotencyValidationError,
} from '../errors.js';
import type { IdempotencyConfig } from '../IdempotencyConfig.js';
import { isMissingIdempotencyKey } from '../isMissingIdempotencyKey.js';
import type {
  BasePersistenceLayerInterface,
  BasePersistenceLayerOptions,
  IdempotencyRecordIdentity,
  PersistenceOperationOptions,
} from '../types/BasePersistenceLayer.js';
import { IdempotencyRecord } from './IdempotencyRecord.js';

/**
 * Base class for all persistence layers. This class provides the basic functionality for
 * saving, retrieving, and deleting idempotency records. It also provides the ability to
 * configure the persistence layer from the idempotency config.
 * @class
 */
abstract class BasePersistenceLayer implements BasePersistenceLayerInterface {
  public idempotencyKeyPrefix: string;
  private cache?: LRUCache<string, IdempotencyRecord>;
  private configured = false;
  private eventKeyJmesPath?: string;
  protected expiresAfterSeconds: number = 60 * 60; // 1 hour default
  private hashFunction = 'md5';
  private payloadValidationEnabled = false;
  private throwOnNoIdempotencyKey = false;
  private useLocalCache = false;
  private validationKeyJmesPath?: string;
  #jmesPathOptions?: JMESPathParsingOptions;
  #maxLocalCacheSize?: number;
  #configMismatchWarned = false;
  /**
   * Base value for the idempotency key prefix, snapshotted at construction
   * time so that {@link configure | `configure()`} - which runs on every
   * invocation - can recompute the prefix deterministically instead of
   * appending to an already-mutated value.
   */
  readonly #keyPrefixBase: string;

  public constructor() {
    this.#keyPrefixBase = getStringFromEnv({
      key: 'AWS_LAMBDA_FUNCTION_NAME',
      defaultValue: '',
    });
    this.idempotencyKeyPrefix = this.#keyPrefixBase;
  }

  /**
   * Initialize the base persistence layer from the configuration settings
   *
   * @param {BasePersistenceLayerConfigureOptions} options - configuration object for the persistence layer
   */
  public configure(options: BasePersistenceLayerOptions): void {
    const { config: idempotencyConfig, keyPrefix, functionName } = options;

    if (keyPrefix?.trim()) {
      this.idempotencyKeyPrefix = keyPrefix.trim();
    } else if (functionName?.trim()) {
      this.idempotencyKeyPrefix = `${this.#keyPrefixBase}.${functionName.trim()}`;
    } else {
      this.idempotencyKeyPrefix = this.#keyPrefixBase;
    }

    // Prevent reconfiguration
    if (this.configured) {
      this.#warnIfConfigMismatch(idempotencyConfig);
      return;
    }
    this.configured = true;

    this.eventKeyJmesPath = idempotencyConfig?.eventKeyJmesPath;
    this.validationKeyJmesPath = idempotencyConfig?.payloadValidationJmesPath;
    this.#jmesPathOptions = idempotencyConfig.jmesPathOptions;
    this.payloadValidationEnabled =
      this.validationKeyJmesPath !== undefined || false;
    this.throwOnNoIdempotencyKey =
      idempotencyConfig?.throwOnNoIdempotencyKey || false;
    this.eventKeyJmesPath = idempotencyConfig.eventKeyJmesPath;
    this.expiresAfterSeconds = idempotencyConfig.expiresAfterSeconds; // 1 hour default
    this.useLocalCache = idempotencyConfig.useLocalCache;
    this.#maxLocalCacheSize = idempotencyConfig.maxLocalCacheSize;
    if (this.useLocalCache) {
      this.cache = new LRUCache({
        maxSize: idempotencyConfig.maxLocalCacheSize,
      });
    }
    this.hashFunction = idempotencyConfig.hashFunction;
  }

  /**
   * Warn the customer - once per persistence layer instance - when an already
   * configured persistence layer is passed an idempotency configuration that
   * materially differs from the one it was configured with.
   *
   * A persistence layer is configured only once (see {@link configure | `configure()`}),
   * so when the same instance is shared across multiple idempotent operations
   * that use different settings, all but the first configuration are silently
   * ignored. This can lead to subtle bugs, e.g. an `eventKeyJmesPath` that
   * doesn't match the payload of the second operation.
   *
   * The comparison is intentionally cheap: strict equality on the scalar
   * settings that {@link configure | `configure()`} snapshots, plus a
   * constructor identity check for the custom JMESPath functions, whose
   * behavior is entirely determined by their prototype chain.
   *
   * @param config - the incoming idempotency configuration that is being ignored
   */
  #warnIfConfigMismatch(config: IdempotencyConfig): void {
    if (this.#configMismatchWarned) return;

    const mismatchedSettings: string[] = [];
    if (config.eventKeyJmesPath !== this.eventKeyJmesPath) {
      mismatchedSettings.push('eventKeyJmesPath');
    }
    if (config.payloadValidationJmesPath !== this.validationKeyJmesPath) {
      mismatchedSettings.push('payloadValidationJmesPath');
    }
    if (config.throwOnNoIdempotencyKey !== this.throwOnNoIdempotencyKey) {
      mismatchedSettings.push('throwOnNoIdempotencyKey');
    }
    if (config.expiresAfterSeconds !== this.expiresAfterSeconds) {
      mismatchedSettings.push('expiresAfterSeconds');
    }
    if (config.useLocalCache !== this.useLocalCache) {
      mismatchedSettings.push('useLocalCache');
    }
    if (config.maxLocalCacheSize !== this.#maxLocalCacheSize) {
      mismatchedSettings.push('maxLocalCacheSize');
    }
    if (config.hashFunction !== this.hashFunction) {
      mismatchedSettings.push('hashFunction');
    }
    if (
      config.jmesPathOptions?.customFunctions?.constructor !==
      this.#jmesPathOptions?.customFunctions?.constructor
    ) {
      mismatchedSettings.push('jmesPathOptions');
    }

    if (mismatchedSettings.length === 0) return;

    this.#configMismatchWarned = true;
    console.warn(
      `This persistence layer is already configured with a different idempotency configuration; the new configuration is ignored (${mismatchedSettings.join(
        ', '
      )}). If your idempotent operations require different configurations, use a separate persistence layer instance for each one.`
    );
  }

  /**
   * Deletes a record from the persistence store for the persistence key generated from the data passed in.
   *
   * Nothing is deleted when `data` has no idempotency key, see
   * {@link BasePersistenceLayer.getHashedIdempotencyKey | `getHashedIdempotencyKey()`}.
   *
   * @param data - the data payload that will be hashed to create the hash portion of the idempotency key
   * @param options - operation options; when `options.identity` is provided its key is used instead of hashing `data` again, so the record is deleted even if `data` was mutated after the identity was resolved by {@link BasePersistenceLayer.getRecordIdentity | `getRecordIdentity()`}; when `options.owner` is provided the persistence layer can leave the record of another owner in place
   */
  public async deleteRecord(
    data: JSONValue,
    options?: PersistenceOperationOptions
  ): Promise<void> {
    const idempotencyKey =
      options?.identity?.idempotencyKey ?? this.getHashedIdempotencyKey(data);
    if (idempotencyKey === undefined) return;

    const idempotencyRecord = new IdempotencyRecord({
      idempotencyKey,
      status: IdempotencyRecordStatus.EXPIRED,
      owner: options?.owner,
    });

    await this._deleteRecord(idempotencyRecord);

    this.deleteFromCache(idempotencyRecord.idempotencyKey);
  }

  /**
   * Retrieve the number of seconds that records will be kept in the persistence store
   */
  public getExpiresAfterSeconds(): number {
    return this.expiresAfterSeconds;
  }

  /**
   * Resolves the idempotency key and payload hash that identify the record for the provided data.
   *
   * Call it before the operation starts and pass the result to {@link BasePersistenceLayer.saveInProgress | `saveInProgress()`},
   * {@link BasePersistenceLayer.saveSuccess | `saveSuccess()`}, and {@link BasePersistenceLayer.deleteRecord | `deleteRecord()`},
   * so they all target the same record even if `data` is mutated while the operation runs.
   *
   * It is `undefined` when `data` has no idempotency key, see
   * {@link BasePersistenceLayer.getHashedIdempotencyKey | `getHashedIdempotencyKey()`}.
   *
   * @param data - the data payload that will be hashed to create the hash portion of the idempotency key
   */
  public getRecordIdentity(
    data: JSONValue
  ): IdempotencyRecordIdentity | undefined {
    const idempotencyKey = this.getHashedIdempotencyKey(data);
    if (idempotencyKey === undefined) return undefined;

    return {
      idempotencyKey,
      payloadHash: this.getHashedPayload(data),
    };
  }

  /**
   * Retrieves idempotency key for the provided data and fetches data for that key from the persistence store
   *
   * Nothing is fetched when `data` has no idempotency key, see
   * {@link BasePersistenceLayer.getHashedIdempotencyKey | `getHashedIdempotencyKey()`}.
   *
   * @param data - the data payload that will be hashed to create the hash portion of the idempotency key
   */
  public async getRecord(
    data: JSONValue
  ): Promise<IdempotencyRecord | undefined> {
    const idempotencyKey = this.getHashedIdempotencyKey(data);
    if (idempotencyKey === undefined) return undefined;

    const cachedRecord = this.getFromCache(idempotencyKey);
    if (cachedRecord) {
      this.validatePayload(data, cachedRecord);

      return cachedRecord;
    }

    const record = await this._getRecord(idempotencyKey);
    this.processExistingRecord(record, data);

    return record;
  }

  /**
   * Check whether payload validation is enabled or not
   */
  public isPayloadValidationEnabled(): boolean {
    return this.payloadValidationEnabled;
  }

  /**
   * Validates an existing record against the data payload being processed.
   * If the payload does not match the stored record, an `IdempotencyValidationError` error is thrown.
   *
   * Whenever a record is retrieved from the persistence layer, it should be validated against the data payload
   * being processed. This is to ensure that the data payload being processed is the same as the one that was
   * used to create the record in the first place.
   *
   * The record is also saved to the local cache if local caching is enabled.
   *
   * @param storedDataRecord - the stored record to validate against
   * @param processedData - the data payload being processed and to be validated against the stored record
   */
  public processExistingRecord(
    storedDataRecord: IdempotencyRecord,
    processedData: JSONValue | IdempotencyRecord
  ): IdempotencyRecord {
    this.validatePayload(processedData, storedDataRecord);
    this.saveToCache(storedDataRecord);

    return storedDataRecord;
  }

  /**
   * Saves a record indicating that the function's execution is currently in progress
   *
   * Nothing is saved when `data` has no idempotency key, see
   * {@link BasePersistenceLayer.getHashedIdempotencyKey | `getHashedIdempotencyKey()`}.
   *
   * @param data - the data payload that will be hashed to create the hash portion of the idempotency key
   * @param remainingTimeInMillis - the remaining time left in the lambda execution context
   * @param options - operation options; when `options.identity` is provided it is used instead of hashing `data` again, see {@link BasePersistenceLayer.getRecordIdentity | `getRecordIdentity()`}; when `options.owner` is provided it is stored with the record
   */
  public async saveInProgress(
    data: JSONValue,
    remainingTimeInMillis?: number,
    options?: PersistenceOperationOptions
  ): Promise<void> {
    const identity = options?.identity ?? this.getRecordIdentity(data);
    if (identity === undefined) return;

    const { idempotencyKey, payloadHash } = identity;
    const idempotencyRecord = new IdempotencyRecord({
      idempotencyKey,
      status: IdempotencyRecordStatus.INPROGRESS,
      expiryTimestamp: this.getExpiryTimestamp(),
      payloadHash,
      owner: options?.owner,
    });

    if (remainingTimeInMillis !== undefined) {
      idempotencyRecord.inProgressExpiryTimestamp =
        Date.now() + remainingTimeInMillis;
    } else if (options?.owner === undefined) {
      // Durable executions span several invocations, so their records have no
      // in-progress expiry and are guarded by their owner instead.
      console.warn(
        'Could not determine remaining time left. Did you call registerLambdaContext on IdempotencyConfig?'
      );
    }

    const cachedRecord = this.getFromCache(idempotencyRecord.idempotencyKey);
    if (cachedRecord) {
      throw new IdempotencyItemAlreadyExistsError(
        `Failed to put record for already existing idempotency key: ${idempotencyRecord.idempotencyKey}`,
        cachedRecord
      );
    }

    await this._putRecord(idempotencyRecord);
  }

  /**
   * Saves a record of the function completing successfully. This will create a record with a COMPLETED status
   * and will save the result of the completed function in the idempotency record.
   *
   * Nothing is saved when `data` has no idempotency key, see
   * {@link BasePersistenceLayer.getHashedIdempotencyKey | `getHashedIdempotencyKey()`}.
   *
   * @param data - the data payload that will be hashed to create the hash portion of the idempotency key
   * @param result - the result of the successfully completed function
   * @param options - operation options; when `options.identity` is provided its key and payload hash are used instead of hashing `data` again, so the in-progress record is completed even if `data` was mutated after the identity was resolved by {@link BasePersistenceLayer.getRecordIdentity | `getRecordIdentity()`}; when `options.owner` is provided it is kept on the completed record
   */
  public async saveSuccess(
    data: JSONValue,
    result: JSONValue,
    options?: PersistenceOperationOptions
  ): Promise<void> {
    const identity = options?.identity ?? this.getRecordIdentity(data);
    if (identity === undefined) return;

    const { idempotencyKey, payloadHash } = identity;
    const idempotencyRecord = new IdempotencyRecord({
      idempotencyKey,
      status: IdempotencyRecordStatus.COMPLETED,
      expiryTimestamp: this.getExpiryTimestamp(),
      responseData: result,
      payloadHash,
      owner: options?.owner,
    });

    await this._updateRecord(idempotencyRecord);

    this.saveToCache(idempotencyRecord);
  }

  protected abstract _deleteRecord(record: IdempotencyRecord): Promise<void>;

  protected abstract _getRecord(
    idempotencyKey: string
  ): Promise<IdempotencyRecord>;

  protected abstract _putRecord(record: IdempotencyRecord): Promise<void>;

  protected abstract _updateRecord(record: IdempotencyRecord): Promise<void>;

  private deleteFromCache(idempotencyKey: string): void {
    if (!this.useLocalCache) return;
    // Delete from local cache if it exists
    /* v8 ignore else -- @preserve */
    if (this.cache?.has(idempotencyKey)) {
      this.cache?.remove(idempotencyKey);
    }
  }

  /**
   * Generates a hash of the data and returns the digest of that hash
   *
   * @param data the data payload that will generate the hash
   * @returns the digest of the generated hash
   */
  private generateHash(data: string): string {
    const hash: Hash = createHash(this.hashFunction);
    hash.update(data);

    return hash.digest('base64');
  }

  /**
   * Creates the expiry timestamp for the idempotency record
   *
   * The timestamp is truncated to the second it falls in, so that a record never
   * outlives the configured expiry.
   */
  private getExpiryTimestamp(): number {
    const currentTime: number = Date.now() / 1000;

    return Math.trunc(currentTime + this.expiresAfterSeconds);
  }

  private getFromCache(idempotencyKey: string): IdempotencyRecord | undefined {
    if (!this.useLocalCache) return undefined;
    const cachedRecord = this.cache?.get(idempotencyKey);
    if (cachedRecord) {
      // if record is not expired, return it
      if (!cachedRecord.isExpired()) return cachedRecord;
      // if record is expired, delete it from cache
      this.deleteFromCache(idempotencyKey);
    }
  }

  /**
   * Generates the idempotency key used to identify records in the persistence store.
   *
   * When an `eventKeyJmesPath` expression selects no value to identify the request, the
   * request is not idempotent and there is no key to operate on: an {@link IdempotencyKeyError | `IdempotencyKeyError`}
   * is thrown if a key is required, otherwise the key is `undefined` and the persistence
   * operations are skipped. A payload that carries no key of its own is still hashed, so
   * that requests without a key expression keep sharing one record.
   *
   * @param data the data payload that will be hashed to create the hash portion of the idempotency key
   */
  protected getHashedIdempotencyKey(data: JSONValue): string | undefined {
    const selection = this.eventKeyJmesPath
      ? search(this.eventKeyJmesPath, data, this.#jmesPathOptions)
      : data;
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a JMESPath expression evaluated on JSON data selects JSON data
    const payload = selection as JSONValue;

    if (isMissingIdempotencyKey(payload)) {
      if (this.throwOnNoIdempotencyKey) {
        throw new IdempotencyKeyError(
          'No data found to create a hashed idempotency_key'
        );
      }
      console.warn(
        `No value found for idempotency_key. jmespath: ${this.eventKeyJmesPath}`
      );
      if (this.eventKeyJmesPath) return undefined;
    }

    return `${this.idempotencyKeyPrefix}#${this.generateHash(
      JSON.stringify(deepSort(payload))
    )}`;
  }

  /**
   * Extract payload using validation key jmespath and return a hashed representation
   *
   * @param data payload
   */
  private getHashedPayload(data: JSONValue): string {
    if (this.isPayloadValidationEnabled() && this.validationKeyJmesPath) {
      const selection = search(
        this.validationKeyJmesPath,
        data,
        this.#jmesPathOptions
      );
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: a JMESPath expression evaluated on JSON data selects JSON data
      const payload = selection as JSONValue;

      return this.generateHash(JSON.stringify(deepSort(payload)));
    }

    return '';
  }

  /**
   * Save record to local cache except for when status is `INPROGRESS`.
   *
   * Records with `INPROGRESS` status are not cached because we have no way to
   * reflect updates that might happen to the record outside the execution
   * context of the function.
   *
   * The cache keeps a copy of the response, so that the caller that ran the function
   * cannot change what the replays of other callers return.
   *
   * @param record - record to save
   */
  private saveToCache(record: IdempotencyRecord): void {
    if (!this.useLocalCache) return;
    if (record.getStatus() === IdempotencyRecordStatus.INPROGRESS) return;
    record.responseData = copyResponse(record.responseData);
    this.cache?.add(record.sortKey ?? record.idempotencyKey, record);
  }

  /**
   * Validates the payload against the stored record. If the payload does not match the stored record,
   * an `IdempotencyValidationError` error is thrown.
   *
   * @param data - The data payload to validate against the stored record
   * @param storedDataRecord - The stored record to validate against
   */
  private validatePayload(
    data: JSONValue | IdempotencyRecord,
    storedDataRecord: IdempotencyRecord
  ): void {
    if (this.payloadValidationEnabled) {
      const hashedPayload =
        data instanceof IdempotencyRecord
          ? data.payloadHash
          : this.getHashedPayload(data);
      if (hashedPayload !== storedDataRecord.payloadHash) {
        throw new IdempotencyValidationError(
          'Payload does not match stored record for this event key',
          storedDataRecord
        );
      }
    }
  }
}

export { BasePersistenceLayer };
