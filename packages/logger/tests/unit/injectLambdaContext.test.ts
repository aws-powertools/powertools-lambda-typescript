import { LOGGER_KEY } from '@aws-lambda-powertools/commons';
import type { MiddyLikeRequest } from '@aws-lambda-powertools/commons/types';
import context from '@aws-lambda-powertools/testing-utils/context';
import middy from '@middy/core';
import type { Context } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { search } from '../../src/correlationId.js';
import { Logger } from '../../src/Logger.js';
import { injectLambdaContext } from '../../src/middleware/middy.js';

const event = {
  foo: 'bar',
};

const getContextLogEntries = (overrides?: Record<string, unknown>) => ({
  function_arn: context.invokedFunctionArn,
  function_memory_size: context.memoryLimitInMB,
  function_name: context.functionName,
  function_request_id: context.awsRequestId,
  tenant_id: context.tenantId,
  cold_start: true,
  ...overrides,
});

describe('Inject Lambda Context', () => {
  beforeEach(() => {
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('adds the context to log messages when the feature is enabled', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.addContext(context);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        ...getContextLogEntries(),
      })
    );
  });

  it('replaces the context when a new context is added', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.addContext(context);
    logger.info('Hello, world!');
    logger.addContext({
      ...context,
      awsRequestId: 'c6af9ac6-7b61-11e6-9a41-93e812345679',
    });
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        message: 'Hello, world!',
        ...getContextLogEntries({
          function_request_id: 'c6af9ac6-7b61-11e6-9a41-93e812345679',
          cold_start: false,
        }),
      })
    );
  });

  it('does not include tenant_id when context does not have tenantId', () => {
    // Prepare
    const logger = new Logger();
    const contextWithoutTenantId = {
      ...context,
      tenantId: undefined,
    };

    // Act
    logger.addContext(contextWithoutTenantId);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        function_arn: context.invokedFunctionArn,
        function_memory_size: context.memoryLimitInMB,
        function_name: context.functionName,
        function_request_id: context.awsRequestId,
        cold_start: true,
      })
    );
    expect(console.info).not.toHaveLoggedNth(
      1,
      expect.objectContaining({
        tenant_id: expect.anything(),
      })
    );
  });

  it('adds the context to log messages when the feature is enabled in the Middy.js middleware', async () => {
    // Prepare
    const logger = new Logger();
    const handler = middy(() => {
      logger.info('Hello, world!');
    }).use(injectLambdaContext(logger));

    // Act
    await handler(event, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        ...getContextLogEntries(),
      })
    );
  });

  it('does not include tenant_id when using Middy.js middleware without tenantId in context', async () => {
    // Prepare
    const logger = new Logger();
    const contextWithoutTenantId = {
      ...context,
      tenantId: undefined,
    };
    const handler = middy(() => {
      logger.info('Hello, world!');
    }).use(injectLambdaContext(logger));

    // Act
    await handler(event, contextWithoutTenantId);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).not.toHaveLoggedNth(
      1,
      expect.objectContaining({
        tenant_id: expect.anything(),
      })
    );
  });

  it('adds the context to the messages of each logger instance', async () => {
    // Prepare
    const logger1 = new Logger({ serviceName: 'parent' });
    const logger2 = logger1.createChild({ serviceName: 'child' });
    const handler = middy(() => {
      logger1.info('Hello, world!');
      logger2.info('Hello, world!');
    }).use(injectLambdaContext([logger1, logger2]));

    // Act
    await handler(event, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        service: 'parent',
        ...getContextLogEntries(),
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        message: 'Hello, world!',
        service: 'child',
        ...getContextLogEntries(),
      })
    );
  });

  it('adds the context to the messages when the feature is enabled using the class method decorator', async () => {
    // Prepare
    const logger = new Logger();
    class Test {
      readonly #greeting: string;

      public constructor(greeting: string) {
        this.#greeting = greeting;
      }

      @logger.injectLambdaContext()
      async handler(_event: unknown, _context: Context) {
        this.logGreeting();
      }

      logGreeting() {
        logger.info(this.#greeting);
      }
    }
    const lambda = new Test('Hello, world!');
    const handler = lambda.handler.bind(lambda);

    // Act
    await handler(event, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        ...getContextLogEntries(),
      })
    );
  });

  it('propagates the cold start of the invocation to the child logger instances', () => {
    // Prepare
    const logger = new Logger();
    const handler = () => {
      logger.addContext(context);
      const childLogger = logger.createChild();
      childLogger.info('child');
      childLogger.createChild().info('grandchild');
    };

    // Act
    handler(); // cold start
    handler(); // warm start

    // Assess
    expect(console.info).toHaveBeenCalledTimes(4);
    for (const [index, [message, cold_start]] of [
      ['child', true],
      ['grandchild', true],
      ['child', false],
      ['grandchild', false],
    ].entries()) {
      expect(console.info).toHaveLoggedNth(
        index + 1,
        expect.objectContaining({
          message,
          ...getContextLogEntries({ cold_start }),
        })
      );
    }
  });

  it('propagates the context data to the child logger instances', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.addContext(context);
    const childLogger = logger.createChild({ serviceName: 'child' });
    childLogger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        service: 'child',
        ...getContextLogEntries(),
      })
    );
  });

  it.each([
    {
      case: 'middleware',
      getHandler: (logger: Logger) =>
        middy(() => {
          logger.info('Hello, world!');
        }).use(injectLambdaContext(logger)),
    },
    {
      case: 'decorator',
      getHandler: (logger: Logger) => {
        class Lambda {
          @logger.injectLambdaContext()
          public async handler(
            _event: unknown,
            _context: Context
          ): Promise<void> {
            logger.info('test');
          }
        }
        const lambda = new Lambda();
        return lambda.handler.bind(lambda);
      },
    },
  ])(
    'refreshes sample rate calculation before only during warm starts ($case)',
    async ({ getHandler }) => {
      // Prepare
      const logger = new Logger({ sampleRateValue: 1 });
      const setLogLevelSpy = vi.spyOn(logger, 'setLogLevel');

      const handler = getHandler(logger);

      // Act
      await handler(event, context); // cold start
      await handler(event, context); // warm start

      // Assess
      expect(setLogLevelSpy).toHaveBeenCalledTimes(1);
      expect(console.debug).toHaveBeenCalledTimes(2);
      expect(console.debug).toHaveLoggedNth(
        1,
        expect.objectContaining({
          message: 'Setting log level to DEBUG due to sampling rate',
        })
      );
      expect(console.debug).toHaveLoggedNth(
        2,
        expect.objectContaining({
          message: 'Setting log level to DEBUG due to sampling rate',
        })
      );
    }
  );

  it.each([
    {
      case: 'middleware',
      getHandler: (logger: Logger) =>
        middy(async () => {
          logger.debug('Hello, world!');
        }).use(injectLambdaContext(logger)),
    },
    {
      case: 'decorator',
      getHandler: (logger: Logger) => {
        class Lambda {
          @logger.injectLambdaContext()
          public async handler(
            _event: unknown,
            _context: Context
          ): Promise<void> {
            logger.debug('Hello, world!');
          }
        }
        const lambda = new Lambda();
        return lambda.handler.bind(lambda);
      },
    },
  ])(
    'keeps the log level set outside of the handler during warm starts ($case)',
    async ({ getHandler }) => {
      // Prepare
      const logger = new Logger({ logLevel: 'INFO' });
      logger.setLogLevel('DEBUG');
      const handler = getHandler(logger);

      // Act
      await handler(event, context); // cold start
      await handler(event, context); // warm start

      // Assess
      expect(console.debug).toHaveBeenCalledTimes(2);
      expect(logger.getLevelName()).toBe('DEBUG');
    }
  );

  it.each([
    {
      case: 'middleware',
      getHandler: (logger: Logger) =>
        middy(async () => {
          logger.info('Hello, world!');
        }).use(
          injectLambdaContext(logger, {
            correlationIdPath: 'headers."x-correlation-id"',
          })
        ),
    },
    {
      case: 'decorator',
      getHandler: (logger: Logger) => {
        class Lambda {
          @logger.injectLambdaContext({
            correlationIdPath: 'headers."x-correlation-id"',
          })
          public async handler(
            _event: unknown,
            _context: Context
          ): Promise<void> {
            logger.info('Hello, world!');
          }
        }
        const lambda = new Lambda();
        return lambda.handler.bind(lambda);
      },
    },
  ])('sets correlation ID through $case', async ({ getHandler }) => {
    // Prepare
    const logger = new Logger({ correlationIdSearchFn: search });
    const handler = getHandler(logger);
    const testEvent = {
      headers: {
        'x-correlation-id': '12345-test-id',
      },
    };

    // Act
    await handler(testEvent, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        correlation_id: '12345-test-id',
        ...getContextLogEntries(),
      })
    );
    expect(logger.getCorrelationId()).toBe('12345-test-id');
  });

  it('warns once when correlationIdPath is provided but no search function is available', async () => {
    // Prepare
    const logger = new Logger(); // No search function provided
    const warnSpy = vi.spyOn(logger, 'warn');
    const testEvent = {
      headers: {
        'x-correlation-id': '12345-test-id',
      },
    };
    // Act
    const handler = middy(() => {
      logger.info('Hello, world!');
    }).use(
      injectLambdaContext(logger, {
        correlationIdPath: 'headers.x-correlation-id',
      })
    );

    await handler(testEvent, context);
    await handler(testEvent, context);

    // Assess
    expect(warnSpy).toHaveBeenCalledWith(
      'correlationIdPath is set but no search function was provided. The correlation ID will not be added to the log attributes.'
    );
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('does not set correlation ID when search function returns falsy value', async () => {
    // Prepare
    const logger = new Logger({ correlationIdSearchFn: search });

    // Act - Use middleware which will internally call setCorrelationIdFromPath
    const handler = middy(() => {
      logger.info('Hello, world!');
    }).use(
      injectLambdaContext(logger, {
        correlationIdPath: 'headers."non-existent"',
      })
    );

    await handler({ foo: 'bar' }, context);

    // Assess
    expect(logger.getCorrelationId()).toBeUndefined();
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({
        correlation_id: expect.anything(),
      })
    );
  });

  it('propagates search function to child loggers', () => {
    // Prepare
    const mockSearch = vi.fn().mockReturnValue('found-id');
    const logger = new Logger({ correlationIdSearchFn: mockSearch });

    // Act
    const childLogger = logger.createChild();
    childLogger.setCorrelationId({ some: 'event' }, 'some.path');

    // Assess
    expect(mockSearch).toHaveBeenCalledWith('some.path', { some: 'event' });
    expect(childLogger.getCorrelationId()).toBe('found-id');
  });

  it('allows using different types as correlation ID', () => {
    // Prepare
    const logger = new Logger();
    const numericId = 12345;

    // Act
    logger.setCorrelationId(numericId);
    logger.info('Using numeric ID');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Using numeric ID',
        correlation_id: numericId,
      })
    );
    expect(logger.getCorrelationId()).toBe(numericId);
  });

  it.each([
    {
      case: 'middleware',
      getHandler: (logger: Logger) =>
        middy(async () => {
          logger.info('Hello, world!');
        }).use(
          injectLambdaContext(logger, {
            correlationIdPath: 'headers."x-correlation-id"',
          })
        ),
    },
    {
      case: 'decorator',
      getHandler: (logger: Logger) => {
        class Lambda {
          @logger.injectLambdaContext({
            correlationIdPath: 'headers."x-correlation-id"',
          })
          public async handler(
            _event: unknown,
            _context: Context
          ): Promise<void> {
            logger.info('Hello, world!');
          }
        }
        const lambda = new Lambda();
        return lambda.handler.bind(lambda);
      },
    },
  ])(
    'removes the correlation ID of a previous invocation when the event has none through $case',
    async ({ getHandler }) => {
      // Prepare
      const logger = new Logger({ correlationIdSearchFn: search });
      const handler = getHandler(logger);

      // Act
      await handler(
        { headers: { 'x-correlation-id': '12345-test-id' } },
        context
      );
      await handler({ headers: {} }, context);

      // Assess
      expect(console.info).toHaveLoggedNth(
        2,
        expect.not.objectContaining({ correlation_id: expect.anything() })
      );
      expect(logger.getCorrelationId()).toBeUndefined();
    }
  );

  it.each([{ correlationId: 0 }, { correlationId: false }])(
    'sets the correlation ID extracted from the event when it is $correlationId',
    ({ correlationId }) => {
      // Prepare
      const logger = new Logger({
        correlationIdSearchFn: () => correlationId,
      });

      // Act
      logger.setCorrelationId({ some: 'event' }, 'some.path');

      // Assess
      expect(logger.getCorrelationId()).toBe(correlationId);
    }
  );

  it('uses the API_GATEWAY_REST predefined path to extract correlation ID', async () => {
    // Prepare
    const logger = new Logger({ correlationIdSearchFn: search });
    const handler = middy(() => {
      logger.info('Using API Gateway request ID');
    }).use(
      injectLambdaContext(logger, {
        correlationIdPath: 'requestContext.requestId',
      })
    );
    const testEvent = {
      requestContext: {
        requestId: 'api-gateway-request-id',
      },
    };

    // Act
    await handler(testEvent, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Using API Gateway request ID',
        correlation_id: 'api-gateway-request-id',
      })
    );
  });

  it.each([
    {
      case: 'middleware',
      getHandler: (logger: Logger) =>
        middy((event: { id: number }) => {
          logger.info('Processing event');
          logger.appendKeys({ id: event.id });
          throw new Error('Test error');
        }).use(
          injectLambdaContext(logger, {
            resetKeys: true,
          })
        ),
    },
    {
      case: 'decorator',
      getHandler: (logger: Logger) => {
        class Lambda {
          @logger.injectLambdaContext({
            resetKeys: true,
          })
          public async handler(
            event: { id: number },
            _context: Context
          ): Promise<void> {
            logger.info('Processing event');
            logger.appendKeys({ id: event.id });
            throw new Error('Test error');
          }
        }
        const lambda = new Lambda();
        return lambda.handler.bind(lambda);
      },
    },
  ])(
    'resets keys when the handler throws an error $case',
    async ({ getHandler }) => {
      // Prepare
      const logger = new Logger();
      const handler = getHandler(logger);

      // Act & Assess
      await expect(handler({ id: 1 }, context)).rejects.toThrow('Test error');
      await expect(handler({ id: 2 }, context)).rejects.toThrow('Test error');
      expect(console.info).toHaveBeenCalledTimes(2);
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({
          message: 'Processing event',
        })
      );
      expect(console.info).toHaveLoggedNth(
        2,
        expect.not.objectContaining({
          message: 'Processing event',
          id: 1,
        })
      );
    }
  );

  it.each([
    {
      case: 'middleware',
      getHandler: (logger: Logger) =>
        middy((event: { id: number }) => {
          logger.info('Processing event');
          logger.appendKeys({ id: event.id });
          return true;
        }).use(
          injectLambdaContext(logger, {
            resetKeys: true,
          })
        ),
    },
    {
      case: 'decorator',
      getHandler: (logger: Logger) => {
        class Lambda {
          @logger.injectLambdaContext({
            resetKeys: true,
          })
          public async handler(event: { id: number }, _context: Context) {
            logger.info('Processing event');
            logger.appendKeys({ id: event.id });
            return true;
          }
        }
        const lambda = new Lambda();
        return lambda.handler.bind(lambda);
      },
    },
  ])('resets keys when the handler returns $case', async ({ getHandler }) => {
    // Prepare
    const logger = new Logger();
    const handler = getHandler(logger);
    // Act
    await handler({ id: 1 }, context);
    await handler({ id: 2 }, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Processing event',
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.not.objectContaining({
        message: 'Processing event',
        id: 1,
      })
    );
  });

  it.each([
    { resetKeys: true, registered: true },
    { resetKeys: false, registered: false },
  ])(
    'registers a cleanup function for middlewares returning early when resetKeys is $resetKeys',
    ({ resetKeys, registered }) => {
      // Prepare
      const logger = new Logger();
      const middleware = injectLambdaContext(logger, { resetKeys });
      const request: MiddyLikeRequest = {
        event: {},
        context,
        response: undefined,
        error: undefined,
        internal: {},
      };

      // Act
      middleware.before?.(request);

      // Assess
      expect(LOGGER_KEY in request.internal).toBe(registered);
    }
  );

  it('resets the temporary keys when the cleanup function of an early-returning middleware runs', async () => {
    // Prepare
    const logger = new Logger();
    const middleware = injectLambdaContext(logger, { resetKeys: true });
    const request: MiddyLikeRequest = {
      event: {},
      context,
      response: undefined,
      error: undefined,
      internal: {},
    };

    // Act
    middleware.before?.(request);
    logger.appendKeys({ id: 1 });
    const cleanup = request.internal[LOGGER_KEY];
    if (typeof cleanup === 'function') await cleanup();
    logger.info('Processing event');

    // Assess
    expect(cleanup).toBeTypeOf('function');
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({ id: 1 })
    );
  });
});
