import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec';
import type { Middleware } from './http.js';

/**
 * A JSON Schema object as it appears in an OpenAPI document.
 */
type JSONSchema = Record<string, unknown>;

/**
 * Specification extensions, keys must start with `x-`.
 */
type OpenAPIExtensions = Record<`x-${string}`, unknown>;

/**
 * Contact information for the exposed API.
 */
type OpenAPIContact = {
  name?: string;
  url?: string;
  email?: string;
};

/**
 * License information for the exposed API.
 */
type OpenAPILicense = {
  name: string;
  identifier?: string;
  url?: string;
};

/**
 * An object representing a server.
 */
type OpenAPIServer = {
  url: string;
  description?: string;
  variables?: Record<
    string,
    { enum?: string[]; default: string; description?: string }
  >;
};

/**
 * A reference to external documentation.
 */
type OpenAPIExternalDocumentation = {
  url: string;
  description?: string;
};

/**
 * Metadata for a single tag used by operations.
 */
type OpenAPITag = {
  name: string;
  description?: string;
  externalDocs?: OpenAPIExternalDocumentation;
};

/**
 * A security scheme that can be used by the operations, such as an API key, HTTP auth, OAuth2, or OpenID Connect.
 */
type OpenAPISecurityScheme = Record<string, unknown> & {
  type: 'apiKey' | 'http' | 'mutualTLS' | 'oauth2' | 'openIdConnect';
};

/**
 * A security requirement, mapping the name of a security scheme to the scopes it requires.
 */
type OpenAPISecurityRequirement = Record<string, string[]>;

/**
 * A media type entry of a response, whose schema can be a Standard Schema with JSON Schema support or a JSON Schema.
 */
type OpenAPIMediaType = {
  schema?: StandardJSONSchemaV1 | JSONSchema;
  example?: unknown;
  examples?: Record<string, unknown>;
};

/**
 * A response of an operation.
 */
type OpenAPIResponse = {
  description: string;
  headers?: Record<string, unknown>;
  content?: Record<string, OpenAPIMediaType>;
  links?: Record<string, unknown>;
};

/**
 * Document-level configuration for the generated OpenAPI schema.
 */
type OpenAPIConfig = {
  /**
   * The title of the API.
   * @default 'Powertools for AWS Lambda (TypeScript) API'
   */
  title?: string;
  /**
   * The version of the API, distinct from the OpenAPI specification version.
   * @default '1.0.0'
   */
  version?: string;
  /**
   * The version of the OpenAPI specification the document uses.
   *
   * A `3.0.x` version converts schemas with the `openapi-3.0` target, any other version with `draft-2020-12`.
   * @default '3.1.0'
   */
  openapiVersion?: string;
  /**
   * A short summary of the API.
   */
  summary?: string;
  /**
   * A description of the API.
   */
  description?: string;
  /**
   * Tags used by the operations, with additional metadata.
   */
  tags?: (string | OpenAPITag)[];
  /**
   * The servers that host the API.
   * @default [{ url: '/' }]
   */
  servers?: OpenAPIServer[];
  /**
   * A URL to the terms of service of the API.
   */
  termsOfService?: string;
  /**
   * Contact information for the API.
   */
  contact?: OpenAPIContact;
  /**
   * License information for the API.
   */
  license?: OpenAPILicense;
  /**
   * The security schemes available to the operations.
   */
  securitySchemes?: Record<string, OpenAPISecurityScheme>;
  /**
   * The security requirements applied to every operation.
   */
  security?: OpenAPISecurityRequirement[];
  /**
   * A link to external documentation for the API.
   */
  externalDocs?: OpenAPIExternalDocumentation;
  /**
   * Specification extensions added to the root of the document.
   */
  extensions?: OpenAPIExtensions;
};

/**
 * Per-route configuration for the generated OpenAPI operation.
 */
type OpenAPIRouteOptions = {
  /**
   * A short summary of what the operation does.
   */
  summary?: string;
  /**
   * A description of the operation behavior.
   */
  description?: string;
  /**
   * Tags to group the operation with.
   */
  tags?: string[];
  /**
   * A unique identifier for the operation.
   *
   * Defaults to an identifier built from the path and the method, e.g. `_todos__todoId__get`.
   */
  operationId?: string;
  /**
   * Whether the operation is deprecated.
   */
  deprecated?: boolean;
  /**
   * The security requirements of the operation, overriding the document-level ones.
   */
  security?: OpenAPISecurityRequirement[];
  /**
   * The responses of the operation, keyed by status code.
   *
   * When omitted, a `200` response is generated from the response body schema of the route validation, if any.
   */
  responses?: Record<number | string, OpenAPIResponse>;
  /**
   * The description of the generated `200` response.
   * @default 'Successful Response'
   */
  responseDescription?: string;
  /**
   * Whether the route appears in the OpenAPI schema.
   * @default true
   */
  includeInSchema?: boolean;
  /**
   * Specification extensions added to the operation.
   */
  extensions?: OpenAPIExtensions;
};

/**
 * OAuth2 configuration passed to Swagger UI `initOAuth`.
 *
 * @see https://swagger.io/docs/open-source-tools/swagger-ui/usage/oauth2/
 */
type SwaggerOAuth2Config = {
  /**
   * The name of the OAuth2 application.
   */
  appName: string;
  /**
   * The client ID of the OAuth2 application.
   */
  clientId?: string;
  /**
   * The client secret of the OAuth2 application.
   *
   * The secret is sent to every browser that opens Swagger UI, so it's only accepted when
   * `POWERTOOLS_DEV` is enabled. Never use it outside local development.
   */
  clientSecret?: string;
  /**
   * The realm in which the OAuth2 application is registered.
   */
  realm?: string;
  /**
   * The scopes the OAuth2 application requests.
   */
  scopes?: string[];
  /**
   * Additional query string parameters added to the authorization request.
   */
  additionalQueryStringParams?: Record<string, string>;
  /**
   * Whether to use basic authentication with the access code grant type.
   * @default false
   */
  useBasicAuthenticationWithAccessCodeGrant?: boolean;
  /**
   * Whether to use PKCE with the authorization code grant type.
   * @default false
   */
  usePkceWithAuthorizationCodeGrant?: boolean;
};

/**
 * The Swagger UI assets served inline in the Swagger UI page.
 *
 * @internal
 */
type SwaggerAssets = {
  js: string;
  css: string;
};

/**
 * Options to serve the OpenAPI schema with Swagger UI.
 */
type SwaggerOptions = OpenAPIConfig & {
  /**
   * The path of the Swagger UI route.
   * @default '/swagger'
   */
  path?: `/${string}`;
  /**
   * The base URL from which the Swagger UI `swagger-ui-bundle.js` and `swagger-ui.css` assets are loaded.
   *
   * When omitted, the assets of the `swagger-ui-dist` package are served inline if the package is installed,
   * otherwise they're loaded from `https://cdn.jsdelivr.net/npm/swagger-ui-dist@5`.
   */
  swaggerBaseUrl?: string;
  /**
   * Whether Swagger UI keeps authorization data when the browser is closed or refreshed.
   * @default false
   */
  persistAuthorization?: boolean;
  /**
   * The OAuth2 configuration of Swagger UI, used to authorize requests with an OAuth2 security scheme.
   */
  oauth2Config?: SwaggerOAuth2Config;
  /**
   * Middleware applied to the Swagger UI route, for example to require authentication.
   */
  middleware?: Middleware[];
};

/**
 * A schema accepted by the OpenAPI generator.
 */
type OpenAPISchemaInput = StandardSchemaV1 | StandardJSONSchemaV1 | JSONSchema;

export type {
  JSONSchema,
  OpenAPIConfig,
  OpenAPIContact,
  OpenAPIExtensions,
  OpenAPIExternalDocumentation,
  OpenAPILicense,
  OpenAPIMediaType,
  OpenAPIResponse,
  OpenAPIRouteOptions,
  OpenAPISchemaInput,
  OpenAPISecurityRequirement,
  OpenAPISecurityScheme,
  OpenAPIServer,
  OpenAPITag,
  SwaggerAssets,
  SwaggerOAuth2Config,
  SwaggerOptions,
};
