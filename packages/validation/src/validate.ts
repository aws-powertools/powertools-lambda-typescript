import { extractDataFromEnvelope } from '@aws-lambda-powertools/jmespath/envelopes';
import { Ajv, type AnySchema, type ValidateFunction } from 'ajv';
import { SchemaCompilationError, SchemaValidationError } from './errors.js';
import type { ValidateParams } from './types.js';

/**
 * Adds external schemas to an Ajv instance, skipping the ones it already holds.
 *
 * Ajv throws when a schema with the same `$id` is added twice, which happens when the same
 * Ajv instance is reused across invocations or for both inbound and outbound validation.
 * A schema is skipped only when the instance holds that same schema object under its `$id`,
 * so a different schema with the same `$id` still makes Ajv throw.
 *
 * @param ajv - The Ajv instance to add the schemas to.
 * @param externalRefs - The schema or schemas to add.
 */
const addExternalRefs = (
  ajv: Ajv,
  externalRefs: AnySchema | AnySchema[]
): void => {
  const schemas = Array.isArray(externalRefs) ? externalRefs : [externalRefs];
  for (const schema of schemas) {
    const id = typeof schema === 'object' ? schema.$id : undefined;
    if (typeof id === 'string' && ajv.schemas[id]?.schema === schema) {
      continue;
    }
    ajv.addSchema(schema);
  }
};

/**
 * Caches the last compiled validator of each schema, with the options it was compiled with.
 */
const validatorCache = new WeakMap<
  object,
  Pick<ValidateParams, 'formats' | 'externalRefs'> & {
    validateFn: ValidateFunction;
  }
>();

/**
 * Compiles a schema using the provided Ajv instance, or a new one if omitted.
 *
 * Custom formats and external references are registered on the instance before compiling, so
 * any failure while preparing the schema throws a {@link SchemaCompilationError | `SchemaCompilationError`}
 * with the original error as `cause`.
 *
 * @param params - the validation parameters
 */
const compileSchema = (params: ValidateParams): ValidateFunction => {
  const { schema, formats, externalRefs, ajv } = params;
  const ajvInstance = ajv || new Ajv();

  try {
    if (formats) {
      for (const key of Object.keys(formats)) {
        ajvInstance.addFormat(key, formats[key]);
      }
    }

    if (externalRefs) {
      addExternalRefs(ajvInstance, externalRefs);
    }

    return ajvInstance.compile(schema);
  } catch (error) {
    throw new SchemaCompilationError('Failed to compile schema', {
      cause: error,
    });
  }
};

/**
 * Gets the validator for a schema, compiling it only when the schema, formats, or external references change.
 *
 * Boolean schemas can't be `WeakMap` keys, and custom Ajv instances have their own cache, so neither is cached here.
 *
 * @param params - the validation parameters
 */
const getValidateFunction = (params: ValidateParams): ValidateFunction => {
  const { schema, formats, externalRefs, ajv } = params;
  if (ajv || typeof schema === 'boolean') {
    return compileSchema(params);
  }

  const cached = validatorCache.get(schema);
  if (
    cached &&
    cached.formats === formats &&
    cached.externalRefs === externalRefs
  ) {
    return cached.validateFn;
  }

  const validateFn = compileSchema(params);
  validatorCache.set(schema, { formats, externalRefs, validateFn });
  return validateFn;
};

/**
 * Validates a payload against a JSON schema using Ajv.
 *
 * @example
 * ```typescript
 * import { validate } from '@aws-lambda-powertools/validation';
 *
 * const schema = {
 *   type: 'object',
 *   properties: {
 *     name: { type: 'string' },
 *     age: { type: 'number' },
 *   },
 *   required: ['name', 'age'],
 *   additionalProperties: false,
 * } as const;
 *
 * const payload = { name: 'John', age: 30 };
 *
 * const validatedData = validate({
 *   payload,
 *   schema,
 * });
 * ```
 *
 * When validating, you can also provide an optional JMESPath expression to extract a specific part of the payload
 * before validation using the `envelope` parameter. This is useful when the payload is nested or when you want to
 * validate only a specific part of it.
 *
 * ```typescript
 * import { validate } from '@aws-lambda-powertools/validation';
 *
 * const schema = {
 *   type: 'object',
 *   properties: {
 *     user: { type: 'string' },
 *   },
 *   required: ['user'],
 *   additionalProperties: false,
 * } as const;
 *
 * const payload = {
 *   data: {
 *     user: 'Alice',
 *   },
 * };
 *
 * const validatedData = validate({
 *   payload,
 *   schema,
 *   envelope: 'data',
 * });
 * ```
 *
 * Since the Validation utility is built on top of Ajv, you can also provide custom formats and external references
 * to the validation process. This allows you to extend the validation capabilities of Ajv to suit your specific needs.
 *
 * @example
 * ```typescript
 * import { validate } from '@aws-lambda-powertools/validation';
 *
 * const formats = {
 *   ageRange: (value: number) => return value >= 0 && value <= 120,
 * };
 *
 * const definitionSchema = {
 *   $id: 'https://example.com/schemas/definitions.json',
 *   definitions: {
 *     user: {
 *       type: 'object',
 *       properties: {
 *         name: { type: 'string' },
 *         age: { type: 'number', format: 'ageRange' },
 *       },
 *       required: ['name', 'age'],
 *       additionalProperties: false,
 *     }
 *   }
 * } as const;
 *
 * const schema = {
 *   $id: 'https://example.com/schemas/user.json',
 *   type: 'object',
 *   properties: {
 *     user: { $ref: 'definitions.json#/definitions/user' },
 *   },
 *   required: ['user'],
 *   additionalProperties: false,
 * } as const;
 *
 * const payload = {
 *   user: {
 *     name: 'Alice',
 *     age: 25,
 *   },
 * };
 *
 * const validatedData = validate({
 *   payload,
 *   schema,
 *   externalRefs: definitionSchema,
 *   formats,
 * });
 * ```
 *
 * Additionally, you can provide an existing Ajv instance to reuse the same instance across multiple validations. If
 * you don't provide an Ajv instance, the compiled schema is cached and reused as long as you pass the same `schema`,
 * `formats`, and `externalRefs` objects.
 *
 * @param params.payload - The payload to validate.
 * @param params.schema - The JSON schema to validate against.
 * @param params.envelope - Optional JMESPath expression to use as envelope for the payload.
 * @param params.formats - Optional formats for validation.
 * @param params.externalRefs - Optional external references for validation.
 * @param params.ajv - Optional Ajv instance to use for validation; if omitted, Ajv's default options are used.
 */
const validate = <T = unknown>(params: ValidateParams): T => {
  const { payload, envelope } = params;
  const validateFn = getValidateFunction(params);

  const trimmedEnvelope = envelope?.trim();
  const dataToValidate = trimmedEnvelope
    ? extractDataFromEnvelope(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the public ValidateParams type accepts any payload, but the envelope search takes a JSON object
        payload as Record<string, unknown>,
        trimmedEnvelope
      )
    : payload;

  const valid = validateFn(dataToValidate);
  if (!valid) {
    throw new SchemaValidationError('Schema validation failed', {
      cause: validateFn.errors,
    });
  }

  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Ajv checked the data against the schema, but the compiler can't relate the schema to the caller's T
  return dataToValidate as T;
};

export { validate };
