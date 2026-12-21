import type { ZodType, z } from 'zod';
import { ParseError } from '../errors.js';
import { VpcLatticeSchema } from '../schemas/index.js';
import type { ParsedResult } from '../types/index.js';
import { cacheBySchema, envelopeDiscriminator } from './envelope.js';

/**
 * Gets the VPC Lattice event schema with the user schema as its `body`, built once per user schema.
 *
 * @param schema - the user schema to parse the payload with
 */
const getExtendedSchema = cacheBySchema(<T>(schema: ZodType<T>) =>
  VpcLatticeSchema.extend({ body: schema })
);

/**
 * Amazon VPC Lattice envelope to extract data within body key
 */
export const VpcLatticeEnvelope = {
  /**
   * This is a discriminator to differentiate whether an envelope returns an array or an object
   * @hidden
   */
  [envelopeDiscriminator]: 'object' as const,
  parse<T>(data: unknown, schema: ZodType<T>): z.infer<ZodType<T>> {
    try {
      return getExtendedSchema(schema).parse(data).body;
    } catch (error) {
      throw new ParseError('Failed to parse VPC Lattice body', {
        cause: error as Error,
      });
    }
  },

  safeParse<T>(
    data: unknown,
    schema: ZodType<T>
  ): ParsedResult<unknown, z.infer<ZodType<T>>> {
    const result = getExtendedSchema(schema).safeParse(data);

    if (!result.success) {
      return {
        success: false,
        error: new ParseError('Failed to parse VPC Lattice body', {
          cause: result.error,
        }),
        originalEvent: data,
      };
    }

    return {
      success: true,
      data: result.data.body,
    };
  },
};
