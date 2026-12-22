import context from '@aws-lambda-powertools/testing-utils/context';
import { describe, expect, it, vi } from 'vitest';
import {
  cleanupMiddlewares,
  IDEMPOTENCY_KEY,
  LOGGER_KEY,
  METRICS_KEY,
  TRACER_KEY,
} from '../../src/index.js';

describe('Function: cleanupMiddlewares', () => {
  it('calls the cleanup function that are present', async () => {
    // Prepare
    const mockCleanupFunction1 = vi.fn();
    const mockCleanupFunction2 = vi.fn();
    const mockCleanupFunction3 = vi.fn();
    const mockCleanupFunction4 = vi.fn();
    const mockRequest = {
      event: {},
      context: context,
      response: null,
      error: null,
      internal: {
        [TRACER_KEY]: mockCleanupFunction1,
        [METRICS_KEY]: mockCleanupFunction2,
        [LOGGER_KEY]: mockCleanupFunction3,
        [IDEMPOTENCY_KEY]: mockCleanupFunction4,
      },
    };

    // Act
    await cleanupMiddlewares(mockRequest);

    // Assess
    expect(mockCleanupFunction1).toHaveBeenCalledTimes(1);
    expect(mockCleanupFunction1).toHaveBeenCalledWith(mockRequest);
    expect(mockCleanupFunction2).toHaveBeenCalledTimes(1);
    expect(mockCleanupFunction2).toHaveBeenCalledWith(mockRequest);
    expect(mockCleanupFunction3).toHaveBeenCalledTimes(1);
    expect(mockCleanupFunction3).toHaveBeenCalledWith(mockRequest);
    expect(mockCleanupFunction4).toHaveBeenCalledTimes(1);
    expect(mockCleanupFunction4).toHaveBeenCalledWith(mockRequest);
  });
  it('resolves successfully if no cleanup function is present', async () => {
    // Prepare
    const mockRequest = {
      event: {},
      context: context,
      response: null,
      error: null,
      internal: {},
    };

    // Act & Assess
    await expect(cleanupMiddlewares(mockRequest)).resolves.toBeUndefined();
  });
  it('resolves successfully if cleanup function is not a function', async () => {
    // Prepare
    const mockRequest = {
      event: {},
      context: context,
      response: null,
      error: null,
      internal: {
        [TRACER_KEY]: 'not a function',
      },
    };

    // Act & Assess
    await expect(cleanupMiddlewares(mockRequest)).resolves.toBeUndefined();
  });
  it('calls the remaining cleanup functions when one of them rejects', async () => {
    // Prepare
    const mockCleanupFunction1 = vi.fn().mockRejectedValue(new Error('tracer'));
    const mockCleanupFunction2 = vi.fn();
    const mockRequest = {
      event: {},
      context: context,
      response: null,
      error: null,
      internal: {
        [TRACER_KEY]: mockCleanupFunction1,
        [LOGGER_KEY]: mockCleanupFunction2,
      },
    };

    // Act
    await expect(cleanupMiddlewares(mockRequest)).rejects.toThrow('tracer');

    // Assess
    expect(mockCleanupFunction2).toHaveBeenCalledWith(mockRequest);
  });
  it('rejects with the first error when several cleanup functions reject', async () => {
    // Prepare
    const firstError = new Error('tracer');
    const mockRequest = {
      event: {},
      context: context,
      response: null,
      error: null,
      internal: {
        [TRACER_KEY]: vi.fn().mockRejectedValue(firstError),
        [LOGGER_KEY]: vi.fn().mockRejectedValue(new Error('logger')),
      },
    };

    // Act & Assess
    await expect(cleanupMiddlewares(mockRequest)).rejects.toBe(firstError);
  });
});
