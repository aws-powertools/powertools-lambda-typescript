import { addUserAgentMiddleware } from '@aws-lambda-powertools/commons';
import type { GetParametersCommandOutput } from '@aws-sdk/client-ssm';
import {
  GetParameterCommand,
  GetParametersByPathCommand,
  GetParametersCommand,
  ParameterNotFound,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { toBase64 } from '@smithy/util-base64';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpirableValue } from '../../src/base/ExpirableValue.js';
import { CacheKeyKind } from '../../src/constants.js';
import { SetParameterError } from '../../src/errors.js';
import {
  GetParameterError,
  ParameterNotFoundError,
  TransformParameterError,
} from '../../src/index.js';
import { SSMProvider } from '../../src/ssm/index.js';
import type {
  SSMGetParametersByNameFromCacheOutputType,
  SSMGetParametersByNameOptions,
  SSMGetParametersByNameOutputInterface,
  SSMProviderOptions,
  SSMSetOptions,
  SSMSplitBatchAndDecryptParametersOutputType,
} from '../../src/types/SSMProvider.js';

const encoder = new TextEncoder();
vi.mock('@aws-lambda-powertools/commons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aws-lambda-powertools/commons')>()),
  addUserAgentMiddleware: vi.fn(),
}));

describe('Class: SSMProvider', () => {
  const ENVIRONMENT_VARIABLES = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ENVIRONMENT_VARIABLES };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Method: constructor', () => {
    it('adds the middleware to the created AWS SDK', () => {
      // Prepare
      const options: SSMProviderOptions = {};

      // Act
      const provider = new SSMProvider(options);

      // Assess
      expect(provider.client.config).toEqual(
        expect.objectContaining({
          serviceId: 'SSM',
        })
      );
      expect(addUserAgentMiddleware).toHaveBeenCalled();
    });

    it('creates a new AWS SDK using the provided client config', async () => {
      // Prepare
      const options: SSMProviderOptions = {
        clientConfig: {
          region: 'eu-south-2',
        },
      };

      // Act
      const provider = new SSMProvider(options);

      // Assess
      await expect(provider.client.config.region()).resolves.toEqual(
        'eu-south-2'
      );
      expect(addUserAgentMiddleware).toHaveBeenCalled();
    });

    it('uses the provided AWS SDK client', () => {
      // Prepare
      const awsSdkV3Client = new SSMClient({
        endpoint: 'http://localhost:3000',
        serviceId: 'Foo',
      });

      const options: SSMProviderOptions = {
        awsSdkV3Client: awsSdkV3Client,
      };

      // Act
      const provider = new SSMProvider(options);

      // Assess
      expect(provider.client).toEqual(awsSdkV3Client);
      expect(addUserAgentMiddleware).toHaveBeenCalledWith(
        awsSdkV3Client,
        'parameters'
      );
    });

    it('falls back on a new SDK client and logs a warning when an unknown object is provided instead of a client', () => {
      // Prepare
      const awsSdkV3Client = {};
      const options: SSMProviderOptions = {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid client exercises the constructor's fallback to the default SDK client
        awsSdkV3Client: awsSdkV3Client as SSMClient,
      };

      // Act
      const provider = new SSMProvider(options);

      // Assess
      expect(provider.client.config).toEqual(
        expect.objectContaining({
          serviceId: 'SSM',
        })
      );
      expect(console.warn).toHaveBeenNthCalledWith(
        1,
        'awsSdkV3Client is not an AWS SDK v3 client, using default client'
      );
      expect(addUserAgentMiddleware).toHaveBeenCalled();
    });
  });

  describe('Method: getParametersByName', () => {
    class SSMProviderMock extends SSMProvider {
      public getParametersBatchByName = vi.fn();
      public getParametersByNameWithDecryptOption = vi.fn();
    }

    it('calls both getParametersByNameWithDecryptOption and getParametersBatchByName when called with no parameters to decrypt', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters: Record<string, SSMGetParametersByNameOptions> = {
        '/foo/bar': {
          maxAge: 1000,
        },
        '/foo/baz': {
          transform: 'json',
        },
      };
      provider.getParametersByNameWithDecryptOption.mockResolvedValue({
        response: {},
        errors: [],
      });
      provider.getParametersBatchByName.mockResolvedValue({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });

      // Act
      await provider.getParametersByName(parameters, { decrypt: false });

      // Assess
      // throwOnTransformError is true by default
      expect(
        provider.getParametersByNameWithDecryptOption
      ).toHaveBeenCalledWith({}, true);
      expect(provider.getParametersBatchByName).toHaveBeenCalledWith(
        {
          '/foo/bar': {
            maxAge: 1000,
            decrypt: false,
            transform: undefined,
          },
          '/foo/baz': {
            transform: 'json',
            decrypt: false,
            maxAge: 5,
          },
        },
        true,
        false
      );
      expect(provider.getParametersBatchByName).toHaveBeenCalledTimes(1);
    });

    it('calls only getParametersBatchByName when called with all parameters to decrypt', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters: Record<string, SSMGetParametersByNameOptions> = {
        '/foo/bar': {
          maxAge: 1000,
        },
        '/foo/baz': {
          transform: 'json',
        },
      };
      provider.getParametersBatchByName.mockResolvedValue({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });

      // Act
      await provider.getParametersByName(parameters, { decrypt: true });

      // Assess
      expect(provider.getParametersBatchByName).toHaveBeenCalledWith(
        {
          '/foo/bar': {
            maxAge: 1000,
            decrypt: true,
            transform: undefined,
          },
          '/foo/baz': {
            transform: 'json',
            decrypt: true,
            maxAge: 5,
          },
        },
        true,
        true
      );
      expect(provider.getParametersBatchByName).toHaveBeenCalledTimes(1);
      expect(
        provider.getParametersByNameWithDecryptOption
      ).not.toHaveBeenCalled();
    });

    it('calls both getParametersByNameWithDecryptOption and getParametersBatchByName when called with some parameters to decrypt', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters: Record<string, SSMGetParametersByNameOptions> = {
        '/foo/bar': {
          maxAge: 1000,
        },
        '/foo/baz': {
          transform: 'json',
          decrypt: true,
        },
      };
      provider.getParametersByNameWithDecryptOption.mockResolvedValue({
        response: {
          '/foo/baz': 'baz',
        },
        errors: [],
      });
      provider.getParametersBatchByName.mockResolvedValue({
        response: {
          '/foo/bar': 'bar',
        },
        errors: [],
      });

      // Act
      await provider.getParametersByName(parameters, {});

      // Assess
      // throwOnError is true by default
      expect(
        provider.getParametersByNameWithDecryptOption
      ).toHaveBeenCalledWith(
        {
          '/foo/baz': {
            transform: 'json',
            decrypt: true,
            maxAge: 5,
          },
        },
        true
      );
      expect(provider.getParametersBatchByName).toHaveBeenCalledWith(
        {
          '/foo/bar': {
            maxAge: 1000,
            decrypt: false,
            transform: undefined,
          },
        },
        true,
        false
      );
      expect(
        provider.getParametersByNameWithDecryptOption
      ).toHaveBeenCalledTimes(1);
      expect(provider.getParametersBatchByName).toHaveBeenCalledTimes(1);
    });

    it('handles the error and returns it when getParametersBatchByName throws and throwOnError is false', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters: Record<string, SSMGetParametersByNameOptions> = {
        '/foo/bar': {
          maxAge: 1000,
        },
        '/foo/baz': {
          transform: 'json',
        },
      };
      provider.getParametersByNameWithDecryptOption.mockResolvedValue({
        response: {},
        errors: [],
      });
      provider.getParametersBatchByName.mockResolvedValue({
        response: {
          '/foo/baz': 'baz',
        },
        errors: ['/foo/bar'],
      });

      // Act
      const result = await provider.getParametersByName(parameters, {
        decrypt: false,
        throwOnError: false,
      });

      // Assess
      expect(result).toEqual({
        '/foo/baz': 'baz',
        _errors: ['/foo/bar'],
      });
    });

    it('handles the error and returns it when getParametersBatchByName throws and throwOnError is false', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters: Record<string, SSMGetParametersByNameOptions> = {
        '/foo/bar': {
          maxAge: 1000,
        },
        '/foo/baz': {
          transform: 'json',
        },
      };
      provider.getParametersBatchByName.mockResolvedValue({
        response: {},
        errors: ['/foo/bar', '/foo/baz'],
      });

      // Act
      const result = await provider.getParametersByName(parameters, {
        decrypt: true,
        throwOnError: false,
      });

      // Assess
      expect(result).toEqual({
        _errors: ['/foo/bar', '/foo/baz'],
      });
    });
  });

  describe('Method: getParametersByName (mixed decrypt batch)', () => {
    const mockSdk = () => {
      const client = mockClient(SSMClient);
      client.on(GetParameterCommand).resolves({
        Parameter: { Name: '/secret', Value: '{"a":1}' },
      });
      client.on(GetParametersCommand).resolves({
        Parameters: [{ Name: '/plain', Value: '{"b":2}' }],
        InvalidParameters: [],
      });

      return client;
    };

    it('applies the transform to the decrypted parameters', async () => {
      // Prepare
      mockSdk();
      const provider = new SSMProvider();
      const parameters = {
        '/secret': { decrypt: true },
        '/plain': {},
      };

      // Act
      const result = await provider.getParametersByName(parameters, {
        transform: 'json',
      });

      // Assess
      expect(result).toEqual({
        '/secret': { a: 1 },
        '/plain': { b: 2 },
      });
    });

    it('caches the decrypted parameters', async () => {
      // Prepare
      const client = mockSdk();
      const provider = new SSMProvider();
      const parameters = {
        '/secret': { decrypt: true },
        '/plain': {},
      };

      // Act
      await provider.getParametersByName(parameters);
      const result = await provider.getParametersByName(parameters);

      // Assess
      expect(result).toEqual({
        '/secret': '{"a":1}',
        '/plain': '{"b":2}',
      });
      expect(client.commandCalls(GetParameterCommand)).toHaveLength(1);
      expect(client.commandCalls(GetParametersCommand)).toHaveLength(1);
    });

    it('caches the decrypted and the plain parameters for the number of seconds in POWERTOOLS_PARAMETERS_MAX_AGE', async () => {
      // Prepare
      vi.useFakeTimers();
      process.env.POWERTOOLS_PARAMETERS_MAX_AGE = '60';
      const client = mockSdk();
      const provider = new SSMProvider();
      const parameters = {
        '/secret': { decrypt: true },
        '/plain': {},
      };
      await provider.getParametersByName(parameters);

      // Act
      vi.advanceTimersByTime(59_000);
      await provider.getParametersByName(parameters);
      const decryptedWhileFresh = client.commandCalls(GetParameterCommand);
      const plainWhileFresh = client.commandCalls(GetParametersCommand);
      vi.advanceTimersByTime(2000);
      await provider.getParametersByName(parameters);
      const decryptedOnceExpired = client.commandCalls(GetParameterCommand);
      const plainOnceExpired = client.commandCalls(GetParametersCommand);

      // Assess
      expect(decryptedWhileFresh).toHaveLength(1);
      expect(plainWhileFresh).toHaveLength(1);
      expect(decryptedOnceExpired).toHaveLength(2);
      expect(plainOnceExpired).toHaveLength(2);
    });
  });

  describe('Method: getParametersByName (against the SDK)', () => {
    const parameterArn =
      'arn:aws:ssm:eu-west-1:123456789012:parameter/configuration';

    it.each([
      { value: 'false', expected: false },
      { value: '0', expected: 0 },
      { value: 'null', expected: null },
      { value: '""', expected: '' },
    ])('caches the transformed value $value', async ({ value, expected }) => {
      // Prepare
      const client = mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({ Parameters: [{ Name: '/foo', Value: value }] });
      const provider = new SSMProvider();
      const parameters = { '/foo': { transform: 'json' as const } };

      // Act
      await provider.getParametersByName(parameters);
      const result = await provider.getParametersByName(parameters);

      // Assess
      expect(result).toStrictEqual({ '/foo': expected });
      expect(client.commandCalls(GetParametersCommand)).toHaveLength(1);
    });

    it('joins the selector the API returns separately back to the requested name', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [
            {
              Name: '/configuration',
              Selector: ':production',
              Value: '{"enabled":true}',
            },
          ],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();

      // Act
      const result = await provider.getParametersByName({
        '/configuration:production': { transform: 'json' },
      });

      // Assess
      expect(result).toStrictEqual({
        '/configuration:production': { enabled: true },
      });
    });

    it.each([
      { case: 'an ARN', requestedName: parameterArn, selector: undefined },
      {
        case: 'an ARN with a selector',
        requestedName: `${parameterArn}:production`,
        selector: ':production',
      },
    ])(
      'returns and caches a parameter requested by $case under the requested name',
      async ({ requestedName, selector }) => {
        // Prepare
        const client = mockClient(SSMClient)
          .on(GetParametersCommand)
          .resolves({
            Parameters: [
              {
                ARN: parameterArn,
                Name: '/configuration',
                Selector: selector,
                Value: '{"enabled":true}',
              },
            ],
            InvalidParameters: [],
          });
        const provider = new SSMProvider();
        const parameters = { [requestedName]: { transform: 'json' as const } };

        // Act
        await provider.getParametersByName(parameters);
        const result = await provider.getParametersByName(parameters);

        // Assess
        expect(result).toStrictEqual({ [requestedName]: { enabled: true } });
        expect(client.commandCalls(GetParametersCommand)).toHaveLength(1);
      }
    );

    it('returns the other parameters when the API reports one as invalid and throwOnError is false', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [{ Name: '/configuration', Value: 'value' }],
          InvalidParameters: ['/missing'],
        });
      const provider = new SSMProvider();

      // Act
      const result = await provider.getParametersByName(
        { '/missing': {}, '/configuration': {} },
        { throwOnError: false }
      );

      // Assess
      expect(result).toStrictEqual({
        '/configuration': 'value',
        _errors: ['/missing'],
      });
    });

    it('reports a parameter that is missing from the response under _errors when throwOnError is false', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [{ Name: '/configuration', Value: 'value' }],
        });
      const provider = new SSMProvider();

      // Act
      const result = await provider.getParametersByName(
        { '/missing': {}, '/configuration': {} },
        { throwOnError: false }
      );

      // Assess
      expect(result).toStrictEqual({
        '/configuration': 'value',
        _errors: ['/missing'],
      });
    });

    it('throws when a parameter is missing from the response and throwOnError is true', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({ Parameters: [], InvalidParameters: [] });
      const provider = new SSMProvider();

      // Act & Assess
      await expect(
        provider.getParametersByName({ '/missing': {} })
      ).rejects.toThrow(
        new GetParameterError('Failed to fetch parameters: /missing')
      );
    });

    it('returns a parameter requested by both its name and its ARN under each of them', async () => {
      // Prepare
      const parameter = {
        ARN: parameterArn,
        Name: '/configuration',
        Value: 'value',
      };
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [parameter, parameter],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();

      // Act
      const result = await provider.getParametersByName({
        '/configuration': {},
        [parameterArn]: {},
      });

      // Assess
      expect(result).toStrictEqual({
        '/configuration': 'value',
        [parameterArn]: 'value',
      });
    });

    it('reports a parameter that fails to transform under _errors when throwOnError is false', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [
            { Name: '/invalid', Value: '{' },
            { Name: '/valid', Value: '{"valid":true}' },
          ],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();

      // Act
      const result = await provider.getParametersByName(
        {
          '/invalid': { transform: 'json' },
          '/valid': { transform: 'json' },
        },
        { throwOnError: false }
      );

      // Assess
      expect(result).toStrictEqual({
        '/valid': { valid: true },
        _errors: ['/invalid'],
      });
    });

    it('does not cache a parameter that fails to transform when throwOnError is false', async () => {
      // Prepare
      const client = mockClient(SSMClient);
      client
        .on(GetParametersCommand)
        .resolvesOnce({
          Parameters: [{ Name: '/invalid', Value: '{' }],
          InvalidParameters: [],
        })
        .resolvesOnce({
          Parameters: [{ Name: '/invalid', Value: '{"fixed":true}' }],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();
      const parameters: Record<string, SSMGetParametersByNameOptions> = {
        '/invalid': { transform: 'json' },
      };

      // Act
      await provider.getParametersByName(parameters, { throwOnError: false });
      const result = await provider.getParametersByName(parameters, {
        throwOnError: false,
      });

      // Assess
      expect(result).toStrictEqual({
        '/invalid': { fixed: true },
        _errors: [],
      });
    });

    it('throws a TransformParameterError when a parameter fails to transform and throwOnError is true', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [{ Name: '/invalid', Value: '{' }],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();

      // Act & Assess
      await expect(
        provider.getParametersByName({ '/invalid': { transform: 'json' } })
      ).rejects.toThrow(TransformParameterError);
    });

    it('reports a decrypted parameter that fails to transform under _errors when throwOnError is false', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParameterCommand)
        .resolves({ Parameter: { Name: '/secret', Value: '{' } })
        .on(GetParametersCommand)
        .resolves({
          Parameters: [{ Name: '/plain', Value: '{"plain":true}' }],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();

      // Act
      const result = await provider.getParametersByName(
        {
          '/secret': { decrypt: true, transform: 'json' },
          '/plain': { transform: 'json' },
        },
        { throwOnError: false }
      );

      // Assess
      expect(result).toStrictEqual({
        '/plain': { plain: true },
        _errors: ['/secret'],
      });
    });

    it('throws a TransformParameterError when a decrypted parameter fails to transform and throwOnError is true', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParameterCommand)
        .resolves({ Parameter: { Name: '/secret', Value: '{' } })
        .on(GetParametersCommand)
        .resolves({
          Parameters: [{ Name: '/plain', Value: '{"plain":true}' }],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();

      // Act & Assess
      await expect(
        provider.getParametersByName({
          '/secret': { decrypt: true, transform: 'json' },
          '/plain': { transform: 'json' },
        })
      ).rejects.toThrow(TransformParameterError);
    });

    it('throws when a parameter is named _errors and throwOnError is false', async () => {
      // Prepare
      const provider = new SSMProvider();

      // Act & Assess
      await expect(
        provider.getParametersByName({ _errors: {} }, { throwOnError: false })
      ).rejects.toThrow(
        'You cannot fetch a parameter named _errors in graceful error mode.'
      );
    });

    it('returns a parameter named __proto__ as an own property', async () => {
      // Prepare
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [{ Name: '__proto__', Value: 'safe-value' }],
          InvalidParameters: [],
        });
      const provider = new SSMProvider();
      const parameters = Object.fromEntries([['__proto__', {}]]);

      // Act
      const result = await provider.getParametersByName(parameters);

      // Assess
      expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe(
        'safe-value'
      );
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    });

    it('fetches a parameter again when it is requested with a maxAge of 0', async () => {
      // Prepare
      const client = mockClient(SSMClient);
      client.on(GetParametersCommand).resolves({
        Parameters: [{ Name: '/foo', Value: 'bar' }],
        InvalidParameters: [],
      });
      const provider = new SSMProvider();

      // Act
      await provider.getParametersByName({ '/foo': { maxAge: 60 } });
      await provider.getParametersByName({ '/foo': { maxAge: 0 } });

      // Assess
      expect(client.commandCalls(GetParametersCommand)).toHaveLength(2);
    });

    it.each([
      { environmentValue: '60', options: undefined, cachedFor: 60 },
      { environmentValue: '60', options: {}, cachedFor: 60 },
      { environmentValue: '60', options: { maxAge: undefined }, cachedFor: 60 },
      { environmentValue: '60', options: { maxAge: 10 }, cachedFor: 10 },
      { environmentValue: undefined, options: undefined, cachedFor: 5 },
    ])(
      'caches a parameter for $cachedFor seconds when POWERTOOLS_PARAMETERS_MAX_AGE is $environmentValue and the options are $options',
      async ({ environmentValue, options, cachedFor }) => {
        // Prepare
        vi.useFakeTimers();
        if (environmentValue !== undefined) {
          process.env.POWERTOOLS_PARAMETERS_MAX_AGE = environmentValue;
        }
        const client = mockClient(SSMClient)
          .on(GetParametersCommand)
          .resolves({ Parameters: [{ Name: '/foo', Value: 'bar' }] });
        const provider = new SSMProvider();
        await provider.getParametersByName({ '/foo': {} }, options);

        // Act
        vi.advanceTimersByTime((cachedFor - 1) * 1000);
        await provider.getParametersByName({ '/foo': {} }, options);
        const callsWhileFresh = client.commandCalls(GetParametersCommand);
        vi.advanceTimersByTime(2000);
        await provider.getParametersByName({ '/foo': {} }, options);
        const callsOnceExpired = client.commandCalls(GetParametersCommand);

        // Assess
        expect(callsWhileFresh).toHaveLength(1);
        expect(callsOnceExpired).toHaveLength(2);
      }
    );

    it('fetches a parameter every time when POWERTOOLS_PARAMETERS_MAX_AGE is 0', async () => {
      // Prepare
      process.env.POWERTOOLS_PARAMETERS_MAX_AGE = '0';
      const client = mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolvesOnce({ Parameters: [{ Name: '/foo', Value: 'old' }] })
        .resolves({ Parameters: [{ Name: '/foo', Value: 'new' }] });
      const provider = new SSMProvider();

      // Act
      await provider.getParametersByName({ '/foo': {} });
      const result = await provider.getParametersByName({ '/foo': {} });

      // Assess
      expect(result).toEqual({ '/foo': 'new' });
      expect(client.commandCalls(GetParametersCommand)).toHaveLength(2);
    });

    it('gives the maxAge of a parameter precedence over POWERTOOLS_PARAMETERS_MAX_AGE', async () => {
      // Prepare
      process.env.POWERTOOLS_PARAMETERS_MAX_AGE = '0';
      const client = mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({ Parameters: [{ Name: '/foo', Value: 'bar' }] });
      const provider = new SSMProvider();

      // Act
      await provider.getParametersByName({ '/foo': { maxAge: 60 } });
      await provider.getParametersByName({ '/foo': { maxAge: 60 } });

      // Assess
      expect(client.commandCalls(GetParametersCommand)).toHaveLength(1);
    });

    it.each(['true', '1'])(
      'decrypts every parameter when POWERTOOLS_PARAMETERS_SSM_DECRYPT is %s',
      async (environmentValue) => {
        // Prepare
        process.env.POWERTOOLS_PARAMETERS_SSM_DECRYPT = environmentValue;
        const client = mockClient(SSMClient);
        client.on(GetParametersCommand).resolves({
          Parameters: [{ Name: '/foo', Value: 'bar' }],
          InvalidParameters: [],
        });
        const provider = new SSMProvider();

        // Act
        await provider.getParametersByName({ '/foo': {} });

        // Assess
        expect(client).toReceiveCommandWith(GetParametersCommand, {
          Names: ['/foo'],
          WithDecryption: true,
        });
      }
    );
  });

  describe('Method: _get', () => {
    it('decrypts the parameter when configured via env variable', async () => {
      // Prepare
      process.env.POWERTOOLS_PARAMETERS_SSM_DECRYPT = 'true';
      const provider = new SSMProvider();
      const parameterName = 'foo';
      const parameterValue = 'foo';
      const client = mockClient(SSMClient)
        .on(GetParameterCommand)
        .resolves({
          Parameter: {
            Value: parameterValue,
          },
        });

      // Act
      const value = await provider.get(parameterName);

      // Assess
      expect(client).toReceiveCommandWith(GetParameterCommand, {
        Name: parameterName,
        WithDecryption: true,
      });
      expect(value).toBe(parameterValue);
    });

    it('gets the parameter using default config', async () => {
      // Prepare
      const provider = new SSMProvider();
      const parameterName = 'foo';
      const parameterValue = 'foo';
      const client = mockClient(SSMClient)
        .on(GetParameterCommand)
        .resolves({
          Parameter: {
            Value: parameterValue,
          },
        });

      // Act
      const value = await provider.get(parameterName);

      // Assess
      expect(client).toReceiveCommandWith(GetParameterCommand, {
        Name: parameterName,
      });
      expect(value).toBe(parameterValue);
    });

    it('throws a ParameterNotFoundError when the parameter is missing and throwOnMissing is set', async () => {
      // Prepare
      const provider = new SSMProvider();
      const parameterName = 'foo';
      mockClient(SSMClient)
        .on(GetParameterCommand)
        .rejects(
          new ParameterNotFound({
            message: 'UnknownError',
            $metadata: {},
          })
        );

      // Act & Assess
      await expect(
        provider.get(parameterName, { throwOnMissing: true })
      ).rejects.toThrow(ParameterNotFoundError);
    });

    it('throws the wrapped GetParameterError when the parameter is missing and throwOnMissing is not set', async () => {
      // Prepare
      const provider = new SSMProvider();
      const parameterName = 'foo';
      mockClient(SSMClient)
        .on(GetParameterCommand)
        .rejects(
          new ParameterNotFound({
            message: 'UnknownError',
            $metadata: {},
          })
        );

      // Act
      const error = await provider.get(parameterName).catch((err) => err);

      // Assess
      expect(error).toBeInstanceOf(GetParameterError);
      expect(error).not.toBeInstanceOf(ParameterNotFoundError);
      if (error instanceof GetParameterError) {
        expect(error.cause).toBeInstanceOf(ParameterNotFound);
      }
    });

    it('rethrows non not-found errors even when throwOnMissing is set', async () => {
      // Prepare
      const provider = new SSMProvider();
      const parameterName = 'foo';
      mockClient(SSMClient)
        .on(GetParameterCommand)
        .rejects(new Error('Some other SDK failure'));

      // Act
      const error = await provider
        .get(parameterName, { throwOnMissing: true })
        .catch((err) => err);

      // Assess
      expect(error).toBeInstanceOf(GetParameterError);
      expect(error).not.toBeInstanceOf(ParameterNotFoundError);
    });

    it('uses the provided sdkOptions when getting a paramter', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient).on(GetParameterCommand).resolves({});
      const parameterName = 'foo';

      // Act
      await provider.get(parameterName, {
        sdkOptions: { WithDecryption: true },
      });

      // Assess
      expect(client).toReceiveCommandWith(GetParameterCommand, {
        Name: parameterName,
        WithDecryption: true,
      });
    });

    it('decrypts the parameter when enabling decrypt', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient).on(GetParameterCommand).resolves({});
      const parameterName = 'foo';

      // Act
      await provider.get(parameterName, { decrypt: true });

      // Assess
      expect(client).toReceiveCommandWith(GetParameterCommand, {
        Name: parameterName,
        WithDecryption: true,
      });
    });
  });

  describe('Method: _getMultiple', () => {
    it('uses the provided path and passes it to the underlying sdk', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({});
      const parameterPath = '/foo';

      // Act
      await provider.getMultiple(parameterPath);

      // Assess
      expect(client).toReceiveCommandWith(GetParametersByPathCommand, {
        Path: parameterPath,
      });
    });

    it('passes down the provided sdkOptions to the underlying SDK', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({
          Parameters: [],
        });
      const parameterPath = '/foo';

      // Act
      await provider.getMultiple(parameterPath, {
        sdkOptions: { MaxResults: 10 },
      });

      // Assess
      expect(client).toReceiveCommandWith(GetParametersByPathCommand, {
        Path: parameterPath,
        MaxResults: 10,
      });
    });

    it('uses the default options when no options are provided', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({
          Parameters: [],
        });
      const parameterPath = '/foo';

      // Act
      await provider.getMultiple(parameterPath);

      // Assess
      expect(client).toReceiveCommandWith(GetParametersByPathCommand, {
        Path: parameterPath,
      });
    });

    it('uses the provided config when recursive or decrypt are enabled', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({
          Parameters: [],
        });
      const parameterPath = '/foo';

      // Act
      await provider.getMultiple(parameterPath, {
        recursive: false,
        decrypt: true,
      });

      // Assess
      expect(client).toReceiveCommandWith(GetParametersByPathCommand, {
        Path: parameterPath,
        Recursive: false,
        WithDecryption: true,
      });
    });

    it('returns an object with the names when multiple parameters that share the same path as suffix are retrieved', async () => {
      // Prepare
      const provider = new SSMProvider();
      mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({
          Parameters: [
            {
              Name: '/foo/bar',
              Value: 'bar',
            },
            {
              Name: '/foo/baz',
              Value: 'baz',
            },
          ],
        });
      const parameterPath = '/foo';

      // Act
      const parameters = await provider.getMultiple(parameterPath);

      // Assess
      expect(parameters).toEqual({
        bar: 'bar',
        baz: 'baz',
      });
    });

    it('scrolls through the pages and aggregates the results when when multiple pages are found', async () => {
      // Prepare
      const provider = new SSMProvider();
      mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolvesOnce({
          Parameters: [
            {
              Name: '/foo/bar',
              Value: 'bar',
            },
          ],
          NextToken: 'someToken',
        })
        .resolves({
          Parameters: [
            {
              Name: '/foo/baz',
              Value: 'baz',
            },
          ],
        });
      const parameterPath = '/foo';

      // Act
      const parameters = await provider.getMultiple(parameterPath);

      // Assess
      expect(parameters).toEqual({
        bar: 'bar',
        baz: 'baz',
      });
    });

    it('keeps the path separators of a nested name when the path ends with a slash', async () => {
      // Prepare
      const provider = new SSMProvider();
      mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({
          Parameters: [
            { Name: '/foo/bar', Value: 'bar' },
            { Name: '/foo/nested/baz', Value: 'baz' },
          ],
        });

      // Act
      const parameters = await provider.getMultiple('/foo/', {
        recursive: true,
      });

      // Assess
      expect(parameters).toStrictEqual({
        bar: 'bar',
        'nested/baz': 'baz',
      });
    });

    it('returns a parameter named __proto__ as an own property', async () => {
      // Prepare
      const provider = new SSMProvider();
      mockClient(SSMClient)
        .on(GetParametersByPathCommand)
        .resolves({
          Parameters: [{ Name: '/foo/__proto__', Value: 'safe-value' }],
        });

      // Act
      const parameters = await provider.getMultiple('/foo');

      // Assess
      expect(
        Object.getOwnPropertyDescriptor(parameters, '__proto__')?.value
      ).toBe('safe-value');
      expect(Object.getPrototypeOf(parameters)).toBe(Object.prototype);
    });
  });

  describe('Method: _getParametersByName', () => {
    class SSMProviderMock extends SSMProvider {
      public transformAndCacheGetParametersResponse = vi.fn();

      public _getParametersByName(
        parameters: Record<string, SSMGetParametersByNameOptions>,
        throwOnError: boolean,
        decrypt: boolean
      ): Promise<SSMGetParametersByNameOutputInterface> {
        return super._getParametersByName(parameters, throwOnError, decrypt);
      }
    }

    it('passes down the config when called with a list of parameters', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const client = mockClient(SSMClient)
        .on(GetParametersCommand)
        .resolves({
          Parameters: [
            {
              Name: '/foo/bar',
              Value: 'bar',
            },
            {
              Name: '/foo/baz',
              Value: 'baz',
            },
          ],
          InvalidParameters: [],
        });
      const parameters = {
        '/foo/bar': {
          throwOnError: true,
          decrypt: true,
        },
        '/foo/baz': {
          throwOnError: false,
          decrypt: false,
        },
      };
      provider.transformAndCacheGetParametersResponse.mockReturnValue({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });

      // Act
      const results = await provider._getParametersByName(
        parameters,
        true,
        true
      );

      // Assess
      expect(results).toEqual({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });
      expect(client).toReceiveCommandWith(GetParametersCommand, {
        Names: ['/foo/bar', '/foo/baz'],
        WithDecryption: true,
      });
      expect(
        provider.transformAndCacheGetParametersResponse
      ).toHaveBeenCalledWith(
        {
          Parameters: [
            {
              Name: '/foo/bar',
              Value: 'bar',
            },
            {
              Name: '/foo/baz',
              Value: 'baz',
            },
          ],
          InvalidParameters: [],
        },
        parameters,
        true
      );
    });

    it('throws a GetParameterError that carries the SDK error when the request fails and throwOnError is true', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const cause = new Error('SSM unavailable');
      mockClient(SSMClient).on(GetParametersCommand).rejects(cause);

      // Act
      const error = await provider
        ._getParametersByName({ '/foo/bar': {}, '/foo/baz': {} }, true, false)
        .catch((caught) => caught);

      // Assess
      expect(error).toBeInstanceOf(GetParameterError);
      if (error instanceof GetParameterError) {
        expect(error.message).toBe(
          'Failed to fetch parameters: /foo/bar, /foo/baz'
        );
        expect(error.cause).toStrictEqual(cause);
      }
    });

    it('returns every name of the batch as an error when the request fails and throwOnError is false', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      mockClient(SSMClient)
        .on(GetParametersCommand)
        .rejects(new Error('SSM unavailable'));

      // Act
      const result = await provider._getParametersByName(
        { '/foo/bar': {}, '/foo/baz': {} },
        false,
        false
      );

      // Assess
      expect(result).toStrictEqual({
        response: {},
        errors: ['/foo/bar', '/foo/baz'],
      });
      expect(
        provider.transformAndCacheGetParametersResponse
      ).not.toHaveBeenCalled();
    });
  });

  describe('Method: getParametersBatchByName', () => {
    class SSMProviderMock extends SSMProvider {
      public getParametersByNameFromCache = vi.fn();
      public getParametersByNameInChunks = vi.fn();

      public getParametersBatchByName(
        parameters: Record<string, SSMGetParametersByNameOptions>,
        throwOnError: boolean,
        decrypt: boolean
      ): Promise<SSMGetParametersByNameOutputInterface> {
        return super.getParametersBatchByName(
          parameters,
          throwOnError,
          decrypt
        );
      }
    }

    it('returns parameters from cache when present', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      provider.getParametersByNameFromCache.mockReturnValueOnce({
        cached: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        toFetch: {},
      });

      // Act
      const parameters = await provider.getParametersBatchByName(
        {
          '/foo/bar': {},
          '/foo/baz': {},
        },
        true,
        true
      );

      // Assess
      expect(parameters).toEqual({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });
      expect(provider.getParametersByNameFromCache).toHaveBeenCalledTimes(1);
      expect(provider.getParametersByNameInChunks).toHaveBeenCalledTimes(0);
    });

    it('retrieves the parameters from remote when not present in the cache', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      provider.getParametersByNameFromCache.mockReturnValueOnce({
        cached: {},
        toFetch: {
          '/foo/bar': {},
          '/foo/baz': {},
        },
      });
      provider.getParametersByNameInChunks.mockResolvedValueOnce({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });

      // Act
      const parameters = await provider.getParametersBatchByName(
        {
          '/foo/bar': {},
          '/foo/baz': {},
        },
        true,
        true
      );

      // Assess
      expect(parameters).toEqual({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });
      expect(provider.getParametersByNameFromCache).toHaveBeenCalledTimes(1);
      expect(provider.getParametersByNameInChunks).toHaveBeenCalledTimes(1);
      expect(provider.getParametersByNameInChunks).toHaveBeenCalledWith(
        {
          '/foo/bar': {},
          '/foo/baz': {},
        },
        true,
        true
      );
    });

    it('retrieves the parameters not present in the cache and returns them, together with the cached ones', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      provider.getParametersByNameFromCache.mockReturnValueOnce({
        cached: {
          '/foo/bar': 'bar',
        },
        toFetch: {
          '/foo/baz': {},
        },
      });

      provider.getParametersByNameInChunks.mockResolvedValueOnce({
        response: {
          '/foo/baz': 'baz',
        },
        errors: [],
      });

      // Act
      const parameters = await provider.getParametersBatchByName(
        {
          '/foo/bar': {},
          '/foo/baz': {},
        },
        true,
        true
      );

      // Assess
      expect(parameters).toEqual({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });
      expect(provider.getParametersByNameFromCache).toHaveBeenCalledTimes(1);
      expect(provider.getParametersByNameInChunks).toHaveBeenCalledTimes(1);
      expect(provider.getParametersByNameInChunks).toHaveBeenCalledWith(
        {
          '/foo/baz': {},
        },
        true,
        true
      );
    });
  });

  describe('Method: getParametersByNameFromCache', () => {
    class SSMProviderMock extends SSMProvider {
      public _add(key: string, value: ExpirableValue): void {
        this.store.set(key, value);
      }

      public _buildKey(name: string): string {
        return this.buildCacheKey(CacheKeyKind.GET, name);
      }

      public getParametersByNameFromCache(
        parameters: Record<string, SSMGetParametersByNameOptions>
      ): SSMGetParametersByNameFromCacheOutputType {
        return super.getParametersByNameFromCache(parameters);
      }
    }

    it('returns an object with parameters split by cached and to fetch', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };
      provider._add(
        provider._buildKey('/foo/bar'),
        new ExpirableValue('my-value', 60000)
      );

      // Act
      const { cached, toFetch } =
        provider.getParametersByNameFromCache(parameters);

      // Assess
      expect(cached).toEqual({
        '/foo/bar': 'my-value',
      });
      expect(toFetch).toEqual({
        '/foo/baz': {},
      });
    });
  });

  describe('Method: getParametersByNameInChunks', () => {
    class SSMProviderMock extends SSMProvider {
      public _getParametersByName = vi.fn();
      public maxGetParametersItems = 1;

      public getParametersByNameInChunks(
        parameters: Record<string, SSMGetParametersByNameOptions>,
        throwOnError: boolean,
        decrypt: boolean
      ): Promise<SSMGetParametersByNameOutputInterface> {
        return super.getParametersByNameInChunks(
          parameters,
          throwOnError,
          decrypt
        );
      }
    }

    it('splits the parameters in chunks and retrieves them', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };

      provider._getParametersByName
        .mockResolvedValueOnce({
          response: { '/foo/bar': 'bar' },
          errors: [],
        })
        .mockResolvedValueOnce({
          response: { '/foo/baz': 'baz' },
          errors: [],
        });

      // Act
      const { response, errors } = await provider.getParametersByNameInChunks(
        parameters,
        false,
        false
      );

      // Assess
      expect(response).toEqual({
        '/foo/bar': 'bar',
        '/foo/baz': 'baz',
      });
      expect(errors).toEqual([]);
      expect(provider._getParametersByName).toHaveBeenCalledTimes(2);
    });

    it('throws if any parameter is not found', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };

      provider._getParametersByName
        .mockResolvedValueOnce({
          response: { '/foo/bar': 'bar' },
          errors: [],
        })
        .mockRejectedValueOnce(new Error('Parameter not found'));

      // Act
      await expect(
        provider.getParametersByNameInChunks(parameters, true, false)
      ).rejects.toThrowError('Parameter not found');
    });

    it('returns an object with params and errors when throwOnError is false', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };

      provider._getParametersByName
        .mockResolvedValueOnce({
          response: { '/foo/bar': 'bar' },
          errors: [],
        })
        .mockResolvedValueOnce({
          response: {},
          errors: ['/foo/baz'],
        });

      // Act
      const { response, errors } = await provider.getParametersByNameInChunks(
        parameters,
        false,
        false
      );

      // Assess
      expect(response).toEqual({
        '/foo/bar': 'bar',
      });
      expect(errors).toEqual(['/foo/baz']);
    });
  });

  describe('Method: getParametersByNameWithDecryptOption', () => {
    class SSMProviderMock extends SSMProvider {
      public _get = vi.fn();

      public getParametersByNameWithDecryptOption(
        parameters: Record<string, SSMGetParametersByNameOptions>,
        throwOnError: boolean
      ): Promise<SSMGetParametersByNameOutputInterface> {
        return super.getParametersByNameWithDecryptOption(
          parameters,
          throwOnError
        );
      }
    }

    it('returns an object with the parameters values', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };
      provider._get.mockResolvedValueOnce('bar').mockResolvedValueOnce('baz');

      // Act
      const { response, errors } =
        await provider.getParametersByNameWithDecryptOption(parameters, false);

      // Assess
      expect(response).toEqual({
        '/foo/bar': 'bar',
        '/foo/baz': 'baz',
      });
      expect(errors).toEqual([]);
    });

    it('returns an object with the params and the errors when throwOnError is set to false', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };
      provider._get
        .mockResolvedValueOnce('bar')
        .mockRejectedValueOnce(new Error('baz'));

      // Act
      const { response, errors } =
        await provider.getParametersByNameWithDecryptOption(parameters, false);

      // Assess
      expect(response).toEqual({
        '/foo/bar': 'bar',
      });
      expect(errors).toEqual(['/foo/baz']);
    });

    it('throws an error if any parameter retrieval throws and throwOnError is set to true', async () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {},
      };
      provider._get
        .mockResolvedValueOnce('bar')
        .mockRejectedValueOnce(new Error('baz'));

      // Act & Assess
      await expect(
        provider.getParametersByNameWithDecryptOption(parameters, true)
      ).rejects.toThrow();
    });
  });

  describe('Method: handleAnyInvalidGetparameterErrors', () => {
    class SSMProviderMock extends SSMProvider {
      public handleAnyInvalidGetParameterErrors(
        result: Partial<GetParametersCommandOutput>,
        throwOnError: boolean
      ): string[] {
        return SSMProvider.handleAnyInvalidGetParameterErrors(
          result,
          throwOnError
        );
      }
    }

    it('does not throw and returns an empty errors array when no error is thrown', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const result = {
        InvalidParameters: [],
      };

      // Act
      const errors = provider.handleAnyInvalidGetParameterErrors(result, false);

      // Assess
      expect(errors).toEqual([]);
    });

    it('returns the errors array when called with errors', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const result = {
        InvalidParameters: ['/foo/bar', '/foo/baz'],
      };

      // Act
      const errors = provider.handleAnyInvalidGetParameterErrors(result, false);

      // Assess
      expect(errors).toEqual(['/foo/bar', '/foo/baz']);
    });

    it('throws an error when throwOnError is set to true and there are errors', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const result = {
        InvalidParameters: ['/foo/bar', '/foo/baz'],
      };

      // Act & Assess
      expect(() =>
        provider.handleAnyInvalidGetParameterErrors(result, true)
      ).toThrowError('Failed to fetch parameters: /foo/bar, /foo/baz');
    });
  });

  describe('Method: splitBatchAndDecryptParameters', () => {
    class SSMProviderMock extends SSMProvider {
      public splitBatchAndDecryptParameters(
        parameters: Record<string, SSMGetParametersByNameOptions>,
        configs: SSMGetParametersByNameOptions
      ): SSMSplitBatchAndDecryptParametersOutputType {
        return SSMProvider.splitBatchAndDecryptParameters(parameters, configs);
      }
    }

    it('returns an object with all the parameters in batch and none has decrypt set to TRUE', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {},
        '/foo/baz': {
          maxAge: 1000,
        },
      };

      // Act
      const { parametersToFetchInBatch, parametersToDecrypt } =
        provider.splitBatchAndDecryptParameters(parameters, {});

      // Assess
      expect(parametersToDecrypt).toEqual({});
      expect(parametersToFetchInBatch).toEqual({
        '/foo/bar': {},
        '/foo/baz': {
          maxAge: 1000,
        },
      });
    });

    it('returns an object with parameters split by decrypt and not to decrypt', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {
          decrypt: true,
        },
        '/foo/baz': {
          decrypt: false,
        },
      };

      // Act
      const { parametersToFetchInBatch, parametersToDecrypt } =
        provider.splitBatchAndDecryptParameters(parameters, {});

      // Assess
      expect(parametersToDecrypt).toEqual({
        '/foo/bar': {
          decrypt: true,
          transform: undefined,
        },
      });
      expect(parametersToFetchInBatch).toEqual({
        '/foo/baz': {
          decrypt: false,
          transform: undefined,
        },
      });
    });

    it('respects any local overrides by giving them precedence over global config without mutating them', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        '/foo/bar': {
          decrypt: true,
        },
        '/foo/baz': {
          maxAge: 1000,
        },
      };

      // Act
      const { parametersToFetchInBatch, parametersToDecrypt } =
        provider.splitBatchAndDecryptParameters(parameters, {
          decrypt: false,
          maxAge: 2000,
        });

      // Assess
      expect(parametersToDecrypt).toEqual({
        '/foo/bar': {
          decrypt: true,
          maxAge: 2000,
          transform: undefined,
        },
      });
      expect(parametersToFetchInBatch).toEqual({
        '/foo/baz': {
          decrypt: false,
          maxAge: 1000,
          transform: undefined,
        },
      });
      expect(parameters).toEqual({
        '/foo/bar': { decrypt: true },
        '/foo/baz': { maxAge: 1000 },
      });
    });
  });

  describe('Method: throwIfErrorsKeyIsPresent', () => {
    class SSMProviderMock extends SSMProvider {
      public throwIfErrorsKeyIsPresent(
        parameters: Record<string, unknown>,
        reservedParameter: string,
        throwOnError: boolean
      ): void {
        SSMProvider.throwIfErrorsKeyIsPresent(
          parameters,
          reservedParameter,
          throwOnError
        );
      }
    }

    it('does not throw when called and no parameter is named _errors', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        foo: 'bar',
        baz: 'qux',
      };

      // Act & Assess
      expect(() =>
        provider.throwIfErrorsKeyIsPresent(parameters, '_errors', false)
      ).not.toThrow();
    });

    it('does not throw when called and a parameter is named _errors, and throwOnError is set to false (graceful error mode)', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        foo: 'bar',
        baz: 'qux',
        _errors: 'baz',
      };

      // Act & Assess
      expect(() =>
        provider.throwIfErrorsKeyIsPresent(parameters, '_errors', false)
      ).toThrow(
        'You cannot fetch a parameter named _errors in graceful error mode.'
      );
    });

    it('throws when called and a parameter is named _errors, and throwOnError is set to true (fail fast mode)', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const parameters = {
        foo: 'bar',
        baz: 'qux',
        _errors: 'baz',
      };

      // Act & Assess
      expect(() =>
        provider.throwIfErrorsKeyIsPresent(parameters, '_errors', true)
      ).not.toThrow();
    });
  });

  describe('Method: transformAndCacheGetParametersResponse', () => {
    class SSMProviderMock extends SSMProvider {
      public transformAndCacheGetParametersResponse(
        response: Partial<GetParametersCommandOutput>,
        parameters: Record<string, SSMGetParametersByNameOptions>,
        throwOnError: boolean
      ): SSMGetParametersByNameOutputInterface {
        return super.transformAndCacheGetParametersResponse(
          response,
          parameters,
          throwOnError
        );
      }

      public _isCached(
        name: string,
        options: SSMGetParametersByNameOptions
      ): boolean {
        return !this.hasKeyExpiredInCache(
          this.buildCacheKey(CacheKeyKind.GET, name, options)
        );
      }
    }

    it('returns an empty object when called with a response that has no Parameters list', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {};

      // Act
      const parameters = provider.transformAndCacheGetParametersResponse(
        response,
        {},
        false
      );

      // Assess
      expect(parameters).toStrictEqual({ response: {}, errors: [] });
    });

    it('returns an empty object when called with an empty response', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [],
      };

      // Act
      const parameters = provider.transformAndCacheGetParametersResponse(
        response,
        {},
        false
      );

      // Assess
      expect(parameters).toStrictEqual({ response: {}, errors: [] });
    });

    it('returns an object with the parameters when called with a response', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [
          {
            Name: '/foo/bar',
            Value: toBase64(encoder.encode('bar')).toString(),
          },
          {
            Name: '/foo/baz',
            Value: 'baz',
          },
        ],
      };

      // Act
      const parameters = provider.transformAndCacheGetParametersResponse(
        response,
        {
          '/foo/bar': {
            transform: 'binary',
          },
          '/foo/baz': {},
        },
        false
      );

      // Assess
      expect(parameters).toEqual({
        response: {
          '/foo/bar': 'bar',
          '/foo/baz': 'baz',
        },
        errors: [],
      });
    });

    it('appends the name of a parameter that fails to transform to the errors when throwOnError is false', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [
          { Name: '/foo/bar', Value: 'not-json' },
          { Name: '/foo/baz', Value: '{"baz":true}' },
        ],
      };

      // Act
      const parameters = provider.transformAndCacheGetParametersResponse(
        response,
        {
          '/foo/bar': { transform: 'json' },
          '/foo/baz': { transform: 'json' },
        },
        false
      );

      // Assess
      expect(parameters).toEqual({
        response: { '/foo/baz': { baz: true } },
        errors: ['/foo/bar'],
      });
    });

    it('throws a TransformParameterError when a parameter fails to transform and throwOnError is true', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [{ Name: '/foo/bar', Value: 'not-json' }],
      };

      // Act & Assess
      expect(() =>
        provider.transformAndCacheGetParametersResponse(
          response,
          { '/foo/bar': { transform: 'json' } },
          true
        )
      ).toThrow(TransformParameterError);
    });

    it('joins the selector returned by the API back to the name of the parameter', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [
          { Name: '/foo/bar', Selector: ':2', Value: 'second-version' },
        ],
      };

      // Act
      const parameters = provider.transformAndCacheGetParametersResponse(
        response,
        { '/foo/bar:2': {} },
        true
      );

      // Assess
      expect(parameters).toEqual({
        response: { '/foo/bar:2': 'second-version' },
        errors: [],
      });
    });

    it('returns a parameter with an empty value as undefined and does not cache it', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [{ Name: '/foo/empty', Value: '' }],
      };

      // Act
      const parameters = provider.transformAndCacheGetParametersResponse(
        response,
        { '/foo/empty': {} },
        true
      );

      // Assess
      expect(parameters).toStrictEqual({
        response: { '/foo/empty': undefined },
        errors: [],
      });
      expect(provider._isCached('/foo/empty', {})).toBe(false);
    });

    it('caches a parameter for the maxAge of its own options', () => {
      // Prepare
      vi.useFakeTimers();
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [
          { Name: '/foo/short', Value: 'short' },
          { Name: '/foo/long', Value: 'long' },
        ],
      };

      // Act
      provider.transformAndCacheGetParametersResponse(
        response,
        { '/foo/short': {}, '/foo/long': { maxAge: 60 } },
        true
      );
      vi.advanceTimersByTime(10_000);

      // Assess
      expect(provider._isCached('/foo/short', {})).toBe(false);
      expect(provider._isCached('/foo/long', { maxAge: 60 })).toBe(true);
    });

    it('returns a parameter named __proto__ as an own property', () => {
      // Prepare
      const provider = new SSMProviderMock();
      const response = {
        Parameters: [{ Name: '__proto__', Value: 'safe-value' }],
      };

      // Act
      const { response: parameters } =
        provider.transformAndCacheGetParametersResponse(
          response,
          Object.fromEntries([['__proto__', {}]]),
          true
        );

      // Assess
      expect(
        Object.getOwnPropertyDescriptor(parameters, '__proto__')?.value
      ).toBe('safe-value');
      expect(Object.getPrototypeOf(parameters)).toBe(Object.prototype);
    });
  });

  describe('Method: set', () => {
    it('sets a parameter successfully', async () => {
      const provider: SSMProvider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(PutParameterCommand)
        .resolves({ Version: 1 });
      const parameterName: string = '/my-parameter';
      const options: SSMSetOptions = { value: 'my-value' };

      const version = await provider.set(parameterName, options);

      expect(version).toBe(1);
      expect(client).toReceiveCommandWith(PutParameterCommand, {
        Name: parameterName,
        Value: options.value,
      });
    });

    it('sets a parameter with sdk options successfully', async () => {
      const provider: SSMProvider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(PutParameterCommand)
        .resolves({ Version: 1 });
      const parameterName: string = '/my-parameter';
      const options: SSMSetOptions = {
        value: 'my-value',
        sdkOptions: { Overwrite: true },
      };

      const version = await provider.set(parameterName, options);

      expect(version).toBe(1);
      expect(client).toReceiveCommandWith(PutParameterCommand, {
        Name: parameterName,
        Value: options.value,
        Overwrite: true,
      });
    });

    it('throws an error if setting a parameter fails', async () => {
      const provider: SSMProvider = new SSMProvider();
      mockClient(SSMClient)
        .on(PutParameterCommand)
        .rejects(new Error('Failed to set parameter'));
      const parameterName: string = '/my-parameter';
      const options: SSMSetOptions = { value: 'my-value' };

      await expect(provider.set(parameterName, options)).rejects.toThrow(
        `Unable to set parameter with name ${parameterName}`
      );
    });

    it.each([
      ['overwrite', true, 'Overwrite'],
      ['description', 'my-description', 'Description'],
      ['parameterType', 'SecureString', 'Type'],
      ['tier', 'Advanced', 'Tier'],
      ['kmsKeyId', 'my-key-id', 'KeyId'],
    ])('sets a parameter with %s option', async (key, value, sdkKey) => {
      const provider: SSMProvider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(PutParameterCommand)
        .resolves({ Version: 1 });
      const parameterName: string = '/my-parameter';
      const options: SSMSetOptions = { value: 'my-value', [key]: value };

      const version = await provider.set(parameterName, options);

      expect(version).toBe(1);
      expect(client).toReceiveCommandWith(PutParameterCommand, {
        Name: parameterName,
        Value: options.value,
        [sdkKey]: value,
      });
    });

    it('sets a standard string parameter without overwriting by default', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient)
        .on(PutParameterCommand)
        .resolves({ Version: 1 });

      // Act
      await provider.set('/my-parameter', { value: 'my-value' });

      // Assess
      expect(client).toReceiveCommandWith(PutParameterCommand, {
        Name: '/my-parameter',
        Value: 'my-value',
        Overwrite: false,
        Tier: 'Standard',
        Type: 'String',
      });
    });

    it('invalidates every cached value of the parameter it sets', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient);
      client
        .on(GetParameterCommand)
        .resolvesOnce({ Parameter: { Name: '/my-parameter', Value: 'old' } })
        .resolvesOnce({ Parameter: { Name: '/my-parameter', Value: 'new' } });
      client.on(PutParameterCommand).resolves({ Version: 2 });
      await provider.get('/my-parameter', { maxAge: 60 });

      // Act
      await provider.set('/my-parameter', { overwrite: true, value: 'new' });
      const value = await provider.get('/my-parameter', { maxAge: 60 });

      // Assess
      expect(value).toBe('new');
      expect(client.commandCalls(GetParameterCommand)).toHaveLength(2);
    });

    it('keeps the cached values of the other parameters it does not set', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient);
      client.on(GetParameterCommand).callsFake((input) => ({
        Parameter: { Name: input.Name, Value: `value-of-${input.Name}` },
      }));
      client.on(PutParameterCommand).resolves({ Version: 2 });
      await provider.get('/my-parameter', { maxAge: 60 });
      await provider.get('/my-other-parameter', { maxAge: 60 });

      // Act
      await provider.set('/my-parameter', { overwrite: true, value: 'new' });
      await provider.get('/my-other-parameter', { maxAge: 60 });

      // Assess
      expect(client.commandCalls(GetParameterCommand)).toHaveLength(2);
    });

    it('keeps the cached value of the parameter when setting it fails', async () => {
      // Prepare
      const provider = new SSMProvider();
      const client = mockClient(SSMClient);
      client
        .on(GetParameterCommand)
        .resolves({ Parameter: { Name: '/my-parameter', Value: 'old' } });
      client.on(PutParameterCommand).rejects(new Error('denied'));
      await provider.get('/my-parameter', { maxAge: 60 });

      // Act
      await expect(
        provider.set('/my-parameter', { value: 'new' })
      ).rejects.toThrow(SetParameterError);
      const value = await provider.get('/my-parameter', { maxAge: 60 });

      // Assess
      expect(value).toBe('old');
      expect(client.commandCalls(GetParameterCommand)).toHaveLength(1);
    });
  });
});
