import context from '@aws-lambda-powertools/testing-utils/context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestError,
  HttpStatusCodes,
  InternalServerError,
  MethodNotAllowedError,
  NotFoundError,
  ParameterValidationError,
  Router,
} from '../../../../src/http/index.js';
import {
  createTestALBEvent,
  createTestEvent,
  createTestEventV2,
} from '../helpers.js';

describe.each([
  { version: 'V1', createEvent: createTestEvent },
  { version: 'V2', createEvent: createTestEventV2 },
  { version: 'ALB', createEvent: createTestALBEvent },
])('Class: Router - Error Handler Cycles ($version)', ({ createEvent }) => {
  it.each([
    { name: 'specific', errorClass: BadRequestError },
    { name: 'catch-all', errorClass: Error },
  ])(
    'stops an async $name handler from re-entering',
    async ({ errorClass }) => {
      // Prepare
      const app = new Router();
      let calls = 0;
      const errorHandler = vi.fn(async (error: Error) => {
        calls += 1;
        // Keep a regression from hanging the test runner.
        if (calls > 50) throw new Error('Test bailout');
        throw error;
      });
      app.errorHandler(errorClass, errorHandler);
      app.get('/test', () => {
        throw new BadRequestError('Invalid request');
      });

      // Act
      const result = await app.resolve(createEvent('/test', 'GET'), context);

      // Assess
      expect(errorHandler).toHaveBeenCalledTimes(1);
      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body ?? '{}')).toEqual({
        statusCode: 400,
        error: 'BadRequestError',
        message: 'Invalid request',
      });
    }
  );

  it('stops a synchronous handler from throwing fresh matching errors repeatedly', async () => {
    // Prepare
    const app = new Router();
    let calls = 0;
    const errorHandler = vi.fn(() => {
      calls += 1;
      if (calls > 50) throw new Error('Test bailout');
      throw new BadRequestError('Replacement error');
    });
    app.errorHandler(BadRequestError, errorHandler);
    app.get('/test', () => {
      throw new BadRequestError('Original error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(errorHandler).toHaveBeenCalledTimes(1);
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body ?? '{}').message).toBe('Replacement error');
  });

  it('stops a cycle between two handlers', async () => {
    // Prepare
    const app = new Router();
    let calls = 0;
    const firstHandler = vi.fn(async () => {
      calls += 1;
      if (calls > 50) throw new Error('Test bailout');
      throw new NotFoundError('Translated error');
    });
    const secondHandler = vi.fn(async () => {
      throw new BadRequestError('Cycle returns to the first handler');
    });
    app.errorHandler(BadRequestError, firstHandler);
    app.errorHandler(NotFoundError, secondHandler);
    app.get('/test', () => {
      throw new BadRequestError('Original error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(1);
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body ?? '{}').message).toBe(
      'Cycle returns to the first handler'
    );
  });

  it('tracks a shared handler registered for multiple error types', async () => {
    // Prepare
    const app = new Router();
    let calls = 0;
    const errorHandler = vi.fn(async () => {
      calls += 1;
      if (calls > 50) throw new Error('Test bailout');
      throw new NotFoundError('Translated error');
    });
    app.errorHandler<Error>([BadRequestError, NotFoundError], errorHandler);
    app.get('/test', () => {
      throw new BadRequestError('Original error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(errorHandler).toHaveBeenCalledTimes(1);
    expect(result.statusCode).toBe(404);
    expect(JSON.parse(result.body ?? '{}').message).toBe('Translated error');
  });

  it('allows delegation to a different error handler', async () => {
    // Prepare
    const app = new Router();
    const firstHandler = vi.fn(async () => {
      throw new NotFoundError('Translated error');
    });
    const secondHandler = vi.fn(
      async () => new Response('Custom not found', { status: 404 })
    );
    app.errorHandler(BadRequestError, firstHandler);
    app.errorHandler(NotFoundError, secondHandler);
    app.get('/test', () => {
      throw new BadRequestError('Original error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(1);
    expect(result.statusCode).toBe(404);
    expect(result.body).toBe('Custom not found');
  });

  it('keeps error handler tracking local to concurrent requests', async () => {
    // Prepare
    const app = new Router();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let calls = 0;
    const errorHandler = vi.fn(async (error: Error) => {
      calls += 1;
      if (calls > 50) throw new Error('Test bailout');
      entered.resolve();
      await release.promise;
      throw error;
    });
    app.errorHandler(BadRequestError, errorHandler);
    app.get('/test/:id', ({ req }) => {
      throw new BadRequestError(new URL(req.url).pathname);
    });

    // Act
    const first = app.resolve(createEvent('/test/first', 'GET'), context);
    await entered.promise;
    const second = app.resolve(createEvent('/test/second', 'GET'), context);
    release.resolve();
    const results = await Promise.all([first, second]);

    // Assess
    expect(errorHandler).toHaveBeenCalledTimes(2);
    expect(results.map((result) => result.statusCode)).toEqual([400, 400]);
    expect(
      results.map((result) => JSON.parse(result.body ?? '{}').message)
    ).toEqual(['/test/first', '/test/second']);
  });
});

describe.each([
  { version: 'V1', createEvent: createTestEvent },
  { version: 'V2', createEvent: createTestEventV2 },
])('Class: Router - Error Handling ($version)', ({ createEvent }) => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });
  it('calls registered error handler when BadRequestError is thrown', async () => {
    // Prepare
    const app = new Router();
    vi.stubEnv('POWERTOOLS_DEV', 'true');

    app.errorHandler(BadRequestError, async (error) => ({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      error: 'Bad Request',
      message: `Handled: ${error.message}`,
    }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Handled: test error',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('calls notFound handler when route is not found', async () => {
    // Prepare
    const app = new Router();

    app.notFound(async (error) => ({
      error: 'Not Found',
      message: `Custom: ${error.message}`,
    }));

    // Act
    const result = await app.resolve(
      createEvent('/nonexistent', 'GET'),
      context
    );

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.NOT_FOUND,
      body: JSON.stringify({
        error: 'Not Found',
        message: 'Custom: Route /nonexistent for method GET not found',
        statusCode: HttpStatusCodes.NOT_FOUND,
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it.each([
    { scenario: 'shared', body: { message: 'Something went wrong' } },
    {
      scenario: 'frozen',
      body: Object.freeze({ message: 'Something went wrong' }),
    },
  ])(
    'sets the status code of each error when an error handler returns a $scenario object',
    async ({ body }) => {
      // Prepare
      const app = new Router();
      app.errorHandler(Error, async () => body);
      app.get('/test', () => {
        throw new Error('boom');
      });

      // Act
      const notFound = await app.resolve(
        createEvent('/nonexistent', 'GET'),
        context
      );
      const failure = await app.resolve(createEvent('/test', 'GET'), context);

      // Assess
      expect(notFound.statusCode).toBe(HttpStatusCodes.NOT_FOUND);
      expect(notFound.body).toBe(
        JSON.stringify({
          message: 'Something went wrong',
          statusCode: HttpStatusCodes.NOT_FOUND,
        })
      );
      expect(failure.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
      expect(failure.body).toBe(
        JSON.stringify({ message: 'Something went wrong' })
      );
      expect(body).toEqual({ message: 'Something went wrong' });
    }
  );

  it('calls methodNotAllowed handler when MethodNotAllowedError is thrown', async () => {
    // Prepare
    const app = new Router();

    app.methodNotAllowed(async (error) => ({
      error: 'Method Not Allowed',
      message: `Custom: ${error.message}`,
    }));

    app.get('/test', () => {
      throw new MethodNotAllowedError('POST not allowed');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.METHOD_NOT_ALLOWED,
      body: JSON.stringify({
        error: 'Method Not Allowed',
        message: 'Custom: POST not allowed',
        statusCode: HttpStatusCodes.METHOD_NOT_ALLOWED,
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('falls back to default error handler when registered handler throws', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', '');
    const app = new Router();

    app.errorHandler(BadRequestError, () => {
      throw new Error('Handler failed');
    });

    app.get('/test', () => {
      throw new BadRequestError('original error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
        error: 'Internal Server Error',
        message: 'Internal Server Error',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('uses default handling when no error handler is registered', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', '');
    const app = new Router();

    app.get('/test', () => {
      throw new Error('unhandled error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
        error: 'Internal Server Error',
        message: 'Internal Server Error',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('calls most specific error handler when multiple handlers match', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(Error, async () => ({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      error: 'Generic Error',
      message: 'Generic handler',
    }));

    app.errorHandler(BadRequestError, async () => ({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Specific handler',
    }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Specific handler',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('uses HttpError toJSON method when no custom handler is registered', async () => {
    // Prepare
    const app = new Router();

    app.get('/test', () => {
      throw new InternalServerError('service error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
        error: 'InternalServerError',
        message: 'service error',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('hides error details when POWERTOOLS_DEV env var is not set', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', '');
    const app = new Router();

    app.get('/test', () => {
      throw new Error('sensitive error details');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
        error: 'Internal Server Error',
        message: 'Internal Server Error',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('shows error details in development mode', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    const app = new Router();

    app.get('/test', () => {
      throw new Error('debug error details');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(result.headers).toEqual({ 'content-type': 'application/json' });
    expect(result.isBase64Encoded).toBe(false);

    const body = JSON.parse(result.body ?? '{}');
    expect(body.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(body.error).toBe('Internal Server Error');
    expect(body.message).toBe('debug error details');
    expect(body.stack).toBeDefined();
    expect(body.details).toBeDefined();
    expect(body.details.errorName).toBe('Error');
  });

  it('accepts array of error types for single handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(
      [BadRequestError, MethodNotAllowedError],
      async (error: Error) => ({
        statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
        error: 'Validation Error',
        message: `Array handler: ${error.message}`,
      })
    );

    app.get('/bad', () => {
      throw new BadRequestError('bad request');
    });

    app.get('/method', () => {
      throw new MethodNotAllowedError('method not allowed');
    });

    // Act
    const badResult = await app.resolve(createEvent('/bad', 'GET'), context);
    const methodResult = await app.resolve(
      createEvent('/method', 'GET'),
      context
    );

    // Assess
    const expectedBadResult = {
      statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
        error: 'Validation Error',
        message: 'Array handler: bad request',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    };
    const expectedMethodResult = {
      statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
        error: 'Validation Error',
        message: 'Array handler: method not allowed',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    };

    expect(badResult).toEqual(expectedBadResult);
    expect(methodResult).toEqual(expectedMethodResult);
  });

  it('replaces previous handler when registering new handler for same error type', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, async () => ({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      error: 'First Handler',
      message: 'first',
    }));

    app.errorHandler(BadRequestError, async (error) => ({
      statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
      error: 'Second Handler',
      message: `second: ${error.message}`,
    }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
        error: 'Second Handler',
        message: 'second: test error',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('returns response with correct Content-Type header', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, async (error) => ({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      error: 'Bad Request',
      message: error.message,
    }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.headers?.['content-type']).toBe('application/json');
  });

  it('passes request, event, and context to functional error handlers', async () => {
    // Prepare
    const app = new Router();
    const testEvent = createEvent('/test', 'GET');

    app.errorHandler(BadRequestError, async (error, reqCtx) => ({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      error: 'Bad Request',
      message: error.message,
      hasRequest: reqCtx.req instanceof Request,
      hasEvent: reqCtx.event === testEvent,
      hasContext: reqCtx.context === context,
    }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(testEvent, context);
    const body = JSON.parse(result.body ?? '{}');

    // Assess
    expect(body.hasRequest).toBe(true);
    expect(body.hasEvent).toBe(true);
    expect(body.hasContext).toBe(true);
  });

  it('handles returning a Response from the error handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(
      BadRequestError,
      async () =>
        new Response(
          JSON.stringify({
            foo: 'bar',
          }),
          {
            status: HttpStatusCodes.BAD_REQUEST,
            headers: {
              'content-type': 'application/json',
            },
          }
        )
    );

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      body: JSON.stringify({
        foo: 'bar',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('handles returning an API Gateway Proxy result from the error handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, async () => ({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      body: JSON.stringify({
        foo: 'bar',
      }),
    }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.BAD_REQUEST,
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
      body: JSON.stringify({
        foo: 'bar',
      }),
    });
  });

  it('handles returning a JSONObject from the error handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, async () => ({ foo: 'bar' }));

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      body: JSON.stringify({
        foo: 'bar',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('handles returning an array from the error handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, async () => ['error1', 'error2']);

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createTestEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      body: JSON.stringify(['error1', 'error2']),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('handles throwing a built in NotFound error from the error handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, () => {
      throw new NotFoundError('This error is thrown from the error handler');
    });

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.NOT_FOUND,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.NOT_FOUND,
        error: 'NotFoundError',
        message: 'This error is thrown from the error handler',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('handles throwing a built in MethodNotAllowedError error from the error handler', async () => {
    // Prepare
    const app = new Router();

    app.errorHandler(BadRequestError, () => {
      throw new MethodNotAllowedError(
        'This error is thrown from the error handler'
      );
    });

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result).toEqual({
      statusCode: HttpStatusCodes.METHOD_NOT_ALLOWED,
      body: JSON.stringify({
        statusCode: HttpStatusCodes.METHOD_NOT_ALLOWED,
        error: 'MethodNotAllowedError',
        message: 'This error is thrown from the error handler',
      }),
      headers: { 'content-type': 'application/json' },
      isBase64Encoded: false,
    });
  });

  it('handles throwing a generic error from the error handler', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', 'true');
    const app = new Router();

    app.errorHandler(BadRequestError, () => {
      throw new Error('This error is thrown from the error handler');
    });

    app.get('/test', () => {
      throw new BadRequestError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(result.headers).toEqual({ 'content-type': 'application/json' });
    expect(result.isBase64Encoded).toBe(false);

    const body = JSON.parse(result.body ?? '{}');
    expect(body.error).toBe('Internal Server Error');
    expect(body.message).toBe('This error is thrown from the error handler');
    expect(body.stack).toBeDefined();
    expect(body.details).toEqual({
      errorName: 'Error',
    });
  });

  it('handles BinaryResult from error handlers', async () => {
    // Prepare
    const app = new Router();
    const { buffer } = new TextEncoder().encode('error binary data');

    class CustomError extends Error {}

    app.errorHandler(CustomError, async () => buffer);
    app.get('/error', () => {
      throw new CustomError('test error');
    });

    // Act
    const result = await app.resolve(createEvent('/error', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(result.isBase64Encoded).toBe(true);
    expect(result.body).toBe(Buffer.from(buffer).toString('base64'));
  });

  it('sets isBase64Encoded when notFound handler returns BinaryResult', async () => {
    // Prepare
    const app = new Router();
    const buffer = new TextEncoder().encode('not found binary');

    app.notFound(async () => buffer.buffer);

    // Act
    const result = await app.resolve(
      createEvent('/nonexistent', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.OK);
    expect(result.isBase64Encoded).toBe(true);
    expect(result.body).toBe(Buffer.from(buffer.buffer).toString('base64'));
  });

  it('calls the methodNotAllowed handler for a method the router does not support', async () => {
    // Prepare
    const app = new Router();
    const handler = vi.fn(async (error: MethodNotAllowedError) => ({
      error: 'Method Not Allowed',
      message: `Custom: ${error.message}`,
    }));
    app.methodNotAllowed(handler);
    app.get('/test', () => ({ ok: true }));

    // Act
    const result = await app.resolve(createEvent('/test', 'CONNECT'), context);

    // Assess
    expect(handler).toHaveBeenCalledOnce();
    expect(result.statusCode).toBe(HttpStatusCodes.METHOD_NOT_ALLOWED);
    expect(JSON.parse(result.body ?? '')).toEqual({
      statusCode: HttpStatusCodes.METHOD_NOT_ALLOWED,
      error: 'Method Not Allowed',
      message: 'Custom: Method CONNECT is not supported',
    });
  });

  it('keeps the built-in 405 for an unsupported method when only a catch-all handler is registered', async () => {
    // Prepare
    const app = new Router();
    const handler = vi.fn(async () => ({ handled: true }));
    app.errorHandler(Error, handler);

    // Act
    const result = await app.resolve(createEvent('/test', 'CONNECT'), context);

    // Assess
    expect(handler).not.toHaveBeenCalled();
    expect(result.statusCode).toBe(HttpStatusCodes.METHOD_NOT_ALLOWED);
    expect(result.body ?? '').toBe('');
  });

  it('returns an internal server error response when a handler throws a value that is not an Error', async () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_DEV', '');
    const app = new Router();
    app.get('/test', () => {
      throw Symbol('failure');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(JSON.parse(result.body ?? '')).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      error: 'Internal Server Error',
      message: 'Internal Server Error',
    });
  });

  it('does not base64 encode the error response when a middleware fails after a binary handler result', async () => {
    // Prepare
    const app = new Router();
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]);
    app.use(async ({ next }) => {
      await next();
      throw new Error('post-processing failed');
    });
    app.get('/pdf', () => ({
      statusCode: 200,
      headers: { 'content-type': 'application/pdf' },
      body: bytes.toString('base64'),
      isBase64Encoded: true,
    }));

    // Act
    const result = await app.resolve(createEvent('/pdf', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(result.isBase64Encoded).toBe(false);
    expect(JSON.parse(result.body ?? '')).toEqual({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      error: 'Internal Server Error',
      message: 'Internal Server Error',
    });
  });
});

describe.each([
  { version: 'V1', createEvent: createTestEvent },
  { version: 'V2', createEvent: createTestEventV2 },
  { version: 'ALB', createEvent: createTestALBEvent },
])('Class: Router - Unhandled Error Logging ($version)', ({ createEvent }) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs the error when a route throws and no error handler matches', async () => {
    // Prepare
    const app = new Router();
    const error = new Error('boom');
    app.get('/test', () => {
      throw error;
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      'Unhandled error, returning 500 Internal Server Error',
      error
    );
  });

  it.each([
    {
      path: '/users/50%off',
      issue: "Parameter 'id' is not correctly percent-encoded",
    },
    { path: '/users/%20', issue: "Parameter 'id' cannot be empty" },
  ])(
    'returns a 400 response when the path parameter in $path is not valid',
    async ({ path, issue }) => {
      // Prepare
      const app = new Router();
      app.get('/users/:id', ({ params }) => ({ id: params.id }));

      // Act
      const result = await app.resolve(createEvent(path, 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(HttpStatusCodes.BAD_REQUEST);
      expect(JSON.parse(result.body ?? '')).toEqual({
        statusCode: HttpStatusCodes.BAD_REQUEST,
        error: 'BadRequestError',
        message: `Parameter validation failed: ${issue}`,
      });
      expect(console.error).not.toHaveBeenCalled();
    }
  );

  it('passes an invalid path parameter to a registered error handler', async () => {
    // Prepare
    const app = new Router();
    app.errorHandler(ParameterValidationError, async (error) => ({
      statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
      issues: error.issues,
    }));
    app.get('/users/:id', ({ params }) => ({ id: params.id }));

    // Act
    const result = await app.resolve(
      createEvent('/users/50%off', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.UNPROCESSABLE_ENTITY);
    expect(JSON.parse(result.body ?? '')).toEqual({
      statusCode: HttpStatusCodes.UNPROCESSABLE_ENTITY,
      issues: ["Parameter 'id' is not correctly percent-encoded"],
    });
  });

  it('logs the error when a middleware throws', async () => {
    // Prepare
    const app = new Router();
    const error = new Error('middleware boom');
    app.use(async () => {
      throw error;
    });
    app.get('/test', () => ({ success: true }));

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      'Unhandled error, returning 500 Internal Server Error',
      error
    );
  });

  it('logs the error thrown by a custom error handler', async () => {
    // Prepare
    const app = new Router();
    const handlerError = new Error('handler boom');
    app.errorHandler(Error, async () => {
      throw handlerError;
    });
    app.get('/test', () => {
      throw new Error('original');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.INTERNAL_SERVER_ERROR);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      'Unhandled error, returning 500 Internal Server Error',
      handlerError
    );
  });

  it('does not log at error level when an error handler handles the error', async () => {
    // Prepare
    const app = new Router();
    app.errorHandler(Error, async () => ({
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
      message: 'handled',
    }));
    app.get('/test', () => {
      throw new Error('boom');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(JSON.parse(result.body ?? '{}').message).toBe('handled');
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'BadRequestError',
      error: new BadRequestError('Invalid request'),
      statusCode: HttpStatusCodes.BAD_REQUEST,
    },
    {
      name: 'InternalServerError',
      error: new InternalServerError('Deliberate failure'),
      statusCode: HttpStatusCodes.INTERNAL_SERVER_ERROR,
    },
  ])(
    'does not log at error level when a route throws an unhandled $name',
    async ({ error, statusCode }) => {
      // Prepare
      const app = new Router();
      app.get('/test', () => {
        throw error;
      });

      // Act
      const result = await app.resolve(createEvent('/test', 'GET'), context);

      // Assess
      expect(result.statusCode).toBe(statusCode);
      expect(console.error).not.toHaveBeenCalled();
    }
  );

  it('does not log at error level when no route matches', async () => {
    // Prepare
    const app = new Router();

    // Act
    const result = await app.resolve(
      createEvent('/nonexistent', 'GET'),
      context
    );

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.NOT_FOUND);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('does not log at error level when an error handler rethrows as an HttpError', async () => {
    // Prepare
    const app = new Router();
    app.errorHandler(Error, async () => {
      throw new BadRequestError('Translated error');
    });
    app.get('/test', () => {
      throw new Error('boom');
    });

    // Act
    const result = await app.resolve(createEvent('/test', 'GET'), context);

    // Assess
    expect(result.statusCode).toBe(HttpStatusCodes.BAD_REQUEST);
    expect(console.error).not.toHaveBeenCalled();
  });
});
