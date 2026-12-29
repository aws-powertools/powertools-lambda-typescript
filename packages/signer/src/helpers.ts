import { getStringFromEnv } from '@aws-lambda-powertools/commons/utils/env';
import type {
  AwsCredentialIdentity,
  AwsCredentialIdentityProvider,
  HttpRequest,
} from '@smithy/types';
import type { BodyInit } from 'undici-types';
import { SERVICE_S3 } from './constants.js';
import { RequestSigningError, SignerConfigError } from './errors.js';

/**
 * Percent-encodes a single character of an S3 path for the canonical URI.
 *
 * Unreserved characters and the path separator stay as they are, a raw plus
 * sign becomes an escaped space because S3 reads it as one, and every other
 * character is escaped, including those `encodeURIComponent` leaves alone.
 *
 * @param character - The single path character to encode.
 * @internal
 */
const encodeS3PathCharacter = (character: string): string => {
  if (/^[A-Za-z0-9\-._~/]$/.test(character)) {
    return character;
  }
  if (character === '+') {
    return '%20';
  }

  return encodeURIComponent(character).replace(
    /[!'()*]/g,
    (unescaped) => `%${unescaped.charCodeAt(0).toString(16).toUpperCase()}`
  );
};

/**
 * Builds the canonical S3 URI for an already parsed request URL.
 *
 * S3 signs the path exactly as it is sent, so the escapes already in the path
 * are preserved as they are: they are neither decoded nor double-encoded.
 * Every other character goes through
 * {@link encodeS3PathCharacter | `encodeS3PathCharacter`}.
 *
 * @param path - The URL pathname as it will be sent to S3.
 * @internal
 */
const canonicalS3Path = (path: string): string =>
  path.replace(/(%[0-9A-Fa-f]{2})|./gsu, (match, existingEscape?: string) =>
    existingEscape === undefined ? encodeS3PathCharacter(match) : existingEscape
  );

/**
 * Reads credentials from the standard AWS Lambda environment variables.
 *
 * @internal
 */
const credentialsFromEnv: AwsCredentialIdentityProvider = async () => {
  const accessKeyId = getStringFromEnv({
    key: 'AWS_ACCESS_KEY_ID',
    defaultValue: '',
  });
  const secretAccessKey = getStringFromEnv({
    key: 'AWS_SECRET_ACCESS_KEY',
    defaultValue: '',
  });
  if (accessKeyId === '' || secretAccessKey === '') {
    throw new SignerConfigError(
      'Unable to resolve AWS credentials to sign the request with. Ensure the standard AWS credentials environment variables are set, or pass the `credentials` option.'
    );
  }

  return {
    accessKeyId,
    secretAccessKey,
    sessionToken:
      getStringFromEnv({ key: 'AWS_SESSION_TOKEN', defaultValue: '' }) ||
      undefined,
  };
};

/**
 * Resolves static credentials or invokes the configured credential provider.
 *
 * @param credentials - The configured credentials or provider.
 * @internal
 */
const resolveCredentials = async (
  credentials: AwsCredentialIdentity | AwsCredentialIdentityProvider
): Promise<AwsCredentialIdentity> =>
  typeof credentials === 'function' ? await credentials() : credentials;

/**
 * Creates a request and preserves its referrer settings across init overrides.
 *
 * A request built from another request takes over its body, which would leave
 * the caller's request unusable, so the body is taken from a clone unless the
 * init options replace it.
 *
 * @param input - The URL or request to sign.
 * @param init - The request options to apply.
 * @internal
 */
const toSigningRequest = (
  input: string | URL | Request,
  init?: RequestInit
): Request => {
  if (!(input instanceof Request)) {
    return new Request(input, init);
  }

  const replacesBody = init?.body !== undefined && init?.body !== null;

  return new Request(replacesBody ? input : input.clone(), {
    ...init,
    referrer: init?.referrer ?? input.referrer,
    referrerPolicy: init?.referrerPolicy ?? input.referrerPolicy,
  });
};

/**
 * Buffers the request body so it can be hashed and replayed after signing.
 *
 * @param request - The request whose body to read.
 * @internal
 */
const readBody = async (request: Request): Promise<Uint8Array | undefined> => {
  if (request.body === null) {
    return undefined;
  }

  try {
    const buffer = await request.clone().arrayBuffer();
    return buffer.byteLength === 0 ? undefined : new Uint8Array(buffer);
  } catch (error) {
    throw new RequestSigningError(
      'Unable to read the request body to sign it. The body could not be buffered, for example because it is a stream that cannot be replayed.',
      { cause: error }
    );
  }
};

/**
 * The decoder shared by every percent-decoded query string component.
 *
 * @internal
 */
const textDecoder = new TextDecoder();

/**
 * Percent-decodes a raw query string key or value.
 *
 * `URLSearchParams` applies form decoding, which reads a plus sign as a space,
 * while SigV4 signs it as a literal plus sign. Everything else follows the
 * URL standard: escapes that are not valid stay as they are, and bytes that
 * are not valid UTF-8 become the replacement character.
 *
 * @param component - The raw key or value to decode.
 * @internal
 */
const decodeQueryComponent = (component: string): string =>
  component.replace(/(?:%[0-9A-Fa-f]{2})+/g, (escapes) =>
    textDecoder.decode(
      Uint8Array.from(escapes.slice(1).split('%'), (byte) =>
        Number.parseInt(byte, 16)
      )
    )
  );

/**
 * Parses a raw query string into the values to sign for each key.
 *
 * A repeated query parameter keeps all its values, as SigV4 signs each one, a
 * key without a value is signed with an empty value, and an empty segment is
 * skipped, as it carries no parameter.
 *
 * @param search - The query string, including the leading question mark.
 * @internal
 */
const parseQuery = (search: string): Record<string, string[]> => {
  const query = new Map<string, string[]>();
  for (const segment of search.slice(1).split('&')) {
    if (segment === '') {
      continue;
    }

    const separator = segment.indexOf('=');
    const key = decodeQueryComponent(
      separator === -1 ? segment : segment.slice(0, separator)
    );
    const values = query.get(key) ?? [];
    values.push(
      separator === -1 ? '' : decodeQueryComponent(segment.slice(separator + 1))
    );
    query.set(key, values);
  }

  return Object.fromEntries(query);
};

/**
 * Adapts a web-standard request into the structural Smithy HTTP request shape.
 *
 * @param request - The request to adapt, buffering its body for signing.
 * @param service - The signing service that determines canonical-path rules.
 * @internal
 */
const toHttpRequest = async (
  request: Request,
  service: string
): Promise<HttpRequest> => {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  for (const [key, value] of request.headers) {
    headers[key] = value;
  }
  headers.host = url.host;

  return {
    method: request.method,
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port ? Number(url.port) : undefined,
    path: service === SERVICE_S3 ? canonicalS3Path(url.pathname) : url.pathname,
    query: parseQuery(url.search),
    headers,
    body: await readBody(request),
  };
};

/**
 * Creates a web-standard request with the signed headers and buffered body.
 *
 * @param signed - The signed Smithy HTTP request.
 * @param original - The original request supplying the URL.
 * @internal
 */
const toRequest = (signed: HttpRequest, original: Request): Request => {
  const headers = new Headers();
  for (const [key, value] of Object.entries(signed.headers)) {
    headers.set(key, value);
  }

  return new Request(original, {
    method: signed.method,
    headers,
    // Request resets referrer settings when init contains overrides.
    referrer: original.referrer,
    referrerPolicy: original.referrerPolicy,
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Smithy's body type is broader than fetch's, but toHttpRequest only ever sets the buffered bytes
    body: signed.body as BodyInit | undefined,
  });
};

export {
  credentialsFromEnv,
  resolveCredentials,
  toHttpRequest,
  toRequest,
  toSigningRequest,
};
