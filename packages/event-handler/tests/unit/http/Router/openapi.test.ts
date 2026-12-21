import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JSONObject } from '@aws-lambda-powertools/commons/types';
import context from '@aws-lambda-powertools/testing-utils/context';
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';
import {
  HttpStatusCodes,
  Router,
  SwaggerConfigurationError,
} from '../../../../src/http/index.js';
import type { Middleware } from '../../../../src/types/http.js';
import {
  createTestALBEvent,
  createTestEvent,
  createTestEventV2,
} from '../helpers.js';

/**
 * Creates a Standard Schema that converts to the given JSON Schema.
 *
 * @param jsonSchema - The JSON Schema returned by the converter
 */
const withJsonSchema = (
  jsonSchema: Record<string, unknown>
): StandardSchemaV1<unknown, JSONObject> & StandardJSONSchemaV1 => ({
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: () => ({ value: {} }),
    jsonSchema: {
      input: () => structuredClone(jsonSchema),
      output: () => structuredClone(jsonSchema),
    },
  },
});

/**
 * Represents a Standard Schema from a library that does not implement Standard JSON Schema.
 */
const withoutJsonSchema: StandardSchemaV1<unknown, JSONObject> = {
  '~standard': {
    version: 1,
    vendor: 'legacy',
    validate: () => ({ value: {} }),
  },
};

const handler = () => ({ ok: true });

describe('Class: Router - OpenAPI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('getOpenAPISchema', () => {
    it('generates a document with default values when no route is registered', () => {
      // Prepare
      const app = new Router();

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema).toEqual({
        openapi: '3.1.0',
        info: {
          title: 'Powertools for AWS Lambda (TypeScript) API',
          version: '1.0.0',
        },
        servers: [{ url: '/' }],
        paths: {},
      });
    });

    it('includes the document-level configuration', () => {
      // Prepare
      const app = new Router();

      // Act
      const schema = app.getOpenAPISchema({
        title: 'Todos API',
        version: '2.0.0',
        summary: 'Manage todos',
        description: 'An API to manage todos',
        termsOfService: 'https://example.com/terms',
        contact: { name: 'Support', email: 'support@example.com' },
        license: { name: 'MIT-0' },
        servers: [{ url: 'https://api.example.com' }],
        tags: ['todos', { name: 'admin', description: 'Admin operations' }],
        securitySchemes: {
          apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' },
        },
        security: [{ apiKey: [] }],
        externalDocs: { url: 'https://example.com/docs' },
        extensions: { 'x-company': 'example' },
      });

      // Assess
      expect(schema).toEqual({
        openapi: '3.1.0',
        info: {
          title: 'Todos API',
          version: '2.0.0',
          summary: 'Manage todos',
          description: 'An API to manage todos',
          termsOfService: 'https://example.com/terms',
          contact: { name: 'Support', email: 'support@example.com' },
          license: { name: 'MIT-0' },
        },
        servers: [{ url: 'https://api.example.com' }],
        paths: {},
        components: {
          securitySchemes: {
            apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' },
          },
        },
        security: [{ apiKey: [] }],
        tags: [
          { name: 'todos' },
          { name: 'admin', description: 'Admin operations' },
        ],
        externalDocs: { url: 'https://example.com/docs' },
        'x-company': 'example',
      });
    });

    it('describes the parameters, body, and responses of a validated route', () => {
      // Prepare
      const app = new Router();
      app.post('/todos/:todoId', handler, {
        validation: {
          req: {
            path: z.object({ todoId: z.string().describe('The id') }),
            query: z.object({ verbose: z.string().optional() }),
            headers: z.object({ 'x-tenant': z.string() }),
            body: z.object({ title: z.string() }),
          },
          res: { body: z.object({ ok: z.boolean() }) },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths).toEqual({
        '/todos/{todoId}': {
          post: {
            operationId: 'handler_todos__todoId__post',
            parameters: [
              {
                name: 'todoId',
                in: 'path',
                required: true,
                description: 'The id',
                schema: { type: 'string', description: 'The id' },
              },
              {
                name: 'verbose',
                in: 'query',
                required: false,
                schema: { type: 'string' },
              },
              {
                name: 'x-tenant',
                in: 'header',
                required: true,
                schema: { type: 'string' },
              },
            ],
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: { title: { type: 'string' } },
                    required: ['title'],
                  },
                },
              },
            },
            responses: {
              [HttpStatusCodes.OK]: {
                description: 'Successful Response',
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: { ok: { type: 'boolean' } },
                      required: ['ok'],
                    },
                  },
                },
              },
              [HttpStatusCodes.UNPROCESSABLE_ENTITY]: {
                description: 'Validation Error',
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/RequestValidationError',
                    },
                  },
                },
              },
            },
          },
        },
      });
      expect(schema.components).toEqual({
        schemas: {
          RequestValidationError: expect.objectContaining({ type: 'object' }),
        },
      });
    });

    it('adds path parameters without a schema as required strings', () => {
      // Prepare
      const app = new Router();
      app.get('/users/:userId/posts/:postId', () => ({}), {
        validation: { req: { path: z.object({ userId: z.string() }) } },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/users/{userId}/posts/{postId}'].get).toMatchObject({
        operationId: '_users__userId__posts__postId__get',
        parameters: [
          { name: 'userId', in: 'path', required: true },
          {
            name: 'postId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
      });
    });

    it('describes routes without validation', () => {
      // Prepare
      const app = new Router();
      app.get('/health', () => ({}));

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths).toEqual({
        '/health': {
          get: {
            operationId: '_health_get',
            responses: {
              [HttpStatusCodes.OK]: { description: 'Successful Response' },
            },
          },
        },
      });
    });

    it('applies the route OpenAPI metadata', () => {
      // Prepare
      const app = new Router();
      app.get('/todos', [], () => ({}), {
        openapi: {
          summary: 'List todos',
          description: 'Lists every todo',
          tags: ['todos'],
          operationId: 'listTodos',
          deprecated: true,
          security: [{ apiKey: [] }],
          responseDescription: 'The todos',
          extensions: { 'x-internal': true },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths).toEqual({
        '/todos': {
          get: {
            tags: ['todos'],
            summary: 'List todos',
            description: 'Lists every todo',
            operationId: 'listTodos',
            responses: { [HttpStatusCodes.OK]: { description: 'The todos' } },
            deprecated: true,
            security: [{ apiKey: [] }],
            'x-internal': true,
          },
        },
      });
    });

    it('describes every method registered for a path', () => {
      // Prepare
      const app = new Router();
      app.route(() => ({}), {
        method: ['GET', 'DELETE'],
        path: '/todos/:id',
        openapi: { tags: ['todos'] },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(Object.keys(schema.paths['/todos/{id}'])).toEqual([
        'get',
        'delete',
      ]);
    });

    it('converts the schemas of custom responses', () => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ({}), {
        openapi: {
          responses: {
            [HttpStatusCodes.OK]: {
              description: 'The todos',
              content: { 'application/json': { schema: z.array(z.string()) } },
            },
            [HttpStatusCodes.NOT_FOUND]: {
              description: 'Not found',
              content: {
                'application/json': {
                  schema: { type: 'object' },
                  example: {},
                },
                'text/plain': { example: 'Not found' },
                'text/csv': { schema: withoutJsonSchema },
              },
            },
            [HttpStatusCodes.INTERNAL_SERVER_ERROR]: {
              description: 'Internal error',
            },
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].get).toMatchObject({
        responses: {
          [HttpStatusCodes.OK]: {
            description: 'The todos',
            content: {
              'application/json': {
                schema: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          [HttpStatusCodes.NOT_FOUND]: {
            description: 'Not found',
            content: {
              'application/json': { schema: { type: 'object' }, example: {} },
              'text/plain': { example: 'Not found' },
              'text/csv': {},
            },
          },
          [HttpStatusCodes.INTERNAL_SERVER_ERROR]: {
            description: 'Internal error',
          },
        },
      });
    });

    it('adds the response body schema to a custom 200 response without content', () => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ['a'], {
        validation: { res: { body: z.array(z.string()) } },
        openapi: {
          responses: {
            [HttpStatusCodes.OK]: { description: 'The todos' },
            [HttpStatusCodes.NO_CONTENT]: { description: 'No todos' },
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].get).toEqual({
        operationId: '_todos_get',
        responses: {
          [HttpStatusCodes.OK]: {
            description: 'The todos',
            content: {
              'application/json': {
                schema: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          [HttpStatusCodes.NO_CONTENT]: { description: 'No todos' },
        },
      });
    });

    it('keeps the content of a custom 200 response', () => {
      // Prepare
      const app = new Router();
      const content = { 'text/plain': { schema: { type: 'string' } } };
      app.get('/todos', () => 'ok', {
        validation: { res: { body: z.string() } },
        openapi: {
          responses: {
            [HttpStatusCodes.OK]: { description: 'The todos', content },
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].get.responses).toEqual({
        [HttpStatusCodes.OK]: { description: 'The todos', content },
      });
    });

    it('keeps a custom 422 response', () => {
      // Prepare
      const app = new Router();
      app.post('/todos', () => 'ok', {
        validation: { req: { body: z.object({ title: z.string() }) } },
        openapi: {
          responses: {
            [HttpStatusCodes.UNPROCESSABLE_ENTITY]: {
              description: 'Invalid todo',
            },
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].post.responses).toEqual({
        [HttpStatusCodes.UNPROCESSABLE_ENTITY]: { description: 'Invalid todo' },
      });
      expect(schema.components).toBeUndefined();
    });

    it('leaves out routes excluded from the schema', () => {
      // Prepare
      const app = new Router();
      app.get('/internal', () => ({}), { openapi: { includeInSchema: false } });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths).toEqual({});
    });

    it('leaves out regex routes', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'DEBUG');
      const app = new Router();
      app.get(/^\/files\/.+$/, () => ({}));

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths).toEqual({});
      expect(console.debug).toHaveBeenCalledWith(
        expect.stringContaining('uses a regular expression')
      );
    });

    it('moves schema definitions to the components and rewrites their references', () => {
      // Prepare
      const app = new Router();
      const Todo = z.object({ title: z.string() }).meta({ id: 'Todo' });
      app.post('/todos', () => ({ title: 'a' }), {
        validation: { req: { body: Todo }, res: { body: Todo } },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].post.requestBody).toEqual({
        required: true,
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/Todo' } },
        },
      });
      expect(schema.components).toEqual({
        schemas: {
          Todo: {
            type: 'object',
            properties: { title: { type: 'string' } },
            required: ['title'],
          },
          RequestValidationError: expect.any(Object),
        },
      });
    });

    it('moves draft-07 definitions to the components', () => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ({}), {
        validation: {
          res: {
            body: withJsonSchema({
              $ref: '#/definitions/Legacy',
              definitions: { Legacy: { type: 'object' } },
            }),
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(
        schema.paths['/todos'].get.responses[HttpStatusCodes.OK].content
      ).toEqual({
        'application/json': { schema: { $ref: '#/components/schemas/Legacy' } },
      });
      expect(schema.components).toEqual({
        schemas: { Legacy: { type: 'object' } },
      });
    });

    it('expands parameters from a referenced component', () => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ({}), {
        validation: {
          req: {
            query: z
              .object({ page: z.string(), tags: z.array(z.string()) })
              .meta({ id: 'Pagination' }),
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].get.parameters).toEqual([
        {
          name: 'page',
          in: 'query',
          required: true,
          schema: { type: 'string' },
        },
        {
          name: 'tags',
          in: 'query',
          required: true,
          schema: { type: 'array', items: { type: 'string' } },
        },
      ]);
    });

    it.each([
      { case: 'a non-object schema', jsonSchema: { type: 'string' } },
      { case: 'an external reference', jsonSchema: { $ref: '#/other/Thing' } },
      {
        case: 'a reference to a missing component',
        jsonSchema: { $ref: '#/components/schemas/Missing' },
      },
    ])('generates no parameters from $case', ({ jsonSchema }) => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ({}), {
        validation: { req: { query: withJsonSchema(jsonSchema) } },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].get.parameters).toBeUndefined();
    });

    it('accepts boolean property schemas', () => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ({}), {
        validation: {
          req: {
            query: withJsonSchema({
              type: 'object',
              properties: { any: true },
            }),
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].get.parameters).toEqual([
        { name: 'any', in: 'query', required: false, schema: true },
      ]);
    });

    it('warns and leaves out schemas without Standard JSON Schema support', () => {
      // Prepare
      const app = new Router();
      app.post('/todos', () => ({}), {
        validation: {
          req: { body: withoutJsonSchema },
          res: { body: withoutJsonSchema },
        },
      });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos'].post.requestBody).toBeUndefined();
      expect(schema.paths['/todos'].post.responses).toMatchObject({
        [HttpStatusCodes.OK]: { description: 'Successful Response' },
      });
      expect(console.warn).toHaveBeenCalledWith(
        "A schema from 'legacy' does not implement Standard JSON Schema and was left out of the OpenAPI schema"
      );
    });

    it('warns when two different schemas share a name', () => {
      // Prepare
      const app = new Router();
      const first = z.object({ a: z.string() }).meta({ id: 'Item' });
      const second = z.object({ b: z.string() }).meta({ id: 'Item' });
      app.post('/first', () => ({}), { validation: { req: { body: first } } });
      app.post('/second', () => ({}), {
        validation: { req: { body: second } },
      });
      app.post('/third', () => ({}), { validation: { req: { body: second } } });

      // Act
      app.getOpenAPISchema();

      // Assess
      expect(console.warn).toHaveBeenCalledOnce();
      expect(console.warn).toHaveBeenCalledWith(
        "Two different schemas share the name 'Item', the last one is used in the OpenAPI schema"
      );
    });

    it('converts schemas with the OpenAPI 3.0 target for OpenAPI 3.0 documents', () => {
      // Prepare
      const app = new Router();
      const input = vi.fn(() => ({ type: 'string' }));
      app.post('/todos', () => ({}), {
        validation: {
          req: {
            body: {
              '~standard': {
                version: 1,
                vendor: 'test',
                validate: (value: unknown) => ({ value }),
                jsonSchema: { input, output: input },
              },
            },
          },
        },
      });

      // Act
      const schema = app.getOpenAPISchema({
        openapiVersion: '3.0.3',
        summary: 'Only in 3.1',
      });

      // Assess
      expect(schema.openapi).toBe('3.0.3');
      expect(schema.info).toEqual({
        title: 'Powertools for AWS Lambda (TypeScript) API',
        version: '1.0.0',
      });
      expect(input).toHaveBeenCalledWith({ target: 'openapi-3.0' });
    });

    it('keeps the OpenAPI metadata of included routers', () => {
      // Prepare
      const todosRouter = new Router();
      todosRouter.get('/:id', () => ({}), {
        validation: { req: { path: z.object({ id: z.string() }) } },
        openapi: { summary: 'Get a todo' },
      });
      const app = new Router();
      app.includeRouter(todosRouter, { prefix: '/todos' });

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths['/todos/{id}'].get).toMatchObject({
        summary: 'Get a todo',
        parameters: [{ name: 'id', in: 'path', required: true }],
      });
    });
  });

  describe('enableSwagger', () => {
    const swaggerUiDist = 'swagger-ui-dist/absolute-path.js';
    let assetsDirectory: string;

    beforeAll(async () => {
      assetsDirectory = await mkdtemp(join(tmpdir(), 'swagger-ui-'));
      await writeFile(
        join(assetsDirectory, 'swagger-ui-bundle.js'),
        'var SwaggerUIBundle = "</script>";'
      );
      await writeFile(
        join(assetsDirectory, 'swagger-ui.css'),
        'body { content: "</style>"; }'
      );
    });

    afterAll(async () => {
      await rm(assetsDirectory, { recursive: true, force: true });
    });

    afterEach(() => {
      vi.doUnmock(swaggerUiDist);
    });

    it('serves the Swagger UI page with the swagger-ui-dist assets inline', async () => {
      // Prepare
      vi.doMock(swaggerUiDist, () => ({ default: () => assetsDirectory }));
      const app = new Router();
      app.get('/todos', () => ({}), { openapi: { summary: '</script>' } });
      app.enableSwagger({ title: 'Todos API' });

      // Act
      const result = await app.resolve(
        createTestEvent('/swagger', 'GET'),
        context
      );

      // Assess
      expect(result.statusCode).toBe(HttpStatusCodes.OK);
      expect(result.headers?.['content-type']).toBe('text/html; charset=utf-8');
      expect(result.body).toContain(
        '<style>body { content: "<\\/style>"; }</style>'
      );
      expect(result.body).toContain(
        '<script>var SwaggerUIBundle = "<\\/script>";</script>'
      );
      expect(result.body).not.toContain('cdn.jsdelivr.net');
      expect(result.body).toContain('persistAuthorization: false');
      expect(result.body).toContain(
        "oauth2RedirectUrl: baseUrl + '?format=oauth2-redirect'"
      );
      expect(result.body).not.toContain('ui.initOAuth');
      expect(result.body).toContain('"title":"Todos API"');
      expect(result.body).toContain('"summary":"\\u003c/script>"');
    });

    it('reads the swagger-ui-dist assets once', async () => {
      // Prepare
      const getAbsoluteFSPath = vi.fn(() => assetsDirectory);
      vi.doMock(swaggerUiDist, () => ({ default: getAbsoluteFSPath }));
      const app = new Router();
      app.enableSwagger();

      // Act
      await app.resolve(createTestEvent('/swagger', 'GET'), context);
      await app.resolve(createTestEvent('/swagger', 'GET'), context);

      // Assess
      expect(getAbsoluteFSPath).toHaveBeenCalledOnce();
    });

    it('loads the assets from the CDN when swagger-ui-dist is not available', async () => {
      // Prepare
      vi.doMock(swaggerUiDist, () => {
        throw new Error('Cannot find module');
      });
      vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'DEBUG');
      const app = new Router();
      app.enableSwagger();

      // Act
      const result = await app.resolve(
        createTestEvent('/swagger', 'GET'),
        context
      );

      // Assess
      expect(result.body).toContain(
        'href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css"'
      );
      expect(result.body).toContain(
        'src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"'
      );
      expect(console.debug).toHaveBeenCalledWith(
        expect.stringContaining(
          'Could not load the Swagger UI assets from swagger-ui-dist'
        )
      );
    });

    it('initializes OAuth2 in Swagger UI', async () => {
      // Prepare
      const app = new Router();
      app.enableSwagger({
        swaggerBaseUrl: 'https://assets.example.com',
        oauth2Config: { appName: 'todos</script>', clientId: 'client' },
      });

      // Act
      const result = await app.resolve(
        createTestEvent('/swagger', 'GET'),
        context
      );

      // Assess
      expect(result.body).toContain(
        'ui.initOAuth({"appName":"todos\\u003c/script>","clientId":"client"});'
      );
    });

    it('serves the OAuth2 redirect page with the oauth2-redirect format', async () => {
      // Prepare
      const app = new Router();
      app.enableSwagger();
      const event = createTestEvent('/swagger', 'GET');
      event.queryStringParameters = { format: 'oauth2-redirect' };

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(result.statusCode).toBe(HttpStatusCodes.OK);
      expect(result.headers?.['content-type']).toBe('text/html; charset=utf-8');
      expect(result.body).toContain(
        '<title>Swagger UI: OAuth2 Redirect</title>'
      );
      expect(result.body).toContain('window.opener.swaggerUIRedirectOauth2');
    });

    it('rejects an OAuth2 client secret outside development mode', () => {
      // Prepare
      const app = new Router();

      // Act & Assess
      expect(() =>
        app.enableSwagger({
          oauth2Config: { appName: 'todos', clientSecret: 'secret' },
        })
      ).toThrow(
        new SwaggerConfigurationError(
          'The Swagger UI OAuth2 client secret is sent to every browser and is only allowed when POWERTOOLS_DEV is enabled'
        )
      );
    });

    it('warns when an OAuth2 client secret is used in development mode', async () => {
      // Prepare
      vi.stubEnv('POWERTOOLS_DEV', 'true');
      const app = new Router();

      // Act
      app.enableSwagger({
        swaggerBaseUrl: 'https://assets.example.com',
        oauth2Config: { appName: 'todos', clientSecret: 'secret' },
      });
      const result = await app.resolve(
        createTestEvent('/swagger', 'GET'),
        context
      );

      // Assess
      expect(console.warn).toHaveBeenCalledWith(
        'The Swagger UI OAuth2 configuration exposes the client secret, do not use it outside local development'
      );
      expect(result.body).toContain('"clientSecret":"secret"');
    });

    it('serves the OpenAPI schema as JSON with the json format', async () => {
      // Prepare
      const app = new Router();
      app.get('/todos', () => ({}));
      app.enableSwagger();
      const event = createTestEvent('/swagger', 'GET');
      event.queryStringParameters = { format: 'json' };

      // Act
      const result = await app.resolve(event, context);

      // Assess
      expect(result.statusCode).toBe(HttpStatusCodes.OK);
      expect(JSON.parse(result.body)).toEqual({
        openapi: '3.1.0',
        info: {
          title: 'Powertools for AWS Lambda (TypeScript) API',
          version: '1.0.0',
        },
        servers: [{ url: '/' }],
        paths: {
          '/todos': {
            get: {
              operationId: '_todos_get',
              responses: {
                [HttpStatusCodes.OK]: { description: 'Successful Response' },
              },
            },
          },
        },
      });
    });

    it('leaves the Swagger UI route out of the schema', () => {
      // Prepare
      const app = new Router();
      app.enableSwagger();

      // Act
      const schema = app.getOpenAPISchema();

      // Assess
      expect(schema.paths).toEqual({});
    });

    it('applies the middleware to the Swagger UI route', async () => {
      // Prepare
      const middleware: Middleware = async () =>
        new Response('Unauthorized', { status: HttpStatusCodes.UNAUTHORIZED });
      const app = new Router();
      app.enableSwagger({ middleware: [middleware] });

      // Act
      const result = await app.resolve(
        createTestEvent('/swagger', 'GET'),
        context
      );

      // Assess
      expect(result.statusCode).toBe(HttpStatusCodes.UNAUTHORIZED);
    });

    it('applies the Swagger UI options to the page', async () => {
      // Prepare
      const app = new Router();
      app.enableSwagger({
        path: '/docs',
        swaggerBaseUrl: 'https://assets.example.com/swagger/',
        persistAuthorization: true,
        servers: [{ url: 'https://api.example.com' }],
      });

      // Act
      const result = await app.resolve(
        createTestEvent('/docs', 'GET'),
        context
      );

      // Assess
      expect(result.body).toContain(
        'href="https://assets.example.com/swagger/swagger-ui.css"'
      );
      expect(result.body).toContain('persistAuthorization: true');
      expect(result.body).toContain(
        '"servers":[{"url":"https://api.example.com"}]'
      );
    });

    it.each([
      {
        case: 'the V1 stage in the path',
        event: () => {
          const event = createTestEvent('/swagger', 'GET');
          event.requestContext.stage = 'prod';
          event.requestContext.path = '/prod/swagger';
          return event;
        },
        url: '/prod',
      },
      {
        case: 'a V1 custom domain',
        event: () => {
          const event = createTestEvent('/swagger', 'GET');
          event.requestContext.stage = 'prod';
          return event;
        },
        url: '/',
      },
      {
        case: 'the V2 stage in the path',
        event: () => {
          const event = createTestEventV2('/swagger', 'GET');
          event.requestContext.stage = 'dev';
          event.requestContext.http.path = '/dev/swagger';
          return event;
        },
        url: '/dev',
      },
      {
        case: 'the V2 default stage',
        event: () => createTestEventV2('/swagger', 'GET'),
        url: '/',
      },
      {
        case: 'an ALB event',
        event: () => createTestALBEvent('/swagger', 'GET'),
        url: '/',
      },
    ])('sets the server URL from $case', async ({ event, url }) => {
      // Prepare
      const app = new Router();
      app.enableSwagger();

      // Act
      const result = await app.resolve(event(), context);

      // Assess
      expect(result.body).toContain(`"servers":[{"url":"${url}"}]`);
    });

    it('sets the server URL for a Web Request', async () => {
      // Prepare
      const app = new Router();
      app.enableSwagger();

      // Act
      const response = await app.resolveRequest(
        new Request('https://example.com/swagger?format=json'),
        context
      );

      // Assess
      expect(response.status).toBe(HttpStatusCodes.OK);
      expect(await response.json()).toMatchObject({ servers: [{ url: '/' }] });
    });
  });
});
