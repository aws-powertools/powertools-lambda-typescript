import { describe, expect, it } from 'vitest';
import {
  DataMaskingConfigurationError,
  DataMaskingEncryptionError,
  DataMaskingFieldNotFoundError,
  DataMaskingUnsupportedTypeError,
} from '../../src/errors.js';

describe('Data masking errors', () => {
  it.each([
    {
      name: 'DataMaskingFieldNotFoundError',
      error: new DataMaskingFieldNotFoundError('message'),
    },
    {
      name: 'DataMaskingConfigurationError',
      error: new DataMaskingConfigurationError('message'),
    },
    {
      name: 'DataMaskingUnsupportedTypeError',
      error: new DataMaskingUnsupportedTypeError('message'),
    },
    {
      name: 'DataMaskingEncryptionError',
      error: new DataMaskingEncryptionError('message'),
    },
  ])('names the error $name', ({ name, error }) => {
    // Assess
    expect(error.name).toBe(name);
    expect(error.message).toBe('message');
  });

  it.each([
    {
      name: 'DataMaskingFieldNotFoundError',
      Error: DataMaskingFieldNotFoundError,
    },
    {
      name: 'DataMaskingConfigurationError',
      Error: DataMaskingConfigurationError,
    },
    {
      name: 'DataMaskingUnsupportedTypeError',
      Error: DataMaskingUnsupportedTypeError,
    },
    { name: 'DataMaskingEncryptionError', Error: DataMaskingEncryptionError },
  ])('keeps the cause given to $name', ({ Error: DataMaskingError }) => {
    // Prepare
    const cause = new Error('root cause');

    // Act
    const error = new DataMaskingError('message', { cause });

    // Assess
    expect(error.cause).toBe(cause);
  });
});
