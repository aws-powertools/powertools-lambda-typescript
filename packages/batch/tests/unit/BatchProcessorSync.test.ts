import context from '@aws-lambda-powertools/testing-utils/context';
import type { SQSRecord } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import {
  AsyncHandlerNotSupportedError,
  BatchProcessorSync,
  EventType,
  FullBatchFailureError,
  processPartialResponseSync,
  SqsFifoPartialProcessor,
} from '../../src/index.js';
import type { BaseRecord } from '../../src/types.js';
import { sqsRecordFactory } from '../helpers/factories.js';
import {
  asyncSqsRecordHandler,
  sqsRecordHandler,
} from '../helpers/handlers.js';

describe('Class: BatchProcessorSync', () => {
  it('throws when the record handler returns a promise', () => {
    // Prepare
    const records = [sqsRecordFactory('success'), sqsRecordFactory('success')];
    const batch = { Records: records };
    const processor = new BatchProcessorSync(EventType.SQS);

    // Act & Assess
    expect(() =>
      processPartialResponseSync(batch, asyncSqsRecordHandler, processor, {
        context,
      })
    ).toThrow(
      expect.objectContaining({
        name: 'AsyncHandlerNotSupportedError',
        message: expect.stringContaining(
          'this batch processor is synchronous and cannot await it'
        ),
      })
    );
    expect(processor.successMessages).toHaveLength(0);
  });

  it('logs the rejection reason instead of leaving an unhandled rejection when the promise rejects', async () => {
    // Prepare
    const records = [sqsRecordFactory('fail'), sqsRecordFactory('success')];
    const batch = { Records: records };
    const processor = new BatchProcessorSync(EventType.SQS);

    // Act
    // The abandoned promise rejects after the throw, and vitest fails this file
    // if nothing has taken ownership of that rejection.
    expect(() =>
      processPartialResponseSync(batch, asyncSqsRecordHandler, processor, {
        context,
      })
    ).toThrow(AsyncHandlerNotSupportedError);

    // Assess
    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        'The record handler returned a promise to a synchronous batch processor and the promise later rejected',
        new Error('Failed to process record.')
      )
    );
  });

  it('throws when a SqsFifoPartialProcessor record handler returns a promise', () => {
    // Prepare
    const records = [sqsRecordFactory('success'), sqsRecordFactory('success')];
    const batch = { Records: records };
    const processor = new SqsFifoPartialProcessor();

    // Act & Assess
    expect(() =>
      processPartialResponseSync(batch, asyncSqsRecordHandler, processor, {
        context,
      })
    ).toThrow(AsyncHandlerNotSupportedError);
  });

  it('clears the options of the previous invocation when registered without options', () => {
    // Prepare
    const records = [sqsRecordFactory('fail')];
    const batch = { Records: records };
    const handler = vi.fn((record: SQSRecord) => {
      throw new Error(`Failed to process ${record.messageId}`);
    });
    const processor = new BatchProcessorSync(EventType.SQS);
    processPartialResponseSync(batch, handler, processor, {
      context,
      throwOnFullBatchFailure: false,
    });

    // Act & Assess
    expect(() =>
      processPartialResponseSync(batch, handler, processor)
    ).toThrowError(FullBatchFailureError);
    expect(handler).toHaveBeenLastCalledWith(records[0], undefined);
  });

  it('throws when the async process method is called', () => {
    // Prepare
    const processor = new BatchProcessorSync(EventType.SQS);

    // Act & Assess
    expect(() => processor.processRecord(sqsRecordFactory('success'))).toThrow(
      expect.objectContaining({
        name: 'BatchProcessingError',
        message: 'Not implemented. Use process() instead.',
      })
    );
  });

  it.each([
    { case: 'null', returned: null },
    {
      case: 'an object with a `then` that is not a function',
      // biome-ignore lint/suspicious/noThenProperty: a handler returning a value that only looks thenable is what this test covers
      returned: { then: 'not a function' },
    },
    {
      case: 'a function with a `then` method',
      // biome-ignore lint/suspicious/noThenProperty: a handler returning a value that only looks thenable is what this test covers
      returned: Object.assign(() => undefined, { then: () => undefined }),
    },
  ])(
    'completes processing when the record handler returns $case',
    ({ returned }) => {
      // Prepare
      const records = [sqsRecordFactory('success')];
      const batch = { Records: records };
      const processor = new BatchProcessorSync(EventType.SQS);

      // Act
      const response = processPartialResponseSync(
        batch,
        () => returned,
        processor
      );

      // Assess
      expect(response).toStrictEqual({ batchItemFailures: [] });
      expect(processor.successMessages).toStrictEqual(records);
    }
  );

  it.each([
    { case: 'has no records', event: {} },
    { case: 'has records that are not an array', event: { Records: 'nope' } },
  ])('throws when the event $case', ({ event }) => {
    // Prepare
    const processor = new BatchProcessorSync(EventType.SQS);

    // Act & Assess
    expect(() =>
      processPartialResponseSync(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test the runtime validation
        event as unknown as { Records: BaseRecord[] },
        sqsRecordHandler,
        processor
      )
    ).toThrow(
      expect.objectContaining({
        name: 'UnexpectedBatchTypeError',
        message:
          'Unexpected batch type. Possible values are: SQS, KinesisDataStreams, DynamoDBStreams',
      })
    );
  });
});
