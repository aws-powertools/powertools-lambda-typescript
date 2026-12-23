import { describe, expect, it } from 'vitest';
import { deserialize } from '../../src/deserializer/primitive.js';
import { KafkaConsumerDeserializationError } from '../../src/errors.js';

describe('Primitive Deserializer: ', () => {
  it('returns the base64-decoded payload as UTF-8 text', () => {
    // Prepare
    const data = Buffer.from('héllo', 'utf-8').toString('base64');

    // Act
    const result = deserialize(data);

    // Assess
    expect(result).toBe('héllo');
  });

  it('throws a KafkaConsumerDeserializationError when the payload is not valid base64', () => {
    // Prepare
    const data = 'not-valid-base64!!!';

    // Act & Assess
    expect(() => deserialize(data)).toThrow(
      new KafkaConsumerDeserializationError(
        'Failed to deserialize message: the payload is not valid base64'
      )
    );
  });

  it('keeps the original error as the cause of a decoding failure', () => {
    // Prepare
    const data = 'not-valid-base64!!!';

    // Act
    let result: unknown;
    try {
      deserialize(data);
    } catch (error) {
      result = error;
    }

    // Assess
    expect(result).toHaveProperty('cause', expect.any(TypeError));
  });

  it('does not include the payload in a decoding failure', () => {
    // Prepare
    const data = 'c2Vuc2l0aXZlLXVzZXItZGF0YQ!!';

    // Act
    let result: unknown;
    try {
      deserialize(data);
    } catch (error) {
      result = error;
    }

    // Assess
    expect(result).not.toHaveProperty('message', expect.stringContaining(data));
  });
});
