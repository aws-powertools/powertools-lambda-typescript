import { fromBase64 } from '@aws-lambda-powertools/commons/utils/base64';
import { type RefinementCtx, type ZodType, z } from 'zod';
import { decompressGzip } from '../decompress.js';

const decoder = new TextDecoder();

/**
 * Checks whether the bytes start with the gzip magic number.
 * https://www.rfc-editor.org/rfc/rfc1952.html#section-2.3.1
 *
 * @param bytes - the decoded payload
 *
 * @internal
 */
const isGzip = (bytes: Uint8Array): boolean =>
  bytes[0] === 0x1f && bytes[1] === 0x8b;

/**
 * Turns the decoded payload into text, decompressing it first when it is gzip.
 *
 * Bytes that start with the gzip magic number but are not valid gzip are
 * returned as plain text. Returns `undefined` when the decompressed data
 * exceeds the size limit; the issue is already added to the context.
 *
 * @param bytes - the decoded payload
 * @param ctx - the context of the schema being parsed
 *
 * @internal
 */
const decodeText = (
  bytes: Uint8Array,
  ctx: RefinementCtx
): string | undefined => {
  if (!isGzip(bytes)) {
    return decoder.decode(bytes);
  }
  try {
    return decompressGzip(bytes, ctx);
  } catch {
    return decoder.decode(bytes);
  }
};

/**
 * A helper function to parse a JSON string and validate it against a schema.
 *
 * Use it for built-in schemas like `AlbSchema`, `ApiGatewaySchema`, etc. that have some fields that are JSON stringified
 * and extend them with your custom schema.
 *
 * For example, if you have an event with a JSON stringified body similar to the following:
 *
 * ```json
 * {
 *   // ... other fields
 *   "body": "{\"name\": \"John\", \"age\": 30}",
 *   "isBase64Encoded": false,
 * }
 * ```
 *
 * You can extend any built-in schema with your custom schema using the `JSONStringified` helper function.
 *
 * @example
 * ```typescript
 * import { JSONStringified } from '@aws-lambda-powertools/parser/helpers';
 * import { AlbSchema } from '@aws-lambda-powertools/parser/schemas/alb';
 * import { z } from 'zod';
 *
 * const customSchema = z.object({
 *   name: z.string(),
 *   age: z.number(),
 * });
 *
 * const extendedSchema = AlbSchema.extend({
 *   body: JSONStringified(customSchema),
 * });
 *
 * type ExtendedAlbEvent = z.infer<typeof extendedSchema>;
 * ```
 *
 * @param schema - The schema to validate the JSON string against
 */
const JSONStringified = <T extends ZodType>(schema: T) =>
  z
    .string()
    .transform((str, ctx) => {
      try {
        return JSON.parse(str);
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: JSON.parse specifies that syntax failures throw SyntaxError instances
          message: `Invalid JSON - ${(error as Error).message}`,
          fatal: true,
        });
      }
    })
    .pipe(schema);

/**
 * A helper function to decode a Base64 string and validate it against a schema.
 *
 *
 * Use it for built-in schemas like `KinesisDataStreamRecordPayload` that have fields that are base64 encoded
 * and extend them with your custom schema.
 *
 * For example, if you have an event with a base64 encoded body similar to the following:
 *
 * ```json
 * {
 *   // ... other fields
 *   "data": "e3Rlc3Q6ICJ0ZXN0In0=",
 * }
 * ```
 *
 * You can extend any built-in schema with your custom schema using the `Base64Encoded` helper function.
 *
 * @example
 * ```typescript
 * import { Base64Encoded } from '@aws-lambda-powertools/parser/helpers';
 * import { KinesisDataStreamRecordPayload } from '@aws-lambda-powertools/parser/schemas/kinesis';
 * import { z } from 'zod';
 *
 * const extendedSchema = KinesisDataStreamRecordPayload.extend({
 *   data: Base64Encoded(z.object({
 *     test: z.string(),
 *   }))
 * });
 * type _ExtendedKinesisDataStream = z.infer<typeof extendedSchema>;
 * ```
 *
 * @param schema - The schema to validate the Base 64 decoded value against
 */
const Base64Encoded = <T extends ZodType>(schema: T) =>
  z
    .base64()
    .transform((data, ctx) => {
      const text = decodeText(fromBase64(data, 'base64'), ctx);
      if (text === undefined) {
        return z.NEVER;
      }
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    })
    .pipe(schema);

export { Base64Encoded, JSONStringified };
