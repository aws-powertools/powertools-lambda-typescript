import {
  IdempotencyConfig,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import { kafkaConsumer, SchemaType } from '@aws-lambda-powertools/kafka';
import type {
  ConsumerRecord,
  SchemaConfig,
} from '@aws-lambda-powertools/kafka/types';
import { Logger } from '@aws-lambda-powertools/logger';
import { com } from './samples/user.generated.js'; // protobuf generated class

const logger = new Logger({ serviceName: 'kafka-consumer' });
const persistenceStore = new DynamoDBPersistenceLayer({
  tableName: 'IdempotencyTable',
});
const config = new IdempotencyConfig({
  eventKeyJmesPath: '[topic, partition, offset]',
});

const schemaConfig = {
  value: {
    type: SchemaType.PROTOBUF,
    schema: com.example.User,
  },
} satisfies SchemaConfig;

const processRecord = makeIdempotent(
  async ({
    value: user,
    topic,
    partition,
    offset,
  }: ConsumerRecord<unknown, com.example.IUser>) => {
    logger.info('processing user', {
      user,
      meta: {
        topic,
        partition,
        offset,
      },
    });

    // ...your business logic here

    return {
      success: true,
      user,
    };
  },
  {
    persistenceStore,
    config,
  }
);

export const handler = kafkaConsumer<unknown, com.example.IUser>(
  async (event, context) => {
    config.registerLambdaContext(context);

    for (const record of event.records) {
      await processRecord(record);
    }
  },
  schemaConfig
);
