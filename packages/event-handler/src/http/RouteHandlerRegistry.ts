import type { GenericLogger } from '@aws-lambda-powertools/commons/types';
import { isRegExp } from '@aws-lambda-powertools/commons/typeutils';
import type {
  DynamicRoute,
  HandlerResponse,
  HttpMethod,
  HttpRouteHandlerOptions,
  Path,
  ReqSchema,
  ResSchema,
  RouteHandler,
  RouteRegistryOptions,
  ValidationResult,
} from '../types/http.js';
import { ParameterValidationError } from './errors.js';
import { Route } from './Route.js';
import {
  compilePath,
  getPathString,
  resolvePrefixedPath,
  validatePathPattern,
} from './utils.js';

class RouteHandlerRegistry {
  readonly #regexRoutes: Map<string, DynamicRoute> = new Map();
  readonly #staticRoutes: Map<string, Route> = new Map();
  readonly #dynamicRoutesSet: Set<string> = new Set();
  readonly #dynamicRoutes: DynamicRoute[] = [];
  #shouldSort = true;

  readonly #logger: Pick<GenericLogger, 'debug' | 'warn' | 'error'>;

  constructor(options: RouteRegistryOptions) {
    this.#logger = options.logger;
  }

  /**
   * Compares two dynamic routes to determine their specificity order.
   * Routes with fewer parameters and more path segments are considered more specific.
   * @param a - First dynamic route to compare
   * @param b - Second dynamic route to compare
   * @returns Negative if a is more specific, positive if b is more specific, 0 if equal
   */
  #compareRouteSpecificity(a: DynamicRoute, b: DynamicRoute): number {
    // Routes with fewer parameters are more specific
    const aParams = a.paramNames.length;
    const bParams = b.paramNames.length;

    if (aParams !== bParams) {
      return aParams - bParams;
    }

    // Routes with more path segments are more specific
    const aSegments = getPathString(a.path).split('/').length;
    const bSegments = getPathString(b.path).split('/').length;

    return bSegments - aSegments;
  }
  /**
   * Processes route parameters by URL-decoding their values.
   *
   * A value that isn't valid percent-encoding, such as `50%off`, can't be decoded,
   * so it's reported as a {@link ParameterValidationError | `ParameterValidationError`}.
   *
   * An optional named group of a regular expression path that isn't part of the match
   * has no value, so it's left out.
   *
   * @param params - Raw parameter values extracted from the route path
   * @returns Processed parameters with URL-decoded values
   * @throws {ParameterValidationError} When a value isn't valid percent-encoding
   */
  #processParams(
    params: Record<string, string | undefined>
  ): Record<string, string> {
    const entries: [string, string][] = [];
    const issues: string[] = [];

    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      try {
        entries.push([key, decodeURIComponent(value)]);
      } catch {
        issues.push(`Parameter '${key}' is not correctly percent-encoded`);
      }
    }

    if (issues.length > 0) {
      throw new ParameterValidationError(issues);
    }

    return Object.fromEntries(entries);
  }
  /**
   * Validates route parameters to ensure they are not empty or whitespace-only.
   * @param params - Parameters to validate
   * @returns Validation result with success status and any issues found
   */
  #validateParams(params: Record<string, string>): ValidationResult {
    const issues: string[] = [];

    for (const [key, value] of Object.entries(params)) {
      if (!value || value.trim() === '') {
        issues.push(`Parameter '${key}' cannot be empty`);
      }
    }

    return {
      isValid: issues.length === 0,
      issues,
    };
  }
  /**
   * Registers a route in the registry after validating its path pattern.
   *
   * The function decides whether to store the route in the static registry
   * (for exact paths like `/users`) or dynamic registry (for parameterized
   * paths like `/users/:id`) based on the compiled path analysis.
   *
   * @param route - The route to register
   */
  public register<
    TReq extends ReqSchema = ReqSchema,
    TResBody extends HandlerResponse = HandlerResponse,
    TRes extends ResSchema = ResSchema,
  >(route: Route<TReq, TResBody, TRes>): void {
    this.#shouldSort = true;
    const { isValid, issues } = validatePathPattern(route.path);
    if (!isValid) {
      for (const issue of issues) {
        this.#logger.warn(issue);
      }
      return;
    }

    const compiled = compilePath(route.path);

    if (isRegExp(route.path)) {
      if (this.#regexRoutes.has(route.id)) {
        this.#logger.warn(
          `Handler for method: ${route.method} and path: ${route.path} already exists. The previous handler will be replaced.`
        );
      }
      this.#regexRoutes.set(route.id, {
        ...route,
        ...compiled,
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the registry keeps routes under the widest schema types, and a route narrowed to `TReq`, `TResBody` and `TRes` cannot be assigned to it because handler parameters are contravariant
      } as DynamicRoute);
      return;
    }
    if (compiled.isDynamic) {
      const dynamicRoute = {
        ...route,
        ...compiled,
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the registry keeps routes under the widest schema types, and a route narrowed to `TReq`, `TResBody` and `TRes` cannot be assigned to it because handler parameters are contravariant
      } as DynamicRoute;
      if (this.#dynamicRoutesSet.has(route.id)) {
        this.#logger.warn(
          `Handler for method: ${route.method} and path: ${route.path} already exists. The previous handler will be replaced.`
        );
        // as dynamic routes are stored in an array, we can't rely on
        // overwriting a key in a map like with static routes so have
        // to manually manage overwriting them
        const i = this.#dynamicRoutes.findIndex(
          (oldRoute) => oldRoute.id === route.id
        );
        this.#dynamicRoutes[i] = dynamicRoute;
      } else {
        this.#dynamicRoutes.push(dynamicRoute);
        this.#dynamicRoutesSet.add(route.id);
      }
    } else {
      if (this.#staticRoutes.has(route.id)) {
        this.#logger.warn(
          `Handler for method: ${route.method} and path: ${route.path} already exists. The previous handler will be replaced.`
        );
      }
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the registry keeps routes under the widest schema types, and a route narrowed to `TReq`, `TResBody` and `TRes` cannot be assigned to it because handler parameters are contravariant
      this.#staticRoutes.set(route.id, route as Route);
    }
  }
  /**
   * Resolves a route handler for the given HTTP method and path.
   *
   * Static routes are checked first for exact matches. Dynamic routes are then
   * checked in order of specificity (fewer parameters and more segments first).
   * If no handler is found, it returns `null`.
   *
   * Examples of specificity (given registered routes `/users/:id` and `/users/:id/posts/:postId`):
   * - For path `'/users/123/posts/456'`:
   *   - `/users/:id` matches but has fewer segments (2 vs 4)
   *   - `/users/:id/posts/:postId` matches and is more specific -> **selected**
   * - For path `'/users/123'`:
   *   - `/users/:id` matches exactly -> **selected**
   *   - `/users/:id/posts/:postId` doesn't match (too many segments)
   *
   * @param method - The HTTP method to match
   * @param path - The path to match
   * @returns Route handler options or null if no match found
   */
  public resolve(
    method: HttpMethod,
    path: Path
  ): HttpRouteHandlerOptions | null {
    if (this.#shouldSort) {
      this.#dynamicRoutes.sort(this.#compareRouteSpecificity);
      this.#shouldSort = false;
    }
    const routeId = `${method}:${path}`;

    const staticRoute = this.#staticRoutes.get(routeId);
    if (staticRoute != null) {
      return {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: a stored route may carry a handler typed with validation schemas, which the untyped `RouteHandler` the resolver returns cannot represent because handler parameters are contravariant
        handler: staticRoute.handler as RouteHandler,
        route: `${method} ${getPathString(staticRoute.path)}`,
        rawParams: {},
        params: {},
        middleware: staticRoute.middleware,
      };
    }

    const routes = [...this.#dynamicRoutes, ...this.#regexRoutes.values()];
    for (const route of routes) {
      const result = this.#processRoute(route, method, path);
      if (result) return result;
    }

    return null;
  }

  /**
   * Merges another {@link RouteHandlerRegistry | `RouteHandlerRegistry`} instance into the current instance.
   * It takes the static and dynamic routes from the provided registry and adds them to the current registry.
   *
   * Routes from the included router are added to the current router's registry. If a route with the same method and path already exists, the included router's route takes precedence.
   *
   * @param routeHandlerRegistry - The registry instance to merge with the current instance
   * @param options - Configuration options for merging the router
   * @param options.prefix - An optional prefix to be added to the paths defined in the router
   */
  public merge(
    routeHandlerRegistry: RouteHandlerRegistry,
    options?: { prefix: Path }
  ): void {
    for (const route of routeHandlerRegistry.getRoutes()) {
      this.register(
        new Route(
          route.method,
          resolvePrefixedPath(route.path, options?.prefix),
          route.handler,
          route.middleware,
          { validation: route.validation, openapi: route.openapi }
        )
      );
    }
  }

  /**
   * Returns every registered route: static routes first, then dynamic routes, then regex routes.
   */
  public getRoutes(): Route[] {
    return [
      ...this.#staticRoutes.values(),
      ...this.#dynamicRoutes,
      ...this.#regexRoutes.values(),
    ];
  }

  #processRoute(route: DynamicRoute, method: HttpMethod, path: Path) {
    if (route.method !== method) return;

    const match = route.regex.exec(getPathString(path));
    if (!match) return;

    const params = match.groups || {};
    const processedParams = this.#processParams(params);
    const validation = this.#validateParams(processedParams);

    if (!validation.isValid) {
      throw new ParameterValidationError(validation.issues);
    }

    return {
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: a stored route may carry a handler typed with validation schemas, which the untyped `RouteHandler` the resolver returns cannot represent because handler parameters are contravariant
      handler: route.handler as RouteHandler,
      route: `${method} ${getPathString(route.path)}`,
      params: processedParams,
      rawParams: params,
      middleware: route.middleware,
    };
  }
}

export { RouteHandlerRegistry };
