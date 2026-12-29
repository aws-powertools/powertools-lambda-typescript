import { describe, expect, it } from 'vitest';
import {
  AppConfigAgentError,
  FlagNotFoundError,
  GetParameterError,
  ParameterNotFoundError,
  SetParameterError,
  TransformParameterError,
} from '../../src/errors.js';

describe('Class: AppConfigAgentError', () => {
  it('sets the message, status code, and name', () => {
    // Prepare
    const message = 'Agent unavailable';
    const statusCode = 503;

    // Act
    const error = new AppConfigAgentError(message, statusCode);

    // Assess
    expect(error).toBeInstanceOf(GetParameterError);
    expect(error.message).toBe(message);
    expect(error.statusCode).toBe(statusCode);
    expect(error.name).toBe('AppConfigAgentError');
  });

  it('preserves the original cause', () => {
    // Prepare
    const cause = new Error('Original error');

    // Act
    const error = new AppConfigAgentError('Agent unavailable', 503, { cause });

    // Assess
    expect(error.cause).toBe(cause);
  });
});

describe('Class: FlagNotFoundError', () => {
  it('sets the message, missing flags, and name', () => {
    // Prepare
    const message = 'One or more flags not found in configuration my-config';
    const flags = ['missing_flag', 'another_missing_flag'] as const;

    // Act
    const error = new FlagNotFoundError(message, flags);

    // Assess
    expect(error).toBeInstanceOf(ParameterNotFoundError);
    expect(error).toBeInstanceOf(GetParameterError);
    expect(error.message).toBe(message);
    expect(error.flags).toStrictEqual(flags);
    expect(error.name).toBe('FlagNotFoundError');
    expect(error).not.toHaveProperty('cause');
  });

  it('preserves the original cause', () => {
    // Prepare
    const cause = new Error('Original error');

    // Act
    const error = new FlagNotFoundError('Flags not found', ['missing_flag'], {
      cause,
    });

    // Assess
    expect(error.cause).toBe(cause);
  });
});

describe('Class: SetParameterError', () => {
  it('sets the message and name', () => {
    // Prepare
    const message = 'Unable to set parameter with name /my-parameter';

    // Act
    const error = new SetParameterError(message);

    // Assess
    expect(error.message).toBe(message);
    expect(error.name).toBe('SetParameterError');
  });
});

describe('Class: TransformParameterError', () => {
  it('reports the transform and the message in its own message', () => {
    // Act
    const error = new TransformParameterError('json', 'invalid input');

    // Assess
    expect(error.message).toBe(
      "Unable to transform value using 'json' transform: invalid input"
    );
    expect(error.name).toBe('TransformParameterError');
  });
});
