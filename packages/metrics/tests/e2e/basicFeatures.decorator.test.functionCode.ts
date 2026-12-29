import type { LambdaInterface } from '@aws-lambda-powertools/commons/types';
import type { Context } from 'aws-lambda';
import { Metrics, MetricUnit } from '../../src/index.js';

const namespace = process.env.EXPECTED_NAMESPACE ?? 'CdkExample';
const serviceName =
  process.env.EXPECTED_SERVICE_NAME ?? 'MyFunctionWithStandardHandler';
const metricName = process.env.EXPECTED_METRIC_NAME ?? 'MyMetric';
const metricUnit =
  Object.values(MetricUnit).find(
    (unit) => unit === process.env.EXPECTED_METRIC_UNIT
  ) ?? MetricUnit.Count;
const metricValue = process.env.EXPECTED_METRIC_VALUE ?? '1';
const defaultDimensions =
  process.env.EXPECTED_DEFAULT_DIMENSIONS ?? '{"MyDimension":"MyValue"}';
const extraDimension =
  process.env.EXPECTED_EXTRA_DIMENSION ?? '{"MyExtraDimension":"MyExtraValue"}';
const singleMetricDimension =
  process.env.EXPECTED_SINGLE_METRIC_DIMENSION ??
  '{"MySingleMetricDim":"MySingleValue"}';
const singleMetricName =
  process.env.EXPECTED_SINGLE_METRIC_NAME ?? 'MySingleMetric';
const singleMetricUnit =
  Object.values(MetricUnit).find(
    (unit) => unit === process.env.EXPECTED_SINGLE_METRIC_UNIT
  ) ?? MetricUnit.Percent;
const singleMetricValue = process.env.EXPECTED_SINGLE_METRIC_VALUE ?? '2';

const metrics = new Metrics({ namespace: namespace, serviceName: serviceName });

class Lambda implements LambdaInterface {
  @metrics.logMetrics({
    captureColdStartMetric: true,
    defaultDimensions: JSON.parse(defaultDimensions),
    throwOnEmptyMetrics: true,
  })
  public async handler(_event: unknown, _context: Context) {
    metrics.addMetric(metricName, metricUnit, Number.parseInt(metricValue, 10));
    metrics.addDimension(
      Object.entries<string>(JSON.parse(extraDimension))[0][0],
      Object.entries<string>(JSON.parse(extraDimension))[0][1]
    );

    this.dummyMethod();
  }

  private dummyMethod(): void {
    const metricWithItsOwnDimensions = metrics.singleMetric();
    metricWithItsOwnDimensions.addDimension(
      Object.entries<string>(JSON.parse(singleMetricDimension))[0][0],
      Object.entries<string>(JSON.parse(singleMetricDimension))[0][1]
    );

    metricWithItsOwnDimensions.addMetric(
      singleMetricName,
      singleMetricUnit,
      Number.parseInt(singleMetricValue, 10)
    );
  }
}

const handlerClass = new Lambda();
export const handler = handlerClass.handler.bind(handlerClass);
