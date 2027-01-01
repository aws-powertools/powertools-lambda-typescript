import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogLevel, LogLevelThreshold } from '../../src/constants.js';
import { Logger } from '../../src/Logger.js';
import type { ConfigServiceInterface } from '../../src/types/ConfigServiceInterface.js';
import type { LogLevel as LogLevelType } from '../../src/types/Logger.js';

const levelMethods = {
  TRACE: { logger: 'trace', console: 'log' },
  DEBUG: { logger: 'debug', console: 'debug' },
  INFO: { logger: 'info', console: 'info' },
  WARN: { logger: 'warn', console: 'warn' },
  ERROR: { logger: 'error', console: 'error' },
  CRITICAL: { logger: 'critical', console: 'error' },
} as const;

describe('Log levels', () => {
  beforeEach(() => {
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sets the correct log level when initialized with a log level', () => {
    // Act
    const logger = new Logger({ logLevel: LogLevel.WARN });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.WARN);
    expect(logger.getLevelName()).toBe(LogLevel.WARN);
  });

  it('defaults to INFO log level when initialized without a log level', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);

    // Act
    const logger = new Logger();

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.INFO);
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
  });

  it('defaults to INFO log level when initialized with an invalid log level', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);

    // Act
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Deliberately pass an invalid level to test the constructor's fallback to INFO.
    const logger = new Logger({ logLevel: 'INVALID' as LogLevelType });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.INFO);
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
  });

  it('sets the correct log level when calling setLogLevel()', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.setLogLevel(LogLevel.ERROR);

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.ERROR);
    expect(logger.getLevelName()).toBe(LogLevel.ERROR);
  });

  it.each([
    { logLevel: 'trace', expected: LogLevel.TRACE },
    { logLevel: 'debug', expected: LogLevel.DEBUG },
    { logLevel: 'info', expected: LogLevel.INFO },
    { logLevel: 'warn', expected: LogLevel.WARN },
    { logLevel: 'error', expected: LogLevel.ERROR },
    { logLevel: 'critical', expected: LogLevel.CRITICAL },
    { logLevel: 'silent', expected: LogLevel.SILENT },
  ] as const)(
    'sets the correct log level when calling setLogLevel() with $logLevel in lower case',
    ({ logLevel, expected }) => {
      // Prepare
      const logger = new Logger();

      // Act
      logger.setLogLevel(logLevel);

      // Assess
      expect(logger.level).toBe(LogLevelThreshold[expected]);
      expect(logger.getLevelName()).toBe(expected);
    }
  );

  it.each([{ logLevel: 'INVALID' }, { logLevel: undefined }])(
    'throws when trying to set $logLevel as log level via setLogLevel()',
    ({ logLevel }) => {
      // Prepare
      const logger = new Logger();

      // Act & Assess
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: Deliberately pass an invalid level to test the setter's runtime validation.
      expect(() => logger.setLogLevel(logLevel as LogLevelType)).toThrow(
        `Invalid log level: ${logLevel}`
      );
    }
  );

  it('sets the correct log level when setting the POWERTOOLS_LOG_LEVEL environment variable', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOG_LEVEL', LogLevel.CRITICAL);

    // Act
    const logger = new Logger();

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.CRITICAL);
    expect(logger.getLevelName()).toBe(LogLevel.CRITICAL);
  });

  it.each([{ variable: 'POWERTOOLS_LOG_LEVEL' }, { variable: 'LOG_LEVEL' }])(
    'sets the correct log level when $variable is set to a lowercase log level',
    ({ variable }) => {
      // Prepare
      vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);
      vi.stubEnv('LOG_LEVEL', undefined);
      vi.stubEnv(variable, 'debug');

      // Act
      const logger = new Logger();

      // Assess
      expect(logger.level).toBe(LogLevelThreshold.DEBUG);
      expect(logger.getLevelName()).toBe(LogLevel.DEBUG);
    }
  );

  it('sets the correct log level when only LOG_LEVEL is set', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);
    vi.stubEnv('LOG_LEVEL', LogLevel.ERROR);

    // Act
    const logger = new Logger();

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.ERROR);
    expect(logger.getLevelName()).toBe(LogLevel.ERROR);
  });

  it('sets the log level to CRITICAL when AWS_LAMBDA_LOG_LEVEL is FATAL', () => {
    // Prepare
    vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'FATAL');

    // Act
    const logger = new Logger();

    // Assess
    expect(logger.getLevelName()).toBe('CRITICAL');
  });

  it('sets the correct log level when using a custom config service', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);
    const customConfigService: ConfigServiceInterface = {
      get: vi.fn(),
      getAwsLogLevel: vi.fn(),
      getCurrentEnvironment: vi.fn(),
      getLogEvent: vi.fn(),
      getLogLevel: () => LogLevel.WARN,
      getSampleRateValue: vi.fn(),
      getServiceName: vi.fn(),
      getXrayTraceId: vi.fn(),
      getXrayTraceSampled: vi.fn(),
      isDevMode: vi.fn(),
      isValueTrue: vi.fn(),
    };

    // Act
    const logger = new Logger({ customConfigService });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.WARN);
    expect(logger.getLevelName()).toBe(LogLevel.WARN);
  });

  it.each([
    { level: LogLevel.TRACE },
    { level: LogLevel.DEBUG },
    { level: LogLevel.INFO },
    { level: LogLevel.WARN },
    { level: LogLevel.ERROR },
    { level: LogLevel.CRITICAL },
  ])('logs at the correct level when calling $level()', ({ level }) => {
    // Prepare
    const { logger: loggerMethod, console: consoleMethod } =
      levelMethods[level];
    const logger = new Logger({ logLevel: level });

    // Act
    logger[loggerMethod]('foo');

    // Assess
    expect(console[consoleMethod]).toHaveBeenCalledTimes(1);
    expect(console[consoleMethod]).toHaveLogged(
      expect.objectContaining({ level: level })
    );
  });

  it.each([
    { level: LogLevel.DEBUG, moreVerboseLevel: LogLevel.TRACE },
    { level: LogLevel.INFO, moreVerboseLevel: LogLevel.DEBUG },
    { level: LogLevel.WARN, moreVerboseLevel: LogLevel.INFO },
    { level: LogLevel.ERROR, moreVerboseLevel: LogLevel.WARN },
    { level: LogLevel.CRITICAL, moreVerboseLevel: LogLevel.ERROR },
  ])(
    "doesn't log when calling a level more verbose than the current log level ($level vs $moreVerboseLevel)",
    ({ level, moreVerboseLevel }) => {
      // Prepare
      const { logger: loggerMethod, console: consoleMethod } =
        levelMethods[moreVerboseLevel];
      const logger = new Logger({ logLevel: level });

      // Act
      logger[loggerMethod]('foo');

      // Assess
      expect(console[consoleMethod]).not.toHaveBeenCalled();
    }
  );

  it.each([
    { level: LogLevel.TRACE, lessVerboseLevel: LogLevel.DEBUG },
    { level: LogLevel.DEBUG, lessVerboseLevel: LogLevel.INFO },
    { level: LogLevel.INFO, lessVerboseLevel: LogLevel.WARN },
    { level: LogLevel.WARN, lessVerboseLevel: LogLevel.ERROR },
    { level: LogLevel.ERROR, lessVerboseLevel: LogLevel.CRITICAL },
  ])(
    'logs when calling a level less verbose than the current log level ($level vs $lessVerboseLevel)',
    ({ level, lessVerboseLevel }) => {
      // Prepare
      const { logger: loggerMethod, console: consoleMethod } =
        levelMethods[lessVerboseLevel];
      const logger = new Logger({ logLevel: level });

      // Act
      logger[loggerMethod]('foo');

      // Assess
      expect(console[consoleMethod]).toHaveBeenCalledTimes(1);
    }
  );

  it.each([{ logLevel: 'WARN' }, { logLevel: 'warn' }] as const)(
    'emits a warning and falls back to the ALC level when trying to set a more verbose log level ($logLevel) than the one set in ALC',
    ({ logLevel }) => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', LogLevel.ERROR);
      vi.stubEnv('LOG_LEVEL', undefined);
      vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);
      const logger = new Logger();
      const warningSpy = vi.spyOn(logger, 'warn');

      // Act
      logger.setLogLevel(logLevel);

      // Assess
      expect(logger.level).toBe(LogLevelThreshold.ERROR);
      expect(logger.getLevelName()).toBe(LogLevel.ERROR);
      expect(warningSpy).toHaveBeenCalledTimes(1);
      expect(warningSpy).toHaveBeenCalledWith(
        'Current log level (WARN) does not match AWS Lambda Advanced Logging Controls minimum log level (ERROR). This can lead to data loss, consider adjusting them.'
      );
    }
  );

  it('emits a warning and falls back to the ALC level when trying to init the logger with a more verbose log level than the one set in ALC', () => {
    // Prepare
    vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', LogLevel.INFO);
    vi.stubEnv('LOG_LEVEL', undefined);
    vi.stubEnv('POWERTOOLS_LOG_LEVEL', undefined);
    const warningSpy = vi.spyOn(console, 'warn');

    // Act
    const logger = new Logger({ logLevel: LogLevel.DEBUG });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.INFO);
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
    expect(warningSpy).toHaveBeenCalledTimes(1);
    expect(warningSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        'Current log level (DEBUG) does not match AWS Lambda Advanced Logging Controls minimum log level (INFO). This can lead to data loss, consider adjusting them.'
      )
    );
  });

  it('propagates the log level to child loggers', () => {
    // Prepare
    const parentLogger = new Logger({ logLevel: LogLevel.WARN });
    const childLogger = parentLogger.createChild();

    // Act & Assess
    expect(childLogger.level).toBe(LogLevelThreshold.WARN);
  });
});
