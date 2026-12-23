import { deflateSync, gunzipSync, gzipSync } from 'node:zlib';
import context from '@aws-lambda-powertools/testing-utils/context';
import { beforeEach, describe, expect, it } from 'vitest';
import { streamify } from '../../../../src/http/index.js';
import { compress, cors } from '../../../../src/http/middleware/index.js';
import { Router } from '../../../../src/http/Router.js';
import {
  createSettingHeadersMiddleware,
  createTestEvent,
  createTestEventV2,
  ResponseStream,
} from '../helpers.js';

describe('Compress Middleware', () => {
  const event = createTestEvent('/test', 'GET');
  let app: Router;
  const body = { test: 'x'.repeat(2000) };

  const createDeflateApp = () => {
    const application = new Router();
    application.get(
      '/test',
      [
        compress({ encoding: 'deflate' }),
        createSettingHeadersMiddleware({ 'content-length': '2000' }),
      ],
      () => body
    );
    return application;
  };

  beforeEach(() => {
    app = new Router();
    app.use(compress());
    app.use(
      createSettingHeadersMiddleware({
        'content-length': '2000',
      })
    );
  });

  it('compresses response when conditions are met', async () => {
    // Prepare
    app.get('/test', () => {
      return body;
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBe('gzip');
    expect(result.headers?.['content-length']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(true);
    expect(result.body).toEqual(
      gzipSync(JSON.stringify(body)).toString('base64')
    );
  });

  it('skips compression when content is below threshold', async () => {
    // Prepare
    const application = new Router();
    application.get(
      '/test',
      [
        compress({ threshold: 1024 }),
        createSettingHeadersMiddleware({
          'content-length': '1',
        }),
      ],
      () => {
        return { test: 'x' };
      }
    );

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('skips compression when content is below threshold and content-length is not set', async () => {
    // Prepare
    const application = new Router();
    const smallBody = { message: 'Small' };

    application.use(compress({ threshold: 100 }));
    application.get('/test', () => {
      return smallBody;
    });

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('skips compression for HEAD requests', async () => {
    // Prepare
    const headEvent = createTestEvent('/test', 'HEAD');
    app.head('/test', () => {
      return body;
    });

    // Act
    const result = await app.resolve(headEvent, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('skips compression when already encoded', async () => {
    // Prepare
    const application = new Router();
    application.get(
      '/test',
      [
        compress({
          encoding: 'deflate',
        }),
        compress({
          encoding: 'gzip',
        }),
        createSettingHeadersMiddleware({
          'content-length': '2000',
        }),
      ],
      () => {
        return body;
      }
    );

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toEqual('gzip');
    expect(result.isBase64Encoded).toBe(true);
    expect(result.body).toBe(gzipSync(JSON.stringify(body)).toString('base64'));
  });

  it('skips compression when cache-control no-transform is set', async () => {
    // Prepare
    const application = new Router();
    application.get(
      '/test',
      [
        compress(),
        createSettingHeadersMiddleware({
          'content-length': '2000',
          'cache-control': 'no-transform',
        }),
      ],
      () => {
        return body;
      }
    );

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('compresses early return middleware', async () => {
    // Prepare
    const application = new Router();
    const largeMwBody = { test: 'y'.repeat(2000) };

    application.get(
      '/test',
      [
        compress({
          encoding: 'gzip',
        }),
        async () => {
          return largeMwBody;
        },
      ],
      () => {
        return body;
      }
    );

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.isBase64Encoded).toBe(true);
    expect(result.headers).toEqual({
      'content-encoding': 'gzip',
      'content-type': 'application/json',
      vary: 'Accept-Encoding',
    });
    expect(
      gunzipSync(Buffer.from(result.body, 'base64')).toString('utf8')
    ).toEqual(JSON.stringify(largeMwBody));
  });

  it('uses specified encoding when provided', async () => {
    // Prepare
    const application = new Router();
    application.get(
      '/test',
      [
        compress({
          encoding: 'deflate',
        }),
        createSettingHeadersMiddleware({
          'content-length': '2000',
        }),
      ],
      () => {
        return body;
      }
    );

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBe('deflate');
    expect(result.isBase64Encoded).toBe(true);
    expect(result.body).toBe(
      deflateSync(JSON.stringify(body)).toString('base64')
    );
  });

  it.each([
    { compressed: true, contentType: 'text/html; charset=utf-8' },
    { compressed: true, contentType: 'application/json' },
    { compressed: true, contentType: 'application/javascript' },
    { compressed: true, contentType: 'application/xml' },
    { compressed: true, contentType: 'application/problem+json' },
    { compressed: true, contentType: 'image/svg+xml' },
    { compressed: false, contentType: 'image/png' },
    { compressed: false, contentType: 'application/octet-stream' },
    { compressed: false, contentType: 'application/zip' },
  ])(
    'returns compressed: $compressed for content type "$contentType"',
    async ({ compressed, contentType }) => {
      // Prepare
      const application = new Router();
      application.use(compress());
      application.get(
        '/test',
        () =>
          new Response('x'.repeat(2000), {
            headers: { 'content-type': contentType },
          })
      );

      // Act
      const result = await application.resolve(event, context);

      // Assess
      expect(result.headers?.['content-encoding']).toBe(
        compressed ? 'gzip' : undefined
      );
      expect(result.headers?.vary).toBe(
        compressed ? 'Accept-Encoding' : undefined
      );
    }
  );

  it('does not compress a response without a content type', async () => {
    // Prepare
    const application = new Router();
    application.use(compress());
    application.use(async ({ reqCtx, next }) => {
      await next();
      reqCtx.res.headers.delete('content-type');
    });
    application.get('/test', () => body);

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.['content-encoding']).toBeUndefined();
  });

  it('does not compress if Accept-Encoding is set to identity', async () => {
    const noCompressionEvent = createTestEvent('/test', 'GET', {
      'Accept-Encoding': 'identity',
    });
    app.get('/test', () => {
      return body;
    });

    // Act
    const result = await app.resolve(noCompressionEvent, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('does not compress when Accept-Encoding includes gzip with q=0', async () => {
    // Prepare
    const noCompressionEvent = createTestEvent('/test', 'GET', {
      'Accept-Encoding': 'gzip;q=0',
    });
    app.get('/test', () => body);

    // Act
    const result = await app.resolve(noCompressionEvent, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('compresses when Accept-Encoding includes gzip and identity', async () => {
    // Prepare
    const compressionEvent = createTestEvent('/test', 'GET', {
      'Accept-Encoding': 'gzip, identity',
    });
    app.get('/test', () => body);

    // Act
    const result = await app.resolve(compressionEvent, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['content-encoding']).toBe('gzip');
    expect(result.isBase64Encoded).toBe(true);
  });

  it.each([
    { compressed: false, header: '' },
    { compressed: true, header: 'GZIP' },
    { compressed: true, header: 'x-gzip' },
    { compressed: true, header: 'x-Gzip' },
    { compressed: false, header: 'x-gzip;q=0, *;q=1' },
    { compressed: false, header: 'gzip;Q=0' },
    {
      compressed: false,
      header: 'gzip ; q=0.5 , identity',
    },
    {
      compressed: true,
      header: 'gzip;q=1, identity;q=0.1',
    },
    {
      compressed: true,
      header: 'gzip;q=0.5, identity;q=0.5',
    },
    { compressed: false, header: 'gzip ; q=0' },
    { compressed: false, header: 'gzipx, x-deflate' },
    { compressed: true, header: ', ,gzip' },
    { compressed: false, header: 'gzip;q=' },
    { compressed: false, header: 'gzip;q=invalid' },
    { compressed: false, header: 'gzip;q=Infinity' },
    { compressed: true, header: 'gzip;q=1.1' },
    { compressed: false, header: 'gzip;q=-1' },
    { compressed: true, header: 'gzip;q=0.5, identity;q=0' },
    { compressed: true, header: 'gzip;\tq=0.5\t, identity;q=0' },
    { compressed: true, header: 'gzip;q=1.0000' },
    { compressed: false, header: 'gzip;q=1e-1' },
    { compressed: false, header: 'gzip;q=0x1' },
    { compressed: false, header: 'gzip;q=0o1' },
    { compressed: false, header: 'gzip;q=0b1' },
    { compressed: true, header: 'gzip;q=0.1234, identity;q=0' },
    { compressed: true, header: 'gzip;q= 0.5, identity;q=0' },
    { compressed: true, header: 'gzip;q = 0.5, identity;q=0' },
    { compressed: true, header: 'gzip;q=.5, identity;q=0' },
    { compressed: false, header: 'gzip;q=1foo' },
    { compressed: false, header: 'gzip;q=NaN' },
    { compressed: false, header: 'gzip;q=0.5=bad' },
    { compressed: false, header: 'gzip;q =0' },
    { compressed: false, header: 'gzip;q' },
    { compressed: false, header: 'gzip;q=0..' },
    { compressed: false, header: 'gzip;q=0.' },
    { compressed: true, header: 'gzip;q=1.' },
    { compressed: true, header: 'gzip;q=1.000' },
    { compressed: true, header: 'gzip;q=0.001, identity;q=0' },
    { compressed: true, header: 'gzip;foo=bar' },
    { compressed: true, header: 'gzip;foo=bar;q=1' },
    { compressed: false, header: 'gzip;q=0, *;q=1' },
    { compressed: false, header: 'gzip;q=invalid, *;q=1' },
    { compressed: false, header: '*;q=0' },
    { compressed: true, header: 'identity;q=0, *;q=1' },
    { compressed: false, header: 'gzip;q=0, gzip' },
    { compressed: false, header: '*;q=0, *' },
    { compressed: true, header: '*;q=0, gzip' },
    { compressed: true, header: 'identity;q=0, gzip' },
    { compressed: false, header: 'gzip;q=0.5' },
    { compressed: false, header: 'gzip;q=0.9, deflate;q=0.1' },
    { compressed: true, header: 'gzip;q=0.5, identity;q=0.4' },
  ])(
    'returns compressed: $compressed for Accept-Encoding "$header"',
    async ({ compressed, header }) => {
      // Prepare
      const acceptEncodingEvent = createTestEvent('/test', 'GET', {
        'Accept-Encoding': header,
      });
      app.get('/test', () => body);

      // Act
      const result = await app.resolve(acceptEncodingEvent, context);

      // Assess
      expect(result.statusCode).toBe(200);
      expect(result.headers?.['content-encoding']).toBe(
        compressed ? 'gzip' : undefined
      );
      expect(result.isBase64Encoded).toBe(compressed);
    }
  );

  it('compresses with deflate when Accept-Encoding accepts deflate', async () => {
    // Prepare
    const application = createDeflateApp();
    const deflateEvent = createTestEvent('/test', 'GET', {
      'Accept-Encoding': 'deflate',
    });

    // Act
    const result = await application.resolve(deflateEvent, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['content-encoding']).toBe('deflate');
    expect(result.isBase64Encoded).toBe(true);
  });

  it('does not negotiate down to an accepted encoding other than the configured one', async () => {
    // Prepare
    const application = createDeflateApp();
    const gzipOnlyEvent = createTestEvent('/test', 'GET', {
      'Accept-Encoding': 'gzip',
    });

    // Act
    const result = await application.resolve(gzipOnlyEvent, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['content-encoding']).toBeUndefined();
    expect(result.isBase64Encoded).toBe(false);
  });

  it('skips compression and content-length in streaming mode', async () => {
    // Prepare
    const application = new Router();
    application.use(compress());
    application.get('/test', () => body);

    const handler = streamify(application);
    const responseStream = new ResponseStream();

    // Act
    const result = await handler(event, responseStream, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.headers['content-encoding']).toBeUndefined();
    expect(result.headers['content-length']).toBeUndefined();
    expect(result.body).toBe(JSON.stringify(body));
    expect(result.body).not.toBe(
      gzipSync(JSON.stringify(body)).toString('base64')
    );
  });
  it.each([
    {
      case: 'the response is compressed',
      method: 'GET',
      acceptEncoding: 'gzip',
    },
    {
      case: 'the client does not accept the encoding',
      method: 'GET',
      acceptEncoding: 'identity',
    },
    {
      case: 'the request method is HEAD',
      method: 'HEAD',
      acceptEncoding: 'gzip',
    },
  ])(
    'sets the vary header to Accept-Encoding when $case',
    async ({ method, acceptEncoding }) => {
      // Prepare
      const varyEvent = createTestEvent('/test', method, {
        'Accept-Encoding': acceptEncoding,
      });
      app.get('/test', () => body);
      app.head('/test', () => body);

      // Act
      const result = await app.resolve(varyEvent, context);

      // Assess
      expect(result.headers?.vary).toBe('Accept-Encoding');
    }
  );

  it.each<{ case: string; headers: Record<string, string> }>([
    {
      case: 'the content is below the threshold',
      headers: { 'content-length': '1' },
    },
    {
      case: 'the response is already encoded',
      headers: { 'content-length': '2000', 'content-encoding': 'br' },
    },
    {
      case: 'cache-control no-transform is set',
      headers: { 'content-length': '2000', 'cache-control': 'no-transform' },
    },
  ])('does not set the vary header when $case', async ({ headers }) => {
    // Prepare
    const application = new Router();
    application.get(
      '/test',
      [compress(), createSettingHeadersMiddleware(headers)],
      () => body
    );

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.vary).toBeUndefined();
  });

  it('does not set the vary header when the response has no body', async () => {
    // Prepare
    const application = new Router();
    application.use(compress());
    application.get('/test', () => new Response(null, { status: 204 }));

    // Act
    const result = await application.resolve(event, context);

    // Assess
    expect(result.headers?.vary).toBeUndefined();
  });

  it('does not set the vary header in streaming mode', async () => {
    // Prepare
    const application = new Router();
    application.use(compress());
    application.get('/test', () => body);

    const handler = streamify(application);
    const responseStream = new ResponseStream();

    // Act
    const result = await handler(event, responseStream, context);

    // Assess
    expect(result.headers.vary).toBeUndefined();
  });

  it.each([
    { existing: 'Origin', expected: 'Origin, Accept-Encoding' },
    {
      existing: 'Origin, Accept-Language',
      expected: 'Origin, Accept-Language, Accept-Encoding',
    },
    { existing: 'accept-encoding', expected: 'accept-encoding' },
    {
      existing: 'Origin, Accept-Encoding',
      expected: 'Origin, Accept-Encoding',
    },
    { existing: '*', expected: '*' },
    { existing: 'Origin, *', expected: 'Origin, *' },
    { existing: '', expected: 'Accept-Encoding' },
  ])(
    'combines an existing vary header "$existing" into "$expected"',
    async ({ existing, expected }) => {
      // Prepare
      const application = new Router();
      application.get(
        '/test',
        [
          compress(),
          createSettingHeadersMiddleware({
            'content-length': '2000',
            vary: existing,
          }),
        ],
        () => body
      );

      // Act
      const result = await application.resolve(
        createTestEventV2('/test', 'GET', { 'accept-encoding': 'gzip' }),
        context
      );

      // Assess
      expect(result.headers?.vary).toBe(expected);
    }
  );

  it('keeps the vary header set by the cors middleware', async () => {
    // Prepare
    const application = new Router();
    application.use(cors({ origin: ['https://example.com'] }));
    application.use(compress());
    application.get('/test', () => body);

    // Act
    const result = await application.resolve(
      createTestEventV2('/test', 'GET', {
        origin: 'https://example.com',
        'accept-encoding': 'gzip',
      }),
      context
    );

    // Assess
    expect(result.headers?.['content-encoding']).toBe('gzip');
    expect(result.headers?.vary).toBe('Origin, Accept-Encoding');
  });
});
