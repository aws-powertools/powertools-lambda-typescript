import { cleanupMiddlewares } from '@aws-lambda-powertools/commons';
import context from '@aws-lambda-powertools/testing-utils/context';
import middy from '@middy/core';
import type { Context } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COLD_START_METRIC, DEFAULT_NAMESPACE } from '../../src/constants.js';
import { Metrics, MetricUnit } from '../../src/index.js';
import { logMetrics } from '../../src/middleware/middy.js';

const contextFunctionName = 'context-function-name';
const contextWithFunctionName: Context = {
  ...context,
  functionName: contextFunctionName,
};

describe('LogMetrics decorator & Middy.js middleware', () => {
  const ENVIRONMENT_VARIABLES = process.env;

  beforeEach(() => {
    process.env = {
      ...ENVIRONMENT_VARIABLES,
      POWERTOOLS_DEV: 'true',
      POWERTOOLS_METRICS_DISABLED: 'false',
    };
    vi.clearAllMocks();
  });

  it('captures the cold start metric on the first invocation', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    vi.spyOn(metrics, 'publishStoredMetrics');
    class Test {
      readonly #metricName: string;

      public constructor(name: string) {
        this.#metricName = name;
      }

      @metrics.logMetrics({ captureColdStartMetric: true })
      async handler(_event: unknown, _context: Context) {
        this.addGreetingMetric();
      }

      addGreetingMetric() {
        metrics.addMetric(this.#metricName, MetricUnit.Count, 1);
      }
    }
    const lambda = new Test('greetings');
    const handler = lambda.handler.bind(lambda);

    // Act
    await handler({}, contextWithFunctionName);
    await handler({}, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveBeenCalledTimes(3);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        [COLD_START_METRIC]: 1,
        service: 'hello-world',
        function_name: contextFunctionName,
      })
    );
    expect(console.log).toHaveEmittedNthMetricWith(
      2,
      expect.objectContaining({
        Metrics: [
          {
            Name: 'greetings',
            Unit: 'Count',
          },
        ],
      })
    );
    expect(console.log).toHaveEmittedNthMetricWith(
      3,
      expect.objectContaining({
        Metrics: [
          {
            Name: 'greetings',
            Unit: 'Count',
          },
        ],
      })
    );
  });

  it('default function name in the cold start metric to context.functionName when using decorator', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });

    vi.spyOn(metrics, 'publishStoredMetrics');
    class Test {
      readonly #metricName: string;

      public constructor(name: string) {
        this.#metricName = name;
      }

      @metrics.logMetrics({ captureColdStartMetric: true })
      async handler(_event: unknown, _context: Context) {
        this.addGreetingMetric();
      }

      addGreetingMetric() {
        metrics.addMetric(this.#metricName, MetricUnit.Count, 1);
      }
    }
    const lambda = new Test('greetings');
    const handler = lambda.handler.bind(lambda);

    // Act
    await handler({}, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        [COLD_START_METRIC]: 1,
        service: 'hello-world',
        function_name: contextFunctionName,
      })
    );
  });

  it('does not override existing function name in the cold start metric when using decorator', async () => {
    // Prepare
    const functionName = 'function-name';
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
      functionName,
    });

    vi.spyOn(metrics, 'publishStoredMetrics');
    class Test {
      readonly #metricName: string;

      public constructor(name: string) {
        this.#metricName = name;
      }

      @metrics.logMetrics({ captureColdStartMetric: true })
      async handler(_event: unknown, _context: Context) {
        this.addGreetingMetric();
      }

      addGreetingMetric() {
        metrics.addMetric(this.#metricName, MetricUnit.Count, 1);
      }
    }
    const lambda = new Test('greetings');
    const handler = lambda.handler.bind(lambda);

    // Act
    await handler({}, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        [COLD_START_METRIC]: 1,
        service: 'hello-world',
        function_name: functionName,
      })
    );
  });

  it('captures the cold start metric on the first invocation when using the Middy.js middleware', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    vi.spyOn(metrics, 'publishStoredMetrics');
    const handler = middy(async () => {
      metrics.addMetric('greetings', MetricUnit.Count, 1);
    }).use(logMetrics(metrics, { captureColdStartMetric: true }));

    // Act
    await handler({}, contextWithFunctionName);
    await handler({}, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveBeenCalledTimes(3);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        [COLD_START_METRIC]: 1,
        service: 'hello-world',
      })
    );
  });

  it('default function name in the cold start metric to context.functionName when using the Middy.js middleware', async () => {
    // Prepare
    const metrics = new Metrics({
      namespace: DEFAULT_NAMESPACE,
    });

    vi.spyOn(metrics, 'publishStoredMetrics');
    const handler = middy(() => {
      metrics.addMetric('greetings', MetricUnit.Count, 1);
    }).use(logMetrics(metrics, { captureColdStartMetric: true }));

    // Act
    await handler({}, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        [COLD_START_METRIC]: 1,
        service: 'hello-world',
        function_name: contextFunctionName,
      })
    );
  });

  it('does not override existing function name in the cold start metric when using the Middy.js middleware', async () => {
    // Prepare
    const functionName = 'my-function';
    const metrics = new Metrics({
      namespace: DEFAULT_NAMESPACE,
      functionName,
    });

    vi.spyOn(metrics, 'publishStoredMetrics');
    const handler = middy(() => {
      metrics.addMetric('greetings', MetricUnit.Count, 1);
    }).use(logMetrics(metrics, { captureColdStartMetric: true }));

    // Act
    await handler({}, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        [COLD_START_METRIC]: 1,
        service: 'hello-world',
        function_name: functionName,
      })
    );
  });

  it('includes default dimensions passed in the decorator', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    class Test {
      @metrics.logMetrics({ defaultDimensions: { environment: 'test' } })
      async handler(_event: unknown, _context: Context) {
        metrics.addMetric('test', MetricUnit.Count, 1);
      }
    }
    const lambda = new Test();
    const handler = lambda.handler.bind(lambda);

    // Act
    await handler({}, contextWithFunctionName);

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        test: 1,
        service: 'hello-world',
        environment: 'test',
      })
    );
  });

  it('includes default dimensions passed in the decorator when using the Middy.js middleware', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    vi.spyOn(metrics, 'publishStoredMetrics');
    const handler = middy(async () => {
      metrics.addMetric('greetings', MetricUnit.Count, 1);
    }).use(
      logMetrics(metrics, {
        defaultDimensions: {
          environment: 'test',
        },
      })
    );

    // Act
    await handler({}, contextWithFunctionName);

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        greetings: 1,
        service: 'hello-world',
        environment: 'test',
      })
    );
  });

  it("doesn't swallow errors when the decorated function throws", async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    class Test {
      @metrics.logMetrics()
      async handler(_event: unknown, _context: Context) {
        throw new Error('Something went wrong');
      }
    }
    const lambda = new Test();
    const handler = lambda.handler.bind(lambda);

    // Act & Assess
    await expect(handler({}, context)).rejects.toThrowError(
      'Something went wrong'
    );
  });

  it('throws when no metrics are added and throwOnEmptyMetrics is true', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    class Test {
      @metrics.logMetrics({ throwOnEmptyMetrics: true })
      async handler(_event: unknown, _context: Context) {
        return 'Hello, world!';
      }
    }
    const lambda = new Test();
    const handler = lambda.handler.bind(lambda);

    // Act & Assess
    await expect(handler({}, context)).rejects.toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });

  it('throws when no metrics are added and throwOnEmptyMetrics is true when using the Middy.js middleware', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    const handler = middy(async () => {}).use(
      logMetrics([metrics], { throwOnEmptyMetrics: true })
    );

    // Act & Assess
    await expect(() => handler({}, context)).rejects.toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });

  it('flushes the metrics even when a previous middleware returns early', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    vi.spyOn(metrics, 'publishStoredMetrics');
    const myCustomMiddleware = (): middy.MiddlewareObj => {
      const before = async (
        request: middy.Request
      ): Promise<undefined | string> => {
        // Return early on the second invocation
        if (request.event.idx === 1) {
          // Cleanup Powertools resources
          await cleanupMiddlewares(request);

          // Then return early
          return 'foo';
        }
      };

      return {
        before,
      };
    };
    const handler = middy(() => {
      metrics.addMetric('successfulBooking', MetricUnit.Count, 1);
    })
      .use(logMetrics(metrics))
      .use(myCustomMiddleware());

    // Act
    await handler({ idx: 0 }, contextWithFunctionName);
    await handler({ idx: 1 }, contextWithFunctionName);

    // Assess
    expect(metrics.publishStoredMetrics).toHaveBeenCalledTimes(2);
  });

  it('disables a previously enabled empty-metrics error when the decorator option is false', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    class Test {
      @metrics.logMetrics({ throwOnEmptyMetrics: false })
      async handler(_event: unknown, _context: Context) {
        return 'Hello, world!';
      }
    }
    const lambda = new Test();
    const handler = lambda.handler.bind(lambda);

    // Act & Assess
    await expect(handler({}, context)).resolves.toBe('Hello, world!');
  });

  it('disables a previously enabled empty-metrics error when the Middy.js option is false', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    const handler = middy(async () => 'Hello, world!').use(
      logMetrics(metrics, { throwOnEmptyMetrics: false })
    );

    // Act & Assess
    await expect(handler({}, context)).resolves.toBe('Hello, world!');
  });

  it('keeps a previously enabled empty-metrics error when the decorator has no option', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    class Test {
      @metrics.logMetrics()
      async handler(_event: unknown, _context: Context) {
        return 'Hello, world!';
      }
    }
    const lambda = new Test();
    const handler = lambda.handler.bind(lambda);

    // Act & Assess
    await expect(handler({}, context)).rejects.toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });

  it('keeps a previously enabled empty-metrics error when the Middy.js middleware has no option', async () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    const handler = middy(async () => {}).use(logMetrics(metrics));

    // Act & Assess
    await expect(handler({}, context)).rejects.toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });
});
