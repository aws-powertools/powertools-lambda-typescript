/**
 * Base error class for Kafka consumer-related errors.
 * All Kafka consumer errors should extend this class.
 */
class KafkaConsumerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KafkaConsumerError';
  }
}

/**
 * Error thrown when deserialization of a Kafka message fails.
 */
class KafkaConsumerDeserializationError extends KafkaConsumerError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KafkaConsumerDeserializationError';
  }
}

/**
 * Error thrown when the data format of a Kafka record does not match the configured schema type.
 *
 * Lambda reports the format of a record in its `keySchemaMetadata` and
 * `valueSchemaMetadata` when the event source mapping is integrated with a schema
 * registry. A record delivered as `AVRO` while the schema config asks for `json`
 * cannot be deserialized, so reading the property throws this error instead of a
 * confusing decoding failure.
 *
 * It extends {@link KafkaConsumerDeserializationError | `KafkaConsumerDeserializationError`},
 * so existing handlers that catch deserialization failures keep working.
 */
class KafkaConsumerDeserializationFormatMismatchError extends KafkaConsumerDeserializationError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KafkaConsumerDeserializationFormatMismatchError';
  }
}

/**
 * Error thrown when a required Avro schema is missing during Kafka message consumption.
 */
class KafkaConsumerMissingSchemaError extends KafkaConsumerError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KafkaConsumerMissingSchemaError';
  }
}

/**
 * Error thrown when parsing a Kafka message fails.
 */
class KafkaConsumerParserError extends KafkaConsumerError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KafkaConsumerParserError';
  }
}

export {
  KafkaConsumerDeserializationError,
  KafkaConsumerDeserializationFormatMismatchError,
  KafkaConsumerError,
  KafkaConsumerMissingSchemaError,
  KafkaConsumerParserError,
};
