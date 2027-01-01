import type { LambdaInterface } from '@aws-lambda-powertools/commons/types';
import context from '@aws-lambda-powertools/testing-utils/context';
import middy from '@middy/core';
import type { Context } from 'aws-lambda';
import { Subsegment } from 'aws-xray-sdk-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tracer } from '../../src/index.js';
import { captureLambdaHandler } from '../../src/middleware/middy.js';

// Must run before aws-xray-sdk-core is imported so the SDK initializes in
// Lambda mode, in which it creates the facade segment and sends each subsegment
// on its own as soon as it has no open subsegments left.
vi.hoisted(() => {
  vi.stubEnv('LAMBDA_TASK_ROOT', '/var/task');
  vi.stubEnv(
    '_X_AMZN_TRACE_ID',
    'Root=1-abcdef12-3456abcdef123456abcdef12;Parent=1234abcd1234abcd;Sampled=1'
  );
});

describe('Calls in flight when a subsegment is closed', () => {
  const tracer = new Tracer({
    serviceName: 'in-flight-test',
    captureHTTPsRequests: false,
  });
  const sentSubsegments: Record<string, unknown>[] = [];

  /**
   * Open a subsegment under the active one, like an instrumented client does when it sends a request.
   */
  const startCall = (name: string) =>
    tracer.getSegment()?.addNewSubsegment(name);

  const withMiddleware = (fn: () => Promise<unknown>) =>
    middy(fn).use(captureLambdaHandler(tracer));

  const withHandlerDecorator = (fn: () => Promise<unknown>) => {
    class Lambda implements LambdaInterface {
      @tracer.captureLambdaHandler()
      public handler(_event: unknown, _context: Context) {
        return fn();
      }
    }
    const lambda = new Lambda();

    return lambda.handler.bind(lambda);
  };

  const withMethodDecorator = (fn: () => Promise<unknown>) => {
    class Lambda implements LambdaInterface {
      @tracer.captureMethod({ subSegmentName: '## index.handler' })
      public async handler(_event: unknown, _context: Context) {
        return await fn();
      }
    }
    const lambda = new Lambda();

    return lambda.handler.bind(lambda);
  };

  beforeEach(() => {
    sentSubsegments.length = 0;
    vi.spyOn(Subsegment.prototype, 'flush').mockImplementation(function (
      this: Subsegment
    ) {
      sentSubsegments.push(JSON.parse(this.toString()));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe.each([
    { type: 'middleware', wrap: withMiddleware },
    { type: 'handler decorator', wrap: withHandlerDecorator },
    { type: 'method decorator', wrap: withMethodDecorator },
  ])('$type', ({ wrap }) => {
    it('sends the subsegment with its error when the function throws while a call is in flight', async () => {
      // Prepare
      const handler = wrap(async () => {
        startCall('DynamoDB');
        tracer.putAnnotation('orderId', '123');
        throw new Error('Payment failed');
      });

      // Act & Assess
      await expect(handler({}, context)).rejects.toThrow('Payment failed');
      expect(sentSubsegments).toStrictEqual([
        expect.objectContaining({
          name: '## index.handler',
          end_time: expect.any(Number),
          annotations: expect.objectContaining({ orderId: '123' }),
          fault: true,
          cause: expect.objectContaining({
            exceptions: [
              expect.objectContaining({ message: 'Payment failed' }),
            ],
          }),
          subsegments: [
            expect.objectContaining({ name: 'DynamoDB', in_progress: true }),
          ],
        }),
      ]);
    });

    it('sends the subsegment when the function returns while a call is in flight', async () => {
      // Prepare
      const handler = wrap(async () => {
        startCall('DynamoDB');
        return 'fallback';
      });

      // Act
      await handler({}, context);

      // Assess
      expect(sentSubsegments).toStrictEqual([
        expect.objectContaining({
          name: '## index.handler',
          end_time: expect.any(Number),
          subsegments: [
            expect.objectContaining({ name: 'DynamoDB', in_progress: true }),
          ],
        }),
      ]);
    });

    it('sends each subsegment once when no call is in flight', async () => {
      // Prepare
      const handler = wrap(async () => {
        startCall('DynamoDB')?.close();
      });

      // Act
      await handler({}, context);

      // Assess
      expect(sentSubsegments.map(({ name }) => name)).toStrictEqual([
        'DynamoDB',
        '## index.handler',
      ]);
    });
  });

  it('sends a traced method with the handler, and only once, when its call is in flight', async () => {
    // Prepare
    class Orders {
      @tracer.captureMethod()
      public async getCustomer() {
        startCall('DynamoDB');
      }
    }
    const orders = new Orders();
    const handler = withMiddleware(async () => {
      await orders.getCustomer();
    });

    // Act
    await handler({}, context);

    // Assess
    expect(sentSubsegments).toStrictEqual([
      expect.objectContaining({
        name: '## index.handler',
        subsegments: [
          expect.objectContaining({
            name: '### getCustomer',
            subsegments: [
              expect.objectContaining({ name: 'DynamoDB', in_progress: true }),
            ],
          }),
        ],
      }),
    ]);
  });
});
