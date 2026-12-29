import { join } from 'node:path';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { WebFunctionAuthType } from 'aws-cdk-lib/aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestWebFunction } from '../../src/resources/TestWebFunction.js';
import { TestStack } from '../../src/TestStack.js';

const entry = join(__dirname, 'TestNodejsFunction.test.functionCode.ts');

const createTestStack = () =>
  new TestStack({
    stackNameProps: {
      stackNamePrefix: 'TEST',
      testName: 'web-function',
    },
  });

describe('TestWebFunction', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('serves the bundled entry on a public endpoint', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs24x');
    const testStack = createTestStack();

    // Act
    new TestWebFunction(testStack, { entry }, { nameSuffix: 'WebFn' });

    // Assess
    const template = Template.fromStack(testStack.stack);
    template.hasResourceProperties('AWS::Lambda::WebFunctionRevision', {
      BuildConfig: {
        RuntimeConfig: { Runtime: 'nodejs24.x' },
      },
      ServiceConfig: {
        EnvironmentVariables: {
          AWS_LAMBDA_NODEJS_ENTRYPOINT: 'index.mjs',
        },
        TimeoutSeconds: 30,
      },
    });
    template.hasResourceProperties('AWS::Lambda::WebFunctionEndpoint', {
      AuthType: 'ApplicationManaged',
    });
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: `/aws/lambda/${testStack.testName}-WebFn`,
      RetentionInDays: 1,
    });
    const outputs = Object.keys(template.toJSON().Outputs);
    expect(outputs).toEqual(
      expect.arrayContaining([
        expect.stringContaining('WebFnUrl'),
        expect.stringContaining('WebFnLogGroup'),
      ])
    );
  });

  it('deletes the function log groups with the stack and keeps the others tagged', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs24x');
    const testStack = createTestStack();

    // Act
    new TestWebFunction(testStack, { entry }, { nameSuffix: 'WebFn' });

    // Assess
    const logGroups = Template.fromStack(testStack.stack).findResources(
      'AWS::Logs::LogGroup'
    );
    expect(
      Object.values(logGroups).map(({ DeletionPolicy, Properties }) => ({
        DeletionPolicy,
        LogGroupName: Properties.LogGroupName,
      }))
    ).toEqual(
      expect.arrayContaining([
        {
          DeletionPolicy: 'Delete',
          LogGroupName: `/aws/lambda/${testStack.testName}-WebFn`,
        },
        {
          DeletionPolicy: 'Delete',
          LogGroupName: `/aws/lambda/${testStack.testName}-WebFn.local`,
        },
        {
          DeletionPolicy: 'Retain',
          LogGroupName: `/aws/lambda/${testStack.testName}-WebFn-CodeCopy`,
        },
        {
          DeletionPolicy: 'Retain',
          LogGroupName: `/aws/lambda/${testStack.testName}-AutoDeleteObjects`,
        },
      ])
    );
    expect(Object.keys(logGroups)).toHaveLength(4);
  });

  it('deletes the function before the log groups it writes to', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs24x');
    const testStack = createTestStack();

    // Act
    new TestWebFunction(testStack, { entry }, { nameSuffix: 'WebFn' });

    // Assess
    const template = Template.fromStack(testStack.stack);
    const logGroupIds = [
      `/aws/lambda/${testStack.testName}-WebFn`,
      `/aws/lambda/${testStack.testName}-WebFn.local`,
    ].map(
      (LogGroupName) =>
        Object.keys(
          template.findResources('AWS::Logs::LogGroup', {
            Properties: { LogGroupName },
          })
        )[0]
    );
    for (const type of [
      'AWS::Lambda::WebFunction',
      'AWS::Lambda::WebFunctionRevision',
    ]) {
      expect(Object.values(template.findResources(type))).toEqual([
        expect.objectContaining({
          DependsOn: expect.arrayContaining(logGroupIds),
        }),
      ]);
    }
  });

  it('sends the logs of the function that empties the code bucket to its own log group', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs24x');
    const testStack = createTestStack();

    // Act
    new TestWebFunction(testStack, { entry }, { nameSuffix: 'WebFn' });
    new TestWebFunction(testStack, { entry }, { nameSuffix: 'OtherWebFn' });

    // Assess
    const template = Template.fromStack(testStack.stack);
    const [logGroupId] = Object.keys(
      template.findResources('AWS::Logs::LogGroup', {
        Properties: {
          LogGroupName: `/aws/lambda/${testStack.testName}-AutoDeleteObjects`,
        },
      })
    );
    const handlers = Object.entries(
      template.findResources('AWS::Lambda::Function')
    )
      .filter(([id]) => id.startsWith('CustomS3AutoDeleteObjects'))
      .map(([, handler]) => handler);
    expect(handlers).toEqual([
      expect.objectContaining({
        DependsOn: expect.arrayContaining([logGroupId]),
        Properties: expect.objectContaining({
          LoggingConfig: { LogGroup: { Ref: logGroupId } },
        }),
      }),
    ]);
  });

  it('acknowledges the warning about the public endpoint', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs24x');
    const testStack = createTestStack();

    // Act
    new TestWebFunction(testStack, { entry }, { nameSuffix: 'WebFn' });

    // Assess
    expect(
      Annotations.fromStack(testStack.stack).findWarning(
        '*',
        Match.stringLikeRegexp('APPLICATION_MANAGED')
      )
    ).toHaveLength(0);
  });

  it('serves the endpoint with the auth type passed in', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs24x');
    const testStack = createTestStack();

    // Act
    new TestWebFunction(
      testStack,
      { entry, defaultEndpointAuth: WebFunctionAuthType.IAM_AUTH },
      { nameSuffix: 'WebFn' }
    );

    // Assess
    Template.fromStack(testStack.stack).hasResourceProperties(
      'AWS::Lambda::WebFunctionEndpoint',
      { AuthType: 'IamAuth' }
    );
  });

  it('throws when Web Functions do not support the runtime', () => {
    // Prepare
    vi.stubEnv('RUNTIME', 'nodejs22x');
    const testStack = createTestStack();

    // Act & Assess
    expect(
      () => new TestWebFunction(testStack, { entry }, { nameSuffix: 'WebFn' })
    ).toThrow("Web Functions don't support the nodejs22x runtime");
  });
});
