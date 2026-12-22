import { Ajv } from 'ajv';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SchemaCompilationError,
  SchemaValidationError,
} from '../../src/errors.js';
import type { ValidateParams } from '../../src/types.js';
import { validate } from '../../src/validate.js';

describe('validate function', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns validated data when payload is valid', () => {
    // Prepare
    const payload = { name: 'John', age: 30 };
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        age: { type: 'number' },
      },
      required: ['name', 'age'],
      additionalProperties: false,
    };
    const params: ValidateParams = { payload, schema };

    // Act
    const result = validate<typeof payload>(params);

    // Assess
    expect(result).toEqual(payload);
  });

  it('throws SchemaValidationError when payload is invalid', () => {
    // Prepare
    const payload = { name: 'John', age: '30' };
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        age: { type: 'number' },
      },
      required: ['name', 'age'],
      additionalProperties: false,
    };

    const params: ValidateParams = { payload, schema };

    // Act & Assess
    expect(() => validate(params)).toThrow(SchemaValidationError);
  });

  it('stops after the first error when using the default ajv instance', () => {
    // Prepare
    const payload = Array.from({ length: 10 }, () => 'invalid');
    const schema = {
      type: 'array',
      maxItems: 2,
      items: { type: 'number' },
    };

    // Act
    let validationError: unknown;
    try {
      validate({ payload, schema });
    } catch (error) {
      validationError = error;
    }

    // Assess
    expect(validationError).toBeInstanceOf(SchemaValidationError);
    expect((validationError as SchemaValidationError).cause).toHaveLength(1);
  });

  it('returns all errors when using an ajv instance with allErrors enabled', () => {
    // Prepare
    const payload = Array.from({ length: 10 }, () => 'invalid');
    const schema = {
      type: 'array',
      maxItems: 2,
      items: { type: 'number' },
    };

    // Act
    let validationError: unknown;
    try {
      validate({
        payload,
        schema,
        ajv: new Ajv({ allErrors: true }),
      });
    } catch (error) {
      validationError = error;
    }

    // Assess
    expect(validationError).toBeInstanceOf(SchemaValidationError);
    expect((validationError as SchemaValidationError).cause).toHaveLength(11);
  });

  it('extracts data using envelope when provided', () => {
    // Prepare
    const payload = {
      data: {
        user: { name: 'Alice', age: 25 },
      },
    };
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        age: { type: 'number' },
      },
      required: ['name', 'age'],
      additionalProperties: false,
    };

    const envelope = 'data.user';
    const params: ValidateParams = { payload, schema, envelope };

    // Act
    const result = validate(params);

    // Assess
    expect(result).toEqual({ name: 'Alice', age: 25 });
  });

  it('uses provided ajv instance and custom formats', () => {
    // Prepare
    const payload = { email: 'test@example.com', region: 'us-east-1' };
    const schema = {
      type: 'object',
      properties: {
        email: { type: 'string', format: 'custom-email' },
        region: { type: 'string', format: 'allowedRegions' },
      },
      required: ['email', 'region'],
      additionalProperties: false,
    };

    const ajvInstance = new Ajv({ allErrors: true });
    const formats = {
      'custom-email': {
        validate: (email: string) => email.includes('@'),
      },
      allowedRegions: /^(us-east-1|us-west-1)$/,
    };

    const params: ValidateParams = {
      payload,
      schema,
      ajv: ajvInstance,
      formats,
    };

    // Act
    const result = validate(params);

    // Assess
    expect(result).toEqual(payload);
  });

  it('adds external schemas to ajv instance when provided', () => {
    // Prepare
    const externalSchema = {
      $id: 'http://example.com/schemas/address.json',
      type: 'object',
      properties: {
        street: { type: 'string' },
        city: { type: 'string' },
      },
      required: ['street', 'city'],
      additionalProperties: false,
    };

    const schema = {
      type: 'object',
      properties: {
        address: { $ref: 'http://example.com/schemas/address.json' },
      },
      required: ['address'],
      additionalProperties: false,
    };

    const payload = {
      address: {
        street: '123 Main St',
        city: 'Metropolis',
      },
    };

    const params: ValidateParams = {
      payload,
      schema,
      externalRefs: [externalSchema],
    };

    // Act
    const result = validate(params);

    // Assess
    expect(result).toEqual(payload);
  });

  it('reuses an ajv instance that already holds the external schemas', () => {
    // Prepare
    const externalSchema = {
      $id: 'http://example.com/schemas/name.json',
      type: 'string',
    };
    const schema = {
      type: 'object',
      properties: {
        name: { $ref: 'http://example.com/schemas/name.json' },
      },
      required: ['name'],
    };
    const ajvInstance = new Ajv();
    validate({
      payload: { name: 'John' },
      schema,
      externalRefs: [externalSchema],
      ajv: ajvInstance,
    });

    // Act
    const result = validate({
      payload: { name: 'Jane' },
      schema,
      externalRefs: [externalSchema],
      ajv: ajvInstance,
    });

    // Assess
    expect(result).toEqual({ name: 'Jane' });
  });

  it('throws when an ajv instance holds a different schema with the same id', () => {
    // Prepare
    const schema = {
      type: 'object',
      properties: {
        name: { $ref: 'http://example.com/schemas/name.json' },
      },
      required: ['name'],
    };
    const ajvInstance = new Ajv();
    validate({
      payload: { name: 'John' },
      schema,
      externalRefs: [
        { $id: 'http://example.com/schemas/name.json', type: 'string' },
      ],
      ajv: ajvInstance,
    });

    // Act & Assess
    expect(() =>
      validate({
        payload: { name: 'Jane' },
        schema,
        externalRefs: [
          { $id: 'http://example.com/schemas/name.json', type: 'number' },
        ],
        ajv: ajvInstance,
      })
    ).toThrow(
      'schema with key or id "http://example.com/schemas/name.json" already exists'
    );
  });

  it.each([
    { kind: 'object', externalRefs: { type: 'string' } },
    { kind: 'boolean', externalRefs: true },
  ])(
    'adds a single $kind external schema without an id',
    ({ externalRefs }) => {
      // Prepare
      const payload = { name: 'John' };
      const schema = {
        type: 'object',
        properties: { name: { type: 'string' } },
      };

      // Act
      const result = validate({
        payload,
        schema,
        externalRefs,
      });

      // Assess
      expect(result).toEqual(payload);
    }
  );

  it('throws the correct error when schema compilation fails', () => {
    // Prepare
    const payload = { name: 'John' };
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'invalid-type' },
      },
    };

    const params: ValidateParams = { payload, schema };

    // Act & Assess
    expect(() => validate(params)).toThrow(SchemaCompilationError);
  });

  it.each([
    { case: 'only a schema', options: {} },
    {
      case: 'formats and external references',
      options: {
        formats: { custom: /^a/ },
        externalRefs: [{ $id: 'https://example.com/a.json', type: 'string' }],
      },
    },
  ])('compiles once when called repeatedly with $case', ({ options }) => {
    // Prepare
    const compileSpy = vi.spyOn(Ajv.prototype, 'compile');
    const schema = { $id: 'https://example.com/b.json', type: 'string' };

    // Act
    validate({ payload: 'a', schema, ...options });
    validate({ payload: 'b', schema, ...options });

    // Assess
    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(() => validate({ payload: 1, schema, ...options })).toThrow(
      SchemaValidationError
    );
  });

  it.each([
    {
      case: 'formats',
      schema: { type: 'string', format: 'custom' },
      first: { formats: { custom: /^a/ } },
      second: { formats: { custom: /^b/ } },
    },
    {
      case: 'external references',
      schema: { $ref: 'https://example.com/ref.json' },
      first: {
        externalRefs: { $id: 'https://example.com/ref.json', const: 'a' },
      },
      second: {
        externalRefs: { $id: 'https://example.com/ref.json', const: 'b' },
      },
    },
  ])(
    'applies new $case to an already used schema',
    ({ schema, first, second }) => {
      // Prepare
      validate({ payload: 'a', schema, ...first });

      // Act
      const result = validate({ payload: 'b', schema, ...second });

      // Assess
      expect(result).toBe('b');
      expect(() => validate({ payload: 'a', schema, ...second })).toThrow(
        SchemaValidationError
      );
    }
  );

  it('uses the provided ajv instance for an already used schema', () => {
    // Prepare
    const schema = { type: 'string' };
    const ajv = new Ajv();
    const compileSpy = vi.spyOn(ajv, 'compile');
    validate({ payload: 'a', schema });

    // Act
    validate({ payload: 'a', schema, ajv });

    // Assess
    expect(compileSpy).toHaveBeenCalledTimes(1);
  });

  it('accepts a boolean schema', () => {
    // Act
    const result = validate({ payload: 'a', schema: true });

    // Assess
    expect(result).toBe('a');
  });
});
