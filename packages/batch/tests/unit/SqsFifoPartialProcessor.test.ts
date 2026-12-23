import context from '@aws-lambda-powertools/testing-utils/context';
import type { SQSRecord } from 'aws-lambda';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FullBatchFailureError,
  processPartialResponse,
  processPartialResponseSync,
  SqsFifoMessageGroupShortCircuitError,
  SqsFifoPartialProcessor,
  SqsFifoPartialProcessorAsync,
  SqsFifoShortCircuitError,
} from '../../src/index.js';
import { SqsFifoProcessor } from '../../src/SqsFifoProcessor.js';
import type {
  BatchProcessingOptions,
  PartialItemFailureResponse,
} from '../../src/types.js';
import { sqsRecordFactory } from '../helpers/factories.js';
import { sqsRecordHandler } from '../helpers/handlers.js';

type ProcessorConfig = {
  name: string;
  processorClass:
    | typeof SqsFifoPartialProcessor
    | typeof SqsFifoPartialProcessorAsync;
  processFunction:
    | typeof processPartialResponse
    | typeof processPartialResponseSync;
  isAsync: boolean;
};

const processors: ProcessorConfig[] = [
  {
    name: 'Synchronous',
    processorClass: SqsFifoPartialProcessor,
    processFunction: processPartialResponseSync,
    isAsync: false,
  },
  {
    name: 'Asynchronous',
    processorClass: SqsFifoPartialProcessorAsync,
    processFunction: processPartialResponse,
    isAsync: true,
  },
];

// `SqsFifoProcessor` takes the base processing options, where `skipGroupOnError` is `never`:
// only the FIFO processors accept the option, and they pass their own options down at runtime.
const withSkipGroupOnError = {
  skipGroupOnError: true,
} as unknown as BatchProcessingOptions;
const withoutSkipGroupOnError = {
  skipGroupOnError: false,
} as unknown as BatchProcessingOptions;

describe('SQS FIFO Processors', () => {
  const ENVIRONMENT_VARIABLES = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ENVIRONMENT_VARIABLES };
  });

  afterAll(() => {
    process.env = ENVIRONMENT_VARIABLES;
  });

  for (const { name, processorClass, processFunction, isAsync } of processors) {
    describe(`${name} SQS FIFO batch processing`, () => {
      it('completes processing with no failures', async () => {
        // Prepare
        const firstRecord = sqsRecordFactory('success');
        const secondRecord = sqsRecordFactory('success');
        const event = { Records: [firstRecord, secondRecord] };
        const processor = new processorClass();

        // Act
        const result = isAsync
          ? await processFunction(event, sqsRecordHandler, processor)
          : (processFunction(
              event,
              sqsRecordHandler,
              processor
            ) as PartialItemFailureResponse);

        // Assess
        expect(result.batchItemFailures).toStrictEqual([]);
      });

      it('completes processing with some failures', async () => {
        // Prepare
        const firstRecord = sqsRecordFactory('success');
        const secondRecord = sqsRecordFactory('fail');
        const thirdRecord = sqsRecordFactory('success');
        const event = { Records: [firstRecord, secondRecord, thirdRecord] };
        const processor = new processorClass();

        // Act
        const result = isAsync
          ? await processFunction(event, sqsRecordHandler, processor)
          : (processFunction(
              event,
              sqsRecordHandler,
              processor
            ) as PartialItemFailureResponse);

        // Assess
        expect(result.batchItemFailures.length).toBe(2);
        expect(result.batchItemFailures[0].itemIdentifier).toBe(
          secondRecord.messageId
        );
        expect(result.batchItemFailures[1].itemIdentifier).toBe(
          thirdRecord.messageId
        );
        expect(processor.errors[1]).toMatchObject({
          name: 'SqsFifoShortCircuitError',
          message:
            'A previous record failed processing. The remaining records were not processed to avoid out-of-order delivery.',
        });
      });

      it('returns a result for every record when processing stops at the first failure', async () => {
        // Prepare
        const firstRecord = sqsRecordFactory('success');
        const secondRecord = sqsRecordFactory('fail');
        const thirdRecord = sqsRecordFactory('success');
        const fourthRecord = sqsRecordFactory('success');
        const processor = new processorClass();
        processor.register(
          [firstRecord, secondRecord, thirdRecord, fourthRecord],
          sqsRecordHandler
        );

        // Act
        const results = isAsync
          ? await processor.process()
          : processor.processSync();

        // Assess
        expect(results).toStrictEqual([
          ['success', firstRecord.body, firstRecord],
          ['fail', expect.any(String), secondRecord],
          ['fail', processor.errors[1].message, thirdRecord],
          ['fail', processor.errors[2].message, fourthRecord],
        ]);
        expect(processor.errors[1]).toBeInstanceOf(SqsFifoShortCircuitError);
        expect(processor.errors[2]).toBeInstanceOf(SqsFifoShortCircuitError);
      });

      it('continues processing and moves to the next group when `skipGroupOnError` is true', async () => {
        // Prepare
        const firstRecord = sqsRecordFactory('fail', '1');
        const secondRecord = sqsRecordFactory('success', '1');
        const thirdRecord = sqsRecordFactory('fail', '2');
        const fourthRecord = sqsRecordFactory('success', '2');
        const fifthRecord = sqsRecordFactory('success', '3');
        const event = {
          Records: [
            firstRecord,
            secondRecord,
            thirdRecord,
            fourthRecord,
            fifthRecord,
          ],
        };
        const processor = new processorClass();

        // Act
        const result = isAsync
          ? await processFunction(event, sqsRecordHandler, processor, {
              skipGroupOnError: true,
            })
          : (processFunction(event, sqsRecordHandler, processor, {
              skipGroupOnError: true,
            }) as PartialItemFailureResponse);

        // Assess
        expect(result.batchItemFailures.length).toBe(4);
        expect(result.batchItemFailures[0].itemIdentifier).toBe(
          firstRecord.messageId
        );
        expect(result.batchItemFailures[1].itemIdentifier).toBe(
          secondRecord.messageId
        );
        expect(result.batchItemFailures[2].itemIdentifier).toBe(
          thirdRecord.messageId
        );
        expect(result.batchItemFailures[3].itemIdentifier).toBe(
          fourthRecord.messageId
        );
        expect(processor.errors.length).toBe(4);
        expect(processor.errors[1]).toMatchObject({
          name: 'SqsFifoMessageGroupShortCircuitError',
          message:
            'A previous record from this message group failed processing',
        });
        expect(processor.errors[3]).toBeInstanceOf(
          SqsFifoMessageGroupShortCircuitError
        );
      });

      it('short circuits on the first failure when `skipGroupOnError` is false', async () => {
        // Prepare
        const firstRecord = sqsRecordFactory('success', '1');
        const secondRecord = sqsRecordFactory('fail', '2');
        const thirdRecord = sqsRecordFactory('success', '3');
        const fourthRecord = sqsRecordFactory('success', '4');
        const event = {
          Records: [firstRecord, secondRecord, thirdRecord, fourthRecord],
        };
        const processor = new processorClass();

        // Act
        const result = isAsync
          ? await processFunction(event, sqsRecordHandler, processor, {
              skipGroupOnError: false,
            })
          : (processFunction(event, sqsRecordHandler, processor, {
              skipGroupOnError: false,
            }) as PartialItemFailureResponse);

        // Assess
        expect(result.batchItemFailures.length).toBe(3);
        expect(result.batchItemFailures[0].itemIdentifier).toBe(
          secondRecord.messageId
        );
        expect(result.batchItemFailures[1].itemIdentifier).toBe(
          thirdRecord.messageId
        );
        expect(result.batchItemFailures[2].itemIdentifier).toBe(
          fourthRecord.messageId
        );
        expect(processor.errors.length).toBe(3);
        expect(processor.errors[1]).toBeInstanceOf(SqsFifoShortCircuitError);
      });

      it('reports every record in the response after a full batch failure', async () => {
        // Prepare
        const firstRecord = sqsRecordFactory('fail', '1');
        const secondRecord = sqsRecordFactory('success', '2');
        const processor = new processorClass();
        processor.register([firstRecord, secondRecord], sqsRecordHandler);

        // Act
        if (isAsync) {
          await expect(processor.process()).rejects.toThrowError(
            FullBatchFailureError
          );
        } else {
          expect(() => processor.processSync()).toThrowError(
            FullBatchFailureError
          );
        }

        // Assess
        expect(processor.response()).toStrictEqual({
          batchItemFailures: [
            { itemIdentifier: firstRecord.messageId },
            { itemIdentifier: secondRecord.messageId },
          ],
        });
      });

      it('clears the options of the previous invocation when registered without options', async () => {
        // Prepare
        const records = [sqsRecordFactory('fail', '1')];
        const handler = vi.fn((record: SQSRecord) => sqsRecordHandler(record));
        const processor = new processorClass();
        processor.register(records, handler, {
          context,
          throwOnFullBatchFailure: false,
        });
        if (isAsync) {
          await processor.process();
        } else {
          processor.processSync();
        }

        // Act
        processor.register(records, handler);

        // Assess
        if (isAsync) {
          await expect(processor.process()).rejects.toThrowError(
            FullBatchFailureError
          );
        } else {
          expect(() => processor.processSync()).toThrowError(
            FullBatchFailureError
          );
        }
        expect(handler).toHaveBeenLastCalledWith(records[0], undefined);
      });

      it('forgets the failed message groups of the previous invocation', async () => {
        // Prepare
        const failingRecord = sqsRecordFactory('fail', '1');
        const succeedingRecord = sqsRecordFactory('success', '1');
        const processor = new processorClass();
        const handler = vi.fn((record: SQSRecord) => sqsRecordHandler(record));
        const invocationOptions = {
          skipGroupOnError: true,
          throwOnFullBatchFailure: false,
        };
        const firstEvent = { Records: [failingRecord, succeedingRecord] };
        const secondEvent = { Records: [succeedingRecord] };
        if (isAsync) {
          await processFunction(
            firstEvent,
            handler,
            processor,
            invocationOptions
          );
        } else {
          processFunction(firstEvent, handler, processor, invocationOptions);
        }

        // Act
        const result = isAsync
          ? await processFunction(
              secondEvent,
              handler,
              processor,
              invocationOptions
            )
          : (processFunction(
              secondEvent,
              handler,
              processor,
              invocationOptions
            ) as PartialItemFailureResponse);

        // Assess
        expect(result).toStrictEqual({ batchItemFailures: [] });
        expect(handler).toHaveBeenLastCalledWith(succeedingRecord, undefined);
      });

      it('processes a record without message attributes', async () => {
        // Prepare
        const { attributes: _attributes, ...record } =
          sqsRecordFactory('success');
        const processor = new processorClass();
        processor.register([record], sqsRecordHandler);

        // Act
        const results = isAsync
          ? await processor.process()
          : processor.processSync();

        // Assess
        expect(results).toStrictEqual([['success', record.body, record]]);
      });
    });
  }

  it('continues processing and moves to the next group when `skipGroupOnError` is true', () => {
    // Prepare
    const firstRecord = sqsRecordFactory('fail', '1');
    const secondRecord = sqsRecordFactory('success', '2');
    const firstRecordAgain = sqsRecordFactory('success', '1');
    const event1 = {
      Records: [firstRecord, secondRecord],
    };
    const event2 = {
      Records: [firstRecordAgain],
    };
    const processor = new SqsFifoPartialProcessor();
    const fn = vi.fn((record) => {
      if (record.body.includes('fail')) {
        throw new Error('Processing failed');
      }

      return record;
    });

    // Act
    const result1 = processPartialResponseSync(event1, fn, processor, {
      skipGroupOnError: true,
      throwOnFullBatchFailure: false,
    });
    const result2 = processPartialResponseSync(event2, fn, processor, {
      skipGroupOnError: true,
      throwOnFullBatchFailure: false,
    });

    // Assess
    expect(result1.batchItemFailures.length).toBe(1);
    expect(result2.batchItemFailures.length).toBe(0);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('skips the current group only when the group failed and `skipGroupOnError` is enabled', () => {
    // Prepare
    const processor = new SqsFifoProcessor();
    processor.prepare();
    processor.setCurrentGroup('1');
    processor.addToFailedGroup('1');

    // Act & Assess
    expect(processor.shouldSkipCurrentGroup()).toBe(false);
    expect(processor.shouldSkipCurrentGroup(withoutSkipGroupOnError)).toBe(
      false
    );
    expect(processor.shouldSkipCurrentGroup(withSkipGroupOnError)).toBe(true);
  });

  it('records the current group as failed only when `skipGroupOnError` is enabled', () => {
    // Prepare
    const processor = new SqsFifoProcessor();
    processor.prepare();
    processor.setCurrentGroup('1');

    // Act
    processor.processFailureForCurrentGroup({});

    // Assess
    expect(processor.shouldSkipCurrentGroup(withSkipGroupOnError)).toBe(false);
  });
});
