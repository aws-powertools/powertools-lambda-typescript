import { ParseError } from '@aws-lambda-powertools/parser';
import {
  Base64Encoded,
  JSONStringified,
} from '@aws-lambda-powertools/parser/helpers';
import { DynamoDBMarshalled } from '@aws-lambda-powertools/parser/helpers/dynamodb';
import {
  KinesisDataStreamRecord,
  SqsRecordSchema,
} from '@aws-lambda-powertools/parser/schemas';
import {
  DynamoDBStreamChangeRecordBase,
  DynamoDBStreamRecord,
} from '@aws-lambda-powertools/parser/schemas/dynamodb';
import { KinesisDataStreamRecordPayload } from '@aws-lambda-powertools/parser/schemas/kinesis';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type {
  DynamoDBRecord,
  KinesisStreamRecord,
  SQSRecord,
} from 'aws-lambda';
import { object, string } from 'valibot';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import {
  BatchProcessor,
  EventType,
  FullBatchFailureError,
  ParsingError,
} from '../../src/index.js';
import { parser } from '../../src/parser.js';
import {
  dynamodbRecordFactory,
  kinesisRecordFactory,
  sqsRecordFactory,
} from '../helpers/factories.js';

describe('Batch processing with Parser Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const customSchema = z.object({
    Message: z.string(),
  });
  const successPayload1 = {
    Message: 'test-1',
  };
  const successPayload2 = {
    Message: 'test-2',
  };
  const sqsRecordHandler = async (parsedRecord: SQSRecord) => parsedRecord.body;
  const sqsRecords = [
    sqsRecordFactory(JSON.stringify(successPayload1)),
    sqsRecordFactory(JSON.stringify(successPayload2)),
  ];
  const kinesisRecordHandler = async (parsedRecord: KinesisStreamRecord) =>
    parsedRecord.kinesis.data;
  const kinesisRecords = [
    kinesisRecordFactory(
      Buffer.from(JSON.stringify(successPayload1)).toString('base64')
    ),
    kinesisRecordFactory(
      Buffer.from(JSON.stringify(successPayload2)).toString('base64')
    ),
  ];
  const dynamodbRecordHandler = async (parsedRecord: DynamoDBRecord) =>
    parsedRecord.dynamodb?.NewImage;
  const dynamodbRecords = [
    dynamodbRecordFactory(successPayload1.Message),
    dynamodbRecordFactory(successPayload2.Message),
  ];
  const marshalledImage = {
    Message: { S: 'New item!' },
    Id: { N: '101' },
  };
  const singleImageRecord = (
    eventName: 'INSERT' | 'REMOVE',
    image: 'NewImage' | 'OldImage'
  ): DynamoDBRecord => ({
    eventID: '1',
    eventVersion: '1.0',
    dynamodb: {
      ApproximateCreationDateTime: 1693997155,
      Keys: { Id: { N: '101' } },
      [image]: marshalledImage,
      StreamViewType: image === 'NewImage' ? 'NEW_IMAGE' : 'OLD_IMAGE',
      SequenceNumber: '111',
      SizeBytes: 26,
    },
    awsRegion: 'us-west-2',
    eventName,
    eventSourceARN: 'eventsource_arn',
    eventSource: 'aws:dynamodb',
  });

  it('uses a custom logger when provided', async () => {
    // Prepare
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const unsupportedSchema = object({
      Message: string(),
    });
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema: unsupportedSchema,
      transformer: 'json',
      logger,
    });
    processor.register(sqsRecords, sqsRecordHandler);

    // Act & Assess
    await expect(processor.process()).rejects.toThrowError(
      FullBatchFailureError
    );
    expect(logger.error).toHaveBeenCalledWith(
      'The schema provided is not supported. Only Zod schemas are supported for extension.'
    );
    expect(processor.errors[0]).toMatchObject({
      name: 'ParsingError',
      message: 'Unsupported schema type',
    });
  });

  it('completes processing with failures if the schema is not passed for the parsing', async () => {
    // Prepare
    vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'INFO');
    // @ts-expect-error - testing missing required params
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      transformer: 'json',
    });
    processor.register(sqsRecords, sqsRecordHandler);

    // Act & Assess
    await expect(processor.process()).rejects.toThrowError(
      FullBatchFailureError
    );
    expect(console.error).toHaveBeenCalledWith(
      'There was no schema or innerSchema provided'
    );
    expect(processor.errors[0]).toMatchObject({
      name: 'ParsingError',
      message: 'Either schema or innerSchema is required for parsing',
    });
  });

  it('does not log debug logs if the lambda log level is set to higher than INFO', async () => {
    // Prepare
    vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'INFO');
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema: customSchema,
      transformer: 'json',
    });
    processor.register([sqsRecordFactory('fail')], sqsRecordHandler);

    // Act & Assess
    await expect(processor.process()).rejects.toThrowError(
      FullBatchFailureError
    );
    expect(console.debug).not.toHaveBeenCalled();
  });

  it('reports the parsing error if the record does not conform to the schema', async () => {
    // Prepare
    vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'DEBUG');
    const records = [sqsRecordFactory(JSON.stringify({ Invalid: 'invalid' }))];
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema: customSchema,
      transformer: 'json',
    });
    processor.register(records, sqsRecordHandler, {
      throwOnFullBatchFailure: false,
    });

    // Act
    const result = await processor.process();

    // Assess
    expect(console.debug).toHaveBeenCalledWith(
      'Failed to parse record: body.Message: Invalid input: expected string, received undefined'
    );
    expect(result).toEqual([
      [
        'fail',
        'body.Message: Invalid input: expected string, received undefined',
        records[0],
      ],
    ]);
  });

  it.each([
    {
      case: 'full schema',
      records: sqsRecords,
      params: {
        schema: SqsRecordSchema.extend({
          body: JSONStringified(customSchema),
        }),
      },
    },
    {
      case: 'inner schema',
      records: sqsRecords,
      params: {
        innerSchema: JSONStringified(customSchema),
      },
    },
    {
      case: 'inner schema with transformer',
      records: sqsRecords,
      params: {
        innerSchema: customSchema,
        transformer: 'json' as const,
      },
    },
  ])('processes SQS records with $case', async ({ records, params }) => {
    // Prepare
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      ...params,
    });
    processor.register(records, sqsRecordHandler);

    // Act
    const result = await processor.process();

    // Assess
    expect(result).toEqual([
      ['success', successPayload1, sqsRecords[0]],
      ['success', successPayload2, sqsRecords[1]],
    ]);
  });

  it.each([
    {
      case: 'full schema',
      records: kinesisRecords,
      params: {
        schema: KinesisDataStreamRecord.extend({
          kinesis: KinesisDataStreamRecordPayload.extend({
            data: Base64Encoded(customSchema),
          }),
        }),
      },
    },
    {
      case: 'inner schema',
      records: kinesisRecords,
      params: {
        innerSchema: Base64Encoded(customSchema),
      },
    },
    {
      case: 'inner schema with transformer',
      records: kinesisRecords,
      params: {
        innerSchema: customSchema,
        transformer: 'base64' as const,
      },
    },
  ])('processes Kinesis records with $case', async ({ records, params }) => {
    // Prepare
    const processor = new BatchProcessor(EventType.KinesisDataStreams, {
      parser,
      ...params,
    });
    processor.register(records, kinesisRecordHandler);

    // Act
    const result = await processor.process();

    // Assess
    expect(result).toEqual([
      ['success', successPayload1, kinesisRecords[0]],
      ['success', successPayload2, kinesisRecords[1]],
    ]);
  });

  it.each([
    {
      case: 'full schema',
      records: dynamodbRecords,
      params: {
        schema: DynamoDBStreamRecord.extend({
          dynamodb: DynamoDBStreamChangeRecordBase.extend({
            NewImage: DynamoDBMarshalled(customSchema),
          }),
        }),
      },
    },
    {
      case: 'inner schema',
      records: dynamodbRecords,
      params: {
        innerSchema: DynamoDBMarshalled(customSchema),
      },
    },
    {
      case: 'inner schema with transformer',
      records: dynamodbRecords,
      params: {
        innerSchema: customSchema,
        transformer: 'unmarshall' as const,
      },
    },
  ])('processes DynamoDB records with $case', async ({ records, params }) => {
    // Prepare
    const processor = new BatchProcessor(EventType.DynamoDBStreams, {
      parser,
      ...params,
    });
    processor.register(records, dynamodbRecordHandler);

    // Act
    const result = await processor.process();

    // Assess
    expect(result).toEqual([
      ['success', successPayload1, dynamodbRecords[0]],
      ['success', successPayload2, dynamodbRecords[1]],
    ]);
  });

  it.each([
    {
      case: 'an INSERT record with only a NewImage and the unmarshall transformer',
      record: singleImageRecord('INSERT', 'NewImage'),
      image: 'NewImage' as const,
      params: {
        innerSchema: z.object({ Message: z.string(), Id: z.number() }),
        transformer: 'unmarshall' as const,
      },
      expectedImage: { Message: 'New item!', Id: 101 },
    },
    {
      case: 'a REMOVE record with only an OldImage and the unmarshall transformer',
      record: singleImageRecord('REMOVE', 'OldImage'),
      image: 'OldImage' as const,
      params: {
        innerSchema: z.object({ Message: z.string(), Id: z.number() }),
        transformer: 'unmarshall' as const,
      },
      expectedImage: { Message: 'New item!', Id: 101 },
    },
    {
      case: 'an INSERT record with only a NewImage and no transformer',
      record: singleImageRecord('INSERT', 'NewImage'),
      image: 'NewImage' as const,
      params: {
        innerSchema: z.object({
          Message: z.object({ S: z.string() }),
          Id: z.object({ N: z.string() }),
        }),
      },
      expectedImage: marshalledImage,
    },
    {
      case: 'a REMOVE record with only an OldImage and no transformer',
      record: singleImageRecord('REMOVE', 'OldImage'),
      image: 'OldImage' as const,
      params: {
        innerSchema: z.object({
          Message: z.object({ S: z.string() }),
          Id: z.object({ N: z.string() }),
        }),
      },
      expectedImage: marshalledImage,
    },
  ])(
    'passes $case to the record handler',
    async ({ record, image, params, expectedImage }) => {
      // Prepare
      const handler = vi.fn();
      const processor = new BatchProcessor(EventType.DynamoDBStreams, {
        parser,
        ...params,
      });
      processor.register([record], handler);

      // Act
      const result = await processor.process();

      // Assess
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          dynamodb: expect.objectContaining({ [image]: expectedImage }),
        }),
        undefined
      );
      expect(result).toEqual([['success', undefined, record]]);
    }
  );

  it('reuses the extended schema across records and processors', async () => {
    // Prepare
    const extendSpy = vi.spyOn(SqsRecordSchema, 'extend');
    onTestFinished(() => extendSpy.mockRestore());
    const innerSchema = z.object({ Message: z.string() });
    const firstProcessor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema,
      transformer: 'json',
    });
    const secondProcessor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema,
      transformer: 'json',
    });
    firstProcessor.register(sqsRecords, sqsRecordHandler);
    secondProcessor.register(sqsRecords, sqsRecordHandler);

    // Act
    await firstProcessor.process();
    const result = await secondProcessor.process();

    // Assess
    expect(extendSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual([
      ['success', successPayload1, sqsRecords[0]],
      ['success', successPayload2, sqsRecords[1]],
    ]);
  });

  it('keeps a separate extended schema per event type and transformer', async () => {
    // Prepare
    const innerSchema = z.string();
    const sqsPlain = new BatchProcessor(EventType.SQS, { parser, innerSchema });
    const sqsJson = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema,
      transformer: 'json',
    });
    const kinesisPlain = new BatchProcessor(EventType.KinesisDataStreams, {
      parser,
      innerSchema,
    });
    const sqsPlainRecords = [sqsRecordFactory('plain')];
    const sqsJsonRecords = [sqsRecordFactory('"json"')];
    const kinesisPlainRecords = [kinesisRecordFactory('aGVsbG8=')];
    sqsPlain.register(sqsPlainRecords, sqsRecordHandler);
    sqsJson.register(sqsJsonRecords, sqsRecordHandler);
    kinesisPlain.register(kinesisPlainRecords, kinesisRecordHandler);

    // Act
    const sqsPlainResult = await sqsPlain.process();
    const sqsJsonResult = await sqsJson.process();
    const kinesisResult = await kinesisPlain.process();

    // Assess
    expect(sqsPlainResult).toEqual([['success', 'plain', sqsPlainRecords[0]]]);
    expect(sqsJsonResult).toEqual([['success', 'json', sqsJsonRecords[0]]]);
    expect(kinesisResult).toEqual([
      ['success', 'aGVsbG8=', kinesisPlainRecords[0]],
    ]);
  });

  it('keeps a separate extended schema per transformer', async () => {
    // Prepare
    const innerSchema = z.string();
    const jsonProcessor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema,
      transformer: 'json',
    });
    const base64Processor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema,
      transformer: 'base64',
    });
    const jsonRecords = [sqsRecordFactory('"json"')];
    const base64Records = [
      sqsRecordFactory(Buffer.from('"base64"').toString('base64')),
    ];
    jsonProcessor.register(jsonRecords, sqsRecordHandler);
    base64Processor.register(base64Records, sqsRecordHandler);

    // Act
    const jsonResult = await jsonProcessor.process();
    const base64Result = await base64Processor.process();

    // Assess
    expect(jsonResult).toEqual([['success', 'json', jsonRecords[0]]]);
    expect(base64Result).toEqual([['success', 'base64', base64Records[0]]]);
  });

  it('keeps a separate extended schema per inner schema', async () => {
    // Prepare
    const records = [sqsRecordFactory('hello')];
    const plain = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema: z.string(),
    });
    const upperCased = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema: z.string().transform((value) => value.toUpperCase()),
    });
    plain.register(records, sqsRecordHandler);
    upperCased.register(records, sqsRecordHandler);

    // Act
    const plainResult = await plain.process();
    const upperCasedResult = await upperCased.process();

    // Assess
    expect(plainResult).toEqual([['success', 'hello', records[0]]]);
    expect(upperCasedResult).toEqual([['success', 'HELLO', records[0]]]);
  });

  it('builds the extended schema again after a failed build', async () => {
    // Prepare
    const extendSpy = vi
      .spyOn(SqsRecordSchema, 'extend')
      .mockImplementationOnce(() => {
        throw new Error('build failed');
      });
    onTestFinished(() => extendSpy.mockRestore());
    const innerSchema = z.object({ Message: z.string() });
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      innerSchema,
      transformer: 'json',
    });
    const records = [sqsRecords[0]];
    processor.register(records, sqsRecordHandler);

    // Act
    await expect(processor.process()).rejects.toThrowError(
      FullBatchFailureError
    );
    const result = await processor.process();

    // Assess
    expect(extendSpy).toHaveBeenCalledTimes(2);
    expect(result).toEqual([['success', successPayload1, records[0]]]);
  });

  it('reports a parsing error with the keys of the issue path', async () => {
    // Prepare
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const symbolKey = Symbol('messageAttributes');
    const schema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: () => ({
          issues: [
            {
              message: 'Invalid input: expected string',
              path: [{ key: 'body' }, { key: 'name' }],
            },
            { message: 'Unrecognized key', path: [symbolKey] },
          ],
        }),
      },
    };
    const records = [sqsRecords[0]];
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      schema,
      logger,
    });
    processor.register(records, sqsRecordHandler, {
      throwOnFullBatchFailure: false,
    });

    // Act
    const result = await processor.process();

    // Assess
    const errorMessage =
      'body.name: Invalid input: expected string; Symbol(messageAttributes): Unrecognized key';
    expect(result).toEqual([['fail', errorMessage, records[0]]]);
    expect(logger.debug).toHaveBeenCalledWith(
      `Failed to parse record: ${errorMessage}`
    );
  });

  it('reports a parsing error for an issue without a path', async () => {
    // Prepare
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const schema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: () => ({ issues: [{ message: 'Invalid record' }] }),
      },
    };
    const records = [sqsRecords[0]];
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      schema,
      logger,
    });
    processor.register(records, sqsRecordHandler, {
      throwOnFullBatchFailure: false,
    });

    // Act
    const result = await processor.process();

    // Assess
    expect(result).toEqual([['fail', 'undefined: Invalid record', records[0]]]);
    expect(logger.debug).toHaveBeenCalledWith(
      'Failed to parse record: undefined: Invalid record'
    );
  });

  it.each<{ case: string; schema: StandardSchemaV1 }>([
    {
      case: 'a transform throws',
      schema: SqsRecordSchema.extend({
        body: z.string().transform(() => {
          throw new Error('transform failed');
        }),
      }),
    },
    {
      case: 'the schema validates asynchronously',
      schema: {
        '~standard': {
          version: 1,
          vendor: 'custom',
          validate: async (value: unknown) => ({ value }),
        },
      },
    },
    {
      case: 'the schema has an asynchronous refinement',
      schema: SqsRecordSchema.extend({
        body: z.string().refine(async () => true),
      }),
    },
  ])('reports the record as failed when $case', async ({ schema }) => {
    // Prepare
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const handler = vi.fn();
    const records = [sqsRecords[0]];
    const processor = new BatchProcessor(EventType.SQS, {
      parser,
      schema,
      logger,
    });
    processor.register(records, handler, { throwOnFullBatchFailure: false });

    // Act
    await processor.process();

    // Assess
    expect(handler).not.toHaveBeenCalled();
    expect(processor.response()).toEqual({
      batchItemFailures: [{ itemIdentifier: records[0].messageId }],
    });
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse record:')
    );
    expect(processor.errors[0]).toBeInstanceOf(ParsingError);
    expect(processor.errors[0].cause).toBeInstanceOf(ParseError);
  });
});
