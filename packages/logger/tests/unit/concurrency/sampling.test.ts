import { randomInt } from 'node:crypto';
import { InvokeStore } from '@aws/lambda-invoke-store';
import { sequence } from '@aws-lambda-powertools/testing-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SamplingBuckets } from '../../../src/constants.js';
import { Logger } from '../../../src/index.js';

vi.mock('node:crypto', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:crypto')>();
  return { ...mod, randomInt: vi.fn(mod.randomInt) };
});

const mockRandomInt =
  vi.mocked<(min: number, max: number) => number>(randomInt);

const XRAY_TRACE_ID_KEY = Symbol.for('_AWS_LAMBDA_X_RAY_TRACE_ID');

describe('Debug sampling concurrent invocation isolation', () => {
  beforeEach(() => {
    InvokeStore._testing?.reset();
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    vi.stubEnv('AWS_LAMBDA_MAX_CONCURRENCY', '10');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('InvokeStore error handling', () => {
    beforeEach(() => {
      vi.stubGlobal('awslambda', undefined);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('throws when reading the log level with InvokeStore unavailable', () => {
      // Prepare
      const logger = new Logger({ logLevel: 'INFO' });

      // Act & Assess
      expect(() => logger.level).toThrow('InvokeStore is not available');
    });

    it('throws when setting the log level with InvokeStore unavailable', () => {
      // Prepare
      const logger = new Logger({ logLevel: 'INFO' });

      // Act & Assess
      expect(() => {
        logger.setLogLevel('DEBUG');
      }).toThrow('InvokeStore is not available');
    });
  });

  it('sets the instance log level when called outside an invocation context', async () => {
    // Prepare
    await InvokeStore.getInstanceAsync();
    const logger = new Logger({ logLevel: 'INFO' });

    // Act
    logger.setLogLevel('WARN');

    // Assess
    expect(logger.getLevelName()).toBe('WARN');
  });

  it('applies the debug sampling decision only to the invocation that was sampled', async () => {
    // Prepare
    // Rolls: constructor -> not sampled (INFO); invocation A's refresh ->
    // sampled in (DEBUG); invocation B's refresh -> not sampled (INFO)
    mockRandomInt
      .mockReturnValueOnce(SamplingBuckets - 1)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(SamplingBuckets - 1);
    await InvokeStore.getInstanceAsync();
    const logger = new Logger({ logLevel: 'INFO', sampleRateValue: 0.5 });
    // Cold-start invocation: the first refresh keeps the constructor decision
    logger.refreshSampleRateCalculation();

    // Act
    // Warm invocation A is sampled in by its refresh and logs, invocation B's
    // refresh re-rolls and is NOT sampled, then A logs again
    await sequence(
      {
        sideEffects: [
          () => {
            logger.refreshSampleRateCalculation();
            logger.debug('A sampled debug log 1');
          },
          () => {}, // Wait for inv2 to refresh
          () => {
            logger.debug('A sampled debug log 2');
          },
        ],
        return: () => {},
        context: {
          [XRAY_TRACE_ID_KEY]: '1-aaaaaaaa-111111111111111111111111',
        },
      },
      {
        sideEffects: [
          () => {}, // Wait for inv1 to refresh
          () => {
            logger.refreshSampleRateCalculation();
            logger.debug('B unsampled debug log');
          },
          () => {},
        ],
        return: () => {},
        context: {
          [XRAY_TRACE_ID_KEY]: '1-bbbbbbbb-222222222222222222222222',
        },
      },
      { useInvokeStore: true }
    );

    // Assess
    expect(console.debug).toHaveLogged(
      expect.objectContaining({ message: 'A sampled debug log 1' })
    );
    expect(console.debug).toHaveLogged(
      expect.objectContaining({ message: 'A sampled debug log 2' })
    );
    expect(console.debug).not.toHaveLogged(
      expect.objectContaining({ message: 'B unsampled debug log' })
    );
  });

  it('keeps the invocation-scoped log level from leaking into later invocations', async () => {
    // Prepare
    await InvokeStore.getInstanceAsync();
    const logger = new Logger({ logLevel: 'INFO' });

    // Act
    // An invocation raises its own verbosity, then a later invocation logs
    await sequence(
      {
        sideEffects: [
          () => {
            logger.setLogLevel('DEBUG');
            logger.debug('debug log from the invocation that opted in');
          },
        ],
        return: () => {},
        context: {
          [XRAY_TRACE_ID_KEY]: '1-aaaaaaaa-111111111111111111111111',
        },
      },
      {
        sideEffects: [
          () => {
            logger.debug('debug log from a later invocation');
          },
        ],
        return: () => {},
        context: {
          [XRAY_TRACE_ID_KEY]: '1-bbbbbbbb-222222222222222222222222',
        },
      },
      { useInvokeStore: true }
    );

    // Assess
    expect(console.debug).toHaveLogged(
      expect.objectContaining({
        message: 'debug log from the invocation that opted in',
      })
    );
    expect(console.debug).not.toHaveLogged(
      expect.objectContaining({ message: 'debug log from a later invocation' })
    );
  });

  it('goes back to the log level set outside an invocation context when the sampling decision is refreshed', async () => {
    // Prepare
    await InvokeStore.getInstanceAsync();
    const logger = new Logger({ logLevel: 'INFO' });
    logger.setLogLevel('WARN');
    let logLevel: string | undefined;

    // Act
    // An invocation raises its own verbosity before the first refresh, then a
    // later invocation refreshes the sampling decision
    await sequence(
      {
        sideEffects: [
          () => {
            logger.setLogLevel('DEBUG');
            logger.refreshSampleRateCalculation();
          },
        ],
        return: () => {},
        context: {
          [XRAY_TRACE_ID_KEY]: '1-aaaaaaaa-111111111111111111111111',
        },
      },
      {
        sideEffects: [
          () => {
            logger.refreshSampleRateCalculation();
            logLevel = logger.getLevelName();
          },
        ],
        return: () => {},
        context: {
          [XRAY_TRACE_ID_KEY]: '1-bbbbbbbb-222222222222222222222222',
        },
      },
      { useInvokeStore: true }
    );

    // Assess
    expect(logLevel).toBe('WARN');
  });

  it('keeps each invocation log level isolated when two invocations overlap', async () => {
    // Prepare
    const logger = new Logger({ logLevel: 'INFO' });

    // Act
    // Invocation A raises its level to DEBUG, then invocation B sets its own
    // level to ERROR and logs, then A logs
    await sequence(
      {
        sideEffects: [
          () => {
            logger.setLogLevel('DEBUG');
          },
          () => {}, // Wait for inv2 to set its own level
          () => {
            logger.debug('A debug after B changed its own level');
          },
        ],
        return: () => {},
      },
      {
        sideEffects: [
          () => {}, // Wait for inv1 to set its level
          () => {
            logger.setLogLevel('ERROR');
            logger.debug('B debug that should be suppressed');
          },
          () => {},
        ],
        return: () => {},
      },
      { useInvokeStore: true }
    );

    // Assess
    // A stays at DEBUG even though B set ERROR in between...
    expect(console.debug).toHaveLogged(
      expect.objectContaining({
        message: 'A debug after B changed its own level',
      })
    );
    // ...and B's debug is suppressed by its own ERROR level
    expect(console.debug).not.toHaveLogged(
      expect.objectContaining({ message: 'B debug that should be suppressed' })
    );
  });
});
