/**
 * Types of Kafka schema formats.
 */
const SchemaType = {
  JSON: 'json',
  AVRO: 'avro',
  PROTOBUF: 'protobuf',
} as const;

/**
 * Data format Lambda reports in a record's schema metadata for each schema type.
 *
 * Lambda sets `dataFormat` to `JSON`, `AVRO`, or `PROTOBUF` when the event source
 * mapping is integrated with a schema registry.
 *
 * @see {@link https://docs.aws.amazon.com/lambda/latest/dg/with-kafka-process.html | Processing Apache Kafka events with schema registry integration}
 */
const DataFormat = {
  [SchemaType.JSON]: 'JSON',
  [SchemaType.AVRO]: 'AVRO',
  [SchemaType.PROTOBUF]: 'PROTOBUF',
} as const;

/**
 * Wire formats supported for Kafka payloads.
 */
const WireFormat = {
  CONFLUENT: 'confluent',
} as const;

export { DataFormat, SchemaType, WireFormat };
