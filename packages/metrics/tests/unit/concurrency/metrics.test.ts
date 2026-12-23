import { InvokeStore } from '@aws/lambda-invoke-store';
import { sequence } from '@aws-lambda-powertools/testing-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Metrics, MetricUnit } from '../../../src/index.js';

const firstTimestamp = Date.now() - 2_000;
const secondTimestamp = Date.now() - 1_000;

describe('Metrics concurrent invocation isolation', () => {
  beforeEach(() => {
    InvokeStore._testing?.reset();
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    vi.stubEnv('POWERTOOLS_METRICS_DISABLED', 'false');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedCallCount: 1,
      expectedOutputs: [
        {
          env: 'dev',
          key: 'value2',
          count: [1, 2],
        },
      ],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedCallCount: 2,
      expectedOutputs: [
        { env: 'prod', key: 'value1', count: 1 },
        { env: 'dev', key: 'value2', count: 2 },
      ],
    },
  ])(
    'handles metrics, metadata, and dimensions $description',
    async ({ useInvokeStore, expectedCallCount, expectedOutputs }) => {
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      let metrics: Metrics;

      await sequence(
        {
          sideEffects: [
            () => {
              // Metrics must be created inside ALS context because reset() clears InvokeStore
              metrics = new Metrics({ singleMetric: false });
              metrics
                .addDimension('env', 'prod')
                .addMetric('count', MetricUnit.Count, 1)
                .addMetadata('key', 'value1');
            },
          ],
          return: () => metrics.publishStoredMetrics(),
        },
        {
          sideEffects: [
            () => {
              metrics.addDimension('env', 'dev');
              metrics.addMetric('count', MetricUnit.Count, 2);
              metrics.addMetadata('key', 'value2');
            },
          ],
          return: () => metrics.publishStoredMetrics(),
        },
        { useInvokeStore }
      );

      expect(console.log).toHaveBeenCalledTimes(expectedCallCount);
      for (const expectedOutput of expectedOutputs) {
        expect(console.log).toHaveEmittedEMFWith(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );

  it.each([
    {
      description: 'without InvokeStore',
      useInvokeStore: false,
      expectedCallCount: 1,
      expectedOutputs: [
        {
          _aws: expect.objectContaining({ Timestamp: secondTimestamp }),
          count: [1, 2],
        },
      ],
    },
    {
      description: 'with InvokeStore',
      useInvokeStore: true,
      expectedCallCount: 2,
      expectedOutputs: [
        {
          _aws: expect.objectContaining({ Timestamp: firstTimestamp }),
          count: 1,
        },
        {
          _aws: expect.objectContaining({ Timestamp: secondTimestamp }),
          count: 2,
        },
      ],
    },
  ])(
    'handles timestamps $description',
    async ({ useInvokeStore, expectedCallCount, expectedOutputs }) => {
      if (useInvokeStore) {
        vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
      }
      let metrics: Metrics;

      await sequence(
        {
          sideEffects: [
            () => {
              // Metrics must be created inside ALS context because reset() clears InvokeStore
              metrics = new Metrics({ singleMetric: false });
              metrics.setTimestamp(firstTimestamp);
              metrics.addMetric('count', MetricUnit.Count, 1);
            },
            () => {},
            () => metrics.publishStoredMetrics(),
          ],
          return: () => {},
        },
        {
          sideEffects: [
            () => {},
            () => {
              metrics
                .setTimestamp(secondTimestamp)
                .addMetric('count', MetricUnit.Count, 2);
            },
            () => metrics.publishStoredMetrics(),
          ],
          return: () => {},
        },
        { useInvokeStore }
      );

      expect(console.log).toHaveBeenCalledTimes(expectedCallCount);
      for (const expectedOutput of expectedOutputs) {
        expect(console.log).toHaveEmittedEMFWith(
          expect.objectContaining(expectedOutput)
        );
      }
    }
  );
});
