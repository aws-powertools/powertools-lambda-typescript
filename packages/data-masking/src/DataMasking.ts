import {
  isNullOrUndefined,
  isRecord,
  isString,
} from '@aws-lambda-powertools/commons/typeutils';
import { DEFAULT_MASK_VALUE } from './constants.js';
import {
  DataMaskingConfigurationError,
  DataMaskingEncryptionError,
  DataMaskingFieldNotFoundError,
  DataMaskingUnsupportedTypeError,
} from './errors.js';
import type {
  DataMaskingConstructorOptions,
  DecryptOptions,
  EncryptionProvider,
  EncryptOptions,
  EraseOptions,
  MaskedPayload,
  MaskingRule,
} from './types.js';

/**
 * Orchestrates erasing, encrypting, and decrypting sensitive data.
 *
 * @example
 * ```typescript
 * import { DataMasking } from '@aws-lambda-powertools/data-masking';
 *
 * const masker = new DataMasking();
 * const masked = masker.erase(data, { fields: ['customer.ssn'] });
 * ```
 */
export class DataMasking {
  /** Encryption provider used by `encrypt()` and `decrypt()`; not required for `erase()`. */
  readonly #provider?: EncryptionProvider;
  /** Whether to throw when a field path expression matches nothing in the data. */
  readonly #throwOnMissingField: boolean;

  public constructor(options?: DataMaskingConstructorOptions) {
    this.#provider = options?.provider;
    this.#throwOnMissingField = options?.throwOnMissingField ?? true;
  }

  /**
   * Irreversibly masks the entire payload with the default mask value:
   * arrays element-wise preserving their length, and everything else
   * with a single mask string.
   *
   * @param data - The data to mask; returned as-is when `null` or `undefined`
   */
  erase<T>(data: T): MaskedPayload<T>;
  /**
   * Irreversibly masks fields in a data object and returns a deep copy.
   *
   * The options compose three layers (see {@link EraseOptions | `EraseOptions`}):
   * - a top-level {@link MaskingRule | `MaskingRule`} (`regexPattern` + `maskFormat`, `dynamicMask`,
   *   or `customMask`) sets the default masking strategy;
   * - `fields` selects the paths to mask with that strategy, and when it is omitted the
   *   top-level rule is applied to every leaf value no `maskingRules` entry claims;
   * - `maskingRules` provides per-field rules that take precedence over the
   *   top-level rule for the paths they name, including when a path above them
   *   is masked with a rule of its own.
   *
   * `fields` and `maskingRules` must select at least one path: an empty list or
   * an empty rule set throws a `DataMaskingConfigurationError`.
   *
   * @example
   * ```typescript
   * // mask two fields with the same strategy, overriding one of them
   * const masked = masker.erase(data, {
   *   fields: ['ssn', 'card'],
   *   dynamicMask: true,
   *   maskingRules: { card: { customMask: 'XXXX' } },
   * });
   * ```
   *
   * @param data - The data to mask; returned as-is when `null` or `undefined`
   * @param options - Options for the operation, see {@link EraseOptions | `EraseOptions`}
   */
  erase<T>(data: T, options: EraseOptions): T;
  erase(data: unknown, options?: EraseOptions): unknown {
    if (isNullOrUndefined(data)) return data;

    const { fields, maskingRules, ...topLevelRule } = options ?? {};
    assertFieldsNotEmpty(fields, 'mask');
    if (maskingRules && Object.keys(maskingRules).length === 0) {
      throw new DataMaskingConfigurationError(
        '`maskingRules` must not be empty: it must name at least one path to mask'
      );
    }
    for (const rule of [topLevelRule, ...Object.values(maskingRules ?? {})]) {
      assertPatternIsReplaceable(rule);
      assertPatternAndFormatArePaired(rule);
    }
    const hasTopLevelRule = isMaskingRule(topLevelRule);

    if (!fields && !maskingRules) {
      if (!hasTopLevelRule) {
        return Array.isArray(data)
          ? data.map(() => DEFAULT_MASK_VALUE)
          : DEFAULT_MASK_VALUE;
      }
      if (typeof data !== 'object') return maskLeaf(data, topLevelRule);

      return maskLeaf(this.#deepCopy(data), topLevelRule);
    }

    const copy = this.#deepCopy(data);
    const requests: MaskRequest[] = [
      ...Object.entries(maskingRules ?? {}).map(([expression, rule]) => ({
        expression,
        rule,
        fromMaskingRules: true,
      })),
      ...(fields ?? []).map((expression) => ({
        expression,
        rule: hasTopLevelRule ? topLevelRule : undefined,
      })),
    ];
    const targets = this.#resolveTargets(copy, requests);
    const targetKeys = new Set(targets.map(({ path }) => pathKey(path)));

    for (const { path, rule } of targets) {
      setAtPath(
        copy,
        path,
        rule
          ? maskLeaf(getAtPath(copy, path), rule, path, targetKeys)
          : DEFAULT_MASK_VALUE
      );
    }
    if (!fields && hasTopLevelRule) {
      return maskLeaf(copy, topLevelRule, [], targetKeys);
    }

    return copy;
  }

  /**
   * Encrypts data using the configured provider.
   *
   * With `fields`, encrypts the matched values in place and returns a deep copy;
   * without `fields`, encrypts the entire payload into a single string. An empty
   * `fields` list throws a `DataMaskingConfigurationError`. The `providerOptions`
   * are forwarded to the provider on every call it makes.
   *
   * @example
   * ```typescript
   * const encrypted = await masker.encrypt(data, {
   *   fields: ['customer.ssn'],
   *   context: { tenantId: 'acme' },
   * });
   * ```
   *
   * @param data - The data to encrypt
   * @param options - Options for the operation, see {@link EncryptOptions | `EncryptOptions`}
   */
  async encrypt<T>(data: T, options?: EncryptOptions): Promise<T | string> {
    const provider = this.#requireProvider();
    assertFieldsNotEmpty(options?.fields, 'encrypt');

    if (!options?.fields) {
      const encryptedPayload = await provider.encrypt(
        JSON.stringify(data),
        options?.context,
        options?.providerOptions
      );

      return encryptedPayload;
    }

    const copy = this.#deepCopy(data);
    await this.#transformFields(copy, options.fields, async (value) => {
      // Nothing to protect; matches how a masking rule passes `undefined` through.
      if (value === undefined) return value;

      return provider.encrypt(
        JSON.stringify(value),
        options.context,
        options.providerOptions
      );
    });

    return copy;
  }

  /**
   * Decrypts data using the configured provider.
   *
   * Without `fields`, the input must be an encrypted string. With `fields`, the
   * input is deep copied and every matched value must be an encrypted string,
   * except `undefined`, which passes through. An empty `fields` list throws a
   * `DataMaskingConfigurationError`. The `providerOptions` are forwarded to the
   * provider on every call it makes.
   *
   * When the data was encrypted with an encryption context, you must provide the
   * same `context` here, otherwise the operation fails.
   *
   * @example
   * ```typescript
   * const decrypted = await masker.decrypt(encrypted, {
   *   fields: ['customer.ssn'],
   *   context: { tenantId: 'acme' },
   * });
   * ```
   *
   * @param data - The encrypted payload string or an object holding encrypted fields
   * @param options - Options for the operation, see {@link DecryptOptions | `DecryptOptions`}
   */
  async decrypt<T>(data: T | string, options?: DecryptOptions): Promise<T> {
    const provider = this.#requireProvider();
    assertFieldsNotEmpty(options?.fields, 'decrypt');

    if (isString(data)) {
      const plaintext = await provider.decrypt(
        data,
        options?.context,
        options?.providerOptions
      );

      // biome-ignore lint/nursery/noUnsafeTypeAssertion: a string payload is the output of `encrypt` without `fields`, and the caller declares the type of the data it holds
      return parsePlaintext(plaintext) as T;
    }
    const fields = options?.fields;
    if (!fields) throw unsupportedTypeError(data);

    const copy = this.#deepCopy(data);
    await this.#transformFields(
      copy,
      fields,
      async (value, path) => {
        if (value === undefined) return value;
        assertEncryptedString(value, path);

        return parsePlaintext(
          await provider.decrypt(
            value,
            options?.context,
            options?.providerOptions
          )
        );
      },
      (value, path) => {
        if (value !== undefined) assertEncryptedString(value, path);
      }
    );

    return copy;
  }

  /**
   * Returns the configured encryption provider or throws when none was given.
   */
  #requireProvider(): EncryptionProvider {
    if (!this.#provider) {
      throw new DataMaskingEncryptionError(
        'Encryption provider is required for encrypt/decrypt operations'
      );
    }

    return this.#provider;
  }

  /**
   * Returns a deep copy of `data`, wrapping cloning failures in a package error.
   *
   * An object that `data` holds in several places gets a copy for each of them, so
   * changing the value at one path leaves the others as they are.
   *
   * @param data - The data to copy
   */
  #deepCopy<T>(data: T): T {
    try {
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the copy has the same structure as the data
      return copyWithoutSharing(structuredClone(data)) as T;
    } catch {
      throw new DataMaskingUnsupportedTypeError(
        'Data contains unsupported types for cloning'
      );
    }
  }

  /**
   * Replaces the value at every path matched by `fields` with the result of `transform`,
   * mutating `data` in place.
   *
   * All paths are resolved before the first `transform` call, so a missing field
   * cannot leave earlier provider calls in flight without a rejection handler. A path
   * below another path in `fields` is left to it: transforming the value above it
   * already covers everything underneath.
   *
   * @param data - The object to transform in place
   * @param fields - Path expressions selecting the values to transform
   * @param transform - Async function producing the replacement for a value
   * @param validate - Optional function that validates every target before transformation
   */
  async #transformFields(
    data: unknown,
    fields: string[],
    transform: (value: unknown, path: string[]) => Promise<unknown>,
    validate?: (value: unknown, path: string[]) => void
  ): Promise<void> {
    const paths = this.#resolveTargets(
      data,
      fields.map((expression) => ({ expression }))
    ).map(({ path }) => path);

    for (const path of paths) {
      validate?.(getAtPath(data, path), path);
    }

    const transformAt = async (path: string[]): Promise<void> => {
      const result = await transform(getAtPath(data, path), path);
      setAtPath(data, path, result);
    };
    const operations: Promise<void>[] = [];
    for (const path of paths) {
      operations.push(transformAt(path));
    }

    await Promise.all(operations);
  }

  /**
   * Expands every request's path expression into the concrete paths it matches in
   * `data`, and returns the targets to process.
   *
   * An expression that matches nothing is reported per `throwOnMissingField`, unless
   * another expression matched a path above it: that path's own processing covers
   * everything underneath. A wildcard over an empty collection is a match with no
   * paths rather than a missing field, and so is an expression whose last segment is
   * absent from only some of the nodes a wildcard selected.
   *
   * Only own properties ever resolve, so a path can never reach an object's
   * prototype, and the reserved keys (`__proto__`, `constructor`, `prototype`)
   * resolve when the data carries them as own properties —
   * {@link setAtPath | `setAtPath`} writes those back without assigning through
   * the prototype.
   *
   * @param data - The object to resolve the expressions against
   * @param requests - The expressions to resolve, each with the rule to mask its paths with
   */
  #resolveTargets(data: unknown, requests: MaskRequest[]): MaskTarget[] {
    for (const { expression } of requests) {
      assertPathIsWellFormed(expression);
    }

    const resolutions = requests.map((request) => ({
      request,
      ...matchingPaths(data, segmentsOf(request.expression)),
    }));
    const matched = new Set<string>();
    for (const { paths } of resolutions) {
      for (const path of paths) {
        matched.add(pathKey(path));
      }
    }

    const targets = new Map<string, MaskTarget>();
    for (const { request, paths, deadEnds } of resolutions) {
      if (
        paths.length === 0 &&
        deadEnds.some((deadEnd) => !isCoveredByMatch(matched, deadEnd))
      ) {
        this.#reportMissingField(request.expression);
      }
      for (const path of paths) {
        claim(targets, {
          path,
          rule: request.rule,
          fromMaskingRules: request.fromMaskingRules,
        });
      }
    }

    return withoutSubsumed(targets);
  }

  /**
   * Throws or warns for an expression that matched nothing, per `throwOnMissingField`.
   *
   * @param expression - The path expression that matched nothing
   */
  #reportMissingField(expression: string): void {
    if (this.#throwOnMissingField) {
      throw new DataMaskingFieldNotFoundError(
        `Field not found: '${expression}'`
      );
    }
    console.warn(`Field not found: '${expression}'`);
  }
}

/** Keys that are written with `Object.defineProperty`, so assigning them cannot reach a prototype. */
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * A well-formed path expression: keys joined by `.`, with `.*` for every key of a
 * node and `[*]` or `[<index>]` for array elements.
 */
const PATH_EXPRESSION =
  /^(?:[^.[\]]+|\[(?:\*|\d+)\])(?:\.[^.[\]]+|\[(?:\*|\d+)\])*$/;

/** Matches each segment of a well-formed path expression, bracketed or not. */
const PATH_SEGMENT = /\[(\*|\d+)\]|([^.[\]]+)/g;

/** A path expression to resolve, with the rule to mask the paths it selects. */
type MaskRequest = {
  expression: string;
  rule?: MaskingRule;
  fromMaskingRules?: boolean;
};

/** A resolved concrete path and the rule to mask it with; no rule means the default mask. */
type MaskTarget = {
  path: string[];
  rule?: MaskingRule;
  /** Whether a `maskingRules` entry named the path, rather than `fields` reaching it. */
  fromMaskingRules?: boolean;
};

/**
 * Copies arrays and plain objects so that no two paths lead to the same one, except
 * for circular references, which point to the copy of the ancestor they refer to.
 *
 * @param value - The value to copy
 * @param ancestors - The copies of the arrays and objects that contain the value
 */
const copyWithoutSharing = (
  value: unknown,
  ancestors: Map<object, object> = new Map()
): unknown => {
  if (!Array.isArray(value) && !isRecord(value)) return value;
  const ancestor = ancestors.get(value);
  if (ancestor) return ancestor;

  const copy = Array.isArray(value) ? [] : {};
  ancestors.set(value, copy);
  for (const [key, child] of childEntries(value, '*')) {
    setAtPath(copy, [key], copyWithoutSharing(child, ancestors));
  }
  ancestors.delete(value);

  return copy;
};

/**
 * Asserts that a value can be passed to the decryption provider.
 *
 * @param value - The value to check
 * @param path - The resolved field path, when checking a field-level value
 */
const assertEncryptedString: (
  value: unknown,
  path?: string[]
) => asserts value is string = (value, path) => {
  if (isString(value)) return;

  throw unsupportedTypeError(value, path);
};

/** Returns an error for a value that cannot be passed to the decryption provider. */
const unsupportedTypeError = (
  value: unknown,
  path?: string[]
): DataMaskingUnsupportedTypeError => {
  const location = path ? ` at '${path.join('.')}'` : '';

  return new DataMaskingUnsupportedTypeError(
    `Cannot decrypt value of type ${value === null ? 'null' : typeof value}${location}; expected an encrypted string`
  );
};

/**
 * Throws when an expression is not a well-formed path.
 *
 * A leading or trailing dot, an empty segment, an unclosed or empty bracket, and
 * anything other than `*` or a non-negative integer between brackets would all
 * select nothing however the data looks, so they are configuration mistakes
 * rather than missing fields.
 *
 * @param expression - The path expression as given by the caller
 */
const assertPathIsWellFormed = (expression: string): void => {
  if (PATH_EXPRESSION.test(expression)) return;

  throw new DataMaskingConfigurationError(
    `Invalid path expression: '${expression}'. A path is a list of keys joined by '.', each optionally followed by '[*]' or '[<index>]'`
  );
};

/**
 * Splits a well-formed path expression into its segments.
 *
 * @param expression - A path expression accepted by {@link assertPathIsWellFormed | `assertPathIsWellFormed`}
 */
const segmentsOf = (expression: string): string[] =>
  Array.from(
    expression.matchAll(PATH_SEGMENT),
    ([, bracketed, key]) => bracketed ?? key
  );

/**
 * Walks `segments` over `data`, collecting the paths they select and the paths
 * where the walk could not go on.
 *
 * A dead end is the path reached before the segment that matched nothing, which is
 * what tells a missing field from a path another expression already covers.
 *
 * @param data - The object to walk
 * @param segments - The segments of one path expression
 */
const matchingPaths = (
  data: unknown,
  segments: string[]
): { paths: string[][]; deadEnds: string[][] } => {
  const paths: string[][] = [];
  const deadEnds: string[][] = [];

  const walk = (node: unknown, depth: number, current: string[]): void => {
    if (depth === segments.length) {
      paths.push(current);

      return;
    }
    if (isNullOrUndefined(node) || typeof node !== 'object') {
      deadEnds.push(current);

      return;
    }
    const entries = childEntries(node, segments[depth]);
    if (entries.length === 0 && segments[depth] !== '*') {
      deadEnds.push(current);
    }
    for (const [key, child] of entries) {
      walk(child, depth + 1, [...current, key]);
    }
  };
  walk(data, 0, []);

  return { paths, deadEnds };
};

/**
 * Returns whether `path` or a path above it was matched by an expression.
 *
 * @param matched - Keys of every path matched by an expression
 * @param path - The path where a walk hit a dead end
 */
const isCoveredByMatch = (matched: Set<string>, path: string[]): boolean => {
  for (let depth = path.length; depth > 0; depth--) {
    if (matched.has(pathKey(path.slice(0, depth)))) return true;
  }

  return false;
};

/**
 * Records `path` as a target unless an earlier expression already claimed it.
 *
 * @param targets - Targets collected so far, keyed by {@link pathKey | `pathKey`}
 * @param target - The target to claim
 */
const claim = (targets: Map<string, MaskTarget>, target: MaskTarget): void => {
  const key = pathKey(target.path);
  if (!targets.has(key)) targets.set(key, target);
};

/**
 * Drops the targets a target above them already covers, parents first.
 *
 * Masking or encrypting a parent covers everything underneath it, so a descendant is
 * kept only when a `maskingRules` entry names it and the closest target above it
 * carries a rule: the most specific rule wins for the path it names, and the rule
 * above it masks every other leaf. A target without a rule replaces its value with
 * the mask altogether, which hides its descendants whether or not they carry a rule.
 *
 * @param targets - Targets collected by {@link claim | `claim`}
 */
const withoutSubsumed = (targets: Map<string, MaskTarget>): MaskTarget[] => {
  const kept = new Map<string, MaskTarget>();
  const shallowestFirst = Array.from(targets.values()).toSorted(
    (left, right) => left.path.length - right.path.length
  );
  for (const target of shallowestFirst) {
    const ancestor = closestAncestor(kept, target.path);
    if (ancestor && !(target.fromMaskingRules && ancestor.rule)) continue;
    kept.set(pathKey(target.path), target);
  }

  return Array.from(kept.values());
};

/**
 * Returns the target closest above `path`, if any.
 *
 * @param targets - Targets kept so far, keyed by {@link pathKey | `pathKey`}
 * @param path - The concrete path to look above
 */
const closestAncestor = (
  targets: Map<string, MaskTarget>,
  path: string[]
): MaskTarget | undefined => {
  for (let depth = path.length - 1; depth > 0; depth--) {
    const ancestor = targets.get(pathKey(path.slice(0, depth)));
    if (ancestor) return ancestor;
  }

  return undefined;
};

/**
 * Reads the property `key` of `node`.
 *
 * `key` always comes from `childEntries` on this same `node`, so it is an own property or,
 * in a sparse array, the index of a hole. An own property shadows any accessor of the same
 * name on the prototype chain.
 *
 * @param node - A plain object or array reached by walking a resolved path
 * @param key - Own property name or array index
 */
const propertyOf = (node: unknown, key: string): unknown =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `node` is an object or array the path already walked through
  (node as Record<string, unknown>)[key];

/**
 * Returns whether `key` names an own entry of `node`.
 *
 * A present key with an `undefined` value counts; on arrays only index keys do, so
 * `length` never resolves. Inherited properties never resolve, which is what keeps
 * paths such as `constructor.prototype` from reaching an object's prototype.
 *
 * @param node - The object or array to inspect
 * @param key - The candidate property name
 */
const hasOwnEntry = (node: object, key: string): boolean =>
  Object.hasOwn(node, key) && (!Array.isArray(node) || /^\d+$/.test(key));

/**
 * Lists the `[key, value]` entries of `node` selected by one path segment.
 *
 * A literal segment yields at most one entry; the `*` wildcard yields every array
 * index or every own, enumerable object key.
 *
 * @param node - The object or array to read from
 * @param segment - A property name, array index, or `*`
 */
const childEntries = (node: object, segment: string): [string, unknown][] => {
  if (segment !== '*') {
    return hasOwnEntry(node, segment)
      ? [[segment, propertyOf(node, segment)]]
      : [];
  }

  const entries: [string, unknown][] = [];
  if (Array.isArray(node)) {
    for (const [index, value] of node.entries()) {
      entries.push([String(index), value]);
    }

    return entries;
  }
  for (const key of Object.keys(node)) {
    entries.push([key, propertyOf(node, key)]);
  }

  return entries;
};

/**
 * Reads the value at `path`.
 *
 * @param data - The object the path was resolved against
 * @param path - A concrete path produced by `#resolveTargets`
 */
const getAtPath = (data: unknown, path: string[]): unknown => {
  let current = data;
  for (const key of path) {
    current = propertyOf(current, key);
  }

  return current;
};

/**
 * Sets `value` at the location identified by `path`, mutating `data` in place.
 *
 * Walks every path segment except the last to reach the parent container, then
 * assigns the value to the final segment. Assumes the path was produced by
 * `#resolveTargets` against the same object, so it is non-empty, names only own
 * properties, and its intermediate containers exist, which is what makes the cast
 * to a record safe.
 *
 * @param data - The object the path was resolved against
 * @param path - A concrete path produced by `#resolveTargets`
 * @param value - The replacement value
 */
const setAtPath = (data: unknown, path: string[], value: unknown): void => {
  let parent = data;
  for (const key of path.slice(0, -1)) {
    parent = propertyOf(parent, key);
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the path was resolved against the same data, so the parent is an object or array
  const container = parent as Record<string, unknown>;
  const key = path[path.length - 1];
  if (RESERVED_KEYS.has(key)) {
    // Defines an own property, so masking a `__proto__` key carried by the data
    // replaces that key instead of reassigning the object's prototype.
    Object.defineProperty(container, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });

    return;
  }
  container[key] = value;
};

/**
 * Applies a single masking rule to a string value.
 *
 * The strategies are mutually exclusive by construction (see {@link MaskingRule | `MaskingRule`}),
 * so each branch checks for the one property that identifies its variant. A pattern
 * that matches nothing falls back to the default mask value, so an unexpectedly
 * formatted value is never returned as it came in.
 *
 * @param value - The string to mask
 * @param rule - The rule to apply
 */
const applyMaskingRule = (value: string, rule: MaskingRule): string => {
  if (rule.regexPattern) {
    // One copy per operation, so testing the pattern leaves no match state behind.
    if (!globalCopyOf(rule.regexPattern).test(value)) return DEFAULT_MASK_VALUE;

    return value.replace(globalCopyOf(rule.regexPattern), rule.maskFormat);
  }
  // Checked against `undefined` so an intentional empty-string mask is honoured.
  if (rule.customMask !== undefined) return rule.customMask;
  if (rule.dynamicMask) return '*'.repeat(value.length);

  return DEFAULT_MASK_VALUE;
};

/**
 * Returns a copy of `pattern` carrying the `g` flag.
 *
 * The copy starts with a `lastIndex` of `0`, so a pattern reused across calls
 * cannot carry match state between them, and the added flag replaces every
 * occurrence rather than only the first, like Python's `re.sub`.
 *
 * @param pattern - The pattern configured on a masking rule
 */
const globalCopyOf = (pattern: RegExp): RegExp =>
  new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  );

/**
 * Throws when `fields` is present but selects nothing.
 *
 * An empty list is a configuration mistake rather than a request to do nothing:
 * field lists usually come from configuration, and silently returning the payload
 * untouched would leave every value unprotected.
 *
 * @param fields - The `fields` option as given by the caller
 * @param operation - Name of the operation, used in the error message
 */
const assertFieldsNotEmpty = (
  fields: string[] | undefined,
  operation: string
): void => {
  if (fields && fields.length === 0) {
    throw new DataMaskingConfigurationError(
      `\`fields\` must not be empty: it must name at least one path to ${operation}`
    );
  }
};

/**
 * Throws when a rule's pattern cannot be applied as given.
 *
 * A sticky (`y`) pattern matches only at its own `lastIndex`, which the pattern
 * object keeps between calls, so the same value would mask differently on every
 * call. Callers get the same behaviour from an anchored pattern (`^`).
 *
 * @param rule - The rule to validate
 */
const assertPatternIsReplaceable = (rule: MaskingRule): void => {
  if (rule.regexPattern?.sticky) {
    throw new DataMaskingConfigurationError(
      `Sticky regex patterns are not supported: remove the 'y' flag from /${rule.regexPattern.source}/${rule.regexPattern.flags}`
    );
  }
};

/**
 * Throws when a rule carries only one half of the regex strategy.
 *
 * The two go together: a pattern without a replacement would write `undefined`
 * into the value, and a replacement without a pattern is never applied. The types
 * already pair them, so only a rule assembled at runtime can get here.
 *
 * @param rule - The rule to validate
 */
const assertPatternAndFormatArePaired = (rule: MaskingRule): void => {
  if (rule.regexPattern && !isString(rule.maskFormat)) {
    throw new DataMaskingConfigurationError(
      `A masking rule with a \`regexPattern\` requires a string \`maskFormat\`: add one to the rule for /${rule.regexPattern.source}/ or remove its pattern`
    );
  }
  if (rule.maskFormat !== undefined && !rule.regexPattern) {
    throw new DataMaskingConfigurationError(
      'A masking rule with a `maskFormat` requires a `regexPattern`: add one or remove the format'
    );
  }
};

/**
 * Parses decrypted plaintext, hiding it from the error on failure.
 *
 * `JSON.parse` quotes the offending input in its message, so the original
 * `SyntaxError` is dropped entirely rather than attached as a `cause`, keeping
 * plaintext out of logs.
 *
 * @param plaintext - The plaintext returned by the encryption provider
 */
const parsePlaintext = (plaintext: string): unknown => {
  try {
    return JSON.parse(plaintext);
  } catch {
    throw new DataMaskingEncryptionError(
      'Decrypted data is not valid JSON; it was not produced by a matching encrypt operation'
    );
  }
};

/**
 * Returns whether a top-level rule object actually configures a masking strategy.
 *
 * @param rule - The remaining top-level options after `fields` and `maskingRules` are removed
 */
const isMaskingRule = (rule: MaskingRule): boolean =>
  rule.regexPattern !== undefined ||
  rule.customMask !== undefined ||
  rule.dynamicMask !== undefined;

/**
 * Masks a value with a rule, recursing into arrays and plain objects.
 *
 * A container takes the rule leaf by leaf, so its structure and element types
 * survive and no element can slip through unmasked. Any other value is
 * stringified first so the rule applies uniformly to non-string primitives
 * (e.g. `dynamicMask` over a number) and to exotic objects such as `Date`,
 * matching erase's contract that masked values become strings. `null`/`undefined`
 * pass through unchanged.
 *
 * @param value - The value to mask; mutated in place when it is a container
 * @param rule - The rule to apply
 * @param path - The path of `value`; the empty path for the whole payload
 * @param excluded - Keys of the paths that carry a rule of their own, see {@link pathKey | `pathKey`}
 */
const maskLeaf = (
  value: unknown,
  rule: MaskingRule,
  path: string[] = [],
  excluded: Set<string> = new Set()
): unknown => {
  if (isNullOrUndefined(value)) return value;
  if (Array.isArray(value) || isRecord(value)) {
    applyRuleToLeaves(value, rule, path, excluded);

    return value;
  }

  return applyMaskingRule(String(value), rule);
};

/**
 * Applies a rule to every leaf value below `node`, mutating it in place.
 *
 * The excluded paths are left untouched, so a rule of their own can mask them
 * afterwards without this rule masking them first.
 *
 * @param node - The array or plain object to walk
 * @param rule - The rule to apply to each leaf
 * @param path - The path of `node`
 * @param excluded - Keys of the paths to leave untouched, see {@link pathKey | `pathKey`}
 */
const applyRuleToLeaves = (
  node: object,
  rule: MaskingRule,
  path: string[],
  excluded: Set<string>
): void => {
  for (const [key, child] of childEntries(node, '*')) {
    const childPath = [...path, key];
    if (excluded.has(pathKey(childPath))) continue;
    setAtPath(node, [key], maskLeaf(child, rule, childPath, excluded));
  }
};

/**
 * Builds a stable string key for a resolved path, used to dedupe targets.
 *
 * @param path - The concrete path to key
 */
const pathKey = (path: string[]): string => JSON.stringify(path);
