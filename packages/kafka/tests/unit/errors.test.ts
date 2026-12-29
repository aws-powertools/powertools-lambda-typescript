import { describe, expect, it } from 'vitest';
import {
  KafkaConsumerDeserializationError,
  KafkaConsumerDeserializationFormatMismatchError,
  KafkaConsumerError,
  KafkaConsumerMissingSchemaError,
  KafkaConsumerParserError,
} from '../../src/errors.js';

describe('Kafka errors', () => {
  it.each([
    { ErrorClass: KafkaConsumerError, name: 'KafkaConsumerError' },
    {
      ErrorClass: KafkaConsumerDeserializationError,
      name: 'KafkaConsumerDeserializationError',
    },
    {
      ErrorClass: KafkaConsumerDeserializationFormatMismatchError,
      name: 'KafkaConsumerDeserializationFormatMismatchError',
    },
    {
      ErrorClass: KafkaConsumerMissingSchemaError,
      name: 'KafkaConsumerMissingSchemaError',
    },
    {
      ErrorClass: KafkaConsumerParserError,
      name: 'KafkaConsumerParserError',
    },
  ])('names a $name after its class', ({ ErrorClass, name }) => {
    // Prepare & Act
    const error = new ErrorClass('boom');

    // Assess
    expect(error.name).toBe(name);
  });

  it.each([
    { ErrorClass: KafkaConsumerDeserializationError },
    { ErrorClass: KafkaConsumerDeserializationFormatMismatchError },
    { ErrorClass: KafkaConsumerMissingSchemaError },
    { ErrorClass: KafkaConsumerParserError },
  ])('extends the base error with $ErrorClass.name', ({ ErrorClass }) => {
    // Prepare & Act
    const error = new ErrorClass('boom');

    // Assess
    expect(error).toBeInstanceOf(KafkaConsumerError);
  });

  it('catches a format mismatch as a deserialization error', () => {
    // Prepare & Act
    const error = new KafkaConsumerDeserializationFormatMismatchError('boom');

    // Assess
    expect(error).toBeInstanceOf(KafkaConsumerDeserializationError);
  });

  it('keeps the cause of the error', () => {
    // Prepare
    const cause = new Error('root cause');

    // Act
    const error = new KafkaConsumerError('boom', { cause });

    // Assess
    expect(error.cause).toBe(cause);
  });
});
