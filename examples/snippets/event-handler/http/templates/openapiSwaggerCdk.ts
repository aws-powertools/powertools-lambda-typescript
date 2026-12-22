import { Stack, type StackProps } from 'aws-cdk-lib';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import type { Construct } from 'constructs';

export class TodosApiStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    new NodejsFunction(this, 'TodosApiFunction', {
      runtime: Runtime.NODEJS_26_X,
      entry: './src/index.ts',
      handler: 'handler',
      bundling: {
        commandHooks: {
          beforeInstall: () => [],
          beforeBundling: () => [],
          afterBundling: (inputDir, outputDir) =>
            ['swagger-ui.css', 'swagger-ui-bundle.js'].map(
              (fileName) =>
                `cp "${inputDir}/node_modules/swagger-ui-dist/${fileName}" "${outputDir}"` // (1)!
            ),
        },
      },
    });
  }
}
