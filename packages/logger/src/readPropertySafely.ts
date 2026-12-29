import { UnreadablePropertyValue } from './constants.js';

/**
 * Reads a property of a value provided by the caller, without letting the read fail the log call.
 *
 * Accessors run arbitrary code, so reading a property of an object handed to the
 * Logger - an extra attributes object, the keys appended to the instance, or an
 * error - can throw. A log call must never throw, so a property that cannot be
 * read is logged as {@link UnreadablePropertyValue | `UnreadablePropertyValue`}.
 *
 * @example
 * ```typescript
 * const attributes = { get unsafe() { throw new Error('nope'); } };
 *
 * readPropertySafely(attributes, 'unsafe'); // '[Unable to read property]'
 * ```
 *
 * @param source - the object to read the property from
 * @param key - the name of the property to read
 *
 * @internal
 */
const readPropertySafely = (source: object, key: string): unknown => {
  try {
    return Reflect.get(source, key);
  } catch {
    return UnreadablePropertyValue;
  }
};

export { readPropertySafely };
