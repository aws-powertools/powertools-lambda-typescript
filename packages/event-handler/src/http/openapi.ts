import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GenericLogger } from '@aws-lambda-powertools/commons/types';
import { isRecord, isRegExp } from '@aws-lambda-powertools/commons/typeutils';
import type { StandardJSONSchemaV1 } from '@standard-schema/spec';
import type { RequestContext } from '../types/http.js';
import type {
  JSONSchema,
  OpenAPIConfig,
  OpenAPIResponse,
  OpenAPISchemaInput,
  SwaggerAssets,
  SwaggerOAuth2Config,
} from '../types/openapi.js';
import {
  HttpStatusCodes,
  OPENAPI_DEFAULTS,
  PARAM_PATTERN,
} from './constants.js';
import type { Route } from './Route.js';

const COMPONENTS_REF_PREFIX = '#/components/schemas/';
const LOCAL_DEFINITIONS_REF = /^#\/(\$defs|definitions)\//;
const REQUEST_VALIDATION_ERROR_COMPONENT = 'RequestValidationError';

/**
 * The JSON Schema of the body returned for a {@link RequestValidationError | `RequestValidationError`}.
 */
const REQUEST_VALIDATION_ERROR_SCHEMA: JSONSchema = {
  type: 'object',
  properties: {
    statusCode: { type: 'integer' },
    error: { type: 'string' },
    message: { type: 'string' },
    details: {
      type: 'object',
      properties: {
        issues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              path: {
                type: 'array',
                items: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
              },
            },
            required: ['message'],
          },
        },
      },
    },
  },
  required: ['statusCode', 'error', 'message'],
};

type Logger = Pick<GenericLogger, 'debug' | 'warn' | 'error'>;
type ParameterLocation = 'path' | 'query' | 'header';

/**
 * Builds an OpenAPI document from routes and their validation schemas.
 *
 * Schemas are converted with the Standard JSON Schema interface, so any validation library implementing it
 * (e.g. Zod 4.2+, Valibot, ArkType) works without extra dependencies. Plain JSON Schema objects are used as-is.
 *
 * Nested definitions (`$defs`/`definitions`) are moved to `components.schemas` and references are rewritten,
 * so named schemas (for example Zod schemas with `.meta({ id })`) become reusable components.
 *
 * @internal
 */
class OpenAPISchemaGenerator {
  readonly #config: OpenAPIConfig;
  readonly #logger: Logger;
  readonly #target: StandardJSONSchemaV1.Target;
  readonly #components: Record<string, JSONSchema> = {};

  public constructor(config: OpenAPIConfig, logger: Logger) {
    this.#config = config;
    this.#logger = logger;
    const openapiVersion =
      config.openapiVersion ?? OPENAPI_DEFAULTS.OPENAPI_VERSION;
    this.#target = openapiVersion.startsWith('3.0')
      ? 'openapi-3.0'
      : 'draft-2020-12';
  }

  /**
   * Generates the OpenAPI document for the given routes.
   *
   * @param routes - The routes to describe
   */
  public generate(routes: Route[]): Record<string, unknown> {
    const paths: Record<string, Record<string, unknown>> = {};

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
        openapiPath
      );
    }

    return this.#buildDocument(paths);
  }

  #buildDocument(
    paths: Record<string, Record<string, unknown>>
  ): Record<string, unknown> {
    const config = this.#config;
    const openapiVersion =
      config.openapiVersion ?? OPENAPI_DEFAULTS.OPENAPI_VERSION;
    const hasSchemas = Object.keys(this.#components).length > 0;

    return {
      openapi: openapiVersion,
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

  #buildOperation(route: Route, openapiPath: string): Record<string, unknown> {
    const { openapi = {}, validation } = route;
    const req = validation?.req;

    const parameters = [
      ...this.#toParameters('path', req?.path),
      ...this.#toParameters('query', req?.query),
      ...this.#toParameters('header', req?.headers),
    ];
    // path parameters without a schema are still required by the OpenAPI specification
    for (const [, name] of route.path.toString().matchAll(PARAM_PATTERN)) {
      if (!parameters.some((p) => p.in === 'path' && p.name === name)) {
        parameters.push({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        });
      }
    }

    const bodySchema = req?.body && this.#convert(req.body);
    const responses = this.#buildResponses(route);
    const operationId =
      openapi.operationId ??
      `${route.handler.name}${openapiPath}`.replaceAll(/\W/g, '_') +
        `_${route.method.toLowerCase()}`;

    return {
      ...(openapi.tags !== undefined && { tags: openapi.tags }),
      ...(openapi.summary !== undefined && { summary: openapi.summary }),
      ...(openapi.description !== undefined && {
        description: openapi.description,
      }),
      operationId,
      ...(parameters.length > 0 && { parameters }),
      ...(bodySchema && {
        requestBody: {
          required: true,
          content: { [OPENAPI_DEFAULTS.CONTENT_TYPE]: { schema: bodySchema } },
        },
      }),
      responses,
      ...(openapi.deprecated && { deprecated: true }),
      ...(openapi.security !== undefined && { security: openapi.security }),
      ...openapi.extensions,
    };
  }

  #buildResponses(route: Route): Record<string, Record<string, unknown>> {
    const { openapi = {}, validation } = route;
    const responses: Record<string, Record<string, unknown>> = {};

    if (openapi.responses === undefined) {
      responses[HttpStatusCodes.OK] = {
        description:
          openapi.responseDescription ?? OPENAPI_DEFAULTS.RESPONSE_DESCRIPTION,
      };
    } else {
      for (const [status, response] of Object.entries(openapi.responses)) {
        responses[status] = this.#convertResponse(response);
      }
    }

    const okResponse = responses[HttpStatusCodes.OK];
    const resBodySchema = validation?.res?.body;
    if (okResponse && okResponse.content === undefined && resBodySchema) {
      const schema = this.#convert(resBodySchema);
      if (schema) {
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

  #convertResponse(response: OpenAPIResponse): Record<string, unknown> {
    if (response.content === undefined) return { ...response };
    const content: Record<string, unknown> = {};
    for (const [mediaType, { schema, ...rest }] of Object.entries(
      response.content
    )) {
      const converted = schema && this.#convert(schema);
      content[mediaType] = { ...rest, ...(converted && { schema: converted }) };
    }
    return { ...response, content };
  }

  /**
   * Expands an object schema into one OpenAPI parameter per property.
   *
   * @param location - Where the parameters are sent
   * @param schema - The schema of the request part
   */
  #toParameters(
    location: ParameterLocation,
    schema?: OpenAPISchemaInput
  ): Record<string, unknown>[] {
    const converted = schema && this.#convert(schema);
    if (!converted) return [];
    const resolved = this.#resolveRef(converted);
    const properties = isRecord(resolved.properties) ? resolved.properties : {};
    const required = Array.isArray(resolved.required) ? resolved.required : [];

    return Object.entries(properties).map(([name, propertySchema]) => {
      const description = isRecord(propertySchema)
        ? propertySchema.description
        : undefined;
      return {
        name,
        in: location,
        required: location === 'path' || required.includes(name),
        ...(description !== undefined && { description }),
        schema: propertySchema,
      };
    });
  }

  #resolveRef(schema: JSONSchema): JSONSchema {
    const ref = schema.$ref;
    if (typeof ref !== 'string' || !ref.startsWith(COMPONENTS_REF_PREFIX)) {
      return schema;
    }
    return this.#components[ref.slice(COMPONENTS_REF_PREFIX.length)] ?? schema;
  }

  /**
   * Converts a schema to JSON Schema and moves its definitions to the document components.
   *
   * Returns `undefined` when the schema comes from a library without JSON Schema support.
   *
   * @param schema - A Standard Schema with JSON Schema support or a JSON Schema
   */
  #convert(schema: OpenAPISchemaInput): JSONSchema | undefined {
    const standard = (schema as Partial<StandardJSONSchemaV1>)['~standard'];
    let jsonSchema: JSONSchema;
    if (standard === undefined) {
      jsonSchema = schema as JSONSchema;
    } else if (standard.jsonSchema === undefined) {
      this.#logger.warn(
        `A schema from '${standard.vendor}' does not implement Standard JSON Schema and was left out of the OpenAPI schema`
      );
      return undefined;
    } else {
      jsonSchema = standard.jsonSchema.input({ target: this.#target });
    }

    const { $schema: _, $defs, definitions, ...rest } = jsonSchema;
    const nested = { ...(definitions as object), ...($defs as object) };
    for (const [name, definition] of Object.entries(nested)) {
      const rewritten = rewriteRefs(definition) as JSONSchema;
      const existing = this.#components[name];
      if (
        existing !== undefined &&
        JSON.stringify(existing) !== JSON.stringify(rewritten)
      ) {
        this.#logger.warn(
          `Two different schemas share the name '${name}', the last one is used in the OpenAPI schema`
        );
      }
      this.#components[name] = rewritten;
    }

    return rewriteRefs(rest) as JSONSchema;
  }
}

/**
 * Points local `$defs` and `definitions` references to the document components.
 *
 * @param value - The JSON Schema, or a part of it
 */
const rewriteRefs = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(rewriteRefs);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === '$ref' && typeof entry === 'string'
        ? entry.replace(LOCAL_DEFINITIONS_REF, COMPONENTS_REF_PREFIX)
        : rewriteRefs(entry),
    ])
  );
};

/**
 * Returns the stage prefix of the request path, if the API is reached through its stage URL.
 *
 * API Gateway includes the stage in the path when called through the default endpoint, but not when
 * called through a custom domain or with SAM local, so the prefix is only returned when the path starts with it.
 *
 * @param reqCtx - The request context
 */
const getBasePath = (reqCtx: RequestContext): string => {
  if (reqCtx.responseType === 'ALB') return '';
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
 */
const toScriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll('<', '\\u003c');

/**
 * Reads the Swagger UI assets from the `swagger-ui-dist` package, when it's installed.
 *
 * The package is an optional peer dependency resolved through a non-literal specifier, so bundlers
 * don't try to include it, and its assets are served inline as Powertools for AWS Lambda (Python) does.
 * Returns `undefined` when the package or its files can't be found, for example when it's not installed.
 *
 * @param logger - The logger used to report why the assets couldn't be loaded
 */
const loadSwaggerAssets = async (
  logger: Logger
): Promise<SwaggerAssets | undefined> => {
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
    return undefined;
  }
};

/**
 * Generates the Swagger UI page for an OpenAPI document.
 *
 * @param document - The OpenAPI document
 * @param options - The Swagger UI options
 * @param options.assets - The Swagger UI assets to inline, or the base URL to load them from
 * @param options.persistAuthorization - Whether to keep authorization data across browser sessions
 * @param options.oauth2Config - The OAuth2 configuration passed to Swagger UI
 */
const generateSwaggerHtml = (
  document: Record<string, unknown>,
  options: {
    assets: SwaggerAssets | string;
    persistAuthorization: boolean;
    oauth2Config?: SwaggerOAuth2Config;
  }
): string => {
  const { assets } = options;
  let styles: string;
  let script: string;
  if (typeof assets === 'string') {
    const baseUrl = assets.replace(/\/+$/, '');
    styles = `<link rel="stylesheet" type="text/css" href="${baseUrl}/swagger-ui.css">`;
    script = `<script src="${baseUrl}/swagger-ui-bundle.js"></script>`;
  } else {
    // a closing tag in the assets would end the inline element early
    styles = `<style>${assets.css.replaceAll(/<\/style/gi, '<\\/style')}</style>`;
    script = `<script>${assets.js.replaceAll(/<\/script/gi, '<\\/script')}</script>`;
  }
  const initOAuth = options.oauth2Config
    ? `ui.initOAuth(${toScriptJson(options.oauth2Config)});`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Swagger UI</title>
  <meta http-equiv="Cache-control" content="no-cache, no-store, must-revalidate" />
  ${styles}
</head>
<body>
  <div id="swagger-ui">Loading...</div>
  ${script}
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

/**
 * The page Swagger UI redirects to after an OAuth2 authorization, which hands the result back to Swagger UI.
 *
 * Source: https://github.com/swagger-api/swagger-ui/blob/master/dist/oauth2-redirect.html (Apache-2.0)
 */
const SWAGGER_OAUTH2_REDIRECT_HTML = `<!doctype html>
<html lang="en-US">
<head>
  <title>Swagger UI: OAuth2 Redirect</title>
</head>
<body>
<script>
  'use strict';
  function run () {
    var oauth2 = window.opener.swaggerUIRedirectOauth2;
    var sentState = oauth2.state;
    var redirectUrl = oauth2.redirectUrl;
    var isValid, qp, arr;

    if (/code|token|error/.test(window.location.hash)) {
      qp = window.location.hash.substring(1).replace('?', '&');
    } else {
      qp = location.search.substring(1);
    }

    arr = qp.split('&');
    arr.forEach(function (v, i, _arr) { _arr[i] = '"' + v.replace('=', '":"') + '"'; });
    qp = qp ? JSON.parse('{' + arr.join() + '}',
      function (key, value) {
        return key === '' ? value : decodeURIComponent(value);
      }
    ) : {};

    isValid = qp.state === sentState;

    if ((
      oauth2.auth.schema.get('flow') === 'accessCode' ||
      oauth2.auth.schema.get('flow') === 'authorizationCode' ||
      oauth2.auth.schema.get('flow') === 'authorization_code'
    ) && !oauth2.auth.code) {
      if (!isValid) {
        oauth2.errCb({
          authId: oauth2.auth.name,
          source: 'auth',
          level: 'warning',
          message: "Authorization may be unsafe, passed state was changed in server. The passed state wasn't returned from auth server."
        });
      }

      if (qp.code) {
        delete oauth2.state;
        oauth2.auth.code = qp.code;
        oauth2.callback({ auth: oauth2.auth, redirectUrl: redirectUrl });
      } else {
        let oauthErrorMsg;
        if (qp.error) {
          oauthErrorMsg = '[' + qp.error + ']: ' +
            (qp.error_description ? qp.error_description + '. ' : 'no accessCode received from the server. ') +
            (qp.error_uri ? 'More info: ' + qp.error_uri : '');
        }

        oauth2.errCb({
          authId: oauth2.auth.name,
          source: 'auth',
          level: 'error',
          message: oauthErrorMsg || '[Authorization failed]: no accessCode received from the server.'
        });
      }
    } else {
      oauth2.callback({ auth: oauth2.auth, token: qp, isValid: isValid, redirectUrl: redirectUrl });
    }
    window.close();
  }

  if (document.readyState !== 'loading') {
    run();
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      run();
    });
  }
</script>
</body>
</html>`;

export {
  generateSwaggerHtml,
  getBasePath,
  loadSwaggerAssets,
  OpenAPISchemaGenerator,
  SWAGGER_OAUTH2_REDIRECT_HTML,
};
