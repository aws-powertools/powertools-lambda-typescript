import {
  BatchProcessor,
  EventType,
  processPartialResponse,
} from '@aws-lambda-powertools/batch';
import {
  IdempotencyConfig,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import type { SQSHandler, SQSRecord } from 'aws-lambda';

type ApiJob = {
  jobId: string;
  target: string;
};

const ONE_HOUR = 60 * 60;

const processor = new BatchProcessor(EventType.SQS);
const persistenceStore = new DynamoDBPersistenceLayer({
  tableName: 'idempotencyTableName',
});
const config = new IdempotencyConfig({
  eventKeyJmesPath: 'jobId',
  expiresAfterSeconds: ONE_HOUR,
  throwOnNoIdempotencyKey: true,
});

const callDownstreamApi = makeIdempotent(
  async (job: ApiJob) => {
    console.log({ jobId: job.jobId, target: job.target });

    return { called: true };
  },
  { persistenceStore, config }
);

const recordHandler = async (record: SQSRecord) => {
  const job: ApiJob = JSON.parse(record.body);

  return callDownstreamApi(job);
};

export const handler: SQSHandler = async (event, context) => {
  config.registerLambdaContext(context);

  return processPartialResponse(event, recordHandler, processor, {
    context,
    throwOnFullBatchFailure: false,
  });
};
