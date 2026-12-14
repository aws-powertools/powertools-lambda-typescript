import {
  IdempotencyConfig,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import type { Context } from 'aws-lambda';

type Job = {
  jobId: string;
  target: string;
};

type ApiResult = {
  resultId: string;
};

type JobResult = {
  status: string;
  resultId: string;
};

const persistenceStore = new DynamoDBPersistenceLayer({
  tableName: 'idempotencyTableName',
});
const config = new IdempotencyConfig({
  eventKeyJmesPath: 'jobId',
  throwOnNoIdempotencyKey: true,
});

const callDownstreamApi = makeIdempotent(
  async (job: Job): Promise<ApiResult> => ({ resultId: `res-${job.jobId}` }),
  { persistenceStore, config }
);

const recordSuccess = async (job: Job, result: ApiResult): Promise<void> => {
  console.log({ jobId: job.jobId, status: 'DONE', resultId: result.resultId });
};

export const handler = async (
  job: Job,
  context: Context
): Promise<JobResult> => {
  config.registerLambdaContext(context);

  const result = await callDownstreamApi(job);
  await recordSuccess(job, result);

  return { status: 'DONE', resultId: result.resultId };
};
