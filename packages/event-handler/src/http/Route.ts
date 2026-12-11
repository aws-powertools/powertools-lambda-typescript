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

class Route<
  TReq extends ReqSchema = ReqSchema,
  TResBody extends HandlerResponse = HandlerResponse,
  TRes extends ResSchema = ResSchema,
> {
  readonly id: string;
  readonly method: string;
  readonly path: Path;
  readonly handler: RouteHandler | TypedRouteHandler<Env, TReq, TResBody, TRes>;
  readonly middleware: Middleware[];
  /**
   * The validation configuration of the route, used to describe it in the OpenAPI schema.
   */
  readonly validation?: ValidationConfig;
  /**
   * The OpenAPI metadata of the route.
   */
  readonly openapi?: OpenAPIRouteOptions;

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
