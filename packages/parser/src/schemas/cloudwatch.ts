import { z } from 'zod';
import { decompressGzip } from '../decompress.js';
import type { CloudWatchLogsEvent } from '../types/schema.js';

/**
 * Zod schema for a log event inside the decompressed data of a CloudWatch Logs event.
 */
const CloudWatchLogEventSchema = z.object({
  id: z.string(),
  timestamp: z.number(),
  message: z.string(),
  extractedFields: z.record(z.string(), z.string()).optional(),
});

/**
 * Zod schema for the decompressed data of a CloudWatch Logs event.
 */
const CloudWatchLogsDecodeSchema = z.object({
  messageType: z.string(),
  owner: z.string(),
  logGroup: z.string(),
  logStream: z.string(),
  subscriptionFilters: z.array(z.string()),
  logEvents: z.array(CloudWatchLogEventSchema).nonempty(),
  policyLevel: z.string().optional(),
});

/**
 * Zod schema for CloudWatch Logs.
 *
 * @example
 * ```json
 * {
 *   "awslogs": {
 *     "data": "H4sIAAAAAAAAAHWPwQqCQBCGX0Xm7EFtK+smZBEUgXoLCdMhFtKV3akI8d0bLYmibvPPN3wz00CJxmQnTO41whwWQRIctmEcB6sQbFC3CjW3XW8kxpOpP+OC22d1Wml1qZkQGtoMsScxaczKN3plG8zlaHIta5KqWsozoTYw3/djzwhpLwivWFGHGpAFe7DL68JlBUk+l7KSN7tCOEJ4M3/qOI49vMHj+zCKdlFqLaU2ZHV2a4Ct/an0/ivdX8oYc1UVX860fQDQiMdxRQEAAA=="
 *   }
 * }
 * ```
 * The `data` field compressed JSON string, once transformed the payload will look like:
 *
 * @example
 * ```json
 * {
 *   "owner": "123456789012",
 *   "logGroup": "CloudTrail",
 *   "logStream": "123456789012_CloudTrail_us-east-1",
 *   "subscriptionFilters": [
 *     "Destination"
 *   ],
 *   "messageType": "DATA_MESSAGE",
 *   "logEvents": [
 *     {
 *       "id": "31953106606966983378809025079804211143289615424298221568",
 *       "timestamp": 1432826855000,
 *       "message": "{\"eventVersion\":\"1.03\",\"userIdentity\":{\"type\":\"Root\"}"
 *     },
 *     {
 *       "id": "31953106606966983378809025079804211143289615424298221569",
 *       "timestamp": 1432826855000,
 *       "message": "{\"eventVersion\":\"1.03\",\"userIdentity\":{\"type\":\"Root\"}"
 *     },
 *     {
 *       "id": "31953106606966983378809025079804211143289615424298221570",
 *       "timestamp": 1432826855000,
 *       "message": "{\"eventVersion\":\"1.03\",\"userIdentity\":{\"type\":\"Root\"}"
 *     }
 *   ]
 * }
 * ```
 *
 * @see {@link CloudWatchLogsEvent | `CloudWatchLogsEvent`}
 * @see {@link https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/SubscriptionFilters.html#LambdaFunctionExample}
 */
const CloudWatchLogsSchema = z.object({
  awslogs: z.object({
    data: z.base64().transform((data, ctx) => {
      try {
        const uncompressed = decompressGzip(Buffer.from(data, 'base64'), ctx);
        if (uncompressed === undefined) {
          return z.NEVER;
        }

        return CloudWatchLogsDecodeSchema.parse(JSON.parse(uncompressed));
      } catch {
        ctx.addIssue({
          code: 'custom',
          message: 'Failed to decompress CloudWatch log data',
          fatal: true,
        });

        return z.NEVER;
      }
    }),
  }),
});

export {
  CloudWatchLogEventSchema,
  CloudWatchLogsDecodeSchema,
  CloudWatchLogsSchema,
};
