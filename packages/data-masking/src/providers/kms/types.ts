import type { buildDecrypt, buildEncrypt } from '@aws-crypto/client-node';
import type { AWSEncryptionSDKProvider } from './AWSEncryptionSDKProvider.js';

/** Options for the {@link AWSEncryptionSDKProvider} constructor. */
export interface AWSEncryptionSDKProviderOptions {
  /** KMS key ARNs; the first is the generator key, the rest are additional keys. */
  keys: string[];
  /** The maximum number of entries that can be retained in the local cryptographic materials cache. Default: `100`. */
  localCacheCapacity?: number;
  /** The maximum time (in seconds) that a cache entry may be kept in the cache. Default: `300`. */
  maxCacheAgeSeconds?: number;
  /** The maximum number of messages that may be encrypted under a cache entry. Default: `4294967296` (2^32). */
  maxMessagesEncrypted?: number;
  /** The maximum number of bytes that may be encrypted under a cache entry. Default: `Number.MAX_SAFE_INTEGER`. */
  maxBytesEncrypted?: number;
}

type EncryptFn = ReturnType<typeof buildEncrypt>['encrypt'];
type DecryptFn = ReturnType<typeof buildDecrypt>['decrypt'];
type CacheManager = Parameters<EncryptFn>[0];

/**
 * Options the {@link AWSEncryptionSDKProvider} forwards to the AWS Encryption SDK's `encrypt`.
 *
 * The encryption context is left out: it comes from the `context` option of
 * `DataMasking.encrypt`, which the provider validates and binds to the ciphertext.
 * The encoding is left out too, since the provider always hands the SDK bytes.
 */
export type AWSEncryptionSDKEncryptOptions = Omit<
  NonNullable<Parameters<EncryptFn>[2]>,
  'encryptionContext' | 'encoding'
>;

/**
 * Options the {@link AWSEncryptionSDKProvider} forwards to the AWS Encryption SDK's `decrypt`.
 *
 * The encoding is left out, since the provider always hands the SDK bytes.
 */
export type AWSEncryptionSDKDecryptOptions = Omit<
  NonNullable<Parameters<DecryptFn>[2]>,
  'encoding'
>;

/** Lazily assembled AWS Encryption SDK client functions and caching materials manager. */
export interface SDKClient {
  encryptFn: EncryptFn;
  decryptFn: DecryptFn;
  cacheManager: CacheManager;
}
