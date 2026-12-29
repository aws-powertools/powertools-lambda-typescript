/**
 * The indent level for JSON logs.
 *
 * By default Logger will use the `LogJsonIndent.COMPACT` indent level, which
 * produces logs on a single line. This is the most efficient option for
 * CloudWatch Logs.
 *
 * When enabling the `POWERTOOLS_DEV` environment variable, Logger will use the
 * `LogJsonIndent.PRETTY` indent level, which indents the JSON logs for easier
 * reading.
 */
const LogJsonIndent = {
  PRETTY: 4,
  COMPACT: 0,
} as const;

/**
 * Lists the log levels that you can set in Logger.
 */
const LogLevel = {
  TRACE: 'TRACE',
  DEBUG: 'DEBUG',
  INFO: 'INFO',
  WARN: 'WARN',
  ERROR: 'ERROR',
  SILENT: 'SILENT',
  CRITICAL: 'CRITICAL',
} as const;

/**
 * Numeric values for each log level.
 */
const LogLevelThreshold = {
  TRACE: 6,
  DEBUG: 8,
  INFO: 12,
  WARN: 16,
  ERROR: 20,
  CRITICAL: 24,
  SILENT: 28,
} as const;

/**
 * Reserved keys that are included in every log item when using the default log formatter.
 *
 * These keys are reserved and cannot be overwritten by custom log attributes.
 */
const ReservedKeys = [
  'level',
  'message',
  'sampling_rate',
  'service',
  'timestamp',
];

/**
 * Message logged when an uncaught error occurs in a Lambda function.
 */
const UncaughtErrorLogMessage =
  'Uncaught error detected, flushing log buffer before exit';

/**
 * Value logged in place of a property whose getter throws while the log item is built.
 *
 * Logging must never throw, so the property is logged with this marker instead
 * of letting the failure reach the caller.
 */
const UnreadablePropertyValue = '[Unable to read property]';

/**
 * Number of buckets a debug log sampling decision picks from.
 *
 * A log is sampled when the bucket drawn for it falls below the sampling rate,
 * so the number of buckets is the resolution of the decision: the smallest rate
 * that can be told apart from zero is `1 / SamplingBuckets`. It is the widest
 * range Node's `randomInt` accepts, i.e. 2^48.
 */
const SamplingBuckets = 2 ** 48 - 1;

export {
  LogJsonIndent,
  LogLevel,
  LogLevelThreshold,
  ReservedKeys,
  SamplingBuckets,
  UncaughtErrorLogMessage,
  UnreadablePropertyValue,
};
