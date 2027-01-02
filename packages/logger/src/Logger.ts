import { Console } from 'node:console';
import { randomInt } from 'node:crypto';
import {
  deepMerge,
  isNullOrUndefined,
  Utility,
} from '@aws-lambda-powertools/commons';
import type { HandlerMethodDecorator } from '@aws-lambda-powertools/commons/types';
import {
  getBooleanFromEnv,
  getNumberFromEnv,
  getStringFromEnv,
  getXRayTraceIdFromEnv,
  isDevMode,
  shouldUseInvokeStore,
} from '@aws-lambda-powertools/commons/utils/env';
import type { Callback, Context, Handler } from 'aws-lambda';
import {
  LogJsonIndent,
  LogLevelThreshold,
  ReservedKeys,
  SamplingBuckets,
  UncaughtErrorLogMessage,
  UnreadablePropertyValue,
} from './constants.js';
import type { LogFormatter } from './formatter/LogFormatter.js';
import type { LogItem } from './formatter/LogItem.js';
import { PowertoolsLogFormatter } from './formatter/PowertoolsLogFormatter.js';
import { LogAttributesStore } from './LogAttributesStore.js';
import { LogInvocationStore } from './LogInvocationStore.js';
import { readPropertySafely } from './readPropertySafely.js';
import type { ConfigServiceInterface } from './types/ConfigServiceInterface.js';
import type {
  ConstructorOptions,
  CustomJsonReplacerFn,
  InjectLambdaContextOptions,
  LogAttributes,
  LogFunction,
  LoggerInterface,
  LogItemExtraInput,
  LogItemMessage,
  LogLevel,
} from './types/Logger.js';
import type {
  LambdaFunctionContext,
  LogAttributesWithMessage,
  LogKeys,
  PowertoolsLogData,
  UnformattedAttributes,
} from './types/logKeys.js';

/**
 * The Logger utility provides an opinionated logger with output structured as JSON for AWS Lambda.
 *
 * **Key features**
 * Capturing key fields from the Lambda context, cold starts, and structure logging output as JSON.
 * Logging Lambda invocation events when instructed (disabled by default).
 * Switch log level to `DEBUG` for a percentage of invocations (sampling).
 * Buffering logs for a specific request or invocation, and flushing them automatically on error or manually as needed.
 * Appending additional keys to structured logs at any point in time.
 * Providing a custom log formatter (Bring Your Own Formatter) to output logs in a structure compatible with your organization’s Logging RFC.
 *
 * After initializing the Logger class, you can use the methods to log messages at different levels.
 *
 * @example
 * ```typescript
 * import { Logger } from '@aws-lambda-powertools/logger';
 *
 * const logger = new Logger({ serviceName: 'serverlessAirline' });
 *
 * export const handler = async (event, context) => {
 *   logger.info('This is an INFO log');
 *   logger.warn('This is a WARNING log');
 * };
 * ```
 *
 * To enrich the log items with information from the Lambda context, you can use the {@link Logger.addContext | `addContext()`} method.
 *
 * @example
 * ```typescript
 * import { Logger } from '@aws-lambda-powertools/logger';
 *
 * const logger = new Logger({ serviceName: 'serverlessAirline' });
 *
 * export const handler = async (event, context) => {
 *   logger.addContext(context);
 *
 *   logger.info('This is an INFO log with some context');
 * };
 * ```
 *
 * You can also add additional attributes to all log items using the {@link Logger.appendKeys | `appendKeys()`} method.
 *
 * @example
 * ```typescript
 * export const handler = async (event, context) => {
 *   logger.appendKeys({ key1: 'value1' });
 *
 *   logger.info('This is an INFO log with additional keys');
 *
 *   logger.removeKeys(['key1']);
 * };
 *```
 *
 * If you write your functions as classes and use TypeScript, you can use the {@link Logger.injectLambdaContext | `injectLambdaContext()`} class method decorator
 * to automatically add context to your logs and clear the state after the invocation.
 *
 * If instead you use Middy.js middlewares, you use the {@link "middleware/middy".injectLambdaContext | `injectLambdaContext()`} middleware.
 *
 * @see https://docs.aws.amazon.com/powertools/typescript/latest/features/logger/
 */
class Logger extends Utility implements LoggerInterface {
  /**
   * Console instance used to print logs.
   *
   * In AWS Lambda, we create a new instance of the Console class so that we can have
   * full control over the output of the logs. In testing environments, we use the
   * default console instance.
   *
   * This property is initialized in the constructor in `setOptions()`.
   */
  private console!: Console;
  /**
   * Custom config service instance used to configure the logger.
   */
  private readonly customConfigService?: ConfigServiceInterface;
  /**
   * Whether to print the Lambda invocation event in the logs.
   */
  private logEvent = false;
  /**
   * Formatter used to format the log items.
   * @default new PowertoolsLogFormatter()
   */
  private logFormatter: ConstructorOptions['logFormatter'];
  /**
   * JSON indentation used to format the logs.
   */
  private logIndentation: number = LogJsonIndent.COMPACT;
  /**
   * Advanced Logging Control Log Level
   * If not a valid value this will be left undefined, even if the
   * environment variable AWS_LAMBDA_LOG_LEVEL is set
   */
  #alcLogLevel?: Uppercase<LogLevel>;
  /**
   * Standard attributes managed by Powertools that will be logged in all log items.
   */
  private readonly powertoolsLogData: PowertoolsLogData = {
    sampleRateValue: 0,
    awsRegion: '',
    environment: '',
    serviceName: this.defaultServiceName,
  };
  /**
   * Store for managing temporary and persistent log attributes.
   */
  readonly #attributesStore = new LogAttributesStore();
  /**
   * Buffer used to store logs until the logger is initialized.
   *
   * Sometimes we need to log warnings before the logger is fully initialized, however we can't log them
   * immediately because the logger is not ready yet. This buffer stores those logs until the logger is ready.
   */
  readonly #initBuffer: [
    number,
    Parameters<Logger['createAndPopulateLogItem']>,
  ][] = [];
  /**
   * Flag used to determine if the logger is initialized.
   */
  readonly #isInitialized: boolean = false;
  /**
   * This is the initial log level as set during the initialization of the logger,
   * or with {@link Logger.setLogLevel | `setLogLevel()`} before the first invocation.
   *
   * We keep this value to be able to reset the log level to the initial value when the sample rate is refreshed.
   */
  #initialLogLevel: number = LogLevelThreshold.INFO;
  /**
   * Replacer function used to serialize the log items.
   */
  #jsonReplacerFn?: CustomJsonReplacerFn;

  /**
   * Buffer configuration options.
   */
  readonly #bufferConfig: {
    /**
     * Whether the buffer should is enabled
     */
    enabled: boolean;
    /**
     * Whether the buffer should be flushed when an error is logged
     */
    flushOnErrorLog: boolean;
    /**
     * Max size of the buffer. Additions to the buffer beyond this size will
     * cause older logs to be evicted from the buffer
     */
    maxBytes: number;
    /**
     * Log level threshold for the buffer
     * Logs with a level lower than this threshold will be buffered
     * Default is DEBUG
     * Can be specified as a number (LogLevelThreshold value) or a string (log level name)
     */
    bufferAtVerbosity: number;
  } = {
    enabled: false,
    flushOnErrorLog: true,
    maxBytes: 20480,
    bufferAtVerbosity: LogLevelThreshold.DEBUG,
  };

  /**
   * Store for per-invocation log state: the effective log level and, once
   * buffering is enabled, the buffered logs grouped by `_X_AMZN_TRACE_ID`.
   *
   * Scopes the state to each invocation via the InvokeStore when invocations
   * run concurrently, and falls back to instance-level state shared across
   * sequential invocations.
   */
  readonly #invocationStore = new LogInvocationStore(LogLevelThreshold.INFO);

  /**
   * Search function for the correlation ID.
   */
  #correlationIdSearchFn?: (expression: string, data: unknown) => unknown;

  /**
   * The debug sampling rate configuration.
   */
  readonly #debugLogSampling = {
    /**
     * The sampling rate value used to determine if the log level should be set to DEBUG.
     */
    sampleRateValue: 0,
    /**
     * The number of times the debug sampling rate has been refreshed.
     *
     * We use this to determine if we should refresh it again.
     */
    refreshedTimes: 0,
  };

  /**
   * Map used to store the warning messages that have already been logged.
   */
  readonly #warnOnceMap = new Map<string, boolean>();

  /**
   * Log level used by the current instance of Logger.
   *
   * Returns the log level as a number. The higher the number, the less verbose the logs.
   * To get the log level name, use the {@link getLevelName()} method.
   */
  public get level(): number {
    return this.#invocationStore.getLogLevel();
  }

  public constructor(options: ConstructorOptions = {}) {
    super();
    const { customConfigService, ...rest } = options;
    this.customConfigService = customConfigService;
    // all logs are buffered until the logger is initialized
    this.setOptions(rest);
    this.#isInitialized = true;
    for (const [level, log] of this.#initBuffer) {
      // we call the method directly and create the log item just in time
      this.printLog(level, this.createAndPopulateLogItem(...log));
    }
    this.#initBuffer = [];
  }

  /**
   * Add the current Lambda function's invocation context data to the powertoolLogData property of the instance.
   * This context data will be part of all printed log items.
   *
   * The implementation signature also accepts the stored `LambdaFunctionContext` subset so that
   * {@link Logger.createChild | `createChild()`} can propagate the parent's context without unsafe casts.
   * The public contract ({@link LoggerInterface.addContext}) remains `Context`.
   *
   * @param context - The Lambda function's invocation context.
   */
  public addContext(context: Context | LambdaFunctionContext): void {
    this.#attributesStore.setLambdaContext({
      invokedFunctionArn: context.invokedFunctionArn,
      coldStart: this.getColdStart(),
      awsRequestId: context.awsRequestId,
      memoryLimitInMB: context.memoryLimitInMB,
      functionName: context.functionName,
      functionVersion: context.functionVersion,
      tenantId: context.tenantId,
    });
  }

  /**
   * @deprecated This method is deprecated and will be removed in the future major versions, please use {@link appendPersistentKeys() `appendPersistentKeys()`} instead.
   */
  public addPersistentLogAttributes(attributes: LogKeys): void {
    this.appendPersistentKeys(attributes);
  }

  /**
   * Add the given temporary attributes (key-value pairs) to all log items generated by this Logger instance.
   *
   * If the key already exists in the attributes, it will be overwritten. If the key is one of `level`, `message`, `sampling_rate`,
   * `service`, or `timestamp` we will log a warning and drop the value.
   *
   * @param attributes - The attributes to add to all log items.
   */
  public appendKeys(attributes: LogKeys): void {
    this.#appendKeys(attributes, 'temp');
  }

  /**
   * Add the given persistent attributes (key-value pairs) to all log items generated by this Logger instance.
   *
   * If the key already exists in the attributes, it will be overwritten. If the key is one of `level`, `message`, `sampling_rate`,
   * `service`, or `timestamp` we will log a warning and drop the value.
   *
   * @param attributes - The attributes to add to all log items.
   */
  public appendPersistentKeys(attributes: LogKeys): void {
    this.#appendKeys(attributes, 'persistent');
  }

  /**
   * Create a separate Logger instance, identical to the current one.
   * It's possible to overwrite the new instance options by passing them.
   *
   * When called while handling an invocation, the child logger inherits the
   * Lambda context of the parent, including whether the invocation is a cold
   * start. The child doesn't evaluate the cold start on its own, because a new
   * instance would consider every invocation a cold start.
   *
   * The child logger also follows the log sampling decision of the parent,
   * unless you set its own `sampleRateValue` or `logLevel`. It's created with a
   * sample rate of `0`, because a new instance would make another decision, and
   * then gets the sample rate and the initial log level of the parent, which
   * apply when you refresh the sampling decision of the child.
   *
   * @param options - The options to initialize the child logger with.
   */
  public createChild(options: ConstructorOptions = {}): Logger {
    // Determine proper key to use when merging persistent options with
    // parent. Preferring persistentKeys over persistentLogAttributes.
    // NOTE: when both are passed in for options warning message in
    // setOptions is still triggered
    const persistentKeyName: keyof Pick<
      // extra type safety since dealing with string values and merge does not care
      ConstructorOptions,
      'persistentKeys' | 'persistentLogAttributes'
    > =
      'persistentLogAttributes' in options && !('persistentKeys' in options)
        ? 'persistentLogAttributes'
        : 'persistentKeys';

    const childLogger = this.createLogger(
      // Merge parent logger options with options passed to createChild,
      // the latter having precedence.
      deepMerge(
        {},
        {
          logLevel: this.getLevelName(),
          serviceName: this.powertoolsLogData.serviceName,
          sampleRateValue: 0,
          logFormatter: this.getLogFormatter(),
          customConfigService: this.getCustomConfigService(),
          environment: this.powertoolsLogData.environment,
          [persistentKeyName]: this.#attributesStore.getPersistentAttributes(),
          jsonReplacerFn: this.#jsonReplacerFn,
          correlationIdSearchFn: this.#correlationIdSearchFn,
          ...(this.#bufferConfig.enabled && {
            logBufferOptions: {
              maxBytes: this.#bufferConfig.maxBytes,
              bufferAtVerbosity: this.getLogLevelNameFromNumber(
                this.#bufferConfig.bufferAtVerbosity
              ),
              flushOnErrorLog: this.#bufferConfig.flushOnErrorLog,
            },
          }),
        },
        options
      )
    );
    if (options.sampleRateValue === undefined) {
      const { sampleRateValue } = this.#debugLogSampling;
      childLogger.#debugLogSampling.sampleRateValue = sampleRateValue;
      childLogger.powertoolsLogData.sampleRateValue = sampleRateValue;
    }
    if (options.logLevel === undefined) {
      childLogger.#initialLogLevel = this.#initialLogLevel;
    }
    const lambdaContext =
      this.#attributesStore.getLambdaContext() ?? this.#addContextFromStore();
    if (lambdaContext) {
      childLogger.coldStart = lambdaContext.coldStart;
      childLogger.addContext(lambdaContext);
    }
    const temporaryAttributes = this.#attributesStore.getTemporaryAttributes();
    if (Object.keys(temporaryAttributes).length > 0) {
      childLogger.appendKeys(temporaryAttributes);
    }

    return childLogger;
  }

  /**
   * Print a log item with level CRITICAL.
   *
   * @param input - The log message.
   * @param extraInput - The extra input to log.
   */
  public critical(
    input: LogItemMessage,
    ...extraInput: LogItemExtraInput
  ): void {
    this.processLogItem(LogLevelThreshold.CRITICAL, input, extraInput);
  }

  /**
   * Print a log item with level DEBUG.
   *
   * @param input
   * @param extraInput - The extra input to log.
   */
  public debug(input: LogItemMessage, ...extraInput: LogItemExtraInput): void {
    this.processLogItem(LogLevelThreshold.DEBUG, input, extraInput);
  }

  /**
   * Print a log item with level ERROR.
   *
   * @param input - The log message.
   * @param extraInput - The extra input to log.
   */
  public error(input: LogItemMessage, ...extraInput: LogItemExtraInput): void {
    this.processLogItem(LogLevelThreshold.ERROR, input, extraInput);
  }

  /**
   * Get the log level name of the current instance of Logger.
   *
   * Returns the log level name, i.e. `INFO`, `DEBUG`, etc.
   * To get the log level as a number, use the {@link Logger.level} property.
   */
  public getLevelName(): Uppercase<LogLevel> {
    return this.getLogLevelNameFromNumber(this.#invocationStore.getLogLevel());
  }

  /**
   * Return a boolean value. True means that the Lambda invocation events
   * are printed in the logs.
   */
  public getLogEvent(): boolean {
    return this.logEvent;
  }

  /**
   * Return the persistent log attributes, which are the attributes
   * that will be logged in all log items.
   */
  public getPersistentLogAttributes(): LogAttributes {
    return this.#attributesStore.getPersistentAttributes();
  }

  /**
   * Print a log item with level INFO.
   *
   * @param input - The log message.
   * @param extraInput - The extra input to log.
   */
  public info(input: LogItemMessage, ...extraInput: LogItemExtraInput): void {
    this.processLogItem(LogLevelThreshold.INFO, input, extraInput);
  }

  /**
   * Class method decorator that adds the current Lambda function context as extra
   * information in all log items.
   *
   * This decorator is useful when you want to enrich your logs with information
   * from the function context, such as the function name, version, and request ID, and more.
   *
   * @example
   * ```typescript
   * import { Logger } from '@aws-lambda-powertools/logger';
   * import type { LambdaInterface } from '@aws-lambda-powertools/commons/types';
   *
   * const logger = new Logger({ serviceName: 'serverlessAirline' });
   *
   * class Lambda implements LambdaInterface {
   *   // Decorate your handler class method
   *   @logger.injectLambdaContext()
   *   public async handler(_event: unknown, _context: unknown): Promise<void> {
   *     logger.info('This is an INFO log with some context');
   *   }
   * }
   *
   * const handlerClass = new Lambda();
   * export const handler = handlerClass.handler.bind(handlerClass);
   * ```
   *
   * The decorator can also be used to log the Lambda invocation event; this can be configured both via
   * the `logEvent` parameter and the `POWERTOOLS_LOGGER_LOG_EVENT` environment variable. When both
   * are set, the `logEvent` parameter takes precedence.
   *
   * Additionally, the decorator can be used to reset the temporary keys added with the `appendKeys()` method
   * after the invocation, or to flush the buffer when an uncaught error is thrown in the handler.
   *
   * @see https://www.typescriptlang.org/docs/handbook/decorators.html#method-decorators
   *
   * @param options.logEvent - When `true` the logger will log the event.
   * @param options.resetKeys - When `true` the logger will clear temporary keys added with {@link Logger.appendKeys() `appendKeys()`} method.
   * @param options.flushBufferOnUncaughtError - When `true` the logger will flush the buffer when an uncaught error is thrown in the handler.
   */
  public injectLambdaContext(
    options?: InjectLambdaContextOptions
  ): HandlerMethodDecorator {
    return (_target, _propertyKey, descriptor) => {
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: Method descriptors have a handler, but TypedPropertyDescriptor also covers accessors without a value.
      const originalMethod = descriptor.value as (
        ...args: Parameters<Handler>
      ) => unknown;
      const loggerRef = this;
      // Use a function() {} instead of an () => {} arrow function so that we can
      // access `myClass` as `this` in a decorated `myClass.myMethod()`.
      descriptor.value = async function (
        this: Handler,
        ...args: [unknown, Context, Callback]
      ) {
        loggerRef.refreshSampleRateCalculation();
        loggerRef.addContext(args[1]);
        loggerRef.logEventIfEnabled(args[0], options?.logEvent);
        if (options?.correlationIdPath) {
          loggerRef.setCorrelationId(args[0], options?.correlationIdPath);
        }

        try {
          return await originalMethod.apply(this, args);
        } catch (error) {
          if (options?.flushBufferOnUncaughtError) {
            loggerRef.flushBuffer();
            loggerRef.error({
              message: UncaughtErrorLogMessage,
              error,
            });
          }
          throw error;
        } finally {
          if (options?.clearState || options?.resetKeys) loggerRef.resetKeys();
          loggerRef.clearBuffer();
        }
      };
    };
  }

  /**
   * @deprecated This method is deprecated and will be removed in the future major versions. Use {@link resetKeys()} instead.
   */
  /* v8 ignore next -- @preserve */
  public static injectLambdaContextAfterOrOnError(
    logger: Logger,
    _persistentAttributes: LogAttributes,
    options?: InjectLambdaContextOptions
  ): void {
    if (options && (options.clearState || options?.resetKeys)) {
      logger.resetKeys();
    }
  }

  /**
   * @deprecated - This method is deprecated and will be removed in the next major version.
   */
  /* v8 ignore next -- @preserve */ public static injectLambdaContextBefore(
    logger: Logger,
    event: unknown,
    context: Context,
    options?: InjectLambdaContextOptions
  ): void {
    logger.addContext(context);
    logger.logEventIfEnabled(event, options?.logEvent);
  }

  /**
   * Log the AWS Lambda event payload for the current invocation if the environment variable `POWERTOOLS_LOGGER_LOG_EVENT` is set to `true`.
   *
   * @example
   * ```ts
   * process.env.POWERTOOLS_LOGGER_LOG_EVENT = 'true';
   *
   * import { Logger } from '@aws-lambda-powertools/logger';
   *
   * const logger = new Logger();
   *
   * export const handler = async (event) => {
   *   logger.logEventIfEnabled(event);
   *   // ... your handler code
   * }
   * ```
   *
   * @param event - The AWS Lambda event payload.
   * @param overwriteValue - Overwrite the environment variable value.
   */
  public logEventIfEnabled(event: unknown, overwriteValue?: boolean): void {
    if (!this.shouldLogEvent(overwriteValue)) return;
    this.info('Lambda invocation event', { event });
  }

  /**
   * This method allows recalculating the initial sampling decision for changing
   * the log level to DEBUG based on a sample rate value used during initialization,
   * potentially yielding a different outcome.
   *
   * This only works for warm starts, because we don't to avoid double sampling.
   */
  public refreshSampleRateCalculation(): void {
    if (this.#debugLogSampling.refreshedTimes === 0) {
      this.#debugLogSampling.refreshedTimes++;
      return;
    }
    if (
      this.#shouldEnableDebugSampling() &&
      this.#invocationStore.getLogLevel() > LogLevelThreshold.TRACE
    ) {
      this.setLogLevel('DEBUG');
      this.debug('Setting log level to DEBUG due to sampling rate');
    } else {
      this.setLogLevel(this.getLogLevelNameFromNumber(this.#initialLogLevel));
    }
  }

  /**
   * Remove temporary attributes based on provided keys to all log items generated by this Logger instance.
   *
   * @param keys - The keys to remove.
   */
  public removeKeys(keys: string[]): void {
    this.#attributesStore.removeTemporaryKeys(keys);
  }

  /**
   * Remove the given keys from the persistent keys.
   *
   * @example
   * ```typescript
   * import { Logger } from '@aws-lambda-powertools/logger';
   *
   * const logger = new Logger({
   *   persistentKeys: {
   *     environment: 'prod',
   *   },
   * });
   *
   * logger.removePersistentKeys(['environment']);
   * ```
   *
   * @param keys - The keys to remove from the persistent attributes.
   */
  public removePersistentKeys(keys: string[]): void {
    this.#attributesStore.removePersistentKeys(keys);
  }

  /**
   * @deprecated This method is deprecated and will be removed in the future major versions. Use {@link removePersistentKeys()} instead.
   */
  public removePersistentLogAttributes(keys: string[]): void {
    this.removePersistentKeys(keys);
  }

  /**
   * Remove all temporary log attributes added with {@link appendKeys() `appendKeys()`} method.
   */
  public resetKeys(): void {
    this.#attributesStore.clearTemporaryAttributes();
  }

  /**
   * Set the log level for this Logger instance.
   *
   * If the log level is set using AWS Lambda Advanced Logging Controls, it sets it
   * instead of the given log level to avoid data loss.
   *
   * When it's called outside of the handler, the log level applies to all invocations.
   * When it's called inside the handler, the log level is reset at the start of the next invocation
   * if you use the `injectLambdaContext()` decorator or middleware, or call
   * {@link Logger.refreshSampleRateCalculation | `refreshSampleRateCalculation()`}.
   *
   * @param logLevel The log level to set, i.e. `error`, `warn`, `info`, `debug`, etc.
   */
  public setLogLevel(logLevel: LogLevel): void {
    const selectedLogLevel = logLevel?.toUpperCase();

    if (this.awsLogLevelShortCircuit(selectedLogLevel)) return;
    if (this.isValidLogLevel(selectedLogLevel)) {
      this.#invocationStore.setLogLevel(LogLevelThreshold[selectedLogLevel]);
      if (this.#isInitialized && this.#debugLogSampling.refreshedTimes === 0) {
        this.#initialLogLevel = this.#invocationStore.getBaseLogLevel();
      }
    } else {
      throw new Error(`Invalid log level: ${logLevel}`);
    }
  }

  /**
   * @deprecated This method is deprecated and will be removed in the future major versions, please use {@link appendPersistentKeys() `appendPersistentKeys()`} instead.
   */
  public setPersistentLogAttributes(attributes: LogKeys): void {
    const filtered = this.#filterReservedAttributeKeys(attributes);
    this.#attributesStore.setPersistentAttributes(filtered);
  }

  /**
   * @deprecated Use getPersistentLogAttributes() instead
   */
  public get persistentLogAttributes(): LogKeys {
    return this.#attributesStore.getPersistentAttributes();
  }

  /**
   * Check whether the current Lambda invocation event should be printed in the logs or not.
   *
   * @param overwriteValue - Overwrite the environment variable value.
   */
  public shouldLogEvent(overwriteValue?: boolean): boolean {
    if (typeof overwriteValue === 'boolean') {
      return overwriteValue;
    }

    return this.getLogEvent();
  }

  /**
   * Print a log item with level TRACE.
   *
   * @param input - The log message.
   * @param extraInput - The extra input to log.
   */
  public trace(input: LogItemMessage, ...extraInput: LogItemExtraInput): void {
    this.processLogItem(LogLevelThreshold.TRACE, input, extraInput);
  }

  /**
   * Print a log item with level WARN.
   *
   * @param input - The log message.
   * @param extraInput - The extra input to log.
   */
  public warn(input: LogItemMessage, ...extraInput: LogItemExtraInput): void {
    this.processLogItem(LogLevelThreshold.WARN, input, extraInput);
  }

  /**
   * Log a warning message once per unique message.
   *
   * @param message - The log message.
   */
  #warnOnce(message: string): void {
    if (this.#warnOnceMap.has(message)) return;
    this.#warnOnceMap.set(message, true);
    this.warn(message);
  }

  /**
   * Factory method for instantiating logger instances. Used by `createChild` method.
   * Important for customization and subclassing. It allows subclasses, like `MyOwnLogger`,
   * to override its behavior while keeping the main business logic in `createChild` intact.
   *
   * @example
   * ```typescript
   * // MyOwnLogger subclass
   * class MyOwnLogger extends Logger {
   *   protected createLogger(options?: ConstructorOptions): MyOwnLogger {
   *     return new MyOwnLogger(options);
   *   }
   *   // No need to re-implement business logic from `createChild` and keep track on changes
   *   public createChild(options?: ConstructorOptions): MyOwnLogger {
   *     return super.createChild(options) as MyOwnLogger;
   *   }
   * }
   * ```
   *
   * @param options - Logger configuration options.
   */
  protected createLogger(options?: ConstructorOptions): Logger {
    return new Logger(options);
  }

  /**
   * A custom JSON replacer function that is used to serialize the log items.
   *
   * By default, we already extend the default serialization behavior to handle `BigInt` and `Error` objects, as well as remove circular references.
   * When a custom JSON replacer function is passed to the Logger constructor, it will be called **before** our custom rules for each key-value pair in the object being stringified.
   *
   * This allows you to customize the serialization while still benefiting from the default behavior.
   *
   * @see {@link ConstructorOptions.jsonReplacerFn}
   */
  protected getJsonReplacer(): (key: string, value: unknown) => void {
    const ancestors: unknown[] = [];
    const jsonReplacerFn = this.#jsonReplacerFn;
    const logFormatter = this.getLogFormatter();

    return function (this: unknown, key: string, value: unknown) {
      let replacedValue = value;
      if (jsonReplacerFn) replacedValue = jsonReplacerFn(key, replacedValue);

      if (replacedValue instanceof Error) {
        replacedValue = logFormatter.formatError(replacedValue);
      }
      if (typeof replacedValue === 'bigint') {
        return replacedValue.toString();
      }
      if (typeof replacedValue === 'object' && replacedValue !== null) {
        while (ancestors.length > 0 && ancestors.at(-1) !== this) {
          ancestors.pop();
        }
        if (ancestors.includes(replacedValue)) {
          return;
        }
        ancestors.push(replacedValue);
      }

      return replacedValue;
    };
  }

  /**
   * Store information that is printed in all log items.
   *
   * @param attributes - The attributes to add to all log items.
   */
  private addToPowertoolsLogData(attributes: Partial<PowertoolsLogData>): void {
    deepMerge(this.powertoolsLogData, attributes);
  }

  #filterReservedAttributeKeys(attributes: LogKeys) {
    const filtered: LogKeys = {};
    for (const key of Object.keys(attributes)) {
      if (!this.#checkReservedKeyAndWarn(key)) {
        filtered[key] = readPropertySafely(attributes, key);
      }
    }
    return filtered;
  }

  /**
   * Shared logic for adding keys to the logger instance.
   *
   * @param attributes - The attributes to add to the log item.
   * @param type - The type of the attributes to add.
   */
  #appendKeys(attributes: LogKeys, type: 'temp' | 'persistent'): void {
    const filtered = this.#filterReservedAttributeKeys(attributes);
    if (type === 'temp') {
      this.#attributesStore.appendTemporaryKeys(filtered);
    } else {
      const current = this.#attributesStore.getPersistentAttributes();
      this.#attributesStore.setPersistentAttributes(
        deepMerge(current, filtered)
      );
    }
  }

  private awsLogLevelShortCircuit(selectedLogLevel?: string): boolean {
    if (this.#alcLogLevel !== undefined) {
      this.#invocationStore.setBaseLogLevel(
        LogLevelThreshold[this.#alcLogLevel]
      );

      if (
        this.isValidLogLevel(selectedLogLevel) &&
        this.#invocationStore.getBaseLogLevel() >
          LogLevelThreshold[selectedLogLevel]
      ) {
        this.#warnOnce(
          `Current log level (${selectedLogLevel}) does not match AWS Lambda Advanced Logging Controls minimum log level (${this.#alcLogLevel}). This can lead to data loss, consider adjusting them.`
        );
      }

      return true;
    }

    return false;
  }

  /**
   * Create a log item and populate it with the given log level, input, and extra input.
   */
  protected createAndPopulateLogItem(
    logLevel: number,
    input: LogItemMessage,
    extraInput: LogItemExtraInput
  ): LogItem {
    const unformattedBaseAttributes = {
      logLevel: this.getLogLevelNameFromNumber(logLevel),
      timestamp: new Date(),
      xRayTraceId: getXRayTraceIdFromEnv(),
      ...this.#getPowertoolsLogData(),
      message: '',
    };
    const additionalAttributes = this.#attributesStore.getAllAttributes();

    this.#processMainInput(
      input,
      unformattedBaseAttributes,
      additionalAttributes
    );
    this.#processExtraInput(extraInput, additionalAttributes);

    return this.getLogFormatter().formatAttributes(
      unformattedBaseAttributes,
      additionalAttributes
    );
  }

  /**
   * Process the main input message and add it to the attributes
   *
   * A `null` or `undefined` input leaves the message empty, so that a log call
   * made with no message still prints the rest of the log item, like Python's
   * Logger does.
   */
  #processMainInput(
    input: LogItemMessage,
    baseAttributes: UnformattedAttributes,
    additionalAttributes: LogAttributes
  ): void {
    if (typeof input === 'string') {
      baseAttributes.message = input;
      return;
    }
    if (isNullOrUndefined(input)) {
      return;
    }

    baseAttributes.message = this.#readMessage(input);

    for (const key of Object.keys(input)) {
      if (key === 'message' || this.#checkReservedKeyAndWarn(key)) {
        continue;
      }
      additionalAttributes[key] = readPropertySafely(input, key);
    }
  }

  /**
   * Read the message of a log item input, without letting the read fail the log call.
   *
   * @param input - The log item input to read the message from
   */
  #readMessage(input: LogAttributesWithMessage): string {
    try {
      return input.message;
    } catch {
      return UnreadablePropertyValue;
    }
  }

  /**
   * Process extra input items and add them to additional attributes
   */
  #processExtraInput(
    extraInput: LogItemExtraInput,
    additionalAttributes: LogAttributes
  ): void {
    for (const item of extraInput) {
      if (isNullOrUndefined(item)) {
        continue;
      }
      if (item instanceof Error) {
        additionalAttributes.error = item;
      } else if (typeof item === 'string') {
        additionalAttributes.extra = item;
      } else {
        this.#processExtraObject(item, additionalAttributes);
      }
    }
  }

  /**
   * Process an extra input object and add its properties to additional attributes
   */
  #processExtraObject(
    item: Record<string, unknown>,
    additionalAttributes: LogAttributes
  ): void {
    for (const key of Object.keys(item)) {
      if (!this.#checkReservedKeyAndWarn(key)) {
        additionalAttributes[key] = readPropertySafely(item, key);
      }
    }
  }

  /**
   * Make a new debug log sampling decision based on the sample rate value.
   *
   * The decision draws one of {@link SamplingBuckets | `SamplingBuckets`}
   * buckets and samples the invocation when the bucket falls below the sampling
   * rate, so that the share of sampled invocations matches the rate: a rate of
   * `1` always samples, and a rate of `0` never does.
   */
  #shouldEnableDebugSampling() {
    return (
      this.#debugLogSampling.sampleRateValue > 0 &&
      randomInt(0, SamplingBuckets) / SamplingBuckets <
        this.#debugLogSampling.sampleRateValue
    );
  }

  /**
   * Check if a given key is reserved and warn the user if it is.
   *
   * @param key - The key to check
   */
  #checkReservedKeyAndWarn(key: string): boolean {
    if (ReservedKeys.includes(key)) {
      this.warn(`The key "${key}" is a reserved key and will be dropped.`);
      return true;
    }
    return false;
  }

  /**
   * Get the custom config service, an abstraction used to fetch environment variables.
   */
  private getCustomConfigService(): ConfigServiceInterface | undefined {
    return this.customConfigService;
  }

  /**
   * Get the instance of a service that formats the structure of a
   * log item's keys and values in the desired way.
   */
  private getLogFormatter(): LogFormatter {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: setOptions installs the supplied or default formatter before flushing the constructor's buffered logs.
    return this.logFormatter as LogFormatter;
  }

  /**
   * Get the log level name from the log level number.
   *
   * For example, if the log level is 16, it will return 'WARN'.
   *
   * @param logLevel - The log level to get the name of
   */
  private getLogLevelNameFromNumber(logLevel: number): Uppercase<LogLevel> {
    let found: string | undefined;
    for (const [key, value] of Object.entries(LogLevelThreshold)) {
      if (value === logLevel) {
        found = key;
        break;
      }
    }

    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Logger passes thresholds from LogLevelThreshold, but Object.entries widens the matching key to string.
    return found as Uppercase<LogLevel>;
  }

  /**
   * Get information that will be added in all log item by
   * this Logger instance (different from user-provided persistent attributes).
   */
  #getPowertoolsLogData(): PowertoolsLogData {
    const lambdaContext =
      this.#attributesStore.getLambdaContext() ?? this.#addContextFromStore();
    if (lambdaContext === undefined) {
      return this.powertoolsLogData;
    }

    return { ...this.powertoolsLogData, lambdaContext };
  }

  /**
   * Add a Lambda context built from the `InvokeStore` to the current
   * invocation, when the handler didn't add one.
   *
   * Lambda Web Functions don't pass a context to the code, but the runtime
   * keeps the request and tenant IDs of each request in the `InvokeStore`.
   * This only applies when Powertools keeps invocation state in the store (see
   * `shouldUseInvokeStore()`), so that logs on standard Lambda functions don't
   * change. The function name, version, and memory size come from the
   * environment, where they're set.
   *
   * The context is stored for the rest of the invocation, so that the cold
   * start is evaluated once per invocation, like with
   * {@link Logger.addContext | `addContext()`}.
   */
  #addContextFromStore(): LambdaFunctionContext | undefined {
    if (!shouldUseInvokeStore()) {
      return undefined;
    }
    const store = globalThis.awslambda?.InvokeStore;
    if (store === undefined || !store.hasContext()) {
      return undefined;
    }
    const awsRequestId = store.getRequestId();
    // The store returns '-' when the runtime didn't set a request ID
    if (awsRequestId === '-') {
      return undefined;
    }

    const lambdaContext: LambdaFunctionContext = {
      invokedFunctionArn: '',
      coldStart: this.getColdStart(),
      awsRequestId,
      memoryLimitInMB: getStringFromEnv({
        key: 'AWS_LAMBDA_FUNCTION_MEMORY_SIZE',
        defaultValue: '',
      }),
      functionName: getStringFromEnv({
        key: 'AWS_LAMBDA_FUNCTION_NAME',
        defaultValue: '',
      }),
      functionVersion: getStringFromEnv({
        key: 'AWS_LAMBDA_FUNCTION_VERSION',
        defaultValue: '',
      }),
      tenantId: store.getTenantId(),
    };
    this.#attributesStore.setLambdaContext(lambdaContext);

    return lambdaContext;
  }

  /**
   * Check if a given log level is valid.
   *
   * @param logLevel - The log level to check
   */
  private isValidLogLevel(
    logLevel?: LogLevel | string
  ): logLevel is Uppercase<LogLevel> {
    return typeof logLevel === 'string' && logLevel in LogLevelThreshold;
  }

  /**
   * Check if a given sample rate value is valid.
   *
   * @param sampleRateValue - The sample rate value to check
   */
  private isValidSampleRate(
    sampleRateValue?: number
  ): sampleRateValue is number {
    return (
      typeof sampleRateValue === 'number' &&
      0 <= sampleRateValue &&
      sampleRateValue <= 1
    );
  }

  /**
   * Print a given log with given log level.
   *
   * @param logLevel - The log level
   * @param log - The log item to print
   */
  protected printLog(logLevel: number, log: LogItem): void {
    log.prepareForPrint();

    const consoleMethod =
      logLevel === LogLevelThreshold.CRITICAL
        ? 'error'
        : this.getLogLevelNameFromNumber(logLevel).toLowerCase();

    // biome-ignore lint/nursery/noUnsafeTypeAssertion: After CRITICAL maps to error, printable levels name console methods but toLowerCase returns string.
    this.console[consoleMethod as keyof Omit<LogFunction, 'critical'>](
      JSON.stringify(
        log.getAttributes(),
        this.getJsonReplacer(),
        this.logIndentation
      )
    );
  }

  /**
   * Print or buffer a given log with given log level.
   *
   * @param logLevel - The log level threshold
   * @param input - The log message
   * @param extraInput - The extra input to log
   */
  protected processLogItem(
    logLevel: number,
    input: LogItemMessage,
    extraInput: LogItemExtraInput
  ): void {
    if (
      this.#bufferConfig.enabled &&
      this.#bufferConfig.flushOnErrorLog &&
      logLevel >= LogLevelThreshold.ERROR &&
      logLevel < LogLevelThreshold.SILENT
    ) {
      this.flushBuffer();
    }

    const traceId = getXRayTraceIdFromEnv();
    if (traceId !== undefined && this.shouldBufferLog(traceId, logLevel)) {
      try {
        this.bufferLogItem(
          traceId,
          this.createAndPopulateLogItem(logLevel, input, extraInput),
          logLevel
        );
      } catch (error) {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: Keep the thrown value and its message intact, including for errors from custom formatters.
        const bufferError = error as Error;
        this.printLog(
          LogLevelThreshold.WARN,
          this.createAndPopulateLogItem(
            LogLevelThreshold.WARN,
            `Unable to buffer log: ${bufferError.message}`,
            [bufferError]
          )
        );

        this.printLog(
          logLevel,
          this.createAndPopulateLogItem(logLevel, input, extraInput)
        );
      }

      return;
    }

    if (logLevel >= this.#invocationStore.getLogLevel()) {
      if (this.#isInitialized) {
        this.printLog(
          logLevel,
          this.createAndPopulateLogItem(logLevel, input, extraInput)
        );
      } else {
        this.#initBuffer.push([logLevel, [logLevel, input, extraInput]]);
      }
    }
  }

  /**
   * Initialize the console property as an instance of the internal version of Console() class (PR #748)
   * or as the global node console if the `POWERTOOLS_DEV' env variable is set and has truthy value.
   */
  private setConsole(): void {
    if (isDevMode()) {
      this.console = console;
    } else {
      this.console = new Console({
        stdout: process.stdout,
        stderr: process.stderr,
      });
    }

    /**
     * Patch `console.trace` to avoid printing a stack trace and aligning with AWS Lambda behavior - see #2902
     */
    this.console.trace = (message: string, ...optionalParams: unknown[]) => {
      this.console.log(message, ...optionalParams);
    };
  }

  /**
   * Set the initial Logger log level based on the following order:
   * 1. If a log level is set using AWS Lambda Advanced Logging Controls, it sets it.
   * 2. If a log level is passed to the constructor, it sets it.
   * 3. If a log level is set via custom config service, it sets it.
   * 4. If a log level is set via env variables, it sets it.
   *
   * If none of the above is true, the default log level applies (`INFO`).
   *
   * Log levels are matched regardless of case, wherever they come from.
   *
   * @param logLevel - Log level passed to the constructor
   */
  private setInitialLogLevel(logLevel?: ConstructorOptions['logLevel']): void {
    const constructorLogLevel = logLevel?.toUpperCase();

    if (this.awsLogLevelShortCircuit(constructorLogLevel)) {
      this.#initialLogLevel = this.#invocationStore.getBaseLogLevel();
      return;
    }

    if (this.isValidLogLevel(constructorLogLevel)) {
      this.#invocationStore.setBaseLogLevel(
        LogLevelThreshold[constructorLogLevel]
      );
      this.#initialLogLevel = this.#invocationStore.getBaseLogLevel();

      return;
    }
    const customConfigValue = this.getCustomConfigService()
      ?.getLogLevel()
      ?.toUpperCase();
    if (this.isValidLogLevel(customConfigValue)) {
      this.#invocationStore.setBaseLogLevel(
        LogLevelThreshold[customConfigValue]
      );
      this.#initialLogLevel = this.#invocationStore.getBaseLogLevel();

      return;
    }

    const logLevelVariable = getStringFromEnv({
      key: 'POWERTOOLS_LOG_LEVEL',
      defaultValue: '',
    });
    const logLevelVariableAlias = getStringFromEnv({
      key: 'LOG_LEVEL',
      defaultValue: '',
    });

    const logLevelValue = (
      logLevelVariable || logLevelVariableAlias
    ).toUpperCase();

    if (this.isValidLogLevel(logLevelValue)) {
      this.#invocationStore.setBaseLogLevel(LogLevelThreshold[logLevelValue]);
      this.#initialLogLevel = this.#invocationStore.getBaseLogLevel();
    }
  }

  /**
   * Set the sample rate value with the following priority:
   * 1. Constructor value
   * 2. Custom config service value
   * 3. Environment variable value
   * 4. Default value (zero)
   *
   * @param sampleRateValue - The sample rate value
   */
  private setInitialSampleRate(sampleRateValue?: number): void {
    const constructorValue = sampleRateValue;
    const customConfigValue =
      this.getCustomConfigService()?.getSampleRateValue();
    const sampleRateEnvVariable = getNumberFromEnv({
      key: 'POWERTOOLS_LOGGER_SAMPLE_RATE',
      defaultValue: 0,
    });
    for (const value of [
      constructorValue,
      customConfigValue,
      sampleRateEnvVariable,
    ]) {
      if (this.isValidSampleRate(value)) {
        this.#debugLogSampling.sampleRateValue = value;
        this.powertoolsLogData.sampleRateValue = value;

        if (
          this.#shouldEnableDebugSampling() &&
          this.#invocationStore.getBaseLogLevel() > LogLevelThreshold.TRACE
        ) {
          this.setLogLevel('DEBUG');
          this.debug('Setting log level to DEBUG due to sampling rate');
        }

        break;
      }
    }
  }

  /**
   * If the log event feature is enabled via env variable, it sets a property that tracks whether
   * the event passed to the Lambda function handler should be logged or not.
   */
  private setLogEvent(): void {
    this.logEvent = getBooleanFromEnv({
      key: 'POWERTOOLS_LOGGER_LOG_EVENT',
      defaultValue: false,
    });
  }

  /**
   * Set the log formatter instance, in charge of giving a custom format
   * to the structured logs, and optionally the ordering for keys within logs.
   *
   * @param logFormatter - The log formatter
   * @param logRecordOrder - Optional list of keys to specify order in logs
   */
  private setLogFormatter(
    logFormatter?: ConstructorOptions['logFormatter'],
    logRecordOrder?: ConstructorOptions['logRecordOrder']
  ): void {
    this.logFormatter =
      logFormatter ??
      new PowertoolsLogFormatter({
        logRecordOrder,
      });
  }

  /**
   * If the `POWERTOOLS_DEV` env variable is set,
   * add JSON indentation for pretty printing logs.
   */
  private setLogIndentation(): void {
    if (isDevMode()) {
      this.logIndentation = LogJsonIndent.PRETTY;
    }
  }

  /**
   * Configure the Logger instance settings that will affect the Logger's behaviour
   * and the content of all logs.
   *
   * @param options - Options to configure the Logger instance
   */
  private setOptions(
    options: Omit<ConstructorOptions, 'customConfigService'>
  ): this {
    const {
      logLevel,
      serviceName,
      sampleRateValue,
      logFormatter,
      persistentKeys,
      persistentLogAttributes, // deprecated in favor of persistentKeys
      environment,
      jsonReplacerFn,
      logRecordOrder,
      logBufferOptions,
      correlationIdSearchFn,
    } = options;

    if (
      persistentLogAttributes &&
      Object.keys(persistentLogAttributes).length > 0 &&
      persistentKeys &&
      Object.keys(persistentKeys).length > 0
    ) {
      this.warn(
        'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases'
      );
    }

    // configurations that affect log content
    this.setPowertoolsLogData(
      serviceName,
      environment,
      persistentKeys || persistentLogAttributes
    );

    // configurations that affect Logger behavior
    const lambdaLogLevel = getStringFromEnv({
      key: 'AWS_LAMBDA_LOG_LEVEL',
      defaultValue: '',
    });
    const AlcLogLevel =
      lambdaLogLevel === 'FATAL' ? 'CRITICAL' : lambdaLogLevel;

    if (this.isValidLogLevel(AlcLogLevel)) {
      this.#alcLogLevel = AlcLogLevel;
    }

    this.setLogEvent();
    this.setInitialLogLevel(logLevel);
    this.setInitialSampleRate(sampleRateValue);

    // configurations that affect how logs are printed
    this.setLogFormatter(logFormatter, logRecordOrder);
    this.setConsole();
    this.setLogIndentation();
    this.#jsonReplacerFn = jsonReplacerFn;
    this.#setLogBuffering(logBufferOptions);
    this.#correlationIdSearchFn = correlationIdSearchFn;

    return this;
  }

  /**
   * Add important data to the Logger instance that will affect the content of all logs.
   *
   * @param serviceName - The service name
   * @param environment - The environment
   * @param persistentKeys - The persistent log attributes
   */
  private setPowertoolsLogData(
    serviceName?: ConstructorOptions['serviceName'],
    environment?: ConstructorOptions['environment'],
    persistentKeys?: ConstructorOptions['persistentKeys']
  ): void {
    this.addToPowertoolsLogData({
      awsRegion: getStringFromEnv({
        key: 'AWS_REGION',
        defaultValue: '',
      }),
      environment:
        environment ||
        this.getCustomConfigService()?.getCurrentEnvironment() ||
        getStringFromEnv({
          key: 'ENVIRONMENT',
          defaultValue: '',
        }),
      serviceName:
        serviceName ||
        this.getCustomConfigService()?.getServiceName() ||
        getStringFromEnv({
          key: 'POWERTOOLS_SERVICE_NAME',
          defaultValue: '',
        }) ||
        this.defaultServiceName,
    });
    persistentKeys && this.appendPersistentKeys(persistentKeys);
  }

  /**
   * Configure the buffer settings for the Logger instance.
   *
   * @param options - Options to configure the Logger instance
   */
  #setLogBuffering(options?: ConstructorOptions['logBufferOptions']) {
    if (options === undefined) {
      return;
    }
    // `enabled` is a boolean, so we set it to true if it's not explicitly set to false
    this.#bufferConfig.enabled = options?.enabled !== false;
    // if `enabled` is false, we don't need to set any other options
    if (this.#bufferConfig.enabled === false) return;

    if (options?.maxBytes !== undefined) {
      this.#bufferConfig.maxBytes = options.maxBytes;
    }
    this.#invocationStore.configureBuffer(this.#bufferConfig.maxBytes);

    if (options?.flushOnErrorLog === false) {
      this.#bufferConfig.flushOnErrorLog = false;
    }

    const bufferAtLogLevel = options?.bufferAtVerbosity?.toUpperCase();
    if (this.isValidLogLevel(bufferAtLogLevel)) {
      this.#bufferConfig.bufferAtVerbosity =
        LogLevelThreshold[bufferAtLogLevel];
    }

    if (
      this.#alcLogLevel !== undefined &&
      LogLevelThreshold[this.#alcLogLevel] >
        this.#bufferConfig.bufferAtVerbosity
    ) {
      this.#warnOnce(
        'Advanced Loggging Controls (ALC) Log Level is less verbose than Log Buffering Log Level. Buffered logs will be filtered by ALC'
      );
    }
  }

  /**
   * Add a log to the buffer.
   *
   * @param xrayTraceId - `_X_AMZN_TRACE_ID` of the request
   * @param log - Log to be buffered
   * @param logLevel - The level of log to be buffered
   */
  protected bufferLogItem(
    xrayTraceId: string,
    log: LogItem,
    logLevel: number
  ): void {
    log.prepareForPrint();
    this.#invocationStore.add(
      xrayTraceId,
      JSON.stringify(
        log.getAttributes(),
        this.getJsonReplacer(),
        this.logIndentation
      ),
      logLevel
    );
  }

  /**
   * Flush all logs in the request buffer.
   *
   * This is called automatically when you use the {@link injectLambdaContext | `@logger.injectLambdaContext()`} decorator and
   * your function throws an error.
   */
  public flushBuffer(): void {
    if (this.#bufferConfig.enabled === false) {
      return;
    }
    const traceId = getXRayTraceIdFromEnv();
    if (traceId === undefined) {
      return;
    }

    const buffer = this.#invocationStore.get(traceId);
    if (buffer === undefined) {
      return;
    }

    for (const item of buffer) {
      const consoleMethod = this.getLogLevelNameFromNumber(
        item.logLevel
      ).toLowerCase();
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: Buffered levels correspond to console methods, but toLowerCase returns string.
      this.console[consoleMethod as keyof Omit<LogFunction, 'critical'>](
        item.value
      );
    }
    if (buffer.hasEvictedLog) {
      this.printLog(
        LogLevelThreshold.WARN,
        this.createAndPopulateLogItem(
          LogLevelThreshold.WARN,
          'Some logs are not displayed because they were evicted from the buffer. Increase buffer size to store more logs in the buffer',
          []
        )
      );
    }

    if (
      this.#alcLogLevel !== undefined &&
      LogLevelThreshold[this.#alcLogLevel] >
        this.#bufferConfig.bufferAtVerbosity
    ) {
      this.#warnOnce(
        'Advanced Loggging Controls (ALC) Log Level is less verbose than Log Buffering Log Level. Some logs might be missing.'
      );
    }

    this.#invocationStore.delete(traceId);
  }

  /**
   * Empties the buffer for the current request.
   *
   * When invocations run sequentially, the whole buffer is emptied, so that
   * logs buffered by an earlier request are not kept in memory, like Python's
   * `clear_buffer()` does. Under concurrency only the logs of the current
   * invocation are dropped.
   */
  public clearBuffer(): void {
    if (this.#bufferConfig.enabled === false) {
      return;
    }
    const traceId = getXRayTraceIdFromEnv();
    if (traceId === undefined) {
      return;
    }
    this.#invocationStore.clear(traceId);
  }

  /**
   * Test if the log meets the criteria to be buffered.
   *
   * @param traceId - `_X_AMZN_TRACE_ID` of the request
   * @param logLevel - The level of the log being considered
   */
  protected shouldBufferLog(
    traceId: string | undefined,
    logLevel: number
  ): boolean {
    return (
      this.#bufferConfig.enabled &&
      traceId !== undefined &&
      logLevel <= this.#bufferConfig.bufferAtVerbosity
    );
  }

  /**
   * Set the correlation ID for the log item.
   *
   * This method can be used to set the correlation ID for the log item or to search for the correlation ID in the event.
   *
   * When searching the event, a correlation ID of `null` or `undefined` - i.e. the
   * event carries none - removes the one of a previous invocation instead of
   * keeping it, while any other value, including `0` and `false`, is set.
   *
   * @example
   * ```typescript
   * import { Logger } from '@aws-lambda-powertools/logger';
   *
   * const logger = new Logger();
   * logger.setCorrelationId('my-correlation-id'); // sets the correlation ID directly with the first argument as value
   * ```
   *
   * @example
   * ```typescript
   * import { Logger } from '@aws-lambda-powertools/logger';
   * import { search } from '@aws-lambda-powertools/logger/correlationId';
   *
   * const logger = new Logger({ correlationIdSearchFn: search });
   * logger.setCorrelationId(event, 'requestContext.requestId'); // sets the correlation ID from the event using JMSPath expression
   * ```
   *
   * @param value - The value to set as the correlation ID or the event to search for the correlation ID
   * @param correlationIdPath - Optional JMESPath expression to extract the correlation ID for the payload
   */
  public setCorrelationId(value: unknown, correlationIdPath?: string): void {
    if (typeof correlationIdPath === 'string') {
      if (!this.#correlationIdSearchFn) {
        this.#warnOnce(
          'correlationIdPath is set but no search function was provided. The correlation ID will not be added to the log attributes.'
        );
        return;
      }
      const correlationId = this.#correlationIdSearchFn(
        correlationIdPath,
        value
      );
      if (isNullOrUndefined(correlationId)) {
        this.removeKeys(['correlation_id']);
      } else {
        this.appendKeys({ correlation_id: correlationId });
      }
      return;
    }

    // If no correlationIdPath is provided, set the correlation ID directly
    this.appendKeys({ correlation_id: value });
  }

  /**
   * Get the correlation ID from the log attributes.
   */
  public getCorrelationId(): unknown {
    return this.#attributesStore.getTemporaryAttributes().correlation_id;
  }
}

export { Logger };
