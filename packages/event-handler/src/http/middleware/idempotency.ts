import type { GenericLogger } from '@aws-lambda-powertools/commons/types';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyConfig,
  IdempotencyValidationError,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import type { BasePersistenceLayer } from '@aws-lambda-powertools/idempotency/persistence';
import type { Middleware } from '../../types/http.js';
import { isStreamedResponse } from '../converters.js';
import {
  BadRequestError,
  ConflictError,
  UnprocessableContentError,
} from '../errors.js';
import { stripTrailingSlashes } from '../utils.js';

/**
 * Options for the {@link idempotency | `idempotency`} middleware.
 */
type IdempotencyMiddlewareOptions = {
  /**
   * The persistence layer that stores the idempotency records.
   *
   * Give the middleware its own instance: a persistence layer is configured
   * with the first configuration it's used with, so sharing one with
   * idempotent functions that use other settings breaks one of them.
   */
  persistenceStore: BasePersistenceLayer;
  /**
   * The idempotency settings, such as how long a record is valid.
   *
   * The middleware uses `expiresAfterSeconds`, `useLocalCache`,
   * `maxLocalCacheSize`, and `hashFunction`. It picks the key and fingerprint
   * itself, so `eventKeyJmesPath`, `payloadValidationJmesPath`, and
   * `responseHook` are ignored.
   */
  config?: IdempotencyConfig;
  /**
   * A prefix for the idempotency keys, replacing the default one, which is
   * based on the function name.
   *
   * Set it on Lambda Web Functions, which don't expose the function name, so
   * that functions sharing a table don't share keys.
   */
  keyPrefix?: string;
  /**
   * The request header that carries the idempotency key.
   *
   * @default 'Idempotency-Key'
   */
  header?: string;
  /**
   * Whether requests without the header are rejected with a 400 response.
   * When `false`, they run without idempotency.
   *
   * @default true
   */
  required?: boolean;
  /**
   * A logger instance to be used for logging.
   *
   * When no logger is provided, we'll only log using the global `console` object.
   */
  logger?: Pick<GenericLogger, 'warn'>;
};

/**
 * A response as stored in an idempotency record.
 */
type StoredResponse = {
  statusCode: number;
  headers: [string, string][];
  /**
   * The body, base64-encoded, or `null` when the response has no body.
   */
  body: string | null;
  isBase64Encoded: boolean;
};

/**
 * Thrown from the idempotent function so that the in-progress record is
 * deleted rather than completed, for responses that aren't stored.
 */
class UnstoredResponse extends Error {
  constructor(public readonly isStreamed: boolean) {
    super('The response is not stored');
    this.name = 'UnstoredResponse';
  }
}

const DEFAULT_HEADER = 'Idempotency-Key';

const IGNORED_CONFIG_OPTIONS = [
  'eventKeyJmesPath',
  'payloadValidationJmesPath',
  'responseHook',
] as const;

const storeResponse = async (
  response: Response,
  isBase64Encoded: boolean
): Promise<StoredResponse> => ({
  statusCode: response.status,
  headers: [...response.headers],
  body:
    response.body === null
      ? null
      : Buffer.from(await response.clone().arrayBuffer()).toString('base64'),
  isBase64Encoded,
});

const restoreResponse = (stored: StoredResponse): Response =>
  new Response(
    stored.body === null ? null : Buffer.from(stored.body, 'base64'),
    { status: stored.statusCode, headers: stored.headers }
  );

/**
 * A middleware that makes a route idempotent with the `Idempotency-Key`
 * request header, following the IETF draft
 * {@link https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ | The Idempotency-Key HTTP Header Field}.
 *
 * The first request with a key runs the handler, and its response is stored.
 * A retry with the same key gets the stored response back, without running the
 * handler again. The key is combined with the request's method and path, so the same
 * key sent to two paths identifies two requests.
 *
 * - A request without the header gets a 400 response, unless `required` is `false`.
 * - A retry while the first request is still running gets a 409 response.
 * - A retry with the same key but a different body gets a 422 response.
 * - Responses with a 2xx or 4xx status are stored, with their status, headers,
 *   and body. When the handler throws or returns a 5xx response, the record is
 *   deleted, so that the client can retry.
 * - Responses that the router builds from a stream returned by the handler
 *   (a Web `ReadableStream` or a Node.js `Readable`) aren't stored, so that they
 *   keep streaming. A `Response` that the handler builds around a stream is read
 *   in full and stored.
 *
 * The 400, 409, and 422 responses come from a `BadRequestError`, a `ConflictError`,
 * and an `UnprocessableContentError`, so you can change them with an error handler.
 *
 * This middleware requires the `@aws-lambda-powertools/idempotency` package.
 *
 * @example
 * ```typescript
 * import { Router } from '@aws-lambda-powertools/event-handler/http';
 * import { idempotency } from '@aws-lambda-powertools/event-handler/http/middleware/idempotency';
 * import { IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
 * import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
 *
 * const persistenceStore = new DynamoDBPersistenceLayer({
 *   tableName: 'idempotencyTable',
 * });
 * const app = new Router();
 *
 * app.post(
 *   '/orders',
 *   [
 *     idempotency({
 *       persistenceStore,
 *       config: new IdempotencyConfig({ expiresAfterSeconds: 3600 }),
 *     }),
 *   ],
 *   async ({ req }) => {
 *     const order = (await req.json()) as { item: string };
 *     return Response.json({ id: crypto.randomUUID(), ...order }, { status: 201 });
 *   }
 * );
 * ```
 *
 * @param options - The configuration for the middleware
 */
const idempotency = (options: IdempotencyMiddlewareOptions): Middleware => {
  const {
    persistenceStore,
    config,
    keyPrefix,
    header = DEFAULT_HEADER,
    required = true,
    logger = { warn: console.warn },
  } = options;

  const ignoredOptions = IGNORED_CONFIG_OPTIONS.filter(
    (option) => config?.[option] !== undefined && config[option] !== ''
  );
  if (ignoredOptions.length > 0) {
    logger.warn(
      `The idempotency middleware ignores these IdempotencyConfig options: ${ignoredOptions.join(', ')}`
    );
  }

  const idempotencyConfig = new IdempotencyConfig({
    expiresAfterSeconds: config?.expiresAfterSeconds,
    useLocalCache: config?.useLocalCache,
    maxLocalCacheSize: config?.maxLocalCacheSize,
    hashFunction: config?.hashFunction,
    eventKeyJmesPath: 'key',
    payloadValidationJmesPath: 'fingerprint',
  });

  return async ({ reqCtx, next }) => {
    const idempotencyKey = reqCtx.req.headers.get(header)?.trim();
    if (!idempotencyKey) {
      if (required) {
        throw new BadRequestError(`The ${header} header is required`);
      }
      await next();
      return;
    }

    idempotencyConfig.registerLambdaContext(reqCtx.context);
    const { pathname } = new URL(reqCtx.req.url);
    const path = pathname === '/' ? pathname : stripTrailingSlashes(pathname);
    const body = await reqCtx.req.clone().arrayBuffer();
    const payload = {
      key: [`${reqCtx.req.method} ${path}`, idempotencyKey],
      fingerprint: Buffer.from(body).toString('base64'),
    };

    let handlerRan = false;
    let handlerError: unknown;
    const handleRequest = makeIdempotent(
      async (_payload: typeof payload): Promise<StoredResponse> => {
        handlerRan = true;
        try {
          await next();
        } catch (error) {
          handlerError = error;
          throw error;
        }
        const isStreamed = isStreamedResponse(reqCtx.res);
        if (reqCtx.res.status >= 500 || isStreamed) {
          throw new UnstoredResponse(isStreamed);
        }

        return storeResponse(reqCtx.res, reqCtx.isBase64Encoded === true);
      },
      { persistenceStore, config: idempotencyConfig, keyPrefix }
    );

    try {
      const stored = await handleRequest(payload);
      if (handlerRan) return;

      if (stored.isBase64Encoded) reqCtx.isBase64Encoded = true;
      return restoreResponse(stored);
    } catch (error) {
      if (error instanceof UnstoredResponse) {
        if (error.isStreamed) {
          logger.warn(
            `The response to ${payload.key[0]} is streamed, so it wasn't stored for idempotency`
          );
        }
        return;
      }
      if (handlerRan && error === handlerError) throw error;
      if (error instanceof IdempotencyAlreadyInProgressError) {
        throw new ConflictError(
          `A request with this ${header} is still being processed`,
          { cause: error }
        );
      }
      if (error instanceof IdempotencyValidationError) {
        throw new UnprocessableContentError(
          `This ${header} was already used with a different request body`,
          { cause: error }
        );
      }
      throw error;
    }
  };
};

export type { IdempotencyMiddlewareOptions };
export { idempotency };
