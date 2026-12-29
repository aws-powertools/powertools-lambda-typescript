import { isRecord } from '@aws-lambda-powertools/commons/typeutils';
import { assert } from 'vitest';

/**
 * Parses the body of a response and asserts that it's a JSON object.
 *
 * @param response - The response to read the body from
 */
const getJsonObject = async (
  response: Response
): Promise<Record<string, unknown>> => {
  const data = await response.json();
  assert(isRecord(data), 'Expected the response body to be a JSON object');

  return data;
};

export { getJsonObject };
