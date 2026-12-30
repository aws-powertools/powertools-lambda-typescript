import { Logger } from '@aws-lambda-powertools/logger';
import { parser } from '@aws-lambda-powertools/parser/middleware';
import middy from '@middy/core';
import {
  array,
  minValue,
  number,
  object,
  optional,
  pipe,
  string,
} from 'valibot';

const logger = new Logger();

const orderSchema = object({
  id: pipe(number(), minValue(0)),
  description: string(),
  items: array(
    object({
      id: pipe(number(), minValue(0)),
      quantity: pipe(number(), minValue(1)),
      description: string(),
    })
  ),
  optionalField: optional(string()),
});

export const handler = middy()
  .use(parser({ schema: orderSchema }))
  .handler(async (event): Promise<void> => {
    for (const item of event.items) {
      // item is parsed as OrderItem
      logger.info('Processing item', { item });
    }
  });
