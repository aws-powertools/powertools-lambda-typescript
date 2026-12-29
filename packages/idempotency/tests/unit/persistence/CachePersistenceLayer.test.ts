import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { IdempotencyRecordStatus } from '../../../src/constants.js';
import {
  IdempotencyItemAlreadyExistsError,
  IdempotencyItemNotFoundError,
  IdempotencyPersistenceConsistencyError,
} from '../../../src/errors.js';
import { IdempotencyRecord } from '../../../src/persistence/IdempotencyRecord.js';
import { CachePersistenceLayerTestClass } from '../../helpers/idempotencyUtils.js';

const getFutureTimestamp = (seconds: number): number =>
  Math.floor(Date.now() / 1000) + seconds;
const getFutureTimestampInMillis = (seconds: number): number =>
  getFutureTimestamp(seconds) * 1000;

const now = new Date('2026-01-01T00:00:00.000Z');
const dummyKey = 'someKey';
const client = {
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
};
const persistenceLayer = new CachePersistenceLayerTestClass({
  client,
});

describe('Class: CachePersistenceLayerTestClass', () => {
  beforeAll(() => {
    vi.useFakeTimers();
  });

  beforeEach(() => {
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  describe('Method: _putRecord', () => {
    it('puts a record with INPROGRESS status into the cache', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: record.expiryTimestamp,
        }),
        {
          PX: 10_000,
          NX: true,
          expiry: { type: 'PX', count: 10_000 },
          conditionalSet: 'onlyIfDoesNotExist',
        }
      );
    });

    it('expires an in progress record at its execution deadline', async () => {
      // Prepare
      const status = IdempotencyRecordStatus.INPROGRESS;
      const expiryTimestamp = getFutureTimestamp(10);
      const inProgressExpiryTimestamp = getFutureTimestampInMillis(5);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status,
        expiryTimestamp,
        inProgressExpiryTimestamp,
      });

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status,
          expiration: expiryTimestamp,
          in_progress_expiration: inProgressExpiryTimestamp,
        }),
        {
          PX: 5_000,
          NX: true,
          expiry: { type: 'PX', count: 5_000 },
          conditionalSet: 'onlyIfDoesNotExist',
        }
      );
    });

    it('expires an in progress record at a deadline between whole seconds', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
        inProgressExpiryTimestamp: Date.now() + 4_200,
      });

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        expect.any(String),
        expect.objectContaining({
          PX: 4_200,
          expiry: { type: 'PX', count: 4_200 },
        })
      );
    });

    it('never removes an in progress record before its deadline when the deadline is close to the overall expiry', async () => {
      // Prepare
      vi.setSystemTime(now.getTime() + 1);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(9),
        inProgressExpiryTimestamp: Date.now() + 8_001,
      });

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(dummyKey, expect.any(String), {
        PX: 8_001,
        NX: true,
        expiry: { type: 'PX', count: 8_001 },
        conditionalSet: 'onlyIfDoesNotExist',
      });
    });

    it('caps the in progress record expiry at the overall expiry', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
        inProgressExpiryTimestamp: getFutureTimestampInMillis(20),
      });

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        expect.any(String),
        expect.objectContaining({
          PX: 10_000,
          expiry: { type: 'PX', count: 10_000 },
        })
      );
    });

    it('puts record in the cache when using payload validation', async () => {
      // Prepare
      const persistenceLayerSpy = vi
        .spyOn(persistenceLayer, 'isPayloadValidationEnabled')
        .mockReturnValue(true);
      const expiryTimestamp = getFutureTimestamp(10);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp,
        payloadHash: 'someHash',
      });

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: expiryTimestamp,
          validation: 'someHash',
        }),
        {
          PX: 10_000,
          NX: true,
          expiry: { type: 'PX', count: 10_000 },
          conditionalSet: 'onlyIfDoesNotExist',
        }
      );
      persistenceLayerSpy.mockRestore();
    });

    it.each([
      { ownerAttr: undefined, storedAttr: 'owner' },
      { ownerAttr: 'someOwnerAttr', storedAttr: 'someOwnerAttr' },
    ])(
      'puts the record in the cache with its owner under $storedAttr',
      async ({ ownerAttr, storedAttr }) => {
        // Prepare
        const persistenceLayer = new CachePersistenceLayerTestClass({
          client,
          ownerAttr,
        });
        const expiryTimestamp = getFutureTimestamp(10);
        const record = new IdempotencyRecord({
          idempotencyKey: dummyKey,
          status: IdempotencyRecordStatus.INPROGRESS,
          expiryTimestamp,
          owner: 'durable-execution-arn',
        });
        client.set.mockResolvedValue('OK');

        // Act
        await persistenceLayer._putRecord(record);

        // Assess
        expect(client.set).toHaveBeenCalledWith(
          dummyKey,
          JSON.stringify({
            status: IdempotencyRecordStatus.INPROGRESS,
            expiration: expiryTimestamp,
            [storedAttr]: 'durable-execution-arn',
          }),
          expect.any(Object)
        );
      }
    );

    it('puts record in the cache with default expiry timestamp', async () => {
      // Prepare
      const status = IdempotencyRecordStatus.INPROGRESS;
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status,
      });

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status,
        }),
        {
          PX: 60 * 60 * 1000,
          NX: true,
          expiry: { type: 'PX', count: 60 * 60 * 1000 },
          conditionalSet: 'onlyIfDoesNotExist',
        }
      );
    });

    it('retries the write once when the record expires between the conflict and the read', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
      });
      client.set.mockResolvedValueOnce(null).mockResolvedValueOnce('OK');
      client.get.mockResolvedValueOnce(null);

      // Act
      await persistenceLayer._putRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledTimes(2);
      expect(client.set).toHaveBeenLastCalledWith(
        dummyKey,
        expect.any(String),
        {
          PX: 10_000,
          NX: true,
          expiry: { type: 'PX', count: 10_000 },
          conditionalSet: 'onlyIfDoesNotExist',
        }
      );
    });

    it('gives up after one retry when the record keeps vanishing', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
      });
      client.set.mockResolvedValue(null);
      client.get.mockResolvedValue(null);

      // Act & Assess
      await expect(persistenceLayer._putRecord(record)).rejects.toThrow(
        IdempotencyItemNotFoundError
      );
      expect(client.set).toHaveBeenCalledTimes(2);
    });

    it('propagates read errors other than a missing record', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
      });
      client.set.mockResolvedValueOnce(null);
      client.get.mockResolvedValueOnce('not json');

      // Act & Assess
      await expect(persistenceLayer._putRecord(record)).rejects.toThrow(
        IdempotencyPersistenceConsistencyError
      );
      expect(client.set).toHaveBeenCalledTimes(1);
    });

    it('throws error when item already exists and not expired', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
      });
      client.set.mockResolvedValue(null);
      client.get.mockResolvedValueOnce(
        JSON.stringify({
          status: IdempotencyRecordStatus.COMPLETED,
          expiration: getFutureTimestamp(10),
        })
      );

      // Act & Assess
      await expect(persistenceLayer._putRecord(record)).rejects.toThrow(
        `Failed to put record for already existing idempotency key: ${dummyKey}`
      );
    });

    it('throws error when item is in progress', async () => {
      // Prepare
      const inProgressExpiryTimestamp = getFutureTimestampInMillis(10);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp: getFutureTimestamp(10),
      });
      client.set.mockResolvedValue(null);
      client.get.mockResolvedValueOnce(
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          in_progress_expiration: inProgressExpiryTimestamp,
        })
      );

      // Act & Assess
      await expect(persistenceLayer._putRecord(record)).rejects.toThrow(
        IdempotencyItemAlreadyExistsError
      );
    });

    it('preserves an unexpired in-progress record without an execution deadline', async () => {
      // Prepare
      const expiryTimestamp = getFutureTimestamp(3600);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.INPROGRESS,
        expiryTimestamp,
      });
      const cacheClient = {
        get: vi.fn().mockResolvedValue(
          JSON.stringify({
            status: IdempotencyRecordStatus.INPROGRESS,
            expiration: expiryTimestamp,
          })
        ),
        set: vi.fn().mockResolvedValue('OK').mockResolvedValueOnce(null),
        del: vi.fn(),
      };
      const persistenceStore = new CachePersistenceLayerTestClass({
        client: cacheClient,
      });

      // Act
      const acquisition = persistenceStore._putRecord(record);

      // Assess
      await expect(acquisition).rejects.toThrow(
        IdempotencyItemAlreadyExistsError
      );
      expect(cacheClient.set).toHaveBeenCalledTimes(1);
    });

    it.each([
      { label: 'an elapsed execution deadline', deadline: 'elapsed' },
      { label: 'an execution deadline of zero', deadline: 'zero' },
    ])(
      'returns a present record with $label to the caller instead of overwriting it',
      async ({ deadline }) => {
        // Prepare
        const expiryTimestamp = getFutureTimestamp(3600);
        const record = new IdempotencyRecord({
          idempotencyKey: dummyKey,
          status: IdempotencyRecordStatus.INPROGRESS,
          expiryTimestamp,
          inProgressExpiryTimestamp: Date.now() + 60_000,
        });
        const cacheClient = {
          get: vi.fn().mockResolvedValue(
            JSON.stringify({
              status: IdempotencyRecordStatus.INPROGRESS,
              expiration: expiryTimestamp,
              in_progress_expiration:
                deadline === 'zero' ? 0 : Date.now() - 1000,
            })
          ),
          set: vi.fn().mockResolvedValueOnce(null),
          del: vi.fn(),
        };
        const persistenceStore = new CachePersistenceLayerTestClass({
          client: cacheClient,
        });

        // Act
        const acquisition = persistenceStore._putRecord(record);

        // Assess
        await expect(acquisition).rejects.toThrow(
          IdempotencyItemAlreadyExistsError
        );
        expect(cacheClient.set).toHaveBeenCalledTimes(1);
      }
    );

    it('does not overwrite a record completed after a stale read', async () => {
      // Prepare
      const store = new Map<string, string>();
      let releaseRead: (value: string | null) => void = () => {};
      const cacheClient = {
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        set: vi.fn(
          async (key: string, value: string, options?: { NX?: boolean }) => {
            if (options?.NX && store.has(key)) return null;
            store.set(key, value);
            return 'OK';
          }
        ),
        del: vi.fn(async (keys: string[]) => {
          for (const key of keys) store.delete(key);
          return keys.length;
        }),
      };
      const callerA = new CachePersistenceLayerTestClass({
        client: cacheClient,
      });
      const callerB = new CachePersistenceLayerTestClass({
        client: cacheClient,
      });
      const event = { id: 'order-1' };
      const remainingTimeInMillis = 2_000;

      // Act
      await callerA.saveInProgress(event, remainingTimeInMillis);
      const [recordKey] = store.keys();
      const staleRecord = store.get(recordKey) as string;
      // B's read is answered only after A completes and A's deadline passes
      cacheClient.get.mockImplementationOnce(
        () => new Promise<string | null>((resolve) => (releaseRead = resolve))
      );
      const acquisition = callerB.saveInProgress(event, remainingTimeInMillis);
      await vi.waitFor(() => expect(cacheClient.get).toHaveBeenCalledTimes(1));
      await callerA.saveSuccess(event, { processed: true });
      vi.setSystemTime(Date.now() + remainingTimeInMillis + 1_000);
      releaseRead(staleRecord);

      // Assess
      await expect(acquisition).rejects.toThrow(
        IdempotencyItemAlreadyExistsError
      );
      expect(JSON.parse(store.get(recordKey) as string)).toMatchObject({
        status: IdempotencyRecordStatus.COMPLETED,
        data: { processed: true },
      });
    });

    it('throws error when trying to put a non-INPROGRESS record', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(10),
      });

      // Act & Assess
      await expect(persistenceLayer._putRecord(record)).rejects.toThrow(
        'Only INPROGRESS records can be inserted with _putRecord'
      );
    });
  });

  describe('Method: _deleteRecord', () => {
    it('deletes a record from the cache', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
      });

      // Act
      await persistenceLayer._deleteRecord(record);

      // Assess
      expect(client.del).toHaveBeenCalledWith([dummyKey]);
    });

    it('deletes the record of a regular invocation without reading it first', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
      });

      // Act
      await persistenceLayer._deleteRecord(record);

      // Assess
      expect(client.get).not.toHaveBeenCalled();
    });

    it('deletes the record of the durable execution that owns it', async () => {
      // Prepare
      client.get.mockResolvedValue(
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: getFutureTimestamp(15),
          owner: 'durable-execution-arn',
        })
      );
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.EXPIRED,
        owner: 'durable-execution-arn',
      });

      // Act
      await persistenceLayer._deleteRecord(record);

      // Assess
      expect(client.del).toHaveBeenCalledWith([dummyKey]);
    });

    it.each([
      { case: 'the key holds no record', stored: null },
      {
        case: 'the stored record has no owner',
        stored: JSON.stringify({ status: IdempotencyRecordStatus.INPROGRESS }),
      },
      { case: 'the stored value cannot be parsed', stored: 'invalid-json' },
    ])(
      'deletes the record of a durable execution when $case',
      async ({ stored }) => {
        // Prepare
        client.get.mockResolvedValue(stored);
        const record = new IdempotencyRecord({
          idempotencyKey: dummyKey,
          status: IdempotencyRecordStatus.EXPIRED,
          owner: 'durable-execution-arn',
        });

        // Act
        await persistenceLayer._deleteRecord(record);

        // Assess
        expect(client.del).toHaveBeenCalledWith([dummyKey]);
      }
    );

    it('throws when the record to delete is owned by another durable execution', async () => {
      // Prepare
      client.get.mockResolvedValue(
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: getFutureTimestamp(15),
          owner: 'another-durable-execution-arn',
        })
      );
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.EXPIRED,
        owner: 'durable-execution-arn',
      });

      // Act & Assess
      await expect(persistenceLayer._deleteRecord(record)).rejects.toThrow(
        new IdempotencyItemAlreadyExistsError(
          `Failed to delete record owned by another durable execution for idempotency key: ${dummyKey}`
        )
      );
      expect(client.del).not.toHaveBeenCalled();
    });
  });

  describe('Method: _getRecord', () => {
    it('gets a record from the cache', async () => {
      // Prepare
      const status = IdempotencyRecordStatus.INPROGRESS;
      const expiryTimestamp = getFutureTimestamp(15);
      const inProgressExpiryTimestamp = getFutureTimestampInMillis(15);
      client.get.mockResolvedValue(
        JSON.stringify({
          status,
          expiration: expiryTimestamp,
          in_progress_expiration: inProgressExpiryTimestamp,
          validation: 'someHash',
          data: { some: 'data' },
        })
      );

      // Act
      const record = await persistenceLayer._getRecord(dummyKey);

      // Assess
      expect(client.get).toHaveBeenCalledWith(dummyKey);
      expect(record.getStatus()).toEqual(status);
      expect(record.expiryTimestamp).toEqual(expiryTimestamp);
      expect(record.inProgressExpiryTimestamp).toEqual(
        inProgressExpiryTimestamp
      );
      expect(record.payloadHash).toEqual('someHash');
      expect(record.getResponse()).toEqual({ some: 'data' });
    });

    it('gets the owner of the record from the cache', async () => {
      // Prepare
      client.get.mockResolvedValue(
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: getFutureTimestamp(15),
          owner: 'durable-execution-arn',
        })
      );

      // Act
      const record = await persistenceLayer._getRecord(dummyKey);

      // Assess
      expect(record.owner).toBe('durable-execution-arn');
    });

    it('gets a record returned as bytes by the client', async () => {
      // Prepare
      const expiryTimestamp = getFutureTimestamp(15);
      client.get.mockResolvedValue(
        new TextEncoder().encode(
          JSON.stringify({
            status: IdempotencyRecordStatus.COMPLETED,
            expiration: expiryTimestamp,
            data: { some: 'data' },
          })
        )
      );

      // Act
      const record = await persistenceLayer._getRecord(dummyKey);

      // Assess
      expect(record.getResponse()).toEqual({ some: 'data' });
    });

    it('throws IdempotencyItemNotFoundError when record does not exist', async () => {
      // Prepare
      client.get.mockResolvedValue(null);

      // Act & Assess
      await expect(persistenceLayer._getRecord(dummyKey)).rejects.toThrow(
        IdempotencyItemNotFoundError
      );
    });

    it('throws IdempotencyPersistenceConsistencyError when record is invalid JSON', async () => {
      // Prepare
      client.get.mockResolvedValue('invalid-json');

      // Act & Assess
      await expect(persistenceLayer._getRecord(dummyKey)).rejects.toThrow(
        IdempotencyPersistenceConsistencyError
      );
    });

    it('sets the parsing error as the cause when record is invalid JSON', async () => {
      // Prepare
      client.get.mockResolvedValue('invalid-json');

      // Act & Assess
      await expect(persistenceLayer._getRecord(dummyKey)).rejects.toMatchObject(
        {
          name: 'IdempotencyPersistenceConsistencyError',
          cause: expect.any(SyntaxError),
        }
      );
    });
  });

  describe('Method: _updateRecord', () => {
    it('updates a record in the cache', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: 'COMPLETED',
          expiration: record.expiryTimestamp,
        }),
        { PX: 15_000, expiry: { type: 'PX', count: 15_000 } }
      );
    });

    it('updates a record with null responseData', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
        responseData: undefined,
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: 'COMPLETED',
          expiration: record.expiryTimestamp,
        }),
        { PX: 15_000, expiry: { type: 'PX', count: 15_000 } }
      );
    });

    it('updates a record with valid responseData', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
        responseData: { key: 'value' },
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: 'COMPLETED',
          expiration: record.expiryTimestamp,
          data: record.responseData,
        }),
        { PX: 15_000, expiry: { type: 'PX', count: 15_000 } }
      );
    });

    it('keeps the payload hash when updating a record with payload validation', async () => {
      // Prepare
      const persistenceLayerSpy = vi
        .spyOn(persistenceLayer, 'isPayloadValidationEnabled')
        .mockReturnValue(true);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
        responseData: { key: 'value' },
        payloadHash: 'someHash',
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: 'COMPLETED',
          expiration: record.expiryTimestamp,
          data: record.responseData,
          validation: 'someHash',
        }),
        { PX: 15_000, expiry: { type: 'PX', count: 15_000 } }
      );
      persistenceLayerSpy.mockRestore();
    });

    it('keeps the owner when updating a record', async () => {
      // Prepare
      client.get.mockResolvedValue(
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: getFutureTimestamp(15),
          owner: 'durable-execution-arn',
        })
      );
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
        responseData: { key: 'value' },
        owner: 'durable-execution-arn',
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(
        dummyKey,
        JSON.stringify({
          status: 'COMPLETED',
          expiration: record.expiryTimestamp,
          data: record.responseData,
          owner: 'durable-execution-arn',
        }),
        { PX: 15_000, expiry: { type: 'PX', count: 15_000 } }
      );
    });

    it('updates the record of a regular invocation without reading it first', async () => {
      // Prepare
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
      });
      client.set.mockResolvedValue('OK');

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.get).not.toHaveBeenCalled();
    });

    it.each([
      { case: 'the key holds no record', stored: null },
      {
        case: 'the stored record has no owner',
        stored: JSON.stringify({ status: IdempotencyRecordStatus.INPROGRESS }),
      },
      { case: 'the stored value cannot be parsed', stored: 'invalid-json' },
    ])(
      'updates the record of a durable execution when $case',
      async ({ stored }) => {
        // Prepare
        client.get.mockResolvedValue(stored);
        client.set.mockResolvedValue('OK');
        const record = new IdempotencyRecord({
          idempotencyKey: dummyKey,
          status: IdempotencyRecordStatus.COMPLETED,
          expiryTimestamp: getFutureTimestamp(15),
          owner: 'durable-execution-arn',
        });

        // Act
        await persistenceLayer._updateRecord(record);

        // Assess
        expect(client.set).toHaveBeenCalledWith(
          dummyKey,
          JSON.stringify({
            status: 'COMPLETED',
            expiration: record.expiryTimestamp,
            owner: 'durable-execution-arn',
          }),
          { PX: 15_000, expiry: { type: 'PX', count: 15_000 } }
        );
      }
    );

    it('throws when the record to update is owned by another durable execution', async () => {
      // Prepare
      client.get.mockResolvedValue(
        JSON.stringify({
          status: IdempotencyRecordStatus.INPROGRESS,
          expiration: getFutureTimestamp(15),
          owner: 'another-durable-execution-arn',
        })
      );
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
        owner: 'durable-execution-arn',
      });

      // Act & Assess
      await expect(persistenceLayer._updateRecord(record)).rejects.toThrow(
        new IdempotencyItemAlreadyExistsError(
          `Failed to update record owned by another durable execution for idempotency key: ${dummyKey}`
        )
      );
      expect(client.set).not.toHaveBeenCalled();
    });

    it('propagates the error of the read made to check the owner', async () => {
      // Prepare
      client.get.mockRejectedValue(new Error('Connection lost'));
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: getFutureTimestamp(15),
        owner: 'durable-execution-arn',
      });

      // Act & Assess
      await expect(persistenceLayer._updateRecord(record)).rejects.toThrow(
        'Connection lost'
      );
      expect(client.set).not.toHaveBeenCalled();
    });

    it('expires a record written within a second of its expiry exactly at the expiry', async () => {
      // Prepare
      const expiryTimestamp = getFutureTimestamp(1);
      vi.setSystemTime(now.getTime() + 300);
      const record = new IdempotencyRecord({
        idempotencyKey: dummyKey,
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp,
      });

      // Act
      await persistenceLayer._updateRecord(record);

      // Assess
      expect(client.set).toHaveBeenCalledWith(dummyKey, expect.any(String), {
        PX: 700,
        expiry: { type: 'PX', count: 700 },
      });
    });
  });
});
