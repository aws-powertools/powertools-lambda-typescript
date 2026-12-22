import '@aws/lambda-invoke-store';
import {
  AWS_EXECUTION_ENV_VAR,
  AWS_LAMBDA_INITIALIZATION_TYPE_ENV_VAR,
  AWS_LAMBDA_MAX_CONCURRENCY,
  INVOKE_STORE_OPT_IN_KEY,
  POWERTOOLS_DEV_ENV_VAR,
  POWERTOOLS_MAX_DECOMPRESSED_SIZE_ENV_VAR,
  POWERTOOLS_SERVICE_NAME_ENV_VAR,
  WEB_FUNCTION_EXECUTION_ENV_SUFFIX,
  XRAY_TRACE_ID_ENV_VAR,
} from './constants.js';
import type {
  GetBooleanFromEnvOptions,
  GetNumberFromEnvOptions,
  GetStringFromEnvOptions,
} from './types/envUtils.js';
import { isNullOrUndefined } from './typeUtils.js';

/**
 * Get a string from the environment variables.
 *
 * @example
 * ```ts
 * import { getStringFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getStringFromEnv({
 *   key: 'MY_ENV_VAR',
 *   errorMessage: 'MY_ENV_VAR is required for this function',
 * });
 * ```
 *
 * By default, the value is trimmed and always required.
 *
 * You can also provide a default value, which will be returned if the environment variable is not set instead of throwing an error.
 *
 * @example
 * ```ts
 * import { getStringFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getStringFromEnv({
 *   key: 'MY_ENV_VAR',
 *   defaultValue: 'defaultValue',
 * });
 * ```
 *
 * @param options - The options for getting the string.
 * @param options.key - The key of the environment variable.
 * @param options.defaultValue - Optional default value to return if the environment variable is not set.
 * @param options.errorMessage - Optional error message to throw if the environment variable is not set and no default value is provided. Defaults to `"Environment variable <key> is required"`.
 */
const getStringFromEnv = ({
  key,
  defaultValue,
  errorMessage,
}: GetStringFromEnvOptions): string => {
  const value = process.env[key];

  if (value === undefined) {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    if (errorMessage) {
      throw new Error(errorMessage);
    }
    throw new Error(`Environment variable ${key} is required`);
  }

  return value.trim();
};

/**
 * Get a number from the environment variables.
 *
 * @example
 * ```ts
 * import { getNumberFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getNumberFromEnv({
 *   key: 'MY_ENV_VAR',
 *   errorMessage: 'MY_ENV_VAR is required for this function',
 * });
 * ```
 *
 * By default, the value is trimmed before being converted to a number and always required.
 * An empty or whitespace-only value is treated as unset: the default value is returned if one is provided, otherwise an error is thrown.
 *
 * You can also provide a default value, which will be returned if the environment variable is not set instead of throwing an error.
 *
 * @example
 * ```ts
 * import { getNumberFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getNumberFromEnv({
 *   key: 'MY_ENV_VAR',
 *   defaultValue: 42,
 * });
 * ```
 *
 * @param options - The options for getting the number.
 * @param options.key - The key of the environment variable.
 * @param options.defaultValue - The default value to return if the environment variable is not set.
 * @param options.errorMessage - Optional error message to throw if the environment variable is not set and no default value is provided. Defaults to `"Environment variable <key> is required"`.
 */
const getNumberFromEnv = ({
  key,
  defaultValue,
  errorMessage,
}: GetNumberFromEnvOptions): number => {
  const value = getStringFromEnv({
    key,
    defaultValue: isNullOrUndefined(defaultValue)
      ? undefined
      : String(defaultValue),
    errorMessage,
  });

  if (value === '') {
    if (!isNullOrUndefined(defaultValue)) {
      return defaultValue;
    }
    throw new Error(errorMessage || `Environment variable ${key} is required`);
  }

  const parsedValue = Number(value);

  if (Number.isNaN(parsedValue)) {
    throw new TypeError(`Environment variable ${key} must be a number`);
  }

  return parsedValue;
};

const truthyValues = new Set(['1', 'y', 'yes', 't', 'true', 'on']);
const falsyValues = new Set(['0', 'n', 'no', 'f', 'false', 'off']);

/**
 * Get a boolean from the environment variables.
 *
 * @example
 * ```ts
 * import { getBooleanFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getBooleanFromEnv({
 *   key: 'MY_ENV_VAR',
 *   errorMessage: 'MY_ENV_VAR is required for this function',
 * });
 * ```
 *
 * By default, the value is trimmed before being converted to a boolean and always required.
 *
 * You can also provide a default value, which will be returned if the environment variable is not set instead of throwing an error.
 *
 * @example
 * ```ts
 * import { getBooleanFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getBooleanFromEnv({
 *   key: 'MY_ENV_VAR',
 *   defaultValue: true,
 * });
 * ```
 *
 * By default, the value is parsed as a boolean. You can also provide an option to extend the parsing of the boolean value to include common string representations.
 *
 * @example
 * ```ts
 * import { getBooleanFromEnv } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const myEnvVar = getBooleanFromEnv({
 *   key: 'MY_ENV_VAR',
 *   defaultValue: true,
 *   extendedParsing: true,
 * });
 * ```
 *
 * The following values are considered `true`:
 * - `"true"`
 * - `"1"`
 * - `"yes"`
 * - `"on"`
 * - `"y"`
 *
 * The following values are considered `false`:
 * - `"false"`
 * - `"0"`
 * - `"no"`
 * - `"off"`
 * - `"n"`
 *
 * @param options - The options for getting the boolean.
 * @param options.key - The key of the environment variable.
 * @param options.defaultValue - The default value to return if the environment variable is not set.
 * @param options.errorMessage - Optional error message to throw if the environment variable is not set and no default value is provided. Defaults to `"Environment variable <key> is required"`.
 * @param options.extendedParsing - Whether to extend the parsing of the boolean value to include common string representations like `'1'`, `'y'`, `'yes'`, `'t'`, `'true'`, `'on'` for `true` and `'0'`, `'n'`, `'no'`, `'f'`, `'false'`, `'off'` for `false`.
 */
const getBooleanFromEnv = ({
  key,
  defaultValue,
  errorMessage,
  extendedParsing,
}: GetBooleanFromEnvOptions): boolean => {
  const value = getStringFromEnv({
    key,
    defaultValue: isNullOrUndefined(defaultValue)
      ? undefined
      : String(defaultValue),
    errorMessage,
  });

  const parsedValue = value.toLowerCase();

  if (extendedParsing) {
    if (truthyValues.has(parsedValue)) {
      return true;
    }
    if (falsyValues.has(parsedValue)) {
      return false;
    }
  }

  if (parsedValue !== 'true' && parsedValue !== 'false') {
    throw new Error(`Environment variable ${key} must be a boolean`);
  }

  return parsedValue === 'true';
};

/**
 * Check if the current invocation is running in a development environment.
 *
 * This is determined by the `POWERTOOLS_DEV` environment variable.
 *
 * @example
 * ```ts
 * import { isDevMode } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const isDev = isDevMode();
 * ```
 */
const isDevMode = (): boolean => {
  try {
    return getBooleanFromEnv({
      key: POWERTOOLS_DEV_ENV_VAR,
      extendedParsing: true,
    });
  } catch {
    return false;
  }
};

/**
 * Check if the code is running inside an actual AWS Lambda execution environment.
 *
 * This is determined by the `AWS_LAMBDA_INITIALIZATION_TYPE` environment variable,
 * which the Lambda runtime sets to `on-demand`, `provisioned-concurrency`, or `native-http` on Lambda Web Functions.
 *
 * When the variable is not set, or when running in development mode - see {@link isDevMode | `isDevMode()`} -
 * the function returns `false`, e.g. during local development or in tests.
 *
 * @example
 * ```ts
 * import { isRunningInLambda } from '@aws-lambda-powertools/commons/utils/env';
 *
 * if (isRunningInLambda()) {
 *   // do something that requires a real Lambda execution environment
 * }
 * ```
 */
const isRunningInLambda = (): boolean => {
  const initializationType = getStringFromEnv({
    key: AWS_LAMBDA_INITIALIZATION_TYPE_ENV_VAR,
    defaultValue: 'unknown',
  });

  return !isDevMode() && initializationType !== 'unknown';
};

/**
 * Get the service name from the environment variables.
 *
 * This is determined by the `POWERTOOLS_SERVICE_NAME` environment variable.
 *
 * @example
 * ```ts
 * import { getServiceName } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const serviceName = getServiceName();
 * ```
 */
const getServiceName = (): string => {
  return getStringFromEnv({
    key: POWERTOOLS_SERVICE_NAME_ENV_VAR,
    defaultValue: '',
  });
};

const DEFAULT_MAX_DECOMPRESSED_SIZE = 16 * 1024 * 1024;

/**
 * Get the maximum size in bytes that data decompressed from a compressed payload may reach.
 *
 * This is determined by the `POWERTOOLS_MAX_DECOMPRESSED_SIZE` environment variable
 * and defaults to 16 MiB. Values that are not positive integers are ignored and
 * the default is used instead.
 *
 * @example
 * ```ts
 * import { getMaxDecompressedSize } from '@aws-lambda-powertools/commons/utils/env';
 *
 * const maxOutputLength = getMaxDecompressedSize();
 * ```
 */
const getMaxDecompressedSize = (): number => {
  let value: number;
  try {
    value = getNumberFromEnv({
      key: POWERTOOLS_MAX_DECOMPRESSED_SIZE_ENV_VAR,
      defaultValue: DEFAULT_MAX_DECOMPRESSED_SIZE,
    });
  } catch {
    return DEFAULT_MAX_DECOMPRESSED_SIZE;
  }

  return Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_MAX_DECOMPRESSED_SIZE;
};

/**
 * Get the AWS X-Ray Trace data from the lambda RIC async context or the  `_X_AMZN_TRACE_ID` environment variable.
 *
 * Checks the async context first and if that returns undefined, falls back to the environment variable
 *
 * The method parses the value and returns an object with the key-value pairs.
 *
 * Fields are separated by `;` and may carry surrounding whitespace, and each field
 * is split on its first `=` so that values containing `=` are kept whole.
 */
const getXrayTraceDataFromEnv = (): Record<string, string> | undefined => {
  const xRayTraceEnv =
    globalThis.awslambda?.InvokeStore?.getXRayTraceId() ??
    getStringFromEnv({
      key: XRAY_TRACE_ID_ENV_VAR,
      defaultValue: '',
    });
  if (xRayTraceEnv === '') {
    return undefined;
  }
  if (!xRayTraceEnv.includes('=')) {
    return {
      Root: xRayTraceEnv,
    };
  }

  return Object.fromEntries(
    xRayTraceEnv.split(';').map((field) => {
      const [key, ...value] = field.split('=');

      return [key.trim(), value.join('=').trim()];
    })
  );
};

/**
 * Determine if the current invocation is part of a sampled X-Ray trace.
 *
 * The AWS X-Ray Trace data is available in either the RIC async context or the `_X_AMZN_TRACE_ID` environment variable has this format:
 * `Root=1-5759e988-bd862e3fe1be46a994272793;Parent=557abcec3ee5a047;Sampled=1`,
 *
 * Checks the async context first and if that returns undefined, falls back to the environment variable
 */
const isRequestXRaySampled = (): boolean => {
  const xRayTraceData = getXrayTraceDataFromEnv();
  return xRayTraceData?.Sampled === '1';
};

/**
 * The global object, viewed as a record keyed by symbols.
 *
 * Safe because it's only used to read and write the boolean stored under
 * {@link INVOKE_STORE_OPT_IN_KEY}, which no other code owns.
 */
const invokeStoreOptIn = globalThis as Record<symbol, unknown>;

/**
 * Opt the current process into keeping invocation-scoped state in the Lambda
 * `InvokeStore`.
 *
 * For runtimes that isolate concurrent requests in the store but can't be
 * detected from the environment, such as a Lambda Web Function server running
 * locally. Call it only after an isolating store exists
 * (`InvokeStore.getInstanceAsync(true)`), otherwise invocation-scoped reads and
 * writes throw.
 *
 * @internal
 */
const enableInvokeStore = (): void => {
  invokeStoreOptIn[INVOKE_STORE_OPT_IN_KEY] = true;
};

/**
 * Determine whether invocations may run concurrently in the same execution
 * environment, and state that must not leak between them should be held in the
 * Lambda `InvokeStore` rather than on an instance.
 *
 * Concurrency is detected when any of these holds:
 * - the `AWS_LAMBDA_MAX_CONCURRENCY` environment variable is set (Lambda Managed
 *   Instances), which the runtime also uses to decide whether to back the
 *   `InvokeStore` with an `AsyncLocalStorage`
 * - the code runs on a Lambda Web Function, detected by an `AWS_EXECUTION_ENV`
 *   ending in `-lambda-web`. The Web Functions runtime always backs the
 *   `InvokeStore` with an `AsyncLocalStorage` and runs every HTTP request in its
 *   own context, but doesn't set `AWS_LAMBDA_MAX_CONCURRENCY`
 * - {@link enableInvokeStore | `enableInvokeStore()`} was called
 */
const shouldUseInvokeStore = (): boolean => {
  const maxConcurrency = getStringFromEnv({
    key: AWS_LAMBDA_MAX_CONCURRENCY,
    defaultValue: '',
  });
  if (maxConcurrency !== '') {
    return true;
  }
  if (
    getStringFromEnv({
      key: AWS_EXECUTION_ENV_VAR,
      defaultValue: '',
    }).endsWith(WEB_FUNCTION_EXECUTION_ENV_SUFFIX)
  ) {
    return true;
  }
  return invokeStoreOptIn[INVOKE_STORE_OPT_IN_KEY] === true;
};

/**
 * AWS X-Ray Trace id from the lambda RIC async context or the  `_X_AMZN_TRACE_ID` environment variable.
 *
 * Checks the async context first and if that returns undefined, falls back to the environment variable
 *
 * The AWS X-Ray Trace data has this format:
 * `Root=1-5759e988-bd862e3fe1be46a994272793;Parent=557abcec3ee5a047;Sampled=1`,
 *
 * The actual Trace ID is: `1-5759e988-bd862e3fe1be46a994272793`.
 */
const getXRayTraceIdFromEnv = (): string | undefined => {
  const xRayTraceData = getXrayTraceDataFromEnv();
  return xRayTraceData?.Root;
};

export {
  enableInvokeStore,
  getBooleanFromEnv,
  getMaxDecompressedSize,
  getNumberFromEnv,
  getServiceName,
  getStringFromEnv,
  getXRayTraceIdFromEnv,
  getXrayTraceDataFromEnv,
  isDevMode,
  isRequestXRaySampled,
  isRunningInLambda,
  shouldUseInvokeStore,
};
