import {
  IdempotencyConfig,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import type { Context } from 'aws-lambda';

type ClientRequest = {
  body: {
    id: string;
    data: {
      name: string;
    };
  };
};

type ResourceResponse = {
  statusCode: number;
  resourceId: string;
};

const SEVEN_DAYS = 7 * 24 * 60 * 60;

const persistenceStore = new DynamoDBPersistenceLayer({
  tableName: 'idempotencyTableName',
});
const config = new IdempotencyConfig({
  eventKeyJmesPath: 'body.id',
  payloadValidationJmesPath: 'body.data',
  expiresAfterSeconds: SEVEN_DAYS,
  throwOnNoIdempotencyKey: true,
});

export const handler = makeIdempotent(
  async (
    event: ClientRequest,
    _context: Context
  ): Promise<ResourceResponse> => {
    console.log({ created: event.body.data.name });

    return { statusCode: 200, resourceId: 'res_1' };
  },
  { persistenceStore, config }
);
