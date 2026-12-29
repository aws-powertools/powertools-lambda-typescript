import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdempotencyRecordStatus, MAX_RETRIES } from '../../src/constants.js';
import { IdempotencyHandler } from '../../src/IdempotencyHandler.js';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyConfig,
  IdempotencyInconsistentStateError,
  IdempotencyItemAlreadyExistsError,
  IdempotencyItemNotFoundError,
  IdempotencyPersistenceLayerError,
} from '../../src/index.js';
import { IdempotencyRecord } from '../../src/persistence/index.js';
import { PersistenceLayerTestClass } from '../helpers/idempotencyUtils.js';

const mockFunctionToMakeIdempotent = vi.fn();
const mockResponseHook = vi
  .fn()
  .mockImplementation((response, _record) => response);
const mockFunctionPayloadToBeHashed = {};
const persistenceStore = new PersistenceLayerTestClass();
const mockIdempotencyOptions = {
  persistenceStore,
  config: new IdempotencyConfig({}),
};

const idempotentHandler = new IdempotencyHandler({
  functionToMakeIdempotent: mockFunctionToMakeIdempotent,
  functionPayloadToBeHashed: mockFunctionPayloadToBeHashed,
  persistenceStore: mockIdempotencyOptions.persistenceStore,
  functionArguments: [],
  idempotencyConfig: mockIdempotencyOptions.config,
});

describe('Class IdempotencyHandler', () => {
  const ENVIRONMENT_VARIABLES = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    process.env = { ...ENVIRONMENT_VARIABLES };
    vi.spyOn(console, 'debug').mockImplementation(() => null);
    vi.spyOn(console, 'warn').mockImplementation(() => null);
    vi.spyOn(console, 'error').mockImplementation(() => null);
  });

  afterAll(() => {
    process.env = ENVIRONMENT_VARIABLES;
  });

  describe('Method: determineResultFromIdempotencyRecord', () => {
    it.each([
      {
        keys: {
          idempotencyKey: 'idempotencyKey',
          sortKey: 'sk',
        },
        expectedErrorMsg:
          'There is already an execution in progress with idempotency key: idempotencyKey and sort key: sk',
        case: 'pk & sk',
      },
      {
        keys: {
          idempotencyKey: 'idempotencyKey',
        },
        expectedErrorMsg:
          'There is already an execution in progress with idempotency key: idempotencyKey',
        case: 'pk only',
      },
      {
        keys: {
          idempotencyKey: 'idempotencyKey',
          sortKey: 'idempotencyKey',
        },
        expectedErrorMsg:
          'There is already an execution in progress with idempotency key: idempotencyKey',
        case: 'sk as the key',
      },
    ])(
      'throws when the record is in progress and within expiry window ($case)',
      ({ keys, expectedErrorMsg }) => {
        // Prepare
        const stubRecord = new IdempotencyRecord({
          ...keys,
          expiryTimestamp: Date.now() / 1000 + 1, // should be in the future (in seconds)
          inProgressExpiryTimestamp: 0, // no in-progress deadline, so the expiry check is skipped
          responseData: { responseData: 'responseData' },
          payloadHash: 'payloadHash',
          status: IdempotencyRecordStatus.INPROGRESS,
        });

        // Act & Assess
        expect(stubRecord.isExpired()).toBe(false);
        expect(stubRecord.getStatus()).toBe(IdempotencyRecordStatus.INPROGRESS);
        expect(() =>
          idempotentHandler.determineResultFromIdempotencyRecord(stubRecord)
        ).toThrow(new IdempotencyAlreadyInProgressError(expectedErrorMsg));
        expect(mockResponseHook).not.toHaveBeenCalled();
      }
    );

    it('throws when the record is in progress and outside expiry window', () => {
      // Prepare
      const stubRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 + 1, // should be in the future (in seconds)
        inProgressExpiryTimestamp: Date.now() - 1000, // should be in the past (in milliseconds)
        responseData: { responseData: 'responseData' },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.INPROGRESS,
      });

      // Act & Assess
      expect(stubRecord.isExpired()).toBe(false);
      expect(stubRecord.getStatus()).toBe(IdempotencyRecordStatus.INPROGRESS);
      expect(() =>
        idempotentHandler.determineResultFromIdempotencyRecord(stubRecord)
      ).toThrow(IdempotencyInconsistentStateError);
      expect(mockResponseHook).not.toHaveBeenCalled();
    });

    it('throws when the idempotency record is expired', () => {
      // Prepare
      const stubRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 - 1, // should be in the past (in seconds)
        inProgressExpiryTimestamp: 0, // no in-progress deadline, so the expiry check is skipped
        responseData: { responseData: 'responseData' },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.EXPIRED,
      });

      // Act & Assess
      expect(stubRecord.isExpired()).toBe(true);
      expect(stubRecord.getStatus()).toBe(IdempotencyRecordStatus.EXPIRED);
      expect(() =>
        idempotentHandler.determineResultFromIdempotencyRecord(stubRecord)
      ).toThrow(IdempotencyInconsistentStateError);
      expect(mockResponseHook).not.toHaveBeenCalled();
    });

    it('calls the provided response hook', () => {
      // Prepare
      interface HandlerResponse {
        message: string;
        statusCode: number;
        headers?: Record<string, string>;
      }

      const responseHook = vi
        .fn()
        .mockImplementation(
          (response: JSONValue, record: IdempotencyRecord) => {
            const handlerResponse = response as unknown as HandlerResponse;
            handlerResponse.headers = {
              'x-idempotency-key': record.idempotencyKey,
            };
            return handlerResponse as unknown as JSONValue;
          }
        );

      const idempotentHandler = new IdempotencyHandler({
        functionToMakeIdempotent: mockFunctionToMakeIdempotent,
        functionPayloadToBeHashed: mockFunctionPayloadToBeHashed,
        persistenceStore: mockIdempotencyOptions.persistenceStore,
        functionArguments: [],
        idempotencyConfig: new IdempotencyConfig({
          responseHook,
        }),
      });

      const responseData = {
        message: 'Original message',
        statusCode: 200,
      };

      const stubRecord = new IdempotencyRecord({
        idempotencyKey: 'test-key',
        responseData,
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.COMPLETED,
      });

      // Act
      const result =
        idempotentHandler.determineResultFromIdempotencyRecord(stubRecord);

      // Assess
      expect(responseHook).toHaveBeenCalledOnce();
      expect(result).toEqual({
        message: 'Original message',
        statusCode: 200,
        headers: {
          'x-idempotency-key': 'test-key',
        },
      });
      // The hook receives a copy, so the response of the record is left untouched
      expect(responseData).toEqual({
        message: 'Original message',
        statusCode: 200,
      });
    });
  });

  describe('Method: handle', () => {
    it('throws without retrying when the record fetched from the store is in progress', async () => {
      // Prepare
      const saveInProgressSpy = vi
        .spyOn(persistenceStore, 'saveInProgress')
        .mockRejectedValueOnce(new IdempotencyItemAlreadyExistsError());
      vi.spyOn(persistenceStore, 'getRecord').mockResolvedValueOnce(
        new IdempotencyRecord({
          idempotencyKey: 'idempotencyKey',
          status: IdempotencyRecordStatus.INPROGRESS,
          expiryTimestamp: Date.now() / 1000 + 3600,
        })
      );

      // Act & Assess
      await expect(idempotentHandler.handle()).rejects.toThrow(
        IdempotencyAlreadyInProgressError
      );
      expect(saveInProgressSpy).toHaveBeenCalledTimes(1);
    });

    it('returns the existing record when IdempotencyAlreadyInProgressError is thrown', async () => {
      // Prepare
      const saveInProgressSpy = vi
        .spyOn(persistenceStore, 'saveInProgress')
        .mockRejectedValueOnce(
          new IdempotencyItemAlreadyExistsError(
            'Failed to put record for already existing idempotency key: idempotence-key',
            new IdempotencyRecord({
              idempotencyKey: 'key',
              status: IdempotencyRecordStatus.COMPLETED,
              responseData: 'Hi',
            })
          )
        );
      const getRecordSpy = vi.spyOn(persistenceStore, 'getRecord');

      // Act & Assess
      await expect(idempotentHandler.handle()).resolves.toEqual('Hi');
      expect(saveInProgressSpy).toHaveBeenCalledTimes(1);
      expect(getRecordSpy).toHaveBeenCalledTimes(0);
    });

    it('retries the acquisition when the existing record is deleted before it is read', async () => {
      // Prepare
      const saveInProgressSpy = vi
        .spyOn(persistenceStore, 'saveInProgress')
        .mockRejectedValueOnce(new IdempotencyItemAlreadyExistsError())
        .mockResolvedValueOnce();
      vi.spyOn(persistenceStore, 'getRecord').mockRejectedValueOnce(
        new IdempotencyItemNotFoundError('Record not found')
      );
      mockFunctionToMakeIdempotent.mockResolvedValueOnce('result');

      // Act
      const result = await idempotentHandler.handle();

      // Assess
      expect(result).toBe('result');
      expect(saveInProgressSpy).toHaveBeenCalledTimes(2);
    });

    it('throws an IdempotencyInconsistentStateError when the existing record is deleted before it is read', async () => {
      // Prepare
      vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValue(
        new IdempotencyItemAlreadyExistsError()
      );
      vi.spyOn(persistenceStore, 'getRecord').mockRejectedValue(
        new IdempotencyItemNotFoundError('Record not found')
      );

      // Act & Assess
      await expect(idempotentHandler.handle()).rejects.toThrow(
        new IdempotencyInconsistentStateError(
          'An existing idempotency record was deleted before we could fetch it.'
        )
      );
    });

    it('throws the original error when the existing record cannot be read', async () => {
      // Prepare
      vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError()
      );
      vi.spyOn(persistenceStore, 'getRecord').mockRejectedValueOnce(
        new Error('Connection reset')
      );

      // Act & Assess
      await expect(idempotentHandler.handle()).rejects.toThrow(
        new Error('Connection reset')
      );
    });

    it('runs the function when the store has no record to return', async () => {
      // Prepare
      vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError()
      );
      vi.spyOn(persistenceStore, 'getRecord').mockResolvedValueOnce(undefined);
      mockFunctionToMakeIdempotent.mockResolvedValueOnce('result');

      // Act
      const result = await idempotentHandler.handle();

      // Assess
      expect(result).toBe('result');
    });

    it('retries and runs the function when the in-progress record has an expired deadline', async () => {
      // Prepare
      const saveInProgressSpy = vi
        .spyOn(persistenceStore, 'saveInProgress')
        .mockRejectedValueOnce(
          new IdempotencyItemAlreadyExistsError(
            'Failed to put record for already existing idempotency key: idempotencyKey',
            new IdempotencyRecord({
              idempotencyKey: 'idempotencyKey',
              status: IdempotencyRecordStatus.INPROGRESS,
              expiryTimestamp: Date.now() / 1000 + 3600, // should be in the future (in seconds)
              inProgressExpiryTimestamp: Date.now() - 1000, // should be in the past (in milliseconds)
            })
          )
        )
        .mockResolvedValueOnce();
      vi.spyOn(persistenceStore, 'saveSuccess').mockResolvedValueOnce();
      mockFunctionToMakeIdempotent.mockResolvedValueOnce('result');

      // Act
      const result = await idempotentHandler.handle();

      // Assess
      expect(result).toBe('result');
      expect(saveInProgressSpy).toHaveBeenCalledTimes(2);
      expect(mockFunctionToMakeIdempotent).toHaveBeenCalledTimes(1);
    });

    it('retries until max retries are exhausted when IdempotencyInconsistentStateError is thrown', async () => {
      // Prepare
      const mockProcessIdempotency = vi
        .spyOn(persistenceStore, 'saveInProgress')
        .mockRejectedValue(new IdempotencyItemAlreadyExistsError());
      vi.spyOn(persistenceStore, 'getRecord').mockResolvedValue(
        new IdempotencyRecord({
          status: IdempotencyRecordStatus.EXPIRED,
          idempotencyKey: 'idempotencyKey',
        })
      );

      // Act & Assess
      await expect(idempotentHandler.handle()).rejects.toThrow(
        IdempotencyInconsistentStateError
      );
      expect(mockProcessIdempotency).toHaveBeenCalledTimes(MAX_RETRIES + 1);
    });

    it('allows execution when isReplay is true and there is IN PROGRESS record', async () => {
      // Prepare
      // Mock saveInProgress to simulate an existing IN_PROGRESS record
      vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError(
          'Record exists',
          new IdempotencyRecord({
            idempotencyKey: 'test-key',
            status: IdempotencyRecordStatus.INPROGRESS,
            expiryTimestamp: Date.now() / 1000 + 10,
          })
        )
      );

      // Act
      await idempotentHandler.handle({ isReplay: true });

      // Assess
      expect(mockFunctionToMakeIdempotent).toBeCalled();
    });

    it('raises an IdempotencyAlreadyInProgressError error when isReplay is false and there is an IN PROGRESS record', async () => {
      // Prepare
      // Mock saveInProgress to simulate an existing IN_PROGRESS record
      vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValueOnce(
        new IdempotencyItemAlreadyExistsError(
          'Record exists',
          new IdempotencyRecord({
            idempotencyKey: 'test-key',
            status: IdempotencyRecordStatus.INPROGRESS,
            expiryTimestamp: Date.now() / 1000 + 10,
          })
        )
      );

      // Act & Assess
      await expect(
        idempotentHandler.handle({ isReplay: false })
      ).rejects.toThrow(IdempotencyAlreadyInProgressError);
    });

    it('returns the result of the original durable execution when another durable execution with the same payload is invoked', async () => {
      // Prepare
      vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValue(
        new IdempotencyItemAlreadyExistsError()
      );

      const stubRecord = new IdempotencyRecord({
        idempotencyKey: 'idempotencyKey',
        expiryTimestamp: Date.now() / 1000 + 10,
        inProgressExpiryTimestamp: 0,
        responseData: { response: false },
        payloadHash: 'payloadHash',
        status: IdempotencyRecordStatus.COMPLETED,
      });
      const getRecordSpy = vi
        .spyOn(persistenceStore, 'getRecord')
        .mockResolvedValue(stubRecord);

      // Act
      const result = await idempotentHandler.handle({ isReplay: false });

      // Assess
      expect(result).toStrictEqual({ response: false });
      expect(getRecordSpy).toHaveBeenCalledTimes(1);
      expect(getRecordSpy).toHaveBeenCalledWith(mockFunctionPayloadToBeHashed);
    });
  });

  describe('Method: getFunctionResult', () => {
    it('stores the completed result and returns the value of the idempotent function', async () => {
      // Prepare
      mockFunctionToMakeIdempotent.mockResolvedValue('result');
      const mockSaveSuccessfulResult = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'saveSuccess')
        .mockResolvedValue();

      // Act & Assess
      await expect(idempotentHandler.getFunctionResult()).resolves.toBe(
        'result'
      );
      expect(mockSaveSuccessfulResult).toHaveBeenCalledTimes(1);
    });

    it('deletes the in progress record and throws when the idempotent function throws', async () => {
      // Prepare
      mockFunctionToMakeIdempotent.mockRejectedValue(new Error('Some error'));
      const mockDeleteInProgress = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'deleteRecord')
        .mockResolvedValue();

      // Act & Assess
      await expect(idempotentHandler.getFunctionResult()).rejects.toThrow(
        Error
      );
      expect(mockDeleteInProgress).toHaveBeenCalledTimes(1);
    });

    it('throws and wraps the error thrown by the underlying deleteRecord', async () => {
      // Prepare
      mockFunctionToMakeIdempotent.mockRejectedValue(new Error('Some error'));
      const mockDeleteInProgress = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'deleteRecord')
        .mockRejectedValue(new Error('Some error'));

      // Act & Assess
      await expect(idempotentHandler.getFunctionResult()).rejects.toMatchObject(
        {
          name: 'IdempotencyPersistenceLayerError',
          message: 'Failed to delete record from idempotency store',
          cause: new Error('Some error'),
        }
      );
      expect(mockDeleteInProgress).toHaveBeenCalledTimes(1);
    });

    it('throws and wraps the error thrown by the underlying saveSuccessfulResult', async () => {
      // Prepare
      mockFunctionToMakeIdempotent.mockResolvedValue('result');
      const mockSaveSuccessfulResult = vi
        .spyOn(mockIdempotencyOptions.persistenceStore, 'saveSuccess')
        .mockRejectedValue(new Error('Some error'));

      // Act & Assess
      await expect(idempotentHandler.getFunctionResult()).rejects.toThrow(
        IdempotencyPersistenceLayerError
      );
      expect(mockSaveSuccessfulResult).toHaveBeenCalledTimes(1);
    });
  });
});
