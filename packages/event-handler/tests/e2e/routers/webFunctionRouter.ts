import { setTimeout as sleep } from 'node:timers/promises';
import { InvokeStore } from '@aws/lambda-invoke-store';
import type { JSONObject } from '@aws-lambda-powertools/commons/types';
import { isString } from '@aws-lambda-powertools/commons/typeutils';
import { Router } from '@aws-lambda-powertools/event-handler/http';
import { metrics as metricsMiddleware } from '@aws-lambda-powertools/event-handler/http/middleware/metrics';
import type { Middleware } from '@aws-lambda-powertools/event-handler/types';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';
import { captureJsonStdout } from '@aws-lambda-powertools/testing-utils/utils/handler';

const logger = new Logger({ serviceName: 'web-function-e2e' });
const metrics = new Metrics({
  namespace: 'PowertoolsE2E',
  serviceName: 'web-function-e2e',
});

const capturedStdout = captureJsonStdout<JSONObject>();

/**
 * Adds the EMF blobs that Metrics wrote for the request to the response.
 *
 * Registered before the metrics middleware, so it runs after that middleware
 * has published the metrics.
 */
const returnEmfBlobs: Middleware = async ({ reqCtx, next }) => {
  await next();
  const webRequestId = reqCtx.req.headers.get('lambda-web-request-id');

  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `json()` returns `unknown`, but the only route that uses this middleware returns a JSON object
  const body = (await reqCtx.res.json()) as JSONObject;

  return {
    ...body,
    emfBlobs: capturedStdout.filter(
      (blob) => blob.webRequestId === webRequestId
    ),
  };
};

const webFunctionRouter = new Router();

webFunctionRouter.get('/context', async ({ req, context, responseType }) => {
  const store = await InvokeStore.getInstanceAsync();

  return {
    awsRequestId: context.awsRequestId,
    webRequestId: req.headers.get('lambda-web-request-id'),
    storeRequestId: store.getRequestId(),
    remainingTimeInMillis: context.getRemainingTimeInMillis(),
    responseType,
  };
});

let inFlight = 0;

// Holds the request open so that concurrent requests overlap in one
// environment, and reports how many were in flight to show that they did
webFunctionRouter.get('/isolation/:id', async ({ params, context }) => {
  inFlight++;
  let maxInFlight = inFlight;
  try {
    logger.setCorrelationId(params.id);
    for (let step = 0; step < 5; step++) {
      await sleep(50 + Math.random() * 100);
      maxInFlight = Math.max(maxInFlight, inFlight);
    }
    const store = await InvokeStore.getInstanceAsync();
    const correlationId = logger.getCorrelationId();

    return {
      id: params.id,
      correlationId: isString(correlationId) ? correlationId : null,
      awsRequestId: context.awsRequestId,
      storeRequestId: store.getRequestId(),
      maxInFlight,
    };
  } finally {
    inFlight--;
  }
});

webFunctionRouter.get('/logger', ({ req }) => {
  const webRequestId = req.headers.get('lambda-web-request-id');
  logger.info('logging without a Lambda context');

  return {
    webRequestId,
    logs: capturedStdout.filter(
      (log) => log.function_request_id === webRequestId
    ),
  };
});

webFunctionRouter.get(
  '/metrics',
  [returnEmfBlobs, metricsMiddleware(metrics)],
  ({ req }) => ({
    webRequestId: req.headers.get('lambda-web-request-id'),
    xForwardedFor: req.headers.get('x-forwarded-for'),
  })
);

webFunctionRouter.get('/stream', () => {
  let sent = 0;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent === 5) {
        controller.close();
        return;
      }
      if (sent > 0) await sleep(400);
      controller.enqueue(encoder.encode(`chunk-${sent}\n`));
      sent++;
    },
  });

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain' },
  });
});

webFunctionRouter.get(
  '/binary',
  () =>
    new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a]), {
      headers: { 'Content-Type': 'image/png' },
    })
);

export { webFunctionRouter };
