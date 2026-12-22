import middy from '@middy/core';
import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { EventBridgeEnvelope } from '../../src/envelopes/eventbridge.js';
import { SqsEnvelope } from '../../src/envelopes/sqs.js';
import type { ParseError } from '../../src/errors.js';
import { JSONStringified } from '../../src/helpers/index.js';
import { parser } from '../../src/middleware/index.js';
import { parse } from '../../src/parser.js';
import type {
  ParsedResultError,
  ParserOutput,
} from '../../src/types/parser.js';

describe('Parser types', () => {
  const userSchema = z.object({
    name: z.string(),
    age: z.number(),
  });
  type User = z.infer<typeof userSchema>;

  it('infers return type for schema and safeParse', () => {
    // Act
    const result = parse({}, undefined, userSchema, true);

    // Assess
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<User>();
    } else {
      expectTypeOf(result.error).toEqualTypeOf<Error>();
      expectTypeOf(result.originalEvent).toEqualTypeOf<unknown>();
    }
  });

  it('infers return type for schema', () => {
    // Act
    const result = parse({}, undefined, userSchema);

    // Assess
    expectTypeOf(result).toEqualTypeOf<User>();
  });

  it('infers return type for schema and object envelope', () => {
    // Act
    const result = parse({}, EventBridgeEnvelope, userSchema);

    // Assess
    expectTypeOf(result).toEqualTypeOf<User>();
  });

  it('infers return type for schema and array envelope', () => {
    // Act
    const result = parse({}, SqsEnvelope, JSONStringified(userSchema));

    // Assess
    expectTypeOf(result).toEqualTypeOf<User[]>();
  });

  it('infers return type for schema, object envelope and safeParse $case', () => {
    // Act
    const result = parse({}, EventBridgeEnvelope, userSchema, true);

    // Assess
    expectTypeOf(result.success).toEqualTypeOf<boolean>();
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<User>();
    } else {
      expectTypeOf(result.error).toEqualTypeOf<Error>();
      expectTypeOf(result.originalEvent).toEqualTypeOf<unknown>();
    }
  });

  it('requires the original event on a failed parsing result', () => {
    // Act & Assess
    expectTypeOf<ParsedResultError<string>>().toEqualTypeOf<{
      success: false;
      error: Error;
      originalEvent: string;
    }>();
  });

  it('types the original event of a failed result with the schema input type', () => {
    // Prepare
    const transformSchema = z.string().transform((value) => value.length);
    type Result = ParserOutput<typeof transformSchema, undefined, true>;

    // Act & Assess
    expectTypeOf<
      Extract<Result, { success: false }>['originalEvent']
    >().toEqualTypeOf<string>();
  });

  it('infers the return type when using parse middleware', () => {
    middy()
      .use(
        parser({
          schema: JSONStringified(userSchema),
          envelope: SqsEnvelope,
        })
      )
      .handler((event) => {
        expectTypeOf(event).toEqualTypeOf<User[]>();
      });
  });

  it('rejects errorHandler when safeParse is true', () => {
    middy().use(
      parser({
        schema: userSchema,
        safeParse: true,
        // @ts-expect-error - safeParse and errorHandler are mutually exclusive
        errorHandler: (_error: ParseError, _event: unknown) => undefined,
      })
    );
  });

  it('rejects an async errorHandler', () => {
    middy().use(
      parser({
        schema: userSchema,
        // @ts-expect-error - errorHandler must be synchronous
        errorHandler: async (_error: ParseError, _event: unknown) => undefined,
      })
    );
  });
});
