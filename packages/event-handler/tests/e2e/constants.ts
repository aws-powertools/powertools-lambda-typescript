/**
 * Resource name prefix for event handler e2e test stacks
 */
export const RESOURCE_NAME_PREFIX = 'EventHandler';

/**
 * Stack output key for the API Gateway URL
 */
export const STACK_OUTPUT_API_URL = 'ApiUrl';

/**
 * Stack output key for the Lambda function name
 */
export const STACK_OUTPUT_FUNCTION_NAME = 'HttpEventHandler';

/**
 * Name suffix of the Web Function, also the prefix of its stack output keys
 */
export const WEB_FUNCTION_NAME_SUFFIX = 'WebFunction';

/**
 * Stack output key for the Web Function endpoint URL
 */
export const STACK_OUTPUT_WEB_FUNCTION_URL = `${WEB_FUNCTION_NAME_SUFFIX}Url`;

/**
 * Stack output key for the Web Function log group name
 */
export const STACK_OUTPUT_WEB_FUNCTION_LOG_GROUP = `${WEB_FUNCTION_NAME_SUFFIX}LogGroup`;
