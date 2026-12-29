import type { AsyncHandler } from '@aws-lambda-powertools/commons/types';
import {
  isNull,
  isNullOrUndefined,
  isRecord,
} from '@aws-lambda-powertools/commons/typeutils';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, Handler } from 'aws-lambda';
import { DataFormat } from './constants.js';
import { deserialize as deserializeJson } from './deserializer/json.js';
import { deserialize as deserializePrimitive } from './deserializer/primitive.js';
import {
  KafkaConsumerDeserializationError,
  KafkaConsumerDeserializationFormatMismatchError,
  KafkaConsumerError,
  KafkaConsumerMissingSchemaError,
  KafkaConsumerParserError,
} from './errors.js';
import type {
  ConsumerRecord,
  ConsumerRecords,
  DeserializeOptions,
  Deserializer,
  Record as KafkaRecord,
  MSKEvent,
  RecordHeader,
  SchemaConfig,
  SchemaConfigValue,
  SchemaType,
} from './types/types.js';

/**
 * Type guard to assert that the event is a valid {@link MSKEvent | `MSKEvent`}.
 *
 * @param event - The event to validate, expected to be an MSKEvent.
 */
const assertIsMSKEvent = (event: unknown): event is MSKEvent => {
  if (
    !isRecord(event) ||
    !isRecord(event.records) ||
    !Object.values(event.records).every((arr) => Array.isArray(arr))
  ) {
    throw new KafkaConsumerError(
      'Event is not a valid MSKEvent. Expected an object with a "records" property.'
    );
  }

  return true;
};

/**
 * Deserialize Kafka message headers from an array of header objects.
 *
 * It returns `null` if the headers are `null` or missing from the record, or an
 * array of header objects where each header value is decoded as a UTF-8 string.
 *
 * @param headers - An array of header objects, where each object maps header keys (string)
 *   to header values (`number[]`), representing the raw bytes of each header value -
 *   i.e. `[{ "headerKey": [104, 101, 108, 108, 111] }]`
 */
const deserializeHeaders = (headers?: RecordHeader[] | null) => {
  if (isNullOrUndefined(headers)) {
    return null;
  }
  const result = [];
  for (const header of headers) {
    const entries = [];
    for (const [headerKey, headerValue] of Object.entries(header)) {
      entries.push([headerKey, Buffer.from(headerValue).toString('utf-8')]);
    }
    result.push(Object.fromEntries(entries));
  }
  return result;
};

/**
 * Define a property that computes its value on first read and keeps it, like Python's `@cached_property`.
 *
 * The getter replaces itself with the value it computed, so that repeated reads of a
 * record's `key`, `value`, or `headers` don't deserialize the payload again and changes
 * made to the returned object stay visible. A computation that throws is not cached:
 * the next read runs it again and throws again.
 *
 * @param target - The object to define the property on.
 * @param propertyKey - The name of the property to define.
 * @param compute - The function to compute the value of the property on first read.
 */
const defineCachedProperty = (
  target: object,
  propertyKey: string,
  compute: () => unknown
) => {
  Object.defineProperty(target, propertyKey, {
    configurable: true,
    enumerable: true,
    get() {
      const value = compute();
      Object.defineProperty(target, propertyKey, {
        configurable: true,
        enumerable: true,
        writable: true,
        value,
      });
      return value;
    },
  });
};

/**
 * Assert that the data format reported by Lambda matches the configured schema type.
 *
 * A record carries a `dataFormat` only when the event source mapping is integrated
 * with a schema registry; when it's missing, there is nothing to check.
 *
 * @param type - The schema type configured for the field. See {@link SchemaType | `SchemaType`}.
 * @param dataFormat - The data format reported in the record's schema metadata, if any.
 */
const assertDataFormatMatches = (type: SchemaType, dataFormat?: string) => {
  const expectedDataFormat = DataFormat[type];
  if (dataFormat !== undefined && dataFormat !== expectedDataFormat) {
    throw new KafkaConsumerDeserializationFormatMismatchError(
      `Expected the record data format to be ${expectedDataFormat}, but the record reports ${dataFormat}`
    );
  }
};

/**
 * Deserialize a base64-encoded value using the provided schema configuration.
 *
 * It returns the deserialized value, which may be a string, object, or other type depending on the schema type.
 *
 * @param value - The base64-encoded string to deserialize.
 * @param config - The schema configuration to use for deserialization. See {@link SchemaConfigValue | `SchemaConfigValue`}.
 *   If not provided, the value is decoded as a UTF-8 string.
 */
const deserialize = ({
  value,
  deserializer,
  config,
  schemaMetadata,
}: DeserializeOptions) => {
  if (config === undefined) {
    return deserializer(value);
  }
  assertDataFormatMatches(config.type, schemaMetadata?.dataFormat);
  if (config.type === 'json') {
    return deserializer(value);
  }

  if (config.type === 'avro') {
    if (!config.schema) {
      throw new KafkaConsumerMissingSchemaError(
        'Schema string is required for avro deserialization'
      );
    }
    return deserializer(value, config.schema, {
      wireFormat: config.wireFormat,
    });
  }
  /* v8 ignore else -- @preserve */
  if (config.type === 'protobuf') {
    if (!config.schema) {
      throw new KafkaConsumerMissingSchemaError(
        'Schema string is required for protobuf deserialization'
      );
    }
    return deserializer(value, config.schema, schemaMetadata);
  }
};

/**
 * Get the deserializer function based on the provided type.
 *
 * @param type - The type of deserializer to use. Supported types are: `json`, `avro`, `protobuf`, or `undefined`.
 *   If `undefined`, it defaults to deserializing as a primitive string.
 */
const getDeserializer = async (type?: string): Promise<Deserializer> => {
  if (!type) {
    return deserializePrimitive;
  }
  if (type === 'json') {
    return deserializeJson;
  }
  if (type === 'protobuf') {
    const { createDeserializer } = await import('./deserializer/protobuf.js');
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: each format's deserializer takes its own schema type, and deserialize only passes that type for the same format
    return (await createDeserializer()) as Deserializer;
  }
  if (type === 'avro') {
    const { createDeserializer } = await import('./deserializer/avro.js');
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: each format's deserializer takes its own schema type, and deserialize only passes that type for the same format
    return (await createDeserializer()) as Deserializer;
  }
  throw new KafkaConsumerDeserializationError(
    `Unsupported deserialization type: ${type}. Supported types are: json, avro, protobuf.`
  );
};

/**
 * Parse a value against a provided schema using the `~standard` property for validation.
 *
 * @param value - The value to parse against the schema.
 * @param schema - The schema to validate against, which should be a {@link StandardSchemaV1 | `Standard Schema V1`} object.
 */
const parseSchema = (value: unknown, schema: StandardSchemaV1) => {
  const result = schema['~standard'].validate(value);
  if (result instanceof Promise)
    throw new KafkaConsumerParserError(
      'Schema parsing supports only synchronous validation'
    );
  if (result.issues) {
    throw new KafkaConsumerParserError('Schema validation failed', {
      cause: result.issues,
    });
  }
  return result.value;
};

/**
 * Deserialize a single record from an MSK event.
 *
 * @param record - A single record from the MSK event.
 * @param deserializerKey - The deserializer for the record's key.
 * @param deserializerValue - The deserializer for the record's value.
 * @param config - The schema configuration for deserializing the record's key and value.
 */
const deserializeRecord = (
  record: KafkaRecord,
  deserializerKey: Deserializer,
  deserializerValue: Deserializer,
  config?: SchemaConfig
) => {
  const {
    key,
    value,
    headers,
    valueSchemaMetadata,
    keySchemaMetadata,
    ...rest
  } = record;
  const { key: keyConfig, value: valueConfig } = config || {};

  const deserializedRecord = {
    ...rest,
    originalKey: key,
    originalValue: value,
    originalHeaders: headers,
    valueSchemaMetadata,
    keySchemaMetadata,
  };

  defineCachedProperty(deserializedRecord, 'key', () => {
    if (key === undefined || key === '') {
      return undefined;
    }
    if (isNull(key)) return null;
    const deserializedKey = deserialize({
      value: key,
      deserializer: deserializerKey,
      config: keyConfig,
      schemaMetadata: keySchemaMetadata,
    });

    return keyConfig?.parserSchema
      ? parseSchema(deserializedKey, keyConfig.parserSchema)
      : deserializedKey;
  });
  defineCachedProperty(deserializedRecord, 'value', () => {
    if (value === undefined) {
      return undefined;
    }
    if (isNull(value)) return null;

    const deserializedValue = deserialize({
      value: value,
      deserializer: deserializerValue,
      config: valueConfig,
      schemaMetadata: valueSchemaMetadata,
    });

    return valueConfig?.parserSchema
      ? parseSchema(deserializedValue, valueConfig.parserSchema)
      : deserializedValue;
  });
  defineCachedProperty(deserializedRecord, 'headers', () =>
    deserializeHeaders(headers)
  );

  return deserializedRecord;
};

/**
 * Wrap a handler function to automatically deserialize and validate Kafka records from an MSK event.
 *
 * The returned function will:
 * - Deserialize the key and value of each record using the provided schema config.
 * - Validate the deserialized key and value using Zod schemas if provided.
 * - Replace the `records` property in the event with an array of deserialized and validated records.
 * - Call the original handler with the modified event and original context/arguments.
 *
 * @example
 * ```ts
 * import { kafkaConsumer } from '@aws-lambda-powertools/kafka';
 * import { z } from 'zod';
 *
 * const keySchema = z.string();
 * const valueSchema = z.object({
 *   id: z.number(),
 * });
 *
 * export const handler = kafkaConsumer<z.infer<keySchema>, z.infer<valueSchema>>(async (event, context) => {
 *   // event.records is now an array of deserialized and validated records
 *   for (const record of event.records) {
 *     console.log(record.key, record.value);
 *   }
 * }, {
 *   key: { type: 'json', parserSchema: keySchema },
 *   value: { type: 'json', parserSchema: valueSchema },
 * });
 * ```
 *
 * @typeParam K - Optional type of the deserialized key - defaults to `unknown`.
 * @typeParam V - Optional type of the deserialized value - defaults to `unknown`.
 *
 * @param handler - The original handler function to wrap. It should accept the deserialized event as its first argument.
 * @param config - The schema configuration for deserializing and validating record keys and values.
 */
const kafkaConsumer = <K, V>(
  handler: AsyncHandler<Handler<ConsumerRecords<K, V>>>,
  config?: SchemaConfig
): ((event: MSKEvent, context: Context) => Promise<unknown>) => {
  return async (event: MSKEvent, context: Context): Promise<unknown> => {
    assertIsMSKEvent(event);

    const kafkaRecords = Object.values(event.records).flat();
    if (kafkaRecords.length === 0) {
      return handler({ ...event, records: [] }, context);
    }
    const deserializerKey = await getDeserializer(config?.key?.type);
    const deserializerValue = await getDeserializer(config?.value?.type);
    const deserializedRecords = kafkaRecords.map((record) =>
      deserializeRecord(record, deserializerKey, deserializerValue, config)
    );
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: key, value and headers are added as cached getters, and their types come from the K and V given by the caller
    const records = deserializedRecords as unknown as ConsumerRecord<K, V>[];

    return handler(
      {
        ...event,
        records,
      },
      context
    );
  };
};

export { kafkaConsumer };
