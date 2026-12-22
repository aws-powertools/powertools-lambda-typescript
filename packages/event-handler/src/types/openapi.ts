import type { GenericLogger } from '@aws-lambda-powertools/commons/types';
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from '@standard-schema/spec';
import type { HttpMethod, Path, ValidationConfig } from './http.js';

/**
 * Represents a JSON Schema object as it appears in an OpenAPI document.
 */
type JSONSchema = Record<string, unknown>;

/**
 * Holds specification extensions, whose keys must start with `x-`.
 */
type OpenAPIExtensions = Record<`x-${string}`, unknown>;

/**
 * Describes the contact information for the exposed API.
 */
type OpenAPIContact = {
  name?: string;
  url?: string;
  email?: string;
};

/**
 * Describes the license of the exposed API.
 */
type OpenAPILicense = {
  name: string;
  identifier?: string;
  url?: string;
};

/**
 * Describes a server that hosts the API.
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
 * Links to external documentation.
 */
type OpenAPIExternalDocumentation = {
  url: string;
  description?: string;
};

/**
 * Describes a tag used by operations.
 */
type OpenAPITag = {
  name: string;
  description?: string;
  externalDocs?: OpenAPIExternalDocumentation;
};

/**
 * Describes a security scheme available to the operations, such as an API key, HTTP auth, OAuth2, or OpenID Connect.
 */
type OpenAPISecurityScheme = Record<string, unknown> & {
  type: 'apiKey' | 'http' | 'mutualTLS' | 'oauth2' | 'openIdConnect';
};

/**
 * Maps the name of a security scheme to the scopes it requires.
 */
type OpenAPISecurityRequirement = Record<string, string[]>;

/**
 * Configures the content of a response for a media type.
 *
 * The schema can be a Standard Schema with JSON Schema support or a JSON Schema.
 */
type OpenAPIMediaType = {
  schema?: OpenAPISchemaInput;
  example?: unknown;
  examples?: Record<string, unknown>;
};

/**
 * Configures a response of an operation.
 */
type OpenAPIResponse = {
  description: string;
  headers?: Record<string, unknown>;
  content?: Record<string, OpenAPIMediaType>;
  links?: Record<string, unknown>;
};

/**
 * Configures the generated OpenAPI document.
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
 * Configures the OpenAPI operation generated for a route.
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
   * Defaults to an identifier built from the method and the path, e.g. `get_todos_todoId`.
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
   * Whether the route appears in the OpenAPI document.
   * @default true
   */
  includeInDocument?: boolean;
  /**
   * Specification extensions added to the operation.
   */
  extensions?: OpenAPIExtensions;
};

/**
 * Describes the content of a response or request body in an OpenAPI document.
 */
type OpenAPIDocumentContent = Record<
  string,
  Omit<OpenAPIMediaType, 'schema'> & { schema?: JSONSchema }
>;

/**
 * Describes a response in an OpenAPI document.
 */
type OpenAPIDocumentResponse = Omit<OpenAPIResponse, 'content'> & {
  content?: OpenAPIDocumentContent;
};

/**
 * Describes a path, query, or header parameter in an OpenAPI document.
 */
type OpenAPIParameter = {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  description?: string;
  schema: JSONSchema | boolean;
};

/**
 * Describes an operation in an OpenAPI document.
 */
type OpenAPIOperation = OpenAPIExtensions & {
  operationId: string;
  tags?: string[];
  summary?: string;
  description?: string;
  parameters?: OpenAPIParameter[];
  requestBody?: { required: boolean; content: OpenAPIDocumentContent };
  responses: Record<string, OpenAPIDocumentResponse>;
  deprecated?: boolean;
  security?: OpenAPISecurityRequirement[];
};

/**
 * Represents a generated OpenAPI document.
 */
type OpenAPIDocument = OpenAPIExtensions & {
  openapi: string;
  info: {
    title: string;
    version: string;
    summary?: string;
    description?: string;
    termsOfService?: string;
    contact?: OpenAPIContact;
    license?: OpenAPILicense;
  };
  servers: OpenAPIServer[];
  paths: Record<string, Record<string, OpenAPIOperation>>;
  components?: {
    schemas?: Record<string, unknown>;
    securitySchemes?: Record<string, OpenAPISecurityScheme>;
  };
  security?: OpenAPISecurityRequirement[];
  tags?: OpenAPITag[];
  externalDocs?: OpenAPIExternalDocumentation;
};

/**
 * Logs what the OpenAPI generator leaves out of the document.
 */
type OpenAPILogger = Pick<GenericLogger, 'debug' | 'warn'>;

/**
 * Describes a route as the OpenAPI generator sees it.
 */
type OpenAPIRoute = {
  /**
   * The HTTP method of the route.
   */
  method: HttpMethod;
  /**
   * The path of the route, including the prefix of an included router.
   */
  path: Path;
  /**
   * The validation configuration of the route.
   */
  validation?: ValidationConfig;
  /**
   * The OpenAPI metadata of the route.
   */
  openapi?: OpenAPIRouteOptions;
};

/**
 * Holds what the OpenAPI generator needs to build the document of a router.
 */
type OpenAPIDocumentFnOptions = {
  /**
   * The routes of the router.
   */
  routes: readonly OpenAPIRoute[];
  /**
   * The document-level configuration.
   */
  config: OpenAPIConfig;
  /**
   * The logger of the router.
   */
  logger: OpenAPILogger;
};

/**
 * Builds the OpenAPI document of a router, such as `buildOpenAPIDocument` from
 * `@aws-lambda-powertools/event-handler/http/openapi`.
 */
type OpenAPIDocumentFn = (options: OpenAPIDocumentFnOptions) => OpenAPIDocument;

/**
 * Represents a schema accepted by the OpenAPI generator: a Standard Schema, ideally with Standard JSON Schema
 * support, or a JSON Schema.
 */
type OpenAPISchemaInput = StandardSchemaV1 | StandardJSONSchemaV1 | JSONSchema;

export type {
  JSONSchema,
  OpenAPIConfig,
  OpenAPIContact,
  OpenAPIDocument,
  OpenAPIDocumentContent,
  OpenAPIDocumentFn,
  OpenAPIDocumentFnOptions,
  OpenAPIDocumentResponse,
  OpenAPIExtensions,
  OpenAPIExternalDocumentation,
  OpenAPILicense,
  OpenAPILogger,
  OpenAPIMediaType,
  OpenAPIOperation,
  OpenAPIParameter,
  OpenAPIResponse,
  OpenAPIRoute,
  OpenAPIRouteOptions,
  OpenAPISchemaInput,
  OpenAPISecurityRequirement,
  OpenAPISecurityScheme,
  OpenAPIServer,
  OpenAPITag,
};
