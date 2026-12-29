import type { JSONObject } from '@aws-lambda-powertools/commons/types';
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  HttpStatusCodes,
  OpenAPIComponentConflictError,
  OpenAPIDocumentFnNotSetError,
  OpenAPILocalReferenceError,
  OpenAPIOperationIdConflictError,
  Router,
} from '../../../../src/http/index.js';
import { buildOpenAPIDocument } from '../../../../src/http/openapi.js';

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

  describe('getOpenAPIDocument', () => {
    it('throws when the router has no OpenAPI document function', () => {
      // Prepare
      const app = new Router();

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPIDocumentFnNotSetError()
      );
    });

    it('generates a document with default values when no route is registered', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document).toEqual({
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });

      // Act
      const document = app.getOpenAPIDocument({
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
      expect(document).toEqual({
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths).toEqual({
        '/todos/{todoId}': {
          post: {
            operationId: 'post_todos_todoId',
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
      expect(document.components).toEqual({
        schemas: {
          RequestValidationError: expect.objectContaining({ type: 'object' }),
        },
      });
    });

    it('adds path parameters without a schema as required strings', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/users/:userId/posts/:postId', () => ({}), {
        validation: { req: { path: z.object({ userId: z.string() }) } },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(
        document.paths['/users/{userId}/posts/{postId}'].get
      ).toMatchObject({
        operationId: 'get_users_userId_posts_postId',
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/health', () => ({}));

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths).toEqual({
        '/health': {
          get: {
            operationId: 'get_health',
            responses: {
              [HttpStatusCodes.OK]: { description: 'Successful Response' },
            },
          },
        },
      });
    });

    it('applies the route OpenAPI metadata', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths).toEqual({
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.route(() => ({}), {
        method: ['GET', 'DELETE'],
        path: '/todos/:id',
        openapi: { tags: ['todos'] },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(Object.keys(document.paths['/todos/{id}'])).toEqual([
        'get',
        'delete',
      ]);
    });

    it('converts the schemas of custom responses', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get).toMatchObject({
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get).toEqual({
        operationId: 'get_todos',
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get.responses).toEqual({
        [HttpStatusCodes.OK]: { description: 'The todos', content },
      });
    });

    it('keeps a custom 422 response', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].post.responses).toEqual({
        [HttpStatusCodes.UNPROCESSABLE_ENTITY]: { description: 'Invalid todo' },
      });
      expect(document.components).toBeUndefined();
    });

    it('leaves out routes excluded from the document', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/internal', () => ({}), {
        openapi: { includeInDocument: false },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths).toEqual({});
    });

    it('leaves out regex routes', () => {
      // Prepare
      vi.stubEnv('AWS_LAMBDA_LOG_LEVEL', 'DEBUG');
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get(/^\/files\/.+$/, () => ({}));

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths).toEqual({});
      expect(console.debug).toHaveBeenCalledWith(
        expect.stringContaining('uses a regular expression')
      );
    });

    it('moves schema definitions to the components and rewrites their references', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const Todo = z.object({ title: z.string() }).meta({ id: 'Todo' });
      app.post('/todos', () => ({ title: 'a' }), {
        validation: { req: { body: Todo }, res: { body: Todo } },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].post.requestBody).toEqual({
        required: true,
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/Todo' } },
        },
      });
      expect(document.components).toEqual({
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
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(
        document.paths['/todos'].get.responses[HttpStatusCodes.OK].content
      ).toEqual({
        'application/json': { schema: { $ref: '#/components/schemas/Legacy' } },
      });
      expect(document.components).toEqual({
        schemas: { Legacy: { type: 'object' } },
      });
    });

    it('expands parameters from a referenced component', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get.parameters).toEqual([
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
      {
        case: 'an external reference',
        jsonSchema: { $ref: 'https://example.com/schemas/thing.json' },
      },
      {
        case: 'a reference to a missing component',
        jsonSchema: { $ref: '#/components/schemas/Missing' },
      },
    ])('generates no parameters from $case', ({ jsonSchema }) => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/todos', () => ({}), {
        validation: { req: { query: withJsonSchema(jsonSchema) } },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get.parameters).toBeUndefined();
    });

    it('accepts boolean property schemas', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get.parameters).toEqual([
        { name: 'any', in: 'query', required: false, schema: true },
      ]);
    });

    it('warns and leaves out schemas without Standard JSON Schema support', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.post('/todos', () => ({}), {
        validation: {
          req: { body: withoutJsonSchema },
          res: { body: withoutJsonSchema },
        },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].post.requestBody).toBeUndefined();
      expect(document.paths['/todos'].post.responses).toMatchObject({
        [HttpStatusCodes.OK]: { description: 'Successful Response' },
      });
      expect(console.warn).toHaveBeenCalledWith(
        "A schema from 'legacy' in route POST /todos does not implement Standard JSON Schema and was left out of the OpenAPI document"
      );
    });

    it('names the route when a schema has no JSON Schema equivalent', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/todos', () => [], {
        validation: { req: { query: z.object({ limit: z.string() }) } },
      });
      app.get('/events', () => [], {
        validation: { req: { query: z.object({ since: z.coerce.date() }) } },
      });

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        expect.objectContaining({
          name: 'OpenAPISchemaConversionError',
          message: expect.stringContaining(
            "A schema from 'zod' in route GET /events can't be converted to JSON Schema (Error: Date cannot be represented in JSON Schema)"
          ),
          vendor: 'zod',
          route: 'GET /events',
          cause: new Error('Date cannot be represented in JSON Schema'),
        })
      );
    });

    it('describes a string that is converted to a date', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const query = z.object({ since: z.string().pipe(z.coerce.date()) });
      app.get('/events', () => [], { validation: { req: { query } } });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/events'].get.parameters).toEqual([
        {
          name: 'since',
          in: 'query',
          required: true,
          schema: { type: 'string' },
        },
      ]);
    });

    it('throws when two different schemas share a component name', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const first = z.object({ a: z.string() }).meta({ id: 'Item' });
      const second = z.object({ b: z.string() }).meta({ id: 'Item' });
      app.post('/first', () => ({}), { validation: { req: { body: first } } });
      app.post('/second', () => ({}), {
        validation: { req: { body: second } },
      });

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPIComponentConflictError('Item', 'POST /first', 'POST /second')
      );
    });

    it('adds a schema used by several routes once', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const Item = z.object({ a: z.string() }).meta({ id: 'Item' });
      app.post('/first', () => ({}), { validation: { req: { body: Item } } });
      app.post('/second', () => ({}), { validation: { req: { body: Item } } });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(Object.keys(document.components?.schemas ?? {})).toEqual([
        'Item',
        'RequestValidationError',
      ]);
    });

    it('throws when a schema refers to its own root', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const Category = z.object({
        name: z.string(),
        get children() {
          return z.array(Category);
        },
      });
      app.post('/categories', () => ({}), {
        validation: { req: { body: Category } },
      });

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPILocalReferenceError('#', 'POST /categories')
      );
    });

    it('throws when a schema has a local reference outside its definitions', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.post('/todos', () => ({}), {
        validation: {
          req: {
            body: withJsonSchema({
              type: 'object',
              properties: {
                title: { type: 'string' },
                subtitle: { $ref: '#/properties/title' },
              },
            }),
          },
        },
      });

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPILocalReferenceError('#/properties/title', 'POST /todos')
      );
    });

    it('throws when recursive schemas without an ID get the same generated name', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const Category = z.object({
        name: z.string(),
        get children() {
          return z.array(Category);
        },
      });
      const Comment = z.object({
        text: z.string(),
        get replies() {
          return z.array(Comment);
        },
      });
      app.post('/categories', () => ({}), {
        validation: { req: { body: z.object({ tree: Category }) } },
      });
      app.post('/comments', () => ({}), {
        validation: { req: { body: z.object({ thread: Comment }) } },
      });

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPIComponentConflictError(
          '__schema0',
          'POST /categories',
          'POST /comments'
        )
      );
      expect(() => app.getOpenAPIDocument()).toThrow(
        "Recursive schemas without an ID get generated names, such as Zod's '__schema0'"
      );
    });

    it('references a recursive schema with an ID as a component', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      const Category = z
        .object({
          name: z.string(),
          get children() {
            return z.array(Category);
          },
        })
        .meta({ id: 'Category' });
      app.post('/categories', () => ({}), {
        validation: { req: { body: Category } },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.components?.schemas?.Category).toEqual({
        type: 'object',
        properties: {
          name: { type: 'string' },
          children: {
            type: 'array',
            items: { $ref: '#/components/schemas/Category' },
          },
        },
        required: ['name', 'children'],
      });
    });

    it('converts schemas with the draft 2020-12 target', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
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
      app.getOpenAPIDocument();

      // Assess
      expect(input).toHaveBeenCalledWith({ target: 'draft-2020-12' });
    });

    it.each([
      { path: '/', operationId: 'get' },
      { path: '/todos/', operationId: 'get_todos' },
      { path: '/todo-items/:itemId', operationId: 'get_todo_items_itemId' },
      { path: '/todo_items/', operationId: 'get_todo_items' },
    ] as const)(
      'builds the operation ID $operationId from the path $path',
      ({ path, operationId }) => {
        // Prepare
        const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
        app.get(path, () => ({}));

        // Act
        const document = app.getOpenAPIDocument();

        // Assess
        const [operation] = Object.values(document.paths);
        expect(operation.get.operationId).toBe(operationId);
      }
    );

    it('builds the operation ID of a path with many separators in linear time', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get(`/${'-'.repeat(100_000)}a`, () => ({}));

      // Act
      const start = performance.now();
      const document = app.getOpenAPIDocument();
      const duration = performance.now() - start;

      // Assess
      const [operation] = Object.values(document.paths);
      expect(operation.get.operationId).toBe('get_a');
      expect(duration).toBeLessThan(1000);
    });

    it('keeps a __proto__ path and component as own properties', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/__proto__', () => ({}), {
        validation: {
          res: {
            body: withJsonSchema({
              $ref: '#/$defs/__proto__',
              $defs: JSON.parse('{"__proto__": {"type": "object"}}'),
            }),
          },
        },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(Object.hasOwn(document.paths, '/__proto__')).toBe(true);
      expect(Object.getPrototypeOf(document.paths)).toBe(Object.prototype);
      expect(
        Object.hasOwn(document.components?.schemas ?? {}, '__proto__')
      ).toBe(true);
      expect(Object.getPrototypeOf(document.components?.schemas)).toBe(
        Object.prototype
      );
    });

    it('keeps the prototype intact for a __proto__ path without a leading slash', () => {
      // Prepare
      // A router rejects this path at registration, so pass the route straight to the document
      // function; the cast stands in for a JavaScript caller that skips the leading slash
      const routes = [
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test a path without a leading slash
        { method: 'GET' as const, path: '__proto__' as `/${string}` },
      ];

      // Act
      const document = buildOpenAPIDocument({
        routes,
        config: {},
        logger: console,
      });

      // Assess
      expect(Object.hasOwn(document.paths, '__proto__')).toBe(true);
      expect(Object.hasOwn(Object.prototype, 'get')).toBe(false);
    });

    it('throws when two paths build the same default operation ID', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/todos/:id', () => ({}));
      app.get('/todos/id', () => ({}));

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPIOperationIdConflictError(
          'get_todos_id',
          'GET /todos/id',
          'GET /todos/:id'
        )
      );
    });

    it('throws when two routes set the same operation ID', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/todos', () => ({}), { openapi: { operationId: 'listTodos' } });
      app.get('/tasks', () => ({}), { openapi: { operationId: 'listTodos' } });

      // Act & Assess
      expect(() => app.getOpenAPIDocument()).toThrow(
        new OpenAPIOperationIdConflictError(
          'listTodos',
          'GET /todos',
          'GET /tasks'
        )
      );
    });

    it('leaves out path schema properties without a matching path segment', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.get('/items', () => ({}), {
        validation: { req: { path: z.object({ ghost: z.string() }) } },
      });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/items'].get.parameters).toBeUndefined();
    });

    it('adds no 422 response when the request validation has no schema', () => {
      // Prepare
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      // @ts-expect-error - the types require a schema in `req`, but JavaScript callers can pass an empty object
      app.get('/todos', () => ({}), { validation: { req: {} } });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos'].get.responses).toEqual({
        [HttpStatusCodes.OK]: { description: 'Successful Response' },
      });
      expect(document.components).toBeUndefined();
    });

    it('keeps the OpenAPI metadata of included routers', () => {
      // Prepare
      const todosRouter = new Router();
      todosRouter.get('/:id', () => ({}), {
        validation: { req: { path: z.object({ id: z.string() }) } },
        openapi: { summary: 'Get a todo' },
      });
      const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
      app.includeRouter(todosRouter, { prefix: '/todos' });

      // Act
      const document = app.getOpenAPIDocument();

      // Assess
      expect(document.paths['/todos/{id}'].get).toMatchObject({
        summary: 'Get a todo',
        parameters: [{ name: 'id', in: 'path', required: true }],
      });
    });
  });
});
