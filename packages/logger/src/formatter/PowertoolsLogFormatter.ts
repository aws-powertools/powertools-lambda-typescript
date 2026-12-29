import { readPropertySafely } from '../readPropertySafely.js';
import type {
  LogRecordOrderKeys,
  PowertoolsLogFormatterOptions,
} from '../types/formatters.js';
import type {
  LogAttributes,
  PowertoolsLambdaContextKeys,
  PowertoolsStandardKeys,
  UnformattedAttributes,
} from '../types/logKeys.js';
import { LogFormatter } from './LogFormatter.js';
import { LogItem } from './LogItem.js';

/**
 * This class is used to transform a set of log key-value pairs
 * in the Powertools for AWS Lambda default structure log format.
 *
 * @class
 * @extends {LogFormatter}
 */
class PowertoolsLogFormatter extends LogFormatter {
  /**
   * List of keys to order log attributes by.
   *
   * This can be a set of keys or an array of keys.
   */
  readonly #logRecordOrder?: LogRecordOrderKeys;

  public constructor(options?: PowertoolsLogFormatterOptions) {
    super();
    this.#logRecordOrder = options?.logRecordOrder;
  }

  /**
   * It formats key-value pairs of log attributes.
   *
   * Only the keys an object owns are considered, so an additional attribute
   * named like a property every object inherits, e.g. `constructor`, is ordered
   * and logged with the value the caller gave it.
   *
   * @param {UnformattedAttributes} attributes - unformatted attributes
   * @param {LogAttributes} additionalLogAttributes - additional log attributes
   */
  public formatAttributes(
    attributes: UnformattedAttributes,
    additionalLogAttributes: LogAttributes
  ): LogItem {
    const baseAttributes: Partial<PowertoolsStandardKeys> &
      Partial<PowertoolsLambdaContextKeys> &
      LogAttributes = {
      level: attributes.logLevel,
      message: attributes.message,
      timestamp: this.formatTimestamp(attributes.timestamp),
      service: attributes.serviceName,
      cold_start: attributes.lambdaContext?.coldStart,
      function_arn: attributes.lambdaContext?.invokedFunctionArn,
      function_memory_size: attributes.lambdaContext?.memoryLimitInMB,
      function_name: attributes.lambdaContext?.functionName,
      function_request_id: attributes.lambdaContext?.awsRequestId,
      sampling_rate: attributes.sampleRateValue,
      xray_trace_id: attributes.xRayTraceId,
      tenant_id: attributes.lambdaContext?.tenantId,
    };

    // If logRecordOrder is not set, return the log item with the attributes in the order they were added
    if (this.#logRecordOrder === undefined) {
      return new LogItem({ attributes: baseAttributes }).addAttributes(
        additionalLogAttributes
      );
    }

    const orderedAttributes: LogAttributes = {};
    // If logRecordOrder is set, order the attributes in the log item
    for (const key of this.#logRecordOrder) {
      if (Object.hasOwn(orderedAttributes, key)) {
        continue;
      }
      if (Object.hasOwn(baseAttributes, key)) {
        orderedAttributes[key] = baseAttributes[key];
      } else if (Object.hasOwn(additionalLogAttributes, key)) {
        orderedAttributes[key] = readPropertySafely(
          additionalLogAttributes,
          key
        );
      }
    }

    // Add remaining attributes from baseAttributes
    for (const key of Object.keys(baseAttributes)) {
      if (!Object.hasOwn(orderedAttributes, key)) {
        orderedAttributes[key] = baseAttributes[key];
      }
    }

    // Add remaining attributes from additionalLogAttributes
    for (const key of Object.keys(additionalLogAttributes)) {
      if (!Object.hasOwn(orderedAttributes, key)) {
        orderedAttributes[key] = readPropertySafely(
          additionalLogAttributes,
          key
        );
      }
    }

    const powertoolsLogItem = new LogItem({
      attributes: orderedAttributes,
    });

    return powertoolsLogItem;
  }
}

export { PowertoolsLogFormatter };
