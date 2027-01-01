import { Readable } from 'node:stream';
import type {
  ALBEvent,
  ALBResult,
  APIGatewayProxyEvent,
  APIGatewayProxyEventV2,
  APIGatewayProxyResult,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import type { BodyInit } from 'undici-types';
import type {
  ClassifiedEvent,
  ExtendedAPIGatewayProxyResult,
  ExtendedAPIGatewayProxyResultBody,
  HandlerResponse,
  HttpMethod,
  HttpStatusCode,
  ResponseType,
  ResponseTypeMap,
  V1Headers,
  WebRequestEvent,
  WebResponseToProxyResultOptions,
} from '../types/http.js';
import {
  HttpStatusCodes,
  HttpStatusText,
  HttpVerbs,
  MULTI_VALUE_HEADERS_ALLOWLIST,
  SET_COOKIE_SEPARATOR_REGEX,
} from './constants.js';
import { InvalidEventError, InvalidHttpMethodError } from './errors.js';
import type { Router } from './Router.js';
import {
  isALBEvent,
  isAPIGatewayProxyEventV1,
  isAPIGatewayProxyEventV2,
  isBinaryResult,
  isExtendedAPIGatewayProxyResult,
  isHttpMethod,
  isNodeReadableStream,
  isWebReadableStream,
} from './utils.js';

/**
 * Identifies the integration and retains its narrowed event.
 *
 * @param event - The incoming Lambda event
 * @internal
 */
const classifyEvent = (event: unknown): ClassifiedEvent => {
  if (isAPIGatewayProxyEventV2(event)) {
    return { responseType: 'ApiGatewayV2', event };
  }
  if (isALBEvent(event)) {
    return { responseType: 'ALB', event };
  }
  if (isAPIGatewayProxyEventV1(event)) {
    return { responseType: 'ApiGatewayV1', event };
  }
  throw new InvalidEventError();
};

/**
 * Uppercases the event's HTTP method and rejects unsupported methods.
 *
 * @param classified - The event and its integration
 */
const normalizeHttpMethod = (classified: ClassifiedEvent): HttpMethod => {
  const rawMethod =
    classified.responseType === 'ApiGatewayV2'
      ? classified.event.requestContext.http.method
      : classified.event.httpMethod;
  const method = rawMethod.toUpperCase();
  if (!isHttpMethod(method)) {
    throw new InvalidHttpMethodError(method);
  }
  return method;
};

/**
 * Preserves text bodies and decodes base64 bodies into bytes.
 *
 * GET and HEAD requests are not allowed to carry a body when constructing a
 * Web API {@link Request | `Request`}, so any body present on the event is ignored for those methods.
 *
 * @param body - The raw body from the API Gateway event
 * @param isBase64Encoded - Whether the body is base64 encoded
 * @param httpMethod - The HTTP method of the request
 */
const createBody = (
  body: string | null,
  isBase64Encoded: boolean,
  httpMethod: HttpMethod
): string | Uint8Array | null => {
  if (httpMethod === HttpVerbs.GET || httpMethod === HttpVerbs.HEAD) {
    return null;
  }

  if (body === null) return null;

  if (!isBase64Encoded) {
    return body;
  }
  return Buffer.from(body, 'base64');
};

/**
 * Normalizes single-value headers, multi-value headers, and cookies.
 *
 * @param classified - The event and its integration
 */
const createHeaders = (classified: ClassifiedEvent): Headers => {
  const headers = new Headers();

  if (classified.responseType === 'ApiGatewayV2') {
    for (const [name, value] of Object.entries(classified.event.headers)) {
      if (value !== undefined) headers.set(name, value);
    }
    const { cookies } = classified.event;
    if (Array.isArray(cookies)) {
      headers.set('Cookie', cookies.join('; '));
    }
    return headers;
  }

  const multiValueHeaders = classified.event.multiValueHeaders ?? {};
  const multiValueHeaderNames = new Set<string>();
  for (const [name, values] of Object.entries(multiValueHeaders)) {
    if (Array.isArray(values) && values.length > 0) {
      multiValueHeaderNames.add(name.toLowerCase());
    }
  }

  for (const [name, value] of Object.entries(classified.event.headers ?? {})) {
    if (value !== undefined && !multiValueHeaderNames.has(name.toLowerCase())) {
      headers.set(name, value);
    }
  }

  for (const [name, values] of Object.entries(multiValueHeaders)) {
    for (const value of values ?? []) {
      headers.append(name, value);
    }
  }

  return headers;
};

/**
 * Populates URL search parameters from single and multi-value query string parameters.
 *
 * A parameter whose multi-value entry is empty keeps the value from the single-value
 * parameters, which is the only one the event carries for it.
 *
 * @param url - The URL object to populate
 * @param event - The API Gateway v1 or ALB event
 */
const populateV1QueryParams = (
  url: URL,
  event: APIGatewayProxyEvent | ALBEvent
): void => {
  for (const [name, value] of Object.entries(
    event.queryStringParameters ?? {}
  )) {
    if (
      value != null &&
      !event.multiValueQueryStringParameters?.[name]?.length
    ) {
      url.searchParams.append(name, value);
    }
  }

  for (const [name, values] of Object.entries(
    event.multiValueQueryStringParameters ?? {}
  )) {
    for (const value of values ?? []) {
      url.searchParams.append(name, value);
    }
  }
};

/**
 * Populates a URL query from the encoded parameters supplied by ALB.
 *
 * @param url - The URL object to populate
 * @param event - The structured event whose parameters retain their URL encoding
 */
const populateALBQueryParams = (
  url: URL,
  event: APIGatewayProxyEvent | ALBEvent
): void => {
  const queryParameters: string[] = [];

  for (const [name, value] of Object.entries(
    event.queryStringParameters ?? {}
  )) {
    if (
      value != null &&
      !event.multiValueQueryStringParameters?.[name]?.length
    ) {
      queryParameters.push(`${name}=${value}`);
    }
  }

  for (const [name, values] of Object.entries(
    event.multiValueQueryStringParameters ?? {}
  )) {
    for (const value of values ?? []) {
      queryParameters.push(`${name}=${value}`);
    }
  }

  url.search = queryParameters.join('&');
};

/**
 * Builds a URL from the structured path and query fields used by v1 and ALB.
 *
 * @param event - The API Gateway v1 or ALB event
 * @param headers - The normalized request headers
 * @param fallbackHostname - The hostname to use when the Host header is absent
 * @param queryParametersAreEncoded - Whether the event query parameters retain their URL encoding
 */
const createStructuredUrl = (
  event: APIGatewayProxyEvent | ALBEvent,
  headers: Headers,
  fallbackHostname: string | undefined,
  queryParametersAreEncoded = false
): URL => {
  const hostname = headers.get('Host') ?? fallbackHostname;
  const protocol = headers.get('X-Forwarded-Proto') ?? 'https';

  const url = new URL(event.path, `${protocol}://${hostname}/`);
  if (queryParametersAreEncoded) {
    populateALBQueryParams(url, event);
  } else {
    populateV1QueryParams(url, event);
  }
  return url;
};

/**
 * Builds a Web URL using the integration's path and query representation.
 *
 * @param classified - The event and its integration
 * @param headers - The normalized request headers
 */
const createUrl = (classified: ClassifiedEvent, headers: Headers): URL => {
  switch (classified.responseType) {
    case 'ApiGatewayV1':
      return createStructuredUrl(
        classified.event,
        headers,
        classified.event.requestContext.domainName
      );
    case 'ApiGatewayV2': {
      const { event } = classified;
      const hostname = headers.get('Host') ?? event.requestContext.domainName;
      const protocol = headers.get('X-Forwarded-Proto') ?? 'https';
      const url = `${protocol}://${hostname}${event.rawPath}`;
      return new URL(
        event.rawQueryString ? `${url}?${event.rawQueryString}` : url
      );
    }
    case 'ALB':
      return createStructuredUrl(classified.event, headers, 'localhost', true);
  }
};

/**
 * Constructs a Web Request from an already-classified event.
 *
 * @param classified - The event and its integration
 * @internal
 */
const classifiedEventToWebRequest = (classified: ClassifiedEvent): Request => {
  const method = normalizeHttpMethod(classified);
  const headers = createHeaders(classified);
  const url = createUrl(classified, headers);
  return new Request(url, {
    method,
    headers,
    body: createBody(
      classified.event.body ?? null,
      classified.event.isBase64Encoded,
      method
    ),
  });
};

/**
 * Converts an API Gateway proxy event (V1 or V2) or ALB event to a Web API Request object.
 * Automatically detects the integration and normalizes its request fields.
 *
 * @deprecated This converter is an implementation detail and will be removed in a future major version. Access `reqCtx.req` in {@link Router | `Router`} handlers or middleware instead.
 * @param event - The API Gateway proxy event (V1 or V2) or ALB event
 */
const proxyEventToWebRequest = (
  event: APIGatewayProxyEvent | APIGatewayProxyEventV2 | ALBEvent
): Request => {
  return classifiedEventToWebRequest(classifyEvent(event));
};

/**
 * Gets the cookies from Web API Headers, one per `Set-Cookie` value.
 *
 * A value that joins several cookies with commas is split where a comma starts another cookie,
 * while the comma in an `Expires` date stays part of its cookie.
 *
 * @param webHeaders - The Web API Headers object
 */
const getSetCookies = (webHeaders: Headers): string[] =>
  webHeaders
    .getSetCookie()
    .flatMap((value) => value.split(SET_COOKIE_SEPARATOR_REGEX));

/**
 * Builds the event-shaped view of a Web Request exposed as `reqCtx.event`
 * when a request is routed with {@link Router.resolveRequest | `resolveRequest()`}.
 *
 * Repeated query string parameters are joined with `,`, like in API Gateway
 * HTTP API events.
 *
 * @param req - The Web Request
 * @internal
 */
const webRequestToEvent = (req: Request): WebRequestEvent => {
  const headers: Record<string, string> = {};
  for (const [name, value] of req.headers) {
    headers[name] = value;
  }

  let queryStringParameters: Record<string, string> | undefined;
  for (const [name, value] of new URL(req.url).searchParams) {
    queryStringParameters ??= {};
    queryStringParameters[name] = Object.hasOwn(queryStringParameters, name)
      ? `${queryStringParameters[name]},${value}`
      : value;
  }

  return {
    headers,
    queryStringParameters,
    body: undefined,
    isBase64Encoded: false,
    requestContext: {},
  };
};

/**
 * The values of each header a handler result gave more than one value for, kept
 * apart because Web `Headers` join the values of a repeated header into one
 * comma-separated value.
 *
 * `Set-Cookie` is not recorded here: Web `Headers` keep its values apart already.
 */
const multiValueResponseHeaders = new WeakMap<
  Response,
  Record<string, string[]>
>();

/**
 * Gets the values recorded for a header, when the response still carries them.
 *
 * The values are recorded before they reach the `Headers`, which trims and joins
 * them, so they're used only while the header still holds their joined form, and
 * dropped once something else replaced the header.
 *
 * @param multiValues - The values of each header the handler result gave more than one value for
 * @param headerName - The lowercase name of the header to look up
 * @param headerValue - The value the response carries for the header
 */
const getRecordedValues = (
  multiValues: Record<string, string[]> | undefined,
  headerName: string,
  headerValue: string
): string[] | undefined => {
  const recordedValues = multiValues?.[headerName];
  if (recordedValues === undefined) return undefined;
  const joinedValues = recordedValues.map((value) => value.trim()).join(', ');
  return joinedValues === headerValue ? recordedValues : undefined;
};

/**
 * Converts Web API Headers to API Gateway V1 headers format.
 * Splits multi-value headers by comma or semicolon and organizes them into separate objects.
 *
 * A header the handler result gave more than one value for keeps its values apart, as
 * recorded in `multiValues`, as long as the response still carries them unchanged.
 *
 * @param webHeaders - The Web API Headers object
 * @param multiValues - The values of each header the handler result gave more than one value for
 * @returns Object containing headers and multiValueHeaders
 */
const webHeadersToApiGatewayV1Headers = (
  webHeaders: Headers,
  multiValues?: Record<string, string[]>
) => {
  const headers: Record<string, string> = {};
  const multiValueHeaders: Record<string, Array<string>> = {};

  const allCookies = getSetCookies(webHeaders);

  if (allCookies.length > 1) {
    multiValueHeaders['set-cookie'] = allCookies;
  } else if (allCookies.length === 1) {
    headers['set-cookie'] = allCookies[0];
  }

  for (const [key, value] of webHeaders.entries()) {
    if (key.toLowerCase() === 'set-cookie') {
      continue;
    }

    const lowerKey = key.toLowerCase();

    const recordedValues = getRecordedValues(multiValues, lowerKey, value);
    if (recordedValues !== undefined) {
      multiValueHeaders[key] = recordedValues;
      continue;
    }

    // Only split on comma if the header is an allowed multi-value header or starts with access-control-
    if (
      MULTI_VALUE_HEADERS_ALLOWLIST.has(lowerKey) ||
      lowerKey.startsWith('access-control-')
    ) {
      const values = value.split(',').map((v) => v.trimStart());

      if (values.length > 1) {
        multiValueHeaders[key] = values;
      } else {
        headers[key] = value;
      }
    } else {
      headers[key] = value;
    }
  }

  return {
    headers,
    multiValueHeaders,
  };
};

/**
 * Converts Web API Headers to API Gateway V2 and streaming metadata.
 *
 * @param webHeaders - The Web API Headers object
 */
const webHeadersToApiGatewayV2Headers = (webHeaders: Headers) => {
  const headers: Record<string, string> = {};
  const cookies = webHeaders.getSetCookie();

  for (const [key, value] of webHeaders.entries()) {
    if (key !== 'set-cookie') {
      headers[key] = value;
    }
  }

  return { headers, ...(cookies.length > 0 ? { cookies } : {}) };
};

const webHeadersToApiGatewayHeaders = <T extends ResponseType>(
  webHeaders: Headers,
  responseType: T
): T extends 'ApiGatewayV1'
  ? V1Headers
  : { headers: Record<string, string>; cookies?: string[] } => {
  if (responseType === 'ApiGatewayV1') {
    return webHeadersToApiGatewayV1Headers(webHeaders);
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: narrowing `responseType` away from `ApiGatewayV1` doesn't tell TypeScript which branch of the conditional return type applies, and this branch returns exactly the V2 shape
  return webHeadersToApiGatewayV2Headers(webHeaders) as T extends 'ApiGatewayV1'
    ? V1Headers
    : { headers: Record<string, string>; cookies?: string[] };
};

const responseBodyToBase64 = async (response: Response) => {
  const buffer = await response.arrayBuffer();
  return Buffer.from(buffer).toString('base64');
};

/**
 * Converts a Web API Response object to an API Gateway V1 proxy result.
 *
 * @param response - The Web API Response object
 * @param isBase64Encoded - Whether the response body should be base64 encoded (e.g., for binary or compressed content)
 * @returns An API Gateway V1 proxy result
 */
const webResponseToProxyResultV1 = async (
  response: Response,
  isBase64Encoded?: boolean
): Promise<APIGatewayProxyResult> => {
  const { headers, multiValueHeaders } = webHeadersToApiGatewayV1Headers(
    response.headers,
    multiValueResponseHeaders.get(response)
  );

  const body = isBase64Encoded
    ? await responseBodyToBase64(response)
    : await response.text();

  const result: APIGatewayProxyResult = {
    statusCode: response.status,
    headers,
    body,
    isBase64Encoded,
  };

  if (Object.keys(multiValueHeaders).length > 0) {
    result.multiValueHeaders = multiValueHeaders;
  }

  return result;
};

/**
 * Converts a Web API Response object to an API Gateway V2 proxy result.
 *
 * @param response - The Web API Response object
 * @param isBase64Encoded - Whether the response body should be base64 encoded (e.g., for binary or compressed content)
 * @returns An API Gateway V2 proxy result
 */
const webResponseToProxyResultV2 = async (
  response: Response,
  isBase64Encoded?: boolean
): Promise<APIGatewayProxyStructuredResultV2> => {
  const headers: Record<string, string> = {};

  for (const [key, value] of response.headers.entries()) {
    if (key !== 'set-cookie') {
      headers[key] = value;
    }
  }
  const cookies = getSetCookies(response.headers);

  const body = isBase64Encoded
    ? await responseBodyToBase64(response)
    : await response.text();

  const result: APIGatewayProxyStructuredResultV2 = {
    statusCode: response.status,
    headers,
    body,
    isBase64Encoded,
  };

  if (cookies.length > 0) {
    result.cookies = cookies;
  }

  return result;
};

/**
 * Converts Web API Headers to the ALB field that the target group reads.
 *
 * ALB reads only `multiValueHeaders` when the target group has multi-value headers enabled,
 * and only `headers` otherwise, so every header goes in that one field with its value unchanged.
 * A header the handler result gave more than one value for keeps its values apart in
 * `multiValueHeaders`, as recorded in `multiValues`.
 * Without multi-value headers ALB can return a single cookie only, so more than one cookie is
 * kept in `multiValueHeaders` as before.
 *
 * @param webHeaders - The Web API Headers object
 * @param multiValueHeaders - Whether the target group has multi-value headers enabled
 * @param multiValues - The values of each header the handler result gave more than one value for
 */
const webHeadersToALBHeaders = (
  webHeaders: Headers,
  multiValueHeaders: boolean,
  multiValues?: Record<string, string[]>
): Pick<ALBResult, 'headers' | 'multiValueHeaders'> => {
  const cookies = getSetCookies(webHeaders);

  if (multiValueHeaders) {
    const values: Record<string, Array<string>> = {};
    for (const [key, value] of webHeaders.entries()) {
      if (key !== 'set-cookie') {
        values[key] = getRecordedValues(multiValues, key, value) ?? [value];
      }
    }
    if (cookies.length > 0) {
      values['set-cookie'] = cookies;
    }
    return { multiValueHeaders: values };
  }

  const headers: Record<string, string> = {};
  for (const [key, value] of webHeaders.entries()) {
    if (key !== 'set-cookie') {
      headers[key] = value;
    }
  }
  if (cookies.length === 1) {
    headers['set-cookie'] = cookies[0];
  } else if (cookies.length > 1) {
    return { headers, multiValueHeaders: { 'set-cookie': cookies } };
  }
  return { headers };
};

/**
 * Converts Web API Headers to ALB fields by splitting them as for API Gateway REST.
 *
 * Kept for callers of {@link webResponseToProxyResult | `webResponseToProxyResult`} that don't
 * say whether the target group has multi-value headers enabled.
 *
 * @param webHeaders - The Web API Headers object
 * @param multiValues - The values of each header the handler result gave more than one value for
 */
const webHeadersToSplitALBHeaders = (
  webHeaders: Headers,
  multiValues?: Record<string, string[]>
): Pick<ALBResult, 'headers' | 'multiValueHeaders'> => {
  const { headers, multiValueHeaders } = webHeadersToApiGatewayV1Headers(
    webHeaders,
    multiValues
  );
  return Object.keys(multiValueHeaders).length > 0
    ? { headers, multiValueHeaders }
    : { headers };
};

/**
 * Converts a Web API Response object to an ALB result.
 *
 * @param response - The Web API Response object
 * @param isBase64Encoded - Whether the response body should be base64 encoded (e.g., for binary or compressed content)
 * @param multiValueHeaders - Whether the target group has multi-value headers enabled; when omitted, headers are split as for API Gateway REST
 * @returns An ALB result
 */
const webResponseToALBResult = async (
  response: Response,
  isBase64Encoded?: boolean,
  multiValueHeaders?: boolean
): Promise<ALBResult> => {
  const multiValues = multiValueResponseHeaders.get(response);
  const albHeaders =
    multiValueHeaders === undefined
      ? webHeadersToSplitALBHeaders(response.headers, multiValues)
      : webHeadersToALBHeaders(
          response.headers,
          multiValueHeaders,
          multiValues
        );

  const body = isBase64Encoded
    ? await responseBodyToBase64(response)
    : await response.text();

  const statusText = response.statusText || HttpStatusText[response.status];

  return {
    statusCode: response.status,
    statusDescription: `${response.status} ${statusText}`,
    ...albHeaders,
    body,
    isBase64Encoded,
  };
};

/**
 * Converts a Web API Response object to the result that the integration expects.
 *
 * @param response - The Web API Response object
 * @param responseType - The type of result to return: `ApiGatewayV1`, `ApiGatewayV2`, or `ALB`
 * @param options - Options for encoding the body and, for ALB, formatting the headers
 */
const webResponseToProxyResult = <T extends ResponseType>(
  response: Response,
  responseType: T,
  options?: WebResponseToProxyResultOptions
): Promise<ResponseTypeMap[T]> => {
  const isBase64Encoded = options?.isBase64Encoded ?? false;
  if (responseType === 'ApiGatewayV1') {
    return webResponseToProxyResultV1(response, isBase64Encoded);
  }
  if (responseType === 'ALB') {
    const albResult = webResponseToALBResult(
      response,
      isBase64Encoded,
      options?.multiValueHeaders
    );
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: TypeScript doesn't resolve `ResponseTypeMap[T]` from the narrowed `responseType`, and `ResponseTypeMap['ALB']` is exactly what this branch returns
    return albResult as Promise<ResponseTypeMap[T]>;
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: TypeScript doesn't resolve `ResponseTypeMap[T]` from the narrowed `responseType`, and `ResponseTypeMap['ApiGatewayV2']` is exactly what this branch returns
  return webResponseToProxyResultV2(response, isBase64Encoded) as Promise<
    ResponseTypeMap[T]
  >;
};

/**
 * Adds headers from an ExtendedAPIGatewayProxyResult to a Headers object.
 *
 * Reports the values of each header the result gave more than one value for, so that
 * they can be kept apart once the response is converted back to a proxy result.
 *
 * A content type in `multiValueHeaders` replaces the one already set, such as the JSON
 * default, because a response can only have one.
 *
 * @param headers - The Headers object to mutate
 * @param response - The response containing headers to add
 * @remarks This function mutates the headers object by adding entries from
 * response.headers, response.multiValueHeaders, and response.cookies
 */
function addProxyEventHeaders(
  headers: Headers,
  response: ExtendedAPIGatewayProxyResult
): Record<string, string[]> {
  for (const [key, value] of Object.entries(response.headers ?? {})) {
    /* v8 ignore else -- @preserve */
    if (value != null) {
      headers.set(key, String(value));
    }
  }

  const multiValues: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(
    response.multiValueHeaders ?? {}
  )) {
    if (key.toLowerCase() === 'content-type' && values?.length) {
      headers.delete(key);
    }
    const addedValues: string[] = [];
    for (const value of values ?? []) {
      headers.append(key, String(value));
      addedValues.push(String(value));
    }
    if (addedValues.length > 1) {
      multiValues[key.toLowerCase()] = addedValues;
    }
  }

  if (response.cookies && response.cookies.length > 0) {
    for (const cookie of response.cookies) {
      headers.append('Set-Cookie', cookie);
    }
  }

  return multiValues;
}

/**
 * Responses built from a handler result whose body is a stream, a Node.js
 * `Readable` or a Web `ReadableStream`, so that middleware can tell them apart
 * from responses whose body is already complete.
 */
const streamedResponses = new WeakSet<Response>();

/**
 * Whether the response was built from a handler result whose body is a
 * stream.
 *
 * A `Response` that the handler builds around a stream itself can't be told
 * apart from any other `Response`, so it isn't reported as streamed.
 *
 * @param response - The response to check
 */
const isStreamedResponse = (response: Response): boolean =>
  streamedResponses.has(response);

/**
 * Converts a handler response to a Web API Response object.
 * Handles APIGatewayProxyResult, Response objects, and plain objects.
 *
 * @param response - The handler response (APIGatewayProxyResult, Response, or plain object)
 * @param options - Optional configuration with statusCode and resHeaders
 * @returns A Web API Response object
 */
const handlerResultToWebResponse = (
  response: HandlerResponse,
  options?: { statusCode?: HttpStatusCode; resHeaders?: Headers }
): Response => {
  const statusCode = options?.statusCode ?? HttpStatusCodes.OK;
  const resHeaders = options?.resHeaders;
  if (response instanceof Response) {
    if (resHeaders === undefined) return response;
    const headers = new Headers(resHeaders);
    for (const [key, value] of response.headers.entries()) {
      if (key === 'set-cookie') {
        headers.append(key, value);
      } else {
        headers.set(key, value);
      }
    }
    const merged = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    if (streamedResponses.has(response)) streamedResponses.add(merged);
    const multiValues = multiValueResponseHeaders.get(response);
    if (multiValues !== undefined) {
      multiValueResponseHeaders.set(merged, multiValues);
    }

    return merged;
  }

  const headers = new Headers(resHeaders);

  if (isBinaryResult(response)) {
    const body =
      response instanceof Readable ? Readable.toWeb(response) : response;

    const binaryResponse = new Response(body, {
      status: statusCode,
      headers,
    });
    if (!(response instanceof ArrayBuffer)) {
      streamedResponses.add(binaryResponse);
    }

    return binaryResponse;
  }

  headers.set('Content-Type', 'application/json');

  if (isExtendedAPIGatewayProxyResult(response)) {
    const multiValues = addProxyEventHeaders(headers, response);

    let body: BodyInit | null;
    let isStreamed = false;
    if (
      response.body === undefined ||
      response.body === null ||
      response.body === ''
    ) {
      // Web Response requires a null body for statuses such as 204 and 304.
      body = null;
    } else if (isNodeReadableStream(response.body)) {
      body = Readable.toWeb(response.body);
      isStreamed = true;
    } else if (typeof response.body === 'string') {
      // a base64 body is decoded so the Response carries the raw bytes
      body = response.isBase64Encoded
        ? Buffer.from(response.body, 'base64')
        : response.body;
    } else if (isWebReadableStream(response.body)) {
      body = response.body;
      isStreamed = true;
    } else if (response.body instanceof ArrayBuffer) {
      body = response.body;
    } else {
      body = JSON.stringify(response.body);
    }

    const proxyResponse = new Response(body, {
      status: response.statusCode,
      headers,
    });
    if (isStreamed) streamedResponses.add(proxyResponse);
    if (Object.keys(multiValues).length > 0) {
      multiValueResponseHeaders.set(proxyResponse, multiValues);
    }

    return proxyResponse;
  }
  return Response.json(response, { headers, status: statusCode });
};

/**
 * Converts various body types to a Node.js Readable stream.
 * Handles Node.js streams, web streams, and string bodies.
 *
 * @param body - The body to convert (Readable, ReadableStream, or string)
 * @returns A Node.js Readable stream
 */
const bodyToNodeStream = (body: ExtendedAPIGatewayProxyResultBody) => {
  if (isNodeReadableStream(body)) {
    return body;
  }
  if (isWebReadableStream(body)) {
    return Readable.fromWeb(body);
  }
  if (body instanceof ArrayBuffer) {
    return Readable.from(Buffer.from(body));
  }
  const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  return Readable.from(Buffer.from(bodyStr));
};

export {
  bodyToNodeStream,
  classifiedEventToWebRequest,
  classifyEvent,
  handlerResultToWebResponse,
  isStreamedResponse,
  proxyEventToWebRequest,
  webHeadersToApiGatewayHeaders,
  webRequestToEvent,
  webResponseToProxyResult,
};
