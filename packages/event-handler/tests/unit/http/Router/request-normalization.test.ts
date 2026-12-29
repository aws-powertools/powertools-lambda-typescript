import context from '@aws-lambda-powertools/testing-utils/context';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Router } from '../../../../src/http/index.js';
import type { Path } from '../../../../src/types/http.js';
import {
  createTestALBEvent,
  createTestEvent,
  createTestEventV2,
  ResponseStream,
} from '../helpers.js';

describe.each([
  { responseType: 'ApiGatewayV1', createEvent: createTestEvent },
  { responseType: 'ApiGatewayV2', createEvent: createTestEventV2 },
  { responseType: 'ALB', createEvent: createTestALBEvent },
])('Request normalization ($responseType)', ({ responseType, createEvent }) => {
  it('preserves binary bytes in a base64 request body', async () => {
    // Prepare
    const app = new Router();
    const bytes = Buffer.from([0x00, 0x7f, 0x80, 0xff, 0xc3, 0x28]);
    const event = createEvent('/upload', 'POST', {
      'content-type': 'application/octet-stream',
    });
    event.body = bytes.toString('base64');
    event.isBase64Encoded = true;
    app.post('/upload', async ({ req }) => ({
      bytes: Array.from(new Uint8Array(await req.arrayBuffer())),
      contentType: req.headers.get('content-type'),
    }));

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '')).toEqual({
      bytes: Array.from(bytes),
      contentType: 'application/octet-stream',
    });
  });

  it('preserves binary file bytes in a multipart request body', async () => {
    // Prepare
    const app = new Router();
    const bytes = Buffer.from([0x00, 0x80, 0xff, 0xfe]);
    const boundary = 'powertools-upload';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="upload"; filename="file.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const event = createEvent('/upload', 'POST', {
      'content-type': `multipart/form-data; boundary=${boundary}`,
    });
    event.body = body.toString('base64');
    event.isBase64Encoded = true;
    app.post('/upload', async ({ req }) => {
      const form = await req.formData();
      const file = form.get('upload');
      return file instanceof File
        ? Array.from(new Uint8Array(await file.arrayBuffer()))
        : null;
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '')).toEqual(Array.from(bytes));
  });

  it.each([
    { isBase64Encoded: false, contentType: 'text/plain;charset=UTF-8' },
    { isBase64Encoded: true, contentType: null },
  ])(
    'uses the expected default content type for base64=$isBase64Encoded',
    async ({ isBase64Encoded, contentType }) => {
      // Prepare
      const app = new Router();
      const text = 'Hello, 世界';
      const event = createEvent('/body', 'POST');
      event.body = isBase64Encoded
        ? Buffer.from(text).toString('base64')
        : text;
      event.isBase64Encoded = isBase64Encoded;
      app.post('/body', async ({ req }) => ({
        text: await req.text(),
        contentType: req.headers.get('content-type'),
      }));

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(JSON.parse(result.body ?? '')).toEqual({ text, contentType });
    }
  );

  it.each(['get', 'head'])('ignores a base64 body for %s', async (method) => {
    // Prepare
    const app = new Router();
    const handler = ({ req }: { req: Request }) => ({
      hasBody: req.body !== null,
    });
    app.get('/body', handler);
    app.head('/body', handler);
    const event = createEvent('/body', method);
    event.body = Buffer.from([0xff, 0x00]).toString('base64');
    event.isBase64Encoded = true;

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '')).toEqual({ hasBody: false });
  });

  it('routes a lowercase patch method with the original event context', async () => {
    // Prepare
    const app = new Router();
    const event = createEvent('/test', 'patch');
    app.patch('/test', (reqCtx) => ({
      method: reqCtx.req.method,
      responseType: reqCtx.responseType,
      sameEvent: reqCtx.event === event,
      sameContext: reqCtx.context === context,
    }));

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '')).toEqual({
      method: 'PATCH',
      responseType,
      sameEvent: true,
      sameContext: true,
    });
  });

  it('validates a base64 JSON request and its response', async () => {
    // Prepare
    const app = new Router();
    const event = createEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = Buffer.from(JSON.stringify({ name: '世界' })).toString(
      'base64'
    );
    event.isBase64Encoded = true;
    app.post(
      '/users',
      async (reqCtx) => ({
        name: reqCtx.valid.req.body.name,
        original: await reqCtx.req.text(),
      }),
      {
        validation: {
          req: { body: z.object({ name: z.string() }) },
          res: {
            body: z.object({
              name: z.string(),
              original: z.string(),
            }),
          },
        },
      }
    );

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '')).toEqual({
      name: '世界',
      original: JSON.stringify({ name: '世界' }),
    });
  });

  it.each<{ headers: Record<string, string>; failure: string }>([
    { headers: { Host: 'invalid host' }, failure: 'URL' },
    { headers: { 'invalid header': 'value' }, failure: 'header' },
  ])(
    'rejects $failure construction errors before middleware',
    async ({ headers }) => {
      // Prepare
      const app = new Router();
      const middleware = vi.fn();
      const errorHandler = vi.fn(async () => ({ handled: true }));
      app.use(middleware);
      app.errorHandler(TypeError, errorHandler);
      const event = createEvent('/test', 'GET', headers);

      // Act & Assess
      await expect(app.resolve(event, context)).rejects.toThrow(TypeError);
      expect(middleware).not.toHaveBeenCalled();
      expect(errorHandler).not.toHaveBeenCalled();
    }
  );

  it('returns 405 before constructing headers or the URL', async () => {
    // Prepare
    const app = new Router();
    const middleware = vi.fn();
    const errorHandler = vi.fn(async () => ({ handled: true }));
    app.use(middleware);
    app.errorHandler(Error, errorHandler);
    const event = createEvent('/test', 'TRACE', {
      Host: 'invalid host',
      'invalid header': 'value',
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(405);
    expect(result.body).toBe('');
    expect(middleware).not.toHaveBeenCalled();
    expect(errorHandler).not.toHaveBeenCalled();
  });
  it.each([
    { case: 'a dot-dot segment', path: '/public/../admin' },
    { case: 'a dot segment', path: '/public/./../admin' },
    { case: 'an encoded dot-dot segment', path: '/public/%2e%2e/admin' },
    {
      case: 'a mixed-case encoded dot-dot segment',
      path: '/public/%2E./admin',
    },
    { case: 'a trailing dot-dot segment', path: '/admin/x/..' },
    { case: 'a backslash', path: String.raw`/public\..\admin` },
    { case: 'a tab', path: '/ad\tmin' },
    { case: 'a carriage return', path: '/ad\rmin' },
    { case: 'a line feed', path: '/ad\nmin' },
    { case: 'a question mark', path: '/admin?x=1' },
    { case: 'a hash', path: '/admin#x' },
    { case: 'a trailing space', path: '/admin ' },
    { case: 'a trailing control character', path: '/admin\u0000' },
  ])('does not route a path with $case', async ({ path }) => {
    // Prepare
    const app = new Router();
    const handler = vi.fn(() => ({ ok: true }));
    const routeMiddleware = vi.fn(async ({ next }) => {
      await next();
    });
    app.get('/admin', [routeMiddleware], handler);
    app.get('/public/:name', [routeMiddleware], handler);

    // Act
    const result = await app.resolve(createEvent(path, 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(404);
    expect(handler).not.toHaveBeenCalled();
    expect(routeMiddleware).not.toHaveBeenCalled();
  });

  it('does not route a rewritten path when streaming', async () => {
    // Prepare
    const app = new Router();
    const handler = vi.fn(() => ({ ok: true }));
    app.get('/admin', handler);
    const responseStream = new ResponseStream();

    // Act
    await app.resolveStream(createEvent('/public/../admin', 'GET'), context, {
      responseStream,
    });

    // Assess
    const output = responseStream.getBuffer();
    const prelude = JSON.parse(
      output.subarray(0, output.indexOf(Buffer.alloc(8))).toString()
    );
    expect(prelude.statusCode).toBe(404);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    { path: '/v1.2/file.json', route: '/v1.2/file.json', params: {} },
    { path: '/files/..x', route: '/files/:name', params: { name: '..x' } },
    { path: '/files/.env', route: '/files/:name', params: { name: '.env' } },
    { path: '/files/a%2Fb', route: '/files/:name', params: { name: 'a/b' } },
    { path: '/files/a%2fb', route: '/files/:name', params: { name: 'a/b' } },
    { path: '/files/a%250A', route: '/files/:name', params: { name: 'a%0A' } },
    { path: '/files/a%2e%2e', route: '/files/:name', params: { name: 'a..' } },
    { path: '/admin/', route: '/admin', params: {} },
    { path: '/', route: '/', params: {} },
  ])('routes $path as before', async ({ path, route, params }) => {
    // Prepare
    const app = new Router();
    app.get(route as Path, ({ params }) => ({ params }));

    // Act
    const result = await app.resolve(createEvent(path, 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '')).toEqual({ params });
  });
});

describe('Structured request URLs (V1)', () => {
  it('preserves repeated query values and their encoding', async () => {
    // Prepare
    const app = new Router();
    const event = createTestEvent('/test', 'GET', {
      Host: 'api.example.com',
    });
    event.queryStringParameters = {
      tag: 'second',
      space: 'a b',
      encoded: 'a%20b',
    };
    event.multiValueQueryStringParameters = {
      tag: ['first', 'second', 'first'],
    };
    app.get('/test', ({ req }) => ({ url: req.url }));

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(JSON.parse(result.body ?? '')).toEqual({
      url: 'https://api.example.com/test?space=a+b&encoded=a%2520b&tag=first&tag=second&tag=first',
    });
  });

  it('does not route a path starting with two slashes', async () => {
    // Prepare
    const app = new Router();
    const handler = vi.fn(() => ({ ok: true }));
    const event = createTestEvent('//other.example/test', 'GET', {
      Host: 'api.example.com',
    });
    app.get('/test', handler);

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(404);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('Structured request URLs (ALB)', () => {
  it.each([
    {
      mode: 'single-value query parameters',
      queryStringParameters: {
        'filter%5Bname%5D': 'red%20shoes',
        reserved: 'a%26b%3Dc%23d%2Be',
        space: 'red+shoes',
        empty: '',
      },
      multiValueQueryStringParameters: undefined,
      expected:
        'filter%5Bname%5D=red%20shoes&reserved=a%26b%3Dc%23d%2Be&space=red+shoes&empty=',
    },
    {
      mode: 'multi-value query parameters',
      queryStringParameters: {
        tag: 'ignored',
        fallback: 'single%20value',
        'filter%5Bname%5D': 'ignored',
      },
      multiValueQueryStringParameters: {
        tag: ['first%20value', 'second%2Bvalue', ''],
        fallback: [],
        missing: undefined,
        'filter%5Bname%5D': ['red%20shoes'],
      },
      expected:
        'fallback=single%20value&tag=first%20value&tag=second%2Bvalue&tag=&filter%5Bname%5D=red%20shoes',
    },
  ])(
    'preserves encoded names and values from $mode',
    async ({
      queryStringParameters,
      multiValueQueryStringParameters,
      expected,
    }) => {
      // Prepare
      const app = new Router();
      const event = createTestALBEvent('/test', 'GET', {
        Host: 'api.example.com',
      });
      event.queryStringParameters = queryStringParameters;
      event.multiValueQueryStringParameters = multiValueQueryStringParameters;
      app.get('/test', ({ req }) => ({ url: req.url }));

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(JSON.parse(result.body ?? '')).toEqual({
        url: `https://api.example.com/test?${expected}`,
      });
    }
  );

  it('decodes query names and values once when the handler reads them', async () => {
    // Prepare
    const app = new Router();
    const event = createTestALBEvent('/search', 'GET', {
      Host: 'api.example.com',
    });
    event.queryStringParameters = {
      q: 'red%20shoes',
      email: 'a%2Bb%40x.com',
      'filter%5Bname%5D': 'boots',
    };
    app.get('/search', ({ req }) => {
      const { searchParams } = new URL(req.url);
      return {
        q: searchParams.get('q'),
        email: searchParams.get('email'),
        filter: searchParams.get('filter[name]'),
      };
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(JSON.parse(result.body ?? '')).toEqual({
      q: 'red shoes',
      email: 'a+b@x.com',
      filter: 'boots',
    });
  });

  it('does not route a path starting with two slashes', async () => {
    // Prepare
    const app = new Router();
    const handler = vi.fn(() => ({ ok: true }));
    const event = createTestALBEvent('//other.example/test', 'GET', {
      Host: 'api.example.com',
    });
    app.get('/test', handler);

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(404);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('Raw request URLs and cookies (V2)', () => {
  it.each([
    { path: '/search/a b', expected: 'a b' },
    { path: '/search/café', expected: 'café' },
  ])(
    'routes a decoded path like $path as before',
    async ({ path, expected }) => {
      // Prepare
      const app = new Router();
      app.get('/search/:query', ({ params }) => ({ query: params.query }));

      // Act
      const result = await app.resolve(createTestEventV2(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body ?? '')).toEqual({ query: expected });
    }
  );

  it('preserves raw query spelling and repeated values', async () => {
    // Prepare
    const app = new Router();
    const event = createTestEventV2('/test', 'GET');
    event.rawQueryString = 'q=a%20b&literal=%2f&tag=one&tag=two&flag&tilde=~';
    event.queryStringParameters = { tag: 'one,two' };
    app.get('/test', ({ req }) => ({ url: req.url }));

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(JSON.parse(result.body ?? '')).toEqual({
      url: `https://api.example.com/test?${event.rawQueryString}`,
    });
  });

  it('keeps a path starting with two slashes on the original host', async () => {
    // Prepare
    const app = new Router();
    const event = createTestEventV2('//other.example/test', 'GET');
    app.get('//other.example/test', ({ req }) => ({ url: req.url }));

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(JSON.parse(result.body ?? '')).toEqual({
      url: 'https://api.example.com//other.example/test',
    });
  });

  it.each([
    { cookies: [], expected: '' },
    {
      cookies: ['session=abc', 'theme=dark'],
      expected: 'session=abc; theme=dark',
    },
  ])(
    'uses the cookies array over the Cookie header: $expected',
    async ({ cookies, expected }) => {
      // Prepare
      const app = new Router();
      const event = createTestEventV2('/test', 'GET', {
        Cookie: 'previous=value',
      });
      event.cookies = cookies;
      app.get('/test', ({ req }) => ({ cookie: req.headers.get('cookie') }));

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(JSON.parse(result.body ?? '')).toEqual({ cookie: expected });
    }
  );
});
