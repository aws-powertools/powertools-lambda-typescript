import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { getBooleanFromEnv } from '@aws-lambda-powertools/commons/utils/env';
import type {
  GetParameterCommandInput,
  GetParametersByPathCommandInput,
  GetParametersCommandInput,
  GetParametersCommandOutput,
  Parameter,
  PutParameterCommandInput,
  PutParameterCommandOutput,
  SSMPaginationConfiguration,
} from '@aws-sdk/client-ssm';
import {
  GetParameterCommand,
  GetParametersCommand,
  ParameterNotFound,
  PutParameterCommand,
  paginateGetParametersByPath,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { BaseProvider } from '../base/BaseProvider.js';
import { GetOptions } from '../base/GetOptions.js';
import { transformValue } from '../base/transformValue.js';
import { CacheKeyKind, DEFAULT_MAX_AGE_SECS } from '../constants.js';
import { GetParameterError, SetParameterError } from '../errors.js';
import type {
  GetMaybeUndefined,
  SSMGetMultipleOptions,
  SSMGetMultipleOutput,
  SSMGetOptions,
  SSMGetOutput,
  SSMGetParametersByNameFromCacheOutputType,
  SSMGetParametersByNameOptions,
  SSMGetParametersByNameOutput,
  SSMGetParametersByNameOutputInterface,
  SSMProviderOptions,
  SSMSetOptions,
  SSMSplitBatchAndDecryptParametersOutputType,
} from '../types/SSMProvider.js';

/**
 * The Parameters utility provides a `SSMProvider` that allows to retrieve parameters from AWS Systems Manager.
 *
 * This utility supports AWS SDK v3 for JavaScript only (`@aws-sdk/client-ssm`). This allows the utility to be modular, and you to install only
 * the SDK packages you need and keep your bundle size small.
 *
 * **Basic usage**
 *
 * Retrieve a parameter from SSM:
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a parameter from SSM
 *   const parameter = await parametersProvider.get('/my-parameter');
 * };
 * ```
 *
 * If you want to retrieve a parameter without customizing the provider, you can use the {@link getParameter} function instead.
 *
 * You can also retrieve parameters at once. If you want to get multiple parameters under the same path, you can use the `getMultiple` method.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *  // Retrieve multiple parameters by path from SSM
 *  const parameters = await parametersProvider.getMultiple('/my-parameters-path');
 * };
 * ```
 *
 * If you don't need to customize the provider, you can also use the {@link getParameters} function instead.
 *
 * If instead you want to retrieve multiple parameters by name, you can use the `getParametersByName` method.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve multiple parameters by name from SSM
 *   const parameters = await parametersProvider.getParametersByName({
 *     '/my-parameter-1': {}, // Use default options
 *     '/my-parameter-2': { transform: 'json' }, // Parse the value as JSON
 *   });
 * };
 * ```
 *
 * If you don't need to customize the provider, you can also use the {@link getParametersByName} function instead.
 *
 * **Caching**
 *
 * By default, the provider will cache parameters retrieved in-memory for 5 seconds.
 * You can adjust how long values should be kept in cache by using the `maxAge` parameter.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a parameter and cache it for 10 seconds
 *   const parameter = await parametersProvider.get('/my-parameter', { maxAge: 10 });
 *   // Retrieve multiple parameters by path and cache them for 20 seconds
 *   const parameters = await parametersProvider.getMultiple('/my-parameters-path', { maxAge: 20 });
 * };
 * ```
 *
 * When using the `getParametersByName` method, you can set a different `maxAge` for each parameter or set a default `maxAge` for all parameters.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve multiple parameters by name and cache them individually
 *   const parameters = await parametersProvider.getParametersByName({
 *     '/my-parameter-1': { maxAge: 10 }, // Cache for 10 seconds
 *     '/my-parameter-2': { maxAge: 20 }, // Cache for 20 seconds
 *   });
 *   // Retrieve multiple parameters by name and cache them all for 20 seconds
 *   const parameters = await parametersProvider.getParametersByName({
 *     '/my-parameter-1': {},
 *     '/my-parameter-2': {},
 *   }, { maxAge: 20 });
 * };
 * ```
 *
 * If instead you'd like to always ensure you fetch the latest parameter from the store regardless if already available in cache, use the `forceFetch` parameter.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a parameter and skip cache
 *   const parameter = await parametersProvider.get('/my-parameter', { forceFetch: true });
 *   // Retrieve multiple parameters and skip cache
 *   const parameters = await parametersProvider.getMultiple('/my-parameters-path', { forceFetch: true });
 * };
 * ```
 *
 * The `getParametersByName` method does not support `forceFetch`: it always serves the values it finds in cache.
 * Retrieve a parameter that must be fresh with `get` and `forceFetch` instead.
 *
 * **Decryption**
 *
 * If you want to retrieve a parameter that is encrypted, you can use the `decrypt` parameter. This parameter is compatible with `get`, `getMultiple` and `getParametersByName`.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a parameter and decrypt it
 *   const parameter = await parametersProvider.get('/my-parameter', { decrypt: true });
 *   // Retrieve multiple parameters and decrypt them
 *   const parameters = await parametersProvider.getMultiple('/my-parameters-path', { decrypt: true });
 * };
 * ```
 *
 * **Transformations**
 *
 * For parameters stored as JSON you can use the transform argument for deserialization. This will return a JavaScript object instead of a string.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a parameter and parse it as JSON
 *   const parameter = await parametersProvider.get('/my-parameter', { transform: 'json' });
 *   // Retrieve multiple parameters and parse them as JSON
 *   const parameters = await parametersProvider.getMultiple('/my-parameters-path', { transform: 'json' });
 * };
 * ```
 *
 * For parameters that are instead stored as base64-encoded binary data, you can use the transform argument set to `binary` for decoding. This will return a decoded string.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a base64-encoded string and decode it
 *   const parameter = await parametersProvider.get('/my-parameter', { transform: 'binary' });
 *   // Retrieve multiple base64-encoded strings and decode them
 *   const parameters = await parametersProvider.getMultiple('/my-parameters-path', { transform: 'binary' });
 * };
 * ```
 *
 * Both type of transformations are compatible also with the `getParametersByName` method.
 *
 * **Extra SDK options**
 *
 * When retrieving parameters, you can pass extra options to the AWS SDK v3 for JavaScript client by using the `sdkOptions` parameter.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider();
 *
 * export const handler = async (): Promise<void> => {
 *   // Retrieve a parameter and pass extra options to the AWS SDK v3 for JavaScript client
 *   const parameter = await parametersProvider.get('/my-parameter', {
 *     sdkOptions: {
 *       WithDecryption: true,
 *     },
 *   });
 * };
 * ```
 *
 * The objects accept the same options as respectively the [AWS SDK v3 for JavaScript GetParameter command](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-ssm/classes/getparametercommand.html) and the [AWS SDK v3 for JavaScript GetParametersByPath command](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-ssm/classes/getparametersbypathcommand.html).
 *
 * **Customize AWS SDK v3 for JavaScript client**
 *
 * By default, the provider will create a new SSM client using the default configuration.
 *
 * You can customize the client by passing a custom configuration object to the provider.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 *
 * const parametersProvider = new SSMProvider({
 *   clientConfig: { region: 'eu-west-1' },
 * });
 * ```
 *
 * This object accepts the same options as the [AWS SDK v3 for JavaScript SSM client constructor](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-ssm/classes/ssmclient.html#constructor).
 *
 * Otherwise, if you want to use a custom client altogether, you can pass it to the provider.
 *
 * @example
 * ```typescript
 * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
 * import { SSMClient } from '@aws-sdk/client-ssm';
 *
 * const client = new SSMClient({ region: 'eu-west-1' });
 * const parametersProvider = new SSMProvider({
 *   awsSdkV3Client: client,
 * });
 * ```
 *
 * This object must be an instance of the [AWS SDK v3 for JavaScript SSM client](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-ssm/classes/ssmclient.html).
 *
 * For more usage examples, see [our documentation](https://docs.aws.amazon.com/powertools/typescript/latest/features/parameters/).
 */
class SSMProvider extends BaseProvider {
  declare public client: SSMClient;
  protected errorsKey = '_errors';
  protected maxGetParametersItems = 10;

  public constructor(config?: SSMProviderOptions) {
    super({
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: the SDK constructor requires its concrete config type while BaseProvider intentionally accepts unknown client configuration
      awsSdkV3ClientPrototype: SSMClient as new (config?: unknown) => SSMClient,
      ...(config ?? {}),
    });
  }

  /**
   * Retrieve a value from AWS Systems Manager.
   *
   * @example
   * ```typescript
   * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
   *
   * const parametersProvider = new SSMProvider();
   *
   * export const handler = async (): Promise<void> => {
   *   // Retrieve a parameter from SSM
   *   const parameter = await parametersProvider.get('/my-parameter');
   * };
   * ```

   * @see https://docs.aws.amazon.com/powertools/typescript/latest/features/parameters/
   *
   * @param name - The name of the parameter to retrieve
   * @param options - Optional options to configure the provider
   * @param options.maxAge - Optional maximum age of the value in the cache, in seconds (default: `5`)
   * @param options.forceFetch - Optional flag to always fetch a new value from the store regardless if already available in cache (default: `false`)
   * @param options.transform - Optional transform to be applied, can be `json` or `binary`
   * @param options.sdkOptions - Optional additional options to pass to the AWS SDK v3 client, supports all options from {@link GetParameterCommandInput | `GetParameterCommandInput`} except `Name`
   * @param options.decrypt - Optional flag to decrypt the value before returning it (default: `false`)
   */
  public get<
    ExplicitUserProvidedType = undefined,
    InferredFromOptionsType extends SSMGetOptions | undefined = SSMGetOptions,
  >(
    name: string,
    options?: NonNullable<InferredFromOptionsType & SSMGetOptions>
  ): Promise<
    GetMaybeUndefined<
      SSMGetOutput<ExplicitUserProvidedType, InferredFromOptionsType>,
      InferredFromOptionsType
    >
  > {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the generic get return type is the public contract selected by the caller's explicit type and options
    return super.get(name, options) as Promise<
      GetMaybeUndefined<
        SSMGetOutput<ExplicitUserProvidedType, InferredFromOptionsType>,
        InferredFromOptionsType
      >
    >;
  }

  /**
   * Sets a parameter in AWS Systems Manager (SSM).
   *
   * Once the parameter is written, every value cached for that name is dropped, so the next
   * {@link SSMProvider.get | `get`} of the same name returns the value that was just written.
   *
   * @example
   * ```typescript
   * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
   *
   * const parametersProvider = new SSMProvider();
   *
   * export const handler = async (): Promise<void> => {
   *   // Set a parameter in SSM
   *   const version = await parametersProvider.set('/my-parameter', { value: 'my-value' });
   *   console.log(`Parameter version: ${version}`);
   * };
   * ```
   *
   * @see https://docs.aws.amazon.com/powertools/typescript/latest/features/parameters/
   *
   * @param name - The name of the parameter
   * @param options - Options to configure the parameter
   * @param options.value - The value of the parameter
   * @param options.overwrite - Whether to overwrite the value if it already exists (default: `false`)
   * @param options.description - The description of the parameter
   * @param options.parameterType - The type of the parameter, can be one of `String`, `StringList`, or `SecureString` (default: `String`)
   * @param options.tier - The parameter tier to use, can be one of `Standard`, `Advanced`, and `Intelligent-Tiering` (default: `Standard`)
   * @param options.kmsKeyId - The KMS key id to use to encrypt the parameter
   * @param options.sdkOptions - Extra options to pass to the AWS SDK v3 for JavaScript client
   */
  public async set<
    InferredFromOptionsType extends SSMSetOptions | undefined = SSMSetOptions,
  >(
    name: string,
    options: InferredFromOptionsType & SSMSetOptions
  ): Promise<number> {
    const sdkOptions: PutParameterCommandInput = {
      Tier: options.tier ?? 'Standard',
      Type: options.parameterType ?? 'String',
      Overwrite: options.overwrite ?? false,
      ...(options.kmsKeyId ? { KeyId: options.kmsKeyId } : {}),
      ...(options.description ? { Description: options.description } : {}),
      ...(options?.sdkOptions ?? {}),
      Name: name,
      Value: options.value,
    };
    let result: PutParameterCommandOutput;
    try {
      result = await this.client.send(new PutParameterCommand(sdkOptions));
    } catch (error) {
      throw new SetParameterError(`Unable to set parameter with name ${name}`, {
        cause: error,
      });
    }

    this.invalidateCache(name);

    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a successful PutParameter response includes Version and the public set contract returns it as a number
    return result.Version as number;
  }

  /**
   * Retrieve multiple values from AWS Systems Manager.
   *
   * @example
   * ```typescript
   * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
   *
   * const parametersProvider = new SSMProvider();
   *
   * export const handler = async (): Promise<void> => {
   *   // Retrieve multiple parameters from SSM
   *   const parameters = await parametersProvider.getMultiple('/my-parameters-path');
   * };
   * ```
   *
   * For usage examples check {@link SSMProvider | `SSMProvider`}.
   *
   * @see https://docs.aws.amazon.com/powertools/typescript/latest/features/parameters/
   *
   * @param path - The path of the parameters to retrieve
   * @param options - Optional options to configure the retrieval
   * @param options.maxAge - Optional maximum age of the value in the cache, in seconds (default: `5`)
   * @param options.forceFetch - Optional flag to always fetch a new value from the store regardless if already available in cache (default: `false`)
   * @param options.transform - Optional transform to be applied, can be `json` or `binary`
   * @param options.sdkOptions - Optional additional options to pass to the AWS SDK v3 client, supports all options from {@link GetParametersByPathCommandInput | `GetParametersByPathCommandInput`} except `Path`
   * @param options.throwOnTransformError - Optional flag to throw an error if the transform fails (default: `true`)
   * @param options.decrypt - Optional flag to decrypt the value before returning it (default: `false`)
   * @param options.recursive - Optional flag to recursively retrieve all parameters under the given path (default: `false`)
   */
  public getMultiple<
    ExplicitUserProvidedType = undefined,
    InferredFromOptionsType extends
      | SSMGetMultipleOptions
      | undefined = undefined,
  >(
    path: string,
    options?: NonNullable<InferredFromOptionsType & SSMGetMultipleOptions>
  ): Promise<
    | SSMGetMultipleOutput<ExplicitUserProvidedType, InferredFromOptionsType>
    | undefined
  > {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the generic getMultiple return type is the public contract selected by the caller's explicit type and options
    return super.getMultiple(path, options) as Promise<
      | SSMGetMultipleOutput<ExplicitUserProvidedType, InferredFromOptionsType>
      | undefined
    >;
  }

  /**
   * Retrieve multiple parameters by name from AWS Systems Manager.
   *
   * @example
   * ```typescript
   * import { SSMProvider } from '@aws-lambda-powertools/parameters/ssm';
   *
   * const parametersProvider = new SSMProvider();
   *
   * export const handler = async (): Promise<void> => {
   *   // Retrieve multiple parameters by name from SSM
   *   const parameters = await parametersProvider.getParametersByName({
   *     '/my-parameter-1': {}, // Use default options
   *     '/my-parameter-2': { transform: 'json' }, // Parse the value as JSON
   *   });
   * };
   * ```
   *
   * The `throwOnError` option decides whether to throw an error if a parameter is not found:
   * - A) Default fail-fast behavior: Throws a `GetParameterError` error upon any failure.
   * - B) Gracefully aggregate all parameters that failed under "_errors" key.
   *
   * It transparently uses GetParameter and/or GetParameters depending on decryption requirements.
   *
   * ```sh
   *                                ┌────────────────────────┐
   *                            ┌───▶  Decrypt entire batch  │─────┐
   *                            │   └────────────────────────┘     │     ┌────────────────────┐
   *                            │                                  ├─────▶ GetParameters API  │
   *    ┌──────────────────┐    │   ┌────────────────────────┐     │     └────────────────────┘
   *    │   Split batch    │─── ┼──▶│ No decryption required │─────┘
   *    └──────────────────┘    │   └────────────────────────┘
   *                            │                                        ┌────────────────────┐
   *                            │   ┌────────────────────────┐           │  GetParameter API  │
   *                            └──▶│Decrypt some but not all│───────────▶────────────────────┤
   *                                └────────────────────────┘           │ GetParameters API  │
   *                                                                     └────────────────────┘
   * ```
   *
   * @see https://docs.aws.amazon.com/powertools/typescript/latest/features/parameters/
   *
   * @param parameters - Object containing parameter names and any optional overrides
   * @param options - Options to configure the retrieval
   * @param options.maxAge - The maximum age of the value in cache before fetching a new one (in seconds) (default: 5)
   * @param options.transform - Whether to transform the value before returning it. Supported values: `json`, `binary`
   * @param options.decrypt - Whether to decrypt the value before returning it.
   * @param options.throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error (default: `true`)
   */
  public async getParametersByName<ExplicitUserProvidedType = undefined>(
    parameters: Record<string, SSMGetParametersByNameOptions>,
    options?: NonNullable<SSMGetParametersByNameOptions>
  ): Promise<SSMGetParametersByNameOutput<ExplicitUserProvidedType>> {
    const configs = {
      ...{
        decrypt: this.resolveDecryptionConfigValue({}) || false,
        throwOnError: true,
      },
      ...options,
      maxAge: new GetOptions(options).maxAge,
    };

    let response: Record<string, unknown> = {};

    // NOTE: We fail early to avoid unintended graceful errors being replaced with their '_errors' param values
    SSMProvider.throwIfErrorsKeyIsPresent(
      parameters,
      this.errorsKey,
      configs.throwOnError
    );

    const { parametersToFetchInBatch, parametersToDecrypt } =
      SSMProvider.splitBatchAndDecryptParameters(parameters, configs);
    // NOTE: We need to find out whether all parameters must be decrypted or not to know which API to use
    // Logic:
    // GetParameters API -> When decrypt is used for all parameters in the the batch
    // GetParameter  API -> When decrypt is used for one or more in the batch
    if (
      Object.keys(parametersToDecrypt).length !== Object.keys(parameters).length
    ) {
      const { response: decryptResponse, errors: decryptErrors } =
        await this.getParametersByNameWithDecryptOption(
          parametersToDecrypt,
          configs.throwOnError
        );
      const { response: batchResponse, errors: batchErrors } =
        await this.getParametersBatchByName(
          parametersToFetchInBatch,
          configs.throwOnError,
          false
        );

      response = { ...decryptResponse, ...batchResponse };
      // Fail-fast disabled, let's aggregate errors under "_errors" key so they can handle gracefully
      if (!configs.throwOnError) {
        response[this.errorsKey] = [...decryptErrors, ...batchErrors];
      }
    } else {
      const { response: batchResponse, errors: batchErrors } =
        await this.getParametersBatchByName(
          parametersToDecrypt,
          configs.throwOnError,
          true
        );

      response = batchResponse;
      // Fail-fast disabled, let's aggregate errors under "_errors" key so they can handle gracefully
      if (!configs.throwOnError) {
        response[this.errorsKey] = [...batchErrors];
      }
    }

    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the generic output is the public contract selected by the caller's explicit type for each returned parameter
    return response as SSMGetParametersByNameOutput<ExplicitUserProvidedType>;
  }

  /**
   * Retrieve a parameter from AWS Systems Manager.
   *
   * @param name - Name of the parameter to retrieve
   * @param options - Options to customize the retrieval
   * @param options.sdkOptions - Extra options to pass to the AWS SDK v3 for JavaScript client
   * @param options.decrypt - Whether to decrypt the value before returning it.
   * @param options.transform - Whether to transform the value before returning it. Supported values: `json`, `binary`, or `auto` (default: `undefined`)
   */
  protected async _get(
    name: string,
    options?: NonNullable<SSMGetOptions>
  ): Promise<string | undefined> {
    const sdkOptions: GetParameterCommandInput = {
      ...(options?.sdkOptions || {}),
      Name: name,
    };
    sdkOptions.WithDecryption = this.resolveDecryptionConfigValue(
      options,
      sdkOptions
    );
    try {
      const result = await this.client.send(
        new GetParameterCommand(sdkOptions)
      );

      return result.Parameter?.Value;
    } catch (error) {
      // When `throwOnMissing` is set, normalize the SDK's not-found error to
      // `undefined` so the base provider can throw a `ParameterNotFoundError`.
      // Otherwise, preserve the existing behavior and let the error propagate
      // to be wrapped as a `GetParameterError`.
      if (options?.throwOnMissing && error instanceof ParameterNotFound) {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Retrieve multiple items from AWS Systems Manager.
   *
   * @param path - The path of the parameters to retrieve
   * @param options - Options to configure the provider
   * @param options.maxAge - The maximum age of the value in cache before fetching a new one (in seconds) (default: 5)
   * @param options.forceFetch - Whether to always fetch a new value from the store regardless if already available in cache
   * @param options.transform - Whether to transform the value before returning it. Supported values: `json`, `binary`
   * @param options.sdkOptions - Extra options to pass to the AWS SDK v3 for JavaScript client
   * @param options.throwOnTransformError - Whether to throw an error if the transform fails (default: `true`)
   * @param options.decrypt - Whether to decrypt the value before returning it.
   * @param options.recursive - Whether to recursively retrieve all parameters under the given path (default: `false`)
   */
  protected async _getMultiple(
    path: string,
    options?: NonNullable<SSMGetMultipleOptions>
  ): Promise<Record<string, string | undefined>> {
    const sdkOptions: GetParametersByPathCommandInput = {
      ...(options?.sdkOptions || {}),
      Path: path,
    };
    const paginationOptions: SSMPaginationConfiguration = {
      client: this.client,
    };
    sdkOptions.WithDecryption = this.resolveDecryptionConfigValue(
      options,
      sdkOptions
    );
    sdkOptions.Recursive =
      options?.recursive !== undefined
        ? options.recursive
        : sdkOptions.Recursive;
    paginationOptions.pageSize =
      sdkOptions.MaxResults !== undefined ? sdkOptions.MaxResults : undefined;

    const parameters = new Map<string, string | undefined>();
    for await (const page of paginateGetParametersByPath(
      paginationOptions,
      sdkOptions
    )) {
      for (const parameter of page.Parameters || []) {
        /**
         * Standardize the parameter name
         *
         * The parameter name returned by SSM will contain the full path.
         * However, for readability, we should return only the part after the path.
         */
        // biome-ignore lint/style/noNonNullAssertion: If the parameter is present in the response, then it has a Name
        let name = parameter.Name!;
        name = name.replace(path, '');
        /* v8 ignore else -- @preserve */
        if (name.startsWith('/')) {
          name = name.replace('/', '');
        }
        parameters.set(name, parameter.Value);
      }
    }

    return Object.fromEntries(parameters);
  }

  /**
   * Retrieve multiple items by name from AWS Systems Manager.
   *
   * When the `GetParameters` call itself fails, every name of the batch is reported: as a
   * {@link GetParameterError | `GetParameterError`} when `throwOnError` is set, or under the
   * returned errors otherwise.
   *
   * @param parameters - An object of parameter names and their options
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   * @param decrypt - Whether to decrypt the parameters or not
   */
  protected async _getParametersByName(
    parameters: Record<string, SSMGetParametersByNameOptions>,
    throwOnError: boolean,
    decrypt: boolean
  ): Promise<SSMGetParametersByNameOutputInterface> {
    const parameterNames = Object.keys(parameters);
    const sdkOptions: GetParametersCommandInput = {
      Names: parameterNames,
    };
    if (decrypt) {
      sdkOptions.WithDecryption = true;
    }

    let result: GetParametersCommandOutput;
    try {
      result = await this.client.send(new GetParametersCommand(sdkOptions));
    } catch (error) {
      if (throwOnError) {
        throw new GetParameterError(
          `Failed to fetch parameters: ${parameterNames.join(', ')}`,
          { cause: error }
        );
      }

      return {
        response: {},
        errors: parameterNames,
      };
    }

    const errors = SSMProvider.handleAnyInvalidGetParameterErrors(
      result,
      throwOnError
    );
    const { response, errors: transformErrors } =
      this.transformAndCacheGetParametersResponse(
        result,
        parameters,
        throwOnError
      );

    return {
      response,
      errors: [...errors, ...transformErrors],
    };
  }

  /**
   * Slice batch and fetch parameters using GetPrameters API by max permissible batch size
   *
   * @param parameters - An object of parameter names and their options
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   * @param decrypt - Whether to decrypt the parameters or not
   */
  protected async getParametersBatchByName(
    parameters: Record<string, SSMGetParametersByNameOptions>,
    throwOnError: boolean,
    decrypt: boolean
  ): Promise<SSMGetParametersByNameOutputInterface> {
    let response: Record<string, unknown> = {};
    let errors: string[] = [];

    // Fetch each possible batch param from cache and return if entire batch is cached
    const { cached, toFetch } = this.getParametersByNameFromCache(parameters);
    if (Object.keys(cached).length >= Object.keys(parameters).length) {
      response = cached;

      return {
        response,
        errors,
      };
    }

    // Slice batch by max permitted GetParameters call and retrieve the ones that are not cached
    const { response: batchResponse, errors: batchErrors } =
      await this.getParametersByNameInChunks(toFetch, throwOnError, decrypt);
    response = { ...cached, ...batchResponse };
    errors = batchErrors;

    return {
      response,
      errors,
    };
  }

  /**
   * Fetch each parameter from batch that hasn't expired from cache
   *
   * @param parameters - An object of parameter names and their options
   */
  protected getParametersByNameFromCache(
    parameters: Record<string, SSMGetParametersByNameOptions>
  ): SSMGetParametersByNameFromCacheOutputType {
    const cached = new Map<string, string | Record<string, unknown>>();
    const toFetch = new Map<string, SSMGetParametersByNameOptions>();

    for (const [parameterName, parameterOptions] of Object.entries(
      parameters
    )) {
      const cacheKey = this.buildCacheKey(
        CacheKeyKind.GET,
        parameterName,
        parameterOptions
      );
      const cachedValue =
        (parameterOptions.maxAge ?? DEFAULT_MAX_AGE_SECS) > 0 &&
        !this.hasKeyExpiredInCache(cacheKey)
          ? this.store.get(cacheKey)
          : undefined;
      if (cachedValue) {
        cached.set(
          parameterName,
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: this cache is populated only with parameter strings or transformed JSON records
          cachedValue.value as Record<string, string | Record<string, unknown>>
        );
      } else {
        toFetch.set(parameterName, parameterOptions);
      }
    }

    return {
      cached: Object.fromEntries(cached),
      toFetch: Object.fromEntries(toFetch),
    };
  }

  /**
   * Slice object into chunks of max permissible batch size and fetch parameters
   *
   * @param parameters - An object of parameter names and their options
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   * @param decrypt - Whether to decrypt the parameters or not
   */
  protected async getParametersByNameInChunks(
    parameters: Record<string, SSMGetParametersByNameOptions>,
    throwOnError: boolean,
    decrypt: boolean
  ): Promise<SSMGetParametersByNameOutputInterface> {
    let response: Record<string, unknown> = {};
    let errors: string[] = [];

    // Slice object into chunks of max permissible batch size
    const chunks = Object.entries(parameters).reduce<
      Map<string, SSMGetParametersByNameOptions>[]
    >((acc, [parameterName, parameterOptions], index) => {
      const chunkIndex = Math.floor(index / this.maxGetParametersItems);
      if (!acc[chunkIndex]) {
        acc[chunkIndex] = new Map();
      }
      acc[chunkIndex].set(parameterName, parameterOptions);

      return acc;
    }, []);

    // Fetch each chunk and merge results
    for (const chunk of chunks) {
      const { response: chunkResponse, errors: chunkErrors } =
        await this._getParametersByName(
          Object.fromEntries(chunk),
          throwOnError,
          decrypt
        );

      response = { ...response, ...chunkResponse };
      errors = [...errors, ...chunkErrors];
    }

    return {
      response,
      errors,
    };
  }

  /**
   * Fetch parameters by name while also decrypting them
   *
   * Each parameter is retrieved through {@link SSMProvider.get | `get()`}, so the transform and cache options apply to it like they do for any other parameter.
   *
   * @param parameters - An object of parameter names and their options
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   */
  protected async getParametersByNameWithDecryptOption(
    parameters: Record<string, SSMGetParametersByNameOptions>,
    throwOnError: boolean
  ): Promise<SSMGetParametersByNameOutputInterface> {
    const response = new Map<string, unknown>();
    const errors: string[] = [];

    for (const [parameterName, parameterOptions] of Object.entries(
      parameters
    )) {
      try {
        response.set(
          parameterName,
          await this.get(parameterName, parameterOptions)
        );
      } catch (error) {
        if (throwOnError) {
          throw error;
        }
        errors.push(parameterName);
      }
    }

    return {
      response: Object.fromEntries(response),
      errors,
    };
  }

  /**
   * Handle any invalid parameters returned by GetParameters API.
   *
   * GetParameters is non-atomic. Failures don't always reflect in exceptions so we need to collect.
   *
   * @param result - The result of the GetParameters API call
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   */
  protected static handleAnyInvalidGetParameterErrors(
    result: Partial<GetParametersCommandOutput>,
    throwOnError: boolean
  ): string[] {
    const errors: string[] = [];
    if (result.InvalidParameters && result.InvalidParameters.length > 0) {
      if (throwOnError) {
        throw new GetParameterError(
          `Failed to fetch parameters: ${result.InvalidParameters.join(', ')}`
        );
      }
      errors.push(...result.InvalidParameters);
    }

    return errors;
  }

  protected resolveDecryptionConfigValue(
    options: SSMGetOptions | SSMGetMultipleOptions = {},
    sdkOptions?: GetParameterCommandInput | GetParametersByPathCommandInput
  ): boolean | undefined {
    if (options?.decrypt !== undefined) return options.decrypt;
    if (sdkOptions?.WithDecryption !== undefined)
      return sdkOptions.WithDecryption;

    return getBooleanFromEnv({
      key: 'POWERTOOLS_PARAMETERS_SSM_DECRYPT',
      defaultValue: false,
      extendedParsing: true,
    });
  }

  /**
   * Split parameters that can be fetched by GetParameters vs GetParameter.
   *
   * The options of each parameter are resolved on a copy, so the `parameters` object passed by the caller is left unchanged.
   *
   * @param parameters - An object of parameter names and their options
   * @param configs - The configs passed down
   */
  protected static splitBatchAndDecryptParameters(
    parameters: Record<string, SSMGetParametersByNameOptions>,
    configs: SSMGetParametersByNameOptions
  ): SSMSplitBatchAndDecryptParametersOutputType {
    const parametersToFetchInBatch = new Map<
      string,
      SSMGetParametersByNameOptions
    >();
    const parametersToDecrypt = new Map<
      string,
      SSMGetParametersByNameOptions
    >();

    for (const [parameterName, parameterOptions] of Object.entries(
      parameters
    )) {
      const overrides = { ...parameterOptions };
      overrides.transform = overrides.transform || configs.transform;

      overrides.decrypt =
        overrides.decrypt !== undefined ? overrides.decrypt : configs.decrypt;
      overrides.maxAge =
        overrides.maxAge !== undefined ? overrides.maxAge : configs.maxAge;

      if (overrides.decrypt) {
        parametersToDecrypt.set(parameterName, overrides);
      } else {
        parametersToFetchInBatch.set(parameterName, overrides);
      }
    }

    return {
      parametersToFetchInBatch: Object.fromEntries(parametersToFetchInBatch),
      parametersToDecrypt: Object.fromEntries(parametersToDecrypt),
    };
  }

  /**
   * Throw a GetParameterError if fail-fast is disabled and `_errors` key is in parameters list.
   *
   * @param parameters - An object of parameter names and their options
   * @param reservedParameter - The reserved parameter name that cannot be used when fail-fast is disabled
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   */
  protected static throwIfErrorsKeyIsPresent(
    parameters: Record<string, unknown>,
    reservedParameter: string,
    throwOnError: boolean
  ): void {
    if (!throwOnError && Object.hasOwn(parameters, reservedParameter)) {
      throw new GetParameterError(
        `You cannot fetch a parameter named ${reservedParameter} in graceful error mode.`
      );
    }
  }

  /**
   * Transform and cache the response from GetParameters API call
   *
   * The API doesn't always return a name the way the caller wrote it. For a parameter requested by its ARN, it
   * returns the bare name in `Name` and the ARN in `ARN`. For a version or label selector
   * (`/my-parameter:production`), it returns the selector apart in `Selector`. Each requested name is matched
   * accordingly, and its value is returned and cached under the name the caller asked for. A name without a match
   * is a failure, unless the API reports it in `InvalidParameters`, which is handled separately.
   *
   * When a transform is set it is applied before caching, to reduce the number of operations. Every transformed
   * value is cached, falsy ones such as `false` or `0` included. A value that
   * fails to transform is left out of the response and is not cached, otherwise a corrected parameter would
   * keep returning the failure until the entry expires: its name is returned among the errors when
   * `throwOnError` is disabled, otherwise the `TransformParameterError` is thrown.
   *
   * @param response - The response from the GetParameters API call
   * @param parameters - An object of parameter names and their options
   * @param throwOnError - Whether to throw an error if any of the parameters' retrieval throws an error or handle them gracefully
   */
  protected transformAndCacheGetParametersResponse(
    response: Partial<GetParametersCommandOutput>,
    parameters: Record<string, SSMGetParametersByNameOptions>,
    throwOnError: boolean
  ): SSMGetParametersByNameOutputInterface {
    const returnedParameters = new Map<string, Parameter>();
    for (const parameter of response.Parameters || []) {
      const selector = parameter.Selector ?? '';
      returnedParameters.set(`${parameter.Name}${selector}`, parameter);
      returnedParameters.set(`${parameter.ARN}${selector}`, parameter);
    }

    const processedParameters = new Map<string, unknown>();
    const errors: string[] = [];

    for (const [parameterName, parameterOptions] of Object.entries(
      parameters
    )) {
      const parameter = returnedParameters.get(parameterName);
      if (parameter === undefined) {
        if (response.InvalidParameters?.includes(parameterName)) continue;
        if (throwOnError) {
          throw new GetParameterError(
            `Failed to fetch parameters: ${parameterName}`
          );
        }

        errors.push(parameterName);
        continue;
      }
      const parameterValue = parameter.Value;

      let value: string | JSONValue | Uint8Array | undefined;
      if (parameterValue && parameterOptions.transform) {
        try {
          value = transformValue(
            parameterValue,
            parameterOptions.transform,
            true,
            parameterName
          );
        } catch (error) {
          if (throwOnError) throw error;

          errors.push(parameterName);
          continue;
        }
      } else if (parameterValue) {
        value = parameterValue;
      }

      if (value !== undefined) {
        const cacheKey = this.buildCacheKey(
          CacheKeyKind.GET,
          parameterName,
          parameterOptions
        );
        this.addToCache(
          cacheKey,
          value,
          parameterOptions.maxAge ?? DEFAULT_MAX_AGE_SECS
        );
      }

      processedParameters.set(parameterName, value);
    }

    return {
      response: Object.fromEntries(processedParameters),
      errors,
    };
  }
}

export { SSMProvider };
