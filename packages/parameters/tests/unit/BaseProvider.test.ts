import { addUserAgentMiddleware } from '@aws-lambda-powertools/commons';
import { toBase64 } from '@smithy/util-base64';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExpirableValue } from '../../src/base/ExpirableValue.js';
import {
  BaseProvider,
  DEFAULT_PROVIDERS,
  GetMultipleOptions,
  GetOptions,
} from '../../src/base/index.js';
import {
  CacheKeyKind,
  type CacheKeyKindOptions,
  DEFAULT_MAX_AGE_SECS,
} from '../../src/constants.js';
import {
  clearCaches,
  GetParameterError,
  ParameterNotFoundError,
  TransformParameterError,
} from '../../src/index.js';
import type { BaseProviderConstructorOptions } from '../../src/types/BaseProvider.js';

const encoder = new TextEncoder();
vi.mock('@aws-lambda-powertools/commons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aws-lambda-powertools/commons')>()),
  addUserAgentMiddleware: vi.fn(),
}));

class TestProvider extends BaseProvider {
  public constructor(options?: BaseProviderConstructorOptions) {
    super(
      options ?? {
        awsSdkV3ClientPrototype: class {
          readonly #name: string = 'TestProvider';

          public hello(): string {
            return this.#name;
          }
        },
      }
    );
  }

  public _add(key: string, value: ExpirableValue): void {
    this.store.set(key, value);
  }

  public _buildKey(
    kind: CacheKeyKindOptions,
    name: string,
    options?: object
  ): string {
    return this.buildCacheKey(kind, name, options);
  }

  public _get(_name: string): Promise<unknown> {
    throw new Error('Not implemented.');
  }

  public _getClient(): unknown {
    return this.client;
  }

  public _getKeyTest(key: string): ExpirableValue | undefined {
    return this.store.get(key);
  }

  public _getMultiple(
    _path: string
  ): Promise<Record<string, string | undefined>> {
    throw new Error('Not implemented.');
  }

  public _getStoreSize(): number {
    return this.store.size;
  }

  public _invalidateCache(name: string): void {
    this.invalidateCache(name);
  }
}

describe('Class: BaseProvider', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Method: constructor', () => {
    it('leaves the client unset when neither a client nor a prototype is provided', () => {
      // Prepare & Act
      const provider = new TestProvider({});

      // Assess
      expect(provider._getClient()).toBeUndefined();
      expect(addUserAgentMiddleware).not.toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('does not warn when only a prototype is provided', () => {
      // Prepare & Act
      const provider = new TestProvider();

      // Assess
      expect(provider._getClient()).toBeDefined();
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('constructs the prototype with the provided client config when the client is not an SDK client', () => {
      // Prepare
      const received: unknown[] = [];
      class ClientPrototype {
        public constructor(config: unknown) {
          received.push(config);
        }
      }

      // Act
      new TestProvider({
        awsSdkV3Client: {},
        awsSdkV3ClientPrototype: ClientPrototype,
        clientConfig: { region: 'eu-west-1' },
      });

      // Assess
      expect(received).toStrictEqual([{ region: 'eu-west-1' }]);
    });
  });

  describe('Method: addToCache', () => {
    it('skips the cache when maxAge is set to 0', () => {
      // Prepare
      const provider = new TestProvider();

      // Act
      provider.addToCache('my-key', 'value', 0);

      // Assess
      expect(provider._getKeyTest('my-key')).toBeUndefined();
    });

    it('sets the value in the cache when maxAge is set', () => {
      // Prepare
      const provider = new TestProvider();

      // Act
      provider.addToCache('my-key', 'my-value', 5000);

      // Assess
      expect(provider._getKeyTest('my-key')).toEqual(
        expect.objectContaining({
          value: 'my-value',
        })
      );
    });
  });

  describe('Method: get', () => {
    it('throws a GetParameterError when the underlying _get method throws an error', async () => {
      // Prepare
      const provider = new TestProvider();
      const cause = new Error('Not implemented.');

      // Act & Assess
      await expect(provider.get('my-parameter')).rejects.toThrowError(
        new GetParameterError(cause.message, {
          cause,
        })
      );
    });

    it('returns undefined when the parameter is not found and throwOnMissing is not set', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(undefined);

      // Act
      const value = await provider.get('my-parameter');

      // Assess
      expect(value).toBeUndefined();
    });

    it('throws a ParameterNotFoundError when the parameter is not found and throwOnMissing is set', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(undefined);

      // Act & Assess
      await expect(
        provider.get('my-parameter', { throwOnMissing: true })
      ).rejects.toThrow(ParameterNotFoundError);
    });

    it('throws a ParameterNotFoundError that names the parameter when it is not found and throwOnMissing is set', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(undefined);

      // Act & Assess
      await expect(
        provider.get('my-parameter', { throwOnMissing: true })
      ).rejects.toThrow('Parameter my-parameter not found in the store');
    });

    it('throws a ParameterNotFoundError that is also a GetParameterError without a cause', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(undefined);

      // Act
      const error = await provider
        .get('my-parameter', { throwOnMissing: true })
        .catch((err) => err);

      // Assess
      expect(error).toBeInstanceOf(ParameterNotFoundError);
      expect(error).toBeInstanceOf(GetParameterError);
      if (error instanceof ParameterNotFoundError) {
        expect(error.cause).toBeUndefined();
      }
    });

    it('does not throw when the parameter resolves to a falsy but present value and throwOnMissing is set', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue('');

      // Act
      const value = await provider.get('my-parameter', {
        throwOnMissing: true,
      });

      // Assess
      expect(value).toBe('');
    });

    it('returns the cached value when one is available in the cache', async () => {
      // Prepare
      const provider = new TestProvider();
      provider._add(
        provider._buildKey(CacheKeyKind.GET, 'my-parameter'),
        new ExpirableValue('my-value', 5000)
      );

      // Act
      const values = await provider.get('my-parameter');

      // Assess
      expect(values).toEqual('my-value');
    });

    it('skips the cache when forceFetch is set', async () => {
      // Prepare
      const mockData = 'my-remote-value';
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);
      provider._add(
        provider._buildKey(CacheKeyKind.GET, 'my-parameter'),
        new ExpirableValue('my-value', 5000)
      );

      // Act
      const values = await provider.get('my-parameter', { forceFetch: true });

      // Assess
      expect(values).toEqual('my-remote-value');
    });

    it('returns the remote value when the cached one is expired', async () => {
      // Prepare
      const mockData = 'my-remote-value';
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);
      const expirableValue = new ExpirableValue('my-other-value', 0);
      vi.spyOn(expirableValue, 'isExpired').mockImplementation(() => true);
      provider._add(
        provider._buildKey(CacheKeyKind.GET, 'my-parameter'),
        expirableValue
      );

      // Act
      const values = await provider.get('my-parameter');

      // Assess
      expect(values).toEqual('my-remote-value');
    });

    it('transforms a JSON object', async () => {
      // Prepare
      const mockData = JSON.stringify({ foo: 'bar' });
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act
      const value = await provider.get('my-parameter', { transform: 'json' });

      // Assess
      expect(typeof value).toBe('object');
      expect(value).toMatchObject({
        foo: 'bar',
      });
    });

    it('throws when attempting to transform an invalid JSON', async () => {
      // Prepare
      const mockData = `${JSON.stringify({ foo: 'bar' })}{`;
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act & Assess
      await expect(
        provider.get('my-parameter', { transform: 'json' })
      ).rejects.toThrowError(TransformParameterError);
    });

    it('returns the decoded value when called with a binary transform, and the value is a valid string representation of a binary', async () => {
      // Prepare
      const mockData = toBase64(encoder.encode('my-value'));
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act
      const value = await provider.get('my-parameter', { transform: 'binary' });

      // Assess
      expect(typeof value).toBe('string');
      expect(value).toEqual('my-value');
    });

    it('throws when called with a binary transform, and the value is NOT a valid string representation of a binary', async () => {
      // Prepare
      const mockData = 'qw';
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act & Assess
      await expect(
        provider.get('my-parameter', { transform: 'binary' })
      ).rejects.toThrowError(TransformParameterError);
    });

    it('returns the binary as-is when called with no transform, and the value is a valid binary', async () => {
      // Prepare
      const mockData = encoder.encode('my-value');
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act
      const value = await provider.get('my-parameter');

      // Assess
      expect(value).toBeInstanceOf(Uint8Array);
      expect(value).toEqual(mockData);
    });

    it('parses a binary value as JSON when called with a json transform', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(
        encoder.encode('{"snowman":"☃"}')
      );

      // Act
      const value = await provider.get('my-parameter', { transform: 'json' });

      // Assess
      expect(value).toStrictEqual({ snowman: '☃' });
    });

    it('throws when called with a binary transform, and the value is a valid binary but NOT base64 encoded', async () => {
      // Prepare
      const mockData = encoder.encode('my-value');
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act & Assess
      await expect(
        provider.get('my-parameter', { transform: 'binary' })
      ).rejects.toThrowError(TransformParameterError);
    });

    it('returns the parsed value when called with an auto transform, and the value is a valid JSON', async () => {
      // Prepare
      const mockData = JSON.stringify({ foo: 'bar' });
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue(mockData);

      // Act
      const value = await provider.get('my-parameter.json', {
        transform: 'auto',
      });

      // Assess
      expect(value).toStrictEqual({ foo: 'bar' });
    });
  });

  describe('Method: getMultiple', () => {
    it('throws a GetParameterError when the underlying _getMultiple throws', async () => {
      // Prepare
      const provider = new TestProvider();
      const cause = new Error('Some error.');
      vi.spyOn(provider, '_getMultiple').mockRejectedValue(cause);

      // Act & Assess
      await expect(provider.getMultiple('my-parameter')).rejects.toThrowError(
        new GetParameterError(cause.message, {
          cause,
        })
      );
    });

    it('throws a GetParameterError when the underlying _getMultiple does not return an object', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid result exercises BaseProvider's runtime record validation
        'not an object' as unknown as Record<string, string>
      );

      // Act & Assess
      await expect(provider.getMultiple('my-parameter')).rejects.toThrowError(
        GetParameterError
      );
    });

    it('reports the type returned by the underlying _getMultiple when it is not an object', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid result exercises BaseProvider's runtime record validation
        'not an object' as unknown as Record<string, string>
      );

      // Act & Assess
      await expect(provider.getMultiple('my-parameter')).rejects.toThrow(
        'Expected result to be a Record<string, unknown> but got string'
      );
    });

    it('returns an object with transformed values when called with a json transform, and all the values are valid', async () => {
      // Prepare
      const mockData = { A: JSON.stringify({ foo: 'bar' }) };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'json',
      });

      // Assess
      expect(typeof values).toBe('object');
      expect(values).toMatchObject({
        A: {
          foo: 'bar',
        },
      });
    });

    it('it returns an object with the transformed values', async () => {
      // Prepare
      const mockData = { A: 'foo', B: 'bar' };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path');

      // Assess
      expect(typeof values).toBe('object');
      expect(values).toMatchObject({
        A: 'foo',
        B: 'bar',
      });
    });

    it('returns an object with partial failures when called with a json transform, and one of the values is NOT a valid string representation of a JSON', async () => {
      // Prepare
      const mockData = {
        A: JSON.stringify({ foo: 'bar' }),
        B: `${JSON.stringify({ foo: 'bar' })}{`,
      };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'json',
      });

      // Assess
      expect(typeof values).toBe('object');
      expect(values).toMatchObject({
        A: {
          foo: 'bar',
        },
        B: undefined,
      });
    });

    it('throws when called with a json transform and throwOnTransformError equal to TRUE, and at least ONE the values is NOT a valid string representation of a JSON', async () => {
      // Prepare
      const mockData = { A: `${JSON.stringify({ foo: 'bar' })}{` };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act & Assess
      await expect(
        provider.getMultiple('my-path', {
          transform: 'json',
          throwOnTransformError: true,
        })
      ).rejects.toThrowError(TransformParameterError);
    });

    it('returns an object with transformed values and binary transform is used on valid string representation of a binaries', async () => {
      // Prepare
      const mockData = { A: toBase64(encoder.encode('my-value')).toString() };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'binary',
      });

      // Assess
      expect(typeof values).toBe('object');
      expect(values).toMatchObject({
        A: 'my-value',
      });
    });

    it('returns an object with partial failures when called with a binary transform, and one of the values is NOT a valid string representation of a binary', async () => {
      // Prepare
      const mockData = { A: toBase64(encoder.encode('my-value')), B: 'qw' };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'binary',
      });

      // Assess
      expect(typeof values).toBe('object');
      expect(values).toMatchObject({
        A: 'my-value',
        B: undefined,
      });
    });

    it('throws a TransformParameterError when trying to transform an invalid binary and throwOnTransformError is enabled', async () => {
      // Prepare
      const mockData = { A: 'qw' };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act & Assess
      await expect(
        provider.getMultiple('my-path', {
          transform: 'binary',
          throwOnTransformError: true,
        })
      ).rejects.toThrowError(TransformParameterError);
    });

    it('throws a TransformParameterError when a runtime error occurs during the transformation and throwOnTransformError is enabled', async () => {
      // Prepare
      const mockData = { A: 'foo' };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act & Assess
      await expect(
        provider.getMultiple('my-path', {
          // @ts-expect-error - we want to test an unexpected runtime error
          transform: 1,
          throwOnTransformError: true,
        })
      ).rejects.toThrowError(TransformParameterError);
    });

    it('leaves the value as it is when an unexpected transform failure happens and throwOnTransformError is disabled', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue({ A: 'my-value' });

      // Act
      const values = await provider.getMultiple('my-path', {
        // @ts-expect-error - we want to test an unexpected runtime error
        transform: 1,
      });

      // Assess
      expect(values).toStrictEqual({ A: 'my-value' });
    });

    it('returns an object with the transformed values when auto transform is used and the key of the parameter ends with `.binary`', async () => {
      // Prepare
      const mockData = { 'A.binary': toBase64(encoder.encode('my-value')) };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'auto',
      });

      // Assess
      expect(values).toStrictEqual({
        'A.binary': 'my-value',
      });
    });

    it('leaves the values untransformed when using auto transform and the name does not end in `.binary` or `.json`', async () => {
      // Prepare
      const mockBinary = toBase64(encoder.encode('my-value'));
      const mockData = { 'A.foo': mockBinary };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'auto',
      });

      // Assess
      expect(values).toStrictEqual({
        'A.foo': mockBinary,
      });
    });

    it('handles undefined values by leaving them as-is', async () => {
      // Prepare
      const mockData = { A: undefined };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);

      // Act
      const values = await provider.getMultiple('my-path', {
        transform: 'auto',
      });

      expect(values).toStrictEqual({
        A: undefined,
      });
    });

    it('returns an object with cached values when available', async () => {
      // Prepare
      const provider = new TestProvider();
      provider._add(
        provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'my-path'),
        new ExpirableValue({ A: 'my-value' }, 60000)
      );

      // Act
      const values = await provider.getMultiple('my-path');

      // Assess
      expect(values).toStrictEqual({
        A: 'my-value',
      });
    });

    it('returns an object with the remote values when the cached ones are expired', async () => {
      // Prepare
      const mockData = { A: 'my-value' };
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue(mockData);
      const expirableValue = new ExpirableValue({ B: 'my-other-value' }, 0);
      vi.spyOn(expirableValue, 'isExpired').mockImplementation(() => true);
      provider._add(
        provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'my-path'),
        expirableValue
      );

      // Act
      const values = await provider.getMultiple('my-path');

      // Assess
      expect(values).toStrictEqual({
        A: 'my-value',
      });
    });

    it('skips the cache when forceFetch is set', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue({ A: 'remote' });
      provider._add(
        provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'my-path'),
        new ExpirableValue({ A: 'cached' }, 60000)
      );

      // Act
      const values = await provider.getMultiple('my-path', {
        forceFetch: true,
      });

      // Assess
      expect(values).toStrictEqual({ A: 'remote' });
    });

    it('skips the cache when maxAge is set to 0', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue({ A: 'remote' });
      provider._add(
        provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'my-path'),
        new ExpirableValue({ A: 'cached' }, 60000)
      );

      // Act
      const values = await provider.getMultiple('my-path', { maxAge: 0 });

      // Assess
      expect(values).toStrictEqual({ A: 'remote' });
    });

    it('caches a result that has at least one value', async () => {
      // Prepare
      const provider = new TestProvider();
      const getMultipleSpy = vi
        .spyOn(provider, '_getMultiple')
        .mockResolvedValue({ A: 'my-value' });

      // Act
      await provider.getMultiple('my-path');
      const values = await provider.getMultiple('my-path');

      // Assess
      expect(values).toStrictEqual({ A: 'my-value' });
      expect(getMultipleSpy).toHaveBeenCalledTimes(1);
    });

    it('does not cache an empty result', async () => {
      // Prepare
      const provider = new TestProvider();
      const getMultipleSpy = vi
        .spyOn(provider, '_getMultiple')
        .mockResolvedValue({});

      // Act
      await provider.getMultiple('my-path');
      await provider.getMultiple('my-path');

      // Assess
      expect(provider._getStoreSize()).toBe(0);
      expect(getMultipleSpy).toHaveBeenCalledTimes(2);
    });

    it('returns the values as they are when throwOnTransformError is enabled and no transform is set', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue({ A: 'my-value' });

      // Act
      const values = await provider.getMultiple('my-path', {
        throwOnTransformError: true,
      });

      // Assess
      expect(values).toStrictEqual({ A: 'my-value' });
    });

    it('reports the transform and the underlying failure when a strict transform fails', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_getMultiple').mockResolvedValue({ A: '{' });
      let parsingMessage = '';
      try {
        JSON.parse('{');
      } catch (parsingError) {
        if (parsingError instanceof Error) {
          parsingMessage = parsingError.message;
        }
      }

      // Act
      const error = await provider
        .getMultiple('my-path', {
          transform: 'json',
          throwOnTransformError: true,
        })
        .catch((caught) => caught);

      // Assess
      expect(error).toBeInstanceOf(TransformParameterError);
      if (error instanceof TransformParameterError) {
        expect(error.message).toBe(
          `Unable to transform value using 'json' transform: ${parsingMessage}`
        );
      }
    });
  });

  describe('Method: clearCache', () => {
    it('clears the store', () => {
      // Prepare
      const provider = new TestProvider();
      provider._add(
        provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'my-path'),
        new ExpirableValue({ B: 'my-other-value' }, 0)
      );

      // Act
      provider.clearCache();

      // Assess
      expect(provider._getStoreSize()).toBe(0);
    });
  });

  describe('Method: invalidateCache', () => {
    it('removes every entry of a name whatever the options of the request that cached it', async () => {
      // Prepare
      const provider = new TestProvider();
      const getSpy = vi
        .spyOn(provider, '_get')
        .mockResolvedValue(JSON.stringify({ foo: 'bar' }));
      await provider.get('my-parameter');
      await provider.get('my-parameter', { transform: 'json' });

      // Act
      provider._invalidateCache('my-parameter');

      // Assess
      expect(provider._getStoreSize()).toBe(0);
      await provider.get('my-parameter');
      expect(getSpy).toHaveBeenCalledTimes(3);
    });

    it('keeps the entries of other names and the ones cached by getMultiple', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue('my-value');
      vi.spyOn(provider, '_getMultiple').mockResolvedValue({
        'my-parameter': 'my-value',
      });
      await provider.get('my-parameter');
      await provider.get('my-parameter-2');
      await provider.getMultiple('my-parameter');

      // Act
      provider._invalidateCache('my-parameter');

      // Assess
      expect(
        provider._getKeyTest(
          provider._buildKey(CacheKeyKind.GET, 'my-parameter')
        )
      ).toBeUndefined();
      expect(
        provider._getKeyTest(
          provider._buildKey(CacheKeyKind.GET, 'my-parameter-2')
        )
      ).toBeDefined();
      expect(
        provider._getKeyTest(
          provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'my-parameter')
        )
      ).toBeDefined();
    });

    it('keeps the entries of a name that starts with the invalidated one', async () => {
      // Prepare
      const provider = new TestProvider();
      vi.spyOn(provider, '_get').mockResolvedValue('my-value');
      await provider.get('/my-parameter');
      await provider.get('/my-parameter-suffix');

      // Act
      provider._invalidateCache('/my-parameter');

      // Assess
      expect(provider._getStoreSize()).toBe(1);
      expect(
        provider._getKeyTest(
          provider._buildKey(CacheKeyKind.GET, '/my-parameter-suffix')
        )
      ).toBeDefined();
    });
  });
});

describe('Method: buildCacheKey', () => {
  const provider = new TestProvider();

  it('produces the same key regardless of option order', () => {
    // Prepare
    const first = {
      sdkOptions: { VersionStage: 'a', VersionId: 'b' },
      transform: 'json',
    };
    const second = {
      transform: 'json',
      sdkOptions: { VersionId: 'b', VersionStage: 'a' },
    };

    // Act
    const keys = [first, second].map((options) =>
      provider._buildKey(CacheKeyKind.GET, 'foo', options)
    );

    // Assess
    expect(keys[0]).toBe(keys[1]);
  });

  it('ignores options that do not affect the cached value', () => {
    // Prepare
    const options = {
      maxAge: 10,
      forceFetch: true,
      throwOnMissing: true,
      throwOnError: false,
    };

    // Act
    const key = provider._buildKey(CacheKeyKind.GET, 'foo', options);

    // Assess
    expect(key).toBe(provider._buildKey(CacheKeyKind.GET, 'foo'));
  });

  it('treats undefined options the same as absent ones', () => {
    // Prepare
    const options = { transform: undefined, decrypt: undefined };

    // Act
    const key = provider._buildKey(CacheKeyKind.GET, 'foo', options);

    // Assess
    expect(key).toBe(provider._buildKey(CacheKeyKind.GET, 'foo', {}));
  });

  it.each([
    { options: { decrypt: true } },
    { options: { recursive: true } },
    { options: { transform: 'json' } },
    { options: { throwOnTransformError: false } },
    { options: { sdkOptions: { WithDecryption: true } } },
  ])('produces a distinct key for %o', ({ options }) => {
    // Act
    const key = provider._buildKey(CacheKeyKind.GET, 'foo', options);

    // Assess
    expect(key).not.toBe(provider._buildKey(CacheKeyKind.GET, 'foo'));
  });

  it('produces distinct keys for get and getMultiple on the same name', () => {
    // Act
    const single = provider._buildKey(CacheKeyKind.GET, 'foo');
    const multiple = provider._buildKey(CacheKeyKind.GET_MULTIPLE, 'foo');

    // Assess
    expect(single).not.toBe(multiple);
  });
});

describe('Function: clearCaches', () => {
  afterEach(() => {
    for (const key of Object.keys(DEFAULT_PROVIDERS)) {
      delete DEFAULT_PROVIDERS[key];
    }
  });

  it('clears all the caches', () => {
    // Prepare
    const provider1 = new TestProvider();
    const provider2 = new TestProvider();
    const provider1Spy = vi.spyOn(provider1, 'clearCache');
    const provider2Spy = vi.spyOn(provider2, 'clearCache');
    DEFAULT_PROVIDERS.ssm = provider1;
    DEFAULT_PROVIDERS.secretsManager = provider2;

    // Act
    clearCaches();

    // Assess
    expect(provider1Spy).toBeCalledTimes(1);
    expect(provider2Spy).toBeCalledTimes(1);
  });

  it('skips a default provider that has no clearCache method', () => {
    // Prepare
    DEFAULT_PROVIDERS.custom = {
      get: vi.fn(),
      getMultiple: vi.fn(),
    };

    // Act & Assess
    expect(() => clearCaches()).not.toThrow();
  });
});

describe('Class: GetOptions', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sets the default maxAge when not provided', () => {
    // Prepare
    const options = new GetOptions();

    // Assess
    expect(options.maxAge).toBe(DEFAULT_MAX_AGE_SECS);
  });

  it('reads the default maxAge from POWERTOOLS_PARAMETERS_MAX_AGE', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_PARAMETERS_MAX_AGE', '20');

    // Act
    const options = new GetOptions();

    // Assess
    expect(options.maxAge).toBe(20);
  });

  it('gives the maxAge of the request precedence over POWERTOOLS_PARAMETERS_MAX_AGE', () => {
    // Prepare
    vi.stubEnv('POWERTOOLS_PARAMETERS_MAX_AGE', '20');

    // Act
    const options = new GetOptions({ maxAge: 10 });

    // Assess
    expect(options.maxAge).toBe(10);
  });
});

describe('Class: GetMultipleOptions', () => {
  it('sets throwOnTransformError to false when not provided', () => {
    // Prepare
    const options = new GetMultipleOptions();

    // Assess
    expect(options.throwOnTransformError).toBe(false);
  });
});
