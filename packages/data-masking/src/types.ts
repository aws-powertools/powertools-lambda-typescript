import type { DataMasking } from './DataMasking.js';

/**
 * Interface for pluggable encryption providers.
 * Implement this to use a custom encryption backend.
 *
 * `decrypt` is expected to fail when the encryption context it is given does not match
 * the one the data was encrypted with.
 *
 * The third argument carries the `providerOptions` given to
 * {@link DataMasking.encrypt | `DataMasking.encrypt`} and
 * {@link DataMasking.decrypt | `DataMasking.decrypt`}; a provider that has no options
 * of its own can leave it out of its signature. Implementations are free to narrow it
 * to the options they accept, as `AWSEncryptionSDKProvider` does.
 */
export interface EncryptionProvider {
  encrypt(
    data: string,
    context?: Record<string, string>,
    providerOptions?: Record<string, unknown>
  ): Promise<string>;
  decrypt(
    data: string,
    context?: Record<string, string>,
    providerOptions?: Record<string, unknown>
  ): Promise<string>;
}

/** Options for the {@link DataMasking | `DataMasking`} constructor. */
export interface DataMaskingConstructorOptions {
  /** Encryption provider for encrypt/decrypt operations. */
  provider?: EncryptionProvider;
  /**
   * Whether `erase`, `encrypt` and `decrypt` throw when a path in `fields` or a key in
   * `maskingRules` matches nothing in the data. When `false`, a warning is logged and
   * the path is skipped. A wildcard over an empty collection is not a missing field,
   * and neither is a path whose ancestor is listed too and was matched: processing the
   * ancestor already covers it. Default: `true`.
   */
  throwOnMissingField?: boolean;
}

/**
 * Per-field custom masking configuration for {@link DataMasking.erase | `DataMasking.erase`}.
 *
 * The masking strategies are mutually exclusive: provide `regexPattern` together
 * with `maskFormat`, or `dynamicMask`, or `customMask`, or an empty rule (`{}`)
 * for the default mask value. A rule carrying only one half of the regex pair
 * throws a `DataMaskingConfigurationError`.
 *
 * A rule applied to an array or a plain object is applied to each of its leaf
 * values, keeping the structure intact; any other value is stringified first.
 */
export type MaskingRule =
  | {
      /**
       * Regex pattern to match within the field value.
       *
       * Every occurrence is replaced, whether or not the pattern carries the `g`
       * flag, and a pattern that matches nothing falls back to the default mask
       * value. Sticky (`y`) patterns are rejected, since they would mask the same
       * value differently on each call.
       */
      regexPattern: RegExp;
      /** Replacement format string (e.g., `'$1****$3'`). */
      maskFormat: string;
      dynamicMask?: never;
      customMask?: never;
    }
  | {
      /** If `true`, the mask length matches the original value length. */
      dynamicMask: true;
      regexPattern?: never;
      maskFormat?: never;
      customMask?: never;
    }
  | {
      /** Fixed replacement string. */
      customMask: string;
      regexPattern?: never;
      maskFormat?: never;
      dynamicMask?: never;
    }
  | {
      regexPattern?: never;
      maskFormat?: never;
      dynamicMask?: never;
      customMask?: never;
    };

/**
 * Options for {@link DataMasking.erase | `DataMasking.erase`}.
 *
 * All three layers are optional and compose:
 * - a top-level {@link MaskingRule | `MaskingRule`} (`regexPattern` + `maskFormat`, `dynamicMask`, or
 *   `customMask`) sets the default masking strategy;
 * - `fields` selects the dot-notation paths to mask, and when it is omitted the top-level
 *   rule is applied to every leaf value no `maskingRules` entry claims;
 * - `maskingRules` provides per-field rules that take precedence over the top-level rule
 *   for the paths they name, including when a path above them is masked with a rule of
 *   its own.
 *
 * Calling {@link DataMasking.erase | `DataMasking.erase`} with no options at all replaces the entire payload
 * with the default mask value.
 */
export type EraseOptions = MaskingRule & {
  /**
   * Path expressions for the fields to mask: keys joined by `.`, each optionally
   * followed by `[*]` for every element of an array or `[<index>]` for one of them.
   * A `*` key selects every key of a node.
   *
   * Must name at least one path: an empty list throws a `DataMaskingConfigurationError`,
   * and so does a malformed expression.
   */
  fields?: string[];
  /**
   * Per-field custom masking rules keyed by path expression; override the top-level rule.
   *
   * Must hold at least one rule: an empty object throws a `DataMaskingConfigurationError`.
   */
  maskingRules?: Record<string, MaskingRule>;
};

/**
 * Return type of {@link DataMasking.erase | `DataMasking.erase`} when called without options:
 * arrays are masked element-wise preserving length, `null` and `undefined`
 * pass through unchanged, and everything else collapses to the mask string.
 */
export type MaskedPayload<T> = T extends null | undefined
  ? T
  : T extends readonly unknown[]
    ? string[]
    : string;

/** Options for {@link DataMasking.encrypt | `DataMasking.encrypt`}. */
export interface EncryptOptions {
  /**
   * Path expressions for the fields to encrypt: keys joined by `.`, each optionally
   * followed by `[*]` for every element of an array or `[<index>]` for one of them.
   * A `*` key selects every key of a node. If omitted, the entire payload is encrypted.
   *
   * Must name at least one path: an empty list throws a `DataMaskingConfigurationError`,
   * and so does a malformed expression.
   */
  fields?: string[];
  /** Encryption context (additional authenticated data). The same context must be provided to {@link DataMasking.decrypt | `DataMasking.decrypt`}. */
  context?: Record<string, string>;
  /**
   * Provider-specific options (escape hatch), forwarded as they are to the provider's
   * `encrypt` on every call it makes. The `AWSEncryptionSDKProvider` passes them to the
   * AWS Encryption SDK, which accepts `suiteId`, `frameLength` and `plaintextLength`.
   */
  providerOptions?: Record<string, unknown>;
}

/**
 * Options for {@link DataMasking.decrypt | `DataMasking.decrypt`}.
 * Matched values must be encrypted strings; `undefined` values pass through unchanged.
 */
export interface DecryptOptions {
  /**
   * Path expressions for the fields to decrypt: keys joined by `.`, each optionally
   * followed by `[*]` for every element of an array or `[<index>]` for one of them.
   * A `*` key selects every key of a node.
   *
   * Must name at least one path: an empty list throws a `DataMaskingConfigurationError`,
   * and so does a malformed expression.
   */
  fields?: string[];
  /** Encryption context for verification. It must match the one used to encrypt the data exactly, otherwise the operation fails. */
  context?: Record<string, string>;
  /**
   * Provider-specific options (escape hatch), forwarded as they are to the provider's
   * `decrypt` on every call it makes. The `AWSEncryptionSDKProvider` passes them to the
   * AWS Encryption SDK, which accepts `maxBodySize`.
   */
  providerOptions?: Record<string, unknown>;
}
