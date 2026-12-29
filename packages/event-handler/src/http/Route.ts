import type {
  Env,
  HandlerResponse,
  HttpMethod,
  Middleware,
  Path,
  ReqSchema,
  ResSchema,
  RouteHandler,
  TypedRouteHandler,
  ValidationConfig,
} from '../types/http.js';
import type { OpenAPIRouteOptions } from '../types/openapi.js';
import { InvalidRoutePathError } from './errors.js';

class Route<
  TReq extends ReqSchema = ReqSchema,
  TResBody extends HandlerResponse = HandlerResponse,
  TRes extends ResSchema = ResSchema,
> {
  readonly id: string;
  readonly method: HttpMethod;
  readonly path: Path;
  readonly handler: RouteHandler | TypedRouteHandler<Env, TReq, TResBody, TRes>;
  readonly middleware: Middleware[];
  /**
   * The validation configuration of the route, used to describe it in the OpenAPI document.
   */
  readonly validation?: ValidationConfig;
  /**
   * The OpenAPI metadata of the route.
   */
  readonly openapi?: OpenAPIRouteOptions;

  /**
   * Creates a route.
   *
   * @param method - The HTTP method of the route
   * @param path - The path of the route
   * @param handler - The function that handles the requests
   * @param middleware - The middleware applied to the route
   * @param {Object} metadata - The metadata used to describe the route in the OpenAPI document
   * @param {ValidationConfig} metadata.validation - The validation configuration of the route
   * @param {OpenAPIRouteOptions} metadata.openapi - The OpenAPI metadata of the route
   */
  constructor(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler | TypedRouteHandler<Env, TReq, TResBody, TRes>,
    middleware: Middleware[] = [],
    metadata: {
      validation?: ValidationConfig;
      openapi?: OpenAPIRouteOptions;
    } = {}
  ) {
    if (typeof path === 'string' && !path.startsWith('/')) {
      throw new InvalidRoutePathError(path);
    }
    this.id = `${method}:${path}`;
    this.method = method;
    this.path = path;
    this.handler = handler;
    this.middleware = middleware;
    this.validation = metadata.validation;
    this.openapi = metadata.openapi;
  }
}

export { Route };
