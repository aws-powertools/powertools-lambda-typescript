import { ZodError, type ZodType, type z } from 'zod';
import { ParseError } from '../errors.js';
import { SnsSqsNotificationSchema } from '../schemas/sns.js';
import { SqsSchema } from '../schemas/sqs.js';
import type { ParsedResult, SnsSqsNotification } from '../types/index.js';
import { envelopeDiscriminator, parseOrThrow } from './envelope.js';

const createError = (path: PropertyKey[], issues: z.core.$ZodIssue[]) => ({
  issues: issues.map((issue) => ({
    ...issue,
    path: [...path, ...issue.path],
  })),
});

type ParseStepSuccess<T> = {
  success: true;
  data: T;
};

type ParseStepError = {
  success: false;
  error: { issues: z.core.$ZodIssue[] };
};

type ParseStepResult<T> = ParseStepSuccess<T> | ParseStepError;

const parseStep = <U>(
  parser: (data: unknown) => z.ZodSafeParseResult<U>,
  data: unknown,
  path: PropertyKey[]
): ParseStepResult<U> => {
  const result = parser(data);
  return result.success
    ? { success: true, data: result.data }
    : {
        success: false,
        error: createError(path, result.error.issues),
      };
};

/**
 * SNS plus SQS Envelope to extract array of Records
 *
 * Published messages from SNS to SQS has a slightly different payload structure
 * than regular SNS messages, and when sent to SQS, they are stringified into the
 * `body` field of each SQS record.
 *
 * To parse the `Message` field of the SNS notification, we need to:
 * 1. Parse SQS schema with incoming data
 * 2. `JSON.parse()` the SNS payload and parse against SNS Notification schema
 * 3. Finally, parse the payload against the provided schema
 */
export const SnsSqsEnvelope = {
  /**
   * This is a discriminator to differentiate whether an envelope returns an array or an object
   * @hidden
   */
  [envelopeDiscriminator]: 'array' as const,
  parse<T>(data: unknown, schema: ZodType<T>): T[] {
    const parsedEnvelope = parseOrThrow(
      SqsSchema,
      data,
      'Failed to parse SQS Envelope'
    );

    return parsedEnvelope.Records.map((record, recordIndex) => {
      const bodyPath = ['Records', recordIndex, 'body'];
      let body: unknown;
      try {
        body = JSON.parse(record.body);
      } catch (error) {
        throw new ParseError(
          `Failed to parse SQS Record at index ${recordIndex}`,
          {
            cause: new ZodError([
              {
                code: 'custom',
                input: record.body,
                // biome-ignore lint/nursery/noUnsafeTypeAssertion: JSON.parse specifies that syntax failures throw SyntaxError instances
                message: `Invalid JSON - ${(error as Error).message}`,
                path: bodyPath,
              },
            ]),
          }
        );
      }

      const notification = parseOrThrow(
        SnsSqsNotificationSchema,
        body,
        `Failed to parse SQS Record at index ${recordIndex}`,
        bodyPath
      );

      return parseOrThrow(
        schema,
        notification.Message,
        `Failed to parse SQS Record at index ${recordIndex}`,
        [...bodyPath, 'Message']
      );
    });
  },

  safeParse<T>(data: unknown, schema: ZodType<T>): ParsedResult<unknown, T[]> {
    const parsedEnvelope = SqsSchema.safeParse(data);
    if (!parsedEnvelope.success) {
      return {
        success: false,
        error: new ParseError('Failed to parse SQS envelope', {
          cause: parsedEnvelope.error,
        }),
        originalEvent: data,
      };
    }

    const parseRecord = (
      record: { body: string },
      index: number
    ): ParseStepResult<T> => {
      const bodyPath = ['Records', index, 'body'];
      let body: unknown;
      try {
        body = JSON.parse(record.body);
      } catch (error) {
        return {
          success: false,
          error: createError(bodyPath, [
            {
              code: 'custom',
              // biome-ignore lint/nursery/noUnsafeTypeAssertion: JSON.parse specifies that syntax failures throw SyntaxError instances
              message: `Invalid JSON - ${(error as Error).message}`,
              input: record.body,
              path: [],
            },
          ]),
        };
      }

      // An error thrown by the schema is a bug in the schema, not invalid input,
      // so it propagates like in every other envelope's safeParse.
      const notification = parseStep<SnsSqsNotification>(
        (data) => SnsSqsNotificationSchema.safeParse(data),
        body,
        bodyPath
      );
      if (!notification.success) return notification;

      return parseStep<T>(
        (data) => schema.safeParse(data),
        notification.data.Message,
        [...bodyPath, 'Message']
      );
    };

    const result = parsedEnvelope.data.Records.reduce<{
      success: boolean;
      records: T[];
      errors: {
        [key: number | string]: { issues: z.core.$ZodIssue[] };
      };
    }>(
      (acc, record, index) => {
        const parsed = parseRecord(record, index);
        if (parsed.success) {
          acc.records.push(parsed.data);
        } else {
          acc.success = false;
          acc.errors[index] = parsed.error;
        }
        return acc;
      },
      { success: true, records: [], errors: {} }
    );

    if (result.success) {
      return { success: true, data: result.records };
    }

    const indexes = Object.keys(result.errors);
    const errorMessage =
      indexes.length > 1
        ? `Failed to parse SQS Records at indexes ${indexes.join(', ')}`
        : `Failed to parse SQS Record at index ${indexes[0]}`;

    return {
      success: false,
      error: new ParseError(errorMessage, {
        cause: new ZodError(
          Object.values(result.errors).flatMap((e) => e.issues)
        ),
      }),
      originalEvent: data,
    };
  },
};
