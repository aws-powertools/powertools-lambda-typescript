import { InvocationScoped } from '@aws-lambda-powertools/commons/utils/invocation-scoped';
import { MetricResolution as MetricResolutions } from './constants.js';
import type {
  MetricResolution,
  MetricUnit,
  StoredMetric,
} from './types/index.js';

/**
 * Manages storage of metrics with automatic context detection.
 *
 * This class abstracts the storage mechanism for metrics, automatically
 * choosing between AsyncLocalStorage (when in async context) and a fallback
 * object (when outside async context). The decision is made at runtime on
 * every method call to support Lambda's transition to async contexts.
 *
 * Metrics are kept in a `Map` so that names that match a property inherited
 * from `Object.prototype`, like `constructor` or `toString`, are stored and
 * emitted like any other name.
 */
class MetricsStore {
  readonly #storedMetrics = new InvocationScoped<Map<string, StoredMetric>>(
    'powertools.metrics.storedMetrics',
    { fresh: () => new Map() }
  );
  readonly #timestamp = new InvocationScoped<number | undefined>(
    'powertools.metrics.timestamp',
    { initial: undefined }
  );
  readonly #flushed = new InvocationScoped<boolean>(
    'powertools.metrics.flushed',
    { fresh: () => false }
  );

  #getStorage(): Map<string, StoredMetric> {
    return this.#storedMetrics.get();
  }

  public getMetric(name: string): StoredMetric | undefined {
    return this.#getStorage().get(name);
  }

  /**
   * Adds a metric value to storage. If a metric with the same name already exists,
   * the value is appended to an array. Validates that the unit and the resolution match
   * any existing metric.
   *
   * @example
   * ```typescript
   * store.setMetric('latency', MetricUnit.Milliseconds, 100);
   * // Returns: { name: 'latency', unit: 'Milliseconds', value: 100, resolution: 60 }
   *
   * store.setMetric('latency', MetricUnit.Milliseconds, 150);
   * // Returns: { name: 'latency', unit: 'Milliseconds', value: [100, 150], resolution: 60 }
   * ```
   *
   * @param name - The metric name
   * @param unit - The metric unit (must match existing metric if present)
   * @param value - The metric value to add
   * @param resolution - The metric resolution (defaults to Standard, must match existing metric if present)
   * @returns The stored metric with updated values
   * @throws Error if the unit or the resolution don't match the existing metric
   */
  public setMetric(
    name: string,
    unit: MetricUnit,
    value: number,
    resolution: MetricResolution = MetricResolutions.Standard
  ): StoredMetric {
    const storage = this.#getStorage();
    const existingMetric = storage.get(name);

    if (existingMetric === undefined) {
      const newMetric: StoredMetric = {
        name,
        unit,
        value,
        resolution,
      };
      storage.set(name, newMetric);
      return { ...newMetric };
    }

    if (existingMetric.unit !== unit) {
      const currentUnit = existingMetric.unit;
      throw new Error(
        `Metric "${name}" has already been added with unit "${currentUnit}", but we received unit "${unit}". Did you mean to use metric unit "${currentUnit}"?`
      );
    }

    if (existingMetric.resolution !== resolution) {
      const currentResolution = existingMetric.resolution;
      throw new Error(
        `Metric "${name}" has already been added with resolution "${currentResolution}", but we received resolution "${resolution}". Did you mean to use metric resolution "${currentResolution}"?`
      );
    }

    if (!Array.isArray(existingMetric.value)) {
      existingMetric.value = [existingMetric.value];
    }
    existingMetric.value.push(value);
    return { ...existingMetric, value: [...existingMetric.value] };
  }

  public getMetricNames(): string[] {
    return [...this.#getStorage().keys()];
  }

  public getAllMetrics(): StoredMetric[] {
    return [...this.#getStorage().values()];
  }

  /**
   * Discards the stored metrics, the timestamp set for the invocation, and whether an automatic
   * flush emptied the buffer.
   */
  public clearMetrics(): void {
    this.clearMetricsPreservingTimestamp();
    this.#timestamp.set(undefined);
    this.#flushed.reset();
  }

  /**
   * Discards the stored metrics, keeping the timestamp set for the invocation.
   *
   * This is what the automatic flush uses, so that the metrics added later in the same
   * invocation are emitted with the timestamp that invocation asked for.
   */
  public clearMetricsPreservingTimestamp(): void {
    this.#storedMetrics.reset();
  }

  /**
   * Records that an automatic flush emptied the buffer.
   */
  public markAsFlushed(): void {
    this.#flushed.set(true);
  }

  /**
   * Whether an automatic flush emptied the buffer since the metrics were last cleared.
   *
   * This tells an invocation that recorded no metrics apart from one whose last metric filled
   * the buffer: both end with nothing left to emit.
   */
  public hasFlushedMetrics(): boolean {
    return this.#flushed.get();
  }

  public hasMetrics(): boolean {
    return this.getMetricsCount() > 0;
  }

  public getMetricsCount(): number {
    return this.#getStorage().size;
  }

  public getTimestamp(): number | undefined {
    return this.#timestamp.get();
  }

  /**
   * Stores the timestamp to emit with the metrics of the invocation.
   *
   * The caller is expected to have validated the timestamp, see
   * {@link https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format_Specification.html | Amazon CloudWatch Embedded Metric Format Specification}.
   *
   * @param timestamp - The timestamp to store, either a `Date` object or an epoch time in milliseconds
   */
  public setTimestamp(timestamp: number | Date): number {
    const timestampMs =
      timestamp instanceof Date ? timestamp.getTime() : timestamp;

    this.#timestamp.set(timestampMs);
    return timestampMs;
  }
}

export { MetricsStore };
