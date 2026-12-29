import { isRecord, isRegExp } from '@aws-lambda-powertools/commons/typeutils';
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec';
import type {
  JSONSchema,
  OpenAPIConfig,
  OpenAPIDocument,
  OpenAPIDocumentContent,
  OpenAPIDocumentFnOptions,
  OpenAPIDocumentResponse,
  OpenAPILogger,
  OpenAPIOperation,
  OpenAPIParameter,
  OpenAPIResponse,
  OpenAPIRoute,
  OpenAPISchemaInput,
} from '../types/openapi.js';
import {
  COMPONENTS_REF_PREFIX,
  HttpStatusCodes,
  LOCAL_DEFINITIONS_REF_REGEX,
  OPENAPI_DEFAULTS,
  PARAM_PATTERN,
  REQUEST_VALIDATION_ERROR_COMPONENT,
  REQUEST_VALIDATION_ERROR_SCHEMA,
} from './constants.js';
import {
  OpenAPIComponentConflictError,
  OpenAPILocalReferenceError,
  OpenAPIOperationIdConflictError,
  OpenAPISchemaConversionError,
} from './errors.js';

/**
 * Checks whether a schema is a Standard Schema rather than a plain JSON Schema.
 *
 * @param schema - The schema to check
 * @internal
 */
const isStandardSchema = (
  schema: OpenAPISchemaInput
): schema is StandardSchemaV1 | StandardJSONSchemaV1 => '~standard' in schema;

/**
 * Points local `$defs` and `definitions` references to the document components.
 *
 * @param value - The part of a JSON Schema to rewrite
 * @param route - The route the schema belongs to, as `METHOD /path`
 * @internal
 */
const rewriteRefs = (value: unknown, route: string): unknown => {
  if (Array.isArray(value))
    return value.map((item) => rewriteRefs(item, route));
  if (isRecord(value)) return rewriteSchemaRefs(value, route);
  return value;
};

/**
 * Points the references of a JSON Schema object to the document components.
 *
 * Any other local reference, such as `#` for the root of the schema, would point to a part of the document instead,
 * so it throws. References to the document components are kept.
 *
 * @param schema - The JSON Schema to rewrite
 * @param route - The route the schema belongs to, as `METHOD /path`
 * @internal
 */
const rewriteSchemaRefs = (schema: JSONSchema, route: string): JSONSchema =>
  Object.fromEntries(
    Object.entries(schema).map(([key, value]) => {
      if (key !== '$ref' || typeof value !== 'string') {
        return [key, rewriteRefs(value, route)];
      }
      if (
        value.startsWith('#') &&
        !LOCAL_DEFINITIONS_REF_REGEX.test(value) &&
        !value.startsWith(COMPONENTS_REF_PREFIX)
      ) {
        throw new OpenAPILocalReferenceError(value, route);
      }
      return [
        key,
        value.replace(LOCAL_DEFINITIONS_REF_REGEX, COMPONENTS_REF_PREFIX),
      ];
    })
  );

/**
 * Builds the default operation ID of a route from its method and path, for example `get_todos_todoId`.
 *
 * The handler name isn't used, because inline functions have none and minifiers rename functions. Different paths
 * can build the same ID, for example `/todos/:id` and `/todos/id`, which the builder reports as a conflict.
 *
 * @param method - The HTTP method of the route
 * @param openapiPath - The path of the route, in the OpenAPI format
 * @internal
 */
const toOperationId = (method: string, openapiPath: string): string =>
  [method.toLowerCase(), ...openapiPath.split(/\W+/)]
    .filter((part) => part !== '')
    .join('_');

/**
 * Builds an OpenAPI 3.1 document from routes and their validation schemas.
 *
 * @internal
 */
class OpenAPIDocumentBuilder {
  readonly #config: OpenAPIConfig;
  readonly #logger: OpenAPILogger;
  /**
   * The reusable schemas of the document, in a map because their names come from the validation schemas.
   */
  readonly #components = new Map<string, unknown>();
  /**
   * The route that first added each component, used to report conflicting components.
   */
  readonly #componentRoutes = new Map<string, string>();
  /**
   * The route that uses each operation ID, used to report conflicting operation IDs.
   */
  readonly #operationIdRoutes = new Map<string, string>();
  /**
   * The route being described, as `METHOD /path`.
   */
  #currentRoute = '';

  /**
   * Creates a builder for a single document.
   *
   * @param config - The document-level configuration
   * @param logger - The logger used to report what is left out of the document
   */
  public constructor(config: OpenAPIConfig, logger: OpenAPILogger) {
    this.#config = config;
    this.#logger = logger;
  }

  /**
   * Builds the OpenAPI document for the given routes.
   *
   * Paths and operations are collected in maps and converted with `Object.fromEntries()`, which defines own
   * properties, so a path such as `__proto__` can't change the prototype of the document objects.
   *
   * @param routes - The routes to describe
   */
  public build(routes: readonly OpenAPIRoute[]): OpenAPIDocument {
    const paths = new Map<string, Record<string, OpenAPIOperation>>();

    for (const route of routes) {
      if (route.openapi?.includeInDocument === false) continue;
      if (isRegExp(route.path)) {
        this.#logger.debug(
          `Route ${route.method} ${route.path} uses a regular expression and was left out of the OpenAPI document`
        );
        continue;
      }
      this.#currentRoute = `${route.method} ${route.path}`;
      const openapiPath = route.path.replace(PARAM_PATTERN, '{$1}');
      paths.set(openapiPath, {
        ...paths.get(openapiPath),
        [route.method.toLowerCase()]: this.#buildOperation(
          route,
          route.path,
          openapiPath
        ),
      });
    }

    return this.#buildDocument(Object.fromEntries(paths));
  }

  /**
   * Combines the paths with the document-level configuration and the collected components.
   *
   * @param paths - The operations of the document, by path and method
   */
  #buildDocument(paths: OpenAPIDocument['paths']): OpenAPIDocument {
    const config = this.#config;
    const hasSchemas = this.#components.size > 0;

    return {
      openapi: OPENAPI_DEFAULTS.OPENAPI_VERSION,
      info: {
        title: config.title ?? OPENAPI_DEFAULTS.TITLE,
        version: config.version ?? OPENAPI_DEFAULTS.VERSION,
        ...(config.summary !== undefined && { summary: config.summary }),
        ...(config.description !== undefined && {
          description: config.description,
        }),
        ...(config.termsOfService !== undefined && {
          termsOfService: config.termsOfService,
        }),
        ...(config.contact !== undefined && { contact: config.contact }),
        ...(config.license !== undefined && { license: config.license }),
      },
      servers: config.servers ?? [{ url: OPENAPI_DEFAULTS.SERVER_URL }],
      paths,
      ...((hasSchemas || config.securitySchemes !== undefined) && {
        components: {
          ...(hasSchemas && {
            schemas: Object.fromEntries(this.#components),
          }),
          ...(config.securitySchemes !== undefined && {
            securitySchemes: config.securitySchemes,
          }),
        },
      }),
      ...(config.security !== undefined && { security: config.security }),
      ...(config.tags !== undefined && {
        tags: config.tags.map((tag) =>
          typeof tag === 'string' ? { name: tag } : tag
        ),
      }),
      ...(config.externalDocs !== undefined && {
        externalDocs: config.externalDocs,
      }),
      ...config.extensions,
    };
  }

  /**
   * Describes a route as an OpenAPI operation.
   *
   * @param route - The route to describe
   * @param path - The path of the route, as registered
   * @param openapiPath - The path of the route, in the OpenAPI format
   */
  #buildOperation(
    route: OpenAPIRoute,
    path: string,
    openapiPath: string
  ): OpenAPIOperation {
    const { openapi = {}, validation } = route;
    const requestBody = validation?.req?.body;
    const bodySchema = requestBody ? this.#convert(requestBody) : null;
    const parameters = this.#buildParameters(route, path);
    const operationId =
      openapi.operationId ?? toOperationId(route.method, openapiPath);
    this.#addOperationId(operationId);

    return {
      ...(openapi.tags !== undefined && { tags: openapi.tags }),
      ...(openapi.summary !== undefined && { summary: openapi.summary }),
      ...(openapi.description !== undefined && {
        description: openapi.description,
      }),
      operationId,
      ...(parameters.length > 0 && { parameters }),
      ...(bodySchema !== null && {
        requestBody: {
          required: true,
          content: { [OPENAPI_DEFAULTS.CONTENT_TYPE]: { schema: bodySchema } },
        },
      }),
      responses: this.#buildResponses(route),
      ...(openapi.deprecated && { deprecated: true }),
      ...(openapi.security !== undefined && { security: openapi.security }),
      ...openapi.extensions,
    };
  }

  /**
   * Describes the parameters of a route.
   *
   * Path parameters come from the `:param` segments of the path, and are always required, as the OpenAPI
   * specification requires. Each one uses the property of the `req.path` schema with the same name, or a string
   * schema when there's none. Properties of the `req.path` schema without a matching segment are left out.
   *
   * @param route - The route to describe
   * @param path - The path of the route, as registered
   */
  #buildParameters(route: OpenAPIRoute, path: string): OpenAPIParameter[] {
    const request = route.validation?.req;
    const describedPathParameters = new Map(
      this.#toParameters('path', request?.path).map((parameter) => [
        parameter.name,
        parameter,
      ])
    );
    const pathParameters = [...path.matchAll(PARAM_PATTERN)].map(
      ([, name]): OpenAPIParameter =>
        describedPathParameters.get(name) ?? {
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        }
    );

    return [
      ...pathParameters,
      ...this.#toParameters('query', request?.query),
      ...this.#toParameters('header', request?.headers),
    ];
  }

  /**
   * Describes the responses of a route.
   *
   * A `422` response is added when the route validates at least one part of the request, unless the route
   * documents its own `422`.
   *
   * @param route - The route to describe
   */
  #buildResponses(route: OpenAPIRoute): OpenAPIOperation['responses'] {
    const { openapi = {}, validation } = route;
    const request = validation?.req;
    const validatesRequest =
      request !== undefined &&
      (request.body !== undefined ||
        request.headers !== undefined ||
        request.path !== undefined ||
        request.query !== undefined);
    const configuredResponses = openapi.responses ?? {
      [HttpStatusCodes.OK]: {
        description:
          openapi.responseDescription ?? OPENAPI_DEFAULTS.RESPONSE_DESCRIPTION,
      },
    };
    const responses: OpenAPIOperation['responses'] = Object.fromEntries(
      Object.entries(configuredResponses).map(([status, response]) => [
        status,
        this.#convertResponse(response),
      ])
    );

    const okResponse = responses[HttpStatusCodes.OK];
    const responseBody = validation?.res?.body;
    if (okResponse && okResponse.content === undefined && responseBody) {
      const schema = this.#convert(responseBody);
      if (schema !== null) {
        okResponse.content = { [OPENAPI_DEFAULTS.CONTENT_TYPE]: { schema } };
      }
    }

    const unprocessable = HttpStatusCodes.UNPROCESSABLE_ENTITY;
    if (validatesRequest && responses[unprocessable] === undefined) {
      this.#addComponent(
        REQUEST_VALIDATION_ERROR_COMPONENT,
        REQUEST_VALIDATION_ERROR_SCHEMA
      );
      responses[unprocessable] = {
        description: OPENAPI_DEFAULTS.VALIDATION_ERROR_DESCRIPTION,
        content: {
          [OPENAPI_DEFAULTS.CONTENT_TYPE]: {
            schema: {
              $ref: `${COMPONENTS_REF_PREFIX}${REQUEST_VALIDATION_ERROR_COMPONENT}`,
            },
          },
        },
      };
    }

    return responses;
  }

  /**
   * Converts the schemas of a configured response.
   *
   * @param response - The response to convert
   */
  #convertResponse(response: OpenAPIResponse): OpenAPIDocumentResponse {
    const { content: configuredContent, ...rest } = response;
    if (configuredContent === undefined) return rest;

    const content: OpenAPIDocumentContent = Object.fromEntries(
      Object.entries(configuredContent).map(([name, mediaType]) => {
        const { schema, ...mediaTypeRest } = mediaType;
        const converted = schema ? this.#convert(schema) : null;
        return [
          name,
          {
            ...mediaTypeRest,
            ...(converted !== null && { schema: converted }),
          },
        ];
      })
    );
    return { ...rest, content };
  }

  /**
   * Expands an object schema into one OpenAPI parameter per property.
   *
   * A property schema of `true`, which JSON Schema allows for a value of any type, is kept as is.
   *
   * @param location - Where the parameters are sent
   * @param schema - The schema of the request part
   */
  #toParameters(
    location: OpenAPIParameter['in'],
    schema?: OpenAPISchemaInput
  ): OpenAPIParameter[] {
    const converted = schema ? this.#convert(schema) : null;
    if (converted === null) return [];
    const { properties, required } = this.#resolveRef(converted);
    if (!isRecord(properties)) return [];
    const requiredNames: unknown[] = Array.isArray(required) ? required : [];

    return Object.entries(properties).map(([name, property]) => {
      const propertySchema = isRecord(property) ? property : true;
      const description =
        propertySchema === true ? undefined : propertySchema.description;
      return {
        name,
        in: location,
        required: location === 'path' || requiredNames.includes(name),
        ...(typeof description === 'string' && { description }),
        schema: propertySchema,
      };
    });
  }

  /**
   * Returns the component a schema refers to, or the schema itself when it's not a reference to a component.
   *
   * @param schema - The schema to resolve
   */
  #resolveRef(schema: JSONSchema): JSONSchema {
    const { $ref: ref } = schema;
    if (typeof ref !== 'string' || !ref.startsWith(COMPONENTS_REF_PREFIX)) {
      return schema;
    }
    const component = this.#components.get(
      ref.slice(COMPONENTS_REF_PREFIX.length)
    );
    return isRecord(component) ? component : schema;
  }

  /**
   * Converts a schema to JSON Schema and moves its definitions to the document components.
   *
   * Returns `null` when the schema comes from a library without JSON Schema support.
   *
   * @param schema - A Standard Schema with JSON Schema support or a JSON Schema
   */
  #convert(schema: OpenAPISchemaInput): JSONSchema | null {
    const jsonSchema = this.#toJSONSchema(schema);
    if (jsonSchema === null) return null;

    const { $schema: _, $defs, definitions, ...rest } = jsonSchema;
    for (const nested of [definitions, $defs]) {
      if (!isRecord(nested)) continue;
      for (const [name, definition] of Object.entries(nested)) {
        this.#addComponent(name, rewriteRefs(definition, this.#currentRoute));
      }
    }

    return rewriteSchemaRefs(rest, this.#currentRoute);
  }

  /**
   * Returns the JSON Schema of a schema, or `null` when its library doesn't support JSON Schema.
   *
   * Libraries throw on types without a JSON Schema equivalent, such as dates in Zod. Their errors don't tell which
   * route the schema belongs to, so they are wrapped in one that does.
   *
   * @param schema - A Standard Schema with JSON Schema support or a JSON Schema
   */
  #toJSONSchema(schema: OpenAPISchemaInput): JSONSchema | null {
    if (!isStandardSchema(schema)) return schema;

    const standard = schema['~standard'];
    if ('jsonSchema' in standard) {
      try {
        return standard.jsonSchema.input({
          target: OPENAPI_DEFAULTS.JSON_SCHEMA_TARGET,
        });
      } catch (error) {
        throw new OpenAPISchemaConversionError(
          standard.vendor,
          this.#currentRoute,
          error
        );
      }
    }

    this.#logger.warn(
      `A schema from '${standard.vendor}' in route ${this.#currentRoute} does not implement Standard JSON Schema and was left out of the OpenAPI document`
    );
    return null;
  }

  /**
   * Adds a schema to the document components.
   *
   * The same schema can be added by several routes, but two different schemas can't share a name.
   *
   * @param name - The name of the component
   * @param component - The schema of the component
   */
  #addComponent(name: string, component: unknown): void {
    const firstRoute = this.#componentRoutes.get(name);
    if (firstRoute === undefined) {
      this.#components.set(name, component);
      this.#componentRoutes.set(name, this.#currentRoute);
      return;
    }
    if (
      JSON.stringify(this.#components.get(name)) !== JSON.stringify(component)
    ) {
      throw new OpenAPIComponentConflictError(
        name,
        firstRoute,
        this.#currentRoute
      );
    }
  }

  /**
   * Records the operation ID of the route being described.
   *
   * OpenAPI requires operation IDs to be unique, so two operations can't use the same one, whether it's the
   * default or set with `openapi.operationId`.
   *
   * @param operationId - The operation ID of the route
   */
  #addOperationId(operationId: string): void {
    const firstRoute = this.#operationIdRoutes.get(operationId);
    if (firstRoute !== undefined) {
      throw new OpenAPIOperationIdConflictError(
        operationId,
        firstRoute,
        this.#currentRoute
      );
    }
    this.#operationIdRoutes.set(operationId, this.#currentRoute);
  }
}

/**
 * Builds the OpenAPI 3.1 document of a router.
 *
 * Pass this function to the `Router` as `openAPIDocumentFn` to enable
 * `Router.getOpenAPIDocument()`. It's exported separately, so functions that
 * don't generate a document don't bundle it.
 *
 * Request and response schemas come from the route `validation` options and are converted with
 * [Standard JSON Schema](https://standardschema.dev/json-schema), which Zod 4 and ArkType schemas implement.
 * Valibot schemas need the `toStandardJsonSchema` wrapper from `@valibot/to-json-schema`. Schemas with an ID,
 * such as Zod schemas with `.meta({ id })`, become reusable `components.schemas`.
 *
 * @example
 * ```typescript
 * import { Router } from '@aws-lambda-powertools/event-handler/http';
 * import { buildOpenAPIDocument } from '@aws-lambda-powertools/event-handler/http/openapi';
 *
 * const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
 * ```
 *
 * @param {Object} options - The routes to describe, the document-level configuration, and the logger
 * @param {OpenAPIRoute[]} options.routes - The routes to describe
 * @param {OpenAPIConfig} options.config - The document-level configuration
 * @param {OpenAPILogger} options.logger - The logger used to report what is left out of the document
 */
const buildOpenAPIDocument = ({
  routes,
  config,
  logger,
}: OpenAPIDocumentFnOptions): OpenAPIDocument =>
  new OpenAPIDocumentBuilder(config, logger).build(routes);

export { buildOpenAPIDocument };
