import { addUserAgentMiddleware } from '@aws-lambda-powertools/commons';
import type { InvalidParameterProblem } from '@aws-sdk/client-appconfigdata';
import {
  AppConfigDataClient,
  BadRequestException,
  GetLatestConfigurationCommand,
  StartConfigurationSessionCommand,
} from '@aws-sdk/client-appconfigdata';
import { Uint8ArrayBlobAdapter } from '@smithy/util-stream';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigProvider } from '../../src/appconfig/index.js';
import { ExpirableValue } from '../../src/base/ExpirableValue.js';
import { APPCONFIG_TOKEN_EXPIRATION } from '../../src/constants.js';
import type { AppConfigProviderOptions } from '../../src/types/AppConfigProvider.js';

vi.mock('@aws-lambda-powertools/commons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aws-lambda-powertools/commons')>()),
  addUserAgentMiddleware: vi.fn(),
}));
vi.useFakeTimers();

/**
 * Build the error the service returns when a configuration token is not usable.
 *
 * @param problem - The problem the service reports for the token
 */
const badRequest = (problem: InvalidParameterProblem): BadRequestException =>
  new BadRequestException({
    $metadata: {},
    message: 'Token is no longer valid',
    Reason: 'InvalidParameters',
    Details: {
      InvalidParameters: { ConfigurationToken: { Problem: problem } },
    },
  });

describe('Class: AppConfigProvider', () => {
  const client = mockClient(AppConfigDataClient);

  beforeEach(() => {
    vi.clearAllMocks();
    client.reset();
  });

  describe('Method: constructor', () => {
    it('instantiates a new AWS SDK and adds a middleware to it', () => {
      // Prepare
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };

      // Act
      const provider = new AppConfigProvider(options);

      // Assess
      expect(provider.client.config).toEqual(
        expect.objectContaining({
          serviceId: 'AppConfigData',
        })
      );
      expect(addUserAgentMiddleware).toHaveBeenCalled();
    });

    it('instantiates a new AWS SDK client using the provided config', async () => {
      // Prepare
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
        clientConfig: {
          region: 'eu-south-2',
        },
      };

      // Act
      const provider = new AppConfigProvider(options);

      // Assess
      await expect(provider.client.config.region()).resolves.toEqual(
        'eu-south-2'
      );
      expect(addUserAgentMiddleware).toHaveBeenCalled();
    });

    it('uses the provided AWS SDK client', () => {
      // Prepare
      const awsSdkV3Client = new AppConfigDataClient({
        endpoint: 'http://localhost:8000',
        serviceId: 'Foo',
      });

      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
        awsSdkV3Client: awsSdkV3Client,
      };

      // Act
      const provider = new AppConfigProvider(options);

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
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid client exercises the constructor's fallback to the default SDK client
        awsSdkV3Client: awsSdkV3Client as AppConfigDataClient,
      };

      // Act
      const provider = new AppConfigProvider(options);

      // Assess
      expect(provider.client.config).toEqual(
        expect.objectContaining({
          serviceId: 'AppConfigData',
        })
      );
      expect(console.warn).toHaveBeenNthCalledWith(
        1,
        'awsSdkV3Client is not an AWS SDK v3 client, using default client'
      );
      expect(addUserAgentMiddleware).toHaveBeenCalled();
    });
  });

  describe('Method: _get', () => {
    it('returns the binary configuration as-is', async () => {
      // Prepare
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };
      const provider = new AppConfigProvider(options);
      const name = 'MyAppFeatureFlag';

      const fakeInitialToken = 'aW5pdGlhbFRva2Vu';
      const fakeNextToken = 'bmV4dFRva2Vu';
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');

      client
        .on(StartConfigurationSessionCommand)
        .resolves({
          InitialConfigurationToken: fakeInitialToken,
        })
        .on(GetLatestConfigurationCommand)
        .resolves({
          Configuration: mockData,
          NextPollConfigurationToken: fakeNextToken,
        });

      // Act
      const result = await provider.get(name);

      // Assess
      expect(result).toBe(mockData);
    });

    it('uses the application name from the POWERTOOLS_SERVICE_NAME env variable', async () => {
      // Prepare
      process.env.POWERTOOLS_SERVICE_NAME = 'MyApp';
      const config = {
        environment: 'MyAppProdEnv',
      };
      const provider = new AppConfigProvider(config);
      const name = 'MyAppFeatureFlag';

      const fakeInitialToken = 'aW5pdGlhbFRva2Vu';
      const fakeNextToken = 'bmV4dFRva2Vu';
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');

      client
        .on(StartConfigurationSessionCommand)
        .resolves({
          InitialConfigurationToken: fakeInitialToken,
        })
        .on(GetLatestConfigurationCommand)
        .resolves({
          Configuration: mockData,
          NextPollConfigurationToken: fakeNextToken,
        });

      // Act
      const result = await provider.get(name);

      // Assess
      expect(result).toBe(mockData);
    });

    it('throws when no application is set', () => {
      // Prepare
      process.env.POWERTOOLS_SERVICE_NAME = '';
      const options = {
        environment: 'MyAppProdEnv',
      };

      // Act & Assess
      expect(() => {
        new AppConfigProvider(options);
      }).toThrow();
    });

    it.each(['', ' ', '\t\n'])(
      'throws when the application name is %j',
      (application) => {
        // Prepare
        const options: AppConfigProviderOptions = {
          application,
          environment: 'MyAppProdEnv',
        };

        // Act & Assess
        expect(() => new AppConfigProvider(options)).toThrow(
          'Application name is not defined or POWERTOOLS_SERVICE_NAME is not set'
        );
      }
    );

    it('invalidates the cached token when the response does not have a next token present, thus forcing a new session', async () => {
      // Prepare
      class AppConfigProviderMock extends AppConfigProvider {
        public _addToStore(key: string, value: string): void {
          this.configurationTokenStore.set(key, {
            value,
            expiration: Date.now() + APPCONFIG_TOKEN_EXPIRATION,
          });
        }

        public _storeHas(key: string): boolean {
          return this.configurationTokenStore.has(key);
        }
      }

      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };
      const provider = new AppConfigProviderMock(options);
      const name = 'MyAppFeatureFlag';
      const fakeToken = 'ZmFrZVRva2Vu';
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');

      client.on(GetLatestConfigurationCommand).resolves({
        Configuration: mockData,
        NextPollConfigurationToken: undefined,
      });

      // Act
      provider._addToStore(name, fakeToken);
      await provider.get(name);

      // Assess
      expect(provider._storeHas(name)).toBe(false);
    });

    it('throws when the session response does not include an initial token', async () => {
      // Prepare
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };
      const provider = new AppConfigProvider(options);
      const name = 'MyAppFeatureFlag';

      client.on(StartConfigurationSessionCommand).resolves({
        InitialConfigurationToken: undefined,
      });

      // Act & Assess
      await expect(provider.get(name)).rejects.toThrow(
        'Unable to retrieve the configuration token'
      );
      expect(client.commandCalls(GetLatestConfigurationCommand)).toHaveLength(
        0
      );
    });

    it('passes the session SDK options alongside the identifiers of the configuration', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'aW5pdGlhbFRva2Vu' })
        .on(GetLatestConfigurationCommand)
        .resolves({
          Configuration: Uint8ArrayBlobAdapter.fromString('myAppConfiguration'),
          NextPollConfigurationToken: 'bmV4dFRva2Vu',
        });

      // Act
      await provider.get('MyAppFeatureFlag', {
        sdkOptions: { RequiredMinimumPollIntervalInSeconds: 30 },
      });

      // Assess
      expect(client).toReceiveCommandWith(StartConfigurationSessionCommand, {
        ApplicationIdentifier: 'MyApp',
        ConfigurationProfileIdentifier: 'MyAppFeatureFlag',
        EnvironmentIdentifier: 'MyAppProdEnv',
        RequiredMinimumPollIntervalInSeconds: 30,
      });
    });

    it('polls with the token of the previous response instead of starting another session', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'aW5pdGlhbFRva2Vu' })
        .on(GetLatestConfigurationCommand)
        .resolves({
          Configuration: Uint8ArrayBlobAdapter.fromString('myAppConfiguration'),
          NextPollConfigurationToken: 'bmV4dFRva2Vu',
        });

      // Act
      await provider.get('MyAppFeatureFlag', { forceFetch: true });
      await provider.get('MyAppFeatureFlag', { forceFetch: true });

      // Assess
      expect(
        client.commandCalls(StartConfigurationSessionCommand)
      ).toHaveLength(1);
      expect(
        client.commandCalls(GetLatestConfigurationCommand)[1].args[0].input
      ).toStrictEqual({ ConfigurationToken: 'bmV4dFRva2Vu' });
    });

    it('starts a new session as soon as the locally cached token reaches its expiration', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'aW5pdGlhbFRva2Vu' })
        .on(GetLatestConfigurationCommand)
        .resolves({
          Configuration: Uint8ArrayBlobAdapter.fromString('myAppConfiguration'),
          NextPollConfigurationToken: 'bmV4dFRva2Vu',
        });
      const sessionStart = new Date('2022-03-10').getTime();
      vi.setSystemTime(sessionStart);
      await provider.get('MyAppFeatureFlag', { forceFetch: true });

      // Act
      vi.setSystemTime(sessionStart + APPCONFIG_TOKEN_EXPIRATION);
      await provider.get('MyAppFeatureFlag', { forceFetch: true });

      // Assess
      expect(
        client.commandCalls(StartConfigurationSessionCommand)
      ).toHaveLength(2);
    });

    it('returns the last value when the service returns an empty configuration', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'aW5pdGlhbFRva2Vu' })
        .on(GetLatestConfigurationCommand)
        .resolvesOnce({
          Configuration: mockData,
          NextPollConfigurationToken: 'bmV4dFRva2Vu',
        })
        .resolvesOnce({
          Configuration: Uint8ArrayBlobAdapter.fromString(''),
          NextPollConfigurationToken: 'bmV4dFRva2Vq',
        });

      // Act
      await provider.get('MyAppFeatureFlag', { forceFetch: true });
      const result = await provider.get('MyAppFeatureFlag', {
        forceFetch: true,
      });

      // Assess
      expect(result).toBe(mockData);
    });

    it.each<InvalidParameterProblem>(['Expired', 'Corrupted'])(
      'starts a new session and retries once when the service reports a %s token',
      async (problem) => {
        // Prepare
        const provider = new AppConfigProvider({
          application: 'MyApp',
          environment: 'MyAppProdEnv',
        });
        const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');
        client
          .on(StartConfigurationSessionCommand)
          .resolvesOnce({ InitialConfigurationToken: 'rejected-token' })
          .resolvesOnce({ InitialConfigurationToken: 'replacement-token' })
          .on(GetLatestConfigurationCommand, {
            ConfigurationToken: 'rejected-token',
          })
          .rejects(badRequest(problem))
          .on(GetLatestConfigurationCommand, {
            ConfigurationToken: 'replacement-token',
          })
          .resolves({
            Configuration: mockData,
            NextPollConfigurationToken: 'bmV4dFRva2Vu',
          });

        // Act
        const result = await provider.get('MyAppFeatureFlag');

        // Assess
        expect(result).toBe(mockData);
        expect(
          client.commandCalls(StartConfigurationSessionCommand)
        ).toHaveLength(2);
      }
    );

    it('recognizes an expired token reported by an error from another copy of the SDK', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');
      const foreignError = Object.assign(
        new Error('Token is no longer valid'),
        {
          name: 'BadRequestException',
          Details: {
            InvalidParameters: { ConfigurationToken: { Problem: 'Expired' } },
          },
        }
      );
      client
        .on(StartConfigurationSessionCommand)
        .resolvesOnce({ InitialConfigurationToken: 'rejected-token' })
        .resolvesOnce({ InitialConfigurationToken: 'replacement-token' })
        .on(GetLatestConfigurationCommand, {
          ConfigurationToken: 'rejected-token',
        })
        .rejects(foreignError)
        .on(GetLatestConfigurationCommand, {
          ConfigurationToken: 'replacement-token',
        })
        .resolves({
          Configuration: mockData,
          NextPollConfigurationToken: 'bmV4dFRva2Vu',
        });

      // Act
      const result = await provider.get('MyAppFeatureFlag');

      // Assess
      expect(result).toBe(mockData);
      expect(
        client.commandCalls(StartConfigurationSessionCommand)
      ).toHaveLength(2);
    });

    it('keeps the token when an error that is not a BadRequestException reports an expired token', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      const otherError = Object.assign(new Error('Something else'), {
        Details: {
          InvalidParameters: { ConfigurationToken: { Problem: 'Expired' } },
        },
      });
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'token' })
        .on(GetLatestConfigurationCommand)
        .rejects(otherError);

      // Act & Assess
      await expect(provider.get('MyAppFeatureFlag')).rejects.toThrow();
      expect(
        client.commandCalls(StartConfigurationSessionCommand)
      ).toHaveLength(1);
    });

    it('throws and starts a new session on the next call when the replacement token is rejected too', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'aW5pdGlhbFRva2Vu' })
        .on(GetLatestConfigurationCommand)
        .rejects(badRequest('Expired'));

      // Act
      await expect(
        provider.get('MyAppFeatureFlag', { forceFetch: true })
      ).rejects.toThrow('Token is no longer valid');
      await expect(
        provider.get('MyAppFeatureFlag', { forceFetch: true })
      ).rejects.toThrow('Token is no longer valid');

      // Assess
      expect(
        client.commandCalls(StartConfigurationSessionCommand)
      ).toHaveLength(4);
    });

    it.each([
      [
        'the service reports another problem',
        badRequest('PollIntervalNotSatisfied'),
      ],
      [
        'the request is invalid for another reason',
        new BadRequestException({
          $metadata: {},
          message: 'Token is no longer valid',
        }),
      ],
      [
        'the request fails for another reason',
        new Error('Token is no longer valid'),
      ],
    ])('keeps the token and does not retry when %s', async (_reason, error) => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      client
        .on(StartConfigurationSessionCommand)
        .resolves({ InitialConfigurationToken: 'aW5pdGlhbFRva2Vu' })
        .on(GetLatestConfigurationCommand)
        .rejects(error);

      // Act
      await expect(
        provider.get('MyAppFeatureFlag', { forceFetch: true })
      ).rejects.toThrow('Token is no longer valid');
      await expect(
        provider.get('MyAppFeatureFlag', { forceFetch: true })
      ).rejects.toThrow('Token is no longer valid');

      // Assess
      expect(
        client.commandCalls(StartConfigurationSessionCommand)
      ).toHaveLength(1);
      expect(client.commandCalls(GetLatestConfigurationCommand)).toHaveLength(
        2
      );
    });

    it('keeps the tokens of the other configuration profiles when one of them is rejected', async () => {
      // Prepare
      const provider = new AppConfigProvider({
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      });
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');
      client
        .on(StartConfigurationSessionCommand)
        .callsFake((input) => ({
          InitialConfigurationToken: `initial-${input.ConfigurationProfileIdentifier}`,
        }))
        .on(GetLatestConfigurationCommand)
        .callsFake((input) => {
          if (input.ConfigurationToken === 'initial-MyRejectedFlag') {
            throw badRequest('Expired');
          }

          return {
            Configuration: mockData,
            NextPollConfigurationToken: `next-${input.ConfigurationToken}`,
          };
        });
      await provider.get('MyAppFeatureFlag', { forceFetch: true });

      // Act
      await expect(
        provider.get('MyRejectedFlag', { forceFetch: true })
      ).rejects.toThrow('Token is no longer valid');
      await provider.get('MyAppFeatureFlag', { forceFetch: true });

      // Assess
      expect(
        client
          .commandCalls(StartConfigurationSessionCommand)
          .map((call) => call.args[0].input.ConfigurationProfileIdentifier)
      ).toStrictEqual(['MyAppFeatureFlag', 'MyRejectedFlag', 'MyRejectedFlag']);
    });

    it('returns the last value when the session returns an empty configuration on the second call', async () => {
      // Prepare
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };
      const provider = new AppConfigProvider(options);
      const name = 'MyAppFeatureFlag';

      const fakeInitialToken = 'aW5pdGlhbFRva2Vu';
      const fakeNextToken1 = 'bmV4dFRva2Vu';
      const fakeNextToken2 = 'bmV4dFRva2Vq';
      const mockData = Uint8ArrayBlobAdapter.fromString('myAppConfiguration');

      client
        .on(StartConfigurationSessionCommand)
        .resolves({
          InitialConfigurationToken: fakeInitialToken,
        })
        .on(GetLatestConfigurationCommand)
        .resolvesOnce({
          Configuration: mockData,
          NextPollConfigurationToken: fakeNextToken1,
        })
        .resolvesOnce({
          Configuration: undefined,
          NextPollConfigurationToken: fakeNextToken2,
        });

      // Act

      // Load local cache
      const result1 = await provider.get(name, { forceFetch: true });

      // Read from local cache, given empty response from service
      const result2 = await provider.get(name, { forceFetch: true });

      // Assess
      expect(result1).toBe(mockData);
      expect(result2).toBe(mockData);
    });

    it('starts a new session and fetches the token when the session token has expired', async () => {
      // Prepare
      const options: AppConfigProviderOptions = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };
      const provider = new AppConfigProvider(options);
      const name = 'MyAppFeatureFlag';

      const fakeInitialToken = 'aW5pdGlhbFRva2Vu';
      const fakeSecondToken = 'bZ6pdGlhbFRva3Wk';
      const fakeNextToken1 = 'bmV4dFRva2Vu';
      const mockData = Uint8ArrayBlobAdapter.fromString('foo');
      const mockData2 = Uint8ArrayBlobAdapter.fromString('bar');

      client
        .on(StartConfigurationSessionCommand)
        .resolvesOnce({
          InitialConfigurationToken: fakeInitialToken,
        })
        .resolvesOnce({
          InitialConfigurationToken: fakeSecondToken,
        })
        .on(GetLatestConfigurationCommand, {
          ConfigurationToken: fakeInitialToken,
        })
        .resolves({
          Configuration: mockData,
          NextPollConfigurationToken: fakeNextToken1,
        })
        .on(GetLatestConfigurationCommand, {
          ConfigurationToken: fakeSecondToken,
        })
        .resolves({
          Configuration: mockData2,
          NextPollConfigurationToken: fakeNextToken1,
        });
      vi.setSystemTime(new Date('2022-03-10'));

      // Act
      const result1 = await provider.get(name, { forceFetch: true });
      // Mock time skip of 24hrs
      vi.setSystemTime(new Date('2022-03-11'));
      const result2 = await provider.get(name, { forceFetch: true });

      // Assess
      expect(result1).toBe(mockData);
      expect(result2).toBe(mockData2);
    });
  });

  describe('Method: _getMultiple', () => {
    it('throws when called because of the method being unsopported', async () => {
      // Prepare
      const config = {
        application: 'MyApp',
        environment: 'MyAppProdEnv',
      };
      const path = '/my/path';
      const provider = new AppConfigProvider(config);
      const errorMessage = 'Method not implemented.';

      // Act & Assess
      await expect(provider.getMultiple(path)).rejects.toThrow(errorMessage);
    });
  });
});

describe('Class: ExpirableValue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Method: constructor', () => {
    it('has TTL set to at least maxAge seconds from test start', () => {
      // Prepare
      const seconds = 10;
      const nowTimestamp = Date.now();
      const futureTimestampSeconds = nowTimestamp / 1000 + seconds;

      // Act
      const expirableValue = new ExpirableValue('foo', seconds);

      // Assess
      expect(expirableValue.ttl).toBeGreaterThan(futureTimestampSeconds);
    });
  });

  describe('Method: isExpired', () => {
    it('returns true when maxAge is in the future', () => {
      // Prepare
      const seconds = 60;

      // Act
      const expirableValue = new ExpirableValue('foo', seconds);

      // Assess
      expect(expirableValue.isExpired()).toBeFalsy();
    });

    it('returns false when maxAge is in the past', () => {
      // Prepare
      const seconds = -60;

      // Act
      const expirableValue = new ExpirableValue('foo', seconds);

      // Assess
      expect(expirableValue.isExpired()).toBeTruthy();
    });

    it('returns false at the exact time the value expires', () => {
      // Prepare
      const start = new Date('2022-03-10').getTime();
      vi.setSystemTime(start);
      const expirableValue = new ExpirableValue('foo', 1);

      // Act
      vi.setSystemTime(start + 1_000);

      // Assess
      expect(expirableValue.isExpired()).toBe(false);
    });
  });
});
