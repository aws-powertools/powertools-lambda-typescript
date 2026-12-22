import { Router } from '@aws-lambda-powertools/event-handler/http';
import { compress } from '@aws-lambda-powertools/event-handler/http/middleware';

const compressRouter = new Router();

// Applied per route because middleware from an included router runs for every
// route of the parent router, and compress buffers the response body
const compressMiddleware = compress({ threshold: 100 }); // 100 byte threshold for testing

compressRouter.get('/large', [compressMiddleware], () => ({
  message: 'This is a large response that should be compressed',
  data: 'x'.repeat(200), // ~260 bytes, exceeds threshold
}));

compressRouter.get('/small', [compressMiddleware], () => ({
  message: 'Small', // ~20 bytes, below threshold
}));

export { compressRouter };
