import { Readable } from 'node:stream';
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib';
import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import context from '@aws-lambda-powertools/testing-utils/context';
import { describe, expect, it, vi } from 'vitest';
import { HttpStatusText } from '../../../../src/http/constants.js';
import { InvalidEventError } from '../../../../src/http/errors.js';
import {
  HttpStatusCodes,
  HttpVerbs,
  InvalidRoutePathError,
  Router,
} from '../../../../src/http/index.js';
import type { Path } from '../../../../src/types/http.js';
import {
  createTestALBEvent,
  createTestALBMultiValueEvent,
  createTestEvent,
  createTestEventV2,
} from '../helpers.js';

describe.each([
  { version: 'V1', createEvent: createTestEvent },
  { version: 'V2', createEvent: createTestEventV2 },
  { version: 'ALB', createEvent: createTestALBEvent },
])('Class: Router - Basic Routing ($version)', ({ version, createEvent }) => {
  it('preserves every cookie from a returned Response', async () => {
    // Prepare
    const app = new Router();
    const cookies = ['a=1; Path=/', 'b=2; Path=/'];
    app.get('/login', () => {
      const headers = new Headers();
      for (const cookie of cookies) headers.append('set-cookie', cookie);
      return new Response('ok', { headers });
    });

    // Act
    const result = await app.resolve(createEvent('/login', 'GET'), context);

    // Assess
    expect(result).toMatchObject(
      version === 'V2'
        ? { cookies }
        : { multiValueHeaders: { 'set-cookie': cookies } }
    );
    expect(result.headers).not.toHaveProperty('set-cookie');
  });

  it('keeps middleware cookies alongside returned Response cookies', async () => {
    // Prepare
    const app = new Router();
    app.use(async ({ reqCtx, next }) => {
      reqCtx.res.headers.append('Set-Cookie', 'middleware=1; Path=/');
      reqCtx.res.headers.set('x-source', 'middleware');
      reqCtx.res.headers.set('x-context', 'preserved');
      await next();
    });
    app.get('/login', () => {
      const headers = new Headers({ 'x-source': 'handler' });
      headers.append('Set-Cookie', 'a=1; Path=/');
      headers.append('Set-Cookie', 'b=2; Path=/');
      return new Response('ok', { headers });
    });

    // Act
    const result = await app.resolve(createEvent('/login', 'GET'), context);

    // Assess
    const cookies = ['middleware=1; Path=/', 'a=1; Path=/', 'b=2; Path=/'];
    expect(result).toMatchObject(
      version === 'V2'
        ? { cookies }
        : { multiValueHeaders: { 'set-cookie': cookies } }
    );
    expect(result.headers).toMatchObject({
      'x-source': 'handler',
      'x-context': 'preserved',
    });
  });

  it('keeps a cookie with an Expires date as one cookie', async () => {
    // Prepare
    const app = new Router();
    const cookie = 'a=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT; Path=/';
    app.get('/login', () => ({
      statusCode: 200,
      body: 'ok',
      cookies: [cookie],
    }));

    // Act
    const result = await app.resolve(createEvent('/login', 'GET'), context);

    // Assess
    expect(result).toMatchObject(
      version === 'V2'
        ? { cookies: [cookie] }
        : { headers: { 'set-cookie': cookie } }
    );
    expect(result).not.toHaveProperty('multiValueHeaders');
  });

  it('splits cookies joined with a comma in one Set-Cookie header', async () => {
    // Prepare
    const app = new Router();
    app.get('/login', () => ({
      statusCode: 200,
      body: 'ok',
      headers: {
        'set-cookie':
          'a=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT; Path=/, b=2; Path=/',
      },
    }));

    // Act
    const result = await app.resolve(createEvent('/login', 'GET'), context);

    // Assess
    const cookies = [
      'a=1; Expires=Wed, 21 Oct 2015 07:28:00 GMT; Path=/',
      'b=2; Path=/',
    ];
    expect(result).toMatchObject(
      version === 'V2'
        ? { cookies }
        : { multiValueHeaders: { 'set-cookie': cookies } }
    );
  });

  it.each([200, 204, 205, 304])(
    'preserves status %i for a proxy result with an empty string body',
    async (statusCode) => {
      // Prepare
      const app = new Router();
      app.get('/empty', () => ({ statusCode, body: '' }));

      // Act
      const result = await app.resolve(createEvent('/empty', 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(statusCode);
      expect(result.body).toBe('');
    }
  );

  it.each([204, 205, 304])(
    'preserves status %i for a proxy result with an omitted body',
    async (statusCode) => {
      // Prepare
      const app = new Router();
      app.get('/empty', () => ({ statusCode }));

      // Act
      const result = await app.resolve(createEvent('/empty', 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(statusCode);
      expect(result.body).toBe('');
    }
  );

  const httpMethods = [
    ['GET', 'get'],
    ['POST', 'post'],
    ['PUT', 'put'],
    ['PATCH', 'patch'],
    ['DELETE', 'delete'],
    ['HEAD', 'head'],
    ['OPTIONS', 'options'],
  ] as const;
  it.each(httpMethods)(
    'routes %s requests with object response',
    async (method, verb) => {
      // Prepare
      const app = new Router();
      app[verb]('/test', async () => ({ result: `${verb}-test` }));

      // Act
      const actual = await app.resolve(createEvent('/test', method), context);

      // Assess
      expect(actual.statusCode).toBe(200);
      expect(actual.body).toBe(JSON.stringify({ result: `${verb}-test` }));
      expect(actual.headers?.['content-type']).toBe('application/json');
      expect(actual.isBase64Encoded).toBe(false);
    }
  );

  it.each(httpMethods)(
    'routes %s requests with array response',
    async (method, verb) => {
      // Prepare
      const app = new Router();
      app[verb]('/test', async () => [
        { id: 1, result: `${verb}-test-1` },
        { id: 2, result: `${verb}-test-2` },
      ]);

      // Act
      const actual = await app.resolve(createEvent('/test', method), context);

      // Assess
      expect(actual.statusCode).toBe(200);
      expect(actual.body).toBe(
        JSON.stringify([
          { id: 1, result: `${verb}-test-1` },
          { id: 2, result: `${verb}-test-2` },
        ])
      );
      expect(actual.headers?.['content-type']).toBe('application/json');
      expect(actual.isBase64Encoded).toBe(false);
    }
  );

  it('auto-serializes a JSON object body in ExtendedAPIGatewayProxyResult', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: HttpStatusCodes.OK,
      body: { message: 'hello' },
    }));

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.OK);
    expect(result.body).toBe(JSON.stringify({ message: 'hello' }));
    expect(result.headers?.['content-type']).toContain('application/json');
  });

  it('does not double-encode a pre-serialized string body in ExtendedAPIGatewayProxyResult', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: HttpStatusCodes.OK,
      body: JSON.stringify({ message: 'hello' }),
    }));

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.body).toBe('{"message":"hello"}');
  });

  it.each([['CONNECT'], ['TRACE']])(
    'throws MethodNotAllowedError for %s requests',
    async (method) => {
      // Prepare
      const app = new Router();

      // Act & Assess
      const result = await app.resolve(createEvent('/test', method), context);

      expect(result.statusCode).toBe(HttpStatusCodes.METHOD_NOT_ALLOWED);
      expect(result.body ?? '').toBe('');
    }
  );

  it('accepts multiple HTTP methods', async () => {
    // Act
    const app = new Router();
    app.route(async () => ({ result: 'route-test' }), {
      path: '/test',
      method: [HttpVerbs.GET, HttpVerbs.POST],
    });

    // Act
    const getResult = await app.resolve(
      createEvent('/test', HttpVerbs.GET),
      context
    );
    const postResult = await app.resolve(
      createEvent('/test', HttpVerbs.POST),
      context
    );

    // Assess
    expect(getResult.statusCode).toBe(200);
    expect(getResult.body).toBe(JSON.stringify({ result: 'route-test' }));
    expect(getResult.headers?.['content-type']).toBe('application/json');
    expect(getResult.isBase64Encoded).toBe(false);

    expect(postResult.statusCode).toBe(200);
    expect(postResult.body).toBe(JSON.stringify({ result: 'route-test' }));
    expect(postResult.headers?.['content-type']).toBe('application/json');
    expect(postResult.isBase64Encoded).toBe(false);
  });

  it('passes request, event, and context to functional route handlers', async () => {
    // Prepare
    const app = new Router();
    const testEvent = createEvent('/test', 'GET');

    app.get('/test', (reqCtx) => {
      return {
        hasRequest: reqCtx.req instanceof Request,
        hasEvent: reqCtx.event === testEvent,
        hasContext: reqCtx.context === context,
      };
    });

    // Act
    const result = await app.resolve(testEvent, context);
    const actual = JSON.parse(result.body ?? '{}');

    // Assess
    expect(actual.hasRequest).toBe(true);
    expect(actual.hasEvent).toBe(true);
    expect(actual.hasContext).toBe(true);
  });

  it('throws an invalid event error for non-API Gateway events', async () => {
    // Prepare
    const app = new Router();
    const nonApiGatewayEvent = { Records: [] }; // SQS-like event

    // Act & Assess
    await expect(app.resolve(nonApiGatewayEvent, context)).rejects.toThrowError(
      InvalidEventError
    );
  });

  it('routes to the prefixed path when having a shared prefix defined', async () => {
    // Prepare
    const app = new Router({
      prefix: '/todos',
    });
    app.post('/', () => {
      return { actualPath: '/todos' };
    });
    app.get('/:todoId', (reqCtx) => {
      return { actualPath: `/todos/${reqCtx.params.todoId}` };
    });

    // Act
    const createResult = await app.resolve(
      createEvent('/todos', 'POST'),
      context
    );
    const getResult = await app.resolve(
      createEvent('/todos/1', 'GET'),
      context
    );

    // Assess
    expect(JSON.parse(createResult.body ?? '{}').actualPath).toBe('/todos');
    expect(JSON.parse(getResult.body ?? '{}').actualPath).toBe('/todos/1');
  });

  it('matches a root route registered under a prefix for both /prefix and /prefix/', async () => {
    // Prepare
    const app = new Router({ prefix: '/api' });
    app.get('/', () => ({ root: true }));

    // Act
    const noSlash = await app.resolve(createEvent('/api', 'GET'), context);
    const trailingSlash = await app.resolve(
      createEvent('/api/', 'GET'),
      context
    );

    // Assess
    expect(noSlash.statusCode).toBe(200);
    expect(JSON.parse(noSlash.body ?? '{}')).toEqual({ root: true });
    expect(trailingSlash.statusCode).toBe(200);
    expect(JSON.parse(trailingSlash.body ?? '{}')).toEqual({ root: true });
  });

  it('routes correctly when prefix accidentally ends with a slash', async () => {
    // Prepare: prefix ends with `/` — the registered route id should not
    // contain `//` and incoming requests should still match.
    const app = new Router({ prefix: '/api/' });
    app.get('/users', () => ({ users: [] }));

    // Act
    const result = await app.resolve(createEvent('/api/users', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '{}')).toEqual({ users: [] });
  });

  it('routes to the included router when using split routers', async () => {
    // Prepare
    const todoRouter = new Router({ logger: console });
    todoRouter.use(async ({ next }) => {
      console.log('todoRouter middleware');
      await next();
    });
    todoRouter.get('/', async () => ({ api: 'listTodos' }));
    todoRouter.notFound(async () => ({
      error: 'Route not found',
    }));
    const consoleLogSpy = vi.spyOn(console, 'log');
    const consoleWarnSpy = vi.spyOn(console, 'warn');

    const app = new Router();
    app.use(async ({ next }) => {
      console.log('app middleware');
      await next();
    });
    app.get('/todos', async () => ({ api: 'rootTodos' }));
    app.get('/', async () => ({ api: 'root' }));
    app.includeRouter(todoRouter, { prefix: '/todos' });

    // Act
    const rootResult = await app.resolve(createEvent('/', 'GET'), context);
    const listTodosResult = await app.resolve(
      createEvent('/todos', 'GET'),
      context
    );
    const notFoundResult = await app.resolve(
      createEvent('/non-existent', 'GET'),
      context
    );

    // Assert
    expect(JSON.parse(rootResult.body ?? '{}').api).toEqual('root');
    expect(JSON.parse(listTodosResult.body ?? '{}').api).toEqual('listTodos');
    expect(JSON.parse(notFoundResult.body ?? '{}').error).toEqual(
      'Route not found'
    );
    expect(consoleLogSpy).toHaveBeenNthCalledWith(1, 'app middleware');
    expect(consoleLogSpy).toHaveBeenNthCalledWith(2, 'todoRouter middleware');
    expect(consoleWarnSpy).toHaveBeenNthCalledWith(
      1,
      'Handler for method: GET and path: /todos already exists. The previous handler will be replaced.'
    );
  });

  it.each([
    ['/files/test', 'GET', 'serveFileOverride'],
    ['/api/v1/test', 'GET', 'apiVersioning'],
    ['/users/1/files/test', 'GET', 'dynamicRegex1'],
    ['/any-route', 'GET', 'getAnyRoute'],
    ['/no-matches', 'POST', 'catchAllUnmatched'],
  ])('routes %s %s to %s handler', async (path, method, expectedApi) => {
    // Prepare
    const app = new Router();
    app.get(/\/files\/.+/, async () => ({ api: 'serveFile' }));
    app.get(/\/files\/.+/, async () => ({ api: 'serveFileOverride' }));
    app.get(/\/api\/v\d+\/.*/, async () => ({ api: 'apiVersioning' }));
    app.get(/\/users\/:userId\/files\/.+/, async (reqCtx) => ({
      api: `dynamicRegex${reqCtx.params.userId}`,
    }));
    app.get(/.+/, async () => ({ api: 'getAnyRoute' }));
    app.route(async () => ({ api: 'catchAllUnmatched' }), {
      path: /.*/,
      method: [HttpVerbs.GET, HttpVerbs.POST],
    });

    // Act
    const result = await app.resolve(createEvent(path, method), context);

    // Assess
    expect(JSON.parse(result.body ?? '{}').api).toEqual(expectedApi);
  });

  it.each([
    { path: '/users', expectedStatus: HttpStatusCodes.OK },
    { path: '/groups', expectedStatus: HttpStatusCodes.OK },
    { path: '/users/123', expectedStatus: HttpStatusCodes.NOT_FOUND },
    { path: '/public/groups', expectedStatus: HttpStatusCodes.NOT_FOUND },
  ])(
    'returns $expectedStatus for $path on a regex route with alternation',
    async ({ path, expectedStatus }) => {
      // Prepare
      const app = new Router();
      app.get(/\/users|\/groups/, () => ({ ok: true }));

      // Act
      const result = await app.resolve(createEvent(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(expectedStatus);
    }
  );

  it.each([
    { path: '/admin/users', expectedStatus: HttpStatusCodes.OK },
    { path: '/admin/groups', expectedStatus: HttpStatusCodes.OK },
    { path: '/groups', expectedStatus: HttpStatusCodes.NOT_FOUND },
    { path: '/public/groups', expectedStatus: HttpStatusCodes.NOT_FOUND },
    { path: '/admin/users/123', expectedStatus: HttpStatusCodes.NOT_FOUND },
  ])(
    'returns $expectedStatus for $path on a regex route with alternation under a prefix',
    async ({ path, expectedStatus }) => {
      // Prepare
      const app = new Router({ prefix: '/admin' });
      app.get(/\/users|\/groups/, () => ({ ok: true }));

      // Act
      const result = await app.resolve(createEvent(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(expectedStatus);
    }
  );

  it.each([
    { path: '/admin/users', expectedStatus: HttpStatusCodes.OK },
    { path: '/admin/groups', expectedStatus: HttpStatusCodes.OK },
    { path: '/groups', expectedStatus: HttpStatusCodes.NOT_FOUND },
    { path: '/public/groups', expectedStatus: HttpStatusCodes.NOT_FOUND },
  ])(
    'returns $expectedStatus for $path on a regex route with alternation in an included router',
    async ({ path, expectedStatus }) => {
      // Prepare
      const adminRouter = new Router();
      adminRouter.get(/\/users|\/groups/, () => ({ ok: true }));
      const app = new Router();
      app.includeRouter(adminRouter, { prefix: '/admin' });

      // Act
      const result = await app.resolve(createEvent(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(expectedStatus);
    }
  );

  it.each([
    { path: '/v1/secret', expectedStatus: HttpStatusCodes.OK },
    { path: '/v2/secret', expectedStatus: HttpStatusCodes.OK },
    { path: '/v1', expectedStatus: HttpStatusCodes.NOT_FOUND },
    { path: '/v1/anything', expectedStatus: HttpStatusCodes.NOT_FOUND },
  ])(
    'returns $expectedStatus for $path on a route under a regex prefix with alternation',
    async ({ path, expectedStatus }) => {
      // Prepare
      const app = new Router({ prefix: /\/v1|\/v2/ });
      app.get('/secret', () => ({ ok: true }));

      // Act
      const result = await app.resolve(createEvent(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(expectedStatus);
    }
  );

  it.each([
    { path: '/admin/users', expectedStatus: HttpStatusCodes.OK },
    { path: '/admin/groups', expectedStatus: HttpStatusCodes.OK },
    { path: '/groups', expectedStatus: HttpStatusCodes.NOT_FOUND },
  ])(
    'routes $path for a non-capturing group regex route under a prefix with status $expectedStatus',
    async ({ path, expectedStatus }) => {
      // Prepare
      const app = new Router({ prefix: '/admin' });
      app.get(/\/(?:users|groups)/, async () => ({ ok: true }));

      // Act
      const result = await app.resolve(createEvent(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(expectedStatus);
    }
  );

  it('sets reqCtx.route to the joined pattern for a prefixed regex route without alternation', async () => {
    // Prepare
    const app = new Router({ prefix: '/api' });
    let capturedRoute: string | null = null;
    app.use(async ({ reqCtx, next }) => {
      await next();
      capturedRoute = reqCtx.route;
    });
    app.get(/\/(users|groups)\/.+/, async () => ({ ok: true }));

    // Act
    await app.resolve(createEvent('/api/users/123', 'GET'), context);

    // Assess
    expect(capturedRoute).toBe('GET /api/(users|groups)/.+');
  });
});

describe('Class: Router - GET request with a body', () => {
  it.each([
    { version: 'V1', createEvent: createTestEvent },
    { version: 'V2', createEvent: createTestEventV2 },
  ])(
    'resolves a GET request that carries a body end to end ($version)',
    async ({ createEvent }) => {
      // Prepare
      const app = new Router();
      app.get('/test', async () => ({ result: 'ok' }));
      const event = { ...createEvent('/test', 'GET'), body: '{"q":"x"}' };

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(result.statusCode).toBe(HttpStatusCodes.OK);
    }
  );
});

describe('Class: Router - V1 Multivalue Headers Support', () => {
  it('handles ExtendedAPIGatewayProxyResult with multiValueHeaders field', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: 200,
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      multiValueHeaders: {
        'cache-control': ['no-cache', 'no-store'],
        'set-cookie': ['session=abc123; Max-Age=3600', 'theme=dark'],
      },
    }));

    // Act
    const result = await app.resolve(createTestEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: 200,
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      multiValueHeaders: {
        'cache-control': ['no-cache', 'no-store'],
        'set-cookie': ['session=abc123; Max-Age=3600', 'theme=dark'],
      },
      isBase64Encoded: false,
    });
  });
});

describe('Class: Router - V2 Cookies Support', () => {
  it('handles ExtendedAPIGatewayProxyResult with cookies field', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: 200,
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      cookies: ['session=abc123; Max-Age=3600', 'theme=dark'],
    }));

    // Act
    const result = await app.resolve(
      createTestEventV2('/test', 'GET'),
      context
    );

    // Assess
    expect(result).toEqual({
      statusCode: 200,
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      cookies: ['session=abc123; Max-Age=3600', 'theme=dark'],
      isBase64Encoded: false,
    });
  });
});

describe('Class: Router - ALB Support', () => {
  it('handles ALB event with statusDescription', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({ message: 'success' }));

    // Act
    const result = await app.resolve(
      createTestALBEvent('/test', 'GET'),
      context
    );

    // Assess
    expect(result).toEqual({
      statusCode: 200,
      statusDescription: '200 OK',
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('keeps comma-joined headers in headers for an ALB event without multiValueHeaders', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: 200,
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      multiValueHeaders: {
        'cache-control': ['no-cache', 'no-store'],
        'set-cookie': ['session=abc123; Max-Age=3600', 'theme=dark'],
      },
    }));

    // Act
    const result = await app.resolve(
      createTestALBEvent('/test', 'GET'),
      context
    );

    // Assess
    expect(result).toEqual({
      statusCode: 200,
      statusDescription: '200 OK',
      body: JSON.stringify({ message: 'success' }),
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-cache, no-store',
      },
      multiValueHeaders: {
        'set-cookie': ['session=abc123; Max-Age=3600', 'theme=dark'],
      },
      isBase64Encoded: false,
    });
  });

  it('keeps comma-list headers in headers for an ALB event without multiValueHeaders', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: 200,
      body: 'ok',
      headers: { 'cache-control': 'no-store, private' },
    }));

    // Act
    const result = await app.resolve(
      createTestALBEvent('/test', 'GET'),
      context
    );

    // Assess
    expect(result.headers).toEqual({
      'content-type': 'application/json',
      'cache-control': 'no-store, private',
    });
    expect(result).not.toHaveProperty('multiValueHeaders');
  });

  it('returns comma-list headers in multiValueHeaders for an ALB event with multiValueHeaders', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: 200,
      body: 'ok',
      headers: { 'cache-control': 'no-store, private' },
    }));

    // Act
    const result = await app.resolve(
      createTestALBMultiValueEvent('/test', 'GET'),
      context
    );

    // Assess
    expect(result.multiValueHeaders).toEqual({
      'content-type': ['application/json'],
      'cache-control': ['no-store, private'],
    });
    expect(result).not.toHaveProperty('headers');
  });

  it('returns every header in multiValueHeaders for an ALB event with multiValueHeaders', async () => {
    // Prepare
    const app = new Router();
    app.get('/test', () => ({
      statusCode: 200,
      body: JSON.stringify({ message: 'success' }),
      headers: { 'content-type': 'application/json' },
      multiValueHeaders: {
        'cache-control': ['no-cache', 'no-store'],
        'set-cookie': ['session=abc123; Max-Age=3600', 'theme=dark'],
      },
    }));

    // Act
    const result = await app.resolve(
      createTestALBMultiValueEvent('/test', 'GET'),
      context
    );

    // Assess
    expect(result).toEqual({
      statusCode: 200,
      statusDescription: '200 OK',
      body: JSON.stringify({ message: 'success' }),
      multiValueHeaders: {
        'content-type': ['application/json'],
        'cache-control': ['no-cache', 'no-store'],
        'set-cookie': ['session=abc123; Max-Age=3600', 'theme=dark'],
      },
      isBase64Encoded: false,
    });
  });

  it('handles ALB POST request with body', async () => {
    // Prepare
    const app = new Router();
    app.post('/test', async ({ req }) => {
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: `json()` returns `unknown`, but a parsed JSON body is always a `JSONValue`, which is what the handler has to return
      const body = (await req.json()) as JSONValue;
      return { received: body };
    });

    // Act
    const result = await app.resolve(
      createTestALBEvent('/test', 'POST', {}, { data: 'test' }),
      context
    );

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe(JSON.stringify({ received: { data: 'test' } }));
  });

  it.each(
    Object.entries(HttpStatusText).map(([code, text]) => ({
      statusCode: Number(code),
      expectedDescription: `${code} ${text}`,
    }))
  )(
    'returns statusDescription "$expectedDescription" for status code $statusCode',
    async ({ statusCode, expectedDescription }) => {
      // Prepare
      const app = new Router();
      const noBodyStatuses = new Set([201, 204, 205, 304]);
      const body = noBodyStatuses.has(statusCode)
        ? null
        : JSON.stringify({ status: statusCode });
      app.get('/test', () => new Response(body, { status: statusCode }));

      // Act
      const result = await app.resolve(
        createTestALBEvent('/test', 'GET'),
        context
      );

      // Assess
      expect(result.statusCode).toBe(statusCode);
      expect(result).toHaveProperty('statusDescription', expectedDescription);
      if (!noBodyStatuses.has(statusCode)) {
        expect(result.body).toBe(JSON.stringify({ status: statusCode }));
      }
    }
  );
});

describe.each([
  { version: 'V1', createEvent: createTestEvent },
  { version: 'V2', createEvent: createTestEventV2 },
  { version: 'ALB', createEvent: createTestALBEvent },
])('Class: Router - Binary Result ($version)', ({ createEvent }) => {
  it('handles ArrayBuffer as direct return type', async () => {
    // Prepare
    const app = new Router();
    const { buffer } = new TextEncoder().encode('binary data');
    app.get('/binary', () => buffer);

    // Act
    const result = await app.resolve(createEvent('/binary', 'GET'), context);

    // Assess
    expect(result.body).toBe(Buffer.from(buffer).toString('base64'));
    expect(result.isBase64Encoded).toBe(true);
  });

  it('handles Readable stream as direct return type', async () => {
    // Prepare
    const app = new Router();
    const data = Buffer.concat([Buffer.from('chunk1'), Buffer.from('chunk2')]);
    const stream = Readable.from([
      Buffer.from('chunk1'),
      Buffer.from('chunk2'),
    ]);
    app.get('/stream', () => stream);

    // Act
    const result = await app.resolve(createEvent('/stream', 'GET'), context);

    // Assess
    expect(result.body).toBe(data.toString('base64'));
    expect(result.isBase64Encoded).toBe(true);
  });

  it('handles ReadableStream as direct return type', async () => {
    // Prepare
    const app = new Router();
    const data = new TextEncoder().encode('data');
    const webStream = new ReadableStream({
      start(controller) {
        controller.enqueue(data);
        controller.close();
      },
    });
    app.get('/webstream', () => webStream);

    // Act
    const result = await app.resolve(createEvent('/webstream', 'GET'), context);

    // Assess
    expect(result.body).toBe(Buffer.from(data).toString('base64'));
    expect(result.isBase64Encoded).toBe(true);
  });

  it.each([['image/png'], ['image/jpeg'], ['audio/mpeg'], ['video/mp4']])(
    'sets isBase64Encoded for %s content-type',
    async (contentType) => {
      // Prepare
      const app = new Router();
      app.get(
        '/media',
        () =>
          new Response('binary data', {
            headers: { 'content-type': contentType },
          })
      );

      // Act
      const result = await app.resolve(createEvent('/media', 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(200);
      expect(result.body).toBe(Buffer.from('binary data').toString('base64'));
      expect(result.headers?.['content-type']).toBe(contentType);
      expect(result.isBase64Encoded).toBe(true);
    }
  );

  it.each([
    { encoding: 'br', compress: brotliCompressSync },
    { encoding: 'zstd', compress: zstdCompressSync },
    { encoding: 'GZIP', compress: gzipSync },
    { encoding: 'identity, br', compress: brotliCompressSync },
  ])(
    'preserves the bytes of a Web Response with $encoding content-encoding',
    async ({ encoding, compress }) => {
      // Prepare
      const app = new Router();
      const compressed = compress(JSON.stringify({ message: 'hello' }));
      app.get(
        '/compressed',
        () =>
          new Response(new Uint8Array(compressed), {
            headers: {
              'content-type': 'application/json',
              'content-encoding': encoding,
            },
          })
      );

      // Act
      const result = await app.resolve(
        createEvent('/compressed', 'GET'),
        context
      );

      // Assess
      expect(result.isBase64Encoded).toBe(true);
      expect(result.body).toBe(compressed.toString('base64'));
    }
  );

  it('returns text for a Web Response with identity content-encoding', async () => {
    // Prepare
    const app = new Router();
    app.get(
      '/text',
      () =>
        new Response('hello', {
          headers: {
            'content-type': 'text/plain',
            'content-encoding': 'identity',
          },
        })
    );

    // Act
    const result = await app.resolve(createEvent('/text', 'GET'), context);

    // Assess
    expect(result.isBase64Encoded).toBe(false);
    expect(result.body).toBe('hello');
  });

  it.each([
    'application/pdf',
    'application/zip',
    'application/octet-stream',
    'Application/PDF',
    'application/zip; version=1',
    'APPLICATION/OCTET-STREAM; charset=binary',
  ])(
    'preserves binary bytes in a Web Response with %s content-type',
    async (contentType) => {
      // Prepare
      const app = new Router();
      const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]);
      app.get(
        '/binary',
        () =>
          new Response(bytes, {
            headers: { 'content-type': contentType },
          })
      );

      // Act
      const result = await app.resolve(createEvent('/binary', 'GET'), context);
      const received = Buffer.from(
        result.body ?? '',
        result.isBase64Encoded ? 'base64' : 'utf8'
      );

      // Assess
      expect(result.statusCode).toBe(200);
      expect(result.headers?.['content-type']).toBe(contentType);
      expect(received.toString('hex')).toBe(Buffer.from(bytes).toString('hex'));
      expect(result.isBase64Encoded).toBe(true);
    }
  );

  it.each([
    'text/plain',
    'text/html; charset=utf-8',
    'application/json',
    'application/problem+json',
    'application/xml',
  ])('does not set isBase64Encoded for %s', async (contentType) => {
    // Prepare
    const app = new Router();
    const body = '"text data"';
    app.get(
      '/text',
      () =>
        new Response(body, {
          headers: { 'content-type': contentType },
        })
    );

    // Act
    const result = await app.resolve(createEvent('/text', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe(body);
    expect(result.headers?.['content-type']).toBe(contentType);
    expect(result.isBase64Encoded).toBe(false);
  });

  it.each([
    {
      type: 'base64 string',
      createResult: (bytes: Buffer) => ({
        body: bytes.toString('base64'),
        isBase64Encoded: true,
      }),
    },
    {
      type: 'ArrayBuffer',
      createResult: (bytes: Buffer) => ({
        body: new Uint8Array(bytes).buffer,
      }),
    },
    {
      type: 'Readable',
      createResult: (bytes: Buffer) => ({ body: Readable.from([bytes]) }),
    },
    {
      type: 'ReadableStream',
      createResult: (bytes: Buffer) => ({
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(bytes));
            controller.close();
          },
        }),
      }),
    },
  ])(
    'base64 encodes a $type body inside a proxy result with a non-media content-type',
    async ({ createResult }) => {
      // Prepare
      const app = new Router();
      const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]);
      app.get('/pdf', () => ({
        statusCode: 200,
        headers: { 'content-type': 'application/pdf' },
        ...createResult(bytes),
      }));

      // Act
      const result = await app.resolve(createEvent('/pdf', 'GET'), context);

      // Assess
      expect(result.body).toBe(bytes.toString('base64'));
      expect(result.headers?.['content-type']).toBe('application/pdf');
      expect(result.isBase64Encoded).toBe(true);
    }
  );

  it('sets reqCtx.route to METHOD and path for static routes', async () => {
    // Prepare
    const app = new Router();
    let capturedRoute: string | null = null;
    app.use(async ({ reqCtx, next }) => {
      await next();
      capturedRoute = reqCtx.route;
    });
    app.get('/test', async () => ({ ok: true }));

    // Act
    await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(capturedRoute).toBe('GET /test');
  });

  it('sets reqCtx.route to METHOD and pattern for dynamic routes', async () => {
    // Prepare
    const app = new Router();
    let capturedRoute: string | null = null;
    app.use(async ({ reqCtx, next }) => {
      await next();
      capturedRoute = reqCtx.route;
    });
    app.get('/users/:id', async () => ({ ok: true }));

    // Act
    await app.resolve(createEvent('/users/123', 'GET'), context);

    // Assess
    expect(capturedRoute).toBe('GET /users/:id');
  });

  it('sets reqCtx.route to null for unmatched routes', async () => {
    // Prepare
    const app = new Router();
    let capturedRoute: string | null = '';
    app.use(async ({ reqCtx, next }) => {
      await next();
      capturedRoute = reqCtx.route;
    });
    app.get('/test', async () => ({ ok: true }));

    // Act
    await app.resolve(createEvent('/nonexistent', 'GET'), context);

    // Assess
    expect(capturedRoute).toBeNull();
  });
});

describe('Class: Router - Route path validation', () => {
  // Plain JavaScript callers, or code that casts the path, get past the `Path` type
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test the runtime validation of paths
  const noSlash = (path: string) => path as Path;
  const handler = () => ({ ok: true });

  it.each([
    { method: 'get' },
    { method: 'post' },
    { method: 'put' },
    { method: 'patch' },
    { method: 'delete' },
    { method: 'head' },
    { method: 'options' },
  ] as const)(
    'throws when $method() is given a path without a leading slash',
    ({ method }) => {
      // Prepare
      const app = new Router();

      // Act & Assess
      expect(() => app[method](noSlash('users'), handler)).toThrow(
        new InvalidRoutePathError('users')
      );
    }
  );

  it('throws when route() is given a path without a leading slash', () => {
    // Prepare
    const app = new Router();

    // Act & Assess
    expect(() =>
      app.route(handler, { method: HttpVerbs.GET, path: noSlash('users') })
    ).toThrow(InvalidRoutePathError);
  });

  it('throws when a router prefix has no leading slash', () => {
    // Prepare
    const app = new Router({ prefix: noSlash('api') });

    // Act & Assess
    expect(() => app.get('/users', handler)).toThrow(
      new InvalidRoutePathError('api/users')
    );
  });

  it('throws when includeRouter() is given a prefix without a leading slash', () => {
    // Prepare
    const sub = new Router();
    sub.get('/list', handler);
    const app = new Router();

    // Act & Assess
    expect(() => app.includeRouter(sub, { prefix: noSlash('users') })).toThrow(
      new InvalidRoutePathError('users/list')
    );
  });

  it('resolves a regex route', async () => {
    // Prepare
    const app = new Router();
    app.get(/^\/items\/\d+$/, handler);

    // Act
    const result = await app.resolve(
      createTestEvent('/items/1', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.OK);
  });

  it('resolves a sub-router route included with a prefix', async () => {
    // Prepare
    const sub = new Router();
    sub.get('/list', handler);
    const app = new Router();
    app.includeRouter(sub, { prefix: '/users' });

    // Act
    const result = await app.resolve(
      createTestEvent('/users/list', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.OK);
  });

  it('resolves the root route under a "/" router prefix', async () => {
    // Prepare
    const app = new Router({ prefix: '/' });
    app.get('/', handler);

    // Act
    const result = await app.resolve(createTestEvent('/', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.OK);
  });

  it('resolves the root route of a sub-router included with a "/" prefix', async () => {
    // Prepare
    const sub = new Router();
    sub.get('/', handler);
    const app = new Router();
    app.includeRouter(sub, { prefix: '/' });

    // Act
    const result = await app.resolve(createTestEvent('/', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.OK);
  });
});
