const HttpVerbs = {
  GET: 'GET',
  POST: 'POST',
  PUT: 'PUT',
  PATCH: 'PATCH',
  DELETE: 'DELETE',
  HEAD: 'HEAD',
  OPTIONS: 'OPTIONS',
} as const;

const HttpStatusCodes = {
  // 1xx Informational
  CONTINUE: 100,
  SWITCHING_PROTOCOLS: 101,
  PROCESSING: 102,
  EARLY_HINTS: 103,

  // 2xx Success
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NON_AUTHORITATIVE_INFORMATION: 203,
  NO_CONTENT: 204,
  RESET_CONTENT: 205,
  PARTIAL_CONTENT: 206,
  MULTI_STATUS: 207,
  ALREADY_REPORTED: 208,
  IM_USED: 226,

  // 3xx Redirection
  MULTIPLE_CHOICES: 300,
  MOVED_PERMANENTLY: 301,
  FOUND: 302,
  SEE_OTHER: 303,
  NOT_MODIFIED: 304,
  USE_PROXY: 305,
  TEMPORARY_REDIRECT: 307,
  PERMANENT_REDIRECT: 308,

  // 4xx Client Error
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  NOT_ACCEPTABLE: 406,
  PROXY_AUTHENTICATION_REQUIRED: 407,
  REQUEST_TIMEOUT: 408,
  CONFLICT: 409,
  GONE: 410,
  LENGTH_REQUIRED: 411,
  PRECONDITION_FAILED: 412,
  REQUEST_ENTITY_TOO_LARGE: 413,
  REQUEST_URI_TOO_LONG: 414,
  UNSUPPORTED_MEDIA_TYPE: 415,
  REQUESTED_RANGE_NOT_SATISFIABLE: 416,
  EXPECTATION_FAILED: 417,
  IM_A_TEAPOT: 418,
  MISDIRECTED_REQUEST: 421,
  UNPROCESSABLE_ENTITY: 422,
  LOCKED: 423,
  FAILED_DEPENDENCY: 424,
  TOO_EARLY: 425,
  UPGRADE_REQUIRED: 426,
  PRECONDITION_REQUIRED: 428,
  TOO_MANY_REQUESTS: 429,
  REQUEST_HEADER_FIELDS_TOO_LARGE: 431,
  UNAVAILABLE_FOR_LEGAL_REASONS: 451,

  // 5xx Server Error
  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
  HTTP_VERSION_NOT_SUPPORTED: 505,
  VARIANT_ALSO_NEGOTIATES: 506,
  INSUFFICIENT_STORAGE: 507,
  LOOP_DETECTED: 508,
  NOT_EXTENDED: 510,
  NETWORK_AUTHENTICATION_REQUIRED: 511,
} as const;

const PARAM_PATTERN = /:([a-zA-Z_]\w*)(?=\/|$)/g;

const SAFE_CHARS = "-._~()'!*:@,;=+&$";

const UNSAFE_CHARS = String.raw`%<> \[\]{}|^`;

/**
 * Default CORS configuration
 */
const DEFAULT_CORS_OPTIONS = {
  origin: '*',
  allowMethods: ['DELETE', 'GET', 'HEAD', 'PATCH', 'POST', 'PUT'],
  allowHeaders: [
    'Authorization',
    'Content-Type',
    'X-Amz-Date',
    'X-Api-Key',
    'X-Amz-Security-Token',
  ],
  exposeHeaders: [],
  credentials: false,
};

const DEFAULT_COMPRESSION_RESPONSE_THRESHOLD = 1024;

const CACHE_CONTROL_NO_TRANSFORM_REGEX = /(?:^|,)\s*?no-transform\s*?(?:,|$)/i;

const DECIMAL_QVALUE_REGEX = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Matches a comma that starts another cookie in a `Set-Cookie` value, so that cookies joined
 * into one value can be separated without splitting the comma in an `Expires` date.
 */
const SET_COOKIE_SEPARATOR_REGEX = /,\s*(?=[^;,=\s]+=)/;

const COMPRESSION_ENCODING_TYPES = {
  GZIP: 'gzip',
  DEFLATE: 'deflate',
  IDENTITY: 'identity',
  ANY: '*',
} as const;

/**
 * Known headers that are defined as a comma-separated list of values (1#element).
 * These headers can be safely split by commas to populate multiValueHeaders.
 */
const MULTI_VALUE_HEADERS_ALLOWLIST = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'vary',
  'connection',
  'allow',
  'x-forwarded-for',
  'te',
  'expect',
  'transfer-encoding',
  'content-encoding',
  'content-language',
]);

const HttpStatusText: Record<number, string> = {
  // 2xx Success
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  203: 'Non-Authoritative Information',
  204: 'No Content',
  205: 'Reset Content',
  206: 'Partial Content',
  207: 'Multi-Status',
  208: 'Already Reported',
  226: 'IM Used',

  // 3xx Redirection
  300: 'Multiple Choices',
  301: 'Moved Permanently',
  302: 'Found',
  303: 'See Other',
  304: 'Not Modified',
  305: 'Use Proxy',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',

  // 4xx Client Error
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Request Entity Too Large',
  414: 'Request-URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Requested Range Not Satisfiable',
  417: 'Expectation Failed',
  418: "I'm a Teapot",
  421: 'Misdirected Request',
  422: 'Unprocessable Entity',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  426: 'Upgrade Required',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',

  // 5xx Server Error
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported',
  506: 'Variant Also Negotiates',
  507: 'Insufficient Storage',
  508: 'Loop Detected',
  510: 'Not Extended',
  511: 'Network Authentication Required',
};

/**
 * Defines the default values used to generate the OpenAPI document and serve Swagger UI.
 */
const OPENAPI_DEFAULTS = {
  TITLE: 'Powertools for AWS Lambda (TypeScript) API',
  VERSION: '1.0.0',
  OPENAPI_VERSION: '3.1.0',
  CONTENT_TYPE: 'application/json',
  RESPONSE_DESCRIPTION: 'Successful Response',
  SWAGGER_PATH: '/swagger',
  SWAGGER_BASE_URL: 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5',
} as const;

/**
 * Prefixes the references to the reusable schemas of an OpenAPI document.
 */
const COMPONENTS_REF_PREFIX = '#/components/schemas/';

/**
 * Matches the prefix of a reference to a definition nested in a JSON Schema.
 */
const LOCAL_DEFINITIONS_REF_REGEX = /^#\/(\$defs|definitions)\//;

/**
 * Names the reusable schema that describes a request validation error.
 */
const REQUEST_VALIDATION_ERROR_COMPONENT = 'RequestValidationError';

/**
 * Describes, as JSON Schema, the body returned for a {@link RequestValidationError | `RequestValidationError`}.
 */
const REQUEST_VALIDATION_ERROR_SCHEMA = {
  type: 'object',
  properties: {
    statusCode: { type: 'integer' },
    error: { type: 'string' },
    message: { type: 'string' },
    details: {
      type: 'object',
      properties: {
        issues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              path: {
                type: 'array',
                items: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
              },
            },
            required: ['message'],
          },
        },
      },
    },
  },
  required: ['statusCode', 'error', 'message'],
} as const;

/**
 * Hands the result of an OAuth2 authorization back to the Swagger UI page that started it.
 *
 * Source: https://github.com/swagger-api/swagger-ui/blob/master/dist/oauth2-redirect.html (Apache-2.0)
 */
const SWAGGER_OAUTH2_REDIRECT_HTML = `<!doctype html>
<html lang="en-US">
<head>
  <title>Swagger UI: OAuth2 Redirect</title>
</head>
<body>
<script>
  'use strict';
  function run () {
    var oauth2 = window.opener.swaggerUIRedirectOauth2;
    var sentState = oauth2.state;
    var redirectUrl = oauth2.redirectUrl;
    var isValid, qp, arr;

    if (/code|token|error/.test(window.location.hash)) {
      qp = window.location.hash.substring(1).replace('?', '&');
    } else {
      qp = location.search.substring(1);
    }

    arr = qp.split('&');
    arr.forEach(function (v, i, _arr) { _arr[i] = '"' + v.replace('=', '":"') + '"'; });
    qp = qp ? JSON.parse('{' + arr.join() + '}',
      function (key, value) {
        return key === '' ? value : decodeURIComponent(value);
      }
    ) : {};

    isValid = qp.state === sentState;

    if ((
      oauth2.auth.schema.get('flow') === 'accessCode' ||
      oauth2.auth.schema.get('flow') === 'authorizationCode' ||
      oauth2.auth.schema.get('flow') === 'authorization_code'
    ) && !oauth2.auth.code) {
      if (!isValid) {
        oauth2.errCb({
          authId: oauth2.auth.name,
          source: 'auth',
          level: 'warning',
          message: "Authorization may be unsafe, passed state was changed in server. The passed state wasn't returned from auth server."
        });
      }

      if (qp.code) {
        delete oauth2.state;
        oauth2.auth.code = qp.code;
        oauth2.callback({ auth: oauth2.auth, redirectUrl: redirectUrl });
      } else {
        let oauthErrorMsg;
        if (qp.error) {
          oauthErrorMsg = '[' + qp.error + ']: ' +
            (qp.error_description ? qp.error_description + '. ' : 'no accessCode received from the server. ') +
            (qp.error_uri ? 'More info: ' + qp.error_uri : '');
        }

        oauth2.errCb({
          authId: oauth2.auth.name,
          source: 'auth',
          level: 'error',
          message: oauthErrorMsg || '[Authorization failed]: no accessCode received from the server.'
        });
      }
    } else {
      oauth2.callback({ auth: oauth2.auth, token: qp, isValid: isValid, redirectUrl: redirectUrl });
    }
    window.close();
  }

  if (document.readyState !== 'loading') {
    run();
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      run();
    });
  }
</script>
</body>
</html>`;

export {
  CACHE_CONTROL_NO_TRANSFORM_REGEX,
  COMPONENTS_REF_PREFIX,
  COMPRESSION_ENCODING_TYPES,
  DECIMAL_QVALUE_REGEX,
  DEFAULT_COMPRESSION_RESPONSE_THRESHOLD,
  DEFAULT_CORS_OPTIONS,
  HttpStatusCodes,
  HttpStatusText,
  HttpVerbs,
  LOCAL_DEFINITIONS_REF_REGEX,
  MULTI_VALUE_HEADERS_ALLOWLIST,
  OPENAPI_DEFAULTS,
  PARAM_PATTERN,
  REQUEST_VALIDATION_ERROR_COMPONENT,
  REQUEST_VALIDATION_ERROR_SCHEMA,
  SAFE_CHARS,
  SET_COOKIE_SEPARATOR_REGEX,
  SWAGGER_OAUTH2_REDIRECT_HTML,
  UNSAFE_CHARS,
};
