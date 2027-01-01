import { Duplex, Readable } from 'node:stream';
import {
  isRecord,
  isRegExp,
  isString,
} from '@aws-lambda-powertools/commons/typeutils';
import type {
  ALBEvent,
  APIGatewayProxyEvent,
  APIGatewayProxyEventV2,
  StreamifyHandler,
} from 'aws-lambda';
import type {
  ClassifiedEvent,
  CompiledRoute,
  ExtendedAPIGatewayProxyResult,
  HandlerResponse,
  HttpMethod,
  HttpStatusCode,
  Middleware,
  Path,
  RequestContext,
  ResponseStream,
  ValidationResult,
} from '../types/http.js';
import type { ResolveOptions } from '../types/index.js';
import {
  COMPRESSION_ENCODING_TYPES,
  HttpStatusCodes,
  HttpVerbs,
  PARAM_PATTERN,
  SAFE_CHARS,
  UNSAFE_CHARS,
} from './constants.js';
import { handlerResultToWebResponse } from './converters.js';
import type { Router } from './Router.js';

export function getPathString(path: Path): string {
  return isString(path) ? path : path.source.replaceAll(String.raw`\/`, '/');
}

/**
 * Escapes the regex metacharacters in a string route, so its static text
 * matches literally once compiled. `:param` placeholders contain no
 * metacharacters, so they're left as they are.
 *
 * @param path - The string route to escape
 */
const escapeStaticText = (path: string): string =>
  path.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);

/**
 * Returns the regex source for a route: a `RegExp` route's source, or a string
 * route with its static text escaped.
 *
 * @param path - The route to convert
 */
const getRegexSource = (path: Path): string =>
  isString(path) ? escapeStaticText(path) : getPathString(path);

/**
 * Returns the combined flags of the `RegExp` routes given. `g` and `y` are
 * left out because they make `RegExp.exec()` stateful across requests.
 *
 * @param paths - The routes to read the flags from
 */
const getRouteFlags = (...paths: Path[]): string =>
  [...new Set(paths.flatMap((path) => (isRegExp(path) ? [...path.flags] : [])))]
    .filter((flag) => flag !== 'g' && flag !== 'y')
    .join('');

/**
 * Skips a `:` that opens a group in a regex, such as `(?:` or `(?i:`.
 */
const NOT_A_GROUP_OPENER = String.raw`(?<!\(\?[a-zA-Z-]*)`;

const REGEX_PARAM_PATTERN = new RegExp(
  `${NOT_A_GROUP_OPENER}${PARAM_PATTERN.source}`,
  'g'
);

const REGEX_PARAM_COLON_PATTERN = new RegExp(`${NOT_A_GROUP_OPENER}:`, 'g');

/**
 * Returns the pattern that finds the `:param` placeholders of a route. In a
 * `RegExp` route, the `:` of a group such as `(?:...)` isn't a placeholder.
 *
 * @param path - The route to find the placeholders in
 */
const getParamPattern = (path: Path): RegExp =>
  isRegExp(path) ? REGEX_PARAM_PATTERN : PARAM_PATTERN;

export function compilePath(path: Path): CompiledRoute {
  const paramNames: string[] = [];

  const pathString = getRegexSource(path);
  const regexPattern = pathString.replace(
    getParamPattern(path),
    (_match, paramName) => {
      paramNames.push(paramName);
      return String.raw`(?<${paramName}>[${SAFE_CHARS}${UNSAFE_CHARS}\w]+)`;
    }
  );

  const finalPattern = `^(?:${regexPattern})$`;

  return {
    path,
    regex: new RegExp(finalPattern, getRouteFlags(path)),
    paramNames,
    isDynamic: paramNames.length > 0,
  };
}

export function validatePathPattern(path: Path): ValidationResult {
  const issues: string[] = [];

  const pathString = getPathString(path);
  const matches = [...pathString.matchAll(getParamPattern(path))];
  const colons =
    pathString.match(isRegExp(path) ? REGEX_PARAM_COLON_PATTERN : /:/g)
      ?.length ?? 0;
  if (colons > 0) {
    if (matches.length !== colons) {
      issues.push('Malformed parameter syntax. Use :paramName format.');
    }

    const paramNames = matches.map((match) => match[1]);
    const duplicates = paramNames.filter(
      (param, index) => paramNames.indexOf(param) !== index
    );
    if (duplicates.length > 0) {
      issues.push(`Duplicate parameter names: ${duplicates.join(', ')}`);
    }
  }

  return {
    isValid: issues.length === 0,
    issues,
  };
}

/**
 * Type guard to check if the provided event is an API Gateway Proxy V1 event.
 *
 * We use this function to ensure that the event is an object and has the
 * required properties without adding a dependency.
 *
 * @param event - The incoming event to check
 */
export const isAPIGatewayProxyEventV1 = (
  event: unknown
): event is APIGatewayProxyEvent => {
  if (!isRecord(event)) return false;
  return (
    isString(event.httpMethod) &&
    isString(event.path) &&
    isString(event.resource) &&
    (event.headers == null || isRecord(event.headers)) &&
    (event.multiValueHeaders == null || isRecord(event.multiValueHeaders)) &&
    isRecord(event.requestContext) &&
    typeof event.isBase64Encoded === 'boolean' &&
    (event.body === null || isString(event.body)) &&
    (event.pathParameters === null || isRecord(event.pathParameters)) &&
    (event.queryStringParameters === null ||
      isRecord(event.queryStringParameters)) &&
    (event.multiValueQueryStringParameters === null ||
      isRecord(event.multiValueQueryStringParameters)) &&
    (event.stageVariables === null || isRecord(event.stageVariables))
  );
};

/**
 * Type guard to check if the provided event is an API Gateway Proxy V2 event.
 *
 * @param event - The incoming event to check
 */
export const isAPIGatewayProxyEventV2 = (
  event: unknown
): event is APIGatewayProxyEventV2 => {
  if (!isRecord(event)) return false;
  return (
    event.version === '2.0' &&
    isString(event.routeKey) &&
    isString(event.rawPath) &&
    isString(event.rawQueryString) &&
    isRecord(event.headers) &&
    isRecord(event.requestContext) &&
    typeof event.isBase64Encoded === 'boolean' &&
    (event.body === undefined || isString(event.body)) &&
    (event.pathParameters === undefined || isRecord(event.pathParameters)) &&
    (event.queryStringParameters === undefined ||
      isRecord(event.queryStringParameters)) &&
    (event.stageVariables === undefined || isRecord(event.stageVariables)) &&
    (event.cookies === undefined || Array.isArray(event.cookies))
  );
};

/**
 * Type guard to check if the provided event is an ALB event.
 *
 * @param event - The incoming event to check
 */
export const isALBEvent = (event: unknown): event is ALBEvent => {
  if (!isRecord(event)) return false;
  if (!isRecord(event.requestContext)) return false;
  return isRecord(event.requestContext.elb);
};

/**
 * Checks whether a string is an HTTP method supported by the router.
 *
 * @param method - The string to check, in uppercase
 */
export const isHttpMethod = (method: string): method is HttpMethod => {
  return Object.keys(HttpVerbs).includes(method);
};

export const isNodeReadableStream = (value: unknown): value is Readable => {
  return (
    value != null &&
    typeof value === 'object' &&
    (value instanceof Readable || value instanceof Duplex) &&
    'readable' in value &&
    'read' in value &&
    typeof value.read === 'function'
  );
};

export const isWebReadableStream = (
  value: unknown
): value is ReadableStream => {
  return (
    value != null &&
    typeof value === 'object' &&
    'getReader' in value &&
    typeof value.getReader === 'function'
  );
};

export const isBinaryResult = (
  value: unknown
): value is ArrayBuffer | Readable | ReadableStream => {
  return (
    value instanceof ArrayBuffer ||
    isNodeReadableStream(value) ||
    isWebReadableStream(value)
  );
};

const PROXY_RESULT_KEYS = new Set([
  'statusCode',
  'body',
  'headers',
  'multiValueHeaders',
  'isBase64Encoded',
  'cookies',
  'statusDescription',
]);

/**
 * Checks whether the provided result is an API Gateway Proxy result.
 *
 * We use this function to ensure that the result is an object and has the
 * required properties without adding a dependency.
 *
 * @param result - The result to check
 */
export const isExtendedAPIGatewayProxyResult = (
  result: unknown
): result is ExtendedAPIGatewayProxyResult => {
  if (!isRecord(result)) return false;
  const hasOnlyProxyResultKeys = Object.keys(result).every((k) =>
    PROXY_RESULT_KEYS.has(k)
  );
  const isValidBody =
    (result.body === undefined && hasOnlyProxyResultKeys) ||
    (result.body !== undefined &&
      typeof result.body !== 'function' &&
      typeof result.body !== 'symbol');
  return (
    typeof result.statusCode === 'number' &&
    isValidBody &&
    (result.headers === undefined || isRecord(result.headers)) &&
    (result.multiValueHeaders === undefined ||
      isRecord(result.multiValueHeaders)) &&
    (result.isBase64Encoded === undefined ||
      typeof result.isBase64Encoded === 'boolean')
  );
};

/**
 * Composes multiple middleware functions into a single middleware function.
 *
 * Middleware functions are executed in order, with each middleware having the ability
 * to call `next()` to proceed to the next middleware in the chain. The composed middleware
 * follows the onion model where middleware executes in order before `next()` and in
 * reverse order after `next()`.
 *
 * When a middleware returns a value(short-circuits), that result becomes the response
 * and the `res` object in the `RequestContext` is mutated with that result converted
 * to a Web Response preserving any existing headers while applying the status code
 * from the middleware result.
 *
 * @param middleware - Array of middleware functions to compose
 * @returns A single middleware function that executes all provided middleware in sequence
 *
 * @example
 * ```typescript
 * const middleware1: Middleware = async ({params, options, next}) => {
 *   console.log('middleware1 start');
 *   await next();
 *   console.log('middleware1 end');
 * };
 *
 * const middleware2: Middleware = async ({params, options, next}) => {
 *   console.log('middleware2 start');
 *   await next();
 *   console.log('middleware2 end');
 * };
 *
 * const composed: Middleware = composeMiddleware([middleware1, middleware2]);
 * // Execution order:
 * //   middleware1 start
 * //   -> middleware2 start
 * //   -> handler
 * //   -> middleware2 end
 * //   -> middleware1 end
 * ```
 */
export const composeMiddleware = (middleware: Middleware[]): Middleware => {
  return async ({ reqCtx, next }) => {
    let index = -1;
    let result: HandlerResponse | undefined;

    const dispatch = async (i: number): Promise<void> => {
      if (i <= index) throw new Error('next() called multiple times');
      index = i;

      if (i === middleware.length) {
        const nextResult = await next();
        if (nextResult !== undefined) {
          result = nextResult;
        }
        return;
      }

      const middlewareFn = middleware[i];
      let nextPromise: Promise<void> | null = null;
      let nextAwaited = false;
      const nextFn = async () => {
        nextPromise = dispatch(i + 1);
        const result = await nextPromise;
        nextAwaited = true;
        return result;
      };

      const middlewareResult = await middlewareFn({
        reqCtx,
        next: nextFn,
      });

      if (nextPromise && !nextAwaited && i < middleware.length - 1) {
        throw new Error(
          'Middleware called next() without awaiting. This may lead to unexpected behavior.'
        );
      }

      // middleware result takes precedence to allow short-circuiting
      if (middlewareResult !== undefined) {
        result = middlewareResult;
        applyHandlerResult(reqCtx, middlewareResult);
      }
    };

    await dispatch(0);
    return result;
  };
};

const DOT_SEGMENT_PATTERN = /^(?:\.|%2e){1,2}$/i;

/**
 * Checks whether a character is a C0 control or a space, which URL parsing
 * strips from the start and end of a URL.
 *
 * @param char - The character to check
 */
const isC0ControlOrSpace = (char: string | undefined): boolean =>
  char !== undefined && char <= ' ';

/**
 * Checks whether parsing the event's path as a URL would rewrite it, so the
 * path the router matches would differ from the path the upstream
 * integration matched, for example with an authorizer scoped to a path.
 *
 * URL parsing resolves `.` and `..` segments, including percent-encoded ones,
 * treats `\` as `/`, removes tabs and newlines, strips C0 controls and spaces
 * at the start and end, and ends the path at `?` or `#`. For API Gateway v1
 * and ALB events, whose path is resolved against a base URL, a leading `//`
 * also starts a new host. Paths that URL parsing only percent-encodes, such as
 * ones with spaces or non-ASCII characters, aren't rewritten.
 *
 * @param classified - The event and its integration
 */
export const isRewrittenEventPath = (classified: ClassifiedEvent): boolean => {
  const isV2 = classified.responseType === 'ApiGatewayV2';
  const path = isV2 ? classified.event.rawPath : classified.event.path;
  return (
    (!isV2 && path.startsWith('//')) ||
    /[\\\t\r\n?#]/.test(path) ||
    isC0ControlOrSpace(path.at(0)) ||
    isC0ControlOrSpace(path.at(-1)) ||
    path.split('/').some((segment) => DOT_SEGMENT_PATTERN.test(segment))
  );
};

/**
 * Strips trailing forward slashes from a path string in linear time.
 *
 * Implemented as a manual scan from the right rather than `replace(/\/+$/, '')`
 * to keep the cost linear on attacker-controlled request paths — a regex
 * approach can be coerced into pathological backtracking on inputs with long
 * runs of slashes.
 *
 * @param input - The path string to normalize
 * @returns The input with any trailing `/` characters removed; the original string is returned unchanged when no trailing slashes are present
 */
export const stripTrailingSlashes = (input: string): string => {
  let end = input.length;
  while (end > 0 && input[end - 1] === '/') end--;
  return end === input.length ? input : input.slice(0, end);
};

/**
 * Splits a regex source on each `|` outside any group or character class.
 *
 * @param source - The regex source to split
 */
const splitTopLevelAlternatives = (source: string): string[] => {
  const alternatives: string[] = [];
  let start = 0;
  let depth = 0;
  let inCharacterClass = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '\\') {
      index++;
    } else if (inCharacterClass) {
      inCharacterClass = char !== ']';
    } else if (char === '[') {
      inCharacterClass = true;
    } else if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth--;
    } else if (char === '|' && depth === 0) {
      alternatives.push(source.slice(start, index));
      start = index + 1;
    }
  }
  alternatives.push(source.slice(start));
  return alternatives;
};

/**
 * Removes the leading `^` of each top-level alternative of a regex source.
 *
 * When a regex is joined with a prefix, a `^` in the middle of the joined
 * pattern can never match. {@link compilePath | `compilePath`} anchors the
 * whole route, so the leading anchors aren't needed.
 *
 * @param source - The regex source to strip
 */
const stripLeadingAnchors = (source: string): string =>
  splitTopLevelAlternatives(source)
    .map((alternative) =>
      alternative.startsWith('^') ? alternative.slice(1) : alternative
    )
    .join('|');

/**
 * Wraps a regex source in a group when it has a top-level alternation.
 *
 * Sources without a top-level `|` are returned unchanged, so the path string
 * exposed via `reqCtx.route` stays the same for them.
 *
 * @param source - The regex source to wrap
 */
const groupTopLevelAlternation = (source: string): string =>
  splitTopLevelAlternatives(source).length > 1 ? `(?:${source})` : source;

/**
 * Resolves a prefixed path by combining the provided path and prefix.
 *
 * Trailing slashes on the prefix are stripped before joining, so a prefix of
 * `/api` and `/api/` produce the same result. When the resulting path would
 * end with a redundant `/` (e.g. path `/` under any prefix), the trailing
 * slash is collapsed so the route id is canonical (`/api`, not `/api/`).
 * Incoming request paths are normalized the same way at lookup time, so a
 * route registered with path `/` under prefix `/api` matches both `/api` and
 * `/api/`. A `/` prefix with a `/` path resolves to `/`.
 *
 * When joining regex sources, a prefix or path with a top-level alternation
 * (e.g. `/v1|/v2`) is wrapped in a group so the alternation stays scoped to
 * its own part of the path. A string prefix or path joined with a `RegExp`
 * has its static text escaped, so it still matches literally. The joined
 * `RegExp` keeps the flags of both. Leading `^` anchors are removed from both
 * sides, since the route is anchored as a whole when it's compiled; a
 * trailing `$` on the path is kept.
 *
 * Returns a `RegExp` if either argument is a `RegExp`; otherwise a
 * `/${string}` typed value.
 *
 * @param path - The path to resolve
 * @param prefix - The prefix to prepend to the path; trailing slashes are ignored
 */
export const resolvePrefixedPath = (path: Path, prefix?: Path): Path => {
  if (!prefix) return path;
  if (isRegExp(prefix) || isRegExp(path)) {
    const prefixStr = stripTrailingSlashes(
      stripLeadingAnchors(getRegexSource(prefix))
    );
    const pathStr = stripLeadingAnchors(getRegexSource(path));
    const sep = pathStr.startsWith('/') ? '' : '/';
    return new RegExp(
      `${groupTopLevelAlternation(prefixStr)}${sep}${groupTopLevelAlternation(pathStr)}`,
      getRouteFlags(prefix, path)
    );
  }
  const joined = `${stripTrailingSlashes(prefix)}${path}`;
  const resolved = joined.endsWith('/') ? joined.slice(0, -1) : joined;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: both `prefix` and `path` start with `/` in this branch, so the joined and trimmed result does too, but slicing a string loses the template literal type
  return (resolved || '/') as Path;
};

export const HttpResponseStream =
  globalThis.awslambda?.HttpResponseStream ??
  // biome-ignore lint/complexity/noStaticOnlyClass: This is how the Lambda RIC implements it
  class LocalHttpResponseStream {
    static from(
      underlyingStream: ResponseStream,
      prelude: Record<string, string>
    ): ResponseStream {
      underlyingStream.setContentType(
        "'application/vnd.awslambda.http-integration-response'"
      );

      // JSON.stringify is required. NULL byte is not allowed in metadataPrelude.
      const metadataPrelude = JSON.stringify(prelude);

      underlyingStream._onBeforeFirstWrite = (
        write: (data: Uint8Array | string) => void
      ) => {
        write(metadataPrelude);

        // Write 8 null bytes after the JSON prelude.
        write(new Uint8Array(8));
      };

      return underlyingStream;
    }
  };

/**
 * Determines whether a handler result must be base64 encoded.
 *
 * Binary results (`ArrayBuffer`, Node.js `Readable`, Web `ReadableStream`)
 * are always encoded, whether returned directly or as the `body` of a proxy
 * result. A proxy result with `isBase64Encoded: true` is honoured as-is; the
 * flag describes a string body that is already base64, binary bodies are
 * always treated as raw bytes.
 *
 * @param result - The value returned by the route handler
 */
export const getBase64EncodingFromResult = (result: HandlerResponse) => {
  if (isBinaryResult(result)) {
    return true;
  }
  if (isExtendedAPIGatewayProxyResult(result)) {
    return result.isBase64Encoded === true || isBinaryResult(result.body);
  }
  return false;
};

/**
 * Applies a handler, middleware, or error handler result to the request context.
 *
 * Replaces `reqCtx.res` with the result converted to a Web `Response`, keeping
 * the headers already present on the context, and marks the context as base64
 * encoded when the result is binary.
 *
 * @param reqCtx - The request context to update
 * @param result - The value returned by the handler
 * @param fallbackStatus - The status code to use when the result does not carry one
 */
export const applyHandlerResult = (
  reqCtx: Pick<RequestContext, 'res' | 'isBase64Encoded'>,
  result: HandlerResponse,
  fallbackStatus?: HttpStatusCode
): void => {
  if (getBase64EncodingFromResult(result)) {
    reqCtx.isBase64Encoded = true;
  }
  reqCtx.res = handlerResultToWebResponse(result, {
    statusCode: getStatusCode(result, fallbackStatus),
    resHeaders: reqCtx.res.headers,
  });
};

/**
 * Determines whether a `Content-Encoding` header value has any coding other than `identity`.
 *
 * The header is a list of case-insensitive codings, such as `gzip` or `br`.
 * Reference: https://www.rfc-editor.org/rfc/rfc9110#section-8.4
 *
 * @param contentEncoding - The header value.
 */
const isEncodedContent = (contentEncoding: string | null): boolean =>
  (contentEncoding ?? '').split(',').some((entry) => {
    const coding = entry.trim().toLowerCase();
    return coding !== '' && coding !== COMPRESSION_ENCODING_TYPES.IDENTITY;
  });

/**
 * Determines whether response headers identify binary or compressed content.
 *
 * @param headers - The response headers.
 */
export const getBase64EncodingFromHeaders = (headers: Headers): boolean => {
  if (isEncodedContent(headers.get('content-encoding'))) return true;

  const contentType = headers.get('content-type');
  /* v8 ignore else -- @preserve */
  if (contentType != null) {
    const type = contentType.split(';')[0].trim().toLowerCase();
    if (
      type.startsWith('image/') ||
      type.startsWith('audio/') ||
      type.startsWith('video/') ||
      [
        'application/pdf',
        'application/zip',
        'application/octet-stream',
      ].includes(type)
    ) {
      return true;
    }
  }

  return false;
};

/**
 * Determines whether a `Content-Type` header value is JSON, including RFC 6839
 * structured syntax suffixes such as `application/vnd.api+json`.
 * Reference: https://datatracker.ietf.org/doc/html/rfc6839#section-3.1
 *
 * Any parameters in the header value are ignored.
 *
 * @param contentType - The `Content-Type` header value to check.
 */
export const isJsonContentType = (
  contentType: string | null | undefined
): boolean => {
  if (!contentType) return false;
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type === 'application/json' || type.endsWith('+json');
};

export const getStatusCode = (
  result: HandlerResponse,
  fallback: HttpStatusCode = HttpStatusCodes.OK
): HttpStatusCode => {
  if (result instanceof Response) {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a `Response` carries any numeric status, while the public `HttpStatusCode` union only lists the status codes we document
    return result.status as HttpStatusCode;
  }
  if (isExtendedAPIGatewayProxyResult(result)) {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: an API Gateway result carries any numeric status, while the public `HttpStatusCode` union only lists the status codes we document
    return result.statusCode as HttpStatusCode;
  }
  return fallback;
};

const streamifyResponse =
  globalThis.awslambda?.streamifyResponse ??
  (<TEvent = unknown, TResult = void>(
    handler: StreamifyHandler<TEvent, TResult>
  ): StreamifyHandler<TEvent, TResult> => {
    return (async (event, responseStream, context) => {
      await handler(event, responseStream, context);

      /* v8 ignore next -- @preserve */
      const output: Buffer =
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the ambient `awslambda.HttpResponseStream` type has no `getBuffer`, which only the mock streams this local fallback runs against provide
        (responseStream as ResponseStream).getBuffer?.() ?? Buffer.from([]);
      const nullBytes = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0]);
      const separatorIndex = output.indexOf(nullBytes);

      const preludeBuffer = output.subarray(0, separatorIndex);
      const bodyBuffer = output.subarray(separatorIndex + 8);
      const prelude = JSON.parse(preludeBuffer.toString());

      return {
        body: bodyBuffer.toString(),
        headers: prelude.headers,
        statusCode: prelude.statusCode,
      };
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the ambient `StreamifyHandler` type leaves `TResult` open, so the assembled response object cannot be checked against it; it mirrors what the Lambda runtime returns
    }) as StreamifyHandler<TEvent, TResult>;
  });

/**
 * Wraps a Router instance to create a Lambda handler that uses response streaming.
 *
 * In Lambda runtime, uses `awslambda.streamifyResponse` to enable streaming responses.
 * In test/local environments, returns an unwrapped handler that works with mock streams.
 *
 * @param router - The Router instance to wrap
 * @param options - Optional configuration including scope for decorator binding
 * @returns A Lambda handler that streams responses
 *
 * @example
 * ```typescript
 * import { Router, streamify } from '@aws-lambda-powertools/event-handler/http';
 *
 * const app = new Router();
 * app.get('/test', () => ({ message: 'Hello' }));
 *
 * export const handler = streamify(app);
 * ```
 *
 * @example
 * ```typescript
 * // With scope for decorators
 * class Lambda {
 *   public scope = 'my-scope';
 *
 *   @app.get('/test')
 *   public getTest() {
 *     return { message: `${this.scope}: success` };
 *   }
 *
 *   public handler = streamify(app, { scope: this });
 * }
 * ```
 */
export const streamify = (
  router: Router,
  options?: ResolveOptions
): StreamifyHandler => {
  return streamifyResponse(async (event, responseStream, context) => {
    await router.resolveStream(event, context, {
      responseStream,
      scope: options?.scope,
    });
  });
};
