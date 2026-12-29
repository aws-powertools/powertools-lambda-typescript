import {
  Architecture,
  Runtime,
  WebFunctionRuntime,
} from 'aws-cdk-lib/aws-lambda';

/**
 * The default AWS Lambda runtime to use when none is provided.
 */
const defaultRuntime = 'nodejs26x';

/**
 * The AWS Lambda runtimes that are supported by the project.
 */
const TEST_RUNTIMES = {
  nodejs22x: Runtime.NODEJS_22_X,
  nodejs24x: Runtime.NODEJS_24_X,
  [defaultRuntime]: Runtime.NODEJS_26_X,
} as const;

/**
 * The runtimes that Lambda Web Functions support, keyed like {@link TEST_RUNTIMES | `TEST_RUNTIMES`}.
 */
const TEST_WEB_FUNCTION_RUNTIMES: Partial<
  Record<keyof typeof TEST_RUNTIMES, WebFunctionRuntime>
> = {
  nodejs24x: WebFunctionRuntime.NODEJS_24_X,
  [defaultRuntime]: WebFunctionRuntime.NODEJS_26_X,
};

/**
 * The default AWS Lambda architecture to use when none is provided.
 */
const defaultArchitecture = 'x86_64';

/**
 * The AWS Lambda architectures that are supported by the project.
 */
const TEST_ARCHITECTURES = {
  [defaultArchitecture]: Architecture.X86_64,
  arm64: Architecture.ARM_64,
} as const;

/**
 * Log level. used for filtering the log
 */
const LogLevel = {
  DEBUG: 'DEBUG',
  INFO: 'INFO',
  WARN: 'WARN',
  ERROR: 'ERROR',
} as const;

export {
  defaultArchitecture,
  defaultRuntime,
  LogLevel,
  TEST_ARCHITECTURES,
  TEST_RUNTIMES,
  TEST_WEB_FUNCTION_RUNTIMES,
};
