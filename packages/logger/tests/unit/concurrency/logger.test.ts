import { InvokeStore, InvokeStoreBase } from '@aws/lambda-invoke-store';
import { sequence } from '@aws-lambda-powertools/testing-utils';
import context from '@aws-lambda-powertools/testing-utils/context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '../../../src/index.js';

describe('Logger concurrent invocation isolation', () => {
  beforeEach(() => {
    InvokeStore._testing?.reset();
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('InvokeStore error handling', () => {
    beforeEach(() => {
      vi.stubGlobal('awslambda', undefined);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('throws error when AWS_LAMBDA_MAX_CONCURRENCY is set but InvokeStore is not available', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      const logger = new Logger({ serviceName: 'test' });

      // Act & Assess
      expect(() => {
        logger.appendKeys({ requestId: 'req-1' });
      }).toThrow('InvokeStore is not available');
    });

    it('throws error when clearing attributes with InvokeStore unavailable', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      const logger = new Logger({ serviceName: 'test' });

      // Act & Assess
      expect(() => {
        logger.resetKeys();
      }).toThrow('InvokeStore is not available');
    });

    it('throws error when clearing attributes after adding keys with InvokeStore unavailable', () => {
      // Prepare
      vi.unstubAllGlobals();
      const logger = new Logger({ serviceName: 'test' });
      logger.appendKeys({ requestId: 'req-1' });
      vi.stubGlobal('awslambda', undefined);
      vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');

      // Act & Assess
      expect(() => {
        logger.resetKeys();
      }).toThrow('InvokeStore is not available');
    });

    it('throws error when setting persistent attributes with InvokeStore unavailable', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      const logger = new Logger({ serviceName: 'test' });

      // Act & Assess
      expect(() => {
        logger.appendPersistentKeys({ env: 'prod' });
      }).toThrow('InvokeStore is not available');
    });

    it('throws error when adding lambda context with InvokeStore unavailable', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      const logger = new Logger({ serviceName: 'test' });

      // Act & Assess
      expect(() => {
        logger.addContext(context);
      }).toThrow('InvokeStore is not available');
    });
  });

  it('keeps temporary attributes per request on a Lambda Web Function', async () => {
    // Prepare
    // The Web Functions runtime forces an isolating store and doesn't set
    // AWS_LAMBDA_MAX_CONCURRENCY
    vi.stubEnv('AWS_EXECUTION_ENV', 'AWS_Lambda_nodejs24.x-lambda-web');
    await InvokeStore.getInstanceAsync(true);
    const logger = new Logger({ serviceName: 'test' });

    // Act
    await sequence(
      {
        sideEffects: [
          () => logger.appendKeys({ userId: 'user-1' }),
          () => {},
          () => logger.info('first request'),
        ],
        return: () => {},
      },
      {
        sideEffects: [
          () => {},
          () => logger.appendKeys({ userId: 'user-2' }),
          () => logger.info('second request'),
        ],
        return: () => {},
      },
      { useInvokeStore: true }
    );

    // Assess
    expect(console.info).toHaveLogged(
      expect.objectContaining({ message: 'first request', userId: 'user-1' })
    );
    expect(console.info).toHaveLogged(
      expect.objectContaining({ message: 'second request', userId: 'user-2' })
    );
  });

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedKeys: [{ env: 'dev', requestId: 'req-2' }],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedKeys: [
        { env: 'prod', requestId: 'req-1' },
        { env: 'dev', requestId: 'req-2' },
      ],
    },
  ])(
    'handles temporary attributes $description',
    async ({ useInvokeStore, expectedKeys }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              logger.appendKeys({ env: 'prod', requestId: 'req-1' });
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {
              logger.appendKeys({ env: 'dev', requestId: 'req-2' });
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of expectedKeys) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedKeys: [{ region: 'us-east-1', version: '2.0' }],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedKeys: [
        { region: 'us-west-2', version: '1.0' },
        { region: 'us-east-1', version: '2.0' },
      ],
    },
  ])(
    'handles persistent attributes $description',
    async ({ useInvokeStore, expectedKeys }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      let logger: Logger;

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              // Logger must be created inside ALS context because reset() clears InvokeStore
              logger = new Logger({
                serviceName: 'test',
                persistentKeys: { app: 'test' },
              });
              logger.appendPersistentKeys({
                region: 'us-west-2',
                version: '1.0',
              });
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {
              logger.appendPersistentKeys({
                region: 'us-east-1',
                version: '2.0',
              });
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of expectedKeys) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedKeys: [{ env: 'dev', requestId: 'req-2' }],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedKeys: [
        { env: 'prod', requestId: 'req-1' },
        { env: 'dev', requestId: 'req-2' },
      ],
    },
  ])(
    'handles mixed temporary and persistent attributes $description',
    async ({ useInvokeStore, expectedKeys }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      let logger: Logger;

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              // Logger must be created inside ALS context because reset() clears InvokeStore
              logger = new Logger({
                serviceName: 'test',
                persistentKeys: { app: 'test' },
              });
              logger.appendPersistentKeys({ env: 'prod' });
              logger.appendKeys({ requestId: 'req-1' });
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {
              logger.appendPersistentKeys({ env: 'dev' });
              logger.appendKeys({ requestId: 'req-2' });
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of expectedKeys) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      shouldContain: [],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      shouldContain: [{ requestId: 'req-2' }],
    },
  ])(
    'handles clearing temporary attributes $description',
    async ({ useInvokeStore, shouldContain }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              logger.appendKeys({ requestId: 'req-1', env: 'prod' });
            },
            () => {}, // Wait for inv2 to add
            () => {
              logger.resetKeys();
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {}, // Wait for inv1 to add
            () => {
              logger.appendKeys({ requestId: 'req-2' });
            },
            () => {
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of shouldContain) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedKeys: [{ requestId: 'req-2' }],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedKeys: [{ requestId: 'req-1' }, { requestId: 'req-2' }],
    },
  ])(
    'handles removing specific temporary keys $description',
    async ({ useInvokeStore, expectedKeys }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              logger.appendKeys({ requestId: 'req-1', env: 'prod' });
              logger.removeKeys(['env']);
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {
              logger.appendKeys({ requestId: 'req-2', env: 'dev' });
              logger.removeKeys(['env']);
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of expectedKeys) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedKeys: [
        {
          message: 'from inv1',
          function_request_id: 'req-2',
          tenant_id: 'tenant-2',
          cold_start: false,
        },
        {
          message: 'from inv2',
          function_request_id: 'req-2',
          tenant_id: 'tenant-2',
          cold_start: false,
        },
      ],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedKeys: [
        {
          message: 'from inv1',
          function_request_id: 'req-1',
          tenant_id: 'tenant-1',
          cold_start: true,
        },
        {
          message: 'from inv2',
          function_request_id: 'req-2',
          tenant_id: 'tenant-2',
          cold_start: false,
        },
      ],
    },
  ])(
    'handles lambda context $description',
    async ({ useInvokeStore, expectedKeys }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () =>
              logger.addContext({
                ...context,
                awsRequestId: 'req-1',
                tenantId: 'tenant-1',
              }),
            () => {}, // Wait for inv2 to add its context
            () => {
              logger.info('from inv1');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {}, // Wait for inv1 to add its context
            () =>
              logger.addContext({
                ...context,
                awsRequestId: 'req-2',
                tenantId: 'tenant-2',
              }),
            () => {
              logger.info('from inv2');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of expectedKeys) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedKeys: [{ correlation_id: 'corr-2' }],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedKeys: [
        { correlation_id: 'corr-1' },
        { correlation_id: 'corr-2' },
      ],
    },
  ])(
    'handles correlation IDs $description',
    async ({ useInvokeStore, expectedKeys }) => {
      // Prepare
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              logger.setCorrelationId('corr-1');
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {
              logger.setCorrelationId('corr-2');
              logger.info('Test message');
            },
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      // Assess
      for (const expectedOutput of expectedKeys) {
        expect(console.info).toHaveLogged(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  describe('Lambda context from the InvokeStore', () => {
    const { REQUEST_ID, TENANT_ID } = InvokeStoreBase.PROTECTED_KEYS;

    beforeEach(() => {
      vi.stubEnv('AWS_EXECUTION_ENV', 'AWS_Lambda_nodejs24.x-lambda-web');
    });

    it('logs the request and tenant IDs of each request on a Lambda Web Function', async () => {
      // Prepare
      await InvokeStore.getInstanceAsync(true);
      vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'my-web-function');
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => logger.info('first request'),
            () => {},
            () => logger.info('first request again'),
          ],
          return: () => {},
          context: { [REQUEST_ID]: 'req-1', [TENANT_ID]: 'tenant-1' },
        },
        {
          sideEffects: [
            () => {},
            () => logger.info('second request'),
            () => {},
          ],
          return: () => {},
          context: { [REQUEST_ID]: 'req-2' },
        },
        { useInvokeStore: true }
      );

      // Assess
      expect(console.info).toHaveLoggedNth(1, {
        message: 'first request',
        function_request_id: 'req-1',
        tenant_id: 'tenant-1',
        function_name: 'my-web-function',
        function_memory_size: '128',
        cold_start: true,
        level: 'INFO',
        service: 'test',
        sampling_rate: 0,
        timestamp: expect.any(String),
        xray_trace_id: expect.any(String),
      });
      expect(console.info).toHaveLoggedNth(
        2,
        expect.objectContaining({
          message: 'second request',
          function_request_id: 'req-2',
          cold_start: false,
        })
      );
      expect(console.info).toHaveLoggedNth(
        2,
        expect.not.objectContaining({ tenant_id: expect.anything() })
      );
      expect(console.info).toHaveLoggedNth(
        3,
        expect.objectContaining({
          message: 'first request again',
          function_request_id: 'req-1',
          cold_start: true,
        })
      );
    });

    it('evaluates the cold start once for child loggers created in each request', async () => {
      // Prepare
      await InvokeStore.getInstanceAsync(true);
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => logger.createChild().info('first request'),
            () => {},
            () => logger.createChild().info('first request again'),
          ],
          return: () => {},
          context: { [REQUEST_ID]: 'req-1' },
        },
        {
          sideEffects: [
            () => {},
            () => logger.createChild().info('second request'),
            () => {},
          ],
          return: () => {},
          context: { [REQUEST_ID]: 'req-2' },
        },
        { useInvokeStore: true }
      );

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({
          message: 'first request',
          function_request_id: 'req-1',
          cold_start: true,
        })
      );
      expect(console.info).toHaveLoggedNth(
        2,
        expect.objectContaining({
          message: 'second request',
          function_request_id: 'req-2',
          cold_start: false,
        })
      );
      expect(console.info).toHaveLoggedNth(
        3,
        expect.objectContaining({
          message: 'first request again',
          function_request_id: 'req-1',
          cold_start: true,
        })
      );
    });

    it('prefers the context added by the handler', async () => {
      // Prepare
      await InvokeStore.getInstanceAsync(true);
      const logger = new Logger({ serviceName: 'test' });

      // Act
      await sequence(
        {
          sideEffects: [
            () => {
              logger.addContext(context);
              logger.info('with context');
            },
          ],
          return: () => {},
          context: { [REQUEST_ID]: 'req-1' },
        },
        {
          sideEffects: [() => logger.info('without context')],
          return: () => {},
          context: { [REQUEST_ID]: 'req-2' },
        },
        { useInvokeStore: true }
      );

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({
          message: 'with context',
          function_request_id: context.awsRequestId,
          function_name: context.functionName,
        })
      );
      expect(console.info).toHaveLoggedNth(
        2,
        expect.objectContaining({
          message: 'without context',
          function_request_id: 'req-2',
        })
      );
    });

    it.each([
      {
        description: 'on a standard Lambda function',
        executionEnv: 'AWS_Lambda_nodejs24.x',
        requestContext: { [REQUEST_ID]: 'req-1' },
      },
      {
        description: 'when the store has no request ID',
        executionEnv: 'AWS_Lambda_nodejs24.x-lambda-web',
        requestContext: {},
      },
    ])(
      'logs no request ID $description',
      async ({ executionEnv, requestContext }) => {
        // Prepare
        vi.stubEnv('AWS_EXECUTION_ENV', executionEnv);
        await InvokeStore.getInstanceAsync(true);
        const logger = new Logger({ serviceName: 'test' });

        // Act
        await sequence(
          {
            sideEffects: [() => logger.info('first request')],
            return: () => {},
            context: requestContext,
          },
          {
            sideEffects: [() => {}],
            return: () => {},
          },
          { useInvokeStore: true }
        );

        // Assess
        expect(console.info).toHaveLoggedNth(
          1,
          expect.not.objectContaining({
            function_request_id: expect.anything(),
          })
        );
      }
    );

    it('logs no request ID outside of a request', async () => {
      // Prepare
      await InvokeStore.getInstanceAsync(true);
      const logger = new Logger({ serviceName: 'test' });

      // Act
      logger.info('at startup');

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.not.objectContaining({
          function_request_id: expect.anything(),
        })
      );
    });
  });
});
