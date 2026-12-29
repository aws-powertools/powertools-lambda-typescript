import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { Router } from '@aws-lambda-powertools/event-handler/http';
import { cors } from '@aws-lambda-powertools/event-handler/http/middleware';

const corsRouter = new Router();

corsRouter.use(
  cors({
    origin: ['https://example.com', 'https://another.com'],
    allowMethods: ['GET', 'POST', 'PUT'],
    maxAge: 300,
    credentials: true,
  })
);

corsRouter.get('/data', () => ({
  message: 'CORS enabled response',
}));

corsRouter.post('/data', async ({ req }) => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `json()` returns `unknown`, but a parsed JSON body is always a `JSONValue`, which is what the handler has to return
  const body = (await req.json()) as JSONValue;
  return { received: body };
});

export { corsRouter };
