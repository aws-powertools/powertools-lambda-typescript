import { SQS } from '@aws-lambda-powertools/jmespath/envelopes';
import context from '@aws-lambda-powertools/testing-utils/context';
import { describe, expect, it } from 'vitest';
import { validator } from '../../src/decorator.js';
import {
  SchemaCompilationError,
  SchemaValidationError,
} from '../../src/errors.js';

const inboundSchema = {
  type: 'object',
  properties: {
    value: { type: 'number' },
  },
  required: ['value'],
  additionalProperties: false,
};

const outboundSchema = {
  type: 'object',
  properties: {
    result: { type: 'number' },
  },
  required: ['result'],
  additionalProperties: false,
};

describe('Decorator: validator', () => {
  it('validates both inbound and outbound successfully', async () => {
    // Prepare
    class TestClass {
      @validator({ inboundSchema, outboundSchema })
      async multiply(input: { value: number }): Promise<{ result: number }> {
        return { result: input.value * 2 };
      }
    }
    const instance = new TestClass();
    const input = { value: 5 };

    // Act
    const output = await instance.multiply(input);

    // Assess
    expect(output).toEqual({ result: 10 });
  });

  it('passes the unwrapped event to the method when using an envelope', async () => {
    // Prepare
    class TestClassEnvelope {
      @validator({
        inboundSchema: { type: 'array', items: inboundSchema },
        envelope: SQS,
      })
      async echo(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const instance = new TestClassEnvelope();
    const event = { Records: [{ body: JSON.stringify({ value: 5 }) }] };

    // Act
    const output = await instance.echo(event);

    // Assess
    expect(output).toEqual([{ value: 5 }]);
  });

  it('throws an error on inbound validation failure', async () => {
    // Prepare
    class TestClass {
      @validator({ inboundSchema, outboundSchema })
      async multiply(input: { value: number }): Promise<{ result: number }> {
        return { result: input.value * 2 };
      }
    }
    const instance = new TestClass();
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test the runtime validation
    const invalidInput = { value: 'not a number' } as unknown as {
      value: number;
    };

    // Act & Assess
    await expect(instance.multiply(invalidInput)).rejects.toThrow(
      new SchemaValidationError('Inbound schema validation failed', {
        cause: [
          expect.objectContaining({
            keyword: 'type',
            message: 'must be number',
          }),
        ],
      })
    );
  });

  it('throws an error on outbound validation failure', async () => {
    // Prepare
    class TestClassInvalid {
      @validator({ inboundSchema, outboundSchema })
      async multiply(_input: { value: number }) {
        return { result: 'invalid' };
      }
    }
    const instance = new TestClassInvalid();

    // Act & Assess
    await expect(instance.multiply({ value: 5 })).rejects.toThrow(
      new SchemaValidationError('Outbound schema validation failed', {
        cause: [
          expect.objectContaining({
            keyword: 'type',
            message: 'must be number',
          }),
        ],
      })
    );
  });

  it('passes the remaining arguments to the method unchanged', async () => {
    // Prepare
    class TestClassArguments {
      @validator({ inboundSchema })
      async echo(_input: { value: number }, ...rest: unknown[]) {
        return rest;
      }
    }
    const instance = new TestClassArguments();
    const callback = () => undefined;

    // Act
    const output = await instance.echo({ value: 5 }, context, callback);

    // Assess
    expect(output).toEqual([context, callback]);
  });

  it('rejects the event when the inbound schema is false', async () => {
    // Prepare
    class TestClassFalseInbound {
      @validator({ inboundSchema: false })
      async echo(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const instance = new TestClassFalseInbound();

    // Act & Assess
    await expect(instance.echo({ value: 5 })).rejects.toThrow(
      new SchemaValidationError('Inbound schema validation failed', {
        cause: [expect.objectContaining({ keyword: 'false schema' })],
      })
    );
  });

  it('rejects the result when the outbound schema is false', async () => {
    // Prepare
    class TestClassFalseOutbound {
      @validator({ outboundSchema: false })
      async echo(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const instance = new TestClassFalseOutbound();

    // Act & Assess
    await expect(instance.echo({ value: 5 })).rejects.toThrow(
      new SchemaValidationError('Outbound schema validation failed', {
        cause: [expect.objectContaining({ keyword: 'false schema' })],
      })
    );
  });

  it('rethrows the compilation error when the inbound schema is invalid', async () => {
    // Prepare
    class TestClassInvalidInbound {
      @validator({ inboundSchema: { type: 'not-a-json-schema-type' } })
      async echo(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const instance = new TestClassInvalidInbound();

    // Act & Assess
    await expect(instance.echo({ value: 5 })).rejects.toThrow(
      SchemaCompilationError
    );
  });

  it('rethrows the compilation error when the outbound schema is invalid', async () => {
    // Prepare
    class TestClassInvalidOutbound {
      @validator({ outboundSchema: { type: 'not-a-json-schema-type' } })
      async echo(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const instance = new TestClassInvalidOutbound();

    // Act & Assess
    await expect(instance.echo({ value: 5 })).rejects.toThrow(
      SchemaCompilationError
    );
  });

  it('results in a no-op when no schemas are provided', async () => {
    // Prepare
    class TestClassNoOp {
      @validator({})
      async echo(input: unknown): Promise<unknown> {
        return input;
      }
    }
    const instance = new TestClassNoOp();
    const data = { foo: 'bar' };

    // Act
    const result = await instance.echo(data);

    // Assess
    expect(result).toEqual(data);
  });

  it('validates the inbound schema only', async () => {
    // Prepare
    class TestClassInbound {
      @validator({ inboundSchema })
      async process(input: { value: number }): Promise<{ data: string }> {
        return { data: JSON.stringify(input) };
      }
    }
    const instance = new TestClassInbound();
    const input = { value: 10 };

    // Act
    const output = await instance.process(input);

    // Assess
    expect(output).toEqual({ data: JSON.stringify(input) });
  });

  it('validates the outbound schema only', async () => {
    // Prepare
    class TestClassOutbound {
      @validator({ outboundSchema })
      async process(_input: { text: string }): Promise<{ result: number }> {
        return { result: 42 };
      }
    }
    const instance = new TestClassOutbound();
    const input = { text: 'hello' };

    // Act
    const output = await instance.process(input);

    // Assess
    expect(output).toEqual({ result: 42 });
  });
});
