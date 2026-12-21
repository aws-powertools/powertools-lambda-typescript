import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type streamWeb from 'node:stream/web';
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
  SwaggerAssets,
  SwaggerOptions,
} from '../types/openapi.js';
import {
  HttpStatusCodes,
  HttpVerbs,
  OPENAPI_DEFAULTS,
  SWAGGER_OAUTH2_REDIRECT_HTML,
} from './constants.js';
import {
  classifiedEventToWebRequest,
  classifyEvent,
  webHeadersToApiGatewayHeaders,
  webRequestToEvent,
  webResponseToProxyResult,
} from './converters.js';
import { ErrorHandlerRegistry } from './ErrorHandlerRegistry.js';
import {
  HttpError,
  InvalidHttpMethodError,
  MethodNotAllowedError,
  NotFoundError,
  SwaggerConfigurationError,
} from './errors.js';
import { validate } from './middleware/validation.js';
import {
  generateSwaggerHtml,
  getBasePath,
  loadSwaggerAssets,
  OpenAPISchemaGenerator,
} from './openapi.js';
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
    const fields = {
      context,
      req: options.req,
      res: options.res,
      route: null as string | null,
      params: {} as Record<string, string>,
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
        return {
          responseType: classified.responseType,
          res: new Response(null, {
            status: HttpStatusCodes.METHOD_NOT_ALLOWED,
            ...(options?.isHttpStreaming && {
              headers: { 'transfer-encoding': 'chunked' },
            }),
          }),
        };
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
      const method = req.method.toUpperCase() as HttpMethod;
      const rawPath = new URL(req.url).pathname;
      const path = (
        rawPath === '/' ? rawPath : stripTrailingSlashes(rawPath)
      ) as Path;

      const route = this.routeRegistry.resolve(method, path);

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
      this.logger.debug(`There was an error processing the request: ${error}`);
      const res = await this.handleError(error as Error, {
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
      return new Response(null, {
        status: HttpStatusCodes.METHOD_NOT_ALLOWED,
      });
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
      const nodeStream = Readable.fromWeb(
        resolvedResponse.res.body as streamWeb.ReadableStream
      );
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
   * Generates an OpenAPI document describing the routes registered on this router.
   *
   * Request and response schemas come from the route `validation` options and must implement
   * [Standard JSON Schema](https://standardschema.dev/json-schema), as Zod 4.2+ and ArkType schemas do.
   * Valibot schemas need the `toStandardJsonSchema` wrapper from `@valibot/to-json-schema`.
   * Plain JSON Schema objects are accepted in custom `responses`. Route metadata, such as summary and tags,
   * comes from the route `openapi` option.
   *
   * @example
   * ```typescript
   * import { Router } from '@aws-lambda-powertools/event-handler/http';
   * import { z } from 'zod';
   *
   * const app = new Router();
   *
   * app.get('/todos/:todoId', ({ valid }) => ({ id: valid.req.path.todoId }), {
   *   validation: { req: { path: z.object({ todoId: z.string() }) } },
   *   openapi: { summary: 'Get a todo', tags: ['todos'] },
   * });
   *
   * const schema = app.getOpenAPISchema({ title: 'Todos API', version: '1.0.0' });
   * ```
   *
   * @param config - Document-level configuration
   * @param config.title - The title of the API
   * @param config.version - The version of the API
   * @param config.openapiVersion - The version of the OpenAPI specification the document uses
   * @param config.servers - The servers that host the API
   */
  public getOpenAPISchema(config: OpenAPIConfig = {}): OpenAPIDocument {
    return new OpenAPISchemaGenerator(config, this.logger).generate(
      this.routeRegistry.getRoutes()
    );
  }

  /**
   * Registers a `GET` route that serves the OpenAPI schema of this router with Swagger UI.
   *
   * The route returns the Swagger UI page, the OpenAPI schema as JSON when called with `?format=json`, or the
   * OAuth2 redirect page when called with `?format=oauth2-redirect`. Call this method on the router you resolve
   * events with, so the schema describes the routes of every included router. The Swagger UI route itself is
   * not part of the schema.
   *
   * Swagger UI assets come from, in order:
   * - `swaggerBaseUrl`, when set
   * - the optional `swagger-ui-dist` package, served inline so the page works without internet access
   * - a public CDN
   *
   * When no `servers` are configured, the server URL includes the API Gateway stage, if the request path does.
   *
   * @example
   * ```typescript
   * import { Router } from '@aws-lambda-powertools/event-handler/http';
   *
   * const app = new Router();
   *
   * app.enableSwagger({ path: '/docs', title: 'Todos API' });
   * ```
   *
   * @param options - Swagger UI options and document-level OpenAPI configuration
   * @param options.path - The path of the Swagger UI route
   * @param options.swaggerBaseUrl - The base URL of the Swagger UI assets
   * @param options.persistAuthorization - Whether to keep authorization data across browser sessions
   * @param options.oauth2Config - The OAuth2 configuration passed to Swagger UI
   * @param options.middleware - The middleware applied to the Swagger UI route
   */
  public enableSwagger(options: SwaggerOptions = {}): void {
    const {
      path = OPENAPI_DEFAULTS.SWAGGER_PATH,
      swaggerBaseUrl,
      persistAuthorization = false,
      oauth2Config,
      middleware = [],
      ...config
    } = options;

    if (oauth2Config?.clientSecret) {
      if (!isDevMode()) {
        throw new SwaggerConfigurationError(
          'The Swagger UI OAuth2 client secret is sent to every browser and is only allowed when POWERTOOLS_DEV is enabled'
        );
      }
      this.logger.warn(
        'The Swagger UI OAuth2 configuration exposes the client secret, do not use it outside local development'
      );
    }

    const resolveAssets = async (): Promise<SwaggerAssets | string> =>
      swaggerBaseUrl ??
      (await loadSwaggerAssets(this.logger)) ??
      OPENAPI_DEFAULTS.SWAGGER_BASE_URL;
    let assets: Promise<SwaggerAssets | string> | undefined;

    this.#registerRoute(
      async (reqCtx: RequestContext<TEnv>) => {
        const format = new URL(reqCtx.req.url).searchParams.get('format');
        if (format === 'oauth2-redirect') {
          return new Response(SWAGGER_OAUTH2_REDIRECT_HTML, {
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }

        const document = this.getOpenAPISchema({
          ...config,
          servers: config.servers ?? [{ url: getBasePath(reqCtx) || '/' }],
        });
        if (format === 'json') {
          return Response.json(document);
        }

        assets ??= resolveAssets();

        return new Response(
          generateSwaggerHtml(document, {
            assets: await assets,
            persistAuthorization,
            oauth2Config,
          }),
          { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      },
      {
        method: HttpVerbs.GET,
        path,
        middleware,
        openapi: { includeInSchema: false },
      }
    );
  }

  /**
   * Handles errors through registered handlers and built-in responses.
   *
   * Calls each registered handler at most once per resolution chain. If a
   * handler throws an HTTP error that would revisit a handler, returns that
   * error's built-in response.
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
          return this.#defaultErrorHandler(handlerError as Error);
        }
        currentError = handlerError;
      }
    }

    if (currentError instanceof HttpError) {
      return currentError.toWebResponse();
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
   * @param body - The response body returned by the error handler, of type JSONValue
   * @param error - The Error object associated with the response
   */
  #errorBodyToWebResponse(body: JSONValue, error: Error): Response {
    let status: number = HttpStatusCodes.INTERNAL_SERVER_ERROR;

    if (isRecord(body)) {
      body.statusCode = body.statusCode ?? this.#getStatusCodeFromError(error);
      status = (body.statusCode as number) ?? status;
    }

    return new Response(JSON.stringify(body), {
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
   * Default error handler that returns a 500 Internal Server Error response.
   * In development mode, includes stack trace and error details.
   *
   * @param error - The error to handle
   * @returns A Response object with 500 status and error details
   */
  #defaultErrorHandler(error: Error): Response {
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

    const shared = this.shared as IStore;
    for (const [key, value] of router.shared.entries()) {
      shared.set(key, value);
    }

    return this;
  }
}

export { Router };
