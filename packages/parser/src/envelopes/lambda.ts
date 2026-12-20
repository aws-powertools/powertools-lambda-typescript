import type { ZodType } from 'zod';
import { ParseError } from '../errors.js';
import { LambdaFunctionUrlSchema } from '../schemas/index.js';
import type { ParsedResult } from '../types/index.js';
import { cacheBySchema, envelopeDiscriminator } from './envelope.js';

/**
 * Gets the Lambda function URL event schema with the user schema as its `body`, built once per user schema.
 *
 * @param schema - the user schema to parse the payload with
 */
const getExtendedSchema = cacheBySchema(<T>(schema: ZodType<T>) =>
  LambdaFunctionUrlSchema.extend({ body: schema })
);

/**
 * Lambda function URL envelope to extract data within body key
 */
export const LambdaFunctionUrlEnvelope = {
  /**
   * This is a discriminator to differentiate whether an envelope returns an array or an object
   * @hidden
   */
  [envelopeDiscriminator]: 'object' as const,
  parse<T>(data: unknown, schema: ZodType<T>): T {
    try {
      return getExtendedSchema(schema).parse(data).body;
    } catch (error) {
      throw new ParseError('Failed to parse Lambda function URL body', {
        cause: error,
      });
    }
  },

  safeParse<T>(data: unknown, schema: ZodType<T>): ParsedResult<unknown, T> {
    const results = getExtendedSchema(schema).safeParse(data);

    if (!results.success) {
      return {
        success: false,
        error: new ParseError('Failed to parse Lambda function URL body', {
          cause: results.error,
        }),
        originalEvent: data,
      };
    }

    return {
      success: true,
      data: results.data.body,
    };
  },
};
