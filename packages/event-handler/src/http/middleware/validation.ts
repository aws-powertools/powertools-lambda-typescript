import type { StandardSchemaV1 } from '@standard-schema/spec';
import type {
  Env,
  HandlerResponse,
  Middleware,
  ReqSchema,
  ResSchema,
  TypedRequestContext,
  ValidationConfig,
} from '../../types/http.js';
import {
  normalizeIssuePath,
  RequestValidationError,
  ResponseValidationError,
} from '../errors.js';
import { isJsonContentType } from '../utils.js';

/**
 * Creates a validation middleware from the provided validation configuration.
 *
 * @param config - Validation configuration for request and response
 * @returns Middleware function that validates request/response
 */
export const validate = <
  TEnv extends Env = Env,
  TReq extends ReqSchema = ReqSchema,
  TResBody extends HandlerResponse = HandlerResponse,
  TRes extends ResSchema = ResSchema,
>(
  config: ValidationConfig<TReq, TResBody>
): Middleware<TEnv> => {
  const reqSchemas = config?.req;
  const resSchemas = config?.res;

  return async ({ reqCtx, next }) => {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the router hands middleware the untyped context, and this middleware is what adds the `valid` property that `TReq` and `TRes` describe
    const typedReqCtx = reqCtx as TypedRequestContext<TEnv, TReq, TRes>;
    typedReqCtx.valid = {
      ...(reqSchemas && { req: {} }),
      ...(resSchemas && { res: {} }),
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the type of `valid` is conditional on `TReq` and `TRes`, which TypeScript can't resolve here; the empty objects are filled in once validation passes
    } as TypedRequestContext<TEnv, TReq, TRes>['valid'];

    if (reqSchemas) {
      await validateRequestData<TEnv, TReq>(typedReqCtx, reqSchemas);
    }

    await next();

    if (resSchemas) {
      await validateResponseData<TEnv, TResBody, TRes>(typedReqCtx, resSchemas);
    }
  };
};

async function validateRequestData<TEnv extends Env, TReq extends ReqSchema>(
  typedReqCtx: TypedRequestContext<TEnv, TReq>,
  reqSchemas: NonNullable<ValidationConfig<TReq, HandlerResponse>['req']>
): Promise<void> {
  const schemaEntries: [string, StandardSchemaV1][] = [];
  const dataEntries: [string, unknown][] = [];

  if (reqSchemas.body) {
    const bodyData = await extractBody(typedReqCtx.req);
    schemaEntries.push(['body', reqSchemas.body]);
    dataEntries.push(['body', bodyData]);
  }

  if (reqSchemas.headers) {
    const headers = Object.fromEntries(typedReqCtx.req.headers.entries());
    schemaEntries.push(['headers', reqSchemas.headers]);
    dataEntries.push(['headers', headers]);
  }

  if (reqSchemas.path) {
    schemaEntries.push(['path', reqSchemas.path]);
    dataEntries.push(['path', typedReqCtx.params]);
  }

  if (reqSchemas.query) {
    schemaEntries.push(['query', reqSchemas.query]);
    dataEntries.push(['query', extractQuery(typedReqCtx.req)]);
  }

  const stitchedSchema = createObjectSchema(schemaEntries);
  const stitchedData = Object.fromEntries(dataEntries);

  const result = await stitchedSchema['~standard'].validate(stitchedData);

  if ('issues' in result) {
    throw new RequestValidationError(
      'Validation failed for request',
      result.issues
    );
  }

  const validated = result.value;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `validate` sets `valid.req` before calling this function when there are request schemas, but the conditional type of `valid` hides it while `TReq` is generic
  const mutableValid = typedReqCtx.valid as { req: Record<string, unknown> };
  const mutableReq = mutableValid.req;
  if (reqSchemas.body) mutableReq.body = validated.body;
  if (reqSchemas.headers) mutableReq.headers = validated.headers;
  if (reqSchemas.path) mutableReq.path = validated.path;
  if (reqSchemas.query) mutableReq.query = validated.query;
}

async function validateResponseData<
  TEnv extends Env,
  TResBody extends HandlerResponse,
  TRes extends ResSchema,
>(
  typedReqCtx: TypedRequestContext<TEnv, ReqSchema, TRes>,
  resSchemas: NonNullable<ValidationConfig<ReqSchema, TResBody>['res']>
): Promise<void> {
  const response = typedReqCtx.res;
  const schemaEntries: [string, StandardSchemaV1][] = [];
  const dataEntries: [string, unknown][] = [];

  if (resSchemas.body) {
    const bodyData = await extractBody(response);
    schemaEntries.push(['body', resSchemas.body]);
    dataEntries.push(['body', bodyData]);
  }

  if (resSchemas.headers) {
    const headers = Object.fromEntries(response.headers.entries());
    schemaEntries.push(['headers', resSchemas.headers]);
    dataEntries.push(['headers', headers]);
  }

  const stitchedSchema = createObjectSchema(schemaEntries);
  const stitchedData = Object.fromEntries(dataEntries);

  const result = await stitchedSchema['~standard'].validate(stitchedData);

  if ('issues' in result) {
    throw new ResponseValidationError(
      'Validation failed for response',
      result.issues
    );
  }

  const validated = result.value;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `validate` sets `valid.res` before calling this function when there are response schemas, but the conditional type of `valid` hides it while `TRes` is generic
  const mutableValid = typedReqCtx.valid as { res: Record<string, unknown> };
  if (resSchemas.body) mutableValid.res.body = validated.body;
  if (resSchemas.headers) mutableValid.res.headers = validated.headers;
}

/**
 * Collects the query string parameters, keeping every value of a repeated parameter.
 *
 * A parameter supplied once reaches the schema as a string and a repeated one as an array of
 * its values, so a scalar schema rejects repeated values rather than keeping one of them.
 *
 * @param req - The incoming request
 */
function extractQuery(req: Request): Record<string, string | string[]> {
  const { searchParams } = new URL(req.url);
  return Object.fromEntries(
    [...new Set(searchParams.keys())].map((key) => {
      const values = searchParams.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    })
  );
}

function createObjectSchema(
  entries: [string, StandardSchemaV1][]
): StandardSchemaV1<unknown, Record<string, unknown>> {
  return {
    '~standard': {
      version: 1,
      vendor: 'powertools',
      validate: async (
        data
      ): Promise<StandardSchemaV1.Result<Record<string, unknown>>> => {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: Standard Schema types the input as `unknown`, and both callers in this module pass an object built with `Object.fromEntries`
        const dataObj = data as Record<string, unknown>;
        const validated: Record<string, unknown> = {};
        const allIssues: StandardSchemaV1.Issue[] = [];

        for (const [key, schema] of entries) {
          const result = await schema['~standard'].validate(dataObj[key]);

          for (const issue of result.issues ?? []) {
            allIssues.push({
              message: issue.message,
              path: [
                key,
                ...(issue.path ? normalizeIssuePath(issue.path) : []),
              ],
            });
          }

          if ('value' in result) {
            validated[key] = result.value;
          }
        }

        if (allIssues.length > 0) {
          return { issues: allIssues };
        }

        return { value: validated };
      },
    },
  };
}

/**
 * Reads the body of a request or response for validation.
 *
 * A JSON body is parsed and any other body is read as text, while a request or
 * response without a body at all reaches the schema as `undefined`, so that a
 * schema requiring a body rejects it.
 *
 * @param source - The request or response to read the body from
 */
async function extractBody(source: Request | Response): Promise<unknown> {
  if (source.body === null) return undefined;

  const cloned = source.clone();
  const contentType = source.headers.get('content-type');

  if (isJsonContentType(contentType)) {
    try {
      return await cloned.json();
    } catch {
      if (source instanceof Request) {
        throw new RequestValidationError(
          'Validation failed for request body',
          [],
          {
            cause: new Error('Invalid JSON body'),
          }
        );
      }
      throw new ResponseValidationError(
        'Validation failed for response body',
        [],
        {
          cause: new Error('Invalid JSON body'),
        }
      );
    }
  }

  return await cloned.text();
}
