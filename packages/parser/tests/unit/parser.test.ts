import type { StandardSchemaV1 } from '@standard-schema/spec';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EventBridgeEnvelope } from '../../src/envelopes/eventbridge.js';
import { SqsEnvelope } from '../../src/envelopes/sqs.js';
import { ParseError } from '../../src/errors.js';
import { parse } from '../../src/parser.js';
import { KinesisDataStreamSchema } from '../../src/schemas/kinesis.js';
import type {
  EventBridgeEvent,
  KinesisDataStreamEvent,
  SqsEvent,
} from '../../src/types/index.js';
import { getTestEvent } from './helpers/utils.js';

describe('Parser', () => {
  const schema = z
    .object({
      name: z.string(),
      age: z.number(),
    })
    .strict();
  const baseSqsEvent = getTestEvent<SqsEvent>({
    eventsPath: 'sqs',
    filename: 'base',
  });
  const baseEventBridgeEvent = getTestEvent<EventBridgeEvent>({
    eventsPath: 'eventbridge',
    filename: 'base',
  });
  const JSONPayload = { name: 'John', age: 18 };

  it('parses an event with schema and envelope', () => {
    // Prepare
    const event = structuredClone(baseSqsEvent);
    event.Records[1].body = 'bar';

    // Act

    const result = parse(event, SqsEnvelope, z.string());

    // Assess
    expect(result).toStrictEqual(['Test message.', 'bar']);
  });

  it('throws when envelope does not match', () => {
    // Prepare
    const event = structuredClone(baseEventBridgeEvent);

    // Act & Assess
    expect(() => parse(event, SqsEnvelope, z.string())).toThrow();
  });

  it('throws when schema does not match', () => {
    // Prepare
    const event = structuredClone(baseSqsEvent);
    // @ts-expect-error - setting an invalid body
    event.Records[1].body = undefined;

    // Act & Assess
    expect(() => parse(event, SqsEnvelope, z.string())).toThrow();
  });

  it('parses the event successfully', () => {
    // Prepare
    const event = 42;

    // Act
    const result = parse(event, undefined, z.number());

    // Assess
    expect(result).toEqual(event);
  });

  it('throws when the event does not match the schema', () => {
    // Prepare
    const event = structuredClone(JSONPayload);

    // Act & Assess
    expect(() => parse(event, undefined, z.number())).toThrow();
  });

  it('returns the payload when using safeParse', () => {
    // Prepare
    const event = structuredClone(JSONPayload);

    // Act
    const result = parse(event, undefined, schema, true);

    // Assess
    expect(result).toEqual({
      success: true,
      data: event,
    });
  });

  it('returns the error when using safeParse and the payload is invalid', () => {
    // Prepare
    const event = structuredClone(JSONPayload);

    // Act
    const result = parse(event, undefined, z.string(), true);

    // Assess
    expect(result).toEqual({
      success: false,
      error: expect.any(ParseError),
      originalEvent: event,
    });
  });

  it('returns the payload when using safeParse with envelope', () => {
    // Prepare
    const detail = structuredClone(JSONPayload);
    const event = structuredClone(baseEventBridgeEvent);
    event.detail = detail;

    // Act
    const result = parse(event, EventBridgeEnvelope, schema, true);

    // Assess
    expect(result).toStrictEqual({
      success: true,
      data: detail,
    });
  });

  it('returns an error when using safeParse with envelope and the payload is invalid', () => {
    // Prepare
    const event = structuredClone(baseEventBridgeEvent);

    // Act
    const result = parse(event, EventBridgeEnvelope, z.string(), true);

    // Assess
    expect(result).toStrictEqual({
      success: false,
      error: expect.any(ParseError),
      originalEvent: event,
    });
  });

  it('returns a failed result when a built-in schema carries malformed base64', () => {
    // Prepare
    const event = getTestEvent<KinesisDataStreamEvent>({
      eventsPath: 'kinesis',
      filename: 'stream',
    });
    event.Records[0].kinesis.data = 'not base64!!';

    // Act
    const result = parse(event, undefined, KinesisDataStreamSchema, true);

    // Assess
    expect(result).toStrictEqual({
      success: false,
      error: expect.any(ParseError),
      originalEvent: event,
    });
  });

  it.each([true, false])(
    'throws a parse error caused by the error a schema transform throws when safeParse is %s',
    (safeParse) => {
      // Prepare
      const cause = new SyntaxError('cannot validate synchronously');
      const schema = z.string().transform(() => {
        throw cause;
      });

      // Act & Assess
      expect(() => parse('data', undefined, schema, safeParse)).toThrow(
        expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining('Failed to parse schema'),
          cause,
        })
      );
    }
  );

  it.each([true, false])(
    'throws a parse error caused by the non-Error value a schema transform throws when safeParse is %s',
    (safeParse) => {
      // Prepare
      const cause = 'cannot validate synchronously';
      const schema = z.string().transform(() => {
        throw cause;
      });

      // Act & Assess
      expect(() => parse('data', undefined, schema, safeParse)).toThrow(
        expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining('Failed to parse schema'),
          cause,
        })
      );
    }
  );

  it('throws without leaking a rejection when a schema validates asynchronously', () => {
    // Prepare
    const schema = z.string().refine(async () => true);

    // Act & Assess
    expect(() => parse('data', undefined, schema, true)).toThrow(
      new ParseError(
        'Schema validation returned a Promise: the schema is asynchronous or a transform threw an error'
      )
    );
  });

  it('throws when a schema without a synchronous entry point validates asynchronously', () => {
    // Prepare
    const schema: StandardSchemaV1<string, string> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the test validator receives the string passed to parse and returns it as its declared output
        validate: async (value) => ({ value: value as string }),
      },
    };

    // Act & Assess
    expect(() => parse('data', undefined, schema, true)).toThrow(
      new ParseError(
        'Schema validation returned a Promise: the schema is asynchronous or a transform threw an error'
      )
    );
  });

  const validationCause = new SyntaxError('boom');
  const throwingSchema: StandardSchemaV1<unknown, never> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: () => {
        throw validationCause;
      },
    },
  };

  it('throws a ParseError with the original error as cause when validation throws', () => {
    // Act & Assess
    expect(() => parse('data', undefined, throwingSchema)).toThrow(
      expect.objectContaining({ name: 'ParseError', cause: validationCause })
    );
  });

  it('returns a failed result with the original error as cause when validation throws and safeParse is enabled', () => {
    // Act
    const result = parse('data', undefined, throwingSchema, true);

    // Assess
    expect(result).toStrictEqual({
      success: false,
      error: expect.objectContaining({
        name: 'ParseError',
        cause: validationCause,
      }),
      originalEvent: 'data',
    });
  });
});
