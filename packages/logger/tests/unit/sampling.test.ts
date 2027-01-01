import { randomInt } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SamplingBuckets } from '../../src/constants.js';
import { Logger, LogLevel, LogLevelThreshold } from '../../src/index.js';

vi.mock('node:crypto', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:crypto')>();
  return { ...mod, randomInt: vi.fn(mod.randomInt) };
});

const mockRandomInt =
  vi.mocked<(min: number, max: number) => number>(randomInt);

describe('Log sampling', () => {
  beforeEach(() => {
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    mockRandomInt.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('informs the customer that sample rate is setting the level to DEBUG', () => {
    // Act
    new Logger({ sampleRateValue: 1, logLevel: LogLevel.CRITICAL });

    // Assess
    expect(console.debug).toHaveBeenCalledTimes(1);
    expect(console.debug).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Setting log level to DEBUG due to sampling rate',
      })
    );
  });

  it('changes the log level to DEBUG log sampling is configured via constructor', () => {
    // Act
    const logger: Logger = new Logger({
      logLevel: LogLevel.ERROR,
      sampleRateValue: 1,
    });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.DEBUG);
  });

  it('changes the log level to debug log sampling is configured via env variable', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOGGER_SAMPLE_RATE', '1');

    // Act
    const logger: Logger = new Logger({
      logLevel: LogLevel.ERROR,
    });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.DEBUG);
  });

  it("doesn't change the log level when sample rate is 0", () => {
    // Prepare & Act
    const logger: Logger = new Logger({
      logLevel: LogLevel.ERROR,
      sampleRateValue: 0,
    });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.ERROR);
  });

  it('prioritizes and uses the sample rate specified in the constructor', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_LOGGER_SAMPLE_RATE', '0.5');

    // Act
    const logger: Logger = new Logger({
      sampleRateValue: 1,
    });

    // Assess
    expect(logger.level).toBe(LogLevelThreshold.DEBUG);
  });

  it.each([
    {
      options: {
        sampleRateValue: 42,
      },
      type: 'constructor',
    },
    {
      options: {},
      type: 'env variable',
    },
  ])('ignores invalid sample rate values via $type', ({ options, type }) => {
    // Prepare
    if (type === 'env variable') {
      vi.stubEnv('POWERTOOLS_LOGGER_SAMPLE_RATE', '42');
    }

    // Act
    const logger: Logger = new Logger({
      logLevel: LogLevel.INFO,
      ...options,
    });

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
  });

  it('ignores a negative sample rate', () => {
    // Prepare
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: -1,
    });

    // Act
    logger.info('Hello, world!');

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({ sampling_rate: 0 })
    );
  });

  it('refreshes and applies log sampling', () => {
    // Prepare
    const logger = new Logger({
      logLevel: LogLevel.ERROR,
      sampleRateValue: 0.1, // 10% probability
    });

    let logLevelChangedToDebug = 0;
    const numOfIterations = 1000;
    const minExpected = numOfIterations * 0.05; // Min expected based on 5% probability
    const maxExpected = numOfIterations * 0.15; // Max expected based on 15% probability

    // Act
    for (let i = 0; i < numOfIterations; i++) {
      logger.refreshSampleRateCalculation();
      if (logger.getLevelName() === LogLevel.DEBUG) {
        logLevelChangedToDebug++;
      }
    }

    // Assess
    expect(logLevelChangedToDebug).toBeGreaterThanOrEqual(minExpected);
    expect(logLevelChangedToDebug).toBeLessThanOrEqual(maxExpected);
  });

  it('propagates the sample rate to child loggers', () => {
    // Prepare
    const logger = new Logger({
      sampleRateValue: 0.5,
    });
    const childLogger = logger.createChild();

    // Act
    childLogger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({ sampling_rate: 0.5 })
    );
  });

  it('follows the sampling decision of the parent in child loggers', () => {
    // Prepare
    mockRandomInt
      .mockReturnValueOnce(SamplingBuckets - 1) // parent initialization
      .mockReturnValueOnce(0); // second refresh of the child
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 0.5,
    });

    // Act
    const childLogger = logger.createChild();
    const logLevels = [1, 2].map(() => {
      childLogger.refreshSampleRateCalculation();
      return childLogger.getLevelName();
    });

    // Assess
    expect(logLevels).toEqual([LogLevel.INFO, LogLevel.DEBUG]);
  });

  it('goes back to the initial log level of the parent in child loggers created while the parent is sampled', () => {
    // Prepare
    mockRandomInt
      .mockReturnValueOnce(0) // parent initialization
      .mockReturnValueOnce(SamplingBuckets - 1); // second refresh of the child
    const logger = new Logger({
      logLevel: LogLevel.WARN,
      sampleRateValue: 0.5,
    });

    // Act
    const childLogger = logger.createChild();
    const logLevels = [1, 2].map(() => {
      childLogger.refreshSampleRateCalculation();
      return childLogger.getLevelName();
    });

    // Assess
    expect(logLevels).toEqual([LogLevel.DEBUG, LogLevel.WARN]);
  });

  it('uses the sample rate set for a child logger', () => {
    // Prepare
    const logger = new Logger({ logLevel: LogLevel.INFO, sampleRateValue: 0 });

    // Act
    const childLogger = logger.createChild({ sampleRateValue: 1 });
    childLogger.info('Hello, world!');

    // Assess
    expect(childLogger.getLevelName()).toBe(LogLevel.DEBUG);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({ sampling_rate: 1 })
    );
  });

  it('keeps the log level set for a child logger when the parent is sampled', () => {
    // Prepare
    mockRandomInt
      .mockReturnValueOnce(0) // parent initialization
      .mockReturnValueOnce(SamplingBuckets - 1); // second refresh of the child
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 0.5,
    });

    // Act
    const childLogger = logger.createChild({ logLevel: LogLevel.ERROR });
    const logLevels = [1, 2].map(() => {
      childLogger.refreshSampleRateCalculation();
      return childLogger.getLevelName();
    });

    // Assess
    expect(logLevels).toEqual([LogLevel.ERROR, LogLevel.ERROR]);
  });

  it('samples the invocation when the drawn bucket falls below the sample rate', () => {
    // Prepare
    mockRandomInt.mockReturnValue(2);

    // Act
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 3 / SamplingBuckets,
    });

    // Assess
    expect(randomInt).toHaveBeenCalledWith(0, SamplingBuckets);
    expect(logger.getLevelName()).toBe(LogLevel.DEBUG);
  });

  it('does not sample the invocation when the drawn bucket equals the sample rate', () => {
    // Prepare
    mockRandomInt.mockReturnValue(3);

    // Act
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 3 / SamplingBuckets,
    });

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
  });

  it('samples every invocation when the sample rate is 1', () => {
    // Prepare
    mockRandomInt.mockReturnValue(SamplingBuckets - 1);

    // Act
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 1,
    });

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.DEBUG);
  });

  it('does not draw a bucket when the sample rate is 0', () => {
    // Act
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 0,
    });

    // Assess
    expect(randomInt).not.toHaveBeenCalled();
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
  });

  it('keeps the TRACE log level when the invocation is sampled at initialization', () => {
    // Act
    const logger = new Logger({
      logLevel: LogLevel.TRACE,
      sampleRateValue: 1,
    });

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.TRACE);
  });

  it('keeps the TRACE log level when the invocation is sampled on refresh', () => {
    // Prepare
    const logger = new Logger({
      logLevel: LogLevel.TRACE,
      sampleRateValue: 1,
    });

    // Act
    logger.refreshSampleRateCalculation();
    logger.refreshSampleRateCalculation();

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.TRACE);
  });

  it('goes back to the log level set before the first invocation when an invocation is not sampled', () => {
    // Prepare
    mockRandomInt
      .mockReturnValueOnce(SamplingBuckets - 1) // initialization
      .mockReturnValueOnce(0) // second invocation
      .mockReturnValueOnce(SamplingBuckets - 1); // third invocation
    const logger = new Logger({
      logLevel: LogLevel.INFO,
      sampleRateValue: 0.5,
    });
    logger.setLogLevel(LogLevel.ERROR);

    // Act
    const logLevels = [1, 2, 3].map(() => {
      logger.refreshSampleRateCalculation();
      return logger.getLevelName();
    });

    // Assess
    expect(logLevels).toEqual([LogLevel.ERROR, LogLevel.DEBUG, LogLevel.ERROR]);
  });

  it('goes back to the initial log level after the first invocation was sampled', () => {
    // Prepare
    mockRandomInt
      .mockReturnValueOnce(0) // initialization
      .mockReturnValueOnce(SamplingBuckets - 1); // second invocation
    const logger = new Logger({
      logLevel: LogLevel.WARN,
      sampleRateValue: 0.5,
    });

    // Act
    const logLevels = [1, 2].map(() => {
      logger.refreshSampleRateCalculation();
      return logger.getLevelName();
    });

    // Assess
    expect(logLevels).toEqual([LogLevel.DEBUG, LogLevel.WARN]);
  });

  it('resets the log level set during an invocation at the start of the next one', () => {
    // Prepare
    const logger = new Logger({ logLevel: LogLevel.INFO });
    logger.refreshSampleRateCalculation();
    logger.setLogLevel(LogLevel.DEBUG);

    // Act
    logger.refreshSampleRateCalculation();

    // Assess
    expect(logger.getLevelName()).toBe(LogLevel.INFO);
  });
});
