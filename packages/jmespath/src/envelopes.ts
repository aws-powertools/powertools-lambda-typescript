import { PowertoolsFunctions } from './PowertoolsFunctions.js';
import { search } from './search.js';
import type { JMESPathParsingOptions, JSONObject } from './types.js';

const powertoolsFunctions = new PowertoolsFunctions();

/**
 * Searches and extracts data using JMESPath
 *
 * Envelope being the JMESPath expression to extract the data you're after
 *
 * Built-in JMESPath functions include: `powertools_json`, `powertools_base64`, `powertools_base64_gzip`
 *
 * @example
 * ```typescript
 * import { extractDataFromEnvelope } from '@aws-lambda-powertools/jmespath/envelopes';
 *
 * type CustomEvent = {
 *   body: string; // "{\"customerId\":\"dd4649e6-2484-4993-acb8-0f9123103394\"}"
 * };
 *
 * type EventBody = {
 *   customerId: string;
 * };
 *
 * export const handler = async (event: CustomEvent): Promise<unknown> => {
 *   const payload = extractDataFromEnvelope<EventBody>(event, "powertools_json(body)");
 *   const { customerId } = payload; // now deserialized
 *   // ...
 * };
 * ```
 *
 * We provide built-in envelopes for popular AWS Lambda event sources to easily decode and/or deserialize JSON objects.
 *
 * @example
 * ```typescript
 * import {
 *   extractDataFromEnvelope,
 *   SQS,
 * } from '@aws-lambda-powertools/jmespath/envelopes';
 * import type { SQSEvent } from 'aws-lambda';
 *
 * type MessageBody = {
 *   customerId: string;
 * };
 *
 * export const handler = async (event: SQSEvent): Promise<unknown> => {
 *   const records = extractDataFromEnvelope<Array<MessageBody>>(event, SQS);
 *   for (const record in records) { // records is now a list containing the deserialized body of each message
 *     const { customerId } = record;
 *   }
 * };
 * ```
 *
 * @param data - The JSON object to search
 * @param envelope - The JMESPath expression to use
 * @param options - The parsing options to use, which default to the Powertools functions when `customFunctions` is not provided
 */
const extractDataFromEnvelope = <T>(
  data: JSONObject,
  envelope: string,
  options?: JMESPathParsingOptions
): T => {
  return search(envelope, data, {
    ...options,
    customFunctions: options?.customFunctions ?? powertoolsFunctions,
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the caller declares the type of the data the envelope extracts
  }) as T;
};

/**
 * Envelope to extract and deserialize the body of an API Gateway REST API request.
 */
const API_GATEWAY_REST = 'powertools_json(body)';
/**
 * Envelope to extract and deserialize the body of an API Gateway HTTP API request.
 */
const API_GATEWAY_HTTP = 'powertools_json(body)';
/**
 * Envelope to extract and deserialize the body of each message in an SQS event.
 */
const SQS = 'Records[*].powertools_json(body)';
/**
 * Envelope to extract and deserialize the message of the first record in an SNS event.
 */
const SNS = 'Records[0].Sns.Message | powertools_json(@)';
/**
 * Envelope to extract the `detail` of an EventBridge event.
 */
const EVENTBRIDGE = 'detail';
/**
 * Envelope to extract the `detail` of a scheduled EventBridge (formerly CloudWatch Events) event.
 */
const CLOUDWATCH_EVENTS_SCHEDULED = 'detail';
/**
 * Envelope to decode and deserialize the data of each record in a Kinesis Data Streams event.
 */
const KINESIS_DATA_STREAM =
  'Records[*].kinesis.powertools_json(powertools_base64(data))';
/**
 * Envelope to decompress a CloudWatch Logs event and extract its log events.
 */
const CLOUDWATCH_LOGS =
  'awslogs.powertools_base64_gzip(data) | powertools_json(@).logEvents[*]';
/**
 * Envelope to extract the first S3 record from each message in an SQS event, for S3 notifications sent to SQS through SNS.
 */
const S3_SNS_SQS =
  'Records[*].powertools_json(body).powertools_json(Message).Records[0]';
/**
 * Envelope to extract the first S3 record from each message in an SQS event, for S3 notifications sent to SQS.
 */
const S3_SQS = 'Records[*].powertools_json(body).Records[0]';
/**
 * Envelope to extract the first S3 record from each record in a Firehose event, for S3 notifications sent to Firehose through SNS.
 */
const S3_SNS_KINESIS_FIREHOSE =
  'records[*].powertools_json(powertools_base64(data)).powertools_json(Message).Records[0]';
/**
 * Envelope to extract the first S3 record from each record in a Firehose event, for S3 notifications sent to Firehose.
 */
const S3_KINESIS_FIREHOSE =
  'records[*].powertools_json(powertools_base64(data)).Records[0]';
/**
 * Envelope to extract the `detail` of the S3 event in each message of an SQS event, for S3 notifications sent to SQS through EventBridge.
 */
const S3_EVENTBRIDGE_SQS = 'Records[*].powertools_json(body).detail';

export {
  API_GATEWAY_HTTP,
  API_GATEWAY_REST,
  CLOUDWATCH_EVENTS_SCHEDULED,
  CLOUDWATCH_LOGS,
  EVENTBRIDGE,
  extractDataFromEnvelope,
  KINESIS_DATA_STREAM,
  S3_EVENTBRIDGE_SQS,
  S3_KINESIS_FIREHOSE,
  S3_SNS_KINESIS_FIREHOSE,
  S3_SNS_SQS,
  S3_SQS,
  SNS,
  SQS,
};
