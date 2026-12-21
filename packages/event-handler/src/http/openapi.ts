import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, isRegExp } from '@aws-lambda-powertools/commons/typeutils';
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec';
import type { RequestContext } from '../types/http.js';
import type {
  JSONSchema,
  OpenAPIConfig,
  OpenAPIDocument,
  OpenAPIDocumentContent,
  OpenAPIDocumentResponse,
  OpenAPILogger,
  OpenAPIOperation,
  OpenAPIParameter,
  OpenAPIResponse,
  OpenAPISchemaInput,
  SwaggerAssets,
  SwaggerOAuth2Config,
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
import type { Route } from './Route.js';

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
 * @internal
 */
const rewriteRefs = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(rewriteRefs);
  if (isRecord(value)) return rewriteSchemaRefs(value);
  return value;
};

/**
 * Points the references of a JSON Schema object to the document components.
 *
 * @param schema - The JSON Schema to rewrite
 * @internal
 */
const rewriteSchemaRefs = (schema: JSONSchema): JSONSchema =>
  Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      key === '$ref' && typeof value === 'string'
        ? value.replace(LOCAL_DEFINITIONS_REF_REGEX, COMPONENTS_REF_PREFIX)
        : rewriteRefs(value),
    ])
  );

/**
 * Builds an OpenAPI document from routes and their validation schemas.
 *
 * Schemas are converted with the Standard JSON Schema interface, so any validation library implementing it
 * works without extra dependencies. Plain JSON Schema objects are used as-is.
 *
 * Nested definitions (`$defs`/`definitions`) are moved to `components.schemas` and references are rewritten,
 * so named schemas (for example Zod schemas with `.meta({ id })`) become reusable components.
 *
 * @internal
 */
class OpenAPISchemaGenerator {
  readonly #config: OpenAPIConfig;
  readonly #logger: OpenAPILogger;
  readonly #openapiVersion: string;
  readonly #target: StandardJSONSchemaV1.Target;
  readonly #components: Record<string, unknown> = {};

  /**
   * Creates a generator for a single document.
   *
   * @param config - The document-level configuration
   * @param logger - The logger used to report what is left out of the document
   */
  public constructor(config: OpenAPIConfig, logger: OpenAPILogger) {
    this.#config = config;
    this.#logger = logger;
    this.#openapiVersion =
      config.openapiVersion ?? OPENAPI_DEFAULTS.OPENAPI_VERSION;
    this.#target = this.#openapiVersion.startsWith('3.0')
      ? 'openapi-3.0'
      : 'draft-2020-12';
  }

  /**
   * Generates the OpenAPI document for the given routes.
   *
   * @param routes - The routes to describe
   */
  public generate(routes: Route[]): OpenAPIDocument {
    const paths: OpenAPIDocument['paths'] = {};

    for (const route of routes) {
      if (route.openapi?.includeInSchema === false) continue;
      if (isRegExp(route.path)) {
        this.#logger.debug(
          `Route ${route.method} ${route.path} uses a regular expression and was left out of the OpenAPI schema`
        );
        continue;
      }
      const openapiPath = route.path.replace(PARAM_PATTERN, '{$1}');
      paths[openapiPath] ??= {};
      paths[openapiPath][route.method.toLowerCase()] = this.#buildOperation(
        route,
        route.path,
        openapiPath
      );
    }

    return this.#buildDocument(paths);
  }

  /**
   * Combines the paths with the document-level configuration and the collected components.
   *
   * @param paths - The operations of the document, by path and method
   */
  #buildDocument(paths: OpenAPIDocument['paths']): OpenAPIDocument {
    const config = this.#config;
    const hasSchemas = Object.keys(this.#components).length > 0;

    return {
      openapi: this.#openapiVersion,
      info: {
        title: config.title ?? OPENAPI_DEFAULTS.TITLE,
        version: config.version ?? OPENAPI_DEFAULTS.VERSION,
        // `info.summary` was introduced in OpenAPI 3.1
        ...(config.summary !== undefined &&
          this.#target !== 'openapi-3.0' && { summary: config.summary }),
        ...(config.description !== undefined && {
          description: config.description,
        }),
        ...(config.termsOfService !== undefined && {
          termsOfService: config.termsOfService,
        }),
        ...(config.contact !== undefined && { contact: config.contact }),
        ...(config.license !== undefined && { license: config.license }),
      },
      servers: config.servers ?? [{ url: '/' }],
      paths,
      ...((hasSchemas || config.securitySchemes !== undefined) && {
        components: {
          ...(hasSchemas && { schemas: this.#components }),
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
    route: Route,
    path: string,
    openapiPath: string
  ): OpenAPIOperation {
    const { openapi = {}, validation } = route;
    const requestBody = validation?.req?.body;
    const bodySchema = requestBody ? this.#convert(requestBody) : null;
    const parameters = this.#buildParameters(route, path);
    const defaultOperationId = `${route.handler.name}${openapiPath}_${route.method.toLowerCase()}`;

    return {
      ...(openapi.tags !== undefined && { tags: openapi.tags }),
      ...(openapi.summary !== undefined && { summary: openapi.summary }),
      ...(openapi.description !== undefined && {
        description: openapi.description,
      }),
      operationId:
        openapi.operationId ?? defaultOperationId.replaceAll(/\W/g, '_'),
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
   * @param route - The route to describe
   * @param path - The path of the route, as registered
   */
  #buildParameters(route: Route, path: string): OpenAPIParameter[] {
    const request = route.validation?.req;
    const parameters = [
      ...this.#toParameters('path', request?.path),
      ...this.#toParameters('query', request?.query),
      ...this.#toParameters('header', request?.headers),
    ];
    const describedPathParameters = new Set(
      parameters
        .filter((parameter) => parameter.in === 'path')
        .map((parameter) => parameter.name)
    );

    // path parameters without a schema are still required by the OpenAPI specification
    for (const [, name] of path.matchAll(PARAM_PATTERN)) {
      if (describedPathParameters.has(name)) continue;
      parameters.push({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      });
    }

    return parameters;
  }

  /**
   * Describes the responses of a route.
   *
   * @param route - The route to describe
   */
  #buildResponses(route: Route): OpenAPIOperation['responses'] {
    const { openapi = {}, validation } = route;
    const configuredResponses = openapi.responses ?? {
      [HttpStatusCodes.OK]: {
        description:
          openapi.responseDescription ?? OPENAPI_DEFAULTS.RESPONSE_DESCRIPTION,
      },
    };
    const responses: OpenAPIOperation['responses'] = {};
    for (const [status, response] of Object.entries(configuredResponses)) {
      responses[status] = this.#convertResponse(response);
    }

    const okResponse = responses[HttpStatusCodes.OK];
    const responseBody = validation?.res?.body;
    if (okResponse && okResponse.content === undefined && responseBody) {
      const schema = this.#convert(responseBody);
      if (schema !== null) {
        okResponse.content = { [OPENAPI_DEFAULTS.CONTENT_TYPE]: { schema } };
      }
    }

    const unprocessable = HttpStatusCodes.UNPROCESSABLE_ENTITY;
    if (validation?.req && responses[unprocessable] === undefined) {
      this.#components[REQUEST_VALIDATION_ERROR_COMPONENT] ??=
        REQUEST_VALIDATION_ERROR_SCHEMA;
      responses[unprocessable] = {
        description: 'Validation Error',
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

    const content: OpenAPIDocumentContent = {};
    for (const [name, mediaType] of Object.entries(configuredContent)) {
      const { schema, ...mediaTypeRest } = mediaType;
      const converted = schema ? this.#convert(schema) : null;
      content[name] = {
        ...mediaTypeRest,
        ...(converted !== null && { schema: converted }),
      };
    }
    return { ...rest, content };
  }

  /**
   * Expands an object schema into one OpenAPI parameter per property.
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
      // JSON Schema allows `true` as a schema that accepts any value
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
    const component = this.#components[ref.slice(COMPONENTS_REF_PREFIX.length)];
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
      if (isRecord(nested)) this.#addComponents(nested);
    }

    return rewriteSchemaRefs(rest);
  }

  /**
   * Returns the JSON Schema of a schema, or `null` when its library can't convert it.
   *
   * @param schema - A Standard Schema with JSON Schema support or a JSON Schema
   */
  #toJSONSchema(schema: OpenAPISchemaInput): JSONSchema | null {
    if (!isStandardSchema(schema)) return schema;

    const standard = schema['~standard'];
    if ('jsonSchema' in standard) {
      return standard.jsonSchema.input({ target: this.#target });
    }

    this.#logger.warn(
      `A schema from '${standard.vendor}' does not implement Standard JSON Schema and was left out of the OpenAPI schema`
    );
    return null;
  }

  /**
   * Adds schema definitions to the document components.
   *
   * @param definitions - The definitions to add, by name
   */
  #addComponents(definitions: Record<string, unknown>): void {
    for (const [name, definition] of Object.entries(definitions)) {
      const component = rewriteRefs(definition);
      const existing = this.#components[name];
      if (
        existing !== undefined &&
        JSON.stringify(existing) !== JSON.stringify(component)
      ) {
        this.#logger.warn(
          `Two different schemas share the name '${name}', the last one is used in the OpenAPI schema`
        );
      }
      this.#components[name] = component;
    }
  }
}

/**
 * Returns the stage prefix of the request path, if the API is reached through its stage URL.
 *
 * API Gateway includes the stage in the path when called through the default endpoint, but not when
 * called through a custom domain or with SAM local, so the prefix is only returned when the path starts with it.
 *
 * @param reqCtx - The request context
 * @internal
 */
const getBasePath = (reqCtx: RequestContext): string => {
  // ALB events and Web Requests carry no stage
  if (reqCtx.responseType === 'ALB' || reqCtx.responseType === 'WebFunction') {
    return '';
  }
  const { stage } = reqCtx.event.requestContext;
  const path =
    reqCtx.responseType === 'ApiGatewayV1'
      ? reqCtx.event.requestContext.path
      : reqCtx.event.requestContext.http.path;
  if (stage && stage !== '$default' && path?.startsWith(`/${stage}`)) {
    return `/${stage}`;
  }
  return '';
};

/**
 * Serializes a value to JSON that can be embedded in a script tag.
 *
 * Escaping `<` keeps the JSON valid and prevents it from closing the script tag.
 *
 * @param value - The value to serialize
 * @internal
 */
const toScriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll('<', '\\u003c');

/**
 * Reads the Swagger UI assets from the `swagger-ui-dist` package, when it's installed.
 *
 * The package is an optional peer dependency resolved through a non-literal specifier, so bundlers
 * don't try to include it, and its assets are served inline as Powertools for AWS Lambda (Python) does.
 * Returns `null` when the package or its files can't be found, for example when it's not installed.
 *
 * @param logger - The logger used to report why the assets couldn't be loaded
 * @internal
 */
const loadSwaggerAssets = async (
  logger: OpenAPILogger
): Promise<SwaggerAssets | null> => {
  try {
    const moduleName = 'swagger-ui-dist/absolute-path.js';
    const { default: getAbsoluteFSPath }: { default: () => string } =
      await import(moduleName);
    const directory = getAbsoluteFSPath();
    const [js, css] = await Promise.all([
      readFile(join(directory, 'swagger-ui-bundle.js'), 'utf8'),
      readFile(join(directory, 'swagger-ui.css'), 'utf8'),
    ]);
    return { js, css };
  } catch (error) {
    logger.debug(
      `Could not load the Swagger UI assets from swagger-ui-dist, loading them from ${OPENAPI_DEFAULTS.SWAGGER_BASE_URL}: ${error}`
    );
    return null;
  }
};

/**
 * Builds the tags that add the Swagger UI assets to the page.
 *
 * @param assets - The Swagger UI assets to inline, or the base URL to load them from
 * @internal
 */
const buildAssetTags = (
  assets: SwaggerAssets | string
): { styles: string; script: string } => {
  if (typeof assets === 'string') {
    const baseUrl = assets.replace(/\/+$/, '');
    return {
      styles: `<link rel="stylesheet" type="text/css" href="${baseUrl}/swagger-ui.css">`,
      script: `<script src="${baseUrl}/swagger-ui-bundle.js"></script>`,
    };
  }
  // a closing tag in the assets would end the inline element early
  return {
    styles: `<style>${assets.css.replaceAll(/<\/style/gi, String.raw`<\/style`)}</style>`,
    script: `<script>${assets.js.replaceAll(/<\/script/gi, String.raw`<\/script`)}</script>`,
  };
};

/**
 * Generates the Swagger UI page for an OpenAPI document.
 *
 * @param document - The OpenAPI document
 * @param options - The Swagger UI options
 * @param options.assets - The Swagger UI assets to inline, or the base URL to load them from
 * @param options.persistAuthorization - Whether to keep authorization data across browser sessions
 * @param options.oauth2Config - The OAuth2 configuration passed to Swagger UI
 * @internal
 */
const generateSwaggerHtml = (
  document: OpenAPIDocument,
  options: {
    assets: SwaggerAssets | string;
    persistAuthorization: boolean;
    oauth2Config?: SwaggerOAuth2Config;
  }
): string => {
  const tags = buildAssetTags(options.assets);
  const initOAuth = options.oauth2Config
    ? `ui.initOAuth(${toScriptJson(options.oauth2Config)});`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Swagger UI</title>
  <meta http-equiv="Cache-control" content="no-cache, no-store, must-revalidate" />
  ${tags.styles}
</head>
<body>
  <div id="swagger-ui">Loading...</div>
  ${tags.script}
  <script>
    var currentUrl = new URL(window.location.href);
    var baseUrl = currentUrl.protocol + '//' + currentUrl.host + currentUrl.pathname;
    var ui = SwaggerUIBundle({
      dom_id: '#swagger-ui',
      docExpansion: 'list',
      deepLinking: true,
      filter: true,
      layout: 'BaseLayout',
      showExtensions: true,
      showCommonExtensions: true,
      spec: ${toScriptJson(document)},
      presets: [SwaggerUIBundle.presets.apis],
      plugins: [SwaggerUIBundle.plugins.DownloadUrl],
      withCredentials: true,
      persistAuthorization: ${options.persistAuthorization},
      oauth2RedirectUrl: baseUrl + '?format=oauth2-redirect',
    });
    ui.specActions.updateUrl(currentUrl.pathname + '?format=json');
    ${initOAuth}
  </script>
</body>
</html>`;
};

export {
  generateSwaggerHtml,
  getBasePath,
  loadSwaggerAssets,
  OpenAPISchemaGenerator,
};
