import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type {
  GenericLogger,
  JSONValue,
} from '@aws-lambda-powertools/commons/types';
import { isRecord } from '@aws-lambda-powertools/commons/typeutils';
import {
  getStringFromEnv,
  isDevMode,
} from '@aws-lambda-powertools/commons/utils/env';
import type {
  ALBEvent,
  ALBResult,
  APIGatewayProxyEvent,
  APIGatewayProxyEventV2,
  APIGatewayProxyResult,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';
import type { IStore } from '../store/Store.js';
import { Store } from '../store/Store.js';
import type {
  ClassifiedEvent,
  DescribedRouteOptions,
  Env,
  ErrorConstructor,
  ErrorHandler,
  ErrorResolveOptions,
  HandlerOrOptions,
  HttpMethod,
  HttpResolveOptions,
  HttpRouteOptions,
  HttpRouterOptions,
  InferReqSchema,
  InferResBody,
  InferResSchema,
  MergeEnv,
  MethodRouteOptions,
  Middleware,
  MiddlewareOrHandler,
  Path,
  ReqSchema,
  RequestContext,
  RequestStoreOf,
  ResolveStreamOptions,
  ResponseStream,
  ResponseType,
  ResSchema,
  RouteHandler,
  RouterResponse,
  SharedStoreOf,
  TypedRouteHandler,
  ValidatedRouteOptions,
  ValidationConfig,
  WebRequestEvent,
} from '../types/http.js';
import type { HandlerResponse, ResolveOptions } from '../types/index.js';
import type {
  OpenAPIConfig,
  OpenAPIDocument,
  OpenAPIDocumentFn,
} from '../types/openapi.js';
import { HttpStatusCodes, HttpVerbs } from './constants.js';
import {
  classifiedEventToWebRequest,
  classifyEvent,
  webHeadersToApiGatewayHeaders,
  webRequestToEvent,
  webResponseToProxyResult,
} from './converters.js';
import { ErrorHandlerRegistry } from './ErrorHandlerRegistry.js';
import {
  BadRequestError,
  HttpError,
  InvalidHttpMethodError,
  MethodNotAllowedError,
  NotFoundError,
  OpenAPIDocumentFnNotSetError,
  ParameterValidationError,
} from './errors.js';
import { validate } from './middleware/validation.js';
import { Route } from './Route.js';
import { RouteHandlerRegistry } from './RouteHandlerRegistry.js';
import {
  applyHandlerResult,
  composeMiddleware,
  getBase64EncodingFromHeaders,
  HttpResponseStream,
  isALBEvent,
  isBinaryResult,
  isExtendedAPIGatewayProxyResult,
  isHttpMethod,
  isRewrittenEventPath,
  resolvePrefixedPath,
  stripTrailingSlashes,
} from './utils.js';

/**
 * Carries the response and metadata needed for buffered or streaming output.
 *
 * @internal
 */
type ResolvedResponse = DispatchedResponse & {
  responseType: ResponseType;
};

/**
 * The response produced by routing a Web Request, before it is converted to
 * the caller's output format.
 *
 * @internal
 */
type DispatchedResponse = Pick<RequestContext, 'res' | 'isBase64Encoded'>;

/**
 * Where a routed request came from: a classified Lambda event, or a Web
 * Request whose event view is built on demand.
 *
 * @internal
 */
type RequestSource = ClassifiedEvent | { responseType: 'WebFunction' };

/**
 * Builds the request that the handler for an unsupported method sees.
 *
 * A Web `Request` can't be built with a method the Fetch standard forbids, such as
 * `CONNECT`, and the event's headers haven't been validated at this point, so the
 * request carries the event's path only. The method is in the error message, and the
 * event stays available on the request context.
 *
 * @param classified - The event and its integration
 */
const unsupportedMethodRequest = (classified: ClassifiedEvent): Request => {
  const path =
    classified.responseType === 'ApiGatewayV2'
      ? classified.event.rawPath
      : classified.event.path;
  return new Request(new URL(path, 'https://localhost/'));
};

/**
 * Routes HTTP API requests to their handlers and converts what the handlers return into responses.
 *
 * It works with events from API Gateway REST and HTTP APIs, Application Load Balancer (ALB), and Lambda Function URLs.
 *
 * @example
 * ```typescript
 * import { Router } from '@aws-lambda-powertools/event-handler/http';
 * import type { Context } from 'aws-lambda';
 *
 * const app = new Router();
 *
 * app.get('/todos/:todoId', async ({ params }) => {
 *   return { id: params.todoId };
 * });
 *
 * export const handler = async (event: unknown, context: Context) =>
 *   app.resolve(event, context);
 * ```
 *
 * @typeParam TEnv - The types of the request-scoped and shared stores
 */
class Router<TEnv extends Env = Env> {
  /**
   * @deprecated This property is deprecated and will be removed in a future major version, please use `requestContext.shared` instead.
   */
  protected context: Record<string, unknown>;

  protected readonly routeRegistry: RouteHandlerRegistry;
  protected readonly errorHandlerRegistry: ErrorHandlerRegistry;
  protected readonly middleware: Middleware[] = [];

  /**
   * A shared store that persists across requests for the lifetime of the Router instance.
   */
  public readonly shared: IStore<SharedStoreOf<TEnv>>;

  /**
   * A logger instance to be used for logging debug, warning, and error messages.
   *
   * When no logger is provided, we'll only log warnings and errors using the global `console` object.
   */
  protected readonly logger: Pick<GenericLogger, 'debug' | 'warn' | 'error'>;
  /**
   * Whether the router is running in development mode.
   */
  protected readonly isDev: boolean = false;
  /**
   * The base prefix to be used for all routes registered using this Router.
   */
  protected readonly prefix?: Path;
  /**
   * The function that builds the OpenAPI document, when set.
   */
  protected readonly openAPIDocumentFn?: OpenAPIDocumentFn;

  public constructor(options?: HttpRouterOptions) {
    this.context = {};
    const alcLogLevel = getStringFromEnv({
      key: 'AWS_LAMBDA_LOG_LEVEL',
      defaultValue: '',
    });
    this.logger = options?.logger ?? {
      debug: alcLogLevel === 'DEBUG' ? console.debug : () => undefined,
      error: console.error,
      warn: console.warn,
    };
    this.routeRegistry = new RouteHandlerRegistry({ logger: this.logger });
    this.errorHandlerRegistry = new ErrorHandlerRegistry({
      logger: this.logger,
    });
    this.isDev = isDevMode();
    this.prefix = options?.prefix;
    this.openAPIDocumentFn = options?.openAPIDocumentFn;
    this.shared = new Store<SharedStoreOf<TEnv>>();
  }

  /**
   * Registers a custom error handler for specific error types.
   *
   * @param errorType - The error constructor(s) to handle
   * @param handler - The error handler that returns an error response
   */
  public errorHandler<T extends Error>(
    errorType: ErrorConstructor<T> | ErrorConstructor<T>[],
    handler: ErrorHandler<T>
  ): void;
  public errorHandler<T extends Error>(
    errorType: ErrorConstructor<T> | ErrorConstructor<T>[]
  ): MethodDecorator;
  public errorHandler<T extends Error>(
    errorType: ErrorConstructor<T> | ErrorConstructor<T>[],
    handler?: ErrorHandler<T>
  ): MethodDecorator | undefined {
    if (handler && typeof handler === 'function') {
      this.errorHandlerRegistry.register(errorType, handler);
      return;
    }

    return (_target, _propertyKey, descriptor: PropertyDescriptor) => {
      this.errorHandlerRegistry.register(errorType, descriptor?.value);
      return descriptor;
    };
  }

  /**
   * Registers a custom handler for 404 Not Found errors.
   *
   * @param handler - The error handler that returns an error
   * response
   */
  public notFound(handler: ErrorHandler<NotFoundError>): void;
  public notFound(): MethodDecorator;
  public notFound(
    handler?: ErrorHandler<NotFoundError>
  ): MethodDecorator | undefined {
    if (handler && typeof handler === 'function') {
      this.errorHandlerRegistry.register(NotFoundError, handler);
      return;
    }

    return (_target, _propertyKey, descriptor: PropertyDescriptor) => {
      this.errorHandlerRegistry.register(NotFoundError, descriptor?.value);
      return descriptor;
    };
  }

  /**
   * Registers a custom handler for 405 Method Not Allowed errors.
   *
   * @param handler - The error handler that returns an error response
   */
  public methodNotAllowed(handler: ErrorHandler<MethodNotAllowedError>): void;
  public methodNotAllowed(): MethodDecorator;
  public methodNotAllowed(
    handler?: ErrorHandler<MethodNotAllowedError>
  ): MethodDecorator | undefined {
    if (handler && typeof handler === 'function') {
      this.errorHandlerRegistry.register(MethodNotAllowedError, handler);
      return;
    }

    return (_target, _propertyKey, descriptor: PropertyDescriptor) => {
      this.errorHandlerRegistry.register(
        MethodNotAllowedError,
        descriptor?.value
      );
      return descriptor;
    };
  }

  /**
   * Registers a global middleware function that will be executed for all routes.
   *
   * Global middleware executes before route-specific middleware and follows the onion model
   * where middleware executes in registration order before `next()` and in reverse order after `next()`.
   *
   * @param middleware - The middleware function to register globally
   *
   * @example
   * ```typescript
   * const authMiddleware: Middleware = async ({ params, reqCtx, next }) => {
   *   // Authentication logic
   *   if (!isAuthenticated(reqCtx.req)) {
   *     return new Response('Unauthorized', { status: 401 });
   *   }
   *   await next();
   *   // Cleanup or logging after request completion
   *   console.log('Request completed');
   * };
   *
   * router.use(authMiddleware);
   * ```
   */
  public use(middleware: Middleware<TEnv>): void {
    this.middleware.push(middleware);
  }

  #createStoreAccessors(
    requestStore: Store<RequestStoreOf<TEnv>>
  ): Pick<RequestContext<TEnv>, 'set' | 'get' | 'has' | 'delete' | 'shared'> {
    return {
      set: (key, value) => requestStore.set(key, value),
      get: (key) => requestStore.get(key),
      has: (key) => requestStore.has(key),
      delete: (key) => requestStore.delete(key),
      shared: this.shared,
    };
  }

  /**
   * Builds the middleware context from the request and where it came from.
   *
   * For a Web Request, `event` is built from the request when it's first
   * read, by a handler, a middleware, or the router itself when it copies the
   * request context for an error handler. It can also be replaced by assigning
   * to it, like the event of any other request.
   *
   * @param source - The event and its integration, or the marker of a Web Request
   * @param context - The Lambda context
   * @param options - The request, response, and store accessors
   */
  #buildRequestContext(
    source: RequestSource,
    context: Context,
    options: {
      req: Request;
      res: Response;
      isHttpStreaming?: boolean;
    } & Pick<RequestContext<TEnv>, 'set' | 'get' | 'has' | 'delete' | 'shared'>
  ): RequestContext<TEnv> {
    const fields: Pick<
      RequestContext<TEnv>,
      | 'context'
      | 'req'
      | 'res'
      | 'route'
      | 'params'
      | 'isHttpStreaming'
      | 'set'
      | 'get'
      | 'has'
      | 'delete'
      | 'shared'
    > = {
      context,
      req: options.req,
      res: options.res,
      route: null,
      params: {},
      isHttpStreaming: options.isHttpStreaming,
      set: options.set,
      get: options.get,
      has: options.has,
      delete: options.delete,
      shared: options.shared,
    };

    if (source.responseType === 'WebFunction') {
      let event: WebRequestEvent | undefined;
      return {
        responseType: source.responseType,
        get event() {
          event ??= webRequestToEvent(options.req);
          return event;
        },
        set event(value: WebRequestEvent) {
          event = value;
        },
        ...fields,
      };
    }

    return { ...source, ...fields };
  }

  /**
   * Converts a Lambda event to a Web Request and routes it.
   *
   * Shared by {@link Router.resolve | `resolve()`} and
   * {@link Router.resolveStream | `resolveStream()`}.
   *
   * @param event - The Lambda event to resolve
   * @param context - The Lambda context
   * @param options - Optional resolve options for scope binding
   */
  async #resolve(
    event: unknown,
    context: Context,
    options?: HttpResolveOptions
  ): Promise<ResolvedResponse> {
    let classified: ClassifiedEvent;
    try {
      classified = classifyEvent(event);
    } catch (error) {
      this.logger.error(
        'Received an event that is not compatible with this resolver'
      );
      throw error;
    }

    let req: Request;
    try {
      req = classifiedEventToWebRequest(classified);
    } catch (err) {
      if (err instanceof InvalidHttpMethodError) {
        this.logger.error(err);
        const { res, isBase64Encoded } = await this.#handleUnsupportedMethod(
          classified,
          () => unsupportedMethodRequest(classified),
          context,
          classified.responseType === 'ApiGatewayV2'
            ? classified.event.requestContext.http.method
            : classified.event.httpMethod,
          options
        );
        return { responseType: classified.responseType, res, isBase64Encoded };
      }
      throw err;
    }

    const { res, isBase64Encoded } = await this.#dispatch(
      classified,
      req,
      context,
      options
    );
    return { responseType: classified.responseType, res, isBase64Encoded };
  }

  /**
   * Builds the response for a request whose method the router doesn't support.
   *
   * The application didn't throw the error, so only a handler registered for
   * {@link MethodNotAllowedError | `MethodNotAllowedError`}, with
   * {@link Router.methodNotAllowed | `methodNotAllowed()`} or
   * {@link Router.errorHandler | `errorHandler()`}, or for one of its base classes
   * other than `Error` applies: a catch-all handler registered for `Error` doesn't
   * turn the 405 into its own response. Without such a handler the response is the
   * built-in 405, and the request isn't built at all.
   *
   * @param source - The event the request was built from, or the marker of a Web Request
   * @param createRequest - Builds the request the handler sees
   * @param context - The Lambda context
   * @param method - The unsupported method the request was made with
   * @param options - Optional resolve options for scope binding
   */
  async #handleUnsupportedMethod(
    source: RequestSource,
    createRequest: () => Request,
    context: Context,
    method: string,
    options?: HttpResolveOptions
  ): Promise<DispatchedResponse> {
    const res = new Response(null, {
      status: HttpStatusCodes.METHOD_NOT_ALLOWED,
      ...(options?.isHttpStreaming && {
        headers: { 'transfer-encoding': 'chunked' },
      }),
    });
    const error = new MethodNotAllowedError(
      `Method ${method} is not supported`
    );

    const handler = this.errorHandlerRegistry.resolve(error, {
      ignoreCatchAll: true,
    });
    if (handler === null) return { res };

    const requestContext = this.#buildRequestContext(source, context, {
      req: createRequest(),
      res,
      isHttpStreaming: options?.isHttpStreaming,
      ...this.#createStoreAccessors(new Store<RequestStoreOf<TEnv>>()),
    });
    const handlerRes = await this.handleError(error, {
      ...requestContext,
      scope: options?.scope,
    });
    applyHandlerResult(
      requestContext,
      handlerRes,
      HttpStatusCodes.METHOD_NOT_ALLOWED
    );

    return requestContext;
  }

  /**
   * Core routing logic: matches the route, executes middleware and the
   * handler, and handles errors.
   *
   * @param source - The event the request was built from, or the marker of a Web Request
   * @param req - The Web Request to route
   * @param context - The Lambda context
   * @param options - Optional resolve options for scope binding
   */
  async #dispatch(
    source: RequestSource,
    req: Request,
    context: Context,
    options?: HttpResolveOptions
  ): Promise<DispatchedResponse> {
    const requestStore = new Store<RequestStoreOf<TEnv>>();
    const storeAccessors = this.#createStoreAccessors(requestStore);
    const requestContext = this.#buildRequestContext(source, context, {
      req,
      res: new Response('', {
        status: HttpStatusCodes.INTERNAL_SERVER_ERROR,
        ...(options?.isHttpStreaming && {
          headers: { 'transfer-encoding': 'chunked' },
        }),
      }),
      isHttpStreaming: options?.isHttpStreaming,
      ...storeAccessors,
    });

    try {
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the method is uppercased to match the keys the registry is built with; a method outside `HttpVerbs` matches no route and falls through to the 404 handler
      const method = req.method.toUpperCase() as HttpMethod;
      const rawPath = new URL(req.url).pathname;
      const trimmedPath =
        rawPath === '/' ? rawPath : stripTrailingSlashes(rawPath);
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: a URL pathname always starts with `/`, but stripping its trailing slashes loses the template literal type
      const path = trimmedPath as Path;

      const route =
        source.responseType !== 'WebFunction' && isRewrittenEventPath(source)
          ? null
          : this.routeRegistry.resolve(method, path);

      if (route !== null) {
        requestContext.route = route.route;
      }

      const handlerMiddleware: Middleware = async ({ reqCtx, next }) => {
        let handlerRes: HandlerResponse;
        if (route === null) {
          handlerRes = await this.handleError(
            new NotFoundError(`Route ${path} for method ${method} not found`),
            { ...reqCtx, scope: options?.scope }
          );
        } else {
          const handler =
            options?.scope == null
              ? route.handler
              : route.handler.bind(options.scope);

          handlerRes = await handler(reqCtx);
        }

        applyHandlerResult(reqCtx, handlerRes);

        await next();
      };

      const middleware = composeMiddleware([
        ...this.middleware,
        ...(route?.middleware ?? []),
        handlerMiddleware,
      ]);

      requestContext.params = route?.params ?? {};
      await middleware({
        reqCtx: requestContext,
        next: () => Promise.resolve(),
      });

      return requestContext;
    } catch (error) {
      const normalizedError =
        error instanceof Error ? error : new Error(String(error));
      this.logger.debug(
        `There was an error processing the request: ${normalizedError}`
      );
      const res = await this.handleError(normalizedError, {
        ...requestContext,
        scope: options?.scope,
      });

      // the error response decides the encoding, not the failed handler result
      requestContext.isBase64Encoded = undefined;
      applyHandlerResult(
        requestContext,
        res,
        HttpStatusCodes.INTERNAL_SERVER_ERROR
      );

      return requestContext;
    }
  }

  /**
   * Resolves an API Gateway event by routing it to the appropriate handler
   * and converting the result to an API Gateway proxy result. Handles errors
   * using registered error handlers or falls back to default error handling
   * (500 Internal Server Error).
   *
   * @param event - The Lambda event to resolve
   * @param context - The Lambda context
   * @param options - Optional resolve options for scope binding
   * @returns An API Gateway proxy result (V1 or V2 format depending on event version)
   */
  public async resolve(
    event: APIGatewayProxyEvent,
    context: Context,
    options?: ResolveOptions
  ): Promise<APIGatewayProxyResult>;
  public async resolve(
    event: APIGatewayProxyEventV2,
    context: Context,
    options?: ResolveOptions
  ): Promise<APIGatewayProxyStructuredResultV2>;
  public async resolve(
    event: ALBEvent,
    context: Context,
    options?: ResolveOptions
  ): Promise<ALBResult>;
  public async resolve(
    event: unknown,
    context: Context,
    options?: ResolveOptions
  ): Promise<RouterResponse>;
  public async resolve(
    event: unknown,
    context: Context,
    options?: ResolveOptions
  ): Promise<RouterResponse> {
    const resolvedResponse = await this.#resolve(event, context, options);
    const isBase64Encoded =
      resolvedResponse.isBase64Encoded ??
      getBase64EncodingFromHeaders(resolvedResponse.res.headers);
    return webResponseToProxyResult(
      resolvedResponse.res,
      resolvedResponse.responseType,
      {
        isBase64Encoded,
        ...(isALBEvent(event) && {
          multiValueHeaders: event.multiValueHeaders !== undefined,
        }),
      }
    );
  }

  /**
   * Resolves an API Gateway event by routing it to the appropriate handler
   * and streaming the response directly to the provided response stream.
   * Used for Lambda response streaming.
   *
   * @param event - The Lambda event to resolve
   * @param context - The Lambda context
   * @param options - Stream resolve options including the response stream
   */
  public async resolveStream(
    event: unknown,
    context: Context,
    options: ResolveStreamOptions
  ): Promise<void> {
    const resolvedResponse = await this.#resolve(event, context, {
      ...options,
      isHttpStreaming: true,
    });
    await this.#streamHandlerResponse(resolvedResponse, options.responseStream);
  }

  /**
   * Routes a Web {@link Request | `Request`} to the matching handler and
   * returns a Web {@link Response | `Response`}, without going through a
   * Lambda event.
   *
   * Use this when the request already arrives as an HTTP request rather than
   * as an event, for example on a Lambda Web Function. Handler results are
   * converted the same way as in {@link Router.resolve | `resolve()`}, and
   * streaming bodies (`ReadableStream`, Node.js `Readable`) are passed through
   * without buffering.
   *
   * In handlers and middleware, `reqCtx.responseType` is `'WebFunction'`, and
   * `reqCtx.event` is a deprecated, event-shaped view of the request (headers
   * and query string parameters only), so that code reading
   * `reqCtx.event.headers` without checking `reqCtx.responseType` keeps
   * working. Read the request from `reqCtx.req` instead.
   *
   * @example
   * ```typescript
   * import { Router } from '@aws-lambda-powertools/event-handler/http';
   *
   * const app = new Router();
   * app.get('/hello', () => ({ message: 'hello' }));
   *
   * const res = await app.resolveRequest(
   *   new Request('https://example.com/hello'),
   *   context
   * );
   * ```
   *
   * @param request - The Web Request to route
   * @param context - The Lambda context, or an equivalent for the request
   * @param options - Optional resolve options for scope binding
   */
  public async resolveRequest(
    request: Request,
    context: Context,
    options?: ResolveOptions
  ): Promise<Response> {
    const method = request.method.toUpperCase();
    if (!isHttpMethod(method)) {
      this.logger.error(new InvalidHttpMethodError(method));
      const { res } = await this.#handleUnsupportedMethod(
        { responseType: 'WebFunction' },
        () => request,
        context,
        method,
        options
      );
      return res;
    }
    const { res } = await this.#dispatch(
      { responseType: 'WebFunction' },
      request,
      context,
      options
    );
    return res;
  }

  /**
   * Streams a handler response to the Lambda response stream.
   * Converts the response to a web response and pipes it through the stream.
   *
   * @param resolvedResponse - The resolved response and its output metadata
   * @param responseStream - The Lambda response stream to write to
   */
  async #streamHandlerResponse(
    resolvedResponse: ResolvedResponse,
    responseStream: ResponseStream
  ) {
    // Lambda streaming metadata uses headers and cookies for every event version.
    const metadata = webHeadersToApiGatewayHeaders(
      resolvedResponse.res.headers,
      'ApiGatewayV2'
    );
    const resStream = HttpResponseStream.from(responseStream, {
      statusCode: resolvedResponse.res.status,
      ...metadata,
    });

    if (resolvedResponse.res.body) {
      const nodeStream = Readable.fromWeb(resolvedResponse.res.body);
      await pipeline(nodeStream, resStream);
    } else {
      resStream.write('');
      resStream.end();
    }
  }

  public route(
    handler: RouteHandler,
    options: Omit<HttpRouteOptions, 'validation'> & { validation?: never }
  ): void;
  public route<V extends ValidationConfig>(
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: Omit<HttpRouteOptions, 'validation'> & { validation: V }
  ): void;
  public route(
    handler: RouteHandler | TypedRouteHandler,
    options: HttpRouteOptions
  ): void {
    this.#registerRoute(handler, options);
  }

  #registerRoute<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    handler: RouteHandler<TEnv> | TypedRouteHandler<TEnv, TReq, TResBody, TRes>,
    options: HttpRouteOptions
  ): void {
    const { method, path, middleware = [], validation, openapi } = options;
    const methods = Array.isArray(method) ? method : [method];
    const resolvedPath = resolvePrefixedPath(path, this.prefix);

    // Create validation middleware if validation config provided
    const allMiddleware = validation
      ? [
          ...middleware,
          validate<TEnv, TReq, TResBody, TRes>(
            // biome-ignore lint/nursery/noUnsafeTypeAssertion: the route options carry the validation config under the widest schema types, which this call has to re-associate with the handler's `TReq` and `TResBody`
            validation as ValidationConfig<TReq, TResBody>
          ),
        ]
      : middleware;

    for (const method of methods) {
      this.routeRegistry.register(
        new Route(method, resolvedPath, handler, allMiddleware, {
          validation,
          openapi,
        })
      );
    }
  }

  /**
   * Returns the OpenAPI 3.1 document describing the routes registered on this router.
   *
   * The document is built by the `openAPIDocumentFn` passed to the router, such as `buildOpenAPIDocument` from
   * `@aws-lambda-powertools/event-handler/http/openapi`. Request and response schemas come from the route
   * `validation` options, and route metadata, such as summary and tags, from the route `openapi` option.
   *
   * The document is built on every call. Call this method on the router you resolve events with, so the document
   * describes the routes of every included router.
   *
   * @example
   * ```typescript
   * import { Router } from '@aws-lambda-powertools/event-handler/http';
   * import { buildOpenAPIDocument } from '@aws-lambda-powertools/event-handler/http/openapi';
   * import { z } from 'zod';
   *
   * const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });
   *
   * app.get('/todos/:todoId', ({ valid }) => ({ id: valid.req.path.todoId }), {
   *   validation: { req: { path: z.object({ todoId: z.string() }) } },
   *   openapi: { summary: 'Get a todo', tags: ['todos'] },
   * });
   *
   * const document = app.getOpenAPIDocument({ title: 'Todos API', version: '1.0.0' });
   * ```
   *
   * @param {Object} config - Document-level configuration
   * @param {string} config.title - The title of the API
   * @param {string} config.version - The version of the API, distinct from the OpenAPI specification version
   * @param {string} config.summary - A short summary of the API
   * @param {string} config.description - A description of the API
   * @param {(string | OpenAPITag)[]} config.tags - The tags used by the operations, with additional metadata
   * @param {OpenAPIServer[]} config.servers - The servers that host the API
   * @param {string} config.termsOfService - A URL to the terms of service of the API
   * @param {OpenAPIContact} config.contact - The contact information for the API
   * @param {OpenAPILicense} config.license - The license of the API
   * @param {Record<string, OpenAPISecurityScheme>} config.securitySchemes - The security schemes available to the operations
   * @param {OpenAPISecurityRequirement[]} config.security - The security requirements applied to every operation
   * @param {OpenAPIExternalDocumentation} config.externalDocs - A link to external documentation for the API
   * @param {OpenAPIExtensions} config.extensions - The specification extensions added to the root of the document
   */
  public getOpenAPIDocument(config: OpenAPIConfig = {}): OpenAPIDocument {
    if (this.openAPIDocumentFn === undefined) {
      throw new OpenAPIDocumentFnNotSetError();
    }
    return this.openAPIDocumentFn({
      routes: this.routeRegistry.getRoutes(),
      config,
      logger: this.logger,
    });
  }

  /**
   * Handles errors through registered handlers and built-in responses.
   *
   * Calls each registered handler at most once per resolution chain. If a
   * handler throws an HTTP error that would revisit a handler, returns that
   * error's built-in response.
   *
   * A `ParameterValidationError` that no handler takes care of becomes a
   * 400 Bad Request response, since it comes from the path the client sent.
   *
   * @param error - The error to handle
   * @param options - Error resolve options including request context and scope
   */
  protected async handleError(
    error: Error,
    options: ErrorResolveOptions
  ): Promise<HandlerResponse> {
    const visitedHandlers = new Set<ErrorHandler>();
    let currentError = error;

    while (true) {
      const handler = this.errorHandlerRegistry.resolve(currentError);
      if (handler === null || visitedHandlers.has(handler)) break;
      visitedHandlers.add(handler);

      try {
        const { scope, ...reqCtx } = options;
        const body = await handler.apply(scope ?? this, [currentError, reqCtx]);
        if (
          body instanceof Response ||
          isExtendedAPIGatewayProxyResult(body) ||
          isBinaryResult(body)
        ) {
          return body;
        }
        return this.#errorBodyToWebResponse(body, currentError);
      } catch (handlerError) {
        if (!(handlerError instanceof HttpError)) {
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: a `catch` binding is `unknown`, and narrowing it would add a branch for non-`Error` throws that this path doesn't have today
          return this.#defaultErrorHandler(handlerError as Error);
        }
        currentError = handlerError;
      }
    }

    if (currentError instanceof HttpError) {
      return currentError.toWebResponse();
    }

    if (currentError instanceof ParameterValidationError) {
      return new BadRequestError(currentError.message, {
        cause: currentError,
      }).toWebResponse();
    }

    return this.#defaultErrorHandler(currentError);
  }

  /**
   * Converts an error handler's response body to an HTTP Response object.
   *
   * If the body is a record object without a status code, sets the status code for
   * NotFoundError (404) or MethodNotAllowedError (405). Uses the status code from
   * the body if present, otherwise defaults to 500 Internal Server Error.
   *
   * The status code is added to a copy of the body, because the error handler can
   * return the same object for other errors.
   *
   * @param body - The response body returned by the error handler, of type JSONValue
   * @param error - The Error object associated with the response
   */
  #errorBodyToWebResponse(body: JSONValue, error: Error): Response {
    let status: number = HttpStatusCodes.INTERNAL_SERVER_ERROR;
    let responseBody = body;

    if (isRecord(body)) {
      const statusCode = body.statusCode ?? this.#getStatusCodeFromError(error);
      if (statusCode !== body.statusCode) {
        responseBody = { ...body, statusCode };
      }
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the body comes back from a user error handler as a `JSONValue`; a `statusCode` that isn't a number is left for the `Response` constructor to reject, as it is today
      status = (statusCode as number) ?? status;
    }

    return new Response(JSON.stringify(responseBody), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /**
   * Extracts the HTTP status code from an error instance.
   *
   * Maps specific error types to their corresponding HTTP status codes:
   * - `NotFoundError` maps to 404 (NOT_FOUND)
   * - `MethodNotAllowedError` maps to 405 (METHOD_NOT_ALLOWED)
   *
   * @param error - The error instance to extract the status code from
   */
  #getStatusCodeFromError(error: Error): number | undefined {
    if (error instanceof NotFoundError) {
      return HttpStatusCodes.NOT_FOUND;
    }
    if (error instanceof MethodNotAllowedError) {
      return HttpStatusCodes.METHOD_NOT_ALLOWED;
    }
  }

  /**
   * Logs the error and returns a 500 Internal Server Error response.
   * In development mode, includes stack trace and error details.
   *
   * @param error - The error to handle
   * @returns A Response object with 500 status and error details
   */
  #defaultErrorHandler(error: Error): Response {
    this.logger.error(
      'Unhandled error, returning 500 Internal Server Error',
      error
    );
    return new Response(
      JSON.stringify({
        statusCode: 500,
        error: 'Internal Server Error',
        message: isDevMode() ? error.message : 'Internal Server Error',
        ...(isDevMode() && {
          stack: error.stack,
          details: { errorName: error.name },
        }),
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  #handleHttpMethod<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    method: HttpMethod,
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    // Case 1: method(path, [middleware], handler, { validation })
    if (Array.isArray(middlewareOrHandler)) {
      if (handlerOrOptions && typeof handlerOrOptions === 'function') {
        this.#registerRoute(handlerOrOptions, {
          method,
          path,
          middleware: middlewareOrHandler,
          ...options,
        });
        return;
      }
      return (_target, _propertyKey, descriptor: PropertyDescriptor) => {
        this.#registerRoute(descriptor.value, {
          method,
          path,
          middleware: middlewareOrHandler,
          ...options,
        });
        return descriptor;
      };
    }

    // Case 2: method(path, handler, { validation }) or method(path, handler)
    if (middlewareOrHandler && typeof middlewareOrHandler === 'function') {
      // Check if handlerOrOptions is an options object (not a function)
      if (
        handlerOrOptions &&
        typeof handlerOrOptions === 'object' &&
        !Array.isArray(handlerOrOptions)
      ) {
        this.#registerRoute(middlewareOrHandler, {
          method,
          path,
          ...handlerOrOptions,
        });
        return;
      }
      // No options provided
      this.#registerRoute(middlewareOrHandler, { method, path });
      return;
    }

    // Case 3: Decorator usage
    return (_target, _propertyKey, descriptor: PropertyDescriptor) => {
      this.#registerRoute(descriptor.value, { method, path });
      return descriptor;
    };
  }

  public get(path: Path, handler: RouteHandler<TEnv>): void;
  public get(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public get(path: Path): MethodDecorator;
  public get(path: Path, middleware: Middleware[]): MethodDecorator;
  public get<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public get<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public get(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public get(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public get<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.GET,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  public post(path: Path, handler: RouteHandler<TEnv>): void;
  public post(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public post(path: Path): MethodDecorator;
  public post(path: Path, middleware: Middleware[]): MethodDecorator;
  public post<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public post<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public post(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public post(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public post<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.POST,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  public put(path: Path, handler: RouteHandler<TEnv>): void;
  public put(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public put(path: Path): MethodDecorator;
  public put(path: Path, middleware: Middleware[]): MethodDecorator;
  public put<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public put<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public put(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public put(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public put<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.PUT,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  public patch(path: Path, handler: RouteHandler<TEnv>): void;
  public patch(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public patch(path: Path): MethodDecorator;
  public patch(path: Path, middleware: Middleware[]): MethodDecorator;
  public patch<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public patch<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public patch(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public patch(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public patch<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.PATCH,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  public delete(path: Path, handler: RouteHandler<TEnv>): void;
  public delete(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public delete(path: Path): MethodDecorator;
  public delete(path: Path, middleware: Middleware[]): MethodDecorator;
  public delete<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public delete<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public delete(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public delete(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public delete<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.DELETE,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  public head(path: Path, handler: RouteHandler<TEnv>): void;
  public head(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public head(path: Path): MethodDecorator;
  public head(path: Path, middleware: Middleware[]): MethodDecorator;
  public head<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public head<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public head(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public head(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public head<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.HEAD,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  public options(path: Path, handler: RouteHandler<TEnv>): void;
  public options(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>
  ): void;
  public options(path: Path): MethodDecorator;
  public options(path: Path, middleware: Middleware[]): MethodDecorator;
  public options<V extends ValidationConfig>(
    path: Path,
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public options<V extends ValidationConfig>(
    path: Path,
    middleware: Middleware[],
    handler: TypedRouteHandler<
      TEnv,
      InferReqSchema<V>,
      InferResBody<V>,
      InferResSchema<V>
    >,
    options: ValidatedRouteOptions<V>
  ): void;
  public options(
    path: Path,
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public options(
    path: Path,
    middleware: Middleware[],
    handler: RouteHandler<TEnv>,
    options: DescribedRouteOptions
  ): void;
  public options<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(
    path: Path,
    middlewareOrHandler?: MiddlewareOrHandler<TEnv, TReq, TResBody, TRes>,
    handlerOrOptions?: HandlerOrOptions<TEnv, TReq, TResBody, TRes>,
    options?: MethodRouteOptions<TReq, TResBody>
  ): MethodDecorator | undefined {
    return this.#handleHttpMethod(
      HttpVerbs.OPTIONS,
      path,
      middlewareOrHandler,
      handlerOrOptions,
      options
    );
  }

  /**
   * Merges the routes, context and middleware from the passed router instance into this router instance.
   *
   * Returns `this` with a widened type that includes the included router's store types,
   * allowing calls to be chained in a fluent style. When chaining multiple `includeRouter`
   * calls, the resulting type is the intersection of all store environments — giving
   * handlers type-safe access to every sub-router's store keys.
   *
   * **Override Behaviors:**
   * - **Context**: Properties from the included router override existing properties with the same key in the current router. A warning is logged when conflicts occur.
   * - **Routes**: Routes from the included router are added to the current router's registry. If a route with the same method and path already exists, the included router's route takes precedence.
   * - **Error Handlers**: Error handlers from the included router are merged with existing handlers. If handlers for the same error type exist in both routers, the included router's handler takes precedence.
   * - **Middleware**: Middleware from the included router is appended to the current router's middleware array. All middleware executes in registration order (current router's middleware first, then included router's middleware).
   *
   * @example
   * ```typescript
   * import { Router } from '@aws-lambda-powertools/event-handler/http';
   *
   * type AuthEnv = { store: { request: { userId: string } } };
   * type FeatureEnv = { store: { shared: { maxResults: number } } };
   *
   * const authRouter = new Router<AuthEnv>();
   * const featureRouter = new Router<FeatureEnv>();
   *
   * // Chained calls merge store types automatically
   * const app = new Router()
   *   .includeRouter(authRouter)
   *   .includeRouter(featureRouter);
   *
   * // Handlers on `app` can now access both `userId` and `maxResults`
   * app.get('/profile', (reqCtx) => {
   *   const userId = reqCtx.get('userId');
   *   const maxResults = reqCtx.shared.get('maxResults');
   *   return { userId, maxResults };
   * });
   * ```
   * @param router - The `Router` from which to merge the routes, context and middleware
   * @param options - Configuration options for merging the router
   * @param options.prefix - An optional prefix to be added to the paths defined in the router
   * @returns The current router instance, typed as `Router<MergeEnv<[TEnv, TOther]>>`
   */
  public includeRouter<TOther extends Env>(
    router: Router<TOther>,
    options?: { prefix: Path }
  ): Router<MergeEnv<[TEnv, TOther]>>;
  public includeRouter(router: Router, options?: { prefix: Path }): Router {
    this.context = {
      ...this.context,
      ...router.context,
    };
    this.routeRegistry.merge(router.routeRegistry, options);
    this.errorHandlerRegistry.merge(router.errorHandlerRegistry);
    this.middleware.push(...router.middleware);

    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the merged router's keys are unknown to this router's `TEnv`, so its shared store has to be widened to copy them over
    const shared = this.shared as IStore;
    for (const [key, value] of router.shared.entries()) {
      shared.set(key, value);
    }

    return this;
  }
}

export { Router };
