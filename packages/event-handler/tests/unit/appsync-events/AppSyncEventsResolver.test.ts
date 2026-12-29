import { isRecord } from '@aws-lambda-powertools/commons/typeutils';
import context from '@aws-lambda-powertools/testing-utils/context';
import type { Context } from 'aws-lambda';
import { assert, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppSyncEventsResolver,
  UnauthorizedException,
} from '../../../src/appsync-events/index.js';
import type {
  AppSyncEventsSubscribeEvent,
  OnPublishAggregatePayload,
} from '../../../src/types/appsync-events.js';
import {
  onPublishEventFactory,
  onSubscribeEventFactory,
} from '../../helpers/factories.js';

/**
 * Copies a valid publish event so that a test can change one of its fields.
 */
const cloneEvent = (): Record<string, unknown> =>
  structuredClone(onPublishEventFactory());

/**
 * Gets the object that holds the last key of the path in a copied event.
 *
 * @param event - The copied event to walk
 * @param path - The keys leading to the field, from the root of the event
 */
const holderOf = (event: Record<string, unknown>, path: string[]) => {
  let holder = event;
  for (const key of path.slice(0, -1)) {
    const child = holder[key];
    assert(isRecord(child));
    holder = child;
  }
  return holder;
};

/**
 * Builds a publish event without the field at the given path.
 *
 * @param path - The keys leading to the field, from the root of the event
 */
const withoutField = (path: string[]): unknown => {
  const event = cloneEvent();
  delete holderOf(event, path)[path[path.length - 1]];
  return event;
};

/**
 * Builds a publish event with another value for the field at the given path.
 *
 * @param path - The keys leading to the field, from the root of the event
 * @param value - The value to set the field to
 */
const withField = (path: string[], value: unknown): unknown => {
  const event = cloneEvent();
  holderOf(event, path)[path[path.length - 1]] = value;
  return event;
};

describe('Class: AppSyncEventsResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs a warning and returns early if the event is not compatible', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });

    // Act
    const result = await app.resolve(null, context);

    // Assess
    expect(console.warn).toHaveBeenCalledWith(
      'Received an event that is not compatible with this resolver'
    );
    expect(result).toBeUndefined();
  });

  it('returns the events unmodified if there are no onPublish handlers', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });

    // Act
    const result = await app.resolve(
      onPublishEventFactory([
        {
          id: '1',
          payload: 'foo',
        },
        {
          id: '2',
          payload: 'bar',
        },
      ]),
      context
    );

    // Assess
    expect(console.warn).toHaveBeenCalled();
    expect(result).toEqual({
      events: [
        {
          id: '1',
          payload: 'foo',
        },
        {
          id: '2',
          payload: 'bar',
        },
      ],
    });
  });

  it.each([
    { aggregate: true, channel: { path: '/foo', segments: ['foo'] } },
    {
      aggregate: false,
      channel: {
        path: '/bar',
        segments: ['bar'],
      },
    },
  ])(
    'preserves the scope when decorating with onPublish aggregate=$aggregate',
    async ({ aggregate, channel }) => {
      // Prepare
      const app = new AppSyncEventsResolver({ logger: console });

      class Lambda {
        public scope = 'scoped';

        @app.onPublish('/foo', { aggregate })
        public handleFoo(payloads: OnPublishAggregatePayload) {
          return payloads.map((payload) => {
            return {
              id: payload.id,
              payload: `${this.scope} ${payload.payload}`,
            };
          });
        }

        @app.onPublish('/bar')
        public handleBar(payload: string) {
          return `${this.scope} ${payload}`;
        }

        public handler(event: unknown, context: Context) {
          return this.stuff(event, context);
        }

        stuff(event: unknown, context: Context) {
          return app.resolve(event, context, { scope: this });
        }
      }
      const lambda = new Lambda();
      const handler = lambda.handler.bind(lambda);

      // Act
      const result = await handler(
        onPublishEventFactory(
          [
            {
              id: '1',
              payload: 'foo',
            },
          ],
          channel
        ),
        context
      );

      // Assess
      expect(result).toEqual({
        events: [
          {
            id: '1',
            payload: 'scoped foo',
          },
        ],
      });
    }
  );

  it('preserves the scope when decorating with onSubscribe', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });

    class Lambda {
      public scope = 'scoped';

      @app.onSubscribe('/foo')
      public handleFoo(payload: AppSyncEventsSubscribeEvent) {
        console.debug(`${this.scope} ${payload.info.channel.path}`);
      }

      public handler(event: unknown, context: Context) {
        return this.stuff(event, context);
      }

      stuff(event: unknown, context: Context) {
        return app.resolve(event, context, { scope: this });
      }
    }
    const lambda = new Lambda();
    const handler = lambda.handler.bind(lambda);

    // Act
    await handler(
      onSubscribeEventFactory({
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(console.debug).toHaveBeenCalledWith('scoped /foo');
  });

  it('returns null if there are no onSubscribe handlers', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });

    // Act
    const result = await app.resolve(onSubscribeEventFactory(), context);

    // Assess
    expect(console.warn).toHaveBeenCalled();
    expect(result).toEqual(null);
  });

  it('ignores the response of the onSubscribe handler', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onSubscribe('/foo', async () => true);

    // Act
    const result = await app.resolve(
      onSubscribeEventFactory({ path: '/foo', segments: ['foo'] }),
      context
    );

    // Assess
    expect(result).toBe(undefined);
  });

  it.each([
    {
      type: 'base error',
      error: new Error('Error in handler'),
      message: 'Error - Error in handler',
    },
    {
      type: 'syntax error',
      error: new SyntaxError('Syntax error in handler'),
      message: 'SyntaxError - Syntax error in handler',
    },
    {
      type: 'unknown error',
      error: 'foo',
      message: 'An unknown error occurred',
    },
  ])(
    'formats the error thrown by the onSubscribe handler $type',
    async ({ error, message }) => {
      // Prepare
      const app = new AppSyncEventsResolver({ logger: console });
      app.onSubscribe('/foo', () => {
        throw error;
      });

      // Act
      const result = await app.resolve(
        onSubscribeEventFactory({ path: '/foo', segments: ['foo'] }),
        context
      );

      // Assess
      expect(result).toEqual({
        error: message,
      });
    }
  );

  it('throws an UnauthorizedException when thrown by the handler', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onSubscribe('/foo', () => {
      throw new UnauthorizedException('nah');
    });

    // Act & Assess
    await expect(
      app.resolve(
        onSubscribeEventFactory({ path: '/foo', segments: ['foo'] }),
        context
      )
    ).rejects.toThrow(UnauthorizedException);
  });

  it('returns the response of the onPublish handler', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish('/foo', (payload) => {
      if (payload === 'foo') {
        return true;
      }
      throw new Error('Error in handler');
    });

    // Act
    const result = await app.resolve(
      onPublishEventFactory(
        [
          {
            id: '1',
            payload: 'foo',
          },
          {
            id: '2',
            payload: 'bar',
          },
        ],
        { path: '/foo', segments: ['foo'] }
      ),
      context
    );

    // Assess
    expect(result).toEqual({
      events: [
        {
          id: '1',
          payload: true,
        },
        {
          id: '2',
          error: 'Error - Error in handler',
        },
      ],
    });
  });

  it('calls the onPublish handler with aggregate set to true', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish(
      '/foo',
      (payloads) => {
        return payloads.map((payload) => ({
          id: payload.id,
          payload: true,
        }));
      },
      { aggregate: true }
    );

    // Act
    const result = await app.resolve(
      onPublishEventFactory(
        [
          {
            id: '1',
            payload: 'foo',
          },
          {
            id: '2',
            payload: 'bar',
          },
        ],
        {
          path: '/foo',
          segments: ['foo'],
        }
      ),
      context
    );

    // Assess
    expect(result).toEqual({
      events: [
        {
          id: '1',
          payload: true,
        },
        {
          id: '2',
          payload: true,
        },
      ],
    });
  });

  it('formats the error thrown by an aggregate onPublish handler', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish(
      '/foo',
      () => {
        throw new Error('Error in handler');
      },
      { aggregate: true }
    );

    // Act
    const result = await app.resolve(
      onPublishEventFactory(undefined, {
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(result).toEqual({
      error: 'Error - Error in handler',
    });
  });

  it('throws an UnauthorizedException when thrown by the aggregate onPublish handler', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish(
      '/foo',
      () => {
        throw new UnauthorizedException('nah');
      },
      { aggregate: true }
    );

    // Act & Assess
    await expect(
      app.resolve(
        onPublishEventFactory(undefined, { path: '/foo', segments: ['foo'] }),
        context
      )
    ).rejects.toThrow(UnauthorizedException);
    expect(console.error).toHaveBeenCalled();
  });

  it('throws an UnauthorizedException when thrown by a non-aggregate onPublish handler', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish('/foo', (payload) => {
      if (payload === 'foo') {
        return true;
      }
      throw new UnauthorizedException('nah');
    });

    // Act & Assess
    await expect(
      app.resolve(
        onPublishEventFactory(
          [
            { id: '1', payload: 'foo' },
            { id: '2', payload: 'bar' },
          ],
          { path: '/foo', segments: ['foo'] }
        ),
        context
      )
    ).rejects.toThrow(UnauthorizedException);
    expect(console.error).toHaveBeenCalled();
  });

  it('logs the error even if the logger is not provided', async () => {
    // Prepare
    const app = new AppSyncEventsResolver();
    app.onPublish(
      '/foo',
      () => {
        throw new Error('Error in handler');
      },
      { aggregate: true }
    );

    // Act
    await app.resolve(
      onPublishEventFactory(undefined, { path: '/foo', segments: ['foo'] }),
      context
    );

    // Assess
    expect(console.error).toHaveBeenCalled();
  });

  it('does not warn on large payloads when warnOnLargePayload is disabled', async () => {
    // Prepare
    const largePayload = 'a'.repeat(241 * 1024);
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish('/foo', () => largePayload);

    // Act
    await app.resolve(
      onPublishEventFactory([{ id: '1', payload: 'foo' }], {
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('warns when an individual event exceeds the per-event size limit', async () => {
    // Prepare
    const largePayload = 'a'.repeat(241 * 1024);
    const app = new AppSyncEventsResolver({
      logger: console,
      warnOnLargePayload: true,
    });
    app.onPublish('/foo', () => largePayload);

    // Act
    await app.resolve(
      onPublishEventFactory([{ id: '1', payload: 'foo' }], {
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "events published to channel '/foo' exceed the AWS AppSync Events per-event size limit"
      )
    );
  });

  it('does not warn when events are within the per-event size limit', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({
      logger: console,
      warnOnLargePayload: true,
    });
    app.onPublish('/foo', (payload) => payload);

    // Act
    await app.resolve(
      onPublishEventFactory([{ id: '1', payload: 'foo' }], {
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('warns at most once per channel path for large payloads', async () => {
    // Prepare
    const largePayload = 'a'.repeat(241 * 1024);
    const app = new AppSyncEventsResolver({
      logger: console,
      warnOnLargePayload: true,
    });
    app.onPublish('/foo', () => largePayload);

    // Act
    await app.resolve(
      onPublishEventFactory(
        [
          { id: '1', payload: 'foo' },
          { id: '2', payload: 'bar' },
        ],
        { path: '/foo', segments: ['foo'] }
      ),
      context
    );

    // Assess
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('warns on large events when using aggregate mode', async () => {
    // Prepare
    const largePayload = 'a'.repeat(241 * 1024);
    const app = new AppSyncEventsResolver({
      logger: console,
      warnOnLargePayload: true,
    });
    app.onPublish(
      '/foo',
      (events: OnPublishAggregatePayload) =>
        events.map(({ id }) => ({ id, payload: largePayload })),
      { aggregate: true }
    );

    // Act
    await app.resolve(
      onPublishEventFactory([{ id: '1', payload: 'foo' }], {
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "events published to channel '/foo' exceed the AWS AppSync Events per-event size limit"
      )
    );
  });

  it('does not throw or warn when an aggregate handler returns a nullish event', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({
      logger: console,
      warnOnLargePayload: true,
    });
    app.onPublish(
      '/foo',
      // returns an array containing an undefined item, which must be handled gracefully
      () => [undefined],
      { aggregate: true }
    );

    // Act
    const result = await app.resolve(
      onPublishEventFactory([{ id: '1', payload: 'foo' }], {
        path: '/foo',
        segments: ['foo'],
      }),
      context
    );

    // Assess
    expect(console.warn).not.toHaveBeenCalled();
    expect(result).toEqual({ events: [undefined] });
  });

  it.each([
    { name: 'a string', event: 'not-an-event' },
    { name: 'an array', event: [] },
    { name: 'a number', event: 42 },
  ])(
    'logs a warning and returns early when the event is $name',
    async ({ event }) => {
      // Prepare
      const app = new AppSyncEventsResolver({ logger: console });
      app.onPublish('/*', () => 'handled');

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(console.warn).toHaveBeenCalledWith(
        'Received an event that is not compatible with this resolver'
      );
      expect(result).toBeUndefined();
    }
  );

  it.each([
    { name: 'identity is missing', event: withoutField(['identity']) },
    { name: 'result is missing', event: withoutField(['result']) },
    { name: 'request is not an object', event: withField(['request'], 'nope') },
    {
      name: 'the request headers are missing',
      event: withoutField(['request', 'headers']),
    },
    {
      name: 'the request domain name is missing',
      event: withoutField(['request', 'domainName']),
    },
    { name: 'error is missing', event: withoutField(['error']) },
    { name: 'prev is missing', event: withoutField(['prev']) },
    { name: 'stash is not an object', event: withField(['stash'], null) },
    { name: 'outErrors is not an array', event: withField(['outErrors'], {}) },
    { name: 'events is missing', event: withoutField(['events']) },
    { name: 'info is not an object', event: withField(['info'], null) },
    {
      name: 'the channel is not an object',
      event: withField(['info', 'channel'], null),
    },
    {
      name: 'the channel path is missing',
      event: withoutField(['info', 'channel', 'path']),
    },
    {
      name: 'the channel path is not a string',
      event: withField(['info', 'channel', 'path'], 42),
    },
    {
      name: 'the channel segments are missing',
      event: withoutField(['info', 'channel', 'segments']),
    },
    {
      name: 'the channel segments are not an array',
      event: withField(['info', 'channel', 'segments'], 'request'),
    },
    {
      name: 'one channel segment is not a string',
      event: withField(['info', 'channel', 'segments'], ['request', 42]),
    },
    {
      name: 'the channel namespace is not an object',
      event: withField(['info', 'channelNamespace'], null),
    },
    {
      name: 'the channel namespace name is missing',
      event: withoutField(['info', 'channelNamespace', 'name']),
    },
    {
      name: 'the channel namespace name is not a string',
      event: withField(['info', 'channelNamespace', 'name'], 42),
    },
    {
      name: 'the operation is missing',
      event: withoutField(['info', 'operation']),
    },
    {
      name: 'the operation is not a string',
      event: withField(['info', 'operation'], 42),
    },
    {
      name: 'the operation is not one AppSync sends',
      event: withField(['info', 'operation'], 'UPDATE'),
    },
  ])('logs a warning and returns early when $name', async ({ event }) => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    app.onPublish('/*', () => 'handled');

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(console.warn).toHaveBeenCalledWith(
      'Received an event that is not compatible with this resolver'
    );
    expect(result).toBeUndefined();
  });

  it('calls the onSubscribe handler for an event with the SUBSCRIBE operation', async () => {
    // Prepare
    const app = new AppSyncEventsResolver({ logger: console });
    const handler = vi.fn();
    app.onSubscribe('/request/channel', handler);

    // Act
    await app.resolve(withField(['info', 'operation'], 'SUBSCRIBE'), context);

    // Assess
    expect(handler).toHaveBeenCalledOnce();
  });

  it.each([
    { name: 'is not an object', events: [{ id: '1', payload: 'a' }, 'nope'] },
    {
      name: 'has no payload',
      events: [{ id: '1', payload: 'a' }, { id: '2' }],
    },
    {
      name: 'has no id',
      events: [{ id: '1', payload: 'a' }, { payload: 'b' }],
    },
    {
      name: 'has an id that is not a string',
      events: [
        { id: '1', payload: 'a' },
        { id: 2, payload: 'b' },
      ],
    },
  ])(
    'does not call the onPublish handler when one event $name',
    async ({ events }) => {
      // Prepare
      const app = new AppSyncEventsResolver({ logger: console });
      const handler = vi.fn();
      app.onPublish('/request/channel', handler);

      // Act
      await app.resolve(withField(['events'], events), context);

      // Assess
      expect(handler).not.toHaveBeenCalled();
    }
  );
});
