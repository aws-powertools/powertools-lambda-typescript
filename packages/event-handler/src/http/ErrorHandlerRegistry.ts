import type { GenericLogger } from '@aws-lambda-powertools/commons/types';
import type {
  ErrorConstructor,
  ErrorHandler,
  ErrorHandlerRegistryOptions,
} from '../types/http.js';

export class ErrorHandlerRegistry {
  readonly #handlers: Map<ErrorConstructor, ErrorHandler> = new Map();

  readonly #logger: Pick<GenericLogger, 'debug' | 'warn' | 'error'>;

  public constructor(options: ErrorHandlerRegistryOptions) {
    this.#logger = options.logger;
  }

  /**
   * Registers an error handler for one or more error types.
   *
   * The handler will be called when an error of the specified type(s) is thrown.
   * If multiple error types are provided, the same handler will be registered
   * for all of them.
   *
   * @param errorType - The error constructor(s) to register the handler for
   * @param handler - The error handler function to call when the error occurs
   */
  public register<T extends Error>(
    errorType: ErrorConstructor<T> | ErrorConstructor<T>[],
    handler: ErrorHandler<T>
  ): void {
    const errorTypes = Array.isArray(errorType) ? errorType : [errorType];

    for (const type of errorTypes) {
      if (this.#handlers.has(type)) {
        this.#logger.warn(
          `Handler for ${type.name} already exists. The previous handler will be replaced.`
        );
      }
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the map stores handlers for the base `Error` type, which a handler narrowed to `T` cannot be assigned to because function parameters are contravariant; `resolve` only hands it the errors registered under this key
      this.#handlers.set(type, handler as ErrorHandler);
    }
  }

  /**
   * Resolves an error handler for the given error instance.
   *
   * The resolution process follows this order:
   * 1. The error's own class, then each of its base classes, nearest first
   * 2. Name-based matching (fallback for bundling issues)
   *
   * Handlers are keyed by class, so the registration order doesn't affect which
   * handler is picked and two classes that share a name keep their own handler.
   *
   * @param error - The error instance to find a handler for
   * @param options - The options for the lookup
   * @param options.ignoreCatchAll - Whether a handler registered for `Error` is ignored, for errors the application didn't throw
   * @returns The error handler function or null if no match found
   */
  public resolve(
    error: Error,
    options?: { ignoreCatchAll?: boolean }
  ): ErrorHandler | null {
    let prototype: object | null = Object.getPrototypeOf(error);
    while (prototype !== null) {
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: walking the prototype chain only exposes the constructors as `Function`, while the map is keyed by the very error constructors those came from
      const errorType = prototype.constructor as ErrorConstructor;
      if (options?.ignoreCatchAll && errorType === Error) break;
      const handler = this.#handlers.get(errorType);
      if (handler != null) return handler;
      prototype = Object.getPrototypeOf(prototype);
    }

    for (const [errorType, handler] of this.#handlers) {
      if (error.name === errorType.name) {
        return handler;
      }
    }

    return null;
  }

  /**
   * Merges another {@link ErrorHandlerRegistry | `ErrorHandlerRegistry`} instance into the current instance.
   * It takes the handlers from the provided registry and adds them to the current registry.
   *
   * Error handlers from the included router are merged with existing handlers. If handlers for the same error type exist in both routers, the included router's handler takes precedence.
   *
   * @param errorHandlerRegistry - The registry instance to merge with the current instance
   */
  public merge(errorHandlerRegistry: ErrorHandlerRegistry): void {
    for (const [
      errorConstructor,
      errorHandler,
    ] of errorHandlerRegistry.#handlers) {
      this.register(errorConstructor, errorHandler);
    }
  }
}
