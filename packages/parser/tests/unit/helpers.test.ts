import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DynamoDBMarshalled } from '../../src/helpers/dynamodb.js';
import { Base64Encoded, JSONStringified } from '../../src/helpers/index.js';
import { AlbSchema } from '../../src/schemas/alb.js';
import {
  DynamoDBStreamRecord,
  DynamoDBStreamSchema,
} from '../../src/schemas/dynamodb.js';
import {
  KinesisDataStreamRecord,
  KinesisDataStreamRecordPayload,
  KinesisDataStreamSchema,
} from '../../src/schemas/kinesis.js';
import {
  SnsNotificationSchema,
  SnsRecordSchema,
} from '../../src/schemas/sns.js';
import { SqsRecordSchema, SqsSchema } from '../../src/schemas/sqs.js';
import type {
  DynamoDBStreamEvent,
  KinesisDataStreamEvent,
  SnsEvent,
  SqsEvent,
} from '../../src/types/schema.js';
import { getTestEvent } from './helpers/utils.js';

vi.mock('node:zlib', { spy: true });

const bodySchema = z.object({
  id: z.number(),
  name: z.string(),
  email: z.email(),
});
const envelopeSchema = z.object({
  body: z.string(),
});
const basePayload = {
  id: 1,
  name: 'John Doe',
  email: 'foo@bar.baz',
};

describe('Helper: JSONStringified', () => {
  it('returns a valid JSON', () => {
    // Prepare
    const data = {
      body: JSON.stringify(structuredClone(basePayload)),
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: JSONStringified(bodySchema),
    });

    // Assess
    expect(extendedSchema.parse(data)).toStrictEqual({
      body: basePayload,
    });
  });

  it('throws an error if the JSON payload is invalid', () => {
    // Prepare
    const data = {
      body: JSON.stringify({ ...basePayload, email: 'invalid' }),
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: JSONStringified(bodySchema),
    });

    // Assess
    expect(() => extendedSchema.parse(data)).toThrow();
  });

  it('throws an error if the JSON is malformed', () => {
    // Prepare
    const data = {
      body: 'invalid',
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: JSONStringified(bodySchema),
    });

    // Assess
    expect(() => extendedSchema.parse(data)).toThrow();
  });

  it('parses extended AlbSchema', () => {
    // Prepare
    const testEvent = getTestEvent({
      eventsPath: 'alb',
      filename: 'base',
    });
    testEvent.body = JSON.stringify(structuredClone(basePayload));

    // Act
    const extendedSchema = AlbSchema.extend({
      body: JSONStringified(bodySchema),
    });

    // Assess
    expect(extendedSchema.parse(testEvent)).toStrictEqual({
      ...testEvent,
      body: basePayload,
    });
  });

  it('parses extended SqsSchema', () => {
    // Prepare
    const testEvent = getTestEvent<SqsEvent>({
      eventsPath: 'sqs',
      filename: 'base',
    });
    const stringifiedBody = JSON.stringify(basePayload);
    testEvent.Records[0].body = stringifiedBody;
    testEvent.Records[1].body = stringifiedBody;

    // Act
    const extendedSchema = SqsSchema.extend({
      Records: z.array(
        SqsRecordSchema.extend({
          body: JSONStringified(bodySchema),
        })
      ),
    });

    // Assess
    expect(extendedSchema.parse(testEvent)).toStrictEqual({
      ...testEvent,
      Records: [
        { ...testEvent.Records[0], body: basePayload },
        { ...testEvent.Records[1], body: basePayload },
      ],
    });
  });

  it('parses extended SnsSchema', () => {
    // Prepare
    const testEvent = getTestEvent<SnsEvent>({
      eventsPath: 'sns',
      filename: 'base',
    });
    testEvent.Records[0].Sns.Message = JSON.stringify(basePayload);

    // Act
    const extendedSchema = SqsSchema.extend({
      Records: z.array(
        SnsRecordSchema.extend({
          Sns: SnsNotificationSchema.extend({
            Message: JSONStringified(bodySchema),
          }),
        })
      ),
    });

    // Assess
    expect(extendedSchema.parse(testEvent)).toStrictEqual({
      ...testEvent,
      Records: [
        {
          ...testEvent.Records[0],
          Sns: { ...testEvent.Records[0].Sns, Message: basePayload },
        },
      ],
    });
  });
});

describe('Helper: DynamoDBMarshalled', () => {
  // Prepare
  const schema = z.object({
    Message: z.string(),
    Id: z.number(),
  });

  const baseEvent = getTestEvent<DynamoDBStreamEvent>({
    eventsPath: 'dynamodb',
    filename: 'base',
  });

  const extendedSchema = DynamoDBStreamSchema.extend({
    Records: z.array(
      DynamoDBStreamRecord.extend({
        dynamodb: z.object({
          NewImage: DynamoDBMarshalled(schema).optional(),
        }),
      })
    ),
  });

  it('unmarshalls and validates a valid DynamoDB stream record', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.Records[0].dynamodb.NewImage = {
      Message: {
        S: 'New item!',
      },
      Id: {
        N: '101',
      },
    };
    event.Records[1].dynamodb.NewImage = {
      Message: {
        S: 'This item has changed',
      },
      Id: {
        N: '101',
      },
    };

    // Act & Assess
    expect(extendedSchema.parse(event)).toStrictEqual({
      Records: [
        {
          ...event.Records[0],
          dynamodb: {
            NewImage: {
              Id: 101,
              Message: 'New item!',
            },
          },
        },
        {
          ...event.Records[1],
          dynamodb: {
            NewImage: {
              Id: 101,
              Message: 'This item has changed',
            },
          },
        },
      ],
    });
  });

  it('throws an error if the DynamoDB stream record cannot be unmarshalled', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.Records[0].dynamodb.NewImage = {
      Message: {
        S: 'New item!',
      },
      Id: {
        NNN: '101', //unknown type
      },
    };
    event.Records[1].dynamodb.NewImage = {
      Message: {
        S: 'This item has changed',
      },
      Id: {
        N: '101',
      },
    };

    // Act & Assess
    expect(() => extendedSchema.parse(event)).toThrow(
      'Could not unmarshall DynamoDB stream record'
    );
  });

  it('throws a validation error if the unmarshalled record does not match the schema', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.Records[0].dynamodb.NewImage = {
      Message: {
        S: 'New item!',
      },
      Id: {
        N: '101',
      },
    };
    event.Records[1].dynamodb.NewImage = {
      // Id is missing
      Message: {
        S: 'This item has changed',
      },
    };

    // Act & Assess
    expect(() => extendedSchema.parse(event)).toThrow();
  });
});

describe('Helper: Base64Encoded', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('returns a valid base64 decoded object when passed an encoded object', () => {
    // Prepare
    const data = {
      body: Buffer.from(JSON.stringify(structuredClone(basePayload))).toString(
        'base64'
      ),
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: Base64Encoded(bodySchema),
    });

    // Assess
    expect(extendedSchema.parse(data)).toStrictEqual({
      body: basePayload,
    });
  });

  it('returns a valid base64 decoded object when passed a compressed object', () => {
    // Prepare
    const data = {
      body: Buffer.from(
        gzipSync(JSON.stringify(structuredClone(basePayload)))
      ).toString('base64'),
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: Base64Encoded(bodySchema),
    });

    // Assess
    expect(extendedSchema.parse(data)).toStrictEqual({
      body: basePayload,
    });
  });

  it('throws an error if the payload is does not match the schema', () => {
    // Prepare
    const data = {
      body: Buffer.from(
        JSON.stringify({ ...basePayload, email: 'invalid' })
      ).toString('base64'),
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: Base64Encoded(bodySchema),
    });

    // Assess
    expect(() => extendedSchema.parse(data)).toThrow();
  });

  it('throws an error if the payload is malformed', () => {
    // Prepare
    const data = {
      body: Buffer.from('{"foo": 1, }').toString('base64'),
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: Base64Encoded(bodySchema),
    });

    // Assess
    expect(() => extendedSchema.parse(data)).toThrow();
  });

  it('throws an error if the base64 payload is malformed', () => {
    // Prepare
    const data = {
      body: 'invalid-base64-string',
    };

    // Act
    const extendedSchema = envelopeSchema.extend({
      body: Base64Encoded(bodySchema),
    });

    // Assess
    expect(() => extendedSchema.parse(data)).toThrow();
  });

  it('returns a failed result instead of throwing when safeParse gets malformed base64', () => {
    // Prepare
    const schema = Base64Encoded(bodySchema);

    // Act
    const result = schema.safeParse('not base64!!');

    // Assess
    expect(result.success).toBe(false);
  });

  it('parses extended KinesisDataStreamSchema', () => {
    // Prepare
    const testEvent = getTestEvent<KinesisDataStreamEvent>({
      eventsPath: 'kinesis',
      filename: 'stream',
    });
    const stringifiedBody = JSON.stringify(basePayload);
    testEvent.Records[0].kinesis.data =
      Buffer.from(stringifiedBody).toString('base64');
    testEvent.Records[1].kinesis.data =
      Buffer.from(stringifiedBody).toString('base64');

    // Act
    const extendedSchema = KinesisDataStreamSchema.extend({
      Records: z.array(
        KinesisDataStreamRecord.extend({
          kinesis: KinesisDataStreamRecordPayload.extend({
            data: Base64Encoded(bodySchema),
          }),
        })
      ),
    });

    // Assess
    expect(extendedSchema.parse(testEvent)).toStrictEqual({
      ...testEvent,
      Records: [
        {
          ...testEvent.Records[0],
          kinesis: { ...testEvent.Records[0].kinesis, data: basePayload },
        },
        {
          ...testEvent.Records[1],
          kinesis: { ...testEvent.Records[1].kinesis, data: basePayload },
        },
      ],
    });
  });

  it('returns a failed result if the payload decompresses past the size limit', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_MAX_DECOMPRESSED_SIZE', '1024');
    const data = Buffer.from(
      gzipSync(JSON.stringify('a'.repeat(2048)))
    ).toString('base64');

    // Act
    const result = Base64Encoded(z.string()).safeParse(data);

    // Assess
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(
      'Decompressed data exceeds the maximum size of 1024 bytes, set POWERTOOLS_MAX_DECOMPRESSED_SIZE to change the limit'
    );
  });

  it('decompresses payloads within the configured size limit', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_MAX_DECOMPRESSED_SIZE', '4096');
    const data = Buffer.from(
      gzipSync(JSON.stringify('a'.repeat(2048)))
    ).toString('base64');

    // Act
    const result = Base64Encoded(z.string()).safeParse(data);

    // Assess
    expect(result).toStrictEqual({
      success: true,
      data: 'a'.repeat(2048),
    });
  });

  it('returns the decompressed text when a compressed payload is not JSON', () => {
    // Prepare
    const data = gzipSync('Hello, this is a test.').toString('base64');

    // Act
    const result = Base64Encoded(z.string()).parse(data);

    // Assess
    expect(result).toBe('Hello, this is a test.');
  });

  it.each([
    { case: 'empty payload', bytes: [], expected: '' },
    { case: 'a lone gzip magic byte', bytes: [0x1f], expected: '\u001f' },
    {
      case: 'only the first gzip magic byte',
      bytes: [0x1f, 0x41, 0x42],
      expected: '\u001fAB',
    },
    {
      case: 'the gzip magic followed by invalid gzip data',
      bytes: [0x1f, 0x8b, 0x41],
      expected: '\u001f\ufffdA',
    },
  ])('returns the decoded string when passed $case', ({ bytes, expected }) => {
    // Prepare
    const data = Buffer.from(bytes).toString('base64');

    // Act
    const result = Base64Encoded(z.string()).parse(data);

    // Assess
    expect(result).toBe(expected);
  });

  it.each([
    { case: 'only the first magic byte matches', bytes: [0x1f, 0x41] },
    { case: 'only the second magic byte matches', bytes: [0x41, 0x8b] },
  ])('does not attempt decompression when $case', ({ bytes }) => {
    // Prepare
    const data = Buffer.from(bytes).toString('base64');

    // Act
    Base64Encoded(z.string()).parse(data);

    // Assess
    expect(gunzipSync).not.toHaveBeenCalled();
  });

  it('returns a failed result if a Kinesis record decompresses past the size limit', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_MAX_DECOMPRESSED_SIZE', '1024');
    const testEvent = getTestEvent<KinesisDataStreamEvent>({
      eventsPath: 'kinesis',
      filename: 'stream',
    });
    testEvent.Records[0].kinesis.data = Buffer.from(
      gzipSync(JSON.stringify('a'.repeat(2048)))
    ).toString('base64');

    // Act
    const result = KinesisDataStreamSchema.safeParse(testEvent);

    // Assess
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(
      'Decompressed data exceeds the maximum size of 1024 bytes, set POWERTOOLS_MAX_DECOMPRESSED_SIZE to change the limit'
    );
  });
});
