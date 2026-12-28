import assert from 'node:assert';
import { describe, expect, it, vi } from 'vitest';
import { DataMaskingEncryptionError } from '../../src/errors.js';
import { AWSEncryptionSDKProvider } from '../../src/providers/kms/AWSEncryptionSDKProvider.js';
import type { EncryptionProvider } from '../../src/types.js';

const { CACHE } = vi.hoisted(() => ({ CACHE: { sentinel: 'cache' } }));

vi.mock('@aws-crypto/client-node', () => {
  const mockEncrypt = vi.fn(async (_cmm: unknown, plaintext: Uint8Array) => ({
    result: plaintext,
  }));
  const mockDecrypt = vi.fn(async (_cmm: unknown, ciphertext: Uint8Array) => ({
    plaintext: ciphertext,
    messageHeader: { encryptionContext: {} },
  }));

  const MockKmsKeyringNode = vi.fn();
  const MockNodeCachingMaterialsManager = vi.fn();

  return {
    buildEncrypt: () => ({ encrypt: mockEncrypt }),
    buildDecrypt: () => ({ decrypt: mockDecrypt }),
    KmsKeyringNode: MockKmsKeyringNode,
    getLocalCryptographicMaterialsCache: vi.fn().mockReturnValue(CACHE),
    NodeCachingMaterialsManager: MockNodeCachingMaterialsManager,
  };
});

const createProvider = () =>
  new AWSEncryptionSDKProvider({
    keys: ['arn:aws:kms:us-east-1:123456789012:key/test-key'],
  });

/**
 * Makes the next `decrypt` call return the given encryption context, as the
 * AWS Encryption SDK does when it reads it back from the message header.
 */
const stubStoredContext = async (context: Record<string, string>) => {
  const { buildDecrypt } = await import('@aws-crypto/client-node');
  const { decrypt: mockDecrypt } = buildDecrypt();
  vi.mocked(mockDecrypt, { partial: true, deep: true }).mockImplementationOnce(
    async (_cmm, ciphertext) => {
      assert(ciphertext instanceof Uint8Array);

      return {
        plaintext: Buffer.from(ciphertext),
        messageHeader: { encryptionContext: context },
      };
    }
  );
};

describe('AWSEncryptionSDKProvider', () => {
  it('can be instantiated with keys', () => {
    // Prepare & Act
    const provider = createProvider();

    // Assess
    expect(provider).toBeDefined();
  });

  it('uses the first key as the generator key and the rest as additional keys', async () => {
    // Prepare
    const { KmsKeyringNode } = await import('@aws-crypto/client-node');
    const keys = [
      'arn:aws:kms:us-east-1:123456789012:key/first',
      'arn:aws:kms:us-east-1:123456789012:key/second',
      'arn:aws:kms:us-east-1:123456789012:key/third',
    ];

    // Act
    new AWSEncryptionSDKProvider({ keys });

    // Assess
    expect(KmsKeyringNode).toHaveBeenLastCalledWith({
      generatorKeyId: keys[0],
      keyIds: [keys[1], keys[2]],
    });
  });

  it('creates a keyring with no additional keys when a single key is given', async () => {
    // Prepare
    const { KmsKeyringNode } = await import('@aws-crypto/client-node');

    // Act
    createProvider();

    // Assess
    expect(KmsKeyringNode).toHaveBeenLastCalledWith({
      generatorKeyId: 'arn:aws:kms:us-east-1:123456789012:key/test-key',
      keyIds: [],
    });
  });

  it('creates the local materials cache with the documented default capacity', async () => {
    // Prepare
    const { getLocalCryptographicMaterialsCache } = await import(
      '@aws-crypto/client-node'
    );

    // Act
    createProvider();

    // Assess
    expect(getLocalCryptographicMaterialsCache).toHaveBeenLastCalledWith(100);
  });

  it('creates the local materials cache with the configured capacity', async () => {
    // Prepare
    const { getLocalCryptographicMaterialsCache } = await import(
      '@aws-crypto/client-node'
    );

    // Act
    new AWSEncryptionSDKProvider({ keys: ['key'], localCacheCapacity: 7 });

    // Assess
    expect(getLocalCryptographicMaterialsCache).toHaveBeenLastCalledWith(7);
  });

  it('applies the documented cache defaults to the materials manager', async () => {
    // Prepare
    const { NodeCachingMaterialsManager } = await import(
      '@aws-crypto/client-node'
    );

    // Act
    createProvider();

    // Assess
    expect(NodeCachingMaterialsManager).toHaveBeenLastCalledWith({
      backingMaterials: expect.anything(),
      cache: CACHE,
      maxAge: 300_000,
      maxMessagesEncrypted: 4_294_967_296,
      maxBytesEncrypted: Number.MAX_SAFE_INTEGER,
    });
  });

  it('converts the configured maximum cache age from seconds to milliseconds', async () => {
    // Prepare
    const { NodeCachingMaterialsManager } = await import(
      '@aws-crypto/client-node'
    );

    // Act
    new AWSEncryptionSDKProvider({ keys: ['key'], maxCacheAgeSeconds: 42 });

    // Assess
    expect(NodeCachingMaterialsManager).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxAge: 42_000 })
    );
  });

  it('passes the configured cache limits to the materials manager', async () => {
    // Prepare
    const { NodeCachingMaterialsManager } = await import(
      '@aws-crypto/client-node'
    );

    // Act
    new AWSEncryptionSDKProvider({
      keys: ['key'],
      maxMessagesEncrypted: 10,
      maxBytesEncrypted: 2048,
    });

    // Assess
    expect(NodeCachingMaterialsManager).toHaveBeenLastCalledWith(
      expect.objectContaining({
        maxMessagesEncrypted: 10,
        maxBytesEncrypted: 2048,
      })
    );
  });

  it('encrypt returns a base64 string', async () => {
    // Prepare
    const provider = createProvider();

    // Act
    const result = await provider.encrypt('test data');

    // Assess
    expect(typeof result).toBe('string');
    expect(() => Buffer.from(result, 'base64')).not.toThrow();
  });

  it('encrypt passes the context to the AWS Encryption SDK', async () => {
    // Prepare
    const { buildEncrypt } = await import('@aws-crypto/client-node');
    const { encrypt: mockEncrypt } = buildEncrypt();
    const provider = createProvider();

    // Act
    await provider.encrypt('secret', { tenantId: 'acme' });

    // Assess
    expect(mockEncrypt).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.any(Uint8Array),
      { encryptionContext: { tenantId: 'acme' } }
    );
  });

  it('encrypt throws when the context uses a reserved key', async () => {
    // Prepare
    const provider = createProvider();

    // Act & Assess
    await expect(
      provider.encrypt('secret', {
        'aws-crypto-public-key': 'spoofed',
        tenantId: 'acme',
      })
    ).rejects.toThrow(
      new DataMaskingEncryptionError(
        "Encryption context keys starting with 'aws-crypto-' are reserved by the AWS Encryption SDK: 'aws-crypto-public-key'"
      )
    );
  });

  it('encrypt forwards the provider options to the AWS Encryption SDK', async () => {
    // Prepare
    const { buildEncrypt } = await import('@aws-crypto/client-node');
    const { encrypt: mockEncrypt } = buildEncrypt();
    const provider = createProvider();

    // Act
    await provider.encrypt(
      'secret',
      { tenantId: 'acme' },
      { frameLength: 2048 }
    );

    // Assess
    expect(mockEncrypt).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.any(Uint8Array),
      { frameLength: 2048, encryptionContext: { tenantId: 'acme' } }
    );
  });

  it('encrypt keeps the encryption context the provider options try to replace', async () => {
    // Prepare
    const { buildEncrypt } = await import('@aws-crypto/client-node');
    const { encrypt: mockEncrypt } = buildEncrypt();
    // The interface accepts any provider options, so an encryption context can get here.
    const provider: EncryptionProvider = createProvider();
    const providerOptions = { encryptionContext: { tenantId: 'spoofed' } };

    // Act
    await provider.encrypt('secret', { tenantId: 'acme' }, providerOptions);

    // Assess
    expect(mockEncrypt).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.any(Uint8Array),
      { encryptionContext: { tenantId: 'acme' } }
    );
  });

  it('decrypt forwards the provider options to the AWS Encryption SDK', async () => {
    // Prepare
    const { buildDecrypt } = await import('@aws-crypto/client-node');
    const { decrypt: mockDecrypt } = buildDecrypt();
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');

    // Act
    await provider.decrypt(encrypted, undefined, { maxBodySize: 1024 });

    // Assess
    expect(mockDecrypt).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.any(Uint8Array),
      { maxBodySize: 1024 }
    );
  });

  it('decrypt returns the original string', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('hello world');

    // Act
    const decrypted = await provider.decrypt(encrypted);

    // Assess
    expect(decrypted).toBe('hello world');
  });

  it('decrypt succeeds when the encryption context matches', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({ tenantId: 'acme', classification: 'pii' });

    // Act
    const decrypted = await provider.decrypt(encrypted, {
      classification: 'pii',
      tenantId: 'acme',
    });

    // Assess
    expect(decrypted).toBe('secret');
  });

  it('decrypt ignores the keys reserved by the AWS Encryption SDK', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({
      'aws-crypto-public-key': 'A4owK3...',
      tenantId: 'acme',
    });

    // Act
    const decrypted = await provider.decrypt(encrypted, {
      'aws-crypto-public-key': 'not verified by us',
      tenantId: 'acme',
    });

    // Assess
    expect(decrypted).toBe('secret');
  });

  it.each([
    {
      case: 'no context is provided',
      context: undefined,
    },
    {
      case: 'an empty context is provided',
      context: {},
    },
  ])('decrypt throws when $case', async ({ context }) => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({
      'aws-crypto-public-key': 'A4owK3...',
      tenantId: 'acme',
    });

    // Act & Assess
    await expect(provider.decrypt(encrypted, context)).rejects.toThrow(
      new DataMaskingEncryptionError(
        "Encryption context mismatch (missing keys 'tenantId'). You must provide the same encryption context used to encrypt the data."
      )
    );
  });

  it('decrypt throws when the context is missing some of the stored keys', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({
      classification: 'pii',
      region: 'eu',
      tenantId: 'acme',
    });

    // Act & Assess
    await expect(
      provider.decrypt(encrypted, { tenantId: 'acme' })
    ).rejects.toThrow(
      new DataMaskingEncryptionError(
        "Encryption context mismatch (missing keys 'classification', 'region'). You must provide the same encryption context used to encrypt the data."
      )
    );
  });

  it('decrypt throws when a provided value differs from the stored one', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({ tenantId: 'acme' });

    // Act & Assess
    await expect(
      provider.decrypt(encrypted, { tenantId: 'other' })
    ).rejects.toThrow(
      new DataMaskingEncryptionError(
        "Encryption context mismatch (different values for keys 'tenantId'). You must provide the same encryption context used to encrypt the data."
      )
    );
  });

  it('decrypt throws when the context has keys that were not stored', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({ tenantId: 'acme' });

    // Act & Assess
    await expect(
      provider.decrypt(encrypted, { tenantId: 'acme', classification: 'pii' })
    ).rejects.toThrow(
      new DataMaskingEncryptionError(
        "Encryption context mismatch (unknown keys 'classification'). You must provide the same encryption context used to encrypt the data."
      )
    );
  });

  it('decrypt reports every mismatching key without leaking values', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({
      classification: 'pii',
      'aws-crypto-public-key': 'A4owK3...',
      tenantId: 'acme',
    });

    // Act & Assess
    await expect(
      provider.decrypt(encrypted, { tenantId: 'other', region: 'eu' })
    ).rejects.toThrow(
      new DataMaskingEncryptionError(
        "Encryption context mismatch (missing keys 'classification'; different values for keys 'tenantId'; unknown keys 'region'). You must provide the same encryption context used to encrypt the data."
      )
    );
  });

  it('decrypt succeeds when the data was encrypted without a context', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({ 'aws-crypto-public-key': 'A4owK3...' });

    // Act
    const decrypted = await provider.decrypt(encrypted);

    // Assess
    expect(decrypted).toBe('secret');
  });

  it('decrypt ignores keys inherited from the prototype chain', async () => {
    // Prepare
    const provider = createProvider();
    const encrypted = await provider.encrypt('secret');
    await stubStoredContext({ tenantId: 'acme' });
    const context: Record<string, string> = Object.create({
      classification: 'pii',
    });
    context.tenantId = 'acme';

    // Act
    const decrypted = await provider.decrypt(encrypted, context);

    // Assess
    expect(decrypted).toBe('secret');
  });
});
