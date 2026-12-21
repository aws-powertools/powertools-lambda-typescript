import { join } from 'node:path';
import {
  defaultArchitecture,
  getArchitectureKey,
  getRuntimeKey,
  TEST_WEB_FUNCTION_RUNTIMES,
  TestStack,
} from '@aws-lambda-powertools/testing-utils';
import { TestWebFunction } from '@aws-lambda-powertools/testing-utils/resources/web-function';
import {
  CloudWatchLogsClient,
  FilterLogEventsCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  RESOURCE_NAME_PREFIX,
  STACK_OUTPUT_WEB_FUNCTION_LOG_GROUP,
  STACK_OUTPUT_WEB_FUNCTION_URL,
  WEB_FUNCTION_NAME_SUFFIX,
} from './constants.js';

const lambdaFunctionCodeFilePath = join(
  __dirname,
  'webFunction.test.FunctionCode.ts'
);

/**
 * Finds the EMF blob that the Metrics middleware emitted for a request.
 *
 * Logs reach CloudWatch a few seconds after the request, so this polls until
 * the blob shows up.
 *
 * @param logGroupName - The log group of the Web Function
 * @param webRequestId - The `lambda-web-request-id` of the request
 */
const findEmfBlob = async (
  logGroupName: string,
  webRequestId: string
): Promise<Record<string, unknown>> => {
  const client = new CloudWatchLogsClient({});
  return await vi.waitFor(
    async () => {
      const { events = [] } = await client.send(
        new FilterLogEventsCommand({
          logGroupName,
          filterPattern: `"${webRequestId}"`,
          startTime: Date.now() - 15 * 60 * 1000,
        })
      );
      for (const { message = '' } of events) {
        const blob = JSON.parse(message) as Record<string, unknown>;
        if (blob._aws !== undefined) return blob;
      }
      throw new Error(`No EMF blob logged for ${webRequestId}`);
    },
    { timeout: 120_000, interval: 5_000 }
  );
};

/**
 * End-to-end tests for the HTTP event handler on Lambda Web Functions
 *
 * These tests deploy a Router served with `serve()` as a Web Function and
 * verify its behavior by making HTTP requests to the function's endpoint.
 *
 * Web Functions don't support every runtime in the test matrix and have no
 * architecture setting, so the suite only runs on the supported runtimes and
 * the default architecture.
 */
describe.skipIf(
  TEST_WEB_FUNCTION_RUNTIMES[getRuntimeKey()] === undefined ||
    getArchitectureKey() !== defaultArchitecture
)('HTTP Event Handler on Lambda Web Functions E2E tests', () => {
  const testStack = new TestStack({
    stackNameProps: {
      stackNamePrefix: RESOURCE_NAME_PREFIX,
      testName: 'WebFunction',
    },
  });

  let baseUrl: string;
  let logGroupName: string;

  beforeAll(async () => {
    // Prepare
    new TestWebFunction(
      testStack,
      { entry: lambdaFunctionCodeFilePath },
      { nameSuffix: WEB_FUNCTION_NAME_SUFFIX }
    );

    // Act
    await testStack.deploy();

    // Assess
    baseUrl = testStack.findAndGetStackOutputValue(
      STACK_OUTPUT_WEB_FUNCTION_URL
    );
    logGroupName = testStack.findAndGetStackOutputValue(
      STACK_OUTPUT_WEB_FUNCTION_LOG_GROUP
    );

    console.log(`Deployed Web Function URL: ${baseUrl}`);
  }, 900_000);

  describe('Routing', () => {
    it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
      'handles %s requests',
      async (method) => {
        // Act
        const response = await fetch(`${baseUrl}/methods`, { method });
        const data = (await response.json()) as { method: string };

        // Assess
        expect(response.status).toBe(200);
        expect(data.method).toBe(method);
      }
    );

    it('returns the headers but no body for HEAD requests', async () => {
      // Act
      const response = await fetch(`${baseUrl}/methods`, { method: 'HEAD' });

      // Assess
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(
        'application/json'
      );
      expect(await response.text()).toBe('');
    });

    it('handles the root path', async () => {
      // Act
      const response = await fetch(`${baseUrl}/`);
      const data = await response.json();

      // Assess
      expect(response.status).toBe(200);
      expect(data).toEqual({ message: 'Root path', version: '1.0.0' });
    });

    it('extracts URL-encoded path parameters', async () => {
      // Act
      const response = await fetch(
        `${baseUrl}/params/users/${encodeURIComponent('John Doe')}/posts/456`
      );
      const data = await response.json();

      // Assess
      expect(response.status).toBe(200);
      expect(data).toEqual({ userId: 'John Doe', postId: '456' });
    });

    it('extracts single, repeated, and empty query parameters', async () => {
      // Act
      const response = await fetch(
        `${baseUrl}/params/search?q=&limit=10&filter=active&filter=published`
      );
      const data = await response.json();

      // Assess
      expect(response.status).toBe(200);
      expect(data).toEqual({
        query: '',
        limit: '10',
        filters: ['active', 'published'],
      });
    });

    it('routes requests to a nested router', async () => {
      // Act
      const response = await fetch(`${baseUrl}/nested/create`, {
        method: 'POST',
        body: JSON.stringify({ name: 'test', value: 123 }),
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await response.json();

      // Assess
      expect(response.status).toBe(200);
      expect(data).toEqual({
        nested: true,
        created: { name: 'test', value: 123 },
      });
    });
  });

  describe('Requests', () => {
    it('reads the JSON body and headers of a request', async () => {
      // Act
      const response = await fetch(`${baseUrl}/echo`, {
        method: 'POST',
        body: JSON.stringify({ test: 'data', value: 123 }),
        headers: {
          'Content-Type': 'application/json',
          'X-Custom-Header': 'header-value',
          'X-Multi-Header': 'value1, value2',
        },
      });
      const data = await response.json();

      // Assess
      expect(response.status).toBe(200);
      expect(data).toEqual({
        body: { test: 'data', value: 123 },
        headers: {
          'content-type': 'application/json',
          'x-custom-header': 'header-value',
          'x-multi-header': 'value1, value2',
        },
      });
    });

    it('reads a form-encoded body', async () => {
      // Prepare
      const body = new URLSearchParams({
        username: 'testuser',
        email: 'test@example.com',
      }).toString();

      // Act
      const response = await fetch(`${baseUrl}/form`, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      const data = await response.json();

      // Assess
      expect(response.status).toBe(200);
      expect(data).toEqual({
        contentType: 'application/x-www-form-urlencoded',
        bodyLength: body.length,
        received: true,
      });
    });

    it('reads a binary body without changing its size', async () => {
      // Prepare
      const image = Uint8Array.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);

      // Act
      const response = await fetch(`${baseUrl}/binary/image`, {
        method: 'POST',
        body: image,
        headers: { 'Content-Type': 'image/png' },
      });
      const data = (await response.json()) as {
        contentType: string;
        received: boolean;
      };

      // Assess
      expect(response.status).toBe(200);
      expect(data.contentType).toBe('image/png');
      expect(data.received).toBe(true);
    });
  });

  describe('Errors', () => {
    it.each([
      { path: '400', status: 400, error: 'Bad Request' },
      { path: '401', status: 401, error: 'UnauthorizedError' },
      { path: '403', status: 403, error: 'ForbiddenError' },
      { path: '405', status: 405, error: 'MethodNotAllowedError' },
      { path: '500', status: 500, error: 'InternalServerError' },
      { path: 'generic', status: 500, error: 'Internal Server Error' },
    ])('returns $status for /errors/$path', async ({ path, status, error }) => {
      // Act
      const response = await fetch(`${baseUrl}/errors/${path}`);
      const data = (await response.json()) as { error: string };

      // Assess
      expect(response.status).toBe(status);
      expect(data.error).toBe(error);
    });

    it('uses the custom not found handler for unmatched routes', async () => {
      // Act
      const response = await fetch(`${baseUrl}/errors/nonexistent-route`);
      const data = await response.json();

      // Assess
      expect(response.status).toBe(404);
      expect(data).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'Custom not found handler',
      });
    });

    it('returns 500 when the handler fails to parse the body', async () => {
      // Act
      const response = await fetch(`${baseUrl}/echo`, {
        method: 'POST',
        body: '{invalid json}',
        headers: { 'Content-Type': 'application/json' },
      });

      // Assess
      expect(response.status).toBe(500);
    });
  });

  describe('Middleware', () => {
    it('replaces the response from a middleware', async () => {
      // Act
      const response = await fetch(`${baseUrl}/middleware`);
      const data = (await response.json()) as { message: string };

      // Assess
      expect(response.status).toBe(200);
      expect(data.message).toBe('Middleware applied');
    });

    it('answers CORS preflight requests', async () => {
      // Act
      const response = await fetch(`${baseUrl}/cors/data`, {
        method: 'OPTIONS',
        headers: {
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
          Origin: 'https://example.com',
        },
      });

      // Assess
      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe(
        'https://example.com'
      );
      expect(response.headers.get('access-control-allow-methods')).toContain(
        'POST'
      );
      expect(response.headers.get('access-control-max-age')).toBe('300');
    });

    it('adds CORS headers to responses', async () => {
      // Act
      const response = await fetch(`${baseUrl}/cors/data`, {
        headers: { Origin: 'https://example.com' },
      });

      // Assess
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(
        'https://example.com'
      );
      expect(response.headers.get('access-control-allow-credentials')).toBe(
        'true'
      );
    });

    it('compresses responses above the threshold', async () => {
      // Act
      const response = await fetch(`${baseUrl}/compress/large`, {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      const data = (await response.json()) as { data: string };

      // Assess
      expect(response.status).toBe(200);
      expect(response.headers.get('content-encoding')).toBe('gzip');
      expect(data.data).toBe('x'.repeat(200));
    });

    it('does not compress responses below the threshold', async () => {
      // Act
      const response = await fetch(`${baseUrl}/compress/small`, {
        headers: { 'Accept-Encoding': 'gzip' },
      });

      // Assess
      expect(response.status).toBe(200);
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(await response.json()).toEqual({ message: 'Small' });
    });

    it('keeps request-scoped and shared store values', async () => {
      // Act
      const [first, second] = (await Promise.all([
        fetch(`${baseUrl}/store/both`).then((res) => res.json()),
        fetch(`${baseUrl}/store/both`).then((res) => res.json()),
      ])) as { requestId: string }[];

      // Assess
      expect(first).toEqual({
        requestId: expect.any(String),
        appName: 'powertools-e2e',
        version: 42,
      });
      expect(second.requestId).not.toBe(first.requestId);
    });
  });

  describe('Responses', () => {
    it('returns a custom status code and headers', async () => {
      // Act
      const response = await fetch(`${baseUrl}/custom-response`);

      // Assess
      expect(response.status).toBe(201);
      expect(response.headers.get('x-custom-header')).toBe('custom-value');
      expect(response.headers.get('cache-control')).toBe('max-age=3600');
      expect(await response.json()).toEqual({ message: 'Custom response' });
    });

    it('returns 204 responses without a body', async () => {
      // Act
      const response = await fetch(`${baseUrl}/proxy-result/deleted`, {
        method: 'DELETE',
      });

      // Assess
      expect(response.status).toBe(204);
      expect(await response.text()).toBe('');
    });

    it('returns every Set-Cookie header', async () => {
      // Act
      const response = await fetch(`${baseUrl}/multi-headers/set-cookies`);

      // Assess
      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie()).toEqual([
        'session=abc123; Path=/; HttpOnly',
        'preferences=darkMode; Path=/; Max-Age=31536000',
        'tracking=xyz789; Path=/; Secure; SameSite=Strict',
      ]);
    });

    it('returns binary bodies unchanged', async () => {
      // Act
      const response = await fetch(`${baseUrl}/web-function/binary`);

      // Assess
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(
        Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a])
      );
    });

    it('streams the response body as the handler produces it', async () => {
      // Prepare
      const arrivals: number[] = [];
      let text = '';
      const decoder = new TextDecoder();

      // Act
      const response = await fetch(`${baseUrl}/web-function/stream`);
      for await (const chunk of response.body ?? []) {
        arrivals.push(performance.now());
        text += decoder.decode(chunk, { stream: true });
      }

      // Assess
      expect(response.status).toBe(200);
      expect(text).toBe(
        ['chunk-0', 'chunk-1', 'chunk-2', 'chunk-3', 'chunk-4', ''].join('\n')
      );
      // The handler waits 400 ms between chunks, so a buffered body would
      // arrive all at once
      expect((arrivals.at(-1) ?? 0) - arrivals[0]).toBeGreaterThan(1_000);
    });
  });

  describe('Web Function runtime', () => {
    it('uses the lambda-web-request-id header as the request ID', async () => {
      // Act
      const response = await fetch(`${baseUrl}/web-function/context`);
      const data = (await response.json()) as {
        awsRequestId: string;
        webRequestId: string;
        storeRequestId: string;
        remainingTimeInMillis: number;
        responseType: string;
      };

      // Assess
      expect(response.status).toBe(200);
      expect(data.responseType).toBe('WebFunction');
      expect(data.webRequestId).toEqual(expect.any(String));
      expect(data.awsRequestId).toBe(data.webRequestId);
      expect(data.storeRequestId).toBe(data.webRequestId);
      expect(data.remainingTimeInMillis).toBeGreaterThan(0);
      expect(data.remainingTimeInMillis).toBeLessThanOrEqual(30_000);
    });

    it('keeps Powertools state per request across concurrent requests', async () => {
      // Prepare
      const ids = Array.from({ length: 50 }, (_, index) => `request-${index}`);
      const sendRound = () =>
        Promise.all(
          ids.map(async (id) => {
            const response = await fetch(
              `${baseUrl}/web-function/isolation/${id}`
            );
            expect(response.status).toBe(200);
            return (await response.json()) as {
              id: string;
              correlationId: string;
              awsRequestId: string;
              storeRequestId: string;
              maxInFlight: number;
            };
          })
        );

      // Act
      // Lambda spreads a burst across many environments, so send rounds until
      // requests overlap in one environment, checking isolation in each round
      let overlapped = false;
      for (let round = 0; round < 5 && !overlapped; round++) {
        const results = await sendRound();

        // Assess
        for (const result of results) {
          expect(result.correlationId).toBe(result.id);
          expect(result.storeRequestId).toBe(result.awsRequestId);
        }
        expect(
          new Set(results.map(({ awsRequestId }) => awsRequestId)).size
        ).toBe(ids.length);
        overlapped = results.some(({ maxInFlight }) => maxInFlight > 1);
      }
      expect(overlapped).toBe(true);
    }, 60_000);

    it('emits webRequestId and the client IP in the metrics metadata', async () => {
      // Prepare
      const spoofedIp = '203.0.113.7';

      // Act
      const response = await fetch(`${baseUrl}/web-function/metrics`, {
        headers: { 'X-Forwarded-For': spoofedIp },
      });
      const { webRequestId, xForwardedFor } = (await response.json()) as {
        webRequestId: string;
        xForwardedFor: string;
      };
      const blob = await findEmfBlob(logGroupName, webRequestId);

      // Assess
      expect(response.status).toBe(200);
      const clientIp = xForwardedFor.split(',').at(-1)?.trim();
      expect(clientIp).not.toBe(spoofedIp);
      expect(blob).toEqual(
        expect.objectContaining({
          webRequestId,
          ipAddress: clientIp,
          httpMethod: 'GET',
          path: '/web-function/metrics',
          statusCode: '200',
          route: 'GET /web-function/metrics',
        })
      );
    }, 150_000);
  });

  afterAll(async () => {
    if (!process.env.DISABLE_TEARDOWN) {
      await testStack.destroy();
    }
  }, 900_000);
});
