import {
  getStringFromEnv,
  isDevMode,
} from '@aws-lambda-powertools/commons/utils/env';
import type { LogAttributes } from '../types/Logger.js';
import type { UnformattedAttributes } from '../types/logKeys.js';
import type { LogItem } from './LogItem.js';

/**
 * Class that defines and implements common methods for the formatting of log attributes.
 *
 * When creating a custom log formatter, you should extend this class and implement the
 * {@link formatAttributes | formatAttributes()} method to define the structure of the log item.
 *
 * @abstract
 */
abstract class LogFormatter {
  /**
   * Whether a warning about an unresolvable timezone has already been emitted,
   * used to avoid logging the same warning on every formatted log entry.
   */
  #timezoneWarningEmitted = false;

  /**
   * Caches the date formatter for the last `TZ` value that isn't UTC. When that value is invalid, it caches the UTC fallback instead.
   *
   * Constructing an `Intl.DateTimeFormat` is expensive, so we reuse it until `TZ` changes.
   * {@link formatTimestamp | `formatTimestamp()`} reads `TZ` on every call, so runtime
   * changes still take effect.
   */
  #dateFormatterCache?: {
    timezone: string;
    formatter: Intl.DateTimeFormat;
    isUtcFallback: boolean;
  };

  /**
   * Format key-value pairs of log attributes.
   *
   * You should implement this method in a subclass to define the structure of the log item
   * and instantiate a new {@link LogItem} object with the formatted attributes.
   *
   * Note that when implementing this method, you should avoid mutating the `attributes` and
   * `additionalLogAttributes` objects directly. Instead, create a new object with the desired
   * structure and return it.
   *
   * If mutation is necessary, you can create a `structuredClone` of the object to avoid side effects.
   *
   * @example
   * ```typescript
   * import { LogFormatter, LogItem } from '@aws-lambda-powertools/logger';
   * import type {
   *   LogAttributes,
   *   UnformattedAttributes,
   * } from '@aws-lambda-powertools/logger/types';
   *
   * class MyCompanyLogFormatter extends LogFormatter {
   *   public formatAttributes(
   *     attributes: UnformattedAttributes,
   *     additionalLogAttributes: LogAttributes
   *   ): LogItem {
   *     const baseAttributes = {
   *       message: attributes.message,
   *       service: attributes.serviceName,
   *       environment: attributes.environment,
   *       awsRegion: attributes.awsRegion,
   *       correlationIds: {
   *         awsRequestId: attributes.lambdaContext?.awsRequestId,
   *         xRayTraceId: attributes.xRayTraceId,
   *       },
   *       lambdaFunction: {
   *         name: attributes.lambdaContext?.functionName,
   *         arn: attributes.lambdaContext?.invokedFunctionArn,
   *         memoryLimitInMB: attributes.lambdaContext?.memoryLimitInMB,
   *         version: attributes.lambdaContext?.functionVersion,
   *         coldStart: attributes.lambdaContext?.coldStart,
   *       },
   *       logLevel: attributes.logLevel,
   *       timestamp: this.formatTimestamp(attributes.timestamp), // You can extend this function
   *       logger: {
   *         sampleRateValue: attributes.sampleRateValue,
   *       },
   *     };
   *
   *     const logItem = new LogItem({ attributes: baseAttributes });
   *     // add any attributes not explicitly defined
   *     logItem.addAttributes(additionalLogAttributes);
   *
   *     return logItem;
   *   }
   * }
   *
   * export { MyCompanyLogFormatter };
   * ```
   *
   * @param attributes - Unformatted attributes
   * @param additionalLogAttributes - Additional log attributes
   */
  public abstract formatAttributes(
    attributes: UnformattedAttributes,
    additionalLogAttributes: LogAttributes
  ): LogItem;

  /**
   * Format an error into a loggable object.
   *
   * @example
   * ```json
   * {
   *   "name": "Error",
   *   "location": "file.js:1",
   *   "message": "An error occurred",
   *   "stack": "Error: An error occurred\n    at file.js:1\n    at file.js:2\n    at file.js:3",
   *   "cause": {
   *     "name": "OtherError",
   *     "location": "file.js:2",
   *     "message": "Another error occurred",
   *     "stack": "Error: Another error occurred\n    at file.js:2\n    at file.js:3\n    at file.js:4"
   *   }
   * }
   * ```
   *
   * @param error - Error to format
   */
  public formatError(error: Error): LogAttributes {
    const { name, message, stack, cause, ...errorAttributes } = error;
    const formattedError: LogAttributes = {
      name,
      location: this.getCodeLocation(error.stack),
      message,
      stack:
        isDevMode() && typeof stack === 'string' ? stack?.split('\n') : stack,
      cause: cause instanceof Error ? this.formatError(cause) : cause,
    };
    for (const key in error) {
      if (
        typeof key === 'string' &&
        !['name', 'message', 'stack', 'cause'].includes(key)
      ) {
        formattedError[key] = (errorAttributes as Record<string, unknown>)[key];
      }
    }

    return formattedError;
  }

  /**
   * Format a date into an ISO 8601 string with the configured timezone.
   *
   * The timezone is read from the `TZ` environment variable, if present.
   * Otherwise, the timezone defaults to ':UTC'.
   *
   * @param now - The date to format
   */
  public formatTimestamp(now: Date): string {
    const defaultTimezone = 'UTC';

    /**
     * If a specific timezone is configured and it's not the default `UTC`,
     * format the timestamp with the appropriate timezone offset.
     */
    const configuredTimezone = getStringFromEnv({
      key: 'TZ',
      defaultValue: '',
    });

    if (configuredTimezone && !configuredTimezone.includes(defaultTimezone))
      return this.#generateISOTimestampWithOffset(now, configuredTimezone);

    return now.toISOString();
  }

  /**
   * Get the location of an error from a stack trace.
   *
   * @param stack - stack trace to parse
   */
  public getCodeLocation(stack?: string): string {
    if (!stack) {
      return '';
    }

    const stackLines = stack.split('\n');
    const regex = /\(([^()]*?):(\d+?):(\d+?)\)\\?$/;

    for (const item of stackLines) {
      const match = regex.exec(item);

      if (Array.isArray(match)) {
        return `${match[1]}:${Number(match[2])}`;
      }
    }

    return '';
  }

  /**
   * Create the date formatter for a time zone, and flag whether it fell back to UTC.
   *
   * Validation is delegated to `Intl.DateTimeFormat` itself, so both canonical
   * identifiers (e.g. `Asia/Calcutta`) and their aliases (e.g. `Asia/Kolkata`)
   * are accepted.
   *
   * If the provided time zone cannot be resolved - e.g. `TZ` is set to
   * `:/etc/localtime` in certain Docker images - we fall back to UTC and emit
   * a one-time warning.
   *
   * @param timezone - IANA time zone identifier (e.g., "Asia/Dhaka").
   */
  readonly #resolveDateFormatter = (timezone: string) => {
    try {
      return {
        timezone,
        formatter: this.#getDateFormatter(timezone),
        isUtcFallback: false,
      };
    } catch {
      if (!this.#timezoneWarningEmitted) {
        this.#timezoneWarningEmitted = true;
        console.warn(
          `Invalid or unresolvable time zone: "${timezone}" - falling back to UTC.`
        );
      }
      return {
        timezone,
        formatter: this.#getDateFormatter('UTC'),
        isUtcFallback: true,
      };
    }
  };

  /**
   * Create a new Intl.DateTimeFormat object configured with the specified time zone
   * and formatting options.
   *
   * The time is displayed in 24-hour format (hour12: false).
   *
   * @param timezone - resolvable IANA time zone identifier (e.g., "Asia/Dhaka").
   */
  readonly #getDateFormatter = (timezone: string): Intl.DateTimeFormat => {
    const twoDigitFormatOption = '2-digit';

    return new Intl.DateTimeFormat('en', {
      hourCycle: 'h23',
      year: 'numeric',
      month: twoDigitFormatOption,
      day: twoDigitFormatOption,
      hour: twoDigitFormatOption,
      minute: twoDigitFormatOption,
      second: twoDigitFormatOption,
      timeZone: timezone,
    });
  };

  /**
   * Generate an ISO 8601 timestamp string with the specified time zone and the local time zone offset.
   *
   * If the time zone cannot be resolved, both the date/time digits and the offset
   * fall back to UTC so that the emitted timestamp always denotes the correct instant.
   *
   * @param date - date to format
   * @param timezone - IANA time zone identifier (e.g., "Asia/Dhaka").
   */
  #generateISOTimestampWithOffset(date: Date, timezone: string): string {
    if (this.#dateFormatterCache?.timezone !== timezone) {
      this.#dateFormatterCache = this.#resolveDateFormatter(timezone);
    }
    const { formatter, isUtcFallback } = this.#dateFormatterCache;
    const { year, month, day, hour, minute, second } = formatter
      .formatToParts(date)
      .reduce(
        (acc, item) => {
          acc[item.type] = item.value;

          return acc;
        },
        {} as Record<Intl.DateTimeFormatPartTypes, string>
      );
    const datePart = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
    const offset = isUtcFallback ? 0 : -date.getTimezoneOffset();
    const offsetSign = offset >= 0 ? '+' : '-';
    const offsetHours = Math.floor(Math.abs(offset) / 60)
      .toString()
      .padStart(2, '0');
    const offsetMinutes = Math.abs(offset % 60)
      .toString()
      .padStart(2, '0');
    const millisecondPart = date.getMilliseconds().toString().padStart(3, '0');
    const offsetPart = `${offsetSign}${offsetHours}:${offsetMinutes}`;

    return `${datePart}.${millisecondPart}${offsetPart}`;
  }
}

export { LogFormatter };
