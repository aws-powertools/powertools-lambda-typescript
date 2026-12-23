import { gunzipSync } from 'node:zlib';
import type { JSONValue } from '@aws-lambda-powertools/commons/types';
import { fromBase64 } from '@aws-lambda-powertools/commons/utils/base64';
import { getMaxDecompressedSize } from '@aws-lambda-powertools/commons/utils/env';
import { Functions } from './Functions.js';
import type { search } from './search.js';

const decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Custom functions for the Powertools for AWS Lambda JMESPath module.
 *
 * Built-in JMESPath functions include: `powertools_json`, `powertools_base64`, `powertools_base64_gzip`
 *
 * The `powertools_base64` and `powertools_base64_gzip` functions decode strict
 * UTF-8, so a payload that is not valid UTF-8 fails instead of being decoded
 * with replacement characters.
 *
 * You can use these functions to decode and/or deserialize JSON objects when using the {@link search | `search`} function.
 *
 * @example
 * ```typescript
 * import { search } from '@aws-lambda-powertools/jmespath';
 * import { PowertoolsFunctions } from '@aws-lambda-powertools/jmespath/functions';
 *
 * const data = {
 *   body: "{\"foo\": \"bar\"}"
 * };
 *
 * const customFunctions = new PowertoolsFunctions();
 *
 * const result = search(
 *   'powertools_json(body)',
 *   data,
 *   { customFunctions }
 * );
 * console.log(result); // { foo: 'bar' }
 * ```
 */
class PowertoolsFunctions extends Functions {
  @Functions.signature({
    argumentsSpecs: [['string']],
  })
  public funcPowertoolsBase64(value: string): string {
    return decoder.decode(fromBase64(value, 'base64'));
  }

  @Functions.signature({
    argumentsSpecs: [['string']],
  })
  public funcPowertoolsBase64Gzip(value: string): string {
    const encoded = fromBase64(value, 'base64');
    const uncompressed = gunzipSync(encoded, {
      maxOutputLength: getMaxDecompressedSize(),
    });

    return decoder.decode(uncompressed);
  }

  @Functions.signature({
    argumentsSpecs: [['string']],
  })
  public funcPowertoolsJson(value: string): JSONValue {
    return JSON.parse(value);
  }
}

export { Functions } from './Functions.js';
export { PowertoolsFunctions };
