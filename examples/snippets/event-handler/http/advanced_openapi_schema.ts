import {
  HttpStatusCodes,
  Router,
} from '@aws-lambda-powertools/event-handler/http';
import { buildOpenAPIDocument } from '@aws-lambda-powertools/event-handler/http/openapi';
import type { Context } from 'aws-lambda';
import { z } from 'zod';

export const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument }); // (1)!

const Todo = z
  .object({
    id: z.string(),
    title: z.string(),
    completed: z.boolean(),
  })
  .meta({ id: 'Todo' }); // (2)!

app.get(
  '/todos/:todoId',
  ({ valid }) => ({
    id: valid.req.path.todoId,
    title: 'Buy milk',
    completed: false,
  }),
  {
    validation: {
      req: { path: z.object({ todoId: z.string().describe('The todo id') }) },
      res: { body: Todo },
    },
    openapi: {
      summary: 'Get a todo', // (3)!
      tags: ['todos'],
      responses: {
        [HttpStatusCodes.OK]: { description: 'The todo' },
        [HttpStatusCodes.NOT_FOUND]: { description: 'Todo not found' },
      },
    },
  }
);

app.get('/health', () => ({ status: 'ok' }), {
  openapi: { includeInDocument: false }, // (4)!
});

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
