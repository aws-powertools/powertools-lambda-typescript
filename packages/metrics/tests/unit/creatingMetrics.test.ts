import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_NAMESPACE,
  EMF_RESERVED_KEY,
  MAX_METRIC_NAME_LENGTH,
  MAX_METRIC_VALUES_SIZE,
  MAX_METRICS_SIZE,
  MetricResolution,
  MIN_METRIC_NAME_LENGTH,
} from '../../src/constants.js';
import { Metrics, MetricUnit } from '../../src/index.js';

describe('Creating metrics', () => {
  const ENVIRONMENT_VARIABLES = process.env;

  beforeEach(() => {
    process.env = {
      ...ENVIRONMENT_VARIABLES,
      POWERTOOLS_DEV: 'true',
      POWERTOOLS_METRICS_DISABLED: 'false',
    };
    vi.clearAllMocks();
  });

  it('creates a compliant CloudWatch EMF metric', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: true,
      serviceName: 'hello-world',
      defaultDimensions: { environment: 'test' },
      namespace: DEFAULT_NAMESPACE,
    });
    const timestamp = Date.now() + 1000;

    // Act
    metrics.setTimestamp(timestamp);
    metrics.addMetadata('cost-center', '1234');
    metrics.addDimension('commit', '1234');
    metrics.addMetric('test', MetricUnit.Count, 1);

    // Assess
    expect(console.log).toHaveEmittedEMFWith({
      _aws: {
        Timestamp: timestamp,
        CloudWatchMetrics: [
          {
            Namespace: DEFAULT_NAMESPACE,
            Dimensions: [['service', 'environment', 'commit']],
            Metrics: [{ Name: 'test', Unit: 'Count' }],
          },
        ],
      },
      service: 'hello-world',
      environment: 'test',
      'cost-center': '1234',
      commit: '1234',
      test: 1,
    });
  });

  it('stores metrics until flushed', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: false });

    // Act
    metrics
      .addMetric('test', MetricUnit.Count, 1)
      .addMetric('test', MetricUnit.Count, 2)
      .addMetric('another', MetricUnit.Bytes, 3)
      .publishStoredMetrics();

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        test: [1, 2],
        another: 3,
        service: 'hello-world',
      })
    );
    expect(console.log).toHaveEmittedNthMetricWith(
      1,
      expect.objectContaining({
        Metrics: [
          {
            Name: 'test',
            Unit: 'Count',
          },
          {
            Name: 'another',
            Unit: 'Bytes',
          },
        ],
      })
    );
  });

  it('clears stored metrics when calling clearMetrics', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: false });

    // Act
    metrics.addMetric('test', MetricUnit.Count, 1);
    metrics.addMetric('test', MetricUnit.Count, 2);
    metrics.clearMetrics();
    metrics.addMetric('another', MetricUnit.Count, 3).publishStoredMetrics();

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        another: 3,
        service: 'hello-world',
      })
    );
    expect(console.log).not.toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        test: [1, 2],
      })
    );
  });

  it('clears stored metrics after publishing', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: false });

    // Act
    metrics
      .addMetric('test', MetricUnit.Count, 1)
      .addMetric('test', MetricUnit.Count, 2)
      .publishStoredMetrics();
    metrics.addMetric('another', MetricUnit.Count, 3).publishStoredMetrics();

    // Assess
    expect(console.log).toHaveBeenCalledTimes(2);
    expect(console.log).not.toHaveEmittedNthEMFWith(
      2,
      expect.objectContaining({
        test: [1, 2],
        service: 'hello-world',
      })
    );
  });

  it('throws when adding the same metric name with different units', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: false });

    // Act
    metrics.addMetric('test', MetricUnit.Count, 1);
    expect(() => metrics.addMetric('test', MetricUnit.Seconds, 2)).toThrowError(
      'Metric "test" has already been added with unit "Count", but we received unit "Seconds". Did you mean to use metric unit "Count"?'
    );
  });

  it('throws when adding the same metric name with a different resolution', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: false });

    // Act & Assess
    metrics.addMetric('test', MetricUnit.Count, 1, MetricResolution.High);
    expect(() =>
      metrics.addMetric('test', MetricUnit.Count, 2, MetricResolution.Standard)
    ).toThrowError(
      `Metric "test" has already been added with resolution "${MetricResolution.High}", but we received resolution "${MetricResolution.Standard}". Did you mean to use metric resolution "${MetricResolution.High}"?`
    );
  });

  it('includes the storage resolution when provided', () => {
    // Prepare
    const metrics = new Metrics({ singleMetric: true });

    // Act
    metrics.addMetric('test', MetricUnit.Count, 1, MetricResolution.High);

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthMetricWith(
      1,
      expect.objectContaining({
        Metrics: [
          {
            Name: 'test',
            Unit: 'Count',
            StorageResolution: 1,
          },
        ],
      })
    );
  });

  it('logs a warning when flushing metrics on an empty buffer', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });

    // Act
    metrics.publishStoredMetrics();

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenNthCalledWith(
      1,
      'No application metrics to publish. The cold-start metric may be published if enabled. If application metrics should never be empty, consider using `throwOnEmptyMetrics`'
    );
  });

  it('throws when flushing metrics on an empty buffer with throwOnEmptyMetrics enabled', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });

    // Act & Assess
    metrics.setThrowOnEmptyMetrics(true);
    expect(() => metrics.publishStoredMetrics()).toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });

  it('clears dimensions and metadata even when throwOnEmptyMetrics throws', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    metrics.addDimension('request_id', 'abc-123');
    metrics.addMetadata('trace_id', 'xyz-789');

    // Act
    expect(() => metrics.publishStoredMetrics()).toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
    metrics.setThrowOnEmptyMetrics(false);
    metrics.addMetric('test', MetricUnit.Count, 1);
    metrics.publishStoredMetrics();

    // Assess
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.not.objectContaining({
        request_id: 'abc-123',
      })
    );
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.not.objectContaining({
        trace_id: 'xyz-789',
      })
    );
  });

  it('does not emit metrics when disabled but still clears state', () => {
    // Prepare
    process.env.POWERTOOLS_METRICS_DISABLED = 'true';
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.addMetric('test', MetricUnit.Count, 1);
    metrics.addDimension('env', 'prod');
    metrics.addMetadata('trace', '123');

    // Act
    metrics.publishStoredMetrics();

    // Assess
    expect(console.log).not.toHaveBeenCalled();
    expect(metrics.hasStoredMetrics()).toBe(false);
  });

  it('flushes the buffer automatically when the buffer is full', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
    });

    // Act
    for (let i = 0; i < MAX_METRICS_SIZE; i++) {
      metrics.addMetric(`test-${i}`, MetricUnit.Count, i);
    }
    metrics.addMetric('another', MetricUnit.Count, 1);
    metrics.publishStoredMetrics();

    // Assess
    expect(console.log).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        service: 'hello-world',
        'test-0': 0,
        'test-99': 99,
      })
    );
    expect(console.log).toHaveEmittedNthEMFWith(
      2,
      expect.objectContaining({
        another: 1,
        service: 'hello-world',
      })
    );
    expect(console.log).toHaveEmittedNthEMFWith(
      2,
      expect.not.objectContaining({
        'test-1': 1,
      })
    );
  });

  it('flushes the buffer as soon as the last metric that fits is added', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
    });

    // Act
    for (let i = 0; i < MAX_METRICS_SIZE; i++) {
      metrics.addMetric(`test-${i}`, MetricUnit.Count, i);
    }

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        service: 'hello-world',
        'test-0': 0,
        'test-99': 99,
      })
    );
  });

  it('flushes the buffer automatically when the max values per metric is reached', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
    });

    // Act
    for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
      metrics.addMetric('test', MetricUnit.Count, i);
    }

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({
        service: 'hello-world',
        test: Array.from({ length: MAX_METRIC_VALUES_SIZE }, (_, i) => i),
      })
    );
  });

  it('keeps dimensions, metadata, and timestamp across an automatic flush', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    const timestamp = Date.now() - 1000;
    metrics
      .setTimestamp(timestamp)
      .addDimension('request_id', 'abc-123')
      .addDimensions({ region: 'eu-west-1' })
      .addMetadata('trace_id', 'xyz-789');

    // Act
    for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
      metrics.addMetric('test', MetricUnit.Count, i);
    }
    metrics
      .addMetric('after_flush', MetricUnit.Count, 1)
      .publishStoredMetrics();

    // Assess
    expect(console.log).toHaveBeenCalledTimes(2);
    for (const nth of [1, 2]) {
      expect(console.log).toHaveEmittedNthEMFWith(
        nth,
        expect.objectContaining({
          request_id: 'abc-123',
          region: 'eu-west-1',
          trace_id: 'xyz-789',
          _aws: expect.objectContaining({ Timestamp: timestamp }),
        })
      );
    }
    expect(console.log).toHaveEmittedNthEMFWith(
      2,
      expect.objectContaining({ after_flush: 1 })
    );
  });

  it('does not emit the automatic flush when metrics are disabled', () => {
    // Prepare
    process.env.POWERTOOLS_METRICS_DISABLED = 'true';
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });

    // Act
    for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
      metrics.addMetric('test', MetricUnit.Count, i);
    }

    // Assess
    expect(console.log).not.toHaveBeenCalled();
    expect(metrics.hasStoredMetrics()).toBe(false);
  });

  it('flushes the full buffer without throwing when throwOnEmptyMetrics is enabled', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);

    // Act
    for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
      metrics.addMetric('test', MetricUnit.Count, i);
    }

    // Assess
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    {
      case: 'metrics',
      limit: MAX_METRICS_SIZE,
      getName: (index: number) => `test-${index}`,
    },
    {
      case: 'values per metric',
      limit: MAX_METRIC_VALUES_SIZE,
      getName: () => 'test',
    },
  ])(
    'publishes without throwing when the max number of $case was already flushed',
    ({ limit, getName }) => {
      // Prepare
      const metrics = new Metrics({
        singleMetric: false,
        namespace: DEFAULT_NAMESPACE,
      });
      metrics.setThrowOnEmptyMetrics(true);
      for (let i = 0; i < limit; i++) {
        metrics.addMetric(getName(i), MetricUnit.Count, i);
      }

      // Act & Assess
      expect(() => metrics.publishStoredMetrics()).not.toThrow();
      expect(console.log).toHaveBeenCalledTimes(1);
    }
  );

  it('publishes without a warning when the metrics were already flushed', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
      metrics.addMetric('test', MetricUnit.Count, i);
    }

    // Act
    metrics.publishStoredMetrics();

    // Assess
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('throws on the next empty buffer after publishing metrics that were already flushed', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
      metrics.addMetric('test', MetricUnit.Count, i);
    }
    metrics.publishStoredMetrics();

    // Act & Assess
    expect(() => metrics.publishStoredMetrics()).toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });

  it('throws on an empty buffer when the automatic flush failed', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });
    metrics.setThrowOnEmptyMetrics(true);
    metrics.addDimension('test', 'same key as the metric');
    expect(() => {
      for (let i = 0; i < MAX_METRIC_VALUES_SIZE; i++) {
        metrics.addMetric('test', MetricUnit.Count, i);
      }
    }).toThrowError('EMF key collision on "test"');

    // Act & Assess
    expect(() => metrics.publishStoredMetrics()).toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });

  it('throws when an invalid metric name is passed', () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    // @ts-expect-error - Testing runtime behavior with non-numeric metric value
    expect(() => metrics.addMetric(1, MetricUnit.Count, 1)).toThrowError(
      '1 is not a valid string'
    );
  });

  it('throws when an empty string is passed in the metric name', () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    expect(() => metrics.addMetric('', MetricUnit.Count, 1)).toThrowError(
      `The metric name should be between ${MIN_METRIC_NAME_LENGTH} and ${MAX_METRIC_NAME_LENGTH} characters`
    );
  });

  it(`throws when a string of more than ${MAX_METRIC_NAME_LENGTH} characters is passed in the metric name`, () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    expect(() =>
      metrics.addMetric(
        'Lorem ipsum dolor sit amet, consectetuer adipiscing elit. Aenean commodo ligula eget dolor. Aenean massa. Cum sociis natoque penatibus et magnis dis parturient montes, nascetur ridiculus mus. Donec quam felis, ultricies nec, pellentesque eu, pretium quis,.',
        MetricUnit.Count,
        1
      )
    ).toThrowError(
      new RangeError(
        `The metric name should be between ${MIN_METRIC_NAME_LENGTH} and ${MAX_METRIC_NAME_LENGTH} characters`
      )
    );
  });

  it('throws when a non-numeric metric value is passed', () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    expect(() =>
      // @ts-expect-error - Testing runtime behavior with non-numeric metric value
      metrics.addMetric('test', MetricUnit.Count, 'one')
    ).toThrowError(new RangeError('one is not a valid number'));
  });

  it.each([
    { value: Number.NaN },
    { value: Number.POSITIVE_INFINITY },
    { value: Number.NEGATIVE_INFINITY },
  ])(
    'skips a metric with a non-finite value ($value) and logs a warning',
    ({ value }) => {
      // Prepare
      const metrics = new Metrics({
        singleMetric: false,
        namespace: DEFAULT_NAMESPACE,
      });

      // Act
      metrics
        .addMetric('ok', MetricUnit.Count, 1)
        .addMetric('ratio', MetricUnit.Percent, value)
        .publishStoredMetrics();

      // Assess
      expect(console.warn).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(
        `The metric ratio has a non-finite value (${value}) and won't be added. CloudWatch EMF only accepts finite numbers.`
      );
      expect(console.log).toHaveBeenCalledTimes(1);
      expect(console.log).toHaveEmittedNthEMFWith(1, {
        _aws: {
          Timestamp: expect.any(Number),
          CloudWatchMetrics: [
            {
              Namespace: DEFAULT_NAMESPACE,
              Dimensions: [['service']],
              Metrics: [{ Name: 'ok', Unit: 'Count' }],
            },
          ],
        },
        service: 'hello-world',
        ok: 1,
      });
    }
  );

  it('skips a non-finite value added to a metric that already has values', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });

    // Act
    metrics
      .addMetric('ok', MetricUnit.Count, 1)
      .addMetric('ok', MetricUnit.Count, Number.NaN)
      .addMetric('ok', MetricUnit.Count, 2)
      .publishStoredMetrics();

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      "The metric ok has a non-finite value (NaN) and won't be added. CloudWatch EMF only accepts finite numbers."
    );
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({ ok: [1, 2] })
    );
  });

  it('throws when an invalid unit is passed', () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    // @ts-expect-error - Testing runtime behavior with invalid metric unit
    expect(() => metrics.addMetric('test', 'invalid-unit', 1)).toThrowError(
      new RangeError(
        `Invalid metric unit 'invalid-unit', expected either option: ${Object.values(
          MetricUnit
        ).join(',')}`
      )
    );
  });

  it('throws when an invalid resolution is passed', () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    expect(() =>
      // @ts-expect-error - Testing runtime behavior with invalid metric unit
      metrics.addMetric('test', MetricUnit.Count, 1, 'invalid-resolution')
    ).toThrowError(
      new RangeError(
        `Invalid metric resolution 'invalid-resolution', expected either option: ${Object.values(
          MetricResolution
        ).join(',')}`
      )
    );
  });

  it.each([
    { length: MIN_METRIC_NAME_LENGTH, case: 'shortest' },
    { length: MAX_METRIC_NAME_LENGTH, case: 'longest' },
  ])('accepts the $case metric name allowed', ({ length }) => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: true,
      namespace: DEFAULT_NAMESPACE,
    });
    const name = 'm'.repeat(length);

    // Act
    metrics.addMetric(name, MetricUnit.Count, 1);

    // Assess
    expect(console.log).toHaveEmittedNthEMFWith(
      1,
      expect.objectContaining({ [name]: 1 })
    );
  });

  it('throws when the metric name is the key reserved by the EMF specification', () => {
    // Prepare
    const metrics = new Metrics();

    // Act & Assess
    expect(() =>
      metrics.addMetric(EMF_RESERVED_KEY, MetricUnit.Count, 1)
    ).toThrowError(
      new RangeError(
        `The metric name ${EMF_RESERVED_KEY} is reserved by the EMF specification, use a different name for your metric`
      )
    );
  });

  it.each(['__proto__', 'constructor', 'prototype', 'toString'])(
    'emits a metric named %s like any other metric',
    (name) => {
      // Prepare
      const metrics = new Metrics({
        singleMetric: false,
        namespace: DEFAULT_NAMESPACE,
      });

      // Act
      metrics
        .addMetric(name, MetricUnit.Count, 1)
        .addMetric(name, MetricUnit.Count, 2)
        .publishStoredMetrics();

      // Assess
      expect(console.log).toHaveEmittedNthEMFWith(
        1,
        expect.objectContaining({ [name]: [1, 2] })
      );
      expect(console.log).toHaveEmittedNthMetricWith(
        1,
        expect.objectContaining({
          Metrics: [{ Name: name, Unit: MetricUnit.Count }],
        })
      );
    }
  );

  it('throws on an empty buffer when the deprecated throwOnEmptyMetrics setter is used', () => {
    // Prepare
    const metrics = new Metrics({
      singleMetric: false,
      namespace: DEFAULT_NAMESPACE,
    });

    // Act
    metrics.throwOnEmptyMetrics();

    // Assess
    expect(() => metrics.publishStoredMetrics()).toThrowError(
      'The number of metrics recorded must be higher than zero'
    );
  });
});
