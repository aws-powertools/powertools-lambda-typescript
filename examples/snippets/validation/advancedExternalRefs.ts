import { validator } from '@aws-lambda-powertools/validation/decorator';
import type { Context } from 'aws-lambda';
import {
  defsSchema,
  type InboundSchema,
  inboundSchema,
  outboundSchema,
} from './schemasWithExternalRefs.js';

class Lambda {
  @validator({
    inboundSchema,
    outboundSchema,
    externalRefs: [defsSchema],
  })
  async handler(event: InboundSchema, _context: Context) {
    return {
      statusCode: 200,
      body: `Hello from ${event.userId}`,
    };
  }
}

const lambda = new Lambda();
export const handler = lambda.handler.bind(lambda);
