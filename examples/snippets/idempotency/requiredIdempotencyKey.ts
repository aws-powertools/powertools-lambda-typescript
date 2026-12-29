import {
  IdempotencyConfig,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';

const persistenceStore = new DynamoDBPersistenceLayer({
  tableName: 'IdempotencyTable',
});

// Throws when both "user"."uid" and "orderId" are missing
const config = new IdempotencyConfig({
  eventKeyJmesPath: '[user.uid, orderId]',
  throwOnNoIdempotencyKey: true,
});

export const handler = makeIdempotent((_event: unknown) => ({}), {
  persistenceStore,
  config,
});
