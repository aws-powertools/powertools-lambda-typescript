import { Router } from '@aws-lambda-powertools/event-handler/http';
import { buildOpenAPIDocument } from '@aws-lambda-powertools/event-handler/http/openapi';
import { toStandardJsonSchema } from '@valibot/to-json-schema';
import type { Context } from 'aws-lambda';
import * as v from 'valibot';

export const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });

const Todo = toStandardJsonSchema(
  v.object({
    id: v.string(),
    title: v.string(),
    completed: v.boolean(),
  })
);

app.post('/todos', ({ valid }) => valid.req.body, {
  validation: { req: { body: Todo }, res: { body: Todo } },
});

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
