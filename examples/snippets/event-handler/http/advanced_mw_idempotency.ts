import { Router } from '@aws-lambda-powertools/event-handler/http';
import { idempotency } from '@aws-lambda-powertools/event-handler/http/middleware/idempotency';
import { IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import type { Context } from 'aws-lambda';

const persistenceStore = new DynamoDBPersistenceLayer({
  tableName: 'idempotencyTable',
});
const app = new Router();

app.post(
  '/orders',
  [
    idempotency({
      persistenceStore,
      config: new IdempotencyConfig({ expiresAfterSeconds: 3600 }),
    }),
  ],
  async ({ req }) => {
    const order = (await req.json()) as { item: string };

    return Response.json(
      { id: crypto.randomUUID(), ...order },
      { status: 201 }
    );
  }
);

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
