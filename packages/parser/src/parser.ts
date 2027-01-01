import type { StandardSchemaV1 } from '@standard-schema/spec';
import { ParseError } from './errors.js';
import type {
  ArrayEnvelope,
  DynamoDBArrayEnvelope,
  DynamoDBStreamEnvelopeResponse,
  Envelope,
  KafkaArrayEnvelope,
} from './types/index.js';
import type { InferOutput, ParsedResult } from './types/parser.js';

/**
 * A schema that also exposes a synchronous entry point of its own, like Zod's `safeParse`.
 */
type SyncValidator = {
  safeParse: (data: unknown) => unknown;
};

/**
 * The class name of the error Zod throws when a schema can only be validated asynchronously.
 */
const ASYNC_VALIDATION_ERROR_NAME = '$ZodAsyncError';

/**
 * Checks whether the schema exposes a synchronous entry point of its own.
 *
 * @param schema - the schema to check
 */
const isSyncValidator = (
  schema: StandardSchemaV1
): schema is StandardSchemaV1 & SyncValidator =>
  'safeParse' in schema && typeof schema.safeParse === 'function';

/**
 * Builds the error to throw when validating a schema returned a `Promise`.
 *
 * Validators like Zod catch an error thrown by the schema's own code, such as a `transform`, and
 * retry asynchronously, so the promise hides the error instead of letting it through. Validating
 * once more through the validator's own synchronous entry point brings the error back, and it
 * becomes the cause of a `ParseError`, exactly like an error thrown while validating synchronously.
 * A genuinely asynchronous schema has no such error to recover: it only reports that it cannot
 * validate synchronously, and gets an error saying so.
 *
 * The promise is left with a no-op handler so that it never surfaces as an unhandled rejection.
 *
 * @param result - the promise the schema returned instead of a validation result
 * @param schema - the schema whose validation returned a `Promise`
 * @param data - the data the schema was validating
 */
const promiseValidationError = (
  result: Promise<unknown>,
  schema: StandardSchemaV1,
  data: unknown
): ParseError => {
  result.catch(() => {});

  if (isSyncValidator(schema)) {
    try {
      schema.safeParse(data);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.constructor.name !== ASYNC_VALIDATION_ERROR_NAME
      ) {
        return new ParseError('Failed to parse schema', { cause: error });
      }
    }
  }

  return new ParseError(
    'Schema validation returned a Promise: the schema is asynchronous or a transform threw an error'
  );
};

/**
 * Parse the data using the provided schema and optional envelope.
 *
 * @example
 * ```typescript
 * import { z } from 'zod';
 * import type { SqsEvent, ParsedResult } from '@aws-lambda-powertools/parser/types';
 * import { SqsEnvelope } from '@aws-lambda-powertools/parser/types/envelopes';
 * import { parse } from '@aws-lambda-powertools/parser';
 *
 * const Order = z.object({
 *   orderId: z.string(),
 *   description: z.string(),
 * });
 *
 * const handler = async (event: SqsEvent, context: unknown): Promise<unknown> => {
 *   const parsedEvent = parse(event, SqsEnvelope, Order);
 * }
 * ```
 *
 * @param data - the data to parse
 * @param envelope - optional envelope to use when parsing the data
 * @param schema - the schema to use
 * @param safeParse - whether to throw on error, if `true` it will return a `ParsedResult` with the original event if the parsing fails
 */
function parse<T extends StandardSchemaV1>(
  data: unknown,
  envelope: undefined,
  schema: T,
  safeParse?: false
): InferOutput<T>;

// No envelope, with safeParse
function parse<T extends StandardSchemaV1>(
  data: unknown,
  envelope: undefined,
  schema: T,
  safeParse: true
): ParsedResult<unknown, InferOutput<T>>;

// No envelope, with boolean safeParse
function parse<T extends StandardSchemaV1>(
  data: unknown,
  envelope: undefined,
  schema: T,
  safeParse: boolean
): InferOutput<T> | ParsedResult<unknown, InferOutput<T>>;

// With envelope, no safeParse
function parse<T extends StandardSchemaV1, E extends Envelope>(
  data: unknown,
  envelope: E,
  schema: T,
  safeParse?: false
): E extends DynamoDBArrayEnvelope
  ? DynamoDBStreamEnvelopeResponse<InferOutput<T>>[]
  : E extends ArrayEnvelope
    ? InferOutput<T>[]
    : E extends KafkaArrayEnvelope
      ? (InferOutput<T> | null)[]
      : InferOutput<T>;

// With envelope, with safeParse
function parse<T extends StandardSchemaV1, E extends Envelope>(
  data: unknown,
  envelope: E,
  schema: T,
  safeParse: true
): E extends DynamoDBArrayEnvelope
  ? ParsedResult<unknown, DynamoDBStreamEnvelopeResponse<InferOutput<T>>[]>
  : E extends ArrayEnvelope
    ? ParsedResult<unknown, InferOutput<T>[]>
    : E extends KafkaArrayEnvelope
      ? ParsedResult<unknown, (InferOutput<T> | null)[]>
      : ParsedResult<unknown, InferOutput<T>>;

// No envelope, with boolean | undefined safeParse
function parse<T extends StandardSchemaV1>(
  data: unknown,
  envelope: undefined,
  schema: T,
  safeParse?: boolean
): InferOutput<T> | ParsedResult<unknown, InferOutput<T>>;

// With envelope, with boolean | undefined safeParse
function parse<T extends StandardSchemaV1, E extends Envelope>(
  data: unknown,
  envelope: E,
  schema: T,
  safeParse?: boolean
): E extends DynamoDBArrayEnvelope
  ?
      | DynamoDBStreamEnvelopeResponse<InferOutput<T>>[]
      | ParsedResult<unknown, DynamoDBStreamEnvelopeResponse<InferOutput<T>>[]>
  : E extends ArrayEnvelope
    ? InferOutput<T>[] | ParsedResult<unknown, InferOutput<T>[]>
    : E extends KafkaArrayEnvelope
      ?
          | (InferOutput<T> | null)[]
          | ParsedResult<unknown, (InferOutput<T> | null)[]>
      : InferOutput<T> | ParsedResult<unknown, InferOutput<T>>;

// Implementation
function parse<T extends StandardSchemaV1, E extends Envelope>(
  data: unknown,
  envelope: E | undefined,
  schema: T,
  safeParse?: boolean
): InferOutput<T> | ParsedResult<unknown, InferOutput<T>> {
  if (envelope && safeParse) {
    // biome-ignore lint/suspicious/noExplicitAny: at least for now, we need to broaden the type because the envelope's parse and safeParse methods are not typed with StandardSchemaV1 but with ZodSchema
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the public envelope API requires a Zod schema while parse supports any Standard Schema and changing either public type is out of scope
    return envelope.safeParse(data, schema as any);
  }
  if (envelope) {
    // biome-ignore lint/suspicious/noExplicitAny: at least for now, we need to broaden the type because the envelope's parse and safeParse methods are not typed with StandardSchemaV1 but with ZodSchema
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the public envelope API requires a Zod schema while parse supports any Standard Schema and changing either public type is out of scope
    return envelope.parse(data, schema as any);
  }

  let result: ReturnType<StandardSchemaV1['~standard']['validate']>;
  try {
    result = schema['~standard'].validate(data);
  } catch (cause) {
    const error = new ParseError('Failed to parse schema', { cause });
    if (safeParse) {
      return {
        success: false,
        error,
        originalEvent: data,
      };
    }
    throw error;
  }
  if (result instanceof Promise) {
    throw promiseValidationError(result, schema, data);
  }

  if (result.issues) {
    const error = new ParseError('Failed to parse schema', {
      cause: result.issues,
    });
    if (safeParse) {
      return {
        success: false,
        error,
        originalEvent: data,
      };
    }
    throw error;
  }

  if (safeParse) {
    return {
      success: true,
      data: result.value,
    };
  }

  return result.value;
}

export { parse };
