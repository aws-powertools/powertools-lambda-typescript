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

class RouteMatchingError extends Error {
  constructor(
    message: string,
    public readonly path: string,
    public readonly method: string
  ) {
    super(message);
    this.name = 'RouteMatchingError';
  }
}

class ParameterValidationError extends RouteMatchingError {
  constructor(public readonly issues: string[]) {
    super(`Parameter validation failed: ${issues.join(', ')}`, '', '');
    this.name = 'ParameterValidationError';
  }
}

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

class BadRequestError extends HttpError {
  readonly statusCode = HttpStatusCodes.BAD_REQUEST;
  readonly errorType = 'BadRequestError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'BadRequestError';
  }
}

class UnauthorizedError extends HttpError {
  readonly statusCode = HttpStatusCodes.UNAUTHORIZED;
  readonly errorType = 'UnauthorizedError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'UnauthorizedError';
  }
}

class ForbiddenError extends HttpError {
  readonly statusCode = HttpStatusCodes.FORBIDDEN;
  readonly errorType = 'ForbiddenError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'ForbiddenError';
  }
}

class NotFoundError extends HttpError {
  readonly statusCode = HttpStatusCodes.NOT_FOUND;
  readonly errorType = 'NotFoundError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'NotFoundError';
  }
}

class MethodNotAllowedError extends HttpError {
  readonly statusCode = HttpStatusCodes.METHOD_NOT_ALLOWED;
  readonly errorType = 'MethodNotAllowedError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'MethodNotAllowedError';
  }
}

class RequestTimeoutError extends HttpError {
  readonly statusCode = HttpStatusCodes.REQUEST_TIMEOUT;
  readonly errorType = 'RequestTimeoutError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'RequestTimeoutError';
  }
}

class RequestEntityTooLargeError extends HttpError {
  readonly statusCode = HttpStatusCodes.REQUEST_ENTITY_TOO_LARGE;
  readonly errorType = 'RequestEntityTooLargeError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'RequestEntityTooLargeError';
  }
}

class ConflictError extends HttpError {
  readonly statusCode = HttpStatusCodes.CONFLICT;
  readonly errorType = 'ConflictError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'ConflictError';
  }
}

class UnprocessableContentError extends HttpError {
  readonly statusCode = HttpStatusCodes.UNPROCESSABLE_ENTITY;
  readonly errorType = 'UnprocessableContentError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'UnprocessableContentError';
  }
}

class InternalServerError extends HttpError {
  readonly statusCode = HttpStatusCodes.INTERNAL_SERVER_ERROR;
  readonly errorType = 'InternalServerError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'InternalServerError';
  }
}

class ServiceUnavailableError extends HttpError {
  readonly statusCode = HttpStatusCodes.SERVICE_UNAVAILABLE;
  readonly errorType = 'ServiceUnavailableError';

  constructor(
    message?: string,
    options?: ErrorOptions,
    details?: Record<string, unknown>
  ) {
    super(message, options, details);
    this.name = 'ServiceUnavailableError';
  }
}

class RequestValidationError extends HttpError {
  readonly statusCode = HttpStatusCodes.UNPROCESSABLE_ENTITY;
  readonly errorType = 'RequestValidationError';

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

class ResponseValidationError extends HttpError {
  readonly statusCode = HttpStatusCodes.INTERNAL_SERVER_ERROR;
  readonly errorType = 'ResponseValidationError';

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
