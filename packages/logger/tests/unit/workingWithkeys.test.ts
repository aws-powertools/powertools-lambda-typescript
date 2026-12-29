import context from '@aws-lambda-powertools/testing-utils/context';
import middy from '@middy/core';
import type { Context } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '../../src/Logger.js';
import { injectLambdaContext } from '../../src/middleware/middy.js';
import type { ConstructorOptions } from '../../src/types/Logger.js';

describe('Working with keys', () => {
  beforeEach(() => {
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    {
      inputs: ['Hello, world!', { extra: 'parameter' }],
      expected: {
        message: 'Hello, world!',
        extra: 'parameter',
      },
      info: 'adds the message and extra keys',
    },
    {
      inputs: ['Hello, world!', { parameterOne: 'foo' }, 'bar'],
      expected: {
        message: 'Hello, world!',
        parameterOne: 'foo',
        extra: 'bar',
      },
      info: 'adds the message and multiple extra keys',
    },
    {
      inputs: [
        {
          message: 'Hello, world!',
          extra: 'parameter',
        },
      ],
      expected: {
        message: 'Hello, world!',
        extra: 'parameter',
      },
      info: 'adds the message and extra keys as an object',
    },
    {
      inputs: ['Hello, world!', new Error('Something happened!')],
      expected: {
        message: 'Hello, world!',
        error: {
          location: expect.any(String),
          message: 'Something happened!',
          name: 'Error',
          stack: expect.any(Array),
        },
      },
      info: 'adds the message and error',
    },
    {
      inputs: [
        'Hello, world!',
        { myCustomErrorKey: new Error('Something happened!') },
      ],
      expected: {
        message: 'Hello, world!',
        myCustomErrorKey: {
          location: expect.any(String),
          message: 'Something happened!',
          name: 'Error',
          stack: expect.any(Array),
        },
      },
      info: 'adds the message and custom error',
    },
    {
      inputs: [
        'Hello, world!',
        {
          extra: {
            value: 'CUSTOM',
            nested: {
              bool: true,
              str: 'string value',
              num: 42,
              err: new Error('Arbitrary object error'),
            },
          },
        },
      ],
      expected: {
        message: 'Hello, world!',
        extra: {
          value: 'CUSTOM',
          nested: {
            bool: true,
            str: 'string value',
            num: 42,
            err: {
              location: expect.any(String),
              message: 'Arbitrary object error',
              name: 'Error',
              stack: expect.any(Array),
            },
          },
        },
      },
      info: 'adds the message and nested object',
    },
  ])('it $info when logging data', ({ inputs, expected }) => {
    // Prepare
    const logger = new Logger();

    // Act
    // @ts-expect-error - we are testing the method dynamically
    logger.info(...inputs);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(1, expect.objectContaining(expected));
  });

  it('adds the temporary keys to log messages', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      foo: 'bar',
    });
    logger.info('Hello, world!');
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
  });

  it('overrides temporary keys when the same key is added', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      foo: 'bar',
    });
    logger.info('Hello, world!');
    logger.appendKeys({
      foo: 'baz',
    });
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'baz',
      })
    );
  });

  it('merges temporary keys with object values when the same key is added', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      foo: { key1: 'bar' },
    });
    logger.info('Hello, world!');
    logger.appendKeys({
      foo: { key2: 'baz' },
    });
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: { key1: 'bar' },
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: { key1: 'bar', key2: 'baz' },
      })
    );
  });

  it('adds the temporary keys and clears them when calling resetKeys()', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      foo: 'bar',
    });
    logger.info('Hello, world!');
    logger.resetKeys();
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.not.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('adds persistent keys to log messages', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendPersistentKeys({
      foo: 'bar',
    });
    logger.resetKeys();
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
  });

  it('adds the persistent keys via constructor', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
  });

  it('overrides persistent keys when the same key is added', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    logger.appendPersistentKeys({
      foo: 'baz',
    });
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'baz',
      })
    );
  });

  it('merges persistent keys with object values when the same key is added', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: { key1: 'bar' },
      },
    });

    // Act
    logger.appendPersistentKeys({
      foo: { key2: 'baz' },
    });
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: { key1: 'bar', key2: 'baz' },
      })
    );
  });

  it('overrides temporary keys when the same key is added as persistent key', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      foo: 'bar',
    });
    logger.appendPersistentKeys({
      foo: 'baz',
    });
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'baz',
      })
    );
  });

  it('preserves previously overridden persistent keys when the same key is added as temporary key', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    logger.appendKeys({
      foo: 'baz',
    });
    logger.resetKeys();
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: 'bar',
      })
    );
  });

  it('handles gracefully the removal of non-existing keys', () => {
    // Prepare
    const logger = new Logger();

    // Act & Assess
    expect(() => logger.removeKeys(['foo'])).not.toThrow();
  });

  it('removes a temporary key from log messages', () => {
    // Prepare
    const logger = new Logger();
    logger.appendKeys({
      foo: 'bar',
    });

    // Act
    logger.removeKeys(['foo']);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('restores the persistent key after removing it as temporary key', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    logger.appendKeys({
      foo: 'baz',
    });
    logger.removeKeys(['foo']);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('removes a persistent key from log messages', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    logger.removePersistentKeys(['foo']);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('restores the temporary key after removing it as persistent key', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      foo: 'bar',
    });
    logger.appendPersistentKeys({
      foo: 'baz',
    });
    logger.removePersistentKeys(['foo']);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('removes the temporary keys when resetState is enabled in the Middy.js middleware', async () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });
    const handler = middy((addKey: boolean) => {
      if (addKey) {
        logger.appendKeys({
          foo: 'baz',
        });
      }
      logger.info('Hello, world!');
    }).use(injectLambdaContext(logger, { resetKeys: true }));

    // Act
    await handler(true, context);
    await handler(false, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        foo: 'baz',
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('removes the temporary keys when resetState is enabled in the class method decorator', async () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });
    class Test {
      @logger.injectLambdaContext({ resetKeys: true })
      async handler(addKey: boolean, _context: Context) {
        if (addKey) {
          logger.appendKeys({
            foo: 'baz',
          });
        }
        logger.info('Hello, world!');
      }
    }
    const handler = new Test().handler;

    // Act
    await handler(true, context);
    await handler(false, context);

    // Assess
    expect(console.info).toHaveBeenCalledTimes(2);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        foo: 'baz',
      })
    );
    expect(console.info).toHaveLoggedNth(
      2,
      expect.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('propagates the persistent keys to the child logger instances', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    const childLogger = logger.createChild({
      persistentKeys: {
        bar: 'foo',
      },
    });

    // Assess
    expect(childLogger.getPersistentLogAttributes()).toEqual({
      foo: 'bar',
      bar: 'foo',
    });
  });

  it('propagates the temporary keys to the child logger instances', () => {
    // Prepare
    const logger = new Logger();
    logger.appendKeys({ temp: 'value' });

    // Act
    const childLogger = logger.createChild();
    childLogger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        temp: 'value',
      })
    );
  });

  it('includes the X-Ray trace data in the log message', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        xray_trace_id: '1-abcdef12-3456abcdef123456abcdef12',
      })
    );
  });

  it('adds persistent keys using the deprecated addPersistentLogAttributes() method', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.addPersistentLogAttributes({
      foo: 'bar',
    });

    // Assess
    expect(logger.getPersistentLogAttributes()).toEqual({
      foo: 'bar',
    });
  });

  it('removes a persistent key using the deprecated removePersistentLogAttributes() method', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });

    // Act
    logger.removePersistentLogAttributes(['foo']);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveLoggedNth(
      1,
      expect.not.objectContaining({
        foo: 'bar',
      })
    );
  });

  it('adds persistent keys using the deprecated setPersistentLogAttributes() method', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.setPersistentLogAttributes({
      foo: 'bar',
    });

    // Assess
    expect(logger).toEqual(
      expect.objectContaining({
        persistentLogAttributes: {
          foo: 'bar',
        },
      })
    );
  });

  it('does not allow reserved keys with the deprecated setPersistentLogAttributes() method', () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.setPersistentLogAttributes({
      // @ts-expect-error - testing invalid key at runtime
      level: 'bar',
    });

    logger.info('test');

    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
      })
    );

    // Assess
    expect(console.warn).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'The key "level" is a reserved key and will be dropped.',
      })
    );
  });

  it('logs a warning when using both the deprecated persistentLogAttributes and persistentKeys options', () => {
    // Prepare
    const options = {
      persistentKeys: {
        foo: 'bar',
      },
      persistentLogAttributes: {
        bar: 'baz',
      },
    };

    // Act
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Deliberately pass mutually exclusive options to exercise the runtime warning.
    new Logger(options as unknown as ConstructorOptions);

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message:
          'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
      })
    );
  });

  it('should pass persistentKeys to child with no warning', () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        foo: 'bar',
      },
    });
    logger.createChild({ persistentKeys: { abc: 'xyz' } });

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(0);
  });

  it("doesn't overwrite standard keys when appending keys", () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendKeys({
      // @ts-expect-error - testing invalid key at runtime
      level: 'Hello, World!',
    });
    logger.info('foo');

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        level: 'INFO',
      })
    );
    expect(console.warn).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'The key "level" is a reserved key and will be dropped.',
      })
    );
  });

  it("doesn't overwrite standard keys when appending persistent keys", () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.appendPersistentKeys({
      // @ts-expect-error - testing invalid key at runtime
      timestamp: 'Hello, World!',
    });
    logger.info('foo');

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        timestamp: expect.not.stringMatching('Hello, World!'),
      })
    );
    expect(console.warn).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'The key "timestamp" is a reserved key and will be dropped.',
      })
    );
  });

  it("doesn't overwrite standard keys when appending keys via constructor", () => {
    // Prepare
    const logger = new Logger({
      persistentKeys: {
        // @ts-expect-error - testing invalid key at runtime
        sampling_rate: 'Hello, World!',
      },
    });

    // Act
    logger.info('foo');

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        sampling_rate: expect.not.stringMatching('Hello, World!'),
      })
    );
    expect(console.warn).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message:
          'The key "sampling_rate" is a reserved key and will be dropped.',
      })
    );
  });

  it("doesn't overwrite standard keys when passing keys to log method", () => {
    // Prepare
    const logger = new Logger();

    // Act
    logger.info(
      {
        message: 'foo',
        // @ts-expect-error - testing invalid key at runtime
        timestamp: 'Hello, World!',
      },
      {
        level: 'Hello, World!',
      }
    );

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'foo',
        timestamp: expect.not.stringMatching('Hello, World!'),
        level: 'INFO',
      })
    );
    expect(console.warn).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'The key "timestamp" is a reserved key and will be dropped.',
      })
    );
    expect(console.warn).toHaveLoggedNth(
      2,
      expect.objectContaining({
        message: 'The key "level" is a reserved key and will be dropped.',
      })
    );
  });

  it.each([{ value: null }, { value: undefined }])(
    'handles null and undefined values when passing them to the log method ($value)',
    ({ value }) => {
      // Prepare
      const logger = new Logger();

      // Act
      // @ts-expect-error - these values are already forbidden by TypeScript, but JavaScript-only customers might pass them
      logger.info('foo', value);

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({
          message: 'foo',
        })
      );
    }
  );

  it.each([{ value: null }, { value: undefined }])(
    'logs a message-less log item when the message is $value',
    ({ value }) => {
      // Prepare
      const logger = new Logger();

      // Act
      // @ts-expect-error - these values are already forbidden by TypeScript, but JavaScript-only customers might pass them
      logger.info(value, { extra: 'parameter' });

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.not.objectContaining({ message: expect.anything() })
      );
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({ extra: 'parameter' })
      );
    }
  );

  it('logs an extra key that cannot be read as unreadable', () => {
    // Prepare
    const logger = new Logger();
    const extra = Object.defineProperty({}, 'foo', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    logger.info('Hello, world!', extra);

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: '[Unable to read property]',
      })
    );
  });

  it('logs a key of the log message object that cannot be read as unreadable', () => {
    // Prepare
    const logger = new Logger();
    const input = Object.defineProperty({ message: 'Hello, world!' }, 'foo', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    logger.info(input);

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({
        message: 'Hello, world!',
        foo: '[Unable to read property]',
      })
    );
  });

  it('logs a message that cannot be read as unreadable', () => {
    // Prepare
    const logger = new Logger();
    const input = Object.defineProperty({}, 'message', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    // @ts-expect-error - the message is typed as a string, but a getter can throw at runtime
    logger.info(input);

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({ message: '[Unable to read property]' })
    );
  });

  it.each([
    { method: 'appendKeys' as const, type: 'temporary' },
    { method: 'appendPersistentKeys' as const, type: 'persistent' },
  ])('logs a $type key that cannot be read as unreadable', ({ method }) => {
    // Prepare
    const logger = new Logger();
    const keys = Object.defineProperty({}, 'foo', {
      enumerable: true,
      get: () => {
        throw new Error('getter failed');
      },
    });

    // Act
    logger[method](keys);
    logger.info('Hello, world!');

    // Assess
    expect(console.info).toHaveLoggedNth(
      1,
      expect.objectContaining({ foo: '[Unable to read property]' })
    );
  });

  it.each([{ value: false }, { value: 0 }])(
    'restores the falsy temporary key $value after removing it as persistent key',
    ({ value }) => {
      // Prepare
      const logger = new Logger();

      // Act
      logger.appendKeys({ foo: value });
      logger.appendPersistentKeys({ foo: 'bar' });
      logger.removePersistentKeys(['foo']);
      logger.info('Hello, world!');

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({ foo: value })
      );
    }
  );

  it.each([{ value: false }, { value: 0 }])(
    'restores the falsy persistent key $value after removing it as temporary key',
    ({ value }) => {
      // Prepare
      const logger = new Logger({ persistentKeys: { foo: value } });

      // Act
      logger.appendKeys({ foo: 'baz' });
      logger.removeKeys(['foo']);
      logger.info('Hello, world!');

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({ foo: value })
      );
    }
  );

  it.each([{ value: false }, { value: 0 }])(
    'restores the falsy persistent key $value after resetting the temporary keys',
    ({ value }) => {
      // Prepare
      const logger = new Logger({ persistentKeys: { foo: value } });

      // Act
      logger.appendKeys({ foo: 'baz' });
      logger.resetKeys();
      logger.info('Hello, world!');

      // Assess
      expect(console.info).toHaveLoggedNth(
        1,
        expect.objectContaining({ foo: value })
      );
    }
  );

  describe('deprecated persistentLogAttributes usage', () => {
    it('sets #attributesStore on the logger', () => {
      // Prepare
      const logger = new Logger({
        persistentLogAttributes: {
          foo: 'bar',
        },
      });

      // Assess
      expect(logger.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
      });

      expect(console.warn).not.toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });

    it('gets overridden by persistentKeys usage', () => {
      // Prepare
      const logger = new Logger({
        persistentKeys: {
          foo: 'bar',
        },
        // @ts-expect-error
        persistentLogAttributes: {
          foo: 'not-bar',
        },
      });

      // Assess
      expect(logger.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
      });

      expect(console.warn).toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });

    it('persists for child loggers', () => {
      // Prepare
      const logger = new Logger({
        persistentLogAttributes: {
          foo: 'bar',
        },
      });

      // Act
      const child = logger.createChild();

      // Assess
      expect(child.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
      });

      expect(console.warn).not.toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });

    it('persists for child loggers using persistentLogAttributes', () => {
      // Prepare
      const logger = new Logger({
        persistentLogAttributes: {
          foo: 'bar',
        },
      });

      // Act
      const child = logger.createChild({
        persistentLogAttributes: {
          bar: 'foo',
        },
      });

      // Assess
      expect(child.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
        bar: 'foo',
      });

      expect(console.warn).not.toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });

    it('persists for child loggers using persistKeys', () => {
      // Prepare
      const logger = new Logger({
        persistentLogAttributes: {
          foo: 'bar',
        },
      });

      // Act
      const child = logger.createChild({
        persistentKeys: {
          bar: 'foo',
        },
      });

      // Assess
      expect(child.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
        bar: 'foo',
      });

      expect(console.warn).not.toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });

    it('persists for child loggers using persistentLogAttributes when parent used persistentLogAttributes', () => {
      // Prepare
      const logger = new Logger({
        persistentLogAttributes: {
          foo: 'bar',
        },
      });

      // Act
      const child = logger.createChild({
        persistentKeys: {
          bar: 'foo',
        },
        // @ts-expect-error
        persistentLogAttributes: {
          bar: 'not-foo',
        },
      });

      // Assess
      expect(child.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
        bar: 'foo',
      });

      expect(console.warn).toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });

    it('persists for child loggers using persistentLogAttributes when parent used persistentKeys', () => {
      // Prepare
      const logger = new Logger({
        persistentKeys: {
          foo: 'bar',
        },
      });

      // Act
      const child = logger.createChild({
        persistentKeys: {
          bar: 'foo',
        },
        // @ts-expect-error
        persistentLogAttributes: {
          bar: 'not-foo',
        },
      });

      // Assess
      expect(child.getPersistentLogAttributes()).toEqual({
        foo: 'bar',
        bar: 'foo',
      });

      expect(console.warn).toHaveLogged(
        expect.objectContaining({
          message:
            'Both persistentLogAttributes and persistentKeys options were provided. Using persistentKeys as persistentLogAttributes is deprecated and will be removed in future releases',
        })
      );
    });
  });
});
