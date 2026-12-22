import type { App, Stack } from 'aws-cdk-lib';
import type { AttributeType, TableProps } from 'aws-cdk-lib/aws-dynamodb';
import type {
  CapacityProvider,
  WebFunctionProps,
} from 'aws-cdk-lib/aws-lambda';
import type { NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';
import type { LogLevel } from './constants.js';

interface ExtraTestProps {
  /**
   * The suffix to be added to the resource name.
   *
   * For example, if the resource name is `fn-12345` and the suffix is `BasicFeatures`,
   * the output will be `fn-12345-BasicFeatures`.
   *
   * Note that the maximum length of the name is 64 characters, so the suffix might be truncated.
   */
  nameSuffix: string;
  /**
   * The output format of the bundled code.
   *
   * @default 'CJS'
   */
  outputFormat?: 'CJS' | 'ESM';
  /**
   * Determines whether to polyfil the `require` function, this is useful when the bundler
   * output is ESM and you are using a package that only ships ESM
   *
   * @default 'false'
   */
  shouldPolyfillRequire?: boolean;
  /**
   * Whether to create an alias for the function.
   *
   * @default false
   */
  createAlias?: boolean;
  /**
   * Options to run the function on Lambda Managed Instances (LMI).
   *
   * When set, the function is associated with the given capacity provider
   * and published to the `$LATEST.PUBLISHED` version. The function name
   * emitted in the stack output is qualified with `:$LATEST.PUBLISHED` so
   * that invocations target the version served by the capacity provider.
   *
   * Cannot be combined with `createAlias`.
   */
  lmi?: {
    /**
     * The capacity provider to associate the function with: either a
     * construct in the same stack, or the ARN of a capacity provider that
     * lives elsewhere (e.g. the run-scoped shared stack deployed by
     * `lmi/deploySharedCapacityProvider.ts` in this package).
     */
    capacityProvider: CapacityProvider | string;
    /**
     * The maximum number of concurrent invocations a single execution
     * environment can handle.
     *
     * @default 10
     */
    perExecutionEnvironmentMaxConcurrency?: number;
    /**
     * The execution environment memory per vCPU, in GiB.
     *
     * @default 2.0
     */
    executionEnvironmentMemoryGiBPerVCpu?: number;
    /**
     * The minimum number of execution environments to maintain for the
     * `$LATEST.PUBLISHED` version. The service requires both bounds to be
     * set together; an unspecified one reverts to its default.
     */
    minExecutionEnvironments?: number;
    /**
     * The maximum number of execution environments allowed for the
     * `$LATEST.PUBLISHED` version. The service requires both bounds to be
     * set together; an unspecified one reverts to its default.
     */
    maxExecutionEnvironments?: number;
  };
}

type TestDynamodbTableProps = Omit<
  TableProps,
  'removalPolicy' | 'tableName' | 'billingMode' | 'partitionKey'
> & {
  partitionKey?: {
    name: string;
    type: AttributeType;
  };
};

type TestNodejsFunctionProps = Omit<
  NodejsFunctionProps,
  'logRetention' | 'runtime' | 'functionName' | 'bundling'
> & {
  bundling?: Omit<
    NodejsFunctionProps['bundling'],
    'minify' | 'mainFields' | 'sourceMap' | 'format' | 'banner'
  >;
};

type TestWebFunctionProps = Omit<
  WebFunctionProps,
  | 'code'
  | 'runtime'
  | 'entryPoint'
  | 'webFunctionName'
  | 'logGroup'
  | 'defaultEndpointAuth'
> & {
  /**
   * Path to the file that starts the server, bundled as the function's code.
   */
  entry: string;
  /**
   * The authentication type of the function's endpoint.
   *
   * @default WebFunctionAuthType.APPLICATION_MANAGED
   */
  defaultEndpointAuth?: WebFunctionProps['defaultEndpointAuth'];
};

type InvokeTestFunctionOptions = {
  functionName: string;
  times?: number;
  invocationMode?: 'PARALLEL' | 'SEQUENTIAL';
  payload?: Record<string, unknown> | Array<Record<string, unknown>>;
};

type ErrorField = {
  name: string;
  message: string;
  stack: string;
};

type FunctionLog = {
  level: keyof typeof LogLevel;
  error: ErrorField;
} & { [key: string]: unknown };

type StackNameProps = {
  /**
   * Prefix for the stack name.
   */
  stackNamePrefix: string;
  /**
   * Name of the test.
   */
  testName: string;
};

interface TestStackProps {
  /**
   * Name of the test stack.
   */
  stackNameProps: StackNameProps;
  /**
   * Reference to the AWS CDK App object.
   * @default new App()
   */
  app?: App;
  /**
   * Reference to the AWS CDK Stack object.
   * @default new Stack(this.app, stackName)
   */
  stack?: Stack;
}

// #region X-Ray Trace Utils

type GetXRayTraceIdsOptions = {
  startTime: Date;
  resourceName: string;
  expectedTracesCount: number;
};

type XRayTraceDocumentParsed = {
  name: string;
  id: string;
  start_time: number;
  end_time?: number;
  // This flag may be set if the segment hasn't been fully processed
  // The trace may have already appeared in the `getTraceSummaries` response
  // but a segment may still be in_progress
  in_progress?: boolean;
  aws?: {
    request_id: string;
  };
  http?: {
    request: {
      url: string;
      method: string;
    };
    response?: {
      status: number;
      content_length?: number;
    };
  };
  origin?: string;
  resource_arn?: string;
  trace_id?: string;
  subsegments?: XRayTraceDocumentParsed[];
  annotations?: {
    [key: string]: string | boolean | number;
  };
  metadata?: {
    [key: string]: {
      [key: string]: unknown;
    };
  };
  fault?: boolean;
  cause?: {
    working_directory: string;
    exceptions: {
      message: string;
      type: string;
      remote: boolean;
      stack: {
        path: string;
        line: number;
        label: string;
      }[];
    }[];
  };
  exception: {
    message: string;
  };
  error?: boolean;
  namespace?: string;
};

type XRaySegmentParsed = {
  Id: string;
  Document: XRayTraceDocumentParsed;
};

type XRayTraceParsed = {
  Id: string;
  Segments: XRaySegmentParsed[];
};

type GetXRayTraceDetailsOptions = {
  /**
   * The trace IDs to get details for
   */
  traceIds: string[];
  /**
   * The expected number of segments in each trace
   */
  expectedSegmentsCount: number;
  /**
   * The name of the function that the trace is expected to be associated with
   */
  functionName: string;
};

/**
 * Enriched X-Ray trace document parsed with subsegments as a map
 */
type EnrichedXRayTraceDocumentParsed = Omit<
  XRayTraceDocumentParsed,
  'subsegments'
> & {
  subsegments: Map<string, XRayTraceDocumentParsed>;
};

// #endregion
// #region LogTailer

/**
 * Configuration options for the LogTailer.
 */
type LogTailerOptions = {
  /** Maximum time to wait without receiving log data before timing out (default: 60000ms) */
  maxIdleMs?: number;
  /** Number of ticks to wait after all expected invocations complete before stopping (default: 3) */
  cooldownTicks?: number;
  /** Expected number of Lambda invocations - enables auto-stop when all complete (default: 0 = manual stop) */
  expectedInvocations?: number;
};

type ParsedLog = {
  requestId?: string;
  function_request_id?: string;
  type?: string;
  record?: { requestId?: string };
  timestamp?: string;
  time?: string;
  [key: string]: unknown;
};

type SessionResult = {
  timestamp?: number | string;
  message?: string | object;
};

// #endregion

export type {
  EnrichedXRayTraceDocumentParsed,
  ErrorField,
  ExtraTestProps,
  FunctionLog,
  GetXRayTraceDetailsOptions,
  GetXRayTraceIdsOptions,
  InvokeTestFunctionOptions,
  LogTailerOptions,
  ParsedLog,
  SessionResult,
  StackNameProps,
  TestDynamodbTableProps,
  TestNodejsFunctionProps,
  TestStackProps,
  TestWebFunctionProps,
  XRaySegmentParsed,
  XRayTraceDocumentParsed,
  XRayTraceParsed,
};
