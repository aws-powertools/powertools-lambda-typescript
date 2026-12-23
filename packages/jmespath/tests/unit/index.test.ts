import { brotliDecompressSync, gzipSync } from 'node:zlib';
import { fromBase64 } from '@aws-lambda-powertools/commons/utils/base64';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_GATEWAY_HTTP,
  API_GATEWAY_REST,
  CLOUDWATCH_EVENTS_SCHEDULED,
  CLOUDWATCH_LOGS,
  EVENTBRIDGE,
  extractDataFromEnvelope,
  KINESIS_DATA_STREAM,
  S3_EVENTBRIDGE_SQS,
  S3_KINESIS_FIREHOSE,
  S3_SNS_KINESIS_FIREHOSE,
  S3_SNS_SQS,
  S3_SQS,
  SNS,
  SQS,
} from '../../src/envelopes.js';
import { Functions } from '../../src/Functions.js';
import {
  ArityError,
  EmptyExpressionError,
  FunctionEvaluationError,
  JMESPathError,
  JMESPathTypeError,
  LexerError,
  search,
  UnknownFunctionError,
  VariadicArityError,
} from '../../src/index.js';
import { Parser } from '../../src/Parser.js';
import { PowertoolsFunctions } from '../../src/PowertoolsFunctions.js';
import { TreeInterpreter } from '../../src/TreeInterpreter.js';

const toBase64 = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64');

const s3Record = (key: string) => ({
  eventVersion: '2.1',
  eventSource: 'aws:s3',
  awsRegion: 'eu-west-1',
  eventTime: '2024-05-01T12:00:00.000Z',
  eventName: 'ObjectCreated:Put',
  s3: {
    s3SchemaVersion: '1.0',
    bucket: { name: 'my-bucket', arn: 'arn:aws:s3:::my-bucket' },
    object: { key, size: 1024, eTag: '0123456789abcdef0123456789abcdef' },
  },
});

const s3Notification = (key: string) =>
  JSON.stringify({ Records: [s3Record(key)] });

const sqsRecord = (messageId: string, body: string) => ({
  messageId,
  receiptHandle: 'AQEBwJnKyrHigUMZj6rYigCgxlaS3SLy0a',
  body,
  attributes: {
    ApproximateReceiveCount: '1',
    SentTimestamp: '1545082649183',
    SenderId: '123456789012',
    ApproximateFirstReceiveTimestamp: '1545082649185',
  },
  messageAttributes: {},
  md5OfBody: 'e4e68fb7bd0e697a0ae8f1bb342846b3',
  eventSource: 'aws:sqs',
  eventSourceARN: 'arn:aws:sqs:eu-west-1:123456789012:my-queue',
  awsRegion: 'eu-west-1',
});

const kinesisRecord = (sequenceNumber: string, data: string) => ({
  kinesis: {
    kinesisSchemaVersion: '1.0',
    partitionKey: '1',
    sequenceNumber,
    data,
    approximateArrivalTimestamp: 1545084650.987,
  },
  eventSource: 'aws:kinesis',
  eventVersion: '1.0',
  eventID: `shardId-000000000006:${sequenceNumber}`,
  eventName: 'aws:kinesis:record',
  invokeIdentityArn: 'arn:aws:iam::123456789012:role/lambda-role',
  awsRegion: 'eu-west-1',
  eventSourceARN: 'arn:aws:kinesis:eu-west-1:123456789012:stream/lambda-stream',
});

const firehoseRecord = (recordId: string, data: string) => ({
  recordId,
  approximateArrivalTimestamp: 1714564800000,
  data,
});

const apiGatewayRestEvent = {
  resource: '/customers',
  path: '/customers',
  httpMethod: 'POST',
  headers: { 'content-type': 'application/json' },
  requestContext: {
    accountId: '123456789012',
    apiId: '1234567890',
    stage: 'prod',
    requestId: 'c6af9ac6-7b61-11e6-9a41-93e8deadbeef',
  },
  body: '{"customerId":"dd4649e6-2484-4993-acb8-0f9123103394"}',
  isBase64Encoded: false,
};

const apiGatewayHttpEvent = {
  version: '2.0',
  routeKey: 'POST /products',
  rawPath: '/products',
  rawQueryString: '',
  headers: { 'content-type': 'application/json' },
  requestContext: {
    accountId: '123456789012',
    apiId: 'api-id',
    http: { method: 'POST', path: '/products', protocol: 'HTTP/1.1' },
    requestId: 'JKJaXmPLvHcESHA=',
    stage: '$default',
  },
  body: '{"productId":"6ba7b810-9dad-11d1-80b4-00c04fd430c8"}',
  isBase64Encoded: false,
};

const sqsEvent = {
  Records: [
    sqsRecord('059f36b4-87a3-44ab-83d2-661975830a7d', '{"order":1}'),
    sqsRecord('2e1424d4-f796-459a-8184-9c92662be6da', '{"order":2}'),
  ],
};

const snsEvent = {
  Records: [
    {
      EventVersion: '1.0',
      EventSubscriptionArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
      EventSource: 'aws:sns',
      Sns: {
        Type: 'Notification',
        MessageId: '95df01b4-ee98-5cb9-9903-4c221d41eb5e',
        TopicArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
        Subject: 'ALARM: orders-queue-depth',
        Message: '{"alarm":"orders-queue-depth"}',
        Timestamp: '2024-05-01T12:45:07.000Z',
        SignatureVersion: '1',
      },
    },
    {
      EventVersion: '1.0',
      EventSubscriptionArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
      EventSource: 'aws:sns',
      Sns: {
        Type: 'Notification',
        MessageId: 'd1b0f6a2-6a1a-4b3a-9f0e-2d7a0f1f1a2b',
        TopicArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
        Subject: 'ALARM: orders-queue-age',
        Message: '{"alarm":"orders-queue-age"}',
        Timestamp: '2024-05-01T12:46:07.000Z',
        SignatureVersion: '1',
      },
    },
  ],
};

const eventBridgeEvent = {
  version: '0',
  id: '6a7e8feb-b491-4cf7-a9f1-bf3703467718',
  'detail-type': 'EC2 Instance State-change Notification',
  source: 'aws.ec2',
  account: '123456789012',
  time: '2024-05-01T12:00:00Z',
  region: 'eu-west-1',
  resources: [
    'arn:aws:ec2:eu-west-1:123456789012:instance/i-1234567890abcdef0',
  ],
  detail: { 'instance-id': 'i-1234567890abcdef0', state: 'terminated' },
};

const scheduledEvent = {
  version: '0',
  id: 'cdc73f9d-aea9-11e3-9d5a-835b769c0d9c',
  'detail-type': 'Scheduled Event',
  source: 'aws.events',
  account: '123456789012',
  time: '2024-05-01T12:00:00Z',
  region: 'eu-west-1',
  resources: ['arn:aws:events:eu-west-1:123456789012:rule/every-five-minutes'],
  detail: { 'rule-name': 'every-five-minutes' },
};

const kinesisStreamEvent = {
  Records: [
    kinesisRecord(
      '49590338271490256608559692538361571095',
      toBase64({ order: 1 })
    ),
    kinesisRecord(
      '49590338271490256608559692540925702759',
      toBase64({ order: 2 })
    ),
  ],
};

const logEvents = [
  {
    id: '37199773595558807243825948663113518245',
    timestamp: 1714564800000,
    message: 'first',
  },
  {
    id: '37199773595558807243825948663113518246',
    timestamp: 1714564801000,
    message: 'second',
  },
];

const cloudWatchLogsEvent = {
  awslogs: {
    data: gzipSync(
      JSON.stringify({
        messageType: 'DATA_MESSAGE',
        owner: '123456789012',
        logGroup: '/aws/lambda/powertools-example',
        logStream: '2024/05/01/[$LATEST]abcdef',
        subscriptionFilters: ['powertools'],
        logEvents,
      })
    ).toString('base64'),
  },
};

const s3SqsEvent = {
  Records: [
    sqsRecord(
      '059f36b4-87a3-44ab-83d2-661975830a7d',
      s3Notification('first.json')
    ),
    sqsRecord(
      '2e1424d4-f796-459a-8184-9c92662be6da',
      s3Notification('second.json')
    ),
  ],
};

const s3SnsSqsEvent = {
  Records: [
    sqsRecord(
      '059f36b4-87a3-44ab-83d2-661975830a7d',
      JSON.stringify({
        Type: 'Notification',
        MessageId: '95df01b4-ee98-5cb9-9903-4c221d41eb5e',
        TopicArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
        Message: s3Notification('first.json'),
      })
    ),
    sqsRecord(
      '2e1424d4-f796-459a-8184-9c92662be6da',
      JSON.stringify({
        Type: 'Notification',
        MessageId: 'd1b0f6a2-6a1a-4b3a-9f0e-2d7a0f1f1a2b',
        TopicArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
        Message: s3Notification('second.json'),
      })
    ),
  ],
};

const s3KinesisFirehoseEvent = {
  invocationId: 'invoked123',
  deliveryStreamArn: 'arn:aws:kinesis:eu-west-1:123456789012:deliverystream/s3',
  region: 'eu-west-1',
  records: [
    firehoseRecord(
      'record1',
      Buffer.from(s3Notification('first.json')).toString('base64')
    ),
    firehoseRecord(
      'record2',
      Buffer.from(s3Notification('second.json')).toString('base64')
    ),
  ],
};

const s3SnsKinesisFirehoseEvent = {
  invocationId: 'invoked123',
  deliveryStreamArn: 'arn:aws:kinesis:eu-west-1:123456789012:deliverystream/s3',
  region: 'eu-west-1',
  records: [
    firehoseRecord(
      'record1',
      toBase64({
        Type: 'Notification',
        MessageId: '95df01b4-ee98-5cb9-9903-4c221d41eb5e',
        TopicArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
        Message: s3Notification('first.json'),
      })
    ),
    firehoseRecord(
      'record2',
      toBase64({
        Type: 'Notification',
        MessageId: 'd1b0f6a2-6a1a-4b3a-9f0e-2d7a0f1f1a2b',
        TopicArn: 'arn:aws:sns:eu-west-1:123456789012:ExampleTopic',
        Message: s3Notification('second.json'),
      })
    ),
  ],
};

const s3EventBridgeNotification = (key: string) =>
  JSON.stringify({
    version: '0',
    id: '17793124-05d4-b198-2fde-7ededc63b103',
    'detail-type': 'Object Created',
    source: 'aws.s3',
    account: '123456789012',
    time: '2024-05-01T12:00:00Z',
    region: 'eu-west-1',
    resources: ['arn:aws:s3:::my-bucket'],
    detail: { bucket: { name: 'my-bucket' }, object: { key } },
  });

const s3EventBridgeSqsEvent = {
  Records: [
    sqsRecord(
      '059f36b4-87a3-44ab-83d2-661975830a7d',
      s3EventBridgeNotification('first.json')
    ),
    sqsRecord(
      '2e1424d4-f796-459a-8184-9c92662be6da',
      s3EventBridgeNotification('second.json')
    ),
  ],
};

describe('Coverage tests', () => {
  // These expressions tests are not part of the compliance suite, but are added to ensure coverage
  describe('expressions', () => {
    it('throws an error if the index is an invalid value', () => {
      // Prepare
      const invalidIndexExpression = 'foo.*.notbaz[-a]';

      // Act & Assess
      expect(() => search(invalidIndexExpression, {})).toThrow(LexerError);
    });

    it('throws an error if the expression is not a string', () => {
      // Prepare
      const notAStringExpression = 3;

      // Act & Assess
      expect(() =>
        search(notAStringExpression as unknown as string, {})
      ).toThrow(EmptyExpressionError);
    });

    it('throws an error if the expression is empty', () => {
      // Prepare
      const emptyExpression = '';

      // Act & Assess
      expect(() => search(emptyExpression, {})).toThrow(EmptyExpressionError);
    });

    it('throws a lexer error when encounteirng a single equal for equality', () => {
      // Prepare
      const expression = '=';

      // Act & Assess
      expect(() => {
        search(expression, {});
      }).toThrow(LexerError);
    });

    it('returns null when max_by is called with an empty list', () => {
      // Prepare
      const expression = 'max_by(@, &foo)';

      // Act
      const result = search(expression, []);

      // Assess
      expect(result).toBe(null);
    });

    it('returns null when min_by is called with an empty list', () => {
      // Prepare
      const expression = 'min_by(@, &foo)';

      // Act
      const result = search(expression, []);

      // Assess
      expect(result).toBe(null);
    });

    it('returns the correct max value', () => {
      // Prepare
      const expression = 'max(@)';

      // Act
      const result = search(expression, ['z', 'b']);

      // Assess
      expect(result).toBe('z');
    });

    it('returns the correct min value', () => {
      // Prepare
      const expression = 'min(@)';

      // Act
      const result = search(expression, ['z', 'b']);

      // Assess
      expect(result).toBe('b');
    });

    it.each([
      { expression: 'a < b' },
      { expression: 'a <= b' },
      { expression: 'a > b' },
      { expression: 'a >= b' },
      { expression: "'a' < 'b'" },
      { expression: '`true` > `false`' },
    ])(
      'returns null when ordering non-numbers: $expression',
      ({ expression }) => {
        // Act
        const result = search(expression, { b: 1 });

        // Assess
        expect(result).toBeNull();
      }
    );

    it.each([
      { expression: 'type(a < b)', expected: 'null' },
      { expression: '{x: a < b, y: `1`}', expected: { x: null, y: 1 } },
      { expression: '(a < b) == c', expected: true },
      { expression: "not_null(a < b, 'fallback')", expected: 'fallback' },
      { expression: '[a < b, `1`][*]', expected: [1] },
    ])(
      'treats the result of ordering non-numbers as null: $expression',
      ({ expression, expected }) => {
        // Act
        const result = search(expression, { b: 1 });

        // Assess
        expect(result).toStrictEqual(expected);
      }
    );

    it.each([
      { expression: 'sort(@)', data: ['b', 1] },
      { expression: 'sort(@)', data: [null, 2, 1] },
      { expression: 'max(@)', data: ['b', 1] },
      { expression: 'max(@)', data: [null] },
      { expression: 'min(@)', data: [true, 5, 2] },
    ])(
      'throws when $expression receives an array of mixed or invalid types: $data',
      ({ expression, data }) => {
        // Act & Assess
        expect(() => search(expression, data)).toThrow(
          `expected one of "array-number", "array-string" but found "array" in expression: ${expression}`
        );
      }
    );

    it.each([
      { expression: 'sort_by(@, &a)', data: [{ a: 2 }, { a: 'x' }] },
      { expression: 'max_by(@, &a)', data: [{ a: 2 }, { a: 'x' }] },
      { expression: 'min_by(@, &a)', data: [{ a: 'x' }, { a: 2 }] },
    ])(
      'throws when $expression evaluates to keys of mixed types',
      ({ expression, data }) => {
        // Act & Assess
        expect(() => search(expression, data)).toThrow(JMESPathTypeError);
      }
    );
  });

  describe('type checking', () => {
    class TestFunctions extends Functions {
      @TestFunctions.signature({
        argumentsSpecs: [['any'], ['any']],
      })
      public funcTest(): void {
        return;
      }

      @TestFunctions.signature({
        argumentsSpecs: [['any'], ['any']],
        variadic: true,
      })
      public funcTestArityError(): void {
        return;
      }
    }

    it('throws an arity error if the function is called with the wrong number of arguments', () => {
      // Prepare
      const expression = 'test(@, @, @)';

      // Act & Assess
      expect(() =>
        search(expression, {}, { customFunctions: new TestFunctions() })
      ).toThrow(ArityError);
    });

    it('throws an arity error if the function is called with the wrong number of arguments', () => {
      // Prepare
      const expression = 'test_arity_error(@)';

      // Act & Assess
      expect(() =>
        search(expression, {}, { customFunctions: new TestFunctions() })
      ).toThrow(VariadicArityError);
    });
  });

  describe('function evaluation', () => {
    const captureError = (fn: () => unknown): Error => {
      try {
        fn();
      } catch (error) {
        return error as Error;
      }
      expect.unreachable('the expression should have thrown');
    };

    it.each([
      {
        functionName: 'powertools_json',
        expression: 'powertools_json(body)',
        data: { body: '{not json' },
        causeName: 'SyntaxError',
      },
      {
        functionName: 'powertools_base64',
        expression: 'powertools_base64(body)',
        data: { body: '%%%' },
        causeName: 'TypeError',
      },
      {
        functionName: 'powertools_base64_gzip',
        expression: 'powertools_base64_gzip(body)',
        data: { body: 'bm90IGd6aXA=' },
        causeName: 'Error',
      },
    ])(
      'throws when $functionName fails to process the value',
      ({ functionName, expression, data, causeName }) => {
        // Act
        const error = captureError(() =>
          extractDataFromEnvelope(data, expression)
        );

        // Assess
        expect(error).toBeInstanceOf(FunctionEvaluationError);
        expect(error).toEqual(
          expect.objectContaining({
            name: 'FunctionEvaluationError',
            message: `Error while evaluating function ${functionName}() in expression: ${expression}`,
            functionName,
            cause: expect.objectContaining({ name: causeName }),
          })
        );
      }
    );

    it('does not include the payload in the error message', () => {
      // Prepare
      const data = { body: 'secret-value' };

      // Act
      const error = captureError(() =>
        extractDataFromEnvelope(data, 'powertools_json(body)')
      );

      // Assess
      expect(error.message).not.toContain('secret-value');
      expect((error.cause as Error).message).toContain('secret-value');
    });

    it('wraps values that are not errors', () => {
      // Prepare
      class ThrowingFunctions extends Functions {
        @ThrowingFunctions.signature({ argumentsSpecs: [['any']] })
        public funcThrow(): void {
          throw 'boom';
        }
      }

      // Act
      const error = captureError(() =>
        search('throw(@)', {}, { customFunctions: new ThrowingFunctions() })
      );

      // Assess
      expect(error).toBeInstanceOf(FunctionEvaluationError);
      expect(error.cause).toBe('boom');
    });

    it('rethrows errors raised while evaluating a nested expression', () => {
      // Act & Assess
      expect(() => search('sort_by(@, &nope(a))', [{ a: 1 }])).toThrow(
        UnknownFunctionError
      );
    });
  });

  describe('function lookup', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('does not introspect the functions when the expression calls none', () => {
      // Prepare
      const customFunctions = new PowertoolsFunctions();
      const introspectSpy = vi.spyOn(customFunctions, 'introspectMethods');

      // Act
      const result = search('a.b', { a: { b: 1 } }, { customFunctions });

      // Assess
      expect(result).toBe(1);
      expect(introspectSpy).not.toHaveBeenCalled();
    });

    it('introspects a reused functions instance only once', () => {
      // Prepare
      const customFunctions = new PowertoolsFunctions();
      const introspectSpy = vi.spyOn(customFunctions, 'introspectMethods');

      // Act
      const results = [1, 2, 3].map((id) =>
        search(
          'powertools_json(body).id',
          { body: JSON.stringify({ id }) },
          { customFunctions }
        )
      );

      // Assess
      expect(results).toStrictEqual([1, 2, 3]);
      expect(introspectSpy).toHaveBeenCalledTimes(1);
    });

    it('finds built-in and inherited custom functions when the instance is reused', () => {
      // Prepare
      class ChildFunctions extends PowertoolsFunctions {
        @ChildFunctions.signature({ argumentsSpecs: [['string']] })
        public funcShout(value: string): string {
          return value.toUpperCase();
        }
      }
      const customFunctions = new ChildFunctions();

      // Act
      const results = ['shout(a)', 'powertools_json(b)', 'length(a)'].map(
        (expression) =>
          search(expression, { a: 'é', b: '[1]' }, { customFunctions })
      );

      // Assess
      expect(results).toStrictEqual(['É', [1], 1]);
    });

    it('finds a function added to the class after the first search', () => {
      // Prepare
      class LateFunctions extends Functions {}
      const customFunctions = new LateFunctions();
      search('length(@)', 'abc', { customFunctions });

      // Act
      Object.defineProperty(LateFunctions.prototype, 'funcLate', {
        value: () => 'late',
      });
      const result = search('late(@)', {}, { customFunctions });

      // Assess
      expect(result).toBe('late');
    });

    it('throws on every search for an unknown function when the instance is reused', () => {
      // Prepare
      const customFunctions = new PowertoolsFunctions();

      // Act & Assess
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(() => search('nope(@)', {}, { customFunctions })).toThrow(
          UnknownFunctionError
        );
      }
    });

    it('keeps the Powertools functions out of the default functions', () => {
      // Prepare
      const data = { body: '{"id":1}' };
      extractDataFromEnvelope(data, API_GATEWAY_REST);

      // Act & Assess
      expect(() => search(API_GATEWAY_REST, data)).toThrow(
        UnknownFunctionError
      );
    });

    it('shares the default functions between searches', () => {
      // Prepare
      const lengthSpy = vi.spyOn(Functions.prototype, 'funcLength');

      // Act
      const results = ['a', 'ab'].map((data) => search('length(@)', data));

      // Assess
      expect(results).toStrictEqual([1, 2]);
      expect(lengthSpy).toHaveBeenCalledTimes(2);
      expect(lengthSpy.mock.contexts[1]).toBe(lengthSpy.mock.contexts[0]);
    });

    it('shares the default Powertools functions between extractions', () => {
      // Prepare
      const jsonSpy = vi.spyOn(
        PowertoolsFunctions.prototype,
        'funcPowertoolsJson'
      );

      // Act
      const results = ['[1]', '[2]'].map((body) =>
        extractDataFromEnvelope({ body }, API_GATEWAY_REST)
      );

      // Assess
      expect(results).toStrictEqual([[1], [2]]);
      expect(jsonSpy).toHaveBeenCalledTimes(2);
      expect(jsonSpy.mock.contexts[1]).toBe(jsonSpy.mock.contexts[0]);
    });
  });

  describe('class: Parser', () => {
    it('clears the cache when purgeCache is called', () => {
      // Prepare
      const parser = new Parser();

      // Act
      const parsedResultA = parser.parse('test(@, @)');
      parser.purgeCache();
      const parsedResultB = parser.parse('test(@, @)');

      // Assess
      expect(parsedResultA).not.toBe(parsedResultB);
    });

    it.each([
      { expression: 'toString' },
      { expression: 'constructor' },
      { expression: 'valueOf' },
      { expression: 'hasOwnProperty' },
      { expression: '"__proto__"' },
    ])(
      'caches the expression $expression without reading an inherited member',
      ({ expression }) => {
        // Prepare
        const parser = new Parser();

        // Act
        const parsedResult = parser.parse(expression);

        // Assess
        expect(parsedResult.search({})).toBeNull();
      }
    );

    it('returns the cached result when the same expression is parsed twice', () => {
      // Prepare
      const parser = new Parser();

      // Act
      const parsedResultA = parser.parse('toString');
      const parsedResultB = parser.parse('toString');

      // Assess
      expect(parsedResultA).toBe(parsedResultB);
    });
  });

  describe('class: TreeInterpreter', () => {
    it('throws an error when visiting an invalid node', () => {
      // Prepare
      const interpreter = new TreeInterpreter();

      // Act & Assess
      expect(() => {
        interpreter.visit(
          {
            type: 'invalid',
            value: 'invalid',
            children: [],
          },
          {}
        );
      }).toThrow(JMESPathError);
    });

    it('returns null when visiting a field with no value', () => {
      // Prepare
      const interpreter = new TreeInterpreter();

      // Act
      const result = interpreter.visit(
        {
          type: 'field',
          value: undefined,
          children: [],
        },
        {}
      );

      // Assess
      expect(result).toBe(null);
    });

    it('throws an error when receiving an invalid comparator', () => {
      // Prepare
      const interpreter = new TreeInterpreter();

      // Act & Assess
      expect(() => {
        interpreter.visit(
          {
            type: 'comparator',
            value: 'invalid',
            children: [
              {
                type: 'field',
                value: 'a',
                children: [],
              },
              {
                type: 'field',
                value: 'b',
                children: [],
              },
            ],
          },
          {}
        );
      }).toThrow(JMESPathError);
    });

    it('throws an error when receiving a function with an invalid name', () => {
      // Prepare
      const interpreter = new TreeInterpreter();

      // Act & Assess
      expect(() => {
        interpreter.visit(
          {
            type: 'function_expression',
            value: 1, // function name must be a string
            children: [],
          },
          {}
        );
      }).toThrow(JMESPathError);
    });

    it('throws an error when receiving an index expression with an invalid index', () => {
      // Prepare
      const interpreter = new TreeInterpreter();

      // Act & Assess
      expect(() => {
        interpreter.visit(
          {
            type: 'index',
            value: 'invalid', // index must be a number
            children: [],
          },
          []
        );
      }).toThrow(JMESPathError);
    });

    it('returns an empty array when slicing an empty array', () => {
      // Prepare
      const interpreter = new TreeInterpreter();

      // Act
      const result = interpreter.visit(
        {
          type: 'slice',
          value: [0, 0, 1],
          children: [],
        },
        []
      );

      // Assess
      expect(result).toEqual([]);
    });
  });

  describe('function: extractDataFromEnvelope', () => {
    it('extracts the data from a known envelope', () => {
      // Prepare
      const event = {
        Records: [
          {
            body: '{"foo":"bar"}',
          },
        ],
      };

      // Act
      const data = extractDataFromEnvelope(event, SQS);

      // Assess
      expect(data).toStrictEqual([{ foo: 'bar' }]);
    });

    it('uses the Powertools functions when the options do not provide any', () => {
      // Prepare
      const event = { body: '{"customerId":"dd4649e6"}' };

      // Act
      const data = extractDataFromEnvelope(event, API_GATEWAY_REST, {});

      // Assess
      expect(data).toStrictEqual({ customerId: 'dd4649e6' });
    });

    it.each([
      {
        envelopeName: 'API_GATEWAY_REST',
        envelope: API_GATEWAY_REST,
        event: apiGatewayRestEvent,
        expected: { customerId: 'dd4649e6-2484-4993-acb8-0f9123103394' },
      },
      {
        envelopeName: 'API_GATEWAY_HTTP',
        envelope: API_GATEWAY_HTTP,
        event: apiGatewayHttpEvent,
        expected: { productId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' },
      },
      {
        envelopeName: 'SQS',
        envelope: SQS,
        event: sqsEvent,
        expected: [{ order: 1 }, { order: 2 }],
      },
      {
        envelopeName: 'SNS',
        envelope: SNS,
        event: snsEvent,
        expected: { alarm: 'orders-queue-depth' },
      },
      {
        envelopeName: 'EVENTBRIDGE',
        envelope: EVENTBRIDGE,
        event: eventBridgeEvent,
        expected: {
          'instance-id': 'i-1234567890abcdef0',
          state: 'terminated',
        },
      },
      {
        envelopeName: 'CLOUDWATCH_EVENTS_SCHEDULED',
        envelope: CLOUDWATCH_EVENTS_SCHEDULED,
        event: scheduledEvent,
        expected: { 'rule-name': 'every-five-minutes' },
      },
      {
        envelopeName: 'KINESIS_DATA_STREAM',
        envelope: KINESIS_DATA_STREAM,
        event: kinesisStreamEvent,
        expected: [{ order: 1 }, { order: 2 }],
      },
      {
        envelopeName: 'CLOUDWATCH_LOGS',
        envelope: CLOUDWATCH_LOGS,
        event: cloudWatchLogsEvent,
        expected: logEvents,
      },
      {
        envelopeName: 'S3_SQS',
        envelope: S3_SQS,
        event: s3SqsEvent,
        expected: [s3Record('first.json'), s3Record('second.json')],
      },
      {
        envelopeName: 'S3_SNS_SQS',
        envelope: S3_SNS_SQS,
        event: s3SnsSqsEvent,
        expected: [s3Record('first.json'), s3Record('second.json')],
      },
      {
        envelopeName: 'S3_KINESIS_FIREHOSE',
        envelope: S3_KINESIS_FIREHOSE,
        event: s3KinesisFirehoseEvent,
        expected: [s3Record('first.json'), s3Record('second.json')],
      },
      {
        envelopeName: 'S3_SNS_KINESIS_FIREHOSE',
        envelope: S3_SNS_KINESIS_FIREHOSE,
        event: s3SnsKinesisFirehoseEvent,
        expected: [s3Record('first.json'), s3Record('second.json')],
      },
      {
        envelopeName: 'S3_EVENTBRIDGE_SQS',
        envelope: S3_EVENTBRIDGE_SQS,
        event: s3EventBridgeSqsEvent,
        expected: [
          { bucket: { name: 'my-bucket' }, object: { key: 'first.json' } },
          { bucket: { name: 'my-bucket' }, object: { key: 'second.json' } },
        ],
      },
    ])(
      'extracts the data from the $envelopeName envelope',
      ({ envelope, event, expected }) => {
        // Act
        const data = extractDataFromEnvelope(event, envelope);

        // Assess
        expect(data).toStrictEqual(expected);
      }
    );
  });

  describe('class: PowertoolsFunctions', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('decodes a json string', () => {
      // Prepare
      const event = '{"user":"xyz","product_id":"123456789"}';

      // Act
      const data = extractDataFromEnvelope(event, 'powertools_json(@)', {
        customFunctions: new PowertoolsFunctions(),
      });

      // Assess
      expect(data).toStrictEqual({
        user: 'xyz',
        product_id: '123456789',
      });
    });

    it('decodes a base64 gzip string', () => {
      // Prepare
      const event = {
        payload:
          'H4sIACZAXl8C/52PzUrEMBhFX2UILpX8tPbHXWHqIOiq3Q1F0ubrWEiakqTWofTdTYYB0YWL2d5zvnuTFellBIOedoiyKH5M0iwnlKH7HZL6dDB6ngLDfLFYctUKjie9gHFaS/sAX1xNEq525QxwFXRGGMEkx4Th491rUZdV3YiIZ6Ljfd+lfSyAtZloacQgAkqSJCGhxM6t7cwwuUGPz4N0YKyvO6I9WDeMPMSo8Z4Ca/kJ6vMEYW5f1MX7W1lVxaG8vqX8hNFdjlc0iCBBSF4ERT/3Pl7RbMGMXF2KZMh/C+gDpNS7RRsp0OaRGzx0/t8e0jgmcczyLCWEePhni/23JWalzjdu0a3ZvgEaNLXeugEAAA==',
      };

      // Act
      const data = extractDataFromEnvelope(
        event,
        'powertools_base64_gzip(payload) | powertools_json(@).logGroup',
        {
          customFunctions: new PowertoolsFunctions(),
        }
      );

      // Assess
      expect(data).toStrictEqual('/aws/lambda/powertools-example');
    });

    it('throws when a base64 gzip string expands past the size limit', () => {
      // Prepare
      vi.stubEnv('POWERTOOLS_MAX_DECOMPRESSED_SIZE', '1024');
      const event = {
        payload: gzipSync(Buffer.alloc(2048, 'a')).toString('base64'),
      };

      // Act & Assess
      expect(() =>
        extractDataFromEnvelope(event, 'powertools_base64_gzip(payload)', {
          customFunctions: new PowertoolsFunctions(),
        })
      ).toThrow(
        expect.objectContaining({
          name: 'FunctionEvaluationError',
          functionName: 'powertools_base64_gzip',
          cause: expect.objectContaining({ code: 'ERR_BUFFER_TOO_LARGE' }),
        })
      );
    });

    it('decodes a base64 gzip string within the configured size limit', () => {
      // Prepare
      vi.stubEnv('POWERTOOLS_MAX_DECOMPRESSED_SIZE', '4096');
      const event = {
        payload: gzipSync(Buffer.alloc(2048, 'a')).toString('base64'),
      };

      // Act
      const data = extractDataFromEnvelope(
        event,
        'powertools_base64_gzip(payload)',
        { customFunctions: new PowertoolsFunctions() }
      );

      // Assess
      expect(data).toStrictEqual('a'.repeat(2048));
    });

    it('decodes a base64 string', () => {
      // Prepare
      const event = {
        payload:
          'eyJ1c2VyX2lkIjogMTIzLCAicHJvZHVjdF9pZCI6IDEsICJxdWFudGl0eSI6IDIsICJwcmljZSI6IDEwLjQwLCAiY3VycmVuY3kiOiAiVVNEIn0=',
      };

      // Act
      const data = extractDataFromEnvelope(
        event,
        'powertools_json(powertools_base64(payload))',
        {
          customFunctions: new PowertoolsFunctions(),
        }
      );

      // Assess
      expect(data).toStrictEqual({
        user_id: 123,
        product_id: 1,
        quantity: 2,
        price: 10.4,
        currency: 'USD',
      });
    });

    it.each([
      {
        functionName: 'powertools_base64',
        expression: 'powertools_base64(payload)',
        payload: Buffer.from([0xf0]).toString('base64'),
      },
      {
        functionName: 'powertools_base64_gzip',
        expression: 'powertools_base64_gzip(payload)',
        payload: gzipSync(Buffer.from([0xf0])).toString('base64'),
      },
    ])(
      'throws when $functionName decodes a payload that is not valid UTF-8',
      ({ functionName, expression, payload }) => {
        // Prepare
        const event = { payload };

        // Act & Assess
        expect(() =>
          extractDataFromEnvelope(event, expression, {
            customFunctions: new PowertoolsFunctions(),
          })
        ).toThrow(
          expect.objectContaining({
            name: 'FunctionEvaluationError',
            functionName,
            cause: expect.objectContaining({ name: 'TypeError' }),
          })
        );
      }
    );

    it('uses the custom function extending the powertools custom functions', () => {
      // Prepare
      class CustomFunctions extends PowertoolsFunctions {
        @PowertoolsFunctions.signature({
          argumentsSpecs: [['string']],
        })
        public funcDecodeBrotliCompression(value: string): string {
          const encoded = fromBase64(value, 'base64');
          const uncompressed = brotliDecompressSync(encoded);

          return uncompressed.toString();
        }
      }
      const event = {
        Records: [
          {
            application: 'messaging-app',
            datetime: '2022-01-01T00:00:00.000Z',
            notification: 'GyYA+AXhZKk/K5DkanoQSTYpSKMwwxXh8DRWVo9A1hLqAQ==',
          },
        ],
      };

      // Act
      const messages = extractDataFromEnvelope<string>(
        event,
        'Records[*].decode_brotli_compression(notification) | [*].powertools_json(@).message',
        { customFunctions: new CustomFunctions() }
      );

      // Assess
      expect(messages).toStrictEqual(['hello world']);
    });

    it('correctly registers all the custom functions', () => {
      // Prepare
      class CustomFunctions extends PowertoolsFunctions {
        @PowertoolsFunctions.signature({
          argumentsSpecs: [['string']],
        })
        public funcPassThrough(value: string): string {
          return value;
        }
      }

      // Act
      const customFunctions = new CustomFunctions();
      search('pass_through(foo)', { foo: 'bar' }, { customFunctions });

      // Assess
      expect(customFunctions.methods.size).toBeGreaterThan(
        new PowertoolsFunctions().methods.size
      );
    });
  });
});
