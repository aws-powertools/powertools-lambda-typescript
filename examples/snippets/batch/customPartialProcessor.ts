import {
  BasePartialBatchProcessor,
  EventType,
  processPartialResponse,
} from '@aws-lambda-powertools/batch';
import type {
  BaseRecord,
  FailureResponse,
  SuccessResponse,
} from '@aws-lambda-powertools/batch/types';
import { Logger } from '@aws-lambda-powertools/logger';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import type { SQSHandler, SQSRecord } from 'aws-lambda';

const tableName = process.env.TABLE_NAME || 'table-not-found';
const logger = new Logger();

class MyPartialProcessor extends BasePartialBatchProcessor {
  readonly #client = new DynamoDBClient({});
  readonly #tableName: string;

  public constructor(tableName: string) {
    super(EventType.SQS);
    this.#tableName = tableName;
  }

  /**
   * It's called once, **before** processing the batch.
   *
   * Calling the parent method clears the results of the previous batch.
   */
  public prepare(): void {
    super.prepare();
    logger.info('Processing batch', { records: this.records.length });
  }

  /**
   * It's called once, **after** processing the batch.
   *
   * Calling the parent method adds the failed records to the response.
   */
  public clean(): void {
    logger.info('Processed batch', {
      succeeded: this.successMessages.length,
      failed: this.failureMessages.length,
    });
    super.clean();
  }

  /**
   * It handles how your record is processed.
   *
   * Here we are writing each processed message to DynamoDB, `this.handler` is
   * the function that is passed when calling `processor.register()`.
   */
  public async processRecord(
    record: BaseRecord
  ): Promise<SuccessResponse | FailureResponse> {
    try {
      const result = await this.handler(record);
      await this.#client.send(
        new PutItemCommand({
          TableName: this.#tableName,
          Item: marshall(record),
        })
      );
      return this.successHandler(record, result);
    } catch (error) {
      return this.failureHandler(
        record,
        error instanceof Error ? error : new Error(String(error))
      );
    }
  }

  public processRecordSync(
    _record: BaseRecord
  ): SuccessResponse | FailureResponse {
    throw new Error('Not implemented');
  }
}

const processor = new MyPartialProcessor(tableName);

const recordHandler = async (record: SQSRecord): Promise<void> => {
  const item = JSON.parse(record.body);
  logger.info('Processed item', { item });
};

export const handler: SQSHandler = async (event, context) =>
  processPartialResponse(event, recordHandler, processor, {
    context,
  });
