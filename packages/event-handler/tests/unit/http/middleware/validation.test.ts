import { setTimeout } from 'node:timers/promises';
import { isRecord } from '@aws-lambda-powertools/commons/typeutils';
import context from '@aws-lambda-powertools/testing-utils/context';
import * as v from 'valibot';
import { assert, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  RequestValidationError,
  ResponseValidationError,
} from '../../../../src/http/errors.js';
import { HttpVerbs, Router } from '../../../../src/http/index.js';
import { createTestEvent } from '../helpers.js';

/**
 * Gets the validated response parts that the validation middleware adds to the request context.
 *
 * @param reqCtx - The request context to read from
 */
const getValidatedResponse = (reqCtx: object): Record<string, unknown> => {
  assert('valid' in reqCtx && isRecord(reqCtx.valid));
  assert(isRecord(reqCtx.valid.res));

  return reqCtx.valid.res;
};

describe('Router Validation Integration', () => {
  let app: Router;

  beforeEach(() => {
    app = new Router();
  });

  it('validates request body successfully', async () => {
    // Prepare
    const requestBodySchema = z.object({ name: z.string() });

    app.post(
      '/users',
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;
        return { statusCode: 201, body: `Created ${name}` };
      },
      {
        validation: { req: { body: requestBodySchema } },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ name: 'John' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(201);
    expect(result.body).toBe('Created John');
  });

  it('validates request body successfully when content-type has a +json suffix', async () => {
    // Prepare
    const requestBodySchema = z.object({ name: z.string() });

    app.post(
      '/users',
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;
        return { statusCode: 201, body: `Created ${name}` };
      },
      {
        validation: { req: { body: requestBodySchema } },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/vnd.api+json',
    });
    event.body = JSON.stringify({ name: 'John' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(201);
    expect(result.body).toBe('Created John');
  });

  it('returns 422 on request body validation failure', async () => {
    // Prepare
    const requestBodySchema = z.object({ name: z.string() });

    app.post('/users', () => ({ statusCode: 201, body: 'Created' }), {
      validation: { req: { body: requestBodySchema } },
    });

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ invalid: 'data' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    const body = JSON.parse(result.body);
    expect(body.error).toBe('RequestValidationError');
  });

  it('validates request body successfully when it is non-JSON', async () => {
    // Prepare
    const requestBodySchema = z.string();

    app.post(
      '/users',
      (reqCtx) => {
        const name = reqCtx.valid.req.body;
        return { statusCode: 201, body: `Created ${name}` };
      },
      {
        validation: { req: { body: requestBodySchema } },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'text/plain',
    });
    event.body = 'John';

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(201);
    expect(result.body).toBe('Created John');
  });

  it('returns 422 when the request is a malformed JSON', async () => {
    // Prepare
    const requestBodySchema = z.object({
      name: z.string(),
    });

    app.post(
      '/users',
      (reqCtx) => {
        const name = reqCtx.valid.req.body;
        return { statusCode: 201, body: `Created ${name}` };
      },
      {
        validation: { req: { body: requestBodySchema } },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'Content-Type': 'application/json',
    });
    event.body = "{'name': 'John'";

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    expect(result.body).toContain('RequestValidationError');
  });

  it('validates request headers successfully', async () => {
    // Prepare
    const headerSchema = z.object({ 'x-api-key': z.string() });

    app.get(
      '/protected',
      (reqCtx) => {
        const apiKey = reqCtx.valid.req.headers['x-api-key'];
        return { statusCode: 200, body: `Authenticated with ${apiKey}` };
      },
      {
        validation: { req: { headers: headerSchema } },
      }
    );

    const event = createTestEvent('/protected', 'GET', {
      'x-api-key': 'test-key',
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe('Authenticated with test-key');
  });

  it('returns 422 on request headers validation failure', async () => {
    // Prepare
    const headerSchema = z.object({ 'x-api-key': z.string() });

    app.get('/protected', () => ({ statusCode: 200, body: 'OK' }), {
      validation: { req: { headers: headerSchema } },
    });

    const event = createTestEvent('/protected', 'GET', {});

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
  });

  it('validates path parameters successfully', async () => {
    // Prepare
    const pathSchema = z.object({ id: z.string() });

    app.get(
      '/users/:id',
      (reqCtx) => {
        const { id } = reqCtx.valid.req.path;
        return { id, validated: true };
      },
      {
        validation: { req: { path: pathSchema } },
      }
    );

    const event = createTestEvent('/users/123', 'GET', {});
    event.pathParameters = { id: '123' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body);
    expect(body.id).toBe('123');
    expect(body.validated).toBe(true);
  });

  it('returns 422 on path parameters validation failure', async () => {
    // Prepare
    const pathSchema = z.object({ id: z.uuid() });

    app.get('/users/:id', () => ({ body: { id: '123' } }), {
      validation: { req: { path: pathSchema } },
    });

    const event = createTestEvent('/users/123', 'GET', {});
    event.pathParameters = { id: '123' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
  });

  it('validates query parameters successfully', async () => {
    // Prepare
    const querySchema = z.object({ page: z.string(), limit: z.string() });

    app.get(
      '/users',
      (reqCtx) => {
        const { page, limit } = reqCtx.valid.req.query;
        return {
          users: [],
          page: Number.parseInt(page, 10),
          limit: Number.parseInt(limit, 10),
        };
      },
      {
        validation: { req: { query: querySchema } },
      }
    );

    const event = createTestEvent('/users', 'GET', {});
    event.queryStringParameters = { page: '1', limit: '10' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body);
    expect(body.page).toBe(1);
    expect(body.limit).toBe(10);
  });

  it('returns 422 on query parameters validation failure', async () => {
    // Prepare
    const querySchema = z.object({ page: z.string(), limit: z.string() });

    app.get('/users', () => ({ body: { users: [] } }), {
      validation: { req: { query: querySchema } },
    });

    const event = createTestEvent('/users', 'GET', {});
    event.queryStringParameters = { page: '1' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
  });

  it('returns 422 when a repeated query parameter has a scalar schema', async () => {
    // Prepare
    const querySchema = z.object({ id: z.string() });

    app.get('/items', () => ({ body: { items: [] } }), {
      validation: { req: { query: querySchema } },
    });

    const event = createTestEvent('/items', 'GET', {});
    event.multiValueQueryStringParameters = { id: ['a', 'b'] };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    const body = JSON.parse(result.body);
    expect(body.details.issues[0].path).toEqual(['query', 'id']);
  });

  it('validates every value of a repeated query parameter with an array schema', async () => {
    // Prepare
    const querySchema = z.object({ id: z.array(z.string()) });

    app.get('/items', (reqCtx) => ({ used: reqCtx.valid.req.query.id }), {
      validation: { req: { query: querySchema } },
    });

    const event = createTestEvent('/items', 'GET', {});
    event.multiValueQueryStringParameters = { id: ['a', 'b'] };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).used).toEqual(['a', 'b']);
  });

  it('keeps __proto__ an own property of the query data', async () => {
    // Prepare
    let captured: unknown;
    const plainObject: Record<string, unknown> = {};
    const querySchema = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: (value: unknown) => {
          assert(isRecord(value));
          captured = value;
          return { value };
        },
      },
    } as const;

    app.get('/items', () => ({ statusCode: 200, body: 'ok' }), {
      validation: { req: { query: querySchema } },
    });

    const event = createTestEvent('/items', 'GET', {});
    event.queryStringParameters = JSON.parse('{"__proto__":"polluted"}');

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    assert(isRecord(captured));
    expect(Object.hasOwn(captured, '__proto__')).toBe(true);
    expect(plainObject.polluted).toBeUndefined();
  });

  it('validates and serializes a JSON object body in ExtendedAPIGatewayProxyResult', async () => {
    // Prepare
    const responseSchema = z.object({ id: z.string(), name: z.string() });

    app.get(
      '/users/:id',
      () => ({
        statusCode: 200,
        body: { id: '123', name: 'John' },
      }),
      {
        validation: { res: { body: responseSchema } },
      }
    );

    const event = createTestEvent('/users/123', 'GET', {});
    event.pathParameters = { id: '123' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe(JSON.stringify({ id: '123', name: 'John' }));
  });

  it('validates response object successfully', async () => {
    // Prepare
    const responseSchema = z.object({
      id: z.coerce.string(),
      name: z.string(),
    });

    app.get(
      '/users/:id',
      () => {
        return Response.json({ id: 123, name: 'John' });
      },
      {
        validation: { res: { body: responseSchema } },
      }
    );

    const event = createTestEvent('/users/123', 'GET', {});
    event.pathParameters = { id: '123' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
  });

  it('validates response body successfully', async () => {
    // Prepare
    const responseSchema = z.object({ id: z.string(), name: z.string() });

    app.get(
      '/users/:id',
      () => {
        return { id: '123', name: 'John' };
      },
      {
        validation: { res: { body: responseSchema } },
      }
    );

    const event = createTestEvent('/users/123', 'GET', {});
    event.pathParameters = { id: '123' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
  });

  it('validates response body successfully when content-type has a +json suffix', async () => {
    // Prepare
    const responseSchema = z.array(
      z.object({ id: z.string(), name: z.string() })
    );

    app.get(
      '/users',
      () => ({
        statusCode: 200,
        body: [{ id: '1', name: 'John' }],
        headers: { 'content-type': 'application/vnd.api+json' },
      }),
      {
        validation: { res: { body: responseSchema } },
      }
    );

    const event = createTestEvent('/users', 'GET');

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe(JSON.stringify([{ id: '1', name: 'John' }]));
  });

  it('returns 500 on response body validation failure', async () => {
    // Prepare
    const responseSchema = z.object({ id: z.string(), name: z.string() });

    app.get('/users/:id', () => ({ id: '123' }), {
      // @ts-expect-error - testing for validation failure
      validation: { res: { body: responseSchema } },
    });

    const event = createTestEvent('/users/123', 'GET', {});
    event.pathParameters = { id: '123' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(500);
  });

  it('validates response body successfully when it is non-JSON', async () => {
    // Prepare
    const responseBodySchema = z.string();

    app.post(
      '/users',
      () => {
        return 'Plain text response';
      },
      {
        validation: { res: { body: responseBodySchema } },
      }
    );

    const event = createTestEvent('/users', 'POST');

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe('"Plain text response"');
  });

  it('returns 500 when the response is an invalid JSON', async () => {
    // Prepare
    const responseSchema = z.object({ name: z.string() });
    app.get(
      '/invalid',
      () => {
        return new Response('{"name": "John"', {
          headers: {
            'content-type': 'application/json',
          },
        });
      },
      {
        validation: { res: { body: responseSchema } },
      }
    );

    const event = createTestEvent('/invalid', 'GET');

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(500);
  });

  it('validates response headers successfully', async () => {
    // Prepare
    const responseHeaderSchema = z.object({ 'x-custom-header': z.string() });

    app.get(
      '/test',
      () => {
        return new Response('OK', {
          headers: { 'x-custom-header': 'test-value' },
        });
      },
      {
        validation: { res: { headers: responseHeaderSchema } },
      }
    );

    const event = createTestEvent('/test', 'GET', {});

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
  });

  it('returns 500 on response headers validation failure', async () => {
    // Prepare
    const responseHeaderSchema = z.object({ 'x-required': z.string() });

    app.get(
      '/test',
      () => {
        return new Response('OK', {
          headers: { 'x-other': 'value' },
        });
      },
      {
        validation: { res: { headers: responseHeaderSchema } },
      }
    );

    const event = createTestEvent('/test', 'GET', {});

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(500);
  });

  it('validates response headers with coerced types', async () => {
    // Prepare
    const responseHeaderSchema = z.object({
      'x-count': z.coerce.number(),
      'x-active': z.coerce.boolean(),
    });

    app.get(
      '/test',
      () => {
        return new Response('OK', {
          headers: { 'x-count': '42', 'x-active': 'true' },
        });
      },
      {
        validation: { res: { headers: responseHeaderSchema } },
      }
    );

    const event = createTestEvent('/test', 'GET', {});

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
  });

  it('validates both request and response', async () => {
    // Prepare
    const requestSchema = z.object({ name: z.string(), email: z.string() });
    const responseSchema = z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
    });

    app.post(
      '/users',
      (reqCtx) => {
        const { name, email } = reqCtx.valid.req.body;
        return { id: '123', name, email };
      },
      {
        validation: {
          req: { body: requestSchema },
          res: { body: responseSchema },
        },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ name: 'John', email: 'john@example.com' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body);
    expect(body.name).toBe('John');
    expect(body.email).toBe('john@example.com');
  });

  it('applies validation only to configured routes', async () => {
    // Prepare
    const bodySchema = z.object({ name: z.string() });

    app.post('/validated', () => ({ statusCode: 201 }), {
      validation: { req: { body: bodySchema } },
    });

    app.post('/unvalidated', () => ({ statusCode: 201 }));

    const validatedEvent = createTestEvent('/validated', 'POST', {
      'content-type': 'application/json',
    });
    validatedEvent.body = JSON.stringify({ data: 'test' });

    const unvalidatedEvent = createTestEvent('/unvalidated', 'POST', {
      'content-type': 'application/json',
    });
    unvalidatedEvent.body = JSON.stringify({ data: 'test' });

    // Act
    const validatedResult = await app.resolve(validatedEvent, context);
    const unvalidatedResult = await app.resolve(unvalidatedEvent, context);

    // Assess
    expect(validatedResult.statusCode).toBe(422);
    expect(unvalidatedResult.statusCode).toBe(201);
  });

  it('validates with async schema refinement', async () => {
    // Prepare
    const requestBodySchema = z.object({ email: z.string().email() }).refine(
      async (data) => {
        // Simulate async validation (e.g., checking if email exists)
        await setTimeout(1);
        return !data.email.includes('blocked');
      },
      { message: 'Email is blocked' }
    );

    app.post(
      '/register',
      (reqCtx) => {
        const { email } = reqCtx.valid.req.body;
        return { statusCode: 201, body: `Registered ${email}` };
      },
      {
        validation: { req: { body: requestBodySchema } },
      }
    );

    const validEvent = createTestEvent('/register', 'POST', {
      'content-type': 'application/json',
    });
    validEvent.body = JSON.stringify({ email: 'user@example.com' });

    const blockedEvent = createTestEvent('/register', 'POST', {
      'content-type': 'application/json',
    });
    blockedEvent.body = JSON.stringify({ email: 'blocked@example.com' });

    // Act
    const validResult = await app.resolve(validEvent, context);
    const blockedResult = await app.resolve(blockedEvent, context);

    // Assess
    expect(validResult.statusCode).toBe(201);
    expect(validResult.body).toBe('Registered user@example.com');
    expect(blockedResult.statusCode).toBe(422);
  });

  it('includes correct path in validation errors', async () => {
    // Prepare
    const bodySchema = z.object({ name: z.string() });
    const querySchema = z.object({ page: z.string() });
    const pathSchema = z.object({ id: z.string().uuid() });

    app.post('/users/:id', () => ({ statusCode: 200 }), {
      validation: {
        req: { body: bodySchema, query: querySchema, path: pathSchema },
      },
    });

    const event = createTestEvent('/users/invalid-id', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ invalid: 'field' });
    event.queryStringParameters = { wrong: 'param' };
    event.pathParameters = { id: 'invalid-id' };

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    const body = JSON.parse(result.body);
    expect(body.details?.issues).toBeDefined();

    const paths = body.details.issues.map(
      (issue: { path: unknown[] }) => issue.path
    );
    expect(paths.some((p: unknown[]) => p[0] === 'body')).toBe(true);
    expect(paths.some((p: unknown[]) => p[0] === 'query')).toBe(true);
    expect(paths.some((p: unknown[]) => p[0] === 'path')).toBe(true);
  });

  it('returns 422 when request body is null with object schema', async () => {
    // Prepare
    const requestBodySchema = z.object({ name: z.string() });

    app.post('/users', () => ({ statusCode: 201 }), {
      validation: { req: { body: requestBodySchema } },
    });

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = 'null';

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    const body = JSON.parse(result.body);
    expect(body.error).toBe('RequestValidationError');
  });

  it('keeps the request input out of 422 issue paths', async () => {
    // Prepare
    app.get('/headers', () => ({ ok: true }), {
      validation: {
        req: {
          headers: v.object({ 'x-api-version': v.picklist(['1', '2']) }),
        },
      },
    });

    const event = createTestEvent('/headers', 'GET', {
      'x-api-version': '9',
      'x-example': 'dummy',
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    const body = JSON.parse(result.body);
    expect(body.details.issues).toEqual([
      {
        message: 'Invalid type: Expected ("1" | "2") but received "9"',
        path: ['headers', 'x-api-version'],
      },
    ]);
    expect(result.body).not.toContain('x-example');
    expect(result.body).not.toContain('"input"');
    expect(result.body).not.toContain('"value"');
  });

  it('keeps the rejected response out of 500 issue paths', async () => {
    // Prepare
    app.get('/response', () => ({ id: 'demo', extra: 'dummy' }), {
      validation: { res: { body: v.strictObject({ id: v.string() }) } },
    });

    // Act
    const result = await app.resolve(
      createTestEvent('/response', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(500);
    const body = JSON.parse(result.body);
    expect(body.error).toBe('ResponseValidationError');
    expect(body.details.issues).toEqual([
      {
        message: 'Invalid key: Expected never but received "extra"',
        path: ['body', 'extra'],
      },
    ]);
    expect(result.body).not.toContain('"input"');
    expect(result.body).not.toContain('"value"');
  });

  it('handles validation error with missing path in issue', async () => {
    // Prepare
    const customSchema = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: async () => ({
          issues: [{ message: 'Error without path' }],
        }),
      },
    } as const;

    app.post('/test', () => ({ statusCode: 200 }), {
      validation: { req: { body: customSchema } },
    });

    const event = createTestEvent('/test', 'POST', {
      'content-type': 'application/json',
    });
    event.body = '{}';

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
  });

  it('enforces return type annotation alongside request validation', async () => {
    // Prepare
    const bodySchema = z.object({ name: z.string() });

    app.post(
      '/users',
      (reqCtx): { id: number; name: string } => {
        const { name } = reqCtx.valid.req.body;
        return { id: 1, name };
      },
      { validation: { req: { body: bodySchema } } }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ name: 'Alice' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ id: 1, name: 'Alice' });
  });

  it('rejects a handler with an incorrect return type annotation alongside request validation', () => {
    const bodySchema = z.object({ name: z.string() });

    app.post(
      '/users',
      (reqCtx): { id: number; name: string } => {
        const { name } = reqCtx.valid.req.body;
        // @ts-expect-error TS2741 — missing id property
        return { name };
      },
      { validation: { req: { body: bodySchema } } }
    );
  });

  it('disallows access to unvalidated fields when only body is validated', () => {
    const bodySchema = z.object({ name: z.string() });

    app.post(
      '/type-check/body-only',
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;

        // @ts-expect-error TS2339 — 'headers' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.headers).toBeUndefined();
        // @ts-expect-error TS2339 — 'path' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.path).toBeUndefined();
        // @ts-expect-error TS2339 — 'query' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.query).toBeUndefined();

        return { name };
      },
      { validation: { req: { body: bodySchema } } }
    );
  });

  it('disallows access to unvalidated fields when only headers are validated', () => {
    const headersSchema = z.object({ 'x-api-key': z.string() });

    app.get(
      '/type-check/headers-only',
      (reqCtx) => {
        const key = reqCtx.valid.req.headers['x-api-key'];

        // @ts-expect-error TS2339 — 'body' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.body).toBeUndefined();
        // @ts-expect-error TS2339 — 'path' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.path).toBeUndefined();
        // @ts-expect-error TS2339 — 'query' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.query).toBeUndefined();

        return key;
      },
      { validation: { req: { headers: headersSchema } } }
    );
  });

  it('disallows access to valid.res when no res schema is configured', () => {
    const bodySchema = z.object({ name: z.string() });

    app.post(
      '/type-check/req-only',
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;

        // @ts-expect-error TS2339 — 'res' does not exist on valid when no res schema configured
        expect(reqCtx.valid.res).toBeUndefined();

        return { name };
      },
      { validation: { req: { body: bodySchema } } }
    );
  });

  it('disallows access to valid.req when no req schema is configured', () => {
    const resSchema = z.object({ id: z.string() });

    app.get(
      '/type-check/res-only',
      (reqCtx) => {
        // @ts-expect-error TS2339 — 'req' does not exist on valid when no req schema configured
        expect(reqCtx.valid.req).toBeUndefined();

        return { id: '1' };
      },
      { validation: { res: { body: resSchema } } }
    );
  });

  it('disallows access to valid.res.headers when only body is validated', () => {
    const bodySchema = z.object({ id: z.string() });

    app.get(
      '/type-check/res-body-only',
      (reqCtx) => {
        const { id } = reqCtx.valid.res.body;

        // @ts-expect-error TS2339 — 'headers' does not exist on valid.res when not validated
        expect(reqCtx.valid.res.headers).toBeUndefined();

        return { id };
      },
      { validation: { res: { body: bodySchema } } }
    );
  });

  it('disallows access to valid.res.body when only headers are validated', () => {
    const headersSchema = z.object({ 'x-api-key': z.string() });

    app.get(
      '/type-check/res-headers-only',
      (reqCtx) => {
        const key = reqCtx.valid.res.headers['x-api-key'];

        // @ts-expect-error TS2339 — 'body' does not exist on valid.res when not validated
        expect(reqCtx.valid.res.body).toBeUndefined();

        return key;
      },
      { validation: { res: { headers: headersSchema } } }
    );
  });

  it('disallows access to valid on an untyped handler', () => {
    app.get('/type-check/no-validation', (reqCtx) => {
      // @ts-expect-error TS2339 — 'valid' does not exist on RequestContext
      expect(reqCtx.valid).toBeUndefined();
      return {};
    });
  });

  it('returns 500 when the response has no body and the body schema requires one', async () => {
    // Prepare
    app.get('/no-content', () => new Response(null, { status: 204 }), {
      validation: { res: { body: z.string() } },
    });

    // Act
    const result = await app.resolve(
      createTestEvent('/no-content', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body).message).toBe(
      'Validation failed for response'
    );
  });

  it('returns 422 when the request has no body and the body schema requires one', async () => {
    // Prepare
    app.post('/users', () => ({ ok: true }), {
      validation: { req: { body: z.string() } },
    });

    // Act
    const result = await app.resolve(
      createTestEvent('/users', 'POST'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(422);
    expect(JSON.parse(result.body).message).toBe(
      'Validation failed for request'
    );
  });

  it.each([
    { part: 'body', validation: { body: z.object({ name: z.string() }) } },
    {
      part: 'headers',
      validation: { headers: z.object({ 'content-type': z.string() }) },
    },
    { part: 'path', validation: { path: z.object({ id: z.string() }) } },
    { part: 'query', validation: { query: z.object({ sort: z.string() }) } },
  ])(
    'keeps every request part other than $part out of valid.req',
    async ({ part, validation }) => {
      // Prepare
      let validatedKeys: string[] = [];
      app.post(
        '/users/:id',
        (reqCtx) => {
          validatedKeys = Object.keys(reqCtx.valid.req);
          return { ok: true };
        },
        { validation: { req: validation } }
      );
      const event = createTestEvent('/users/1', 'POST', {
        'content-type': 'application/json',
      });
      event.body = JSON.stringify({ name: 'John' });
      event.queryStringParameters = { sort: 'asc' };

      // Act
      await app.resolve(event, context);

      // Assess
      expect(validatedKeys).toEqual([part]);
    }
  );

  it.each([
    { part: 'body', validation: { body: z.object({ id: z.string() }) } },
    {
      part: 'headers',
      validation: { headers: z.object({ 'content-type': z.string() }) },
    },
  ])(
    'keeps every response part other than $part out of valid.res',
    async ({ part, validation }) => {
      // Prepare
      let validatedKeys: string[] = [];
      app.use(async ({ reqCtx, next }) => {
        await next();
        validatedKeys = Object.keys(getValidatedResponse(reqCtx));
      });
      app.get('/users', () => ({ id: '1' }), {
        validation: { res: validation },
      });

      // Act
      await app.resolve(createTestEvent('/users', 'GET'), context);

      // Assess
      expect(validatedKeys).toEqual([part]);
    }
  );

  it('exposes the validated response body to middleware', async () => {
    // Prepare
    let validatedBody: unknown;
    app.use(async ({ reqCtx, next }) => {
      await next();
      validatedBody = getValidatedResponse(reqCtx).body;
    });
    app.get('/users', () => ({ id: '1' }), {
      validation: { res: { body: z.object({ id: z.string() }) } },
    });

    // Act
    await app.resolve(createTestEvent('/users', 'GET'), context);

    // Assess
    expect(validatedBody).toEqual({ id: '1' });
  });

  it('reports a root issue under the part of the request it belongs to', async () => {
    // Prepare
    app.post('/users', () => ({ ok: true }), {
      validation: { req: { body: v.string() } },
    });
    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ name: 'John' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(JSON.parse(result.body).details.issues).toEqual([
      { message: expect.any(String), path: ['body'] },
    ]);
  });

  it('passes the invalid JSON request body cause to an error handler', async () => {
    // Prepare
    let cause: unknown;
    app.errorHandler(RequestValidationError, async (error) => {
      cause = error.cause;
      return { handled: true };
    });
    app.post('/users', () => ({ ok: true }), {
      validation: { req: { body: z.object({ name: z.string() }) } },
    });
    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = '{"name": "John"';

    // Act
    await app.resolve(event, context);

    // Assess
    assert(cause instanceof Error);
    expect(cause.message).toBe('Invalid JSON body');
  });

  it('passes the invalid JSON response body cause to an error handler', async () => {
    // Prepare
    let cause: unknown;
    app.errorHandler(ResponseValidationError, async (error) => {
      cause = error.cause;
      return { handled: true };
    });
    app.get(
      '/users',
      () =>
        new Response('{"name": "John"', {
          headers: { 'content-type': 'application/json' },
        }),
      { validation: { res: { body: z.object({ name: z.string() }) } } }
    );

    // Act
    await app.resolve(createTestEvent('/users', 'GET'), context);

    // Assess
    assert(cause instanceof Error);
    expect(cause.message).toBe('Invalid JSON body');
  });

  it('reports an invalid JSON request body as a request validation error', async () => {
    // Prepare
    app.post('/users', () => ({ ok: true }), {
      validation: { req: { body: z.object({ name: z.string() }) } },
    });
    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = '{"name": "John"';

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    expect(JSON.parse(result.body)).toEqual({
      statusCode: 422,
      error: 'RequestValidationError',
      message: 'Validation failed for request body',
      details: { issues: [] },
    });
  });

  it('reports an invalid JSON response body as a response validation error', async () => {
    // Prepare
    app.get(
      '/users',
      () =>
        new Response('{"name": "John"', {
          headers: { 'content-type': 'application/json' },
        }),
      { validation: { res: { body: z.object({ name: z.string() }) } } }
    );

    // Act
    const result = await app.resolve(createTestEvent('/users', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body)).toEqual({
      statusCode: 500,
      error: 'ResponseValidationError',
      message: 'Validation failed for response body',
      details: { issues: [] },
    });
  });
});

describe('Router.route() Validation Integration', () => {
  let app: Router;

  beforeEach(() => {
    app = new Router();
  });

  it('validates request body successfully', async () => {
    // Prepare
    const requestBodySchema = z.object({ name: z.string() });

    app.route(
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;
        return { statusCode: 201, body: `Created ${name}` };
      },
      {
        method: HttpVerbs.POST,
        path: '/users',
        validation: { req: { body: requestBodySchema } },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ name: 'John' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(201);
    expect(result.body).toBe('Created John');
  });

  it('returns 422 on request body validation failure', async () => {
    // Prepare
    const requestBodySchema = z.object({ name: z.string() });

    app.route(() => ({ statusCode: 201, body: 'Created' }), {
      method: HttpVerbs.POST,
      path: '/users',
      validation: { req: { body: requestBodySchema } },
    });

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ invalid: 'data' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(422);
    const body = JSON.parse(result.body);
    expect(body.error).toBe('RequestValidationError');
  });

  it('validates request headers successfully', async () => {
    // Prepare
    const headerSchema = z.object({ 'x-api-key': z.string() });

    app.route(
      (reqCtx) => {
        const apiKey = reqCtx.valid.req.headers['x-api-key'];
        return { statusCode: 200, body: `Authenticated with ${apiKey}` };
      },
      {
        method: HttpVerbs.GET,
        path: '/protected',
        validation: { req: { headers: headerSchema } },
      }
    );

    const event = createTestEvent('/protected', 'GET', {
      'x-api-key': 'test-key',
    });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe('Authenticated with test-key');
  });

  it('validates both request and response', async () => {
    // Prepare
    const requestSchema = z.object({ name: z.string(), email: z.string() });
    const responseSchema = z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
    });

    app.route(
      (reqCtx) => {
        const { name, email } = reqCtx.valid.req.body;
        return { id: '123', name, email };
      },
      {
        method: HttpVerbs.POST,
        path: '/users',
        validation: {
          req: { body: requestSchema },
          res: { body: responseSchema },
        },
      }
    );

    const event = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    event.body = JSON.stringify({ name: 'John', email: 'john@example.com' });

    // Act
    const result = await app.resolve(event, context);

    // Assess
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body);
    expect(body.name).toBe('John');
    expect(body.email).toBe('john@example.com');
  });

  it('accepts multiple HTTP methods with validation', async () => {
    // Prepare
    const bodySchema = z.object({ name: z.string() });

    app.route(
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;
        return { name };
      },
      {
        method: [HttpVerbs.POST, HttpVerbs.PUT],
        path: '/users',
        validation: { req: { body: bodySchema } },
      }
    );

    const postEvent = createTestEvent('/users', 'POST', {
      'content-type': 'application/json',
    });
    postEvent.body = JSON.stringify({ name: 'John' });

    const putEvent = createTestEvent('/users', 'PUT', {
      'content-type': 'application/json',
    });
    putEvent.body = JSON.stringify({ name: 'Jane' });

    // Act
    const postResult = await app.resolve(postEvent, context);
    const putResult = await app.resolve(putEvent, context);

    // Assess
    expect(postResult.statusCode).toBe(200);
    expect(JSON.parse(postResult.body).name).toBe('John');
    expect(putResult.statusCode).toBe(200);
    expect(JSON.parse(putResult.body).name).toBe('Jane');
  });

  it('disallows access to valid on an untyped handler', () => {
    app.route(
      (reqCtx) => {
        // @ts-expect-error TS2339 — 'valid' does not exist on RequestContext
        expect(reqCtx.valid).toBeUndefined();
        return {};
      },
      { method: HttpVerbs.GET, path: '/no-validation' }
    );
  });

  it('disallows access to unvalidated fields when only body is validated', () => {
    const bodySchema = z.object({ name: z.string() });

    app.route(
      (reqCtx) => {
        const { name } = reqCtx.valid.req.body;

        // @ts-expect-error TS2339 — 'headers' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.headers).toBeUndefined();
        // @ts-expect-error TS2339 — 'path' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.path).toBeUndefined();
        // @ts-expect-error TS2339 — 'query' does not exist on valid.req when not validated
        expect(reqCtx.valid.req.query).toBeUndefined();

        return { name };
      },
      {
        method: HttpVerbs.POST,
        path: '/body-only',
        validation: { req: { body: bodySchema } },
      }
    );
  });
});
