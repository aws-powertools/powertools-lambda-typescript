import { Readable } from 'node:stream';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyConfig,
  IdempotencyItemAlreadyExistsError,
  IdempotencyItemNotFoundError,
  IdempotencyPersistenceLayerError,
  IdempotencyRecordStatus,
} from '@aws-lambda-powertools/idempotency';
import {
  BasePersistenceLayer,
  type IdempotencyRecord,
} from '@aws-lambda-powertools/idempotency/persistence';
import context from '@aws-lambda-powertools/testing-utils/context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestError, ConflictError } from '../../../../src/http/errors.js';
import { idempotency } from '../../../../src/http/middleware/idempotency.js';
import { Router } from '../../../../src/http/Router.js';
import { createTestEvent } from '../helpers.js';

/**
 * Persistence layer that keeps records in memory and, like the DynamoDB one,
 * refuses to overwrite a record that is still valid.
 */
class InMemoryPersistenceLayer extends BasePersistenceLayer {
  public readonly records = new Map<string, IdempotencyRecord>();

  protected async _getRecord(key: string): Promise<IdempotencyRecord> {
    const record = this.records.get(key);
    if (record === undefined) throw new IdempotencyItemNotFoundError();

    return record;
  }

  protected async _putRecord(record: IdempotencyRecord): Promise<void> {
    const existing = this.records.get(record.idempotencyKey);
    if (
      existing !== undefined &&
      existing.getStatus() !== IdempotencyRecordStatus.EXPIRED
    ) {
      throw new IdempotencyItemAlreadyExistsError(
        `Record ${record.idempotencyKey} already exists`,
        existing
      );
    }
    this.records.set(record.idempotencyKey, record);
  }

  protected async _updateRecord(record: IdempotencyRecord): Promise<void> {
    this.records.set(record.idempotencyKey, record);
  }

  protected async _deleteRecord(record: IdempotencyRecord): Promise<void> {
    this.records.delete(record.idempotencyKey);
  }
}

const post = (
  path: string,
  {
    body = '{"item":"book"}',
    key = 'key-1',
  }: { body?: string; key?: string } = {}
) =>
  new Request(`https://api.example.com${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key !== '' && { 'idempotency-key': key }),
    },
    body,
  });

describe('Idempotency Middleware', () => {
  let app: Router;
  let persistenceStore: InMemoryPersistenceLayer;
  let calls: number;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    app = new Router();
    persistenceStore = new InMemoryPersistenceLayer();
    calls = 0;
  });

  it('runs the handler once and replays its response to retries', async () => {
    // Prepare
    app.post(
      '/orders',
      [idempotency({ persistenceStore })],
      async ({ req }) => {
        calls++;
        const headers = new Headers({ 'x-order': 'order-1' });
        headers.append('set-cookie', 'a=1');
        headers.append('set-cookie', 'b=2');
        return Response.json(
          { calls, order: await req.json() },
          { status: 201, headers }
        );
      }
    );

    // Act
    const first = await app.resolveRequest(post('/orders'), context);
    const retry = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(calls).toBe(1);
    for (const response of [first, retry]) {
      expect(response.status).toBe(201);
      expect(response.headers.get('x-order')).toBe('order-1');
      expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
      expect(await response.json()).toEqual({
        calls: 1,
        order: { item: 'book' },
      });
    }
  });

  it('treats the same key on different routes as different requests', async () => {
    // Prepare
    const middleware = idempotency({ persistenceStore });
    app.post('/orders', [middleware], () => ({ calls: ++calls }));
    app.post('/refunds', [middleware], () => ({ calls: ++calls }));

    // Act
    const order = await app.resolveRequest(post('/orders'), context);
    const refund = await app.resolveRequest(post('/refunds'), context);

    // Assess
    expect(await order.json()).toEqual({ calls: 1 });
    expect(await refund.json()).toEqual({ calls: 2 });
  });

  it('treats the same key on two paths of one route as different requests', async () => {
    // Prepare
    app.post(
      '/orders/:id',
      [idempotency({ persistenceStore })],
      ({ params }) => ({
        id: params.id,
        calls: ++calls,
      })
    );

    // Act
    const first = await app.resolveRequest(post('/orders/one'), context);
    const second = await app.resolveRequest(post('/orders/two'), context);

    // Assess
    expect(await first.json()).toEqual({ id: 'one', calls: 1 });
    expect(await second.json()).toEqual({ id: 'two', calls: 2 });
  });

  it('replays the response to a retry with a trailing slash', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => ({
      calls: ++calls,
    }));

    // Act
    const first = await app.resolveRequest(post('/orders'), context);
    const retry = await app.resolveRequest(post('/orders/'), context);

    // Assess
    expect(await first.json()).toEqual({ calls: 1 });
    expect(await retry.json()).toEqual({ calls: 1 });
  });

  it('identifies a request to the root path by its path', async () => {
    // Prepare
    const middleware = idempotency({ persistenceStore });
    app.post('/', [middleware], () => ({ calls: ++calls }));
    app.post('/orders', [middleware], () => ({ calls: ++calls }));

    // Act
    const root = await app.resolveRequest(post('/'), context);
    const orders = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(await root.json()).toEqual({ calls: 1 });
    expect(await orders.json()).toEqual({ calls: 2 });
  });

  it('returns 422 when a key is reused with a different body', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => ({
      calls: ++calls,
    }));
    await app.resolveRequest(post('/orders'), context);

    // Act
    const response = await app.resolveRequest(
      post('/orders', { body: '{"item":"pen"}' }),
      context
    );

    // Assess
    expect(calls).toBe(1);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      statusCode: 422,
      error: 'UnprocessableContentError',
      message:
        'This Idempotency-Key was already used with a different request body',
    });
  });

  it('returns 409 for a retry while the first request is still running', async () => {
    // Prepare
    const { promise: released, resolve: release } =
      Promise.withResolvers<void>();
    const { promise: started, resolve: start } = Promise.withResolvers<void>();
    app.post('/orders', [idempotency({ persistenceStore })], async () => {
      calls++;
      start();
      await released;
      return { calls };
    });

    // Act
    const first = app.resolveRequest(post('/orders'), context);
    await started;
    const retry = await app.resolveRequest(post('/orders'), context);
    release();

    // Assess
    expect(retry.status).toBe(409);
    expect(await retry.json()).toEqual({
      statusCode: 409,
      error: 'ConflictError',
      message: 'A request with this Idempotency-Key is still being processed',
    });
    expect((await first).status).toBe(200);
    expect(calls).toBe(1);
  });

  it('sets the in-progress expiry from the remaining time of the request', async () => {
    // Prepare
    let inProgressExpiry: number | undefined;
    app.post('/orders', [idempotency({ persistenceStore })], () => {
      inProgressExpiry = [...persistenceStore.records.values()][0]
        .inProgressExpiryTimestamp;
      return { ok: true };
    });
    const remainingTimeInMillis = 30_000;
    const now = Date.now();

    // Act
    await app.resolveRequest(post('/orders'), {
      ...context,
      getRemainingTimeInMillis: () => remainingTimeInMillis,
    });

    // Assess
    expect(inProgressExpiry).toBeGreaterThanOrEqual(
      now + remainingTimeInMillis
    );
    expect(inProgressExpiry).toBeLessThan(now + remainingTimeInMillis + 1_000);
  });

  it('returns 400 when the header is missing', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => ({
      calls: ++calls,
    }));

    // Act
    const response = await app.resolveRequest(
      post('/orders', { key: '' }),
      context
    );

    // Assess
    expect(calls).toBe(0);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      statusCode: 400,
      error: 'BadRequestError',
      message: 'The Idempotency-Key header is required',
    });
  });

  it('runs requests without the header when it is not required', async () => {
    // Prepare
    app.post(
      '/orders',
      [idempotency({ persistenceStore, required: false })],
      () => ({ calls: ++calls })
    );

    // Act
    await app.resolveRequest(post('/orders', { key: '' }), context);
    const response = await app.resolveRequest(
      post('/orders', { key: '' }),
      context
    );

    // Assess
    expect(await response.json()).toEqual({ calls: 2 });
    expect(persistenceStore.records.size).toBe(0);
  });

  it('reads the key from a custom header', async () => {
    // Prepare
    app.post(
      '/orders',
      [idempotency({ persistenceStore, header: 'X-Request-Key' })],
      () => ({ calls: ++calls })
    );
    const request = () =>
      new Request('https://api.example.com/orders', {
        method: 'POST',
        headers: { 'x-request-key': 'key-1' },
        body: '{}',
      });

    // Act
    await app.resolveRequest(request(), context);
    const retry = await app.resolveRequest(request(), context);
    const withoutHeader = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(await retry.json()).toEqual({ calls: 1 });
    expect(withoutHeader.status).toBe(400);
  });

  it.each([
    {
      description: 'returns a 5xx response',
      handler: () => new Response('unavailable', { status: 503 }),
      expectedStatus: 503,
    },
    {
      description: 'throws an error',
      handler: () => {
        throw new BadRequestError('bad order');
      },
      expectedStatus: 400,
    },
  ])(
    'deletes the record when the handler $description',
    async ({ handler, expectedStatus }) => {
      // Prepare
      app.post('/orders', [idempotency({ persistenceStore })], () => {
        calls++;
        return handler();
      });

      // Act
      const first = await app.resolveRequest(post('/orders'), context);
      const retry = await app.resolveRequest(post('/orders'), context);

      // Assess
      expect(first.status).toBe(expectedStatus);
      expect(retry.status).toBe(expectedStatus);
      expect(calls).toBe(2);
      expect(persistenceStore.records.size).toBe(0);
    }
  );

  it('stores 4xx responses that the handler returns', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => {
      calls++;
      return new Response('out of stock', { status: 409 });
    });

    // Act
    await app.resolveRequest(post('/orders'), context);
    const retry = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(calls).toBe(1);
    expect(retry.status).toBe(409);
    expect(await retry.text()).toBe('out of stock');
  });

  it('does not map idempotency errors thrown by the handler', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => {
      throw new IdempotencyAlreadyInProgressError('from a nested function');
    });

    // Act
    const response = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(response.status).toBe(500);
  });

  it('lets error handlers change the idempotency responses', async () => {
    // Prepare
    app.errorHandler(ConflictError, async () => ({
      statusCode: 409,
      body: 'try again later',
    }));
    const { promise: released, resolve: release } =
      Promise.withResolvers<void>();
    const { promise: started, resolve: start } = Promise.withResolvers<void>();
    app.post('/orders', [idempotency({ persistenceStore })], async () => {
      start();
      await released;
      return { ok: true };
    });

    // Act
    const first = app.resolveRequest(post('/orders'), context);
    await started;
    const retry = await app.resolveRequest(post('/orders'), context);
    release();
    await first;

    // Assess
    expect(retry.status).toBe(409);
    expect(await retry.text()).toBe('try again later');
  });

  it.each([
    {
      description: 'a Web ReadableStream',
      body: () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('streamed'));
            controller.close();
          },
        }),
    },
    {
      description: 'a Node.js Readable',
      body: () => Readable.from([Buffer.from('streamed')]),
    },
  ])(
    'passes through responses streamed from $description without storing them',
    async ({ body }) => {
      // Prepare
      const logger = { warn: vi.fn() };
      app.post('/orders', [idempotency({ persistenceStore, logger })], () => {
        calls++;
        return body();
      });

      // Act
      const first = await app.resolveRequest(post('/orders'), context);
      const retry = await app.resolveRequest(post('/orders'), context);

      // Assess
      expect(await first.text()).toBe('streamed');
      expect(await retry.text()).toBe('streamed');
      expect(calls).toBe(2);
      expect(persistenceStore.records.size).toBe(0);
      expect(logger.warn).toHaveBeenCalledWith(
        "The response to POST /orders is streamed, so it wasn't stored for idempotency"
      );
    }
  );

  it('stores a Response that the handler builds around a stream', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => {
      calls++;
      return new Response(
        Readable.toWeb(Readable.from([Buffer.from('built')])) as ReadableStream
      );
    });

    // Act
    await app.resolveRequest(post('/orders'), context);
    const retry = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(calls).toBe(1);
    expect(await retry.text()).toBe('built');
  });

  it('replays responses without a body', async () => {
    // Prepare
    app.post('/orders', [idempotency({ persistenceStore })], () => {
      calls++;
      return new Response(null, { status: 204 });
    });

    // Act
    await app.resolveRequest(post('/orders'), context);
    const retry = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(calls).toBe(1);
    expect(retry.status).toBe(204);
    expect(retry.body).toBeNull();
  });

  it('keeps binary responses base64-encoded for API Gateway', async () => {
    // Prepare
    app.post('/files', [idempotency({ persistenceStore })], () => {
      calls++;
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
    });
    const event = () => ({
      ...createTestEvent('/files', 'POST', { 'Idempotency-Key': 'key-1' }),
      body: '{}',
    });

    // Act
    const first = await app.resolve(event(), context);
    const retry = await app.resolve(event(), context);

    // Assess
    expect(calls).toBe(1);
    expect(retry).toEqual(first);
    expect(retry).toEqual(
      expect.objectContaining({ isBase64Encoded: true, body: 'iVBORw==' })
    );
  });

  it('applies the key prefix and the settings from the config', async () => {
    // Prepare
    app.post(
      '/orders',
      [
        idempotency({
          persistenceStore,
          keyPrefix: 'orders-api',
          config: new IdempotencyConfig({ expiresAfterSeconds: 60 }),
        }),
      ],
      () => ({ ok: true })
    );
    const now = Date.now() / 1000;

    // Act
    await app.resolveRequest(post('/orders'), context);

    // Assess
    const [[key, record]] = [...persistenceStore.records.entries()];
    expect(key).toMatch(/^orders-api#/);
    expect(record.expiryTimestamp).toBeGreaterThanOrEqual(Math.floor(now) + 60);
    expect(record.expiryTimestamp).toBeLessThan(now + 62);
  });

  it('warns about the config options it ignores', () => {
    // Prepare
    const logger = { warn: vi.fn() };

    // Act
    idempotency({
      persistenceStore,
      logger,
      config: new IdempotencyConfig({
        eventKeyJmesPath: 'body',
        responseHook: (response) => response,
      }),
    });
    idempotency({
      persistenceStore,
      logger,
      config: new IdempotencyConfig({ expiresAfterSeconds: 60 }),
    });

    // Assess
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'The idempotency middleware ignores these IdempotencyConfig options: eventKeyJmesPath, responseHook'
    );
  });

  it('runs every request when idempotency is disabled', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_IDEMPOTENCY_DISABLED', 'true');
    app.post('/orders', [idempotency({ persistenceStore })], () => ({
      calls: ++calls,
    }));

    // Act
    await app.resolveRequest(post('/orders'), context);
    const response = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(await response.json()).toEqual({ calls: 2 });
    expect(persistenceStore.records.size).toBe(0);
  });

  it('returns 500 when the persistence layer fails', async () => {
    // Prepare
    vi.spyOn(persistenceStore, 'saveInProgress').mockRejectedValueOnce(
      new IdempotencyPersistenceLayerError('table not found')
    );
    app.post('/orders', [idempotency({ persistenceStore })], () => ({
      calls: ++calls,
    }));

    // Act
    const response = await app.resolveRequest(post('/orders'), context);

    // Assess
    expect(calls).toBe(0);
    expect(response.status).toBe(500);
  });

  it('identifies requests to unmatched routes by their path', async () => {
    // Prepare
    app.use(idempotency({ persistenceStore }));

    // Act
    const response = await app.resolveRequest(post('/missing'), context);

    // Assess
    expect(response.status).toBe(404);
  });
});
