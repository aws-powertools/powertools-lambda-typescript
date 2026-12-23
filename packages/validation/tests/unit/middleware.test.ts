import { SQS } from '@aws-lambda-powertools/jmespath/envelopes';
import middy from '@middy/core';
import { Ajv } from 'ajv';
import type { Context } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  SchemaCompilationError,
  SchemaValidationError,
} from '../../src/errors.js';
import { validator } from '../../src/middleware.js';

const inboundSchema = {
  type: 'object',
  properties: {
    inputValue: { type: 'number' },
  },
  required: ['inputValue'],
  additionalProperties: false,
};

const outboundSchema = {
  type: 'object',
  properties: {
    outputValue: { type: 'number' },
  },
  required: ['outputValue'],
  additionalProperties: false,
};

const baseHandler = (event: { inputValue: unknown }) => {
  return {
    outputValue: event.inputValue,
  };
};

describe('Middleware: validator', () => {
  it('validates both inbound and outbound successfully', async () => {
    // Prepare
    const handler = middy(baseHandler).use(
      validator({ inboundSchema, outboundSchema })
    );

    // Act
    const result = await handler({ inputValue: 10 }, {} as Context);

    // Assess
    expect(result).toEqual({ outputValue: 10 });
  });

  it('passes the unwrapped event to the handler when using an envelope', async () => {
    // Prepare
    const handler = middy((event: unknown) => event).use(
      validator({
        inboundSchema: { type: 'array', items: inboundSchema },
        envelope: SQS,
      })
    );
    const event = { Records: [{ body: JSON.stringify({ inputValue: 10 }) }] };

    // Act
    const result = await handler(event, {} as Context);

    // Assess
    expect(result).toEqual([{ inputValue: 10 }]);
  });

  it('throws an error on inbound validation failure', async () => {
    // Prepare
    const handler = middy(baseHandler).use(validator({ inboundSchema }));

    // Act & Assess
    await expect(
      handler({ inputValue: 'invalid' }, {} as Context)
    ).rejects.toThrow(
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
    const handler = middy(() => {
      return 'invalid output';
    }).use(validator({ outboundSchema }));

    // Act & Assess
    await expect(handler({ inputValue: 10 }, {} as Context)).rejects.toThrow(
      new SchemaValidationError('Outbound schema validation failed', {
        cause: [
          expect.objectContaining({
            keyword: 'type',
            message: 'must be object',
          }),
        ],
      })
    );
  });

  it('rejects the event when the inbound schema is false', async () => {
    // Prepare
    const handler = middy(baseHandler).use(validator({ inboundSchema: false }));

    // Act & Assess
    await expect(handler({ inputValue: 10 }, {} as Context)).rejects.toThrow(
      new SchemaValidationError('Inbound schema validation failed', {
        cause: [expect.objectContaining({ keyword: 'false schema' })],
      })
    );
  });

  it('rejects the response when the outbound schema is false', async () => {
    // Prepare
    const handler = middy(baseHandler).use(
      validator({ outboundSchema: false })
    );

    // Act & Assess
    await expect(handler({ inputValue: 10 }, {} as Context)).rejects.toThrow(
      new SchemaValidationError('Outbound schema validation failed', {
        cause: [expect.objectContaining({ keyword: 'false schema' })],
      })
    );
  });

  it('rethrows the compilation error when the inbound schema is invalid', async () => {
    // Prepare
    const handler = middy(baseHandler).use(
      validator({ inboundSchema: { type: 'not-a-json-schema-type' } })
    );

    // Act & Assess
    await expect(handler({ inputValue: 10 }, {} as Context)).rejects.toThrow(
      SchemaCompilationError
    );
  });

  it('rethrows the compilation error when the outbound schema is invalid', async () => {
    // Prepare
    const handler = middy(baseHandler).use(
      validator({ outboundSchema: { type: 'not-a-json-schema-type' } })
    );

    // Act & Assess
    await expect(handler({ inputValue: 10 }, {} as Context)).rejects.toThrow(
      SchemaCompilationError
    );
  });

  it('skips validation when no schemas are provided', async () => {
    // Prepare
    const handler = middy(baseHandler).use(validator({}));

    // Act
    const result = await handler({ inputValue: 'bar' }, {} as Context);

    // Assess
    expect(result).toEqual({ outputValue: 'bar' });
  });

  it('reuses a provided ajv instance with external refs across invocations', async () => {
    // Prepare
    const externalSchema = {
      $id: 'http://example.com/schemas/value.json',
      type: 'number',
    };
    const handler = middy(baseHandler).use(
      validator({
        inboundSchema: {
          type: 'object',
          properties: {
            inputValue: { $ref: 'http://example.com/schemas/value.json' },
          },
          required: ['inputValue'],
        },
        outboundSchema: {
          type: 'object',
          properties: {
            outputValue: { $ref: 'http://example.com/schemas/value.json' },
          },
          required: ['outputValue'],
        },
        externalRefs: [externalSchema],
        ajv: new Ajv(),
      })
    );

    // Act
    const firstResult = await handler({ inputValue: 10 }, {} as Context);
    const secondResult = await handler({ inputValue: 20 }, {} as Context);

    // Assess
    expect(firstResult).toEqual({ outputValue: 10 });
    expect(secondResult).toEqual({ outputValue: 20 });
  });
});
