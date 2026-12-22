import { describe, expect, it } from 'vitest';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyInconsistentStateError,
  IdempotencyInvalidStatusError,
  IdempotencyItemAlreadyExistsError,
  IdempotencyItemNotFoundError,
  IdempotencyKeyError,
  IdempotencyPersistenceConsistencyError,
  IdempotencyPersistenceLayerError,
  IdempotencyUnknownError,
  IdempotencyValidationError,
} from '../../src/errors.js';

describe('Idempotency errors', () => {
  it.each([
    { ErrorClass: IdempotencyUnknownError, name: 'IdempotencyUnknownError' },
    {
      ErrorClass: IdempotencyItemAlreadyExistsError,
      name: 'IdempotencyItemAlreadyExistsError',
    },
    {
      ErrorClass: IdempotencyItemNotFoundError,
      name: 'IdempotencyItemNotFoundError',
    },
    {
      ErrorClass: IdempotencyAlreadyInProgressError,
      name: 'IdempotencyAlreadyInProgressError',
    },
    {
      ErrorClass: IdempotencyInvalidStatusError,
      name: 'IdempotencyInvalidStatusError',
    },
    {
      ErrorClass: IdempotencyValidationError,
      name: 'IdempotencyValidationError',
    },
    {
      ErrorClass: IdempotencyInconsistentStateError,
      name: 'IdempotencyInconsistentStateError',
    },
    {
      ErrorClass: IdempotencyPersistenceLayerError,
      name: 'IdempotencyPersistenceLayerError',
    },
    { ErrorClass: IdempotencyKeyError, name: 'IdempotencyKeyError' },
    {
      ErrorClass: IdempotencyPersistenceConsistencyError,
      name: 'IdempotencyPersistenceConsistencyError',
    },
  ])('names a $name after its class', ({ ErrorClass, name }) => {
    // Prepare & Act
    const error = new ErrorClass('Something went wrong');

    // Assess
    expect(error.name).toBe(name);
  });

  it.each([
    { ErrorClass: IdempotencyUnknownError, case: 'IdempotencyUnknownError' },
    {
      ErrorClass: IdempotencyItemAlreadyExistsError,
      case: 'IdempotencyItemAlreadyExistsError',
    },
    {
      ErrorClass: IdempotencyPersistenceConsistencyError,
      case: 'IdempotencyPersistenceConsistencyError',
    },
  ])('keeps the message of a $case', ({ ErrorClass }) => {
    // Prepare & Act
    const error = new ErrorClass('Something went wrong');

    // Assess
    expect(error.message).toBe('Something went wrong');
  });
});
