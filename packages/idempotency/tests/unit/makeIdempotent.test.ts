import type { DurableContext } from '@aws/durable-execution-sdk-js';
import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { FunctionEvaluationError } from '@aws-lambda-powertools/jmespath';
import context from '@aws-lambda-powertools/testing-utils/context';
import {
  type AttributeValue,
  ConditionalCheckFailedException,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import middy from '@middy/core';
import type { Context } from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { MAX_RETRIES } from '../../src/constants.js';
import { IdempotencyHandler } from '../../src/IdempotencyHandler.js';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyConfig,
  IdempotencyInconsistentStateError,
  IdempotencyItemAlreadyExistsError,
  IdempotencyItemNotFoundError,
  IdempotencyPersistenceLayerError,
  IdempotencyRecordStatus,
  IdempotencyUnknownError,
  IdempotencyValidationError,
  makeIdempotent,
} from '../../src/index.js';
import { makeHandlerIdempotent } from '../../src/middleware/makeHandlerIdempotent.js';
import { CachePersistenceLayer } from '../../src/persistence/CachePersistenceLayer.js';
import { DynamoDBPersistenceLayer } from '../../src/persistence/DynamoDBPersistenceLayer.js';
import { IdempotencyRecord } from '../../src/persistence/index.js';
import type { DurableStepContext } from '../../src/types/IdempotencyOptions.js';
import type { PersistenceOperationOptions } from '../../src/types/index.js';
import { PersistenceLayerTestClass } from '../helpers/idempotencyUtils.js';

const mockIdempotencyOptions = {
  persistenceStore: new PersistenceLayerTestClass(),
};
const remainingTImeInMillis = 1234;
const withIdentity = {
  identity: {
    idempotencyKey: expect.any(String),
    payloadHash: expect.any(String),
  },
};
/**
 * The subset of a durable context that makeIdempotent inspects to detect it, its execution mode, and its execution ARN.
 */
type DurableTestContext = Pick<DurableContext, 'step' | 'lambdaContext'> &
  Partial<Pick<DurableContext, 'executionContext'>> & {
    durableExecutionMode?: 'ExecutionMode' | 'ReplayMode';
  };
const durableReplayContext: DurableTestContext = {
  step: vi.fn(),
  lambdaContext: context,
  durableExecutionMode: 'ReplayMode',
};
const executionA =
  'arn:aws:lambda:us-east-1:123456789012:function:my-function:1/durable-execution/order-1/a';
const executionB =
  'arn:aws:lambda:us-east-1:123456789012:function:my-function:1/durable-execution/order-1/b';
/**
 * Runs the function of a durable step, as the durable execution SDK does on a first execution.
 */
const runStep = vi.fn(
  async (_name: string, stepFn: () => Promise<unknown>) => await stepFn()
);
const createDurableContext = (
  durableExecutionArn: string,
  durableExecutionMode: 'ExecutionMode' | 'ReplayMode',
  step: DurableStepContext['step'] = runStep
): DurableTestContext => ({
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the mock implements only the overload of `step` that the utility calls
  step: step as DurableContext['step'],
  lambdaContext: context,
  durableExecutionMode,
  executionContext: { durableExecutionArn },
});
const fnSuccessfull = async () => true;
const fnError = () => {
  throw new Error('Something went wrong');
};
/**
 * Two requests of different callers that select no idempotency key, whatever the
 * expression used: `user` and `productId` are absent, and the other fields are falsy.
 */
const requestA = {
  caller: 'dummy-a',
  name: '',
  items: [],
  metadata: {},
};
const requestB = { ...requestA, caller: 'dummy-b' };
/**
 * A promise that another part of a test opens, to interleave invocations.
 */
const createGate = () => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { gate, open: () => open() };
};
/**
 * An in-memory cache client, to exercise the records that a store actually holds.
 *
 * Keys are removed once their time to live elapses, as the cache does.
 */
const createCacheClient = () => {
  const items = new Map<string, { value: string; expiresAt: number }>();
  const read = (key: string) => {
    const item = items.get(key);
    if (item === undefined) return null;
    if (item.expiresAt <= Date.now()) {
      items.delete(key);
      return null;
    }

    return item.value;
  };

  return {
    get: async (key: string) => read(key),
    set: async (
      key: string,
      value: unknown,
      options?: { NX?: boolean; PX?: number }
    ) => {
      if (options?.NX && read(key) !== null) return null;
      items.set(key, {
        value: String(value),
        expiresAt: Date.now() + (options?.PX ?? 0),
      });
      return 'OK';
    },
    del: async (keys: string[]) => {
      for (const key of keys) items.delete(key);
      return keys.length;
    },
  };
};

describe('Function: makeIdempotent', () => {
  const ENVIRONMENT_VARIABLES = process.env;
  const event = {
    foo: 'bar',
    bar: 'baz',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    process.env = { ...ENVIRONMENT_VARIABLES };
  });

  afterAll(() => {
    process.env = ENVIRONMENT_VARIABLES;
  });

  it.each([
    {
      type: 'wrapper',
    },
    {
      type: 'middleware',
    },
  ])('handles a successful execution ($type)', async ({ type }) => {
    // Prepare
    const fn = async (_event: unknown, context: Context) =>
      context.awsRequestId;
    const handler =
      type === 'wrapper'
        ? makeIdempotent(fn, mockIdempotencyOptions)
        : middy(fn).use(makeHandlerIdempotent(mockIdempotencyOptions));
    const saveInProgressSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    );
    const saveSuccessSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveSuccess'
    );

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toBe(context.awsRequestId);
    expect(saveInProgressSpy).toHaveBeenCalledTimes(1);
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      event,
      remainingTImeInMillis,
      withIdentity
    );
    expect(saveSuccessSpy).toHaveBeenCalledTimes(1);
    expect(saveSuccessSpy).toHaveBeenCalledWith(
      event,
      context.awsRequestId,
      withIdentity
    );
  });

  it.each([
    {
      type: 'wrapper',
    },
    {
      type: 'middleware',
    },
  ])('handles an execution that throws an error ($type)', async ({ type }) => {
    // Prepare
    const handler =
      type === 'wrapper'
        ? makeIdempotent(fnError, mockIdempotencyOptions)
        : middy(fnError).use(makeHandlerIdempotent(mockIdempotencyOptions));
    const saveInProgressSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    );
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toThrow();
    expect(saveInProgressSpy).toHaveBeenCalledTimes(1);
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      event,
      remainingTImeInMillis,
      withIdentity
    );
    expect(deleteRecordSpy).toHaveBeenCalledTimes(1);
    expect(deleteRecordSpy).toHaveBeenCalledWith(event, withIdentity);
  });

  it('handles an execution that throws an early middleware error (middleware)', async () => {
    // Prepare
    const handler = middy(fnSuccessfull)
      .use({ before: fnError })
      .use(makeHandlerIdempotent(mockIdempotencyOptions));
    const saveInProgressSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    );
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toThrowError(
      'Something went wrong'
    );
    expect(saveInProgressSpy).toHaveBeenCalledTimes(0);
    expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
  });

  it.each([
    {
      type: 'wrapper',
    },
    {
      type: 'middleware',
    },
  ])(
    'thows an error if the persistence layer throws an error when saving in progress ($type)',
    async ({ type }) => {
      // Prepare
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, mockIdempotencyOptions)
          : middy(fnSuccessfull).use(
              makeHandlerIdempotent(mockIdempotencyOptions)
            );
      vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveInProgress'
      ).mockRejectedValue(new Error('Something went wrong'));
      const deleteRecordSpy = vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'deleteRecord'
      );

      // Act && Assess
      await expect(handler(event, context)).rejects.toMatchObject({
        name: 'IdempotencyPersistenceLayerError',
        message: 'Failed to save in progress record to idempotency store',
        cause: new Error('Something went wrong'),
      });
      expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
    }
  );

  it.each([{ type: 'wrapper' }, { type: 'middleware' }])(
    'thows an error if the persistence layer throws an error when saving a successful operation ($type)',
    async ({ type }) => {
      // Prepare
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, mockIdempotencyOptions)
          : middy(fnSuccessfull).use(
              makeHandlerIdempotent(mockIdempotencyOptions)
            );
      vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveSuccess'
      ).mockRejectedValue(new Error('Something went wrong'));
      const deleteRecordSpy = vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'deleteRecord'
      );

      // Act && Assess
      await expect(handler(event, context)).rejects.toMatchObject({
        name: 'IdempotencyPersistenceLayerError',
        message: 'Failed to update success record to idempotency store',
        cause: new Error('Something went wrong'),
      });
      expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
    }
  );

  it('deletes the record when a later middleware fails before the handler runs (middleware)', async () => {
    // Prepare
    const handler = middy(fnSuccessfull)
      .use(makeHandlerIdempotent(mockIdempotencyOptions))
      .use({ before: fnError });
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toThrowError(
      'Something went wrong'
    );
    expect(deleteRecordSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps a completed record with an undefined response when the handler throws (middleware)', async () => {
    // Prepare
    const handler = middy(fnError).use(
      makeHandlerIdempotent(mockIdempotencyOptions)
    );
    vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    ).mockRejectedValue(
      new IdempotencyItemAlreadyExistsError(
        'Record exists',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          expiryTimestamp: Date.now() / 1000 + 10,
          inProgressExpiryTimestamp: 0,
          payloadHash: 'payloadHash',
          status: IdempotencyRecordStatus.COMPLETED,
        })
      )
    );
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toThrowError(
      'Something went wrong'
    );
    expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
  });

  it('resets ownership between invocations sharing the same internal storage (middleware)', async () => {
    // Prepare
    const handler = middy(fnError, { internal: {} }).use(
      makeHandlerIdempotent(mockIdempotencyOptions)
    );
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );
    await expect(handler(event, context)).rejects.toThrowError(
      'Something went wrong'
    );
    vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    ).mockRejectedValue(
      new IdempotencyItemAlreadyExistsError(
        'Record exists',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          expiryTimestamp: Date.now() / 1000 + 10,
          inProgressExpiryTimestamp: Date.now() + 10000,
          payloadHash: 'payloadHash',
          status: IdempotencyRecordStatus.INPROGRESS,
        })
      )
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toBeInstanceOf(
      IdempotencyAlreadyInProgressError
    );
    expect(deleteRecordSpy).toHaveBeenCalledTimes(1);
  });

  it('stores and replays the response of each overlapping invocation sharing the same internal storage (middleware)', async () => {
    // Prepare
    const started = createGate();
    const release = createGate();
    const handler = middy(
      async (request: { orderId: string; caller: string }) => {
        if (request.caller === 'dummy-a') {
          started.open();
          await release.gate;
        }

        return { body: `result-for-${request.caller}` };
      },
      { internal: {}, timeoutEarlyInMillis: 0 }
    ).use(
      makeHandlerIdempotent({
        persistenceStore: new CachePersistenceLayer({
          client: createCacheClient(),
        }),
        config: new IdempotencyConfig({ eventKeyJmesPath: 'orderId' }),
      })
    );

    // Act
    const first = handler(
      { orderId: 'dummy-key-a', caller: 'dummy-a' },
      context
    );
    await started.gate;
    const second = await handler(
      { orderId: 'dummy-key-b', caller: 'dummy-b' },
      context
    );
    release.open();

    // Assess
    expect(second).toEqual({ body: 'result-for-dummy-b' });
    await expect(first).resolves.toEqual({ body: 'result-for-dummy-a' });
    // A retry of either request replays its own stored response
    await expect(
      handler({ orderId: 'dummy-key-a', caller: 'dummy-c' }, context)
    ).resolves.toEqual({ body: 'result-for-dummy-a' });
    await expect(
      handler({ orderId: 'dummy-key-b', caller: 'dummy-c' }, context)
    ).resolves.toEqual({ body: 'result-for-dummy-b' });
  });

  it('deletes only the record of the overlapping invocation that failed (middleware)', async () => {
    // Prepare
    const started = createGate();
    const release = createGate();
    const handler = middy(
      async (request: { orderId: string; caller: string }) => {
        if (request.caller === 'dummy-a') {
          started.open();
          await release.gate;
          throw new Error('Something went wrong');
        }

        return { body: `result-for-${request.caller}` };
      },
      { internal: {}, timeoutEarlyInMillis: 0 }
    ).use(
      makeHandlerIdempotent({
        persistenceStore: new CachePersistenceLayer({
          client: createCacheClient(),
        }),
        config: new IdempotencyConfig({ eventKeyJmesPath: 'orderId' }),
      })
    );

    // Act
    const first = handler(
      { orderId: 'dummy-key-a', caller: 'dummy-a' },
      context
    );
    await started.gate;
    await handler({ orderId: 'dummy-key-b', caller: 'dummy-b' }, context);
    release.open();

    // Assess
    await expect(first).rejects.toThrow('Something went wrong');
    // The failed request left no record behind, while the other one kept its own
    await expect(
      handler({ orderId: 'dummy-key-a', caller: 'dummy-c' }, context)
    ).resolves.toEqual({ body: 'result-for-dummy-c' });
    await expect(
      handler({ orderId: 'dummy-key-b', caller: 'dummy-c' }, context)
    ).resolves.toEqual({ body: 'result-for-dummy-b' });
  });

  it('keeps the record of a concurrent execution when rejecting a duplicate request (middleware)', async () => {
    // Prepare
    const handler = middy(fnSuccessfull).use(
      makeHandlerIdempotent(mockIdempotencyOptions)
    );
    vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    ).mockRejectedValue(
      new IdempotencyItemAlreadyExistsError(
        'Record exists',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          expiryTimestamp: Date.now() / 1000 + 10,
          inProgressExpiryTimestamp: Date.now() + 10000,
          payloadHash: 'payloadHash',
          status: IdempotencyRecordStatus.INPROGRESS,
        })
      )
    );
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toBeInstanceOf(
      IdempotencyAlreadyInProgressError
    );
    expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
  });

  it('keeps the completed record when rejecting a request with a different payload (middleware)', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const handler = middy(fnSuccessfull).use(
      makeHandlerIdempotent({
        persistenceStore,
        config: new IdempotencyConfig({ payloadValidationJmesPath: 'foo' }),
      })
    );
    vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValue(
      new IdempotencyItemAlreadyExistsError(
        'Record exists',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          expiryTimestamp: Date.now() / 1000 + 10,
          inProgressExpiryTimestamp: 0,
          responseData: { response: false },
          payloadHash: 'differentPayloadHash',
          status: IdempotencyRecordStatus.COMPLETED,
        })
      )
    );
    const deleteRecordSpy = vi.spyOn(persistenceStore, 'deleteRecord');

    // Act && Assess
    await expect(handler(event, context)).rejects.toBeInstanceOf(
      IdempotencyValidationError
    );
    expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
  });

  it('keeps the completed record when a later middleware fails after the result was saved (middleware)', async () => {
    // Prepare
    const handler = middy(fnSuccessfull)
      .use({ after: fnError })
      .use(makeHandlerIdempotent(mockIdempotencyOptions));
    const saveSuccessSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveSuccess'
    );
    const deleteRecordSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'deleteRecord'
    );

    // Act && Assess
    await expect(handler(event, context)).rejects.toThrowError(
      'Something went wrong'
    );
    expect(saveSuccessSpy).toHaveBeenCalledTimes(1);
    expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
  });

  it.each([{ type: 'wrapper' }, { type: 'middleware' }])(
    'returns a separate copy of the cached response on each replay ($type)',
    async ({ type }) => {
      // Prepare
      const options = {
        // Use a dedicated persistence store because this test uses a different
        // `IdempotencyConfig` and a persistence layer instance can only be
        // configured once - see `BasePersistenceLayer.configure()`
        persistenceStore: new PersistenceLayerTestClass(),
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'orderId',
          useLocalCache: true,
        }),
      };
      const fn = async (
        request: { orderId: string },
        _context: Context
      ): Promise<{ orderId: string; headers: Record<string, string> }> => ({
        orderId: request.orderId,
        headers: {},
      });
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fn, options)
          : middy(fn).use(makeHandlerIdempotent(options));
      const request = { orderId: 'dummy-1' };

      // Act
      const first = await handler(request, context);
      first.headers['x-dummy-caller'] = 'dummy-a';
      const second = await handler(request, context);

      // Assess
      expect(second).toEqual({ orderId: 'dummy-1', headers: {} });
      second.headers['x-dummy-extra'] = 'dummy-b';
      const third = await handler(request, context);
      expect(third).toEqual({ orderId: 'dummy-1', headers: {} });
      expect(third).not.toBe(second);
    }
  );

  it.each([{ type: 'wrapper' }, { type: 'middleware' }])(
    'thows an error if the persistence layer throws an error when deleting a record ($type)',
    async ({ type }) => {
      // Prepare
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnError, mockIdempotencyOptions)
          : middy(fnError).use(makeHandlerIdempotent(mockIdempotencyOptions));
      vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'deleteRecord'
      ).mockRejectedValue(new Error('Something went wrong'));

      // Act && Assess
      await expect(handler(event, context)).rejects.toMatchObject({
        name: 'IdempotencyPersistenceLayerError',
        message: 'Failed to delete record from idempotency store',
        cause: new Error('Something went wrong'),
      });
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'returns the stored response if the operation has already been performed ($type)',
    async ({ type }) => {
      // Prepare
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, mockIdempotencyOptions)
          : middy(fnSuccessfull).use(
              makeHandlerIdempotent(mockIdempotencyOptions)
            );
      vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveInProgress'
      ).mockRejectedValue(new IdempotencyItemAlreadyExistsError());
      const stubRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 + 10,
        inProgressExpiryTimestamp: 0,
        responseData: { response: false },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.COMPLETED,
      });
      const getRecordSpy = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'getRecord')
        .mockResolvedValue(stubRecord);

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toStrictEqual({ response: false });
      expect(getRecordSpy).toHaveBeenCalledTimes(1);
      expect(getRecordSpy).toHaveBeenCalledWith(event);
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'retries if the record is in an inconsistent state ($type)',
    async ({ type }) => {
      // Prepare
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, mockIdempotencyOptions)
          : middy(fnSuccessfull).use(
              makeHandlerIdempotent(mockIdempotencyOptions)
            );
      vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveInProgress'
      ).mockRejectedValue(new IdempotencyItemAlreadyExistsError());
      const stubRecordInconsistent = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 + 10,
        inProgressExpiryTimestamp: 0,
        responseData: { response: false },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.EXPIRED,
      });
      const stubRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 + 10,
        inProgressExpiryTimestamp: 0,
        responseData: { response: false },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.COMPLETED,
      });
      const getRecordSpy = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'getRecord')
        .mockResolvedValueOnce(stubRecordInconsistent)
        .mockResolvedValueOnce(stubRecord);

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toStrictEqual({ response: false });
      expect(getRecordSpy).toHaveBeenCalledTimes(2);
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'throws after all the retries have been exhausted if the record is in an inconsistent state ($type)',
    async ({ type }) => {
      // Prepare
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, mockIdempotencyOptions)
          : middy(fnSuccessfull).use(
              makeHandlerIdempotent(mockIdempotencyOptions)
            );
      vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveInProgress'
      ).mockRejectedValue(new IdempotencyItemAlreadyExistsError());
      const stubRecordInconsistent = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 + 10,
        inProgressExpiryTimestamp: 0,
        responseData: { response: false },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.EXPIRED,
      });
      const getRecordSpy = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'getRecord')
        .mockResolvedValue(stubRecordInconsistent);

      // Act & Assess
      await expect(handler(event, context)).rejects.toThrow(
        new IdempotencyInconsistentStateError(
          'Item has expired during processing and may not longer be valid.'
        )
      );
      expect(getRecordSpy).toHaveBeenCalledTimes(MAX_RETRIES + 1);
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'does not do anything if idempotency is disabled ($type)',
    async ({ type }) => {
      // Prepare
      process.env.POWERTOOLS_IDEMPOTENCY_DISABLED = 'true';
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, mockIdempotencyOptions)
          : middy(fnSuccessfull).use(
              makeHandlerIdempotent(mockIdempotencyOptions)
            );
      const saveInProgressSpy = vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveInProgress'
      );
      const saveSuccessSpy = vi.spyOn(
        mockIdempotencyOptions.persistenceStore,
        'saveSuccess'
      );

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toBe(true);
      expect(saveInProgressSpy).toHaveBeenCalledTimes(0);
      expect(saveSuccessSpy).toHaveBeenCalledTimes(0);
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'skips idempotency if no idempotency key is provided and throwOnNoIdempotencyKey is false ($type)',
    async ({ type }) => {
      // Prepare
      const options = {
        // Use a dedicated persistence store because this test uses a different
        // `IdempotencyConfig` and a persistence layer instance can only be
        // configured once - see `BasePersistenceLayer.configure()`
        persistenceStore: new PersistenceLayerTestClass(),
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
          throwOnNoIdempotencyKey: false,
        }),
      };
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, options)
          : middy(fnSuccessfull).use(makeHandlerIdempotent(options));
      const saveInProgressSpy = vi.spyOn(
        options.persistenceStore,
        'saveInProgress'
      );
      const saveSuccessSpy = vi.spyOn(options.persistenceStore, 'saveSuccess');

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toBe(true);
      expect(saveInProgressSpy).toHaveBeenCalledTimes(0);
      expect(saveSuccessSpy).toHaveBeenCalledTimes(0);
    }
  );

  it.each(
    [
      {
        case: 'an all-null multi-select list',
        eventKeyJmesPath: '[user, productId]',
      },
      {
        case: 'an all-null multi-select hash',
        eventKeyJmesPath: '{u: user, p: productId}',
      },
      { case: 'an empty string', eventKeyJmesPath: 'name' },
      { case: 'an empty list', eventKeyJmesPath: 'items' },
      { case: 'an empty object', eventKeyJmesPath: 'metadata' },
    ].flatMap((selection) => [
      { ...selection, type: 'wrapper' },
      { ...selection, type: 'middleware' },
    ])
  )(
    'runs the function without any persistence call when the idempotency key is $case ($type)',
    async ({ eventKeyJmesPath, type }) => {
      // Prepare
      const options = {
        // Use a dedicated persistence store because this test uses a different
        // `IdempotencyConfig` and a persistence layer instance can only be
        // configured once - see `BasePersistenceLayer.configure()`
        persistenceStore: new PersistenceLayerTestClass(),
        config: new IdempotencyConfig({ eventKeyJmesPath }),
      };
      const fn = vi.fn(
        async (request: typeof requestA, _context: Context) =>
          `done-${request.caller}`
      );
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fn, options)
          : middy(fn).use(makeHandlerIdempotent(options));

      // Act
      const first = await handler(requestA, context);
      const second = await handler(requestB, context);

      // Assess
      expect(first).toBe('done-dummy-a');
      expect(second).toBe('done-dummy-b');
      expect(options.persistenceStore._putRecord).not.toHaveBeenCalled();
      expect(options.persistenceStore._getRecord).not.toHaveBeenCalled();
      expect(options.persistenceStore._updateRecord).not.toHaveBeenCalled();
      expect(options.persistenceStore._deleteRecord).not.toHaveBeenCalled();
    }
  );

  it.each([
    { case: 'zero', eventKeyJmesPath: 'count' },
    { case: 'false', eventKeyJmesPath: 'enabled' },
    { case: 'a list of falsy values', eventKeyJmesPath: '[count, name]' },
    { case: 'an object with a falsy value', eventKeyJmesPath: '{n: name}' },
  ])(
    'keeps idempotency when the idempotency key is $case',
    async ({ eventKeyJmesPath }) => {
      // Prepare
      const options = {
        persistenceStore: new PersistenceLayerTestClass(),
        config: new IdempotencyConfig({ eventKeyJmesPath }),
      };
      const fn = vi.fn(async (_request: unknown, _context: Context) => 'done');
      const handler = makeIdempotent(fn, options);

      // Act
      await handler({ count: 0, enabled: false, name: '' }, context);

      // Assess
      expect(options.persistenceStore._putRecord).toHaveBeenCalledOnce();
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'throws when the idempotency key expression fails to evaluate ($type)',
    async ({ type }) => {
      // Prepare
      const options = {
        // Use a dedicated persistence store because this test uses a different
        // `IdempotencyConfig` and a persistence layer instance can only be
        // configured once - see `BasePersistenceLayer.configure()`
        persistenceStore: new PersistenceLayerTestClass(),
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'powertools_json(body)',
          throwOnNoIdempotencyKey: false,
        }),
      };
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, options)
          : middy(fnSuccessfull).use(makeHandlerIdempotent(options));

      // Act & Assess
      await expect(
        handler({ body: 'not json' }, context)
      ).rejects.toBeInstanceOf(FunctionEvaluationError);
    }
  );

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'passes keyPrefix correctly in idempotency handler ($type)',
    async ({ type }) => {
      // Prepare
      const keyPrefix = 'my-custom-prefix';
      const options = {
        // Use a dedicated persistence store because this test uses a different
        // `IdempotencyConfig` and a persistence layer instance can only be
        // configured once - see `BasePersistenceLayer.configure()`
        persistenceStore: new PersistenceLayerTestClass(),
        keyPrefix,
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
        }),
      };
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fnSuccessfull, options)
          : middy(fnSuccessfull).use(makeHandlerIdempotent(options));

      const configureSpy = vi.spyOn(options.persistenceStore, 'configure');

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toBe(true);
      expect(configureSpy).toHaveBeenCalledWith(
        expect.objectContaining({ keyPrefix })
      );
    }
  );

  it('uses the first argument when when wrapping an arbitrary function', async () => {
    // Prepare
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const arbitraryFn = makeIdempotent(
      async (foo: { bar: string }, baz: string) => `${foo.bar}${baz}`,
      {
        ...mockIdempotencyOptions,
        config,
      }
    );
    const saveInProgressSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    );
    const saveSuccessSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveSuccess'
    );
    const event = { bar: '123' };

    // Act
    const result = await arbitraryFn(event, '456');

    // Assess
    expect(result).toBe('123456');
    expect(saveInProgressSpy).toHaveBeenCalledTimes(1);
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      event,
      remainingTImeInMillis,
      withIdentity
    );
    expect(saveSuccessSpy).toHaveBeenCalledTimes(1);
    expect(saveSuccessSpy).toHaveBeenCalledWith(event, '123456', withIdentity);
  });

  it('completes nested operations under their own key prefix when sharing a persistence store', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const inner = makeIdempotent(async (_event: unknown) => 'inner', {
      persistenceStore,
      config,
      keyPrefix: 'inner',
    });
    const outer = makeIdempotent(
      async (event: unknown) => `outer:${await inner(event)}`,
      { persistenceStore, config, keyPrefix: 'outer' }
    );
    const event = { id: 'order-1' };

    // Act
    const result = await outer(event);

    // Assess
    expect(result).toBe('outer:inner');
    const putKeys = persistenceStore._putRecord.mock.calls.map(
      ([record]) => record.idempotencyKey
    );
    const updateKeys = persistenceStore._updateRecord.mock.calls.map(
      ([record]) => record.idempotencyKey
    );
    expect(putKeys).toEqual([
      expect.stringMatching(/^outer#/),
      expect.stringMatching(/^inner#/),
    ]);
    expect(updateKeys).toEqual([putKeys[1], putKeys[0]]);
  });

  it('completes a nested operation without a key prefix under the default prefix', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const inner = makeIdempotent(async (_event: unknown) => 'inner', {
      persistenceStore,
      config,
    });
    const outer = makeIdempotent(
      async (event: unknown) => `outer:${await inner(event)}`,
      { persistenceStore, config, keyPrefix: 'outer' }
    );

    // Act
    const result = await outer({ id: 'order-1' });

    // Assess
    expect(result).toBe('outer:inner');
    const putKeys = persistenceStore._putRecord.mock.calls.map(
      ([record]) => record.idempotencyKey
    );
    const updateKeys = persistenceStore._updateRecord.mock.calls.map(
      ([record]) => record.idempotencyKey
    );
    expect(putKeys).toEqual([
      expect.stringMatching(/^outer#/),
      expect.stringMatching(/^my-lambda-function#/),
    ]);
    expect(updateKeys).toEqual([putKeys[1], putKeys[0]]);
  });

  it('runs each operation under its own key prefix when they share a persistence store', async () => {
    // Prepare
    const persistenceStore = new CachePersistenceLayer({
      client: createCacheClient(),
    });
    const config = new IdempotencyConfig({ eventKeyJmesPath: 'id' });
    config.registerLambdaContext(context);
    const processUser = async (user: { id: string }) => ({
      profile: user.id,
    });
    const processProduct = async (product: { id: string }) => ({
      product: product.id,
    });
    const userIdempotently = makeIdempotent(processUser, {
      persistenceStore,
      config,
      operationName: 'processUser',
    });
    const productIdempotently = makeIdempotent(processProduct, {
      persistenceStore,
      config,
      operationName: 'processProduct',
    });

    // Act
    const user = await userIdempotently({ id: 'dummy-1' });
    const product = await productIdempotently({ id: 'dummy-1' });

    // Assess
    expect(user).toEqual({ profile: 'dummy-1' });
    expect(product).toEqual({ product: 'dummy-1' });
  });

  it.each([
    {
      case: 'the Lambda function name alone when the operationName option is not set',
      fn: async function processOrder(_order: unknown) {
        return true;
      },
      options: {},
      prefix: 'my-lambda-function',
    },
    {
      case: 'the operationName option',
      fn: async (_order: unknown) => true,
      options: { operationName: 'process-order' },
      prefix: 'my-lambda-function.process-order',
    },
    {
      case: 'the Lambda function name alone when the operationName option is blank',
      fn: async (_order: unknown) => true,
      options: { operationName: '  ' },
      prefix: 'my-lambda-function',
    },
    {
      case: 'the Lambda function name alone when the operationName option is undefined',
      fn: async (_order: unknown) => true,
      options: { operationName: undefined },
      prefix: 'my-lambda-function',
    },
    {
      case: 'the keyPrefix option over the operationName option',
      fn: async function processOrder(_order: unknown) {
        return true;
      },
      options: { operationName: 'process-order', keyPrefix: 'orders' },
      prefix: 'orders',
    },
  ])(
    'prefixes the records of an operation with $case',
    async ({ fn, options, prefix }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      const config = new IdempotencyConfig({});
      config.registerLambdaContext(context);
      const operation = makeIdempotent(fn, {
        ...options,
        persistenceStore,
        config,
      });

      // Act
      await operation({ id: 'order-1' });

      // Assess
      const [record] = persistenceStore._putRecord.mock.calls[0];
      expect(record.idempotencyKey).toMatch(
        new RegExp(`^${prefix.replace('.', '\\.')}#`)
      );
    }
  );

  it('keeps the default key prefix for a handler with a name', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const operation = makeIdempotent(
      async function processOrder(_event: unknown, _context: Context) {
        return true;
      },
      { persistenceStore }
    );

    // Act
    await operation(event, context);

    // Assess
    const [record] = persistenceStore._putRecord.mock.calls[0];
    expect(record.idempotencyKey).toMatch(/^my-lambda-function#/);
  });

  it('ignores the operationName option for a handler', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const operation = makeIdempotent(
      async (_event: unknown, _context: Context) => true,
      // @ts-expect-error - operationName is not part of the options of a handler
      { persistenceStore, operationName: 'process-order' }
    );

    // Act
    await operation(event, context);

    // Assess
    const [record] = persistenceStore._putRecord.mock.calls[0];
    expect(record.idempotencyKey).toMatch(/^my-lambda-function#/);
  });

  it('uses the specified argument as payload when wrapping an arbitrary function', async () => {
    // Prepare
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const arbitraryFn = makeIdempotent(
      async (foo: { bar: string }, baz: string) => `${foo.bar}${baz}`,
      {
        ...mockIdempotencyOptions,
        config,
        dataIndexArgument: 1,
      }
    );
    const saveInProgressSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    );
    const saveSuccessSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveSuccess'
    );
    const event = { bar: '123' };

    // Act
    const result = await arbitraryFn(event, '456');

    // Assess
    expect(result).toBe('123456');
    expect(saveInProgressSpy).toHaveBeenCalledTimes(1);
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      '456',
      remainingTImeInMillis,
      withIdentity
    );
    expect(saveSuccessSpy).toHaveBeenCalledTimes(1);
    expect(saveSuccessSpy).toHaveBeenCalledWith('456', '123456', withIdentity);
  });

  it('hashes the argument of the dataIndexArgument option when another argument looks like a Lambda context', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const saveInProgressSpy = vi.spyOn(persistenceStore, 'saveInProgress');
    const customer = { id: 'customer-1', getRemainingTimeInMillis: () => 123 };
    const operation = makeIdempotent(
      async (_metadata: { id: string }, _customer: typeof customer) => true,
      { persistenceStore, dataIndexArgument: 1 }
    );

    // Act
    await operation({ id: 'metadata-1' }, customer);

    // Assess
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      customer,
      undefined,
      withIdentity
    );
  });

  it('does not register an argument that looks like a Lambda context when the dataIndexArgument option is set', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({});
    const customer = { id: 'customer-1', getRemainingTimeInMillis: () => 123 };
    const operation = makeIdempotent(
      async (_metadata: { id: string }, _customer: typeof customer) => true,
      { persistenceStore, config, dataIndexArgument: 1 }
    );

    // Act
    await operation({ id: 'metadata-1' }, customer);

    // Assess
    expect(config.lambdaContext).toBeUndefined();
  });

  it('hashes the first argument when the second argument is null', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const saveInProgressSpy = vi.spyOn(persistenceStore, 'saveInProgress');
    const operation = makeIdempotent(
      async (_order: { id: string }, _callback: null) => true,
      { persistenceStore }
    );

    // Act
    await operation({ id: 'order-1' }, null);

    // Assess
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      { id: 'order-1' },
      undefined,
      withIdentity
    );
  });

  it('returns the function it was given when idempotency is disabled', () => {
    // Prepare
    process.env.POWERTOOLS_IDEMPOTENCY_DISABLED = 'true';

    // Act
    const operation = makeIdempotent(fnSuccessfull, mockIdempotencyOptions);

    // Assess
    expect(operation).toBe(fnSuccessfull);
  });

  it.each([
    {
      type: 'wrapper',
    },
    { type: 'middleware' },
  ])(
    'retries the acquisition when the existing record is deleted before it is read ($type)',
    async ({ type }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      persistenceStore._putRecord.mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError('Record already exists')
      );
      persistenceStore._getRecord.mockRejectedValueOnce(
        new IdempotencyItemNotFoundError('Record not found')
      );
      const fn = vi.fn(async (_event: unknown, _context: Context) => true);
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fn, { persistenceStore })
          : middy(fn).use(makeHandlerIdempotent({ persistenceStore }));

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toBe(true);
      expect(persistenceStore._putRecord).toHaveBeenCalledTimes(2);
      expect(fn).toHaveBeenCalledOnce();
    }
  );

  it('skips idempotency if error is thrown in the middleware', async () => {
    // Use a dedicated persistence store because this test uses a different
    // `IdempotencyConfig` and a persistence layer instance can only be
    // configured once - see `BasePersistenceLayer.configure()`
    const persistenceStore = new PersistenceLayerTestClass();
    const handler = middy(fnError).use(
      makeHandlerIdempotent({
        persistenceStore,
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
          throwOnNoIdempotencyKey: false,
        }),
      })
    );
    const deleteRecordSpy = vi.spyOn(persistenceStore, 'deleteRecord');

    await expect(handler(event, context)).rejects.toThrow();

    expect(deleteRecordSpy).toHaveBeenCalledTimes(0);
  });

  it('throws immediately if an object other than an error was thrown (wrapper)', async () => {
    // Prepare
    const fn = (_event: unknown, _context: Context) => {
      throw 'a string';
    };
    const handler = makeIdempotent(fn, mockIdempotencyOptions);

    const saveSuccessSpy = vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveSuccess'
    );

    // Act & Assess
    await expect(handler(event, context)).rejects.toThrow(
      new IdempotencyUnknownError(
        'An unknown error occurred while processing the request.'
      )
    );
    expect(saveSuccessSpy).toHaveBeenCalledTimes(0);
  });

  it('throws immediately if an object other than an error was thrown (middleware)', async () => {
    // Prepare
    const handler = middy(fnSuccessfull).use(
      makeHandlerIdempotent(mockIdempotencyOptions)
    );
    vi.spyOn(
      mockIdempotencyOptions.persistenceStore,
      'saveInProgress'
    ).mockImplementationOnce(() => {
      throw 'Something went wrong';
    });
    const stubRecordInconsistent = new IdempotencyRecord({
      idempotencyKey: 'idempotencyKey',
      expiryTimestamp: Date.now() / 1000 + 10,
      inProgressExpiryTimestamp: 0,
      responseData: { response: false },
      payloadHash: 'payloadHash',
      status: IdempotencyRecordStatus.EXPIRED,
    });
    const getRecordSpy = vi
      .spyOn(mockIdempotencyOptions.persistenceStore, 'getRecord')
      .mockResolvedValue(stubRecordInconsistent);

    // Act & Assess
    await expect(handler(event, context)).rejects.toThrow(
      new IdempotencyUnknownError(
        'An unknown error occurred while processing the request.'
      )
    );
    expect(getRecordSpy).toHaveBeenCalledTimes(0);
  });

  it('registers the durable context when provided a durable context', async () => {
    // Prepare
    const registerLambdaContextSpy = vi.spyOn(
      IdempotencyConfig.prototype,
      'registerLambdaContext'
    );
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => {},
      mockIdempotencyOptions
    );
    const mockDurableContext: DurableTestContext = {
      step: vi.fn(),
      lambdaContext: context,
    };

    // Act
    await handler(event, mockDurableContext);

    // Assess
    expect(registerLambdaContextSpy).toHaveBeenCalledOnce();
  });

  it('passes isReplay=true to handler when durable context is in ReplayMode', async () => {
    // Prepare
    const handleSpy = vi.spyOn(IdempotencyHandler.prototype, 'handle');
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => {},
      mockIdempotencyOptions
    );

    // Act
    await handler(event, durableReplayContext);

    // Assess
    expect(handleSpy).toHaveBeenCalledWith({ isReplay: true });
  });

  it('passes isReplay=fale to handler when durable context is in ExecutionMode', async () => {
    // Prepare
    const handleSpy = vi.spyOn(IdempotencyHandler.prototype, 'handle');
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => {},
      mockIdempotencyOptions
    );
    const mockDurableContext: DurableTestContext = {
      step: vi.fn(),
      lambdaContext: context,
      durableExecutionMode: 'ExecutionMode',
    };

    // Act
    await handler(event, mockDurableContext);

    // Assess
    expect(handleSpy).toHaveBeenCalledWith({ isReplay: false });
  });

  it('passes the durable execution ARN and context to the handler', async () => {
    // Prepare
    const handleSpy = vi.spyOn(IdempotencyHandler.prototype, 'handle');
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => {},
      mockIdempotencyOptions
    );
    const durableContext = createDurableContext(executionA, 'ExecutionMode');

    // Act
    await handler(event, durableContext);

    // Assess
    expect(handleSpy).toHaveBeenCalledWith({
      isReplay: false,
      durableExecutionArn: executionA,
      durableContext,
    });
  });

  it('stores the durable execution as the owner of the record without an in progress expiry', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => true,
      { persistenceStore }
    );

    // Act
    await handler(event, createDurableContext(executionA, 'ExecutionMode'));

    // Assess
    const [inProgressRecord] = persistenceStore._putRecord.mock.calls[0];
    const [completedRecord] = persistenceStore._updateRecord.mock.calls[0];
    expect(inProgressRecord).toEqual(
      expect.objectContaining({
        owner: executionA,
        inProgressExpiryTimestamp: undefined,
      })
    );
    expect(completedRecord.owner).toBe(executionA);
  });

  it.each([
    {
      case: 'saves the result',
      fn: async () => true,
      stepName: 'powertools-idempotency-save',
      persistenceCall: '_updateRecord',
    },
    {
      case: 'deletes the record',
      fn: async () => {
        throw new Error('Something went wrong');
      },
      stepName: 'powertools-idempotency-delete',
      persistenceCall: '_deleteRecord',
    },
  ] as const)(
    '$case in a durable step without retries after the function settles in a durable execution',
    async ({ fn, stepName, persistenceCall }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      const step = vi.fn(
        async (
          _name: string,
          stepFn: () => Promise<unknown>,
          _config: { retryStrategy: () => { shouldRetry: boolean } }
        ) => {
          expect(persistenceStore[persistenceCall]).not.toHaveBeenCalled();
          await stepFn();
          expect(persistenceStore[persistenceCall]).toHaveBeenCalledOnce();
        }
      );
      const handler = makeIdempotent(
        async (_event: unknown, _context: DurableTestContext) => fn(),
        { persistenceStore }
      );

      // Act
      await handler(
        event,
        createDurableContext(executionA, 'ExecutionMode', step)
      ).catch(() => {});

      // Assess
      expect(step).toHaveBeenCalledOnce();
      expect(step).toHaveBeenCalledWith(stepName, expect.any(Function), {
        retryStrategy: expect.any(Function),
      });
      const [, , { retryStrategy }] = step.mock.calls[0];
      expect(retryStrategy()).toEqual({ shouldRetry: false });
    }
  );

  it.each([
    {
      case: 'saving the result',
      fn: async () => true,
      persistenceCall: '_updateRecord',
      message: 'Failed to update success record to idempotency store',
    },
    {
      case: 'deleting the record',
      fn: async () => {
        throw new Error('Something went wrong');
      },
      persistenceCall: '_deleteRecord',
      message: 'Failed to delete record from idempotency store',
    },
  ] as const)(
    'throws the persistence layer error when $case fails in a durable step',
    async ({ fn, persistenceCall, message }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      persistenceStore[persistenceCall].mockRejectedValueOnce(
        new Error('Persistence failed')
      );
      // The durable execution SDK replaces the error of a failed step with its own
      const step = async (_name: string, stepFn: () => Promise<unknown>) => {
        try {
          await stepFn();
        } catch {
          throw new Error('StepError');
        }
      };
      const handler = makeIdempotent(
        async (_event: unknown, _context: DurableTestContext) => fn(),
        { persistenceStore }
      );

      // Act & Assess
      await expect(
        handler(event, createDurableContext(executionA, 'ExecutionMode', step))
      ).rejects.toMatchObject({
        name: 'IdempotencyPersistenceLayerError',
        message,
        cause: new Error('Persistence failed'),
      });
    }
  );

  it('throws the error of a durable step that fails without running the persistence call', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    // A step replayed from a failed checkpoint fails without running its function
    const step = async () => {
      throw new Error('StepError');
    };
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => true,
      { persistenceStore }
    );

    // Act & Assess
    await expect(
      handler(event, createDurableContext(executionA, 'ExecutionMode', step))
    ).rejects.toThrow('StepError');
    expect(persistenceStore._updateRecord).not.toHaveBeenCalled();
  });

  it('runs the persistence calls outside a durable step when the context has no durable execution ARN', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const step = vi.fn();
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => true,
      { persistenceStore }
    );

    // Act
    await handler(event, {
      step,
      lambdaContext: context,
      durableExecutionMode: 'ExecutionMode',
    });

    // Assess
    expect(step).not.toHaveBeenCalled();
    expect(persistenceStore._updateRecord).toHaveBeenCalledOnce();
  });

  it('runs a durable execution once when another execution with the same payload starts while it is suspended', async () => {
    // Prepare
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const client = createCacheClient();
    const shipOrder = vi.fn();
    const firstInvocation = createDurableContext(executionA, 'ExecutionMode');
    const handler = makeIdempotent(
      async (order: { id: string }, context: DurableTestContext) => {
        // A replay reads the result of the work from its checkpoint
        if (context.durableExecutionMode === 'ExecutionMode') {
          shipOrder(order.id);
        }
        // The first invocation is suspended by a wait and resumed by a replay
        if (context === firstInvocation) {
          await new Promise(() => {});
        }
        return { shipped: order.id };
      },
      { persistenceStore: new CachePersistenceLayer({ client }) }
    );
    const order = { id: 'order-1' };

    // Act & Assess
    void handler(order, firstInvocation);
    await vi.waitFor(() => expect(shipOrder).toHaveBeenCalledOnce());
    // Past the end of the first invocation of execution A
    vi.setSystemTime(Date.now() + 23_000);
    await expect(
      handler(order, createDurableContext(executionB, 'ExecutionMode'))
    ).rejects.toThrow(IdempotencyAlreadyInProgressError);
    await expect(
      handler(order, createDurableContext(executionA, 'ReplayMode'))
    ).resolves.toEqual({ shipped: 'order-1' });
    await expect(
      handler(order, createDurableContext(executionB, 'ExecutionMode'))
    ).resolves.toEqual({ shipped: 'order-1' });
    expect(shipOrder).toHaveBeenCalledOnce();
  });

  it.each([
    { outcome: 'fails', failA: true, outcomeOfA: new Error('A failed') },
    { outcome: 'succeeds', failA: false, outcomeOfA: { by: executionA } },
  ])(
    'keeps the DynamoDB record of the durable execution that took over an expired record when the previous owner $outcome',
    async ({ failA, outcomeOfA }) => {
      // Prepare
      vi.useFakeTimers({ toFake: ['Date'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const warn = vi.spyOn(console, 'warn');
      const ddbClient = new DynamoDBClient({});
      const client = mockClient(ddbClient);
      // A table with one item that evaluates the conditions of the persistence layer
      let item: Record<string, AttributeValue> | undefined;
      const conflict = () =>
        new ConditionalCheckFailedException({
          $metadata: { httpStatusCode: 400, requestId: 'req-1' },
          message: 'The conditional request failed',
          Item: item,
        });
      const throwWhenOwnedByAnother = (input: {
        ConditionExpression?: string;
        ExpressionAttributeValues?: Record<string, AttributeValue>;
      }) => {
        if (
          input.ConditionExpression !== undefined &&
          item?.owner !== undefined &&
          item.owner.S !== input.ExpressionAttributeValues?.[':owner']?.S
        ) {
          throw conflict();
        }
      };
      client.on(PutItemCommand).callsFake((input) => {
        if (
          item !== undefined &&
          Number(item.expiration.N) >=
            Number(input.ExpressionAttributeValues[':now'].N)
        ) {
          throw conflict();
        }
        item = input.Item;
        return {};
      });
      client.on(UpdateItemCommand).callsFake((input) => {
        throwWhenOwnedByAnother(input);
        item = {
          ...item,
          status: input.ExpressionAttributeValues[':status'],
          data: input.ExpressionAttributeValues[':response_data'],
        };
        return {};
      });
      client.on(DeleteItemCommand).callsFake((input) => {
        throwWhenOwnedByAnother(input);
        item = undefined;
        return {};
      });
      const executionC = executionA.replace(/a$/, 'c');
      const endA = createGate();
      const endB = createGate();
      const started: string[] = [];
      const handler = makeIdempotent(
        async (_order: { id: string }, context: DurableTestContext) => {
          const arn = context.executionContext?.durableExecutionArn ?? '';
          started.push(arn);
          if (arn === executionA) {
            await endA.gate;
            if (failA) throw new Error('A failed');
          }
          if (arn === executionB) await endB.gate;
          return { by: arn };
        },
        {
          persistenceStore: new DynamoDBPersistenceLayer({
            tableName: 'idempotency-table',
            awsSdkV3Client: ddbClient,
          }),
          config: new IdempotencyConfig({ expiresAfterSeconds: 60 }),
        }
      );
      const order = { id: 'order-1' };
      const run = (arn: string) =>
        handler(order, createDurableContext(arn, 'ExecutionMode'));

      // Act
      const a = run(executionA).catch((error: unknown) => error);
      await vi.waitFor(() => expect(started).toEqual([executionA]));
      // The record of execution A expires while its invocation is still running
      vi.setSystemTime(Date.now() + 61_000);
      const b = run(executionB);
      await vi.waitFor(() => expect(started).toEqual([executionA, executionB]));
      endA.open();

      // Assess
      await expect(a).resolves.toEqual(outcomeOfA);
      expect(item).toEqual(
        expect.objectContaining({
          status: { S: IdempotencyRecordStatus.INPROGRESS },
          owner: { S: executionB },
        })
      );
      await expect(run(executionC)).rejects.toThrow(
        IdempotencyAlreadyInProgressError
      );
      endB.open();
      await expect(b).resolves.toEqual({ by: executionB });
      expect(item?.data).toEqual(marshall({ data: { by: executionB } }).data);
      expect(started).toEqual([executionA, executionB]);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('another durable execution')
      );
    }
  );

  it.each([
    { outcome: 'fails', failA: true, outcomeOfA: new Error('A failed') },
    { outcome: 'succeeds', failA: false, outcomeOfA: { by: executionA } },
  ])(
    'keeps the cache record of the durable execution that took over an expired record when the previous owner $outcome',
    async ({ failA, outcomeOfA }) => {
      // Prepare
      vi.useFakeTimers({ toFake: ['Date'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const warn = vi.spyOn(console, 'warn');
      const executionC = executionA.replace(/a$/, 'c');
      const endA = createGate();
      const endB = createGate();
      const started: string[] = [];
      const handler = makeIdempotent(
        async (_order: { id: string }, context: DurableTestContext) => {
          const arn = String(context.executionContext?.durableExecutionArn);
          started.push(arn);
          if (arn === executionA) {
            await endA.gate;
            if (failA) throw new Error('A failed');
          }
          if (arn === executionB) await endB.gate;
          return { by: arn };
        },
        {
          persistenceStore: new CachePersistenceLayer({
            client: createCacheClient(),
          }),
          config: new IdempotencyConfig({ expiresAfterSeconds: 60 }),
        }
      );
      const order = { id: 'order-1' };
      const run = (arn: string) =>
        handler(order, createDurableContext(arn, 'ExecutionMode'));

      // Act
      const a = run(executionA).catch((error: unknown) => error);
      await vi.waitFor(() => expect(started).toEqual([executionA]));
      // The record of execution A expires while its invocation is still running
      vi.setSystemTime(Date.now() + 61_000);
      const b = run(executionB);
      await vi.waitFor(() => expect(started).toEqual([executionA, executionB]));
      endA.open();

      // Assess
      await expect(a).resolves.toEqual(outcomeOfA);
      await expect(run(executionC)).rejects.toThrow(
        IdempotencyAlreadyInProgressError
      );
      endB.open();
      await expect(b).resolves.toEqual({ by: executionB });
      // The stored record is the one of execution B, with its result
      await expect(run(executionC)).resolves.toEqual({ by: executionB });
      expect(started).toEqual([executionA, executionB]);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('another durable execution')
      );
    }
  );

  it.each([
    { write: 'update', fail: false, method: '_updateRecord' as const },
    { write: 'delete', fail: true, method: '_deleteRecord' as const },
  ])(
    'throws when the $write of a regular invocation finds an existing record',
    async ({ fail, method }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      persistenceStore[method].mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError('Record already exists')
      );
      const handler = makeIdempotent(
        async (_event: unknown, _context: Context) => {
          if (fail) throw new Error('Something went wrong');
          return true;
        },
        { persistenceStore }
      );

      // Act & Assess
      await expect(handler(event, context)).rejects.toThrow(
        IdempotencyPersistenceLayerError
      );
    }
  );

  it('rejects a durable replay when another execution owns the in progress record', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    persistenceStore._putRecord.mockRejectedValueOnce(
      new IdempotencyItemAlreadyExistsError(
        'Record is already in progress',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          status: IdempotencyRecordStatus.INPROGRESS,
          owner: executionB,
        })
      )
    );
    const fn = vi.fn();
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => fn(),
      { persistenceStore }
    );

    // Act & Assess
    await expect(
      handler(event, createDurableContext(executionA, 'ReplayMode'))
    ).rejects.toThrow(IdempotencyAlreadyInProgressError);
    expect(fn).not.toHaveBeenCalled();
  });

  it('resumes its own in progress record when a durable execution is retried before its first checkpoint', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    persistenceStore._putRecord.mockRejectedValueOnce(
      new IdempotencyItemAlreadyExistsError(
        'Record is already in progress',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          status: IdempotencyRecordStatus.INPROGRESS,
          owner: executionA,
        })
      )
    );
    const fn = vi.fn();
    const handler = makeIdempotent(
      async (_event: unknown, _context: DurableTestContext) => fn(),
      { persistenceStore }
    );

    // Act
    await handler(event, createDurableContext(executionA, 'ExecutionMode'));

    // Assess
    expect(fn).toHaveBeenCalledOnce();
  });

  it.each([
    { case: 'its own execution', owner: executionA },
    { case: 'another execution', owner: executionB },
    { case: 'an unknown execution', owner: undefined },
  ])(
    'returns the stored result when a durable replay finds a completed record of $case',
    async ({ owner }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      persistenceStore._putRecord.mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError(
          'Record already exists',
          new IdempotencyRecord({
            idempotencyKey: 'idempotencyKey',
            status: IdempotencyRecordStatus.COMPLETED,
            responseData: { shipped: 'order-1' },
            owner,
          })
        )
      );
      const fn = vi.fn();
      const handler = makeIdempotent(
        async (_event: unknown, _context: DurableTestContext) => fn(),
        { persistenceStore }
      );

      // Act
      const result = await handler(
        event,
        createDurableContext(executionA, 'ReplayMode')
      );

      // Assess
      expect(result).toEqual({ shipped: 'order-1' });
      expect(fn).not.toHaveBeenCalled();
    }
  );

  it.each([
    {
      case: 'a replay mode',
      data: { durableExecutionMode: 'ReplayMode' },
      owner: undefined,
    },
    {
      case: 'an execution ARN',
      data: { executionContext: { durableExecutionArn: executionA } },
      owner: executionA,
    },
  ])(
    'rejects a duplicate request when the ordinary data of an operation carries $case',
    async ({ data, owner }) => {
      // Prepare
      const persistenceStore = new PersistenceLayerTestClass();
      const config = new IdempotencyConfig({ eventKeyJmesPath: 'productId' });
      config.registerLambdaContext(context);
      persistenceStore._putRecord.mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError(
          'Record is already in progress',
          new IdempotencyRecord({
            idempotencyKey: 'idempotencyKey',
            status: IdempotencyRecordStatus.INPROGRESS,
            inProgressExpiryTimestamp: Date.now() + 10_000,
            owner,
          })
        )
      );
      const fn = vi.fn();
      const execute = makeIdempotent(
        async (_transactionId: string, _data: Record<string, unknown>) => fn(),
        { persistenceStore, config, dataIndexArgument: 1 }
      );

      // Act & Assess
      await expect(
        execute('dummy-tx', { productId: 'dummy-1', ...data })
      ).rejects.toThrow(IdempotencyAlreadyInProgressError);
      expect(fn).not.toHaveBeenCalled();
    }
  );

  it('does not make the execution ARN in the ordinary data of an operation the owner of its record', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({ eventKeyJmesPath: 'productId' });
    config.registerLambdaContext(context);
    const execute = makeIdempotent(
      async (_transactionId: string, _data: Record<string, unknown>) => true,
      { persistenceStore, config, dataIndexArgument: 1 }
    );

    // Act
    await execute('dummy-tx', {
      productId: 'dummy-1',
      executionContext: { durableExecutionArn: executionA },
    });

    // Assess
    const [record] = persistenceStore._putRecord.mock.calls[0];
    expect(record).toEqual(
      expect.objectContaining({
        owner: undefined,
        inProgressExpiryTimestamp: expect.any(Number),
      })
    );
  });

  it('keeps the payload and the registered context of an operation whose ordinary data looks like a Lambda context', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const saveInProgressSpy = vi.spyOn(persistenceStore, 'saveInProgress');
    const execute = makeIdempotent(
      async (_transactionId: string, _data: Record<string, unknown>) => true,
      { persistenceStore, config, dataIndexArgument: 1 }
    );
    const data = { productId: 'dummy-1', getRemainingTimeInMillis: 1 };

    // Act
    await execute('dummy-tx', data);

    // Assess
    expect(saveInProgressSpy).toHaveBeenCalledWith(
      data,
      remainingTImeInMillis,
      withIdentity
    );
    expect(config.lambdaContext).toBe(context);
  });

  it('completes the record it acquired when the wrapped function mutates its input', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const processOrder = makeIdempotent(
      async (order: { id: string; normalized?: boolean }) => {
        order.normalized = true;
        return { processed: order.id };
      },
      { persistenceStore, config }
    );

    // Act
    await processOrder({ id: 'order-1' });

    // Assess
    const [putRecord] = persistenceStore._putRecord.mock.calls[0];
    const [updateRecord] = persistenceStore._updateRecord.mock.calls[0];
    expect(updateRecord.idempotencyKey).toBe(putRecord.idempotencyKey);
  });

  it('deletes the record it acquired when the wrapped function mutates its input and throws', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const processOrder = makeIdempotent(
      async (order: { id: string; normalized?: boolean }) => {
        order.normalized = true;
        throw new Error('Something went wrong');
      },
      { persistenceStore, config }
    );

    // Act
    await expect(processOrder({ id: 'order-1' })).rejects.toThrow(
      'Something went wrong'
    );

    // Assess
    const [putRecord] = persistenceStore._putRecord.mock.calls[0];
    const [deleteRecord] = persistenceStore._deleteRecord.mock.calls[0];
    expect(deleteRecord.idempotencyKey).toBe(putRecord.idempotencyKey);
  });

  it('stores the validation hash it acquired when the wrapped function mutates a validated field', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    const config = new IdempotencyConfig({
      payloadValidationJmesPath: 'amount',
    });
    config.registerLambdaContext(context);
    const processOrder = makeIdempotent(
      async (order: { id: string; amount: number }) => {
        order.amount = order.amount * 100;
        return { processed: order.id };
      },
      { persistenceStore, config }
    );

    // Act
    await processOrder({ id: 'order-1', amount: 10 });

    // Assess
    const [putRecord] = persistenceStore._putRecord.mock.calls[0];
    const [updateRecord] = persistenceStore._updateRecord.mock.calls[0];
    expect(updateRecord.payloadHash).toBe(putRecord.payloadHash);
  });

  it('completes the existing record when the wrapped function mutates its input during a durable replay', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    persistenceStore._putRecord.mockRejectedValueOnce(
      new IdempotencyItemAlreadyExistsError(
        'Record is already in progress',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          status: IdempotencyRecordStatus.INPROGRESS,
        })
      )
    );
    const processOrder = makeIdempotent(
      async (
        order: { id: string; normalized?: boolean },
        _context: DurableTestContext
      ) => {
        order.normalized = true;
        return { processed: order.id };
      },
      { persistenceStore }
    );

    // Act
    await processOrder({ id: 'order-1' }, durableReplayContext);

    // Assess
    const [inProgressRecord] = persistenceStore._putRecord.mock.calls[0];
    const [updateRecord] = persistenceStore._updateRecord.mock.calls[0];
    expect(updateRecord.idempotencyKey).toBe(inProgressRecord.idempotencyKey);
  });

  it('deletes the existing record when the wrapped function mutates its input and throws during a durable replay', async () => {
    // Prepare
    const persistenceStore = new PersistenceLayerTestClass();
    persistenceStore._putRecord.mockRejectedValueOnce(
      new IdempotencyItemAlreadyExistsError(
        'Record is already in progress',
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          status: IdempotencyRecordStatus.INPROGRESS,
        })
      )
    );
    const processOrder = makeIdempotent(
      async (
        order: { id: string; normalized?: boolean },
        _context: DurableTestContext
      ) => {
        order.normalized = true;
        throw new Error('Something went wrong');
      },
      { persistenceStore }
    );

    // Act
    await expect(
      processOrder({ id: 'order-1' }, durableReplayContext)
    ).rejects.toThrow('Something went wrong');

    // Assess
    const [inProgressRecord] = persistenceStore._putRecord.mock.calls[0];
    const [deleteRecord] = persistenceStore._deleteRecord.mock.calls[0];
    expect(deleteRecord.idempotencyKey).toBe(inProgressRecord.idempotencyKey);
  });

  it('completes the record it acquired when the persistence layer overrides saveInProgress without the identity', async () => {
    // Prepare
    class OverridingPersistenceLayer extends PersistenceLayerTestClass {
      public async saveInProgress(
        data: JSONValue,
        remainingTimeInMillis?: number
      ): Promise<void> {
        await super.saveInProgress(data, remainingTimeInMillis);
      }
    }
    const persistenceStore = new OverridingPersistenceLayer();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const processOrder = makeIdempotent(
      async (order: { id: string; normalized?: boolean }) => {
        order.normalized = true;
        return { processed: order.id };
      },
      { persistenceStore, config }
    );

    // Act
    await processOrder({ id: 'order-1' });

    // Assess
    const [putRecord] = persistenceStore._putRecord.mock.calls[0];
    const [updateRecord] = persistenceStore._updateRecord.mock.calls[0];
    expect(updateRecord.idempotencyKey).toBe(putRecord.idempotencyKey);
  });

  it('completes the record it acquired when the persistence layer overrides saveSuccess and forwards the options', async () => {
    // Prepare
    class OverridingPersistenceLayer extends PersistenceLayerTestClass {
      public async saveSuccess(
        data: JSONValue,
        result: JSONValue,
        options?: PersistenceOperationOptions
      ): Promise<void> {
        await super.saveSuccess(data, result, options);
      }
    }
    const persistenceStore = new OverridingPersistenceLayer();
    const config = new IdempotencyConfig({});
    config.registerLambdaContext(context);
    const processOrder = makeIdempotent(
      async (order: { id: string; normalized?: boolean }) => {
        order.normalized = true;
        return { processed: order.id };
      },
      { persistenceStore, config }
    );

    // Act
    await processOrder({ id: 'order-1' });

    // Assess
    const [putRecord] = persistenceStore._putRecord.mock.calls[0];
    const [updateRecord] = persistenceStore._updateRecord.mock.calls[0];
    expect(updateRecord.idempotencyKey).toBe(putRecord.idempotencyKey);
  });

  it.each([
    { type: 'wrapper', includeItemOnConflict: true },
    { type: 'wrapper', includeItemOnConflict: false },
    { type: 'middleware', includeItemOnConflict: true },
    { type: 'middleware', includeItemOnConflict: false },
  ])(
    'caches completed composite-key records by sort key when replaying from DynamoDB ($type, item=$includeItemOnConflict)',
    async ({ type, includeItemOnConflict }) => {
      // Prepare
      const ddbClient = new DynamoDBClient({});
      const client = mockClient(ddbClient);
      const persistenceStore = new DynamoDBPersistenceLayer({
        tableName: 'idempotency-table',
        sortKeyAttr: 'sortKey',
        staticPkValue: 'idempotency#my-lambda-function',
        awsSdkV3Client: ddbClient,
      });
      const config = new IdempotencyConfig({
        eventKeyJmesPath: 'orderId',
        useLocalCache: true,
      });
      const fn = vi.fn(async (_req: { orderId: string }, _ctx: Context) => ({
        paid: false,
      }));
      const handler =
        type === 'wrapper'
          ? makeIdempotent(fn, { persistenceStore, config })
          : middy(fn).use(makeHandlerIdempotent({ persistenceStore, config }));
      const storedItem = (sortKey: string) =>
        marshall({
          id: 'idempotency#my-lambda-function',
          sortKey,
          status: IdempotencyRecordStatus.COMPLETED,
          expiration: Math.floor(Date.now() / 1000) + 3600,
          data: { paid: true },
        });

      let storedSortKey = '';
      client.on(PutItemCommand).callsFakeOnce((input) => {
        storedSortKey = input.Item.sortKey.S;
        throw new ConditionalCheckFailedException({
          $metadata: { httpStatusCode: 400, requestId: 'req-1' },
          message: 'Conditional check failed',
          ...(includeItemOnConflict ? { Item: storedItem(storedSortKey) } : {}),
        });
      });
      if (!includeItemOnConflict) {
        client
          .on(GetItemCommand)
          .callsFakeOnce(() => ({ Item: storedItem(storedSortKey) }));
      }

      // Act
      const firstResult = await handler({ orderId: 'order-1' }, context);
      const secondResult = await handler({ orderId: 'order-1' }, context);

      // Assess
      expect([firstResult, secondResult]).toEqual([
        { paid: true },
        { paid: true },
      ]);
      expect(fn).not.toHaveBeenCalled();
      expect(client.commandCalls(PutItemCommand)).toHaveLength(1);
      expect(client.commandCalls(GetItemCommand)).toHaveLength(
        includeItemOnConflict ? 0 : 1
      );
    }
  );
});
