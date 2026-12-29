import type { IdempotencyConfig } from '../IdempotencyConfig.js';
import type { IdempotencyRecord } from '../persistence/IdempotencyRecord.js';

/**
 * Options for configuring a persistence layer.
 *
 * @property config - The idempotency configuration
 * @property functionName - The name of the function, used as part of the idempotency key
 * @property keyPrefix - The prefix of the idempotency key, instead of the default one based on the name of the Lambda function
 */
type BasePersistenceLayerOptions = {
  config: IdempotencyConfig;
  functionName?: string;
  keyPrefix?: string;
};

/**
 * The idempotency key and payload hash that identify the record of an operation.
 *
 * It is resolved from the payload before the operation starts, so completion and cleanup
 * target the same record even if the payload is mutated while the operation runs.
 */
type IdempotencyRecordIdentity = Pick<
  IdempotencyRecord,
  'idempotencyKey' | 'payloadHash'
>;

/**
 * Options accepted by the persistence operations that write or delete a record.
 *
 * @property identity - the record identity resolved before the operation started; when provided it is used instead of hashing the payload again
 * @property owner - the ARN of the durable execution that owns the record; when provided it is stored with the record and no in-progress expiry is required
 */
type PersistenceOperationOptions = {
  identity?: IdempotencyRecordIdentity;
  owner?: string;
};

/**
 * Interface for the persistence layers that store idempotency records.
 */
interface BasePersistenceLayerInterface {
  configure(options?: BasePersistenceLayerOptions): void;
  isPayloadValidationEnabled(): boolean;
  saveInProgress(
    data: unknown,
    remainingTimeInMillis?: number,
    options?: PersistenceOperationOptions
  ): Promise<void>;
  saveSuccess(
    data: unknown,
    result: unknown,
    options?: PersistenceOperationOptions
  ): Promise<void>;
  deleteRecord(
    data: unknown,
    options?: PersistenceOperationOptions
  ): Promise<void>;
  getRecord(data: unknown): Promise<IdempotencyRecord | undefined>;
}

/**
 * Base attributes used by the persistence layer i.e. DynamoDB, Redis, etc.
 *
 * @interface
 * @property {string} [expiryAttr] - The attribute name for expiry timestamp. Defaults to 'expiration'.
 * @property {string} [inProgressExpiryAttr] - The attribute name for in-progress expiry timestamp. Defaults to 'in_progress_expiration'.
 * @property {string} [statusAttr] - The attribute name for status. Defaults to 'status'.
 * @property {string} [dataAttr] - The attribute name for response data. Defaults to 'data'.
 * @property {string} [validationKeyAttr] - The attribute name for hashed representation of the parts of the event used for validation. Defaults to 'validation'.
 * @property {string} [ownerAttr] - The attribute name for the ARN of the durable execution that owns the record. Defaults to 'owner'.
 */
interface BasePersistenceAttributes {
  expiryAttr?: string;
  inProgressExpiryAttr?: string;
  statusAttr?: string;
  dataAttr?: string;
  validationKeyAttr?: string;
  ownerAttr?: string;
}

export type {
  BasePersistenceAttributes,
  BasePersistenceLayerInterface,
  BasePersistenceLayerOptions,
  IdempotencyRecordIdentity,
  PersistenceOperationOptions,
};
