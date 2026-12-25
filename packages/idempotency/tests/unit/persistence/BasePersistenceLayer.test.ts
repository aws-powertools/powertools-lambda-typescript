import { createHash } from 'node:crypto';
import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { PowertoolsFunctions } from '@aws-lambda-powertools/jmespath/functions';
import context from '@aws-lambda-powertools/testing-utils/context';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  IdempotencyConfig,
  IdempotencyItemAlreadyExistsError,
  IdempotencyKeyError,
  IdempotencyRecordStatus,
  IdempotencyValidationError,
} from '../../../src/index.js';
import { IdempotencyRecord } from '../../../src/persistence/index.js';
import type { IdempotencyConfigOptions } from '../../../src/types/index.js';
import { PersistenceLayerTestClass } from '../../helpers/idempotencyUtils.js';

vi.mock('node:crypto', () => ({
  createHash: vi.fn().mockReturnValue({
    update: vi.fn(),
    digest: vi.fn().mockReturnValue('mocked-hash'),
  }),
}));

describe('Class: BasePersistenceLayer', () => {
  beforeAll(() => {
    vi.useFakeTimers().setSystemTime(new Date());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'my-lambda-function');
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  describe('Method: constructor', () => {
    it('initializes with default values', () => {
      // Prepare & Act
      const persistenceLayer = new PersistenceLayerTestClass();

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe('my-lambda-function');
      expect(persistenceLayer).toEqual(
        expect.objectContaining({
          configured: false,
          expiresAfterSeconds: 3600,
          hashFunction: 'md5',
          payloadValidationEnabled: false,
          throwOnNoIdempotencyKey: false,
          useLocalCache: false,
        })
      );
    });

    it('initializes with empty key prefix if AWS_LAMBDA_FUNCTION_NAME is not in the environment variable', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);

      // Act
      const persistenceLayer = new PersistenceLayerTestClass();

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe('');
      expect(persistenceLayer).toEqual(
        expect.objectContaining({
          configured: false,
          expiresAfterSeconds: 3600,
          hashFunction: 'md5',
          payloadValidationEnabled: false,
          throwOnNoIdempotencyKey: false,
          useLocalCache: false,
        })
      );
    });
  });

  describe('Method: configure', () => {
    it('appends the function name to the idempotency key prefix', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config, functionName: 'my-function' });

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe(
        'my-lambda-function.my-function'
      );
    });

    it('resets the idempotency key prefix when configured without a prefix or function name', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({ config, keyPrefix: 'custom' });

      // Act
      persistenceLayer.configure({ config });

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe('my-lambda-function');
    });

    it('trims the function name before appending as key prefix', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config, functionName: ' my-function ' });

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe(
        'my-lambda-function.my-function'
      );
    });

    it('keeps the idempotency key prefix stable when configured multiple times with the same function name', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config, functionName: 'my-function' });
      persistenceLayer.configure({ config, functionName: 'my-function' });
      persistenceLayer.configure({ config, functionName: 'my-function' });

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe(
        'my-lambda-function.my-function'
      );
    });

    it('recomputes the idempotency key prefix from the base value when configured with a different function name', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config, functionName: 'operation-a' });
      persistenceLayer.configure({ config, functionName: 'operation-b' });

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe(
        'my-lambda-function.operation-b'
      );
    });

    it('appends custom prefix to the idempotence key prefix', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config, keyPrefix: 'my-custom-prefix' });

      // Assess
      expect(persistenceLayer.idempotencyKeyPrefix).toBe('my-custom-prefix');
    });

    it('uses default config when no option is provided', () => {
      // Prepare
      const config = new IdempotencyConfig({});
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });

      // Assess
      expect(persistenceLayer).toEqual(
        expect.objectContaining({
          configured: true,
          validationKeyJmesPath: undefined,
          payloadValidationEnabled: false,
          expiresAfterSeconds: 3600,
          throwOnNoIdempotencyKey: false,
          eventKeyJmesPath: '',
          useLocalCache: false,
          hashFunction: 'md5',
        })
      );
    });

    it('initializes the persistence layer with the provided configs', () => {
      // Prepare
      const configOptions: IdempotencyConfigOptions = {
        eventKeyJmesPath: 'eventKeyJmesPath',
        payloadValidationJmesPath: 'payloadValidationJmesPath',
        throwOnNoIdempotencyKey: true,
        expiresAfterSeconds: 100,
        useLocalCache: true,
        maxLocalCacheSize: 300,
        hashFunction: 'hashFunction',
        lambdaContext: context,
      };
      const config = new IdempotencyConfig(configOptions);
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });

      // Assess
      expect(persistenceLayer).toEqual(
        expect.objectContaining({
          configured: true,
          eventKeyJmesPath: 'eventKeyJmesPath',
          validationKeyJmesPath: 'payloadValidationJmesPath',
          payloadValidationEnabled: true,
          throwOnNoIdempotencyKey: true,
          expiresAfterSeconds: 100,
          useLocalCache: true,
          hashFunction: 'hashFunction',
        })
      );
    });

    it('returns the same config instance when called multiple times', () => {
      // Prepare
      const config = new IdempotencyConfig({
        eventKeyJmesPath: 'eventKeyJmesPath',
      });
      const secondConfig = new IdempotencyConfig({
        eventKeyJmesPath: 'secondEventKeyJmesPath',
      });
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });
      persistenceLayer.configure({ config: secondConfig });

      // Assess
      expect(persistenceLayer).toEqual(
        expect.objectContaining({
          configured: true,
          eventKeyJmesPath: 'eventKeyJmesPath',
        })
      );
    });

    it('logs a warning when reconfigured with a different configuration', () => {
      // Prepare
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => null);
      const config = new IdempotencyConfig({
        eventKeyJmesPath: 'eventKeyJmesPath',
      });
      const secondConfig = new IdempotencyConfig({
        eventKeyJmesPath: 'secondEventKeyJmesPath',
        expiresAfterSeconds: 60,
      });
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });
      persistenceLayer.configure({ config: secondConfig });

      // Assess
      expect(logWarningSpy).toHaveBeenCalledOnce();
      expect(logWarningSpy).toHaveBeenCalledWith(
        expect.stringContaining('eventKeyJmesPath, expiresAfterSeconds')
      );
    });

    it('logs the warning only once when reconfigured multiple times', () => {
      // Prepare
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => null);
      const config = new IdempotencyConfig({
        eventKeyJmesPath: 'eventKeyJmesPath',
      });
      const secondConfig = new IdempotencyConfig({
        eventKeyJmesPath: 'secondEventKeyJmesPath',
      });
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });
      persistenceLayer.configure({ config: secondConfig });
      persistenceLayer.configure({ config: secondConfig });

      // Assess
      expect(logWarningSpy).toHaveBeenCalledOnce();
    });

    it('does not log a warning when reconfigured with an equivalent configuration', () => {
      // Prepare
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => null);
      const config = new IdempotencyConfig({
        eventKeyJmesPath: 'eventKeyJmesPath',
      });
      const equivalentConfig = new IdempotencyConfig({
        eventKeyJmesPath: 'eventKeyJmesPath',
      });
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });
      persistenceLayer.configure({ config: equivalentConfig });

      // Assess
      expect(logWarningSpy).not.toHaveBeenCalled();
    });

    it('logs a warning listing every mismatched setting', () => {
      // Prepare
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => null);
      const config = new IdempotencyConfig({});
      const secondConfig = new IdempotencyConfig({
        eventKeyJmesPath: 'eventKeyJmesPath',
        payloadValidationJmesPath: 'payloadValidationJmesPath',
        throwOnNoIdempotencyKey: true,
        expiresAfterSeconds: 60,
        useLocalCache: true,
        maxLocalCacheSize: 100,
        hashFunction: 'sha256',
      });
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });
      persistenceLayer.configure({ config: secondConfig });

      // Assess
      expect(logWarningSpy).toHaveBeenCalledOnce();
      expect(logWarningSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'eventKeyJmesPath, payloadValidationJmesPath, throwOnNoIdempotencyKey, expiresAfterSeconds, useLocalCache, maxLocalCacheSize, hashFunction'
        )
      );
    });

    it('logs a warning when reconfigured with different custom JMESPath functions', () => {
      // Prepare
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => null);
      class MyFunctions extends PowertoolsFunctions {}
      const config = new IdempotencyConfig({});
      const secondConfig = new IdempotencyConfig({
        jmesPathOptions: new MyFunctions(),
      });
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      persistenceLayer.configure({ config });
      persistenceLayer.configure({ config: secondConfig });

      // Assess
      expect(logWarningSpy).toHaveBeenCalledOnce();
      expect(logWarningSpy).toHaveBeenCalledWith(
        expect.stringContaining('jmesPathOptions')
      );
    });
  });

  describe('Method: deleteRecord', () => {
    it('calls the _deleteRecord method with the correct arguments', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const baseIdempotencyRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        status: IdempotencyRecordStatus.EXPIRED,
      });
      const deleteRecordSpy = vi.spyOn(persistenceLayer, '_deleteRecord');

      // Act
      await persistenceLayer.deleteRecord({ foo: 'bar' });

      // Assess
      expect(deleteRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ...baseIdempotencyRecord,
          idempotencyKey: 'my-lambda-function#mocked-hash',
          status: IdempotencyRecordStatus.EXPIRED,
        })
      );
    });

    it('uses the provided identity instead of hashing the payload', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const deleteRecordSpy = vi.spyOn(persistenceLayer, '_deleteRecord');
      const identity = {
        idempotencyKey: 'my-lambda-function#resolved-hash',
        payloadHash: '',
      };

      // Act
      await persistenceLayer.deleteRecord({ foo: 'bar' }, { identity });

      // Assess
      expect(deleteRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'my-lambda-function#resolved-hash',
          status: IdempotencyRecordStatus.EXPIRED,
        })
      );
    });

    it('passes the owner to the _deleteRecord method when an owner is provided', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const deleteRecordSpy = vi.spyOn(persistenceLayer, '_deleteRecord');

      // Act
      await persistenceLayer.deleteRecord(
        { foo: 'bar' },
        { owner: 'durable-execution-arn' }
      );

      // Assess
      expect(deleteRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({ owner: 'durable-execution-arn' })
      );
    });

    it('skips the persistence store when the key expression selects no value', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
        }),
      });
      const deleteRecordSpy = vi.spyOn(persistenceLayer, '_deleteRecord');

      // Act
      await persistenceLayer.deleteRecord({ foo: 'bar' });

      // Assess
      expect(deleteRecordSpy).not.toHaveBeenCalled();
    });

    it('it deletes the record from the local cache', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          useLocalCache: true,
        }),
      });
      const baseIdempotencyRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        status: IdempotencyRecordStatus.EXPIRED,
      });
      await persistenceLayer.saveSuccess({ foo: 'bar' }, { bar: 'baz' });
      const deleteRecordSpy = vi.spyOn(persistenceLayer, '_deleteRecord');

      // Act
      await persistenceLayer.deleteRecord({ foo: 'bar' });

      // Assess
      expect(deleteRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ...baseIdempotencyRecord,
          idempotencyKey: 'my-lambda-function#mocked-hash',
          status: IdempotencyRecordStatus.EXPIRED,
        })
      );
    });
  });

  describe('Method: getRecordIdentity', () => {
    it('returns the idempotency key and the payload hash for the payload', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          payloadValidationJmesPath: 'foo',
        }),
      });

      // Act
      const identity = persistenceLayer.getRecordIdentity({ foo: 'bar' });

      // Assess
      expect(identity).toEqual({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        payloadHash: 'mocked-hash',
      });
    });

    it('returns an empty payload hash when payload validation is disabled', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      const identity = persistenceLayer.getRecordIdentity({ foo: 'bar' });

      // Assess
      expect(identity).toEqual({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        payloadHash: '',
      });
    });

    it('returns no identity when the key expression selects no value', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
        }),
      });

      // Act
      const identity = persistenceLayer.getRecordIdentity({ foo: 'bar' });

      // Assess
      expect(identity).toBeUndefined();
    });
  });

  describe('Method: getRecord', () => {
    it('calls the _getRecord method with the correct arguments', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'foo',
        }),
      });
      const getRecordSpy = vi.spyOn(persistenceLayer, '_getRecord');

      // Act
      await persistenceLayer.getRecord({ foo: 'bar' });

      // Assess
      expect(getRecordSpy).toHaveBeenCalledWith(
        'my-lambda-function#mocked-hash'
      );
    });

    it("throws an IdempotencyValidationError when the hashes don't match", async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          payloadValidationJmesPath: 'foo',
        }),
      });
      const existingRecord = new IdempotencyRecord({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.INPROGRESS,
        payloadHash: 'different-hash',
      });
      vi.spyOn(persistenceLayer, '_getRecord').mockReturnValue(existingRecord);

      // Act & Assess
      await expect(persistenceLayer.getRecord({ foo: 'bar' })).rejects.toThrow(
        new IdempotencyValidationError(
          'Payload does not match stored record for this event key',
          existingRecord
        )
      );
    });

    it('logs a warning when the idempotency key cannot be found', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          // This will cause the hash generation to fail because the event does not have a bar property
          eventKeyJmesPath: 'bar',
        }),
      });
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => ({}));

      // Act
      await persistenceLayer.getRecord({ foo: 'bar' });

      // Assess
      expect(logWarningSpy).toHaveBeenCalledWith(
        'No value found for idempotency_key. jmespath: bar'
      );
    });

    it('throws an error when throwOnNoIdempotencyKey is enabled and the key is not found', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          throwOnNoIdempotencyKey: true,
          // This will cause the hash generation to fail because the JMESPath expression will return an empty array
          eventKeyJmesPath: 'foo.bar',
        }),
      });

      // Act & Assess
      await expect(
        persistenceLayer.getRecord({ foo: { bar: [] } })
      ).rejects.toThrow(
        new IdempotencyKeyError(
          'No data found to create a hashed idempotency_key'
        )
      );
    });

    it.each([
      { case: 'null', data: { idempotencyKey: null } },
      { case: 'undefined', data: { idempotencyKey: undefined } },
      { case: 'an absent property', data: { foo: 'bar' } },
      { case: 'an empty string', data: { idempotencyKey: '' } },
      { case: 'an empty array', data: { idempotencyKey: [] } },
      {
        case: 'an object whose properties are all undefined',
        data: { idempotencyKey: { user: undefined } },
      },
      {
        case: 'an array whose values are all null',
        data: { idempotencyKey: [null, null] },
      },
    ])(
      'skips the persistence store when the key expression selects $case',
      async ({ data }) => {
        // Prepare
        const persistenceLayer = new PersistenceLayerTestClass();
        persistenceLayer.configure({
          config: new IdempotencyConfig({
            eventKeyJmesPath: 'idempotencyKey',
          }),
        });
        const getRecordSpy = vi.spyOn(persistenceLayer, '_getRecord');

        // Act
        const record = await persistenceLayer.getRecord(
          data as unknown as JSONValue
        );

        // Assess
        expect(record).toBeUndefined();
        expect(getRecordSpy).not.toHaveBeenCalled();
      }
    );

    it.each([
      { case: 'zero', data: { idempotencyKey: 0 } },
      { case: 'false', data: { idempotencyKey: false } },
    ])(
      'fetches the record when the key expression selects $case',
      async ({ data }) => {
        // Prepare
        const persistenceLayer = new PersistenceLayerTestClass();
        persistenceLayer.configure({
          config: new IdempotencyConfig({
            eventKeyJmesPath: 'idempotencyKey',
          }),
        });
        const getRecordSpy = vi.spyOn(persistenceLayer, '_getRecord');

        // Act
        await persistenceLayer.getRecord(data);

        // Assess
        expect(getRecordSpy).toHaveBeenCalledWith(
          'my-lambda-function#mocked-hash'
        );
      }
    );

    it('fetches the record when the payload has no key of its own and no key expression is configured', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({ config: new IdempotencyConfig({}) });
      const getRecordSpy = vi.spyOn(persistenceLayer, '_getRecord');

      // Act
      await persistenceLayer.getRecord({});

      // Assess
      expect(getRecordSpy).toHaveBeenCalledWith(
        'my-lambda-function#mocked-hash'
      );
    });

    it('uses the record from the local cache when called multiple times', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          useLocalCache: true,
        }),
      });
      const getRecordSpy = vi
        .spyOn(persistenceLayer, '_getRecord')
        .mockReturnValue(
          new IdempotencyRecord({
            idempotencyKey: 'my-lambda-function#mocked-hash',
            status: IdempotencyRecordStatus.COMPLETED,
            payloadHash: 'different-hash',
          })
        );

      // Act
      await persistenceLayer.getRecord({ foo: 'bar' });
      await persistenceLayer.getRecord({ foo: 'bar' });

      // Assess
      expect(getRecordSpy).toHaveBeenCalledTimes(1);
    });

    it('loads the value from the persistence layer when the record in the local cache has expired', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          useLocalCache: true,
        }),
      });
      const getRecordSpy = vi
        .spyOn(persistenceLayer, '_getRecord')
        .mockReturnValue(
          new IdempotencyRecord({
            idempotencyKey: 'my-lambda-function#mocked-hash',
            status: IdempotencyRecordStatus.EXPIRED,
            payloadHash: 'different-hash',
            expiryTimestamp: Date.now() / 1000 - 1,
          })
        );

      // Act
      await persistenceLayer.getRecord({ foo: 'bar' });
      await persistenceLayer.getRecord({ foo: 'bar' });

      // Assess
      expect(getRecordSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('Method: saveInProgress', () => {
    it('calls the _putRecord method with the correct arguments', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');
      const remainingTimeInMs = 2000;

      // Act
      await persistenceLayer.saveInProgress({ foo: 'bar' }, remainingTimeInMs);

      // Assess
      expect(putRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'my-lambda-function#mocked-hash',
          status: IdempotencyRecordStatus.INPROGRESS,
          expiryTimestamp: Math.trunc(Date.now() / 1000 + 3600),
          payloadHash: '',
          inProgressExpiryTimestamp: Date.now() + remainingTimeInMs,
          responseData: undefined,
        })
      );
    });

    it('uses the provided identity instead of hashing the payload', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');
      const identity = {
        idempotencyKey: 'my-lambda-function#resolved-hash',
        payloadHash: 'resolved-payload-hash',
      };

      // Act
      await persistenceLayer.saveInProgress({ foo: 'bar' }, 2000, {
        identity,
      });

      // Assess
      expect(putRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ...identity,
          status: IdempotencyRecordStatus.INPROGRESS,
        })
      );
    });

    it('stores an in progress expiry when no execution time is left', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');

      // Act
      await persistenceLayer.saveInProgress({ foo: 'bar' }, 0);

      // Assess
      expect(putRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          inProgressExpiryTimestamp: Date.now(),
        })
      );
    });

    it('skips the persistence store when the key expression selects no value', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
        }),
      });
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');

      // Act
      await persistenceLayer.saveInProgress({ foo: 'bar' }, 2000);

      // Assess
      expect(putRecordSpy).not.toHaveBeenCalled();
    });

    it('hashes the idempotency key before yielding to the event loop', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({}),
        keyPrefix: 'first',
      });
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');

      // Act
      const pending = persistenceLayer.saveInProgress({ foo: 'bar' }, 2000);
      persistenceLayer.idempotencyKeyPrefix = 'second';
      await pending;

      // Assess
      expect(putRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: 'first#mocked-hash' })
      );
    });

    it('logs a warning when unable to call remainingTimeInMillis() from the context', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => ({}));

      // Act
      await persistenceLayer.saveInProgress({ foo: 'bar' });

      // Assess
      expect(putRecordSpy).toHaveBeenCalledTimes(1);
      expect(logWarningSpy).toHaveBeenCalledWith(
        'Could not determine remaining time left. Did you call registerLambdaContext on IdempotencyConfig?'
      );
    });

    it('stores the owner without an in progress expiry or a warning when an owner is provided', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');
      const logWarningSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => ({}));

      // Act
      await persistenceLayer.saveInProgress({ foo: 'bar' }, undefined, {
        owner: 'durable-execution-arn',
      });

      // Assess
      expect(putRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: 'durable-execution-arn',
          inProgressExpiryTimestamp: undefined,
        })
      );
      expect(logWarningSpy).not.toHaveBeenCalled();
    });

    it('throws an `IdempotencyItemAlreadyExistsError` when there is already a completed record in the cache', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          useLocalCache: true,
        }),
      });
      const putRecordSpy = vi.spyOn(persistenceLayer, '_putRecord');
      await persistenceLayer.saveSuccess({ foo: 'bar' }, { bar: 'baz' });

      // Act & Assess
      expect(putRecordSpy).toHaveBeenCalledTimes(0);
      try {
        await persistenceLayer.saveInProgress({ foo: 'bar' });
      } catch (error) {
        if (error instanceof IdempotencyItemAlreadyExistsError) {
          expect(error.existingRecord).toEqual(
            expect.objectContaining({
              idempotencyKey: 'my-lambda-function#mocked-hash',
              status: IdempotencyRecordStatus.COMPLETED,
            })
          );
        }
      }
      expect.assertions(2);
    });
  });

  describe('Method: saveSuccess', () => {
    it('calls the _updateRecord method with the correct arguments', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const updateRecordSpy = vi.spyOn(persistenceLayer, '_updateRecord');
      const result = { bar: 'baz' };

      // Act
      await persistenceLayer.saveSuccess({ foo: 'bar' }, result);

      // Assess
      expect(updateRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'my-lambda-function#mocked-hash',
          status: IdempotencyRecordStatus.COMPLETED,
          expiryTimestamp: Math.trunc(Date.now() / 1000 + 3600),
          payloadHash: '',
          inProgressExpiryTimestamp: undefined,
          responseData: result,
        })
      );
    });

    it('uses the provided identity instead of hashing the payload', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const updateRecordSpy = vi.spyOn(persistenceLayer, '_updateRecord');
      const identity = {
        idempotencyKey: 'my-lambda-function#resolved-hash',
        payloadHash: 'resolved-payload-hash',
      };

      // Act
      await persistenceLayer.saveSuccess(
        { foo: 'bar' },
        { bar: 'baz' },
        { identity }
      );

      // Assess
      expect(updateRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ...identity,
          status: IdempotencyRecordStatus.COMPLETED,
        })
      );
    });

    it('keeps the owner on the completed record when an owner is provided', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const updateRecordSpy = vi.spyOn(persistenceLayer, '_updateRecord');

      // Act
      await persistenceLayer.saveSuccess(
        { foo: 'bar' },
        { bar: 'baz' },
        { owner: 'durable-execution-arn' }
      );

      // Assess
      expect(updateRecordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: 'durable-execution-arn',
          status: IdempotencyRecordStatus.COMPLETED,
        })
      );
    });

    it('skips the persistence store when the key expression selects no value', async () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          eventKeyJmesPath: 'idempotencyKey',
        }),
      });
      const updateRecordSpy = vi.spyOn(persistenceLayer, '_updateRecord');

      // Act
      await persistenceLayer.saveSuccess({ foo: 'bar' }, { bar: 'baz' });

      // Assess
      expect(updateRecordSpy).not.toHaveBeenCalled();
    });
  });

  describe('Method: processExistingRecord', () => {
    it('throws an error if the payload does not match the stored record', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          payloadValidationJmesPath: 'foo',
        }),
      });
      const existingRecord = new IdempotencyRecord({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.INPROGRESS,
        payloadHash: 'different-hash',
      });

      // Act & Assess
      expect(() =>
        persistenceLayer.processExistingRecord(existingRecord, { foo: 'bar' })
      ).toThrow(
        new IdempotencyValidationError(
          'Payload does not match stored record for this event key',
          existingRecord
        )
      );
    });

    it('returns if the payload matches the stored record', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          payloadValidationJmesPath: 'foo',
          useLocalCache: true,
        }),
      });
      const existingRecord = new IdempotencyRecord({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.INPROGRESS,
        payloadHash: 'mocked-hash',
      });

      // Act & Assess
      expect(() =>
        persistenceLayer.processExistingRecord(existingRecord, { foo: 'bar' })
      ).not.toThrow();
    });

    it('skips validation if payload validation is not enabled', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      const existingRecord = new IdempotencyRecord({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.INPROGRESS,
        payloadHash: 'different-hash',
      });

      // Act & Assess
      expect(() =>
        persistenceLayer.processExistingRecord(existingRecord, { foo: 'bar' })
      ).not.toThrow();
    });

    it('skips hashing if the payload is already an IdempotencyRecord', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();
      persistenceLayer.configure({
        config: new IdempotencyConfig({
          payloadValidationJmesPath: 'foo',
        }),
      });
      const existingRecord = new IdempotencyRecord({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.INPROGRESS,
        payloadHash: 'mocked-hash',
      });
      const payload = new IdempotencyRecord({
        idempotencyKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.INPROGRESS,
        payloadHash: 'mocked-hash',
      });

      // Act
      persistenceLayer.processExistingRecord(existingRecord, payload);
      expect(createHash).toHaveBeenCalledTimes(0);
    });

    it('caches an existing composite-key record under its sortKey when useLocalCache is enabled', async () => {
      // Prepare
      const layer = new PersistenceLayerTestClass();
      layer.configure({
        config: new IdempotencyConfig({ useLocalCache: true }),
      });
      const existingRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotency#my-lambda-function',
        sortKey: 'my-lambda-function#mocked-hash',
        status: IdempotencyRecordStatus.COMPLETED,
        expiryTimestamp: Math.floor(Date.now() / 1000) + 3600,
        responseData: { cached: true },
      });
      const getRecordSpy = vi.spyOn(layer, '_getRecord');

      // Act
      layer.processExistingRecord(existingRecord, { foo: 'bar' });
      const cachedRecord = await layer.getRecord({ foo: 'bar' });

      // Assess
      expect(cachedRecord).toBe(existingRecord);
      expect(getRecordSpy).not.toHaveBeenCalled();
    });
  });

  describe('Method: getExpiresAfterSeconds', () => {
    it('returns the configured value', () => {
      // Prepare
      const persistenceLayer = new PersistenceLayerTestClass();

      // Act
      const result = persistenceLayer.getExpiresAfterSeconds();

      // Assess
      expect(result).toBe(3600);
    });
  });
});
