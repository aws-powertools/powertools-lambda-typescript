import type { CorsOptions, Middleware } from '../../types/http.js';
import {
  DEFAULT_CORS_OPTIONS,
  HttpStatusCodes,
  HttpVerbs,
} from '../constants.js';
import { appendVaryHeader } from './commons.js';

/**
 * Creates a CORS middleware that adds appropriate CORS headers to responses
 * and handles OPTIONS preflight requests.
 *
 * When the allowed origin is the `*` wildcard, the response doesn't carry
 * `Access-Control-Allow-Credentials`, which browsers reject together with a wildcard
 * origin. Set `origin` to the origins you trust to allow credentials.
 *
 * A `*` in `allowMethods` or `allowHeaders` allows any method or header in a preflight
 * request, and is sent back as is for the browser to apply.
 *
 * When only specific origins are allowed, `Origin` is added to the `Vary` header of every
 * response, including those to requests without an allowed origin, so that caches don't
 * serve the response for one origin to another.
 *
 * @example
 * ```typescript
 * import { Router } from '@aws-lambda-powertools/event-handler/http';
 * import { cors } from '@aws-lambda-powertools/event-handler/http/middleware';
 *
 * const app = new Router();
 *
 * // Use default configuration
 * app.use(cors());
 *
 * // Custom configuration
 * app.use(cors({
 *   origin: 'https://example.com',
 *   allowMethods: ['GET', 'POST'],
 *   credentials: true,
 * }));
 *
 * // Dynamic origin with function
 * app.use(cors({
 *   origin: (origin, reqCtx) => {
 *     const allowedOrigins = ['https://app.com', 'https://admin.app.com'];
 *     return origin && allowedOrigins.includes(origin);
 *   }
 * }));
 * ```
 *
 * @param options - Configuration options for CORS
 * @param options.origin - The origin to allow requests from
 * @param options.allowMethods - The HTTP methods to allow
 * @param options.allowHeaders - The headers to allow
 * @param options.exposeHeaders - The headers to expose
 * @param options.credentials - Whether to allow credentials
 * @param options.maxAge - The maximum age for the preflight response
 */
export const cors = (options?: CorsOptions): Middleware => {
  const config = {
    ...DEFAULT_CORS_OPTIONS,
    ...options,
  };
  const allowedOrigins =
    typeof config.origin === 'string' ? [config.origin] : config.origin;
  const allowsWildcard = allowedOrigins.includes('*');
  const allowedMethods = config.allowMethods.map((method) =>
    method.toUpperCase()
  );
  const allowedHeaders = config.allowHeaders.map((header) =>
    header.toLowerCase()
  );

  const allowsAnyMethod = allowedMethods.includes('*');
  const allowsAnyHeader = allowedHeaders.includes('*');

  const isOriginAllowed = (
    requestOrigin: string | null
  ): requestOrigin is string => {
    return (
      requestOrigin !== null &&
      (allowsWildcard || allowedOrigins.includes(requestOrigin))
    );
  };

  const isValidPreflightRequest = (requestHeaders: Headers) => {
    const accessControlRequestMethod = requestHeaders
      .get('Access-Control-Request-Method')
      ?.toUpperCase();
    const accessControlRequestHeaders = requestHeaders
      .get('Access-Control-Request-Headers')
      ?.toLowerCase();
    return (
      accessControlRequestMethod !== undefined &&
      (allowsAnyMethod ||
        allowedMethods.includes(accessControlRequestMethod)) &&
      (!accessControlRequestHeaders ||
        allowsAnyHeader ||
        accessControlRequestHeaders
          .split(',')
          .every((header) => allowedHeaders.includes(header.trim())))
    );
  };

  const setCORSBaseHeaders = (
    requestOrigin: string,
    responseHeaders: Headers
  ) => {
    const resolvedOrigin = allowsWildcard ? '*' : requestOrigin;
    responseHeaders.set('access-control-allow-origin', resolvedOrigin);
    if (!allowsWildcard && config.credentials) {
      responseHeaders.set('access-control-allow-credentials', 'true');
    }
  };

  const setVaryHeader = (responseHeaders: Headers) => {
    if (!allowsWildcard) appendVaryHeader(responseHeaders, 'Origin');
  };

  return async ({ reqCtx, next }) => {
    const callNext = async () => {
      await next();
      setVaryHeader(reqCtx.res.headers);
    };

    setVaryHeader(reqCtx.res.headers);

    const requestOrigin = reqCtx.req.headers.get('Origin');
    if (!isOriginAllowed(requestOrigin)) {
      await callNext();
      return;
    }

    // Handle preflight OPTIONS request
    if (reqCtx.req.method === HttpVerbs.OPTIONS) {
      if (!isValidPreflightRequest(reqCtx.req.headers)) {
        await callNext();
        return;
      }
      setCORSBaseHeaders(requestOrigin, reqCtx.res.headers);
      /* v8 ignore else -- @preserve */
      if (config.maxAge !== undefined) {
        reqCtx.res.headers.set(
          'access-control-max-age',
          config.maxAge.toString()
        );
      }
      for (const method of allowedMethods) {
        reqCtx.res.headers.append('access-control-allow-methods', method);
      }
      for (const header of allowedHeaders) {
        reqCtx.res.headers.append('access-control-allow-headers', header);
      }
      return new Response(null, {
        status: HttpStatusCodes.NO_CONTENT,
        headers: reqCtx.res.headers,
      });
    }

    setCORSBaseHeaders(requestOrigin, reqCtx.res.headers);
    for (const header of config.exposeHeaders) {
      reqCtx.res.headers.append('access-control-expose-headers', header);
    }
    await callNext();
  };
};
