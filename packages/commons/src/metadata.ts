import { getStringFromEnv, isRunningInLambda } from './envUtils.js';

const metadataCache: Record<string, unknown> = {};
let pendingMetadata: Promise<Record<string, unknown>> | undefined;

/**
 * Clears the cached execution environment metadata, including any request still in flight.
 */
const clearMetadataCache = () => {
  for (const key of Object.keys(metadataCache)) {
    delete metadataCache[key];
  }
  pendingMetadata = undefined;
};

/**
 * The options for getting the execution environment metadata.
 */
type GetMetadataOptions = {
  timeout?: number;
};

/**
 * Requests the execution environment metadata and stores it in the cache.
 *
 * @param {Object} options - the options for getting the metadata
 * @param {number} options.timeout - the timeout of the request in milliseconds, defaults to `1000`
 *
 * @internal
 */
const fetchMetadata = async (
  options?: GetMetadataOptions
): Promise<Record<string, unknown>> => {
  const metadataBaseUrl = getStringFromEnv({ key: 'AWS_LAMBDA_METADATA_API' });
  const metadataToken = getStringFromEnv({ key: 'AWS_LAMBDA_METADATA_TOKEN' });

  const res = await fetch(
    `http://${metadataBaseUrl}/2026-01-15/metadata/execution-environment`,
    {
      headers: {
        Authorization: `Bearer ${metadataToken}`,
      },
      signal: AbortSignal.timeout(options?.timeout ?? 1000),
    }
  );
  if (!res.ok) {
    throw new Error(
      `Failed to fetch execution environment metadata: ${res.status} ${res.statusText}`
    );
  }
  const data = await res.json();
  Object.assign(metadataCache, data);
  return metadataCache;
};

/**
 * Fetches metadata from the AWS Lambda Metadata endpoint.
 *
 * When not running in a Lambda environment (e.g., during local development), it returns an empty object.
 *
 * The response is cached, and callers that run while a request is still pending
 * share that request instead of issuing a new one.
 *
 * @param {Object} options - the options for getting the metadata
 * @param {number} options.timeout - the timeout of the request in milliseconds, defaults to `1000`
 */
const getMetadata = async (options?: GetMetadataOptions) => {
  if (!isRunningInLambda()) {
    return {};
  }

  if (Object.keys(metadataCache).length > 0) {
    return metadataCache;
  }

  pendingMetadata ??= fetchMetadata(options).catch((error) => {
    pendingMetadata = undefined;
    throw error;
  });

  return await pendingMetadata;
};

export { clearMetadataCache, type GetMetadataOptions, getMetadata };
