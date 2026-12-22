import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Annotations,
  CfnOutput,
  type CfnResource,
  Duration,
  RemovalPolicy,
  type Stack,
} from 'aws-cdk-lib';
import {
  WebFunction,
  WebFunctionAuthType,
  WebFunctionCode,
} from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { buildSync } from 'esbuild';
import { TEST_WEB_FUNCTION_RUNTIMES } from '../constants.js';
import { concatenateResourceName, getRuntimeKey } from '../helpers.js';
import type { TestStack } from '../TestStack.js';
import type { ExtraTestProps, TestWebFunctionProps } from '../types.js';

/**
 * The file the bundled code is written to, and that the runtime loads.
 */
const ENTRY_POINT = 'index.mjs';

/**
 * ID of the log group created for the function that empties the code bucket.
 */
const AUTO_DELETE_OBJECTS_LOG_GROUP_ID = 'AutoDeleteObjectsLogGroup';

/**
 * Sends the logs of the function that empties the code bucket to a log group
 * that carries the stack's tags.
 *
 * CDK creates that function once per stack, for the bucket that
 * `WebFunctionCode.fromAssetToManagedBucket()` creates. Without a log group of
 * its own, Lambda creates `/aws/lambda/<function name>` on the first write,
 * without tags, and nothing deletes it.
 *
 * The log group is kept when the stack is deleted, because the function runs
 * during the deletion and its logs arrive after the log group would be gone,
 * which makes Lambda create it again without tags. The tags let the account's
 * log group cleanup delete it once it expires.
 *
 * @param stack - The stack that contains the function
 * @param testName - The name of the test, used to name the log group
 */
const configureAutoDeleteObjectsLogGroup = (
  stack: Stack,
  testName: string
): void => {
  if (stack.node.tryFindChild(AUTO_DELETE_OBJECTS_LOG_GROUP_ID)) return;
  const handler = stack.node
    .tryFindChild('Custom::S3AutoDeleteObjectsCustomResourceProvider')
    ?.node.tryFindChild('Handler') as CfnResource | undefined;
  if (handler === undefined) return;

  const logGroup = new LogGroup(stack, AUTO_DELETE_OBJECTS_LOG_GROUP_ID, {
    logGroupName: `/aws/lambda/${testName}-AutoDeleteObjects`,
    retention: RetentionDays.ONE_DAY,
    removalPolicy: RemovalPolicy.RETAIN,
  });
  handler.addPropertyOverride('LoggingConfig.LogGroup', logGroup.logGroupName);
  handler.node.addDependency(logGroup);
};

/**
 * Bundles an entry file into a directory, as an ES module that the Web
 * Function runtime can load.
 *
 * @param entry - Path to the file that starts the server
 * @param runtimeName - Name of the Web Function runtime, e.g. `nodejs24.x`
 */
const bundle = (entry: string, runtimeName: string): string => {
  const outdir = mkdtempSync(join(tmpdir(), 'powertools-web-function-'));
  buildSync({
    entryPoints: [entry],
    outfile: join(outdir, ENTRY_POINT),
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    target: runtimeName.replace(/^nodejs(\d+)\.x$/, 'node$1'),
    mainFields: ['module', 'main'],
    banner: {
      js: `import { createRequire } from 'node:module';const require = createRequire(import.meta.url);`,
    },
    logLevel: 'error',
  });
  return outdir;
};

/**
 * A Lambda Web Function that can be used in tests.
 *
 * It bundles the entry file, sends its logs to log groups that expire after a
 * day and are deleted with the stack, and serves it on a public endpoint. It outputs the endpoint URL and
 * the log group name.
 */
class TestWebFunction extends WebFunction {
  public constructor(
    stack: TestStack,
    props: TestWebFunctionProps,
    extraProps: ExtraTestProps
  ) {
    const runtimeKey = getRuntimeKey();
    const runtime = TEST_WEB_FUNCTION_RUNTIMES[runtimeKey];
    if (runtime === undefined) {
      throw new Error(`Web Functions don't support the ${runtimeKey} runtime`);
    }
    const { entry, ...restProps } = props;
    const webFunctionName = concatenateResourceName({
      testName: stack.testName,
      resourceName: extraProps.nameSuffix,
    });
    const resourceId = randomUUID().substring(0, 5);

    // The function's log groups are deleted with the stack; CDK keeps them by
    // default
    const logGroup = new LogGroup(stack.stack, `log-${resourceId}`, {
      logGroupName: `/aws/lambda/${webFunctionName}`,
      retention: RetentionDays.ONE_DAY,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // Lambda writes the platform records of a Web Function, such as
    // `platform.initStart`, to the function's log group name plus `.local`
    const platformLogGroup = new LogGroup(
      stack.stack,
      `platform-log-${resourceId}`,
      {
        logGroupName: `/aws/lambda/${webFunctionName}.local`,
        retention: RetentionDays.ONE_DAY,
        removalPolicy: RemovalPolicy.DESTROY,
      }
    );
    // The function that copies the code runs when the stack is deleted, and
    // its logs arrive after the log group would be gone. Kept with the stack's
    // tags instead, so the account's log group cleanup deletes it once it
    // expires, rather than Lambda creating it again without tags
    const codeCopyLogGroup = new LogGroup(
      stack.stack,
      `code-copy-log-${resourceId}`,
      {
        logGroupName: `/aws/lambda/${webFunctionName}-CodeCopy`,
        retention: RetentionDays.ONE_DAY,
        removalPolicy: RemovalPolicy.RETAIN,
      }
    );
    super(stack.stack, `webfn-${resourceId}`, {
      timeout: Duration.seconds(30),
      defaultEndpointAuth: WebFunctionAuthType.APPLICATION_MANAGED,
      ...restProps,
      code: WebFunctionCode.fromAssetToManagedBucket(
        bundle(entry, runtime.name),
        { copyOptions: { logGroup: codeCopyLogGroup } }
      ),
      entryPoint: ENTRY_POINT,
      runtime,
      webFunctionName,
      logGroup,
    });
    // Delete the function before its log groups, so it can't write to a log
    // group that's already gone and make Lambda create it again
    this.node.addDependency(logGroup, platformLogGroup);
    configureAutoDeleteObjectsLogGroup(stack.stack, stack.testName);

    if (this.endpoint.authType === WebFunctionAuthType.APPLICATION_MANAGED) {
      Annotations.of(this.endpoint).acknowledgeWarning(
        '@aws-cdk/aws-lambda:webFunctionPublicEndpoint',
        'Test endpoints are public so tests can call them without signing requests, and are deleted with their stack'
      );
    }

    new CfnOutput(this, `${extraProps.nameSuffix}Url`, {
      value: `https://${this.endpoint.domainName}`,
    });
    new CfnOutput(this, `${extraProps.nameSuffix}LogGroup`, {
      value: logGroup.logGroupName,
    });
  }
}

export { TestWebFunction };
