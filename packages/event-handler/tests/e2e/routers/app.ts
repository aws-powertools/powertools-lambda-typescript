import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { Router } from '@aws-lambda-powertools/event-handler/http';
import { binaryRouter } from './binaryRouter.js';
import { compressRouter } from './compressRouter.js';
import { corsRouter } from './corsRouter.js';
import { errorsRouter } from './errorsRouter.js';
import { methodsRouter } from './methodsRouter.js';
import { middlewareRouter } from './middlewareRouter.js';
import { multiValueHeadersRouter } from './multiValueHeadersRouter.js';
import { nestedRouter } from './nestedRouter.js';
import { paramsRouter } from './paramsRouter.js';
import { proxyResultRouter } from './proxyResultRouter.js';
import { storeRouter } from './storeRouter.js';

const app = new Router()
  .includeRouter(methodsRouter, { prefix: '/methods' })
  .includeRouter(paramsRouter, { prefix: '/params' })
  .includeRouter(errorsRouter, { prefix: '/errors' })
  .includeRouter(middlewareRouter, { prefix: '/middleware' })
  .includeRouter(nestedRouter, { prefix: '/nested' })
  .includeRouter(corsRouter, { prefix: '/cors' })
  .includeRouter(compressRouter, { prefix: '/compress' })
  .includeRouter(multiValueHeadersRouter, { prefix: '/multi-headers' })
  .includeRouter(binaryRouter, { prefix: '/binary' })
  .includeRouter(proxyResultRouter, { prefix: '/proxy-result' })
  .includeRouter(storeRouter, { prefix: '/store' });

// Request body parsing and headers
app.post('/echo', async ({ req }) => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `json()` returns `unknown`, but a parsed JSON body is always a `JSONValue`, which is what the handler has to return
  const body = (await req.json()) as JSONValue;
  const contentType = req.headers.get('content-type');
  const customHeader = req.headers.get('x-custom-header');
  const multiHeader = req.headers.get('x-multi-header');

  return {
    body,
    headers: {
      'content-type': contentType,
      'x-custom-header': customHeader,
      'x-multi-header': multiHeader,
    },
  };
});

app.post('/form', async ({ req }) => {
  const contentType = req.headers.get('content-type');
  const bodyText = await req.text();

  return {
    contentType,
    bodyLength: bodyText.length,
    received: true,
  };
});

// Custom response with status code and headers
app.get(
  '/custom-response',
  () =>
    new Response(JSON.stringify({ message: 'Custom response' }), {
      status: 201,
      headers: {
        'Content-Type': 'application/json',
        'X-Custom-Header': 'custom-value',
        'Cache-Control': 'max-age=3600',
      },
    })
);

// Root path
app.get('/', () => ({
  message: 'Root path',
  version: '1.0.0',
}));

export { app };
