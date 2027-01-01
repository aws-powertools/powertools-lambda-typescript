import { isNullOrUndefined } from '@aws-lambda-powertools/commons/typeutils';
import { ZodError, type ZodType, z } from 'zod';
import { ParseError } from '../errors.js';
import {
  KafkaMskEventSchema,
  KafkaSelfManagedEventSchema,
} from '../schemas/kafka.js';
import type {
  KafkaMskEvent,
  KafkaSelfManagedEvent,
  ParsedResult,
} from '../types/index.js';
import { envelopeDiscriminator, parseOrThrow } from './envelope.js';

const EventSourceSchema = z.object({
  eventSource: z.union([z.literal('aws:kafka'), z.literal('SelfManagedKafka')]),
});

/**
 * Get the event source from the data.
 *
 * Before we can access the event source, we need to parse the data with a minimal schema.
 *
 * @param data - The data to extract the event source from
 */
const extractEventSource = (data: unknown): 'aws:kafka' | 'SelfManagedKafka' =>
  parseOrThrow(EventSourceSchema, data, 'Failed to parse Kafka envelope')
    .eventSource;

/**
 * Kafka event envelope to extract data within body key
 * The record's body parameter is a string, though it can also be a JSON encoded string.
 * Regardless of its type it'll be parsed into a BaseModel object.
 *
 * Note: Records will be parsed the same way so if model is str,
 * all items in the list will be parsed as str and not as JSON (and vice versa)
 *
 * A tombstone, a record without a value, has no payload to parse and is returned as `null`.
 */
export const KafkaEnvelope = {
  /**
   * This is a discriminator to differentiate whether an envelope returns an array or an object
   * @hidden
   */
  [envelopeDiscriminator]: 'array' as const,
  parse<T>(data: unknown, schema: ZodType<T>): (z.infer<ZodType<T>> | null)[] {
    const parsedEnvelope = parseOrThrow<KafkaMskEvent | KafkaSelfManagedEvent>(
      extractEventSource(data) === 'aws:kafka'
        ? KafkaMskEventSchema
        : KafkaSelfManagedEventSchema,
      data,
      'Failed to parse Kafka envelope'
    );

    const values: (z.infer<ZodType<T>> | null)[] = [];
    for (const [topicKey, topicRecord] of Object.entries(
      parsedEnvelope.records
    )) {
      for (const [index, record] of topicRecord.entries()) {
        if (isNullOrUndefined(record.value)) {
          values.push(null);
          continue;
        }
        values.push(
          parseOrThrow(
            schema,
            record.value,
            `Failed to parse Kafka record at index ${index} of ${topicKey}`,
            ['records', topicKey, index, 'value']
          )
        );
      }
    }

    return values;
  },

  safeParse<T>(
    data: unknown,
    schema: ZodType<T>
  ): ParsedResult<unknown, (z.infer<ZodType<T>> | null)[]> {
    // manually fetch event source to deside between Msk or SelfManaged
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the assertion only selects a candidate schema and that schema validates the complete unknown input immediately afterward
    const eventSource = (data as KafkaMskEvent).eventSource;

    const parsedEnvelope =
      eventSource === 'aws:kafka'
        ? KafkaMskEventSchema.safeParse(data)
        : KafkaSelfManagedEventSchema.safeParse(data);

    if (!parsedEnvelope.success) {
      return {
        success: false,
        error: new ParseError('Failed to parse Kafka envelope', {
          cause: parsedEnvelope.error,
        }),
        originalEvent: data,
      };
    }

    const values: (z.infer<z.ZodType<T>> | null)[] = [];
    const issues: z.core.$ZodIssue[] = [];
    for (const [topicKey, topicRecord] of Object.entries(
      parsedEnvelope.data.records
    )) {
      for (const [index, record] of topicRecord.entries()) {
        if (isNullOrUndefined(record.value)) {
          values.push(null);
          continue;
        }
        const parsedRecord = schema.safeParse(record.value);
        if (!parsedRecord.success) {
          issues.push(
            ...parsedRecord.error.issues.map((issue) => ({
              ...issue,
              path: ['records', topicKey, index, 'value', ...issue.path],
            }))
          );
          continue;
        }
        values.push(parsedRecord.data);
      }
    }

    return issues.length > 0
      ? {
          success: false,
          error: new ParseError('Failed to parse Kafka envelope', {
            cause: new ZodError(issues),
          }),
          originalEvent: data,
        }
      : {
          success: true,
          data: values,
        };
  },
};
