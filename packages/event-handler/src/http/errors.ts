import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { HttpStatusCode } from '../types/http.js';
import { HttpStatusCodes } from './constants.js';

type NormalizedIssue = {
  message: string;
  path?: Array<string | number>;
};

/**
 * Reduces the path segments of a Standard Schema issue to their scalar keys.
 *
 * Vendors such as Valibot describe each segment with an object that also carries the parent
 * input value, which must stay out of error details.
 *
 * @param path - The path of a Standard Schema issue
 * @internal
 */
const normalizeIssuePath = (
  path: NonNullable<StandardSchemaV1.Issue['path']>
): Array<string | number> =>
  path.map((segment) => {
    const key = typeof segment === 'object' ? segment.key : segment;
    return typeof key === 'symbol' ? key.toString() : key;
  });

/**
 * Keeps the message and the scalar path of each Standard Schema issue.
 *
 * @param issues - The issues reported by a Standard Schema validation
 * @internal
 */
const normalizeIssues = (
  issues?: StandardSchemaV1.FailureResult['issues']
): NormalizedIssue[] | undefined =>
  issues?.map((issue) => ({
    message: issue.message,
    path: issue.path && normalizeIssuePath(issue.path),
  }));

/**
 * Signals a problem while matching a request to a route.
 */
class RouteMatchingError extends Error {
  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param path - The path of the request
   * @param method - The HTTP method of the request
   */
  constructor(
    message: string,
    public readonly path: string,
    public readonly method: string
  ) {
    super(message);
    this.name = 'RouteMatchingError';
  }
}

/**
 * Signals that a path parameter in the request isn't valid, for example because it's empty.
 */
class ParameterValidationError extends RouteMatchingError {
  /**
   * Creates the error.
   *
   * @param issues - A description of each problem
   */
  constructor(public readonly issues: string[]) {
    super(`Parameter validation failed: ${issues.join(', ')}`, '', '');
    this.name = 'ParameterValidationError';
  }
}

/**
 * Represents an error that becomes an HTTP response, as the base class of the errors for each status code.
 *
 * When a route handler or middleware throws one of these errors and no error handler is registered for it, the router
 * responds with its status code and a JSON body with the `statusCode`, `error`, `message`, and `details`, if any.
 *
 * Extend this class to create errors for other status codes.
 */
abstract class HttpError extends Error {
  abstract readonly statusCode: HttpStatusCode;
  abstract readonly errorType: string;
  public readonly details?: Record<string, unknown>;

  protected constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options);
    this.name = 'HttpError';
    this.details = details;
  }

  toJSON(): JSONValue {
    return {
      statusCode: this.statusCode,
      error: this.errorType,
      message: this.message,
      ...(this.details && {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the public `details` property accepts `unknown` values, and serializing them is left to `Response.json`, as it is today
        details: this.details as Record<string, JSONValue>,
      }),
    };
  }

  toWebResponse(): Response {
    return Response.json(this.toJSON(), {
      status: this.statusCode,
    });
  }
}

/**
 * Signals that the request is malformed or invalid, with status code 400 (Bad Request).
 */
class BadRequestError extends HttpError {
  readonly statusCode = HttpStatusCodes.BAD_REQUEST;
  readonly errorType = 'BadRequestError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'BadRequestError';
  }
}

/**
 * Signals that the request has missing or invalid credentials, with status code 401 (Unauthorized).
 */
class UnauthorizedError extends HttpError {
  readonly statusCode = HttpStatusCodes.UNAUTHORIZED;
  readonly errorType = 'UnauthorizedError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'UnauthorizedError';
  }
}

/**
 * Signals that the caller isn't allowed to access the resource, with status code 403 (Forbidden).
 */
class ForbiddenError extends HttpError {
  readonly statusCode = HttpStatusCodes.FORBIDDEN;
  readonly errorType = 'ForbiddenError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'ForbiddenError';
  }
}

/**
 * Signals that a route or resource doesn't exist, with status code 404 (Not Found).
 */
class NotFoundError extends HttpError {
  readonly statusCode = HttpStatusCodes.NOT_FOUND;
  readonly errorType = 'NotFoundError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'NotFoundError';
  }
}

/**
 * Signals that the resource doesn't support the HTTP method, with status code 405 (Method Not Allowed).
 */
class MethodNotAllowedError extends HttpError {
  readonly statusCode = HttpStatusCodes.METHOD_NOT_ALLOWED;
  readonly errorType = 'MethodNotAllowedError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'MethodNotAllowedError';
  }
}

/**
 * Signals that the request took too long to arrive, with status code 408 (Request Timeout).
 */
class RequestTimeoutError extends HttpError {
  readonly statusCode = HttpStatusCodes.REQUEST_TIMEOUT;
  readonly errorType = 'RequestTimeoutError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'RequestTimeoutError';
  }
}

/**
 * Signals that the request body is too large, with status code 413 (Content Too Large).
 */
class RequestEntityTooLargeError extends HttpError {
  readonly statusCode = HttpStatusCodes.REQUEST_ENTITY_TOO_LARGE;
  readonly errorType = 'RequestEntityTooLargeError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'RequestEntityTooLargeError';
  }
}

/**
 * Signals that the request conflicts with the current state of the resource, with status code 409 (Conflict).
 */
class ConflictError extends HttpError {
  readonly statusCode = HttpStatusCodes.CONFLICT;
  readonly errorType = 'ConflictError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'ConflictError';
  }
}

/**
 * Signals that the request is well formed but its content can't be processed, with status code 422 (Unprocessable Content).
 */
class UnprocessableContentError extends HttpError {
  readonly statusCode = HttpStatusCodes.UNPROCESSABLE_ENTITY;
  readonly errorType = 'UnprocessableContentError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'UnprocessableContentError';
  }
}

/**
 * Signals an unexpected failure on the server, with status code 500 (Internal Server Error).
 */
class InternalServerError extends HttpError {
  readonly statusCode = HttpStatusCodes.INTERNAL_SERVER_ERROR;
  readonly errorType = 'InternalServerError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'InternalServerError';
  }
}

/**
 * Signals that the service temporarily can't handle requests, with status code 503 (Service Unavailable).
 */
class ServiceUnavailableError extends HttpError {
  readonly statusCode = HttpStatusCodes.SERVICE_UNAVAILABLE;
  readonly errorType = 'ServiceUnavailableError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param options - Options for the error, such as its `cause`
   * @param details - More information to include in the response
   */
  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'ServiceUnavailableError';
  }
}

/**
 * Signals that a request doesn't match the validation schema of its route, with status code 422 (Unprocessable Entity).
 */
class RequestValidationError extends HttpError {
  readonly statusCode = HttpStatusCodes.UNPROCESSABLE_ENTITY;
  readonly errorType = 'RequestValidationError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param issues - The issues reported by the schema, included in the response as `details.issues`
   * @param options - Options for the error, such as its `cause`
   */
  constructor(
    message?: string,
    issues?: StandardSchemaV1.FailureResult['issues'],
    options?: ErrorOptions
  ) {
    super(message, options, {
      issues: normalizeIssues(issues),
    });
    this.name = 'RequestValidationError';
  }
}

/**
 * Signals that a handler response doesn't match the validation schema of its route, with status code 500 (Internal Server Error).
 */
class ResponseValidationError extends HttpError {
  readonly statusCode = HttpStatusCodes.INTERNAL_SERVER_ERROR;
  readonly errorType = 'ResponseValidationError';

  /**
   * Creates the error.
   *
   * @param message - The error message
   * @param issues - The issues reported by the schema, included in the response as `details.issues`
   * @param options - Options for the error, such as its `cause`
   */
  constructor(
    message?: string,
    issues?: StandardSchemaV1.FailureResult['issues'],
    options?: ErrorOptions
  ) {
    super(message, options, {
      issues: normalizeIssues(issues),
    });
    this.name = 'ResponseValidationError';
  }
}

class InvalidEventError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = 'InvalidEventError';
  }
}

class InvalidHttpMethodError extends Error {
  constructor(method: string) {
    super(`HTTP method ${method} is not supported.`);
    this.name = 'InvalidHttpMethodError';
  }
}

/**
 * Signals that a route was registered with a string path that doesn't start with `/`.
 *
 * Request paths always start with `/`, so such a route could never match a request.
 */
class InvalidRoutePathError extends Error {
  constructor(public readonly path: string) {
    super(`Route path "${path}" must start with "/"`);
    this.name = 'InvalidRoutePathError';
  }
}

/**
 * Signals that {@link Router.getOpenAPIDocument | `getOpenAPIDocument()`} was called on a router created
 * without an `openAPIDocumentFn`.
 */
class OpenAPIDocumentFnNotSetError extends Error {
  constructor() {
    super(
      "Pass 'buildOpenAPIDocument' from '@aws-lambda-powertools/event-handler/http/openapi' as the 'openAPIDocumentFn' option of the Router to generate the OpenAPI document"
    );
    this.name = 'OpenAPIDocumentFnNotSetError';
  }
}

/**
 * Signals that two different schemas use the same component name in the OpenAPI document.
 */
class OpenAPIComponentConflictError extends Error {
  constructor(
    public readonly component: string,
    public readonly firstRoute: string,
    public readonly secondRoute: string
  ) {
    super(
      `Two different schemas use the OpenAPI component name '${component}', in routes ${firstRoute} and ${secondRoute}. Give each schema its own ID, for example with '.meta({ id })' in Zod. Recursive schemas without an ID get generated names, such as Zod's '__schema0'`
    );
    this.name = 'OpenAPIComponentConflictError';
  }
}

/**
 * Signals that a schema has a local `$ref` that doesn't point to its `$defs` or `definitions`, such as `#`.
 *
 * Inside the OpenAPI document, such a reference points to a part of the document instead, e.g. `#` to its root, so
 * recursive schemas need an ID to become a component.
 */
class OpenAPILocalReferenceError extends Error {
  constructor(
    public readonly ref: string,
    public readonly route: string
  ) {
    super(
      `A schema in route ${route} has the reference '${ref}', which can't be placed in the OpenAPI document. Give recursive schemas an ID, for example with '.meta({ id })' in Zod`
    );
    this.name = 'OpenAPILocalReferenceError';
  }
}

/**
 * Signals that two operations have the same `operationId` in the OpenAPI document.
 */
class OpenAPIOperationIdConflictError extends Error {
  constructor(
    public readonly operationId: string,
    public readonly firstRoute: string,
    public readonly secondRoute: string
  ) {
    super(
      `Two operations use the OpenAPI operationId '${operationId}', in routes ${firstRoute} and ${secondRoute}. Set a unique 'openapi.operationId' on one of them`
    );
    this.name = 'OpenAPIOperationIdConflictError';
  }
}

/**
 * Signals that a schema can't be converted to JSON Schema, such as `z.coerce.date()` in Zod.
 *
 * Types without a JSON Schema equivalent must be converted from one that has it, such as a string. The error of the
 * schema library, which doesn't know the route, is the `cause`.
 */
class OpenAPISchemaConversionError extends Error {
  constructor(
    public readonly vendor: string,
    public readonly route: string,
    cause: unknown
  ) {
    super(
      `A schema from '${vendor}' in route ${route} can't be converted to JSON Schema (${String(cause)}). Use a type that JSON Schema can describe and convert it, for example 'z.string().pipe(z.coerce.date())' instead of 'z.coerce.date()' in Zod`,
      { cause }
    );
    this.name = 'OpenAPISchemaConversionError';
  }
}

export {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  HttpError,
  InternalServerError,
  InvalidEventError,
  InvalidHttpMethodError,
  InvalidRoutePathError,
  MethodNotAllowedError,
  NotFoundError,
  normalizeIssuePath,
  OpenAPIComponentConflictError,
  OpenAPIDocumentFnNotSetError,
  OpenAPILocalReferenceError,
  OpenAPIOperationIdConflictError,
  OpenAPISchemaConversionError,
  ParameterValidationError,
  RequestEntityTooLargeError,
  RequestTimeoutError,
  RequestValidationError,
  ResponseValidationError,
  RouteMatchingError,
  ServiceUnavailableError,
  UnauthorizedError,
  UnprocessableContentError,
};
