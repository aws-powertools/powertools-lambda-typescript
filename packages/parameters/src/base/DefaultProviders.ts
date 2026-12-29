import type { BaseProviderInterface } from '../types/BaseProvider.js';

// These providers are dinamycally intialized on first use of the helper functions
/**
 * Stores the providers shared by the helper functions, such as {@link getParameter | `getParameter()`}, which create them on first use.
 */
const DEFAULT_PROVIDERS: Record<string, BaseProviderInterface> = {};

/**
 * Utility function to clear all the caches of the default providers.
 *
 * This is useful when you want to clear the cache of all the providers at once, for example during testing.
 */
const clearCaches = (): void => {
  for (const provider of Object.values(DEFAULT_PROVIDERS)) {
    /* v8 ignore else -- @preserve */
    if (provider.clearCache) {
      provider.clearCache();
    }
  }
};

export { clearCaches, DEFAULT_PROVIDERS };
