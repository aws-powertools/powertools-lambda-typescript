import { AssertionError } from 'node:assert';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { PowertoolsLogFormatter } from '../../src/formatter/PowertoolsLogFormatter.js';
import {
  LogFormatter,
  Logger,
  LogItem,
  LogLevelThreshold,
} from '../../src/index.js';
import type {
  CustomJsonReplacerFn,
  LogAttributes,
} from '../../src/types/Logger.js';
import type { LogKey, UnformattedAttributes } from '../../src/types/logKeys.js';

const fileNameRegexpWithLine = new RegExp(/formatters.test.ts:\d+:\d+/);
const formatter = new PowertoolsLogFormatter();
class ErrorWithCause extends Error {
  public constructor(message: string, options?: { cause: unknown }) {
    super(message, options);
    this.name = 'ErrorWithCause';
  }
}
class ErrorWithCauseString extends Error {
  public constructor(message: string, options?: { cause: string }) {
    super(message, options);
    this.name = 'ErrorWithCauseString';
  }
}

/**
 * Unformatted attributes for testing
 */
const unformattedAttributes: UnformattedAttributes = {
  sampleRateValue: 0.25,
  awsRegion: 'eu-west-1',
  environment: 'prod',
  serviceName: 'hello-world',
  xRayTraceId: '1-5759e988-bd862e3fe1be46a994272793',
  logLevel: 'WARN',
  timestamp: new Date(),
  message: 'This is a WARN log',
  error: new Error('Something happened!'),
  lambdaContext: {
    functionName: 'my-lambda-function',
    memoryLimitInMB: '123',
    functionVersion: '1.23.3',
    coldStart: true,
    invokedFunctionArn:
      'arn:aws:lambda:eu-west-1:123456789012:function:Example',
    awsRequestId: 'abcdefg123456789',
    tenantId: 'cff02b3a-0e12-4be2-b3e0-758b49c4cd9b',
  },
};

const jsonReplacerFn: CustomJsonReplacerFn = (_: string, value: unknown) =>
  value instanceof Set ? [...value] : value;

/**
 * A custom log formatter that formats logs using only the message, log level as a number, and timestamp.
 *
 * @example
 * ```json
 * {
 *   "message": "This is a WARN log",
 *   "logLevel": 16,
 *   "timestamp": "2016-06-20T12:08:10.000Z"
 * }
 * ```
 */
class CustomFormatter extends LogFormatter {
  public formatAttributes(
    attributes: UnformattedAttributes,
    additionalLogAttributes: LogAttributes
  ): LogItem {
    const { message, logLevel, timestamp } = attributes;
    const customAttributes = {
      message,
      logLevel: Object.entries(LogLevelThreshold).find(
        ([name]) => name === logLevel.toUpperCase()
      )?.[1],
      timestamp,
    };
    return new LogItem({ attributes: customAttributes }).addAttributes(
      additionalLogAttributes
    );
  }
}

describe('Formatters', () => {
  // Ensure dev mode is on for logger initialization
  vi.stubEnv('POWERTOOLS_DEV', 'true');
  const logger = new Logger();
  const loggerWithReplacer = new Logger({ jsonReplacerFn });
  const loggerWithCustomLogFormatter = new Logger({
    logFormatter: new CustomFormatter(),
  });
  vi.unstubAllEnvs();

  beforeEach(() => {
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    const mockDate = new Date(1466424490000);
    vi.useFakeTimers().setSystemTime(mockDate);
    vi.clearAllMocks();
    unformattedAttributes.timestamp = mockDate;
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // #region base log keys

  it('formats the base log keys', () => {
    // Prepare
    const unformattedAttributes: UnformattedAttributes = {
      sampleRateValue: 0,
      awsRegion: 'eu-west-1',
      environment: '',
      serviceName: 'hello-world',
      xRayTraceId: '1-5759e988-bd862e3fe1be46a994272793',
      logLevel: 'WARN',
      timestamp: new Date(),
      message: 'This is a WARN log',
    };
    const additionalLogAttributes: LogAttributes = {};

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    // Assess
    expect(value.getAttributes()).toEqual({
      cold_start: undefined,
      function_arn: undefined,
      function_memory_size: undefined,
      function_name: undefined,
      function_request_id: undefined,
      level: 'WARN',
      message: 'This is a WARN log',
      sampling_rate: 0,
      service: 'hello-world',
      timestamp: '2016-06-20T12:08:10.000Z',
      xray_trace_id: '1-5759e988-bd862e3fe1be46a994272793',
      tenant_id: undefined,
    });
    expect(value).toBeInstanceOf(LogItem);
  });

  // #region base log keys with context

  it('formats the base log keys with context', () => {
    // Prepare
    const additionalLogAttributes: LogAttributes = {};

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    // Assess
    expect(value.getAttributes()).toEqual({
      cold_start: true,
      function_arn: 'arn:aws:lambda:eu-west-1:123456789012:function:Example',
      function_memory_size: '123',
      function_name: 'my-lambda-function',
      function_request_id: 'abcdefg123456789',
      level: 'WARN',
      message: 'This is a WARN log',
      sampling_rate: 0.25,
      service: 'hello-world',
      timestamp: '2016-06-20T12:08:10.000Z',
      xray_trace_id: '1-5759e988-bd862e3fe1be46a994272793',
      tenant_id: 'cff02b3a-0e12-4be2-b3e0-758b49c4cd9b',
    });
  });

  it('when `logRecordOrder` is set, it orders the attributes in the log item', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['message', 'timestamp', 'service'],
    });
    const additionalLogAttributes: LogAttributes = {};

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    const response = value.getAttributes();

    // Assess
    expect(response).toStrictEqual({
      message: 'This is a WARN log',
      timestamp: '2016-06-20T12:08:10.000Z',
      service: 'hello-world',
      level: 'WARN',
      cold_start: true,
      function_arn: 'arn:aws:lambda:eu-west-1:123456789012:function:Example',
      function_memory_size: '123',
      function_name: 'my-lambda-function',
      function_request_id: 'abcdefg123456789',
      sampling_rate: 0.25,
      xray_trace_id: '1-5759e988-bd862e3fe1be46a994272793',
      tenant_id: 'cff02b3a-0e12-4be2-b3e0-758b49c4cd9b',
    });
  });

  it('when `logRecordOrder` is set, it orders the attributes in the log item taking `additionalLogAttributes` into consideration', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: new Set<LogKey>([
        'message',
        'additional_key',
        'timestamp',
        'level',
        'service',
      ]),
    });
    const additionalLogAttributes: LogAttributes = {
      additional_key: 'additional_value',
      another_key: 'another_value',
    };

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    const response = value.getAttributes();

    // Assess
    expect(response).toStrictEqual({
      message: 'This is a WARN log',
      additional_key: 'additional_value',
      timestamp: '2016-06-20T12:08:10.000Z',
      level: 'WARN',
      service: 'hello-world',
      cold_start: true,
      function_arn: 'arn:aws:lambda:eu-west-1:123456789012:function:Example',
      function_memory_size: '123',
      function_name: 'my-lambda-function',
      function_request_id: 'abcdefg123456789',
      sampling_rate: 0.25,
      xray_trace_id: '1-5759e988-bd862e3fe1be46a994272793',
      tenant_id: 'cff02b3a-0e12-4be2-b3e0-758b49c4cd9b',
      another_key: 'another_value',
    });
  });

  it('when `logRecordOrder` is set, even if a key does not exist in attributes, it orders the attributes correctly', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: [
        'message',
        'additional_key',
        'not_present',
        'timestamp',
        'level',
      ],
    });
    const additionalLogAttributes: LogAttributes = {
      additional_key: 'additional_value',
    };

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    const response = value.getAttributes();

    // Assess
    expect(response).toStrictEqual({
      message: 'This is a WARN log',
      additional_key: 'additional_value',
      timestamp: '2016-06-20T12:08:10.000Z',
      level: 'WARN',
      service: 'hello-world',
      cold_start: true,
      function_arn: 'arn:aws:lambda:eu-west-1:123456789012:function:Example',
      function_memory_size: '123',
      function_name: 'my-lambda-function',
      function_request_id: 'abcdefg123456789',
      sampling_rate: 0.25,
      xray_trace_id: '1-5759e988-bd862e3fe1be46a994272793',
      tenant_id: 'cff02b3a-0e12-4be2-b3e0-758b49c4cd9b',
    });
  });

  it('when logRecordOrder is not set, it will not order the attributes in the log item', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter();
    const additionalLogAttributes: LogAttributes = {
      additional_key: 'additional_value',
    };

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    const response = value.getAttributes();

    // Assess
    expect(response).toStrictEqual({
      level: 'WARN',
      message: 'This is a WARN log',
      timestamp: '2016-06-20T12:08:10.000Z',
      service: 'hello-world',
      cold_start: true,
      function_arn: 'arn:aws:lambda:eu-west-1:123456789012:function:Example',
      function_memory_size: '123',
      function_name: 'my-lambda-function',
      function_request_id: 'abcdefg123456789',
      sampling_rate: 0.25,
      xray_trace_id: '1-5759e988-bd862e3fe1be46a994272793',
      tenant_id: 'cff02b3a-0e12-4be2-b3e0-758b49c4cd9b',
      additional_key: 'additional_value',
    });
  });

  it('reads an additional key listed twice in `logRecordOrder` only once', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['additional_key', 'message', 'additional_key'],
    });
    let reads = 0;
    const additionalLogAttributes: LogAttributes = {};
    Object.defineProperty(additionalLogAttributes, 'additional_key', {
      enumerable: true,
      get: () => {
        reads += 1;
        return `additional_value_${reads}`;
      },
    });

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    const response = value.getAttributes();

    // Assess
    expect(reads).toBe(1);
    expect(response.additional_key).toBe('additional_value_1');
    expect(Object.keys(response).slice(0, 2)).toStrictEqual([
      'additional_key',
      'message',
    ]);
  });

  it('keeps the keys of the log item in the order of `logRecordOrder`', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['additional_key', 'not_present', 'message', 'level'],
    });
    const additionalLogAttributes: LogAttributes = {
      additional_key: 'additional_value',
      another_key: 'another_value',
    };

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    // Assess
    expect(Object.keys(value.getAttributes())).toStrictEqual([
      'additional_key',
      'message',
      'level',
      'timestamp',
      'service',
      'cold_start',
      'function_arn',
      'function_memory_size',
      'function_name',
      'function_request_id',
      'sampling_rate',
      'xray_trace_id',
      'tenant_id',
      'another_key',
    ]);
  });

  it('does not let an additional key overwrite an ordered standard key', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['message'],
    });

    // Act
    const value = formatter.formatAttributes(unformattedAttributes, {
      message: 'additional message',
    });

    // Assess
    expect(value.getAttributes().message).toBe('This is a WARN log');
  });

  it('orders an additional key named like a property every object inherits', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['constructor', 'message'],
    });
    const additionalLogAttributes: LogAttributes = {};
    Object.defineProperty(additionalLogAttributes, 'constructor', {
      enumerable: true,
      value: 'additional_value',
    });

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    const response = value.getAttributes();

    // Assess
    expect(response.constructor).toBe('additional_value');
    expect(Object.keys(response).slice(0, 2)).toStrictEqual([
      'constructor',
      'message',
    ]);
  });

  it('logs an additional key that cannot be read as unreadable', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['message'],
    });
    const additionalLogAttributes: LogAttributes = {};
    Object.defineProperty(additionalLogAttributes, 'additional_key', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    // Assess
    expect(value.getAttributes().additional_key).toBe(
      '[Unable to read property]'
    );
  });

  it('logs an ordered additional key that cannot be read as unreadable', () => {
    // Prepare
    const formatter = new PowertoolsLogFormatter({
      logRecordOrder: ['additional_key'],
    });
    const additionalLogAttributes: LogAttributes = {};
    Object.defineProperty(additionalLogAttributes, 'additional_key', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    const value = formatter.formatAttributes(
      unformattedAttributes,
      additionalLogAttributes
    );

    // Assess
    expect(Object.keys(value.getAttributes())[0]).toBe('additional_key');
    expect(value.getAttributes().additional_key).toBe(
      '[Unable to read property]'
    );
  });

  // #region format errors

  it.each([
    {
      error: new Error('Something went wrong'),
      name: 'Error',
      expectedFields: {
        location: expect.any(String),
        message: 'Something went wrong',
        cause: undefined,
      },
    },
    {
      error: new ReferenceError('doesNotExist is not defined'),
      name: 'ReferenceError',
      expectedFields: {
        location: expect.any(String),
        message: 'doesNotExist is not defined',
        cause: undefined,
      },
    },
    {
      error: new AssertionError({
        actual: 1,
        expected: 2,
        operator: 'strictEqual',
      }),
      name: 'AssertionError',
      expectedFields: {
        location: expect.stringMatching(
          /(node:)*internal\/assert\/assertion_error(.js)*:\d+$/
        ),
        message: expect.stringMatching(/Expected values to be strictly equal/),
        cause: undefined,
        actual: 1,
        expected: 2,
        operator: 'strictEqual',
        code: 'ERR_ASSERTION',
        generatedMessage: true,
        diff: process.versions.node >= '22.19.0' ? 'simple' : undefined,
      },
    },
    {
      error: new RangeError('The argument must be between 10 and 20'),
      name: 'RangeError',
      expectedFields: {
        location: expect.any(String),
        message: 'The argument must be between 10 and 20',
        cause: undefined,
      },
    },
    {
      error: new ReferenceError('foo is not defined'),
      name: 'ReferenceError',
      expectedFields: {
        location: expect.any(String),
        message: 'foo is not defined',
        cause: undefined,
      },
    },
    {
      error: new SyntaxError(`Unexpected identifier 'bar'`),
      name: 'SyntaxError',
      expectedFields: {
        location: expect.any(String),
        message: `Unexpected identifier 'bar'`,
        cause: undefined,
      },
    },
    {
      error: new TypeError(`Cannot read property 'foo' of null`),
      name: 'TypeError',
      expectedFields: {
        location: expect.any(String),
        message: expect.stringMatching(/Cannot read property/),
        cause: undefined,
      },
    },
    {
      error: new URIError('URI malformed'),
      name: 'URIError',
      expectedFields: {
        location: expect.any(String),
        message: 'URI malformed',
        cause: undefined,
      },
    },
    {
      error: new ErrorWithCause('foo', { cause: new Error('bar') }),
      name: 'ErrorWithCause',
      expectedFields: {
        location: expect.any(String),
        message: 'foo',
        cause: {
          location: expect.any(String),
          message: 'bar',
          name: 'Error',
          stack: expect.arrayContaining([
            expect.stringMatching(fileNameRegexpWithLine),
          ]),
        },
      },
    },
    {
      error: new ErrorWithCauseString('foo', { cause: 'bar' }),
      name: 'ErrorWithCauseString',
      expectedFields: {
        location: expect.any(String),
        message: 'foo',
        cause: 'bar',
      },
    },
  ])(
    'formats standard errors correctly ($name)',
    ({ error, name, expectedFields }) => {
      // Act
      const formattedError = formatter.formatError(error);

      // Assess
      expect(formattedError).toEqual({
        stack: expect.arrayContaining([
          expect.stringMatching(fileNameRegexpWithLine),
        ]),
        name,
        ...expectedFields,
      });
    }
  );

  it('formats stack as string when not in dev mode', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', 'false'); // Ensure dev mode is off

    const error = new Error('Test error');
    const formatter = new PowertoolsLogFormatter();

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError.stack).toEqual(expect.any(String));
    expect(Array.isArray(formattedError.stack)).toBe(false);
  });

  it('formats custom errors by including only enumerable properties', () => {
    // Prepare
    const customSymbol = Symbol('customSymbol');
    class CustomError extends Error {
      public otherProperty: string;

      public constructor(
        message: string,
        public readonly code: number
      ) {
        super(message);
        this.name = 'CustomError';
        this.otherProperty = 'otherProperty';
      }

      public [customSymbol] = (): void => {
        // do nothing
      };
    }

    class SuperCustomError extends CustomError {
      public extraProperty: string;
      public constructor(message: string, code: number) {
        super(message, code);
        this.name = 'SuperCustomError';
        this.extraProperty = 'extraProperty';
      }
    }

    // Act
    const formattedError = formatter.formatError(
      new SuperCustomError('Something went wrong', 500)
    );

    // Assess
    expect(formattedError).toEqual({
      location: expect.any(String),
      stack: expect.arrayContaining([
        expect.stringMatching(fileNameRegexpWithLine),
      ]),
      name: 'SuperCustomError',
      message: 'Something went wrong',
      code: 500,
      otherProperty: 'otherProperty',
      extraProperty: 'extraProperty',
    });
  });

  it('drops the cause of an error that is its own cause', () => {
    // Prepare
    const error = new Error('Something went wrong');
    error.cause = error;

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual({
      location: expect.any(String),
      stack: expect.any(Array),
      name: 'Error',
      message: 'Something went wrong',
      cause: undefined,
    });
  });

  it('drops the error that closes a longer cycle of causes', () => {
    // Prepare
    const root = new Error('root');
    const intermediate = new Error('intermediate', { cause: root });
    root.cause = intermediate;

    // Act
    const formattedError = formatter.formatError(root);

    // Assess
    expect(formattedError).toEqual(
      expect.objectContaining({
        message: 'root',
        cause: expect.objectContaining({
          message: 'intermediate',
          cause: undefined,
        }),
      })
    );
  });

  it('formats the errors an AggregateError was created with', () => {
    // Prepare
    const error = new AggregateError(
      [new TypeError('first'), new RangeError('second')],
      'many failures'
    );

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual(
      expect.objectContaining({
        name: 'AggregateError',
        message: 'many failures',
        errors: [
          expect.objectContaining({ name: 'TypeError', message: 'first' }),
          expect.objectContaining({ name: 'RangeError', message: 'second' }),
        ],
      })
    );
  });

  it('formats an error that is both the cause and an aggregated error of an AggregateError in both places', () => {
    // Prepare
    const nested = new Error('nested');
    const error = new AggregateError([nested], 'many failures', {
      cause: nested,
    });

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual(
      expect.objectContaining({
        cause: expect.objectContaining({ message: 'nested' }),
        errors: [expect.objectContaining({ message: 'nested' })],
      })
    );
  });

  it('drops an aggregated error that is the AggregateError itself', () => {
    // Prepare
    const error = new AggregateError([], 'many failures');
    error.errors.push(error);

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual(
      expect.objectContaining({ errors: [undefined] })
    );
  });

  it('keeps the errors of an AggregateError as they are when they are not an array', () => {
    // Prepare
    const error = new AggregateError([], 'many failures');
    Object.defineProperty(error, 'errors', { value: 'not an array' });

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual(
      expect.objectContaining({ errors: 'not an array' })
    );
  });

  it('formats a property of an error that cannot be read as unreadable', () => {
    // Prepare
    const error = new Error('Something went wrong');
    Object.defineProperty(error, 'detail', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual(
      expect.objectContaining({
        message: 'Something went wrong',
        detail: '[Unable to read property]',
      })
    );
  });

  it('formats an error without a stack with no location', () => {
    // Prepare
    const error = new Error('Something went wrong');
    error.stack = undefined;

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual({
      location: '',
      stack: undefined,
      name: 'Error',
      message: 'Something went wrong',
      cause: undefined,
    });
  });

  it('formats an error whose stack is not a string with no location', () => {
    // Prepare
    const error = new Error('Something went wrong');
    // @ts-expect-error - the stack is typed as a string, but JavaScript callers can set anything
    error.stack = 42;

    // Act
    const formattedError = formatter.formatError(error);

    // Assess
    expect(formattedError).toEqual({
      location: '',
      stack: 42,
      name: 'Error',
      message: 'Something went wrong',
      cause: undefined,
    });
  });

  // #region format timestamps

  it('returns a compliant ISO 8601 timestamp', () => {
    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T12:08:10.000Z');
  });

  it('formats the timestamp to ISO 8601, accounting for the `America/New_York` timezone offset', () => {
    // Prepare
    vi.stubEnv('TZ', 'America/New_York');
    /*
      Difference between UTC and `America/New_York`(GMT -04.00) is 240 minutes.
      The positive value indicates that `America/New_York` is behind UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(240);

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T08:08:10.000-04:00');
  });

  it('formats the timestamp to ISO 8601, accounting for the `America/St_Johns` timezone offset', () => {
    // Prepare
    vi.stubEnv('TZ', 'America/St_Johns');
    /*
      Difference between UTC and `America/St_Johns`(GMT -02.30) is 150 minutes.
      The positive value indicates that `America/St_Johns` is behind UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(150);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T09:38:10.000-02:30');
  });

  it('formats the timestamp to ISO 8601 with correct milliseconds for `America/New_York` timezone', () => {
    // Prepare
    vi.stubEnv('TZ', 'America/New_York');
    /*
      Difference between UTC and `America/New_York`(GMT -04.00) is 240 minutes.
      The positive value indicates that `America/New_York` is behind UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(240);

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T08:08:10.000-04:00');
  });

  it('formats the timestamp to ISO 8601, adjusting for `America/New_York` timezone, preserving milliseconds and accounting for date change', () => {
    // Prepare
    vi.stubEnv('TZ', 'America/New_York');
    /*
      Difference between UTC and `America/New_York`(GMT -04.00) is 240 minutes.
      The positive value indicates that `America/New_York` is behind UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(240);

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T08:08:10.000-04:00');
  });

  it('it formats the timestamp to ISO 8601 with correct milliseconds for `Asia/Dhaka` timezone', () => {
    // Prepare
    vi.stubEnv('TZ', 'Asia/Dhaka');
    vi.setSystemTime(new Date('2016-06-20T12:08:10.910Z'));
    /*
      Difference between UTC and `Asia/Dhaka`(GMT +06.00) is 360 minutes.
      The negative value indicates that `Asia/Dhaka` is ahead of UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-360);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T18:08:10.910+06:00');
  });

  it('formats the timestamp to ISO 8601, adjusting for `Asia/Dhaka` timezone, preserving milliseconds and accounting for date change', () => {
    // Prepare
    vi.stubEnv('TZ', 'Asia/Dhaka');
    const mockDate = new Date('2016-06-20T20:08:10.910Z');
    vi.setSystemTime(mockDate);
    /*
      Difference between UTC and `Asia/Dhaka`(GMT +06.00) is 360 minutes.
      The negative value indicates that `Asia/Dhaka` is ahead of UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-360);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-21T02:08:10.910+06:00');
  });

  it('returns defaults to :UTC when an env variable service is not set', () => {
    // Prepare
    vi.stubEnv('TZ', undefined);

    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-360);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T12:08:10.000Z');
  });

  it('defaults to :UTC when the TZ env variable is set to :/etc/localtime', () => {
    // Prepare
    vi.stubEnv('TZ', ':/etc/localtime');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T12:08:10.000+00:00');
  });

  it('formats the timestamp using the `Asia/Kolkata` timezone alias, which is resolvable but not in the canonical list', () => {
    // Prepare
    vi.stubEnv('TZ', 'Asia/Kolkata');
    /*
      Difference between UTC and `Asia/Kolkata`(GMT +05.30) is 330 minutes.
      The negative value indicates that `Asia/Kolkata` is ahead of UTC.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const timestamp = formatter.formatTimestamp(new Date());

    // Assess
    expect(timestamp).toEqual('2016-06-20T17:38:10.000+05:30');
  });

  it('falls back to UTC for both the date and the offset when the timezone is unresolvable', () => {
    // Prepare
    vi.stubEnv('TZ', ':/etc/localtime');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    /*
      Simulate an OS-level local timezone with a non-zero offset while the
      TZ value itself is unresolvable by Intl.DateTimeFormat; the emitted
      timestamp must not mix UTC digits with a non-zero offset.
    */
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330);
    const formatter = new PowertoolsLogFormatter();

    // Act
    const first = formatter.formatTimestamp(new Date());
    const fromCache = formatter.formatTimestamp(new Date());

    // Assess
    expect(first).toEqual('2016-06-20T12:08:10.000+00:00');
    expect(fromCache).toEqual('2016-06-20T12:08:10.000+00:00');
  });

  it('emits a warning only once when falling back to UTC for an unresolvable timezone', () => {
    // Prepare
    vi.stubEnv('TZ', ':/etc/localtime');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
    const formatter = new PowertoolsLogFormatter();

    // Act
    formatter.formatTimestamp(new Date());
    vi.stubEnv('TZ', 'America/New_York');
    formatter.formatTimestamp(new Date());
    vi.stubEnv('TZ', ':/etc/localtime');
    formatter.formatTimestamp(new Date());

    // Assess
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Invalid or unresolvable time zone: ":/etc/localtime" - falling back to UTC.'
    );
  });

  it('reuses the date formatter across calls while the timezone does not change', () => {
    // Prepare
    vi.stubEnv('TZ', 'America/New_York');
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(240);
    const formatter = new PowertoolsLogFormatter();
    const dateTimeFormatSpy = vi.spyOn(Intl, 'DateTimeFormat');
    onTestFinished(() => dateTimeFormatSpy.mockRestore());

    // Act
    const first = formatter.formatTimestamp(new Date());
    vi.setSystemTime(new Date('2016-06-21T03:08:10.123Z'));
    const second = formatter.formatTimestamp(new Date());

    // Assess
    expect(first).toEqual('2016-06-20T08:08:10.000-04:00');
    expect(second).toEqual('2016-06-20T23:08:10.123-04:00');
    expect(dateTimeFormatSpy).toHaveBeenCalledTimes(1);
  });

  it('honours changes to the TZ env variable between calls on the same formatter', () => {
    // Prepare
    const offsetSpy = vi.spyOn(Date.prototype, 'getTimezoneOffset');
    const formatter = new PowertoolsLogFormatter();

    // Act
    vi.stubEnv('TZ', 'America/New_York');
    offsetSpy.mockReturnValue(240);
    const newYork = formatter.formatTimestamp(new Date());
    vi.stubEnv('TZ', 'Asia/Dhaka');
    offsetSpy.mockReturnValue(-360);
    const dhaka = formatter.formatTimestamp(new Date());
    vi.stubEnv('TZ', ':/etc/localtime');
    const invalid = formatter.formatTimestamp(new Date());
    vi.stubEnv('TZ', 'UTC');
    const utc = formatter.formatTimestamp(new Date());
    vi.stubEnv('TZ', 'America/New_York');
    offsetSpy.mockReturnValue(240);
    const newYorkAgain = formatter.formatTimestamp(new Date());

    // Assess
    expect(newYork).toEqual('2016-06-20T08:08:10.000-04:00');
    expect(dhaka).toEqual('2016-06-20T18:08:10.000+06:00');
    expect(invalid).toEqual('2016-06-20T12:08:10.000+00:00');
    expect(utc).toEqual('2016-06-20T12:08:10.000Z');
    expect(newYorkAgain).toEqual('2016-06-20T08:08:10.000-04:00');
  });

  // #region format stack traces

  it.each([
    {
      action:
        'returns the location of the topmost frame without a function name',
      stack:
        'Error: Things keep happening!\n' +
        '   at /home/foo/bar/file-that-threw-the-error.ts:22:5\n' +
        '   at SomeOther.function (/home/foo/bar/some-file.ts:154:19)',
      expected: '/home/foo/bar/file-that-threw-the-error.ts:22',
    },
    {
      action: 'returns a location for a frame whose path contains spaces',
      stack:
        'Error: Things keep happening!\n' +
        '   at /var/task/folder with spaces/index.js:42:7',
      expected: '/var/task/folder with spaces/index.js:42',
    },
    {
      action: 'returns a location for a frame whose path is a file URL',
      stack:
        'Error: Things keep happening!\n' +
        '   at file:///home/foo/bar/some-file.ts:154:19',
      expected: 'file:///home/foo/bar/some-file.ts:154',
    },
    {
      action:
        'returns a location for a frame without a function name whose path contains colons',
      stack:
        'Error: Things keep happening!\n' +
        '   at node:internal/run_main:36:49',
      expected: 'node:internal/run_main:36',
    },
    {
      action:
        'returns a location for a stack ending with an optional backslash',
      stack:
        'Error: Reference Error!\n' +
        '   at SomeOther.function (/home/foo/bar/some-frame-with-ending-backslash.ts:154:19)\\',
      expected: '/home/foo/bar/some-frame-with-ending-backslash.ts:154',
    },
    {
      action: 'returns a location for a path containing multiple colons',
      stack:
        'Error: The message failed to send\n' +
        'at Script.runInThisContext (node:vm:130:12)\n' +
        '... 7 lines matching cause stack trace ...\n' +
        'at [_line] [as _line] (node:internal/readline/interface:886:18) {\n' +
        '[cause]: Error: The remote HTTP server responded with a 500 status\n' +
        '  at REPL1:1:15\n' +
        '  at Script.runInThisContext (node:vm:130:12)\n' +
        '  at REPLServer.defaultEval (node:repl:574:29)\n' +
        '  at bound (node:domain:426:15)\n' +
        '  at REPLServer.runBound [as eval] (node:domain:437:12)\n' +
        '  at REPLServer.onLine (node:repl:902:10)\n' +
        '  at REPLServer.emit (node:events:549:35)\n' +
        '  at REPLServer.emit (node:domain:482:12)\n' +
        '  at [_onLine] [as _onLine] (node:internal/readline/interface:425:12)\n' +
        '  at [_line] [as _line] (node:internal/readline/interface:886:18)  \n',
      expected: 'node:vm:130',
    },
    {
      action: 'returns a location for a nested path',
      stack:
        'Error: unknown\n' +
        'at eval (eval at <anonymous> (file:///home/foo/bar/some-file.ts:1:35), <anonymous>:1:7)\n' +
        'at <anonymous> (/home/foo/bar/file-that-threw-the-error.ts:52:3)\n' +
        'at ModuleJob.run (node:internal/modules/esm/module_job:218:25)\n' +
        'at async ModuleLoader.import (node:internal/modules/esm/loader:329:24)\n' +
        'at async loadESM (node:internal/process/esm_loader:28:7)\n' +
        'at async handleMainPromise (node:internal/modules/run_main:113:12)\n',
      expected: '/home/foo/bar/file-that-threw-the-error.ts:52',
    },
    {
      condition: 'returns an empty location when the stack is undefined',
      stack: undefined,
      expected: '',
    },
    {
      action: 'returns an empty location when the stack is malformed',
      stack: 'A weird stack trace...',
      expected: '',
    },
    {
      action:
        'returns an empty location when a frame without a function name has no line and column',
      stack: 'Error: Things keep happening!\n   at native:1',
      expected: '',
    },
    {
      action:
        'returns an empty location when the line and column of a frame are not numbers',
      stack: 'Error: Things keep happening!\n   at /var/task/index.js:a:b',
      expected: '',
    },
  ])('it $action', ({ stack, expected }) => {
    // Act
    const errorLocation = formatter.getCodeLocation(stack);

    // Assess
    expect(errorLocation).toEqual(expected);
  });

  it('parses a long frame without a function name in linear time', () => {
    // Prepare
    const stack = `at ${' '.repeat(100_000)}x`;
    const start = performance.now();

    // Act
    const errorLocation = formatter.getCodeLocation(stack);

    // Assess
    expect(errorLocation).toEqual('');
    expect(performance.now() - start).toBeLessThan(1000);
  });

  // #region custom JSON replacer

  it('correctly serializes shared object references across different keys', () => {
    // Prepare
    const x1 = [{ value: '1' }];

    // Act
    logger.info('foo', { x1, destructed: [...x1] });

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        x1: [{ value: '1' }],
        destructed: [{ value: '1' }],
      })
    );
  });

  it('correctly serializes multiple spread arrays sharing the same elements', () => {
    // Prepare
    const x1 = [{ value: '1' }];

    // Act
    logger.info('foo', { destructed1: [...x1], destructed2: [...x1] });

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        destructed1: [{ value: '1' }],
        destructed2: [{ value: '1' }],
      })
    );
  });

  it('ignores keys with circular references when stringifying', () => {
    // Prepare
    const circularObject = {
      foo: 'bar',
      self: {},
    };
    circularObject.self = circularObject;

    // Act
    logger.info('foo', { circularObject });

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        circularObject: {
          foo: 'bar',
        },
      })
    );
  });

  it('ignores keys with circular references of a class instance when stringifying', () => {
    // Prepare
    class Node {
      public readonly name = 'root';
      public self?: Node;
    }
    const node = new Node();
    node.self = node;

    // Act
    logger.info('foo', { node });

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'foo',
        node: { name: 'root' },
      })
    );
  });

  it('replaces bigints with their string representation when stringifying', () => {
    // Prepare
    const bigIntValue = { bigint: BigInt(9007199254740991) };

    // Act
    logger.info('foo', bigIntValue);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        bigint: '9007199254740991',
      })
    );
  });

  it('removes falsy values, except zero, when stringifying', () => {
    // Prepare
    const values = {
      zero: 0,
      emptyString: '',
      nullValue: null,
      undefinedValue: undefined,
      falseValue: false,
    };

    // Act
    logger.info('foo', values);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        zero: 0,
        falseValue: false,
      })
    );
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({ nullValue: null })
    );
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({ emptyString: '' })
    );
  });

  it('should correctly serialize custom values using the provided jsonReplacerFn', () => {
    // Prepare
    const valueWithSet = { value: new Set([1, 2]) };

    // Act
    loggerWithReplacer.info('foo', valueWithSet);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        value: [1, 2],
      })
    );
  });

  it('should serialize using both the existing replacer and the customer-provided one', () => {
    // Prepare
    const valueWithSetAndBigInt = {
      value: new Set([1, 2]),
      number: BigInt(42),
    };

    // Act
    loggerWithReplacer.info('foo', valueWithSetAndBigInt);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        value: [1, 2],
        number: '42',
      })
    );
  });

  it('propagates the JSON customer-provided replacer function to child loggers', () => {
    // Prepare
    const childLogger = loggerWithReplacer.createChild();

    // Act
    childLogger.info('foo', { foo: new Set([1, 2]) });

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
        message: 'foo',
        foo: [1, 2],
      })
    );
  });

  // #region custom log formatter

  it('formats logs using a custom log formatter', () => {
    // Act
    loggerWithCustomLogFormatter.info('foo');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(1, {
      logLevel: 12,
      message: 'foo',
      timestamp: expect.any(String),
    });
  });

  it('propagates the custom log formatter to child loggers', () => {
    // Prepare
    const childLogger = loggerWithCustomLogFormatter.createChild();

    // Act
    childLogger.info('foo');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(1, {
      logLevel: 12,
      message: 'foo',
      timestamp: expect.any(String),
    });
  });
});
