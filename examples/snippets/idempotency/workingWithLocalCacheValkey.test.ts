import type { Context } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { handler } from './cachePersistenceLayerValkey.js';

vi.hoisted(() => {
  process.env.CACHE_ENDPOINT = 'localhost';
  process.env.CACHE_PORT = '6379';
});

const context = {
  callbackWaitsForEmptyEventLoop: true,
  functionVersion: '$LATEST',
  functionName: 'foo-bar-function',
  memoryLimitInMB: '128',
  logGroupName: '/aws/lambda/foo-bar-function-123456abcdef',
  logStreamName: '2021/03/09/[$LATEST]abcdef123456abcdef123456abcdef123456',
  invokedFunctionArn:
    'arn:aws:lambda:eu-west-1:123456789012:function:foo-bar-function',
  awsRequestId: 'c6af9ac6-7b61-11e6-9a41-93e812345678',
  getRemainingTimeInMillis: () => 1234,
  done: () => console.log('Done!'),
  fail: () => console.log('Failed!'),
  succeed: () => console.log('Succeeded!'),
} satisfies Context;

describe('Idempotent handler', () => {
  it('returns the same response', async () => {
    // Prepare
    const event = {
      foo: 'bar',
    };

    // Act
    const response = await handler(event, context);
    const replayedResponse = await handler(event, context);

    // Assess
    expect(response).toEqual({
      paymentId: expect.any(String),
      message: 'success',
      statusCode: 200,
    });
    expect(replayedResponse).toEqual(response);
  });
});
