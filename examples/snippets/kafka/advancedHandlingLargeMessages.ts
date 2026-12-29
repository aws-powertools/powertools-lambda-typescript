declare function processRecordFromS3({
  key,
  bucket,
}: {
  key: string;
  bucket: string;
}): Promise<void>;

import { kafkaConsumer, SchemaType } from '@aws-lambda-powertools/kafka';
import type { SchemaConfig } from '@aws-lambda-powertools/kafka/types';
import { Logger } from '@aws-lambda-powertools/logger';
import { object, safeParse, string } from 'valibot';

const logger = new Logger({ serviceName: 'kafka-consumer' });

const LargeMessage = object({
  key: string(),
  bucket: string(),
});

const schemaConfig = {
  value: {
    type: SchemaType.JSON,
  },
} satisfies SchemaConfig;

export const handler = kafkaConsumer(async (event, _context) => {
  for (const record of event.records) {
    const { topic, value } = record;
    const parsedValue = safeParse(LargeMessage, value);
    if (topic === 'product-catalog' && parsedValue.success) {
      const { key, bucket } = parsedValue.output;
      logger.info('Large message detected, processing from S3', {
        key,
        bucket,
      });

      await processRecordFromS3({ key, bucket });

      logger.info('Processed large message from S3', {
        key,
        bucket,
      });
    }

    // regular processing of the record
  }
}, schemaConfig);
