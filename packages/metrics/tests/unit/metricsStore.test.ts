import assert from 'node:assert';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MetricResolution, MetricUnit } from '../../src/constants.js';
import { MetricsStore } from '../../src/MetricsStore.js';

describe('Storing metrics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the stored metric when storing its first value', () => {
    // Prepare
    const store = new MetricsStore();

    // Act
    const returnedMetric = store.setMetric(
      'count',
      MetricUnit.Count,
      1,
      MetricResolution.Standard
    );

    // Assess
    expect(returnedMetric).toEqual({
      name: 'count',
      unit: MetricUnit.Count,
      value: 1,
      resolution: MetricResolution.Standard,
    });
  });

  it('returns a copy of the metric when storing its first value', () => {
    // Prepare
    const store = new MetricsStore();

    // Act
    const returnedMetric = store.setMetric(
      'count',
      MetricUnit.Count,
      1,
      MetricResolution.Standard
    );
    returnedMetric.name = 'changed';
    returnedMetric.value = 2;

    // Assess
    expect(store.getMetric('count')).toEqual({
      name: 'count',
      unit: MetricUnit.Count,
      value: 1,
      resolution: MetricResolution.Standard,
    });
  });

  it('returns a copy of the metric when appending a value to it', () => {
    // Prepare
    const store = new MetricsStore();
    store.setMetric('count', MetricUnit.Count, 1);

    // Act
    const returnedMetric = store.setMetric('count', MetricUnit.Count, 2);
    assert(Array.isArray(returnedMetric.value));
    returnedMetric.value.push(3);

    // Assess
    expect(returnedMetric).toEqual({
      name: 'count',
      unit: MetricUnit.Count,
      value: [1, 2, 3],
      resolution: MetricResolution.Standard,
    });
    expect(store.getMetric('count')?.value).toEqual([1, 2]);
  });

  it.each(['__proto__', 'constructor', 'prototype', 'toString'])(
    'stores a metric named %s like any other metric',
    (name) => {
      // Prepare
      const store = new MetricsStore();

      // Act
      store.setMetric(name, MetricUnit.Count, 1);

      // Assess
      expect(store.getMetric(name)).toEqual({
        name,
        unit: MetricUnit.Count,
        value: 1,
        resolution: MetricResolution.Standard,
      });
      expect(store.getMetricNames()).toEqual([name]);
      expect(store.getMetricsCount()).toBe(1);
    }
  );

  it('keeps the timestamp when clearing the metrics of a full buffer', () => {
    // Prepare
    const store = new MetricsStore();
    const timestamp = Date.now();
    store.setMetric('count', MetricUnit.Count, 1);
    store.setTimestamp(timestamp);

    // Act
    store.clearMetricsPreservingTimestamp();

    // Assess
    expect(store.hasMetrics()).toBe(false);
    expect(store.getTimestamp()).toBe(timestamp);
  });

  it('converts a Date to an epoch time in milliseconds', () => {
    // Prepare
    const store = new MetricsStore();
    const timestamp = new Date(Date.now() - 1000);

    // Act
    const storedTimestamp = store.setTimestamp(timestamp);

    // Assess
    expect(storedTimestamp).toBe(timestamp.getTime());
    expect(store.getTimestamp()).toBe(timestamp.getTime());
  });
});
