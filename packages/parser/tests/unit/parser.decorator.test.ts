import type { LambdaInterface } from '@aws-lambda-powertools/commons/types';
import context from '@aws-lambda-powertools/testing-utils/context';
import type { Context } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { EventBridgeEnvelope } from '../../src/envelopes/eventbridge.js';
import { EventBridgeWithMetadataEnvelope } from '../../src/envelopes/eventbridge-with-metadata.js';
import { ParseError } from '../../src/errors.js';
import { parser } from '../../src/index.js';
import { EventBridgeSchema } from '../../src/schemas/index.js';
import type { EventBridgeEvent, ParsedResult } from '../../src/types/index.js';
import {
  getTestEvent,
  makeEventBridgeWithMetadataRecord,
} from './helpers/utils.js';

describe('Decorator: parser', () => {
  const schema = z.object({
    name: z.string(),
    age: z.number(),
  });
  const payload = {
    name: 'John Doe',
    age: 30,
  };
  const extendedSchema = EventBridgeSchema.extend({
    detail: schema,
  });
  type event = z.infer<typeof extendedSchema>;
  const baseEvent = getTestEvent<EventBridgeEvent>({
    eventsPath: 'eventbridge',
    filename: 'base',
  });

  const nonParseErrorHandlerSpy = vi
    .fn()
    .mockReturnValue({ errorHandled: true });

  class TestClass implements LambdaInterface {
    @parser({ schema: extendedSchema })
    public async handler(event: event, _context: Context): Promise<event> {
      return event;
    }

    @parser({ schema, envelope: EventBridgeEnvelope })
    public async handlerWithParserCallsAnotherMethod(
      event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      return this.anotherMethod(event);
    }

    @parser({
      schema,
      safeParse: true,
    })
    public async handlerWithSchemaAndSafeParse(
      event: ParsedResult<unknown, event>,
      _context: Context
    ): Promise<ParsedResult<unknown, event>> {
      return event;
    }

    @parser({
      schema,
      envelope: EventBridgeEnvelope,
      safeParse: true,
    })
    public async harndlerWithEnvelopeAndSafeParse(
      event: ParsedResult<event, event>,
      _context: Context
    ): Promise<ParsedResult> {
      return event;
    }

    @parser({
      schema,
      errorHandler: (_error) => undefined,
    })
    public async handlerWithErrorHandlerReturningUndefined(
      event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      return event;
    }

    @parser({
      schema,
      errorHandler: (_error) => null,
    })
    public async handlerWithErrorHandlerReturningNull(
      event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      return event;
    }

    @parser({
      schema,
      errorHandler: (error) => ({ errorHandled: true, message: error.message }),
    })
    public async handlerWithErrorHandler(
      event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      return event;
    }

    @parser({
      schema,
      envelope: EventBridgeEnvelope,
      errorHandler: (error) => ({ errorHandled: true, message: error.message }),
    })
    public async handlerWithEnvelopeAndErrorHandler(
      event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      return event;
    }

    @parser({
      schema,
      errorHandler: (error, event) => ({ error, event }),
    })
    public async handlerWithErrorHandlerReceivingEvent(
      event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      return event;
    }

    @parser({
      schema,
      errorHandler: nonParseErrorHandlerSpy,
    })
    public async handlerThatThrowsNonParseError(
      _event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      throw new Error('handler failure');
    }

    @parser({
      schema,
      errorHandler: nonParseErrorHandlerSpy,
    })
    public async handlerThatThrowsParseError(
      _event: z.infer<typeof schema>,
      _context: Context
    ): Promise<unknown> {
      throw new ParseError('unrelated failure');
    }

    private anotherMethod(event: unknown): unknown {
      return event;
    }
  }
  const lambda = new TestClass();

  it('parses the event using the schema provided', async () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.detail = payload;

    // Act
    // @ts-expect-error - extended schema
    const result = await lambda.handler(event, context);

    // Assess
    expect(result).toEqual(event);
  });

  it('preserves the class method scope when decorated', async () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.detail = payload;

    const result = await lambda.handlerWithParserCallsAnotherMethod(
      // @ts-expect-error - extended schema
      event,
      context
    );

    expect(result).toEqual(event.detail);
  });

  it('returns a parse error when schema validation fails with safeParse enabled', async () => {
    // Act & Assess
    expect(
      await lambda.handlerWithSchemaAndSafeParse(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
        { foo: 'bar' } as unknown as ParsedResult<unknown, event>,
        context
      )
    ).toEqual({
      error: expect.any(ParseError),
      success: false,
      originalEvent: { foo: 'bar' },
    });
  });

  it('parses the event with envelope and safeParse', async () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.detail = payload;

    // Act
    const result = await lambda.harndlerWithEnvelopeAndSafeParse(
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
      event as unknown as ParsedResult<event, event>,
      context
    );

    // Assess
    expect(result).toEqual({
      success: true,
      data: event.detail,
    });
  });

  it('returns a parse error when schema/envelope validation fails with safeParse enabled', async () => {
    // Act & Assess
    expect(
      await lambda.harndlerWithEnvelopeAndSafeParse(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
        { foo: 'bar' } as unknown as ParsedResult<event, event>,
        context
      )
    ).toEqual({
      error: expect.any(ParseError),
      success: false,
      originalEvent: { foo: 'bar' },
    });
  });

  it('rethrows the error when errorHandler returns undefined', () => {
    // Act & Assess
    expect(() =>
      lambda.handlerWithErrorHandlerReturningUndefined(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
        { foo: 'bar' } as unknown as z.infer<typeof schema>,
        context
      )
    ).toThrow(ParseError);
  });

  it('does not rethrow the error when errorHandler returns null', async () => {
    // Act
    const result = await lambda.handlerWithErrorHandlerReturningNull(
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
      { foo: 'bar' } as unknown as z.infer<typeof schema>,
      context
    );

    // Assess
    expect(result).toBeNull();
  });

  it('calls the errorHandler when schema validation fails', async () => {
    // Act
    const result = await lambda.handlerWithErrorHandler(
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
      { foo: 'bar' } as unknown as z.infer<typeof schema>,
      context
    );

    // Assess
    expect(result).toEqual({
      errorHandled: true,
      message: expect.any(String),
    });
  });

  it('does not call the errorHandler when schema validation succeeds', async () => {
    // Prepare
    const event = { name: 'John', age: 30 };

    // Act
    const result = await lambda.handlerWithErrorHandler(event, context);

    // Assess
    expect(result).toEqual(event);
  });

  it('rethrows the error when no errorHandler is provided and schema validation fails', () => {
    // Act & Assess
    expect(() =>
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
      lambda.handler({ foo: 'bar' } as unknown as event, context)
    ).toThrow(ParseError);
  });

  it('calls the errorHandler when schema/envelope validation fails with an envelope', async () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act
    const result = await lambda.handlerWithEnvelopeAndErrorHandler(
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
      event as unknown as z.infer<typeof schema>,
      context
    );

    // Assess
    expect(result).toEqual({
      errorHandled: true,
      message: expect.any(String),
    });
  });

  it('passes the original event to the errorHandler', async () => {
    // Prepare
    const invalidEvent = { foo: 'bar' };

    // Act
    const result = await lambda.handlerWithErrorHandlerReceivingEvent(
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
      invalidEvent as unknown as z.infer<typeof schema>,
      context
    );

    // Assess
    expect(result).toEqual({
      error: expect.any(ParseError),
      event: invalidEvent,
    });
  });

  it('does not call the errorHandler when the handler throws a non-ParseError', async () => {
    // Prepare
    nonParseErrorHandlerSpy.mockClear();

    // Act & Assess
    await expect(
      lambda.handlerThatThrowsNonParseError(payload, context)
    ).rejects.toThrow('handler failure');
    expect(nonParseErrorHandlerSpy).not.toHaveBeenCalled();
  });

  it('does not call the errorHandler when the handler itself throws a ParseError', async () => {
    // Prepare
    nonParseErrorHandlerSpy.mockClear();

    // Act & Assess
    await expect(
      lambda.handlerThatThrowsParseError(payload, context)
    ).rejects.toThrow('unrelated failure');
    expect(nonParseErrorHandlerSpy).not.toHaveBeenCalled();
  });

  it('throws a TypeError when the errorHandler returns a Promise', async () => {
    // Prepare
    class AsyncErrorHandlerClass implements LambdaInterface {
      @parser({
        schema,
        // @ts-expect-error - errorHandler must be synchronous
        errorHandler: async (_error: ParseError) => ({ errorHandled: true }),
      })
      public async handler(
        event: z.infer<typeof schema>,
        _context: Context
      ): Promise<unknown> {
        return event;
      }
    }
    const asyncLambda = new AsyncErrorHandlerClass();

    // Act & Assess
    expect(() =>
      asyncLambda.handler(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the decorated method parameter describes parsed data, while this invocation deliberately supplies the raw event to exercise parsing
        { foo: 'bar' } as unknown as z.infer<typeof schema>,
        context
      )
    ).toThrow(TypeError);
  });

  it('parses transformed WITH_METADATA details with the decorator', async () => {
    // Prepare
    const schema = z.object({ orderId: z.string().transform(Number) });
    type Order = z.infer<typeof schema>;
    class Lambda implements LambdaInterface {
      @parser({ schema, envelope: EventBridgeWithMetadataEnvelope })
      public async handler(event: Order[], _context: Context) {
        return event;
      }
    }
    // Invoke through the Lambda boundary, which receives the unparsed event.
    const lambda: LambdaInterface = new Lambda();
    const event = [makeEventBridgeWithMetadataRecord({ orderId: '42' })];

    // Act
    const result = await lambda.handler(event, context, () => {});

    // Assess
    expect(result).toEqual([{ orderId: 42 }]);
  });

  it('returns a failed WITH_METADATA result for a throwing transform', async () => {
    // Prepare
    const cause = new SyntaxError('invalid JSON');
    const throwingSchema = z.unknown().transform(() => {
      throw cause;
    });
    class Lambda implements LambdaInterface {
      @parser({
        schema: throwingSchema,
        envelope: EventBridgeWithMetadataEnvelope,
        safeParse: true,
      })
      public async handler(
        event: ParsedResult<unknown, never[]>,
        _context: Context
      ) {
        return event;
      }
    }
    const lambda: LambdaInterface = new Lambda();
    const event = [makeEventBridgeWithMetadataRecord({})];

    // Act
    const result = await lambda.handler(event, context, () => {});

    // Assess
    expect(result).toMatchObject({
      success: false,
      originalEvent: event,
      error: { cause },
    });
  });
});
