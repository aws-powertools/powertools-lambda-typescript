import {
  HttpStatusCodes,
  Router,
} from '@aws-lambda-powertools/event-handler/http';
import type { Context } from 'aws-lambda';
import { z } from 'zod';

const app = new Router();

const Todo = z
  .object({
    id: z.string(),
    title: z.string(),
    completed: z.boolean(),
  })
  .meta({ id: 'Todo' }); // (1)!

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
      summary: 'Get a todo', // (2)!
      tags: ['todos'],
      responses: {
        [HttpStatusCodes.OK]: { description: 'The todo' },
        [HttpStatusCodes.NOT_FOUND]: { description: 'Todo not found' },
      },
    },
  }
);

app.get('/health', () => ({ status: 'ok' }), {
  openapi: { includeInSchema: false }, // (3)!
});

export const handler = async (event: unknown, context: Context) => {
  const schema = app.getOpenAPISchema({
    title: 'Todos API',
    version: '1.0.0',
    servers: [{ url: 'https://api.example.com' }],
  });
  console.log(JSON.stringify(schema));

  return app.resolve(event, context);
};
