import { setTimeout as sleep } from 'node:timers/promises';
import { InvokeStore } from '@aws/lambda-invoke-store';
import { Router } from '@aws-lambda-powertools/event-handler/http';
import { metrics as metricsMiddleware } from '@aws-lambda-powertools/event-handler/http/middleware/metrics';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';

const logger = new Logger({ serviceName: 'web-function-e2e' });
const metrics = new Metrics({
  namespace: 'PowertoolsE2E',
  serviceName: 'web-function-e2e',
});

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

    return {
      id: params.id,
      correlationId: logger.getCorrelationId() as string,
      awsRequestId: context.awsRequestId,
      storeRequestId: store.getRequestId(),
      maxInFlight,
    };
  } finally {
    inFlight--;
  }
});

webFunctionRouter.get('/metrics', [metricsMiddleware(metrics)], ({ req }) => ({
  webRequestId: req.headers.get('lambda-web-request-id'),
  xForwardedFor: req.headers.get('x-forwarded-for'),
}));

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
