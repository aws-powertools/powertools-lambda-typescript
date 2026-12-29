import { isRecord } from '@aws-lambda-powertools/commons/typeutils';
import type { AvroType } from 'avro-js';
import { WireFormat } from '../constants.js';
import { KafkaConsumerDeserializationError } from '../errors.js';
import type { AvroDeserializer } from '../types/types.js';

const CONFLUENT_HEADER_SIZE = 5;
const CONFLUENT_MAGIC_BYTE = 0x00;

let deserializer: AvroDeserializer | undefined;

/**
 * Strip the Confluent wire format header (magic byte and 4-byte schema ID) from an Avro payload.
 *
 * @param buffer - The decoded Avro payload.
 * @param wireFormat - The wire format of the payload. If not provided, the payload is returned as is.
 */
const stripWireFormatHeader = (buffer: Buffer, wireFormat?: string) => {
  if (wireFormat === undefined) {
    return buffer;
  }
  // Guards untyped (plain JavaScript) callers
  if (wireFormat !== WireFormat.CONFLUENT) {
    throw new KafkaConsumerDeserializationError(
      `Unsupported Avro wire format: ${wireFormat}`
    );
  }
  if (buffer.length < CONFLUENT_HEADER_SIZE) {
    throw new KafkaConsumerDeserializationError(
      'Invalid Confluent wire format: payload must contain a 5-byte header'
    );
  }
  if (buffer[0] !== CONFLUENT_MAGIC_BYTE) {
    throw new KafkaConsumerDeserializationError(
      'Invalid Confluent wire format: expected magic byte 0x00'
    );
  }
  return buffer.subarray(CONFLUENT_HEADER_SIZE);
};

/**
 * Get the name `avro-js` wraps the value of a union branch with.
 *
 * Named types - records, enums, and fixed types - are wrapped under their full
 * name, every other type under its type name, i.e. `string` or `int`.
 *
 * @param branch - One of the branches of a union.
 */
const getUnionBranchName = (branch: AvroType) =>
  branch.getName() ?? branch.getName(true);

/**
 * Replace the union values of a decoded Avro datum with the value of their branch.
 *
 * `avro-js` decodes the value of a union as an object with a single key, the name
 * of the branch the value was encoded with, i.e. `{ string: 'hello' }`. We return
 * the value of the branch itself instead, so that a field declared as
 * `["null", "string"]` decodes to a string or to `null`, as it does in Powertools
 * for AWS Lambda (Python) and in the Avro specification.
 *
 * The datum is walked alongside its Avro type, so only the values of the unions in
 * the schema are unwrapped: a record with a single field, or a map with a single
 * key, is left untouched. Records, arrays, and maps are walked in place, including
 * when they are nested inside a union.
 *
 * @param type - The parsed Avro type of the value.
 * @param value - The value decoded by `avro-js`.
 */
const unwrapUnionValues = (type: AvroType, value: unknown): unknown => {
  const itemsType = type.getItemsType?.();
  if (itemsType !== undefined && Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      value[index] = unwrapUnionValues(itemsType, item);
    }
    return value;
  }
  if (!isRecord(value)) {
    return value;
  }
  const branches = type.getTypes?.();
  if (branches !== undefined) {
    const [branchName] = Object.keys(value);
    for (const branch of branches) {
      if (getUnionBranchName(branch) === branchName) {
        return unwrapUnionValues(branch, value[branchName]);
      }
    }
  }
  const valuesType = type.getValuesType?.();
  if (valuesType !== undefined) {
    for (const [key, mapValue] of Object.entries(value)) {
      value[key] = unwrapUnionValues(valuesType, mapValue);
    }
  }
  const fields = type.getFields?.();
  if (fields !== undefined) {
    for (const field of fields) {
      const fieldName = field.getName();
      value[fieldName] = unwrapUnionValues(field.getType(), value[fieldName]);
    }
  }
  return value;
};

/**
 * Create an Avro deserializer, importing `avro-js` on first use.
 *
 * The `avro-js` dependency is only required when deserializing Avro messages,
 * so it's resolved at runtime through a non-literal specifier. This keeps
 * bundlers (e.g. esbuild) from eagerly including `avro-js` - and failing when
 * it isn't installed - in builds that never use Avro.
 */
const createDeserializer = async (): Promise<AvroDeserializer> => {
  if (deserializer !== undefined) {
    return deserializer;
  }

  const moduleName = 'avro-js';
  const { default: avro }: typeof import('avro-js') = await import(moduleName);

  const parsedSchemas = new Map<string, AvroType>();

  /**
   * Parse an Avro schema, reusing the type parsed for a schema seen before.
   *
   * Parsing a schema is expensive compared to decoding a message with it, and a
   * function usually consumes records of a handful of schemas, so the parsed types
   * are kept for the lifetime of the execution environment. A schema that fails to
   * parse is not kept, so the failure surfaces again on the next message.
   *
   * @param schema - The Avro schema as a JSON string.
   */
  const parseSchema = (schema: string) => {
    const parsedSchema = parsedSchemas.get(schema);
    if (parsedSchema !== undefined) {
      return parsedSchema;
    }
    const type = avro.parse(schema);
    parsedSchemas.set(schema, type);
    return type;
  };

  /**
   * Deserialize an Avro message from a base64-encoded string using the provided Avro schema.
   *
   * @param data - The base64-encoded string representing the Avro binary data.
   * @param schema - The Avro schema as a JSON string.
   * @param options - Deserialization options. If `options.wireFormat` is `confluent`, the 5-byte header is stripped.
   */
  deserializer = (data: string, schema: string, options) => {
    const decodedPayload = Buffer.from(data, 'base64');
    const buffer = stripWireFormatHeader(decodedPayload, options?.wireFormat);
    let type: AvroType;
    try {
      type = parseSchema(schema);
    } catch {
      throw new KafkaConsumerDeserializationError(
        `Failed to deserialize Avro message (base64-decoded payload length: ${decodedPayload.length} bytes): invalid Avro schema`
      );
    }
    try {
      // Most Confluent serializers write top-level bytes without the Avro length prefix, so return them as-is
      if (
        options?.wireFormat === WireFormat.CONFLUENT &&
        type.getName(true) === 'bytes'
      ) {
        return buffer;
      }
      return unwrapUnionValues(type, type.fromBuffer(buffer));
    } catch (error) {
      throw new KafkaConsumerDeserializationError(
        `Failed to deserialize Avro message (base64-decoded payload length: ${decodedPayload.length} bytes): ${error}`
      );
    }
  };

  return deserializer;
};

export { createDeserializer };
