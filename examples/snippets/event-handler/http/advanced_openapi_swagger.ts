import { Router } from '@aws-lambda-powertools/event-handler/http';
import type { Context } from 'aws-lambda';
import { z } from 'zod';

const app = new Router();

app.post('/todos', ({ valid }) => ({ id: '123', ...valid.req.body }), {
  validation: { req: { body: z.object({ title: z.string() }) } },
  openapi: { summary: 'Create a todo', tags: ['todos'] },
});

app.enableSwagger({
  path: '/swagger', // (1)!
  title: 'Todos API',
  version: '1.0.0',
  securitySchemes: {
    apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' },
  },
  security: [{ apiKey: [] }],
});

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
