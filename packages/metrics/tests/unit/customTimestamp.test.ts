import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_NAMESPACE,
  EMF_MAX_TIMESTAMP_FUTURE_AGE,
  EMF_MAX_TIMESTAMP_PAST_AGE,
} from '../../src/constants.js';
import { Metrics, MetricUnit } from '../../src/index.js';

describe('Setting custom timestamp', () => {
  const ENVIRONMENT_VARIABLES = process.env;

  beforeEach(() => {
    process.env = {
      ...ENVIRONMENT_VARIABLES,
      POWERTOOLS_DEV: 'true',
      POWERTOOLS_METRICS_DISABLED: 'false',
    };
    vi.clearAllMocks();
    vi.useFakeTimers().setSystemTime(new Date());
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it.each([
    { value: Date.now() - 2000, name: 'epoch' },
    { value: new Date(Date.now() - 2000), name: 'Date object' },
  ])('uses the provided timestamp when one is set ($name)', ({ value }) => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: true,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setTimestamp(value);

    // Act
    metrics.addMetric('test', MetricUnit.Count, 1);

    // Assess
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        _aws: expect.objectContaining({
          Timestamp: value instanceof Date ? value.getTime() : value,
        }),
      })
    );
  });

  it.each([
    {
      getTimestamp: () => Date.now() - EMF_MAX_TIMESTAMP_PAST_AGE,
      name: 'oldest accepted',
    },
    {
      getTimestamp: () => Date.now() + EMF_MAX_TIMESTAMP_FUTURE_AGE,
      name: 'furthest accepted',
    },
  ])(
    'uses the timestamp at the accepted boundary ($name)',
    ({ getTimestamp }) => {
      // Prepare
      const metrics = new Metrics({
        singleMetric: true,
        namespace: DEFAULT_NAMESPACE,
      });
      const timestamp = getTimestamp();

      // Act
      metrics.setTimestamp(timestamp).addMetric('test', MetricUnit.Count, 1);

      // Assess
      expect(console.warn).not.toHaveBeenCalled();
      expect(console.log).toHaveEmittedNthEMFWith(
        1,
        expect.objectContaining({
          _aws: expect.objectContaining({ Timestamp: timestamp }),
        })
      );
    }
  );

  it('logs a warning when the provided timestamp is too far in the past', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: true });

    // Act
    metrics.setTimestamp(Date.now() - EMF_MAX_TIMESTAMP_PAST_AGE - 1000);

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      "This metric doesn't meet the requirements and will be skipped by Amazon CloudWatch. " +
        'Ensure the timestamp is within 14 days in the past or up to 2 hours in the future and is also a valid number or Date object.'
    );
  });

  it('logs a warning when the provided timestamp is too far in the future', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: true });

    // Act
    metrics.setTimestamp(Date.now() + EMF_MAX_TIMESTAMP_FUTURE_AGE + 1000);

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      "This metric doesn't meet the requirements and will be skipped by Amazon CloudWatch. " +
        'Ensure the timestamp is within 14 days in the past or up to 2 hours in the future and is also a valid number or Date object.'
    );
  });

  it.each([
    { getTimestamp: () => Number.NaN, name: 'not a number or Date object' },
    { getTimestamp: () => Date.now() + 0.5, name: 'not an integer' },
    {
      getTimestamp: () => Date.now() - EMF_MAX_TIMESTAMP_PAST_AGE - 1,
      name: 'one millisecond too old',
    },
    {
      getTimestamp: () => Date.now() + EMF_MAX_TIMESTAMP_FUTURE_AGE + 1,
      name: 'one millisecond too far in the future',
    },
  ])(
    'emits the current time when the provided timestamp is $name',
    ({ getTimestamp }) => {
      // Prepare
      const metrics = new Metrics({
        singleMetric: true,
        namespace: DEFAULT_NAMESPACE,
      });

      // Act
      metrics
        .setTimestamp(getTimestamp())
        .addMetric('test', MetricUnit.Count, 1);

      // Assess
      expect(console.warn).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(
        "This metric doesn't meet the requirements and will be skipped by Amazon CloudWatch. " +
          'Ensure the timestamp is within 14 days in the past or up to 2 hours in the future and is also a valid number or Date object.'
      );
      expect(console.log).toHaveEmittedNthEMFWith(
        1,
        expect.objectContaining({
          _aws: expect.objectContaining({
            Timestamp: Date.now(),
          }),
        })
      );
    }
  );

  it('keeps the last valid timestamp when an invalid one is provided afterwards', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    const validTimestamp = Date.now() - 2000;

    // Act
    metrics
      .setTimestamp(validTimestamp)
      .setTimestamp(Number.NaN)
      .addMetric('test', MetricUnit.Count, 1)
      .publishStoredMetrics();

    // Assess
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        _aws: expect.objectContaining({
          Timestamp: validTimestamp,
        }),
      })
    );
  });
});
