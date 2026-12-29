import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ZodType, z } from 'zod';
import { ApiGatewayEnvelope } from '../../../src/envelopes/api-gateway.js';
import { ApiGatewayV2Envelope } from '../../../src/envelopes/api-gatewayv2.js';
import { EventBridgeEnvelope } from '../../../src/envelopes/eventbridge.js';
import { EventBridgeWithMetadataEnvelope } from '../../../src/envelopes/eventbridge-with-metadata.js';
import { LambdaFunctionUrlEnvelope } from '../../../src/envelopes/lambda.js';
import { VpcLatticeEnvelope } from '../../../src/envelopes/vpc-lattice.js';
import { VpcLatticeV2Envelope } from '../../../src/envelopes/vpc-latticev2.js';
import { JSONStringified } from '../../../src/helpers/index.js';
import { APIGatewayProxyEventSchema } from '../../../src/schemas/api-gateway.js';
import { APIGatewayProxyEventV2Schema } from '../../../src/schemas/api-gatewayv2.js';
import { EventBridgeSchema } from '../../../src/schemas/eventbridge.js';
import { EventBridgeWithMetadataRecordSchema } from '../../../src/schemas/eventbridge-with-metadata.js';
import { LambdaFunctionUrlSchema } from '../../../src/schemas/lambda.js';
import { VpcLatticeSchema } from '../../../src/schemas/vpc-lattice.js';
import { VpcLatticeV2Schema } from '../../../src/schemas/vpc-latticev2.js';
import {
  getTestEvent,
  makeEventBridgeWithMetadataRecord,
} from '../helpers/utils.js';

/**
 * Describes an envelope under test, with the base schema it extends and how to build a matching event.
 */
type Case = {
  name: string;
  envelope: {
    parse: (data: unknown, schema: ZodType) => unknown;
    safeParse: (
      data: unknown,
      schema: ZodType
    ) => { success: boolean; data?: unknown; error?: unknown };
  };
  base: { extend: (...args: never[]) => unknown };
  makeEvent: (payload: unknown) => unknown;
  wrap: (schema: ZodType) => ZodType;
};

/**
 * Creates a function that returns the given test event with a payload as its JSON body.
 *
 * @param eventsPath - the directory containing the event file
 * @param filename - the name of the event file, without extension
 */
const withBody = (eventsPath: string, filename: string) => {
  const event = getTestEvent<Record<string, unknown>>({ eventsPath, filename });
  return (payload: unknown) => ({ ...event, body: JSON.stringify(payload) });
};
const eventBridgeEvent = getTestEvent<Record<string, unknown>>({
  eventsPath: 'eventbridge',
  filename: 'base',
});

const cases: Case[] = [
  {
    name: 'EventBridgeEnvelope',
    envelope: EventBridgeEnvelope,
    base: EventBridgeSchema,
    makeEvent: (payload) => ({ ...eventBridgeEvent, detail: payload }),
    wrap: (schema) => schema,
  },
  {
    name: 'EventBridgeWithMetadataEnvelope',
    envelope: EventBridgeWithMetadataEnvelope,
    base: EventBridgeWithMetadataRecordSchema,
    makeEvent: (payload) => [makeEventBridgeWithMetadataRecord(payload)],
    wrap: (schema) => schema,
  },
  {
    name: 'ApiGatewayEnvelope',
    envelope: ApiGatewayEnvelope,
    base: APIGatewayProxyEventSchema,
    makeEvent: withBody('apigw-rest', 'no-auth'),
    wrap: JSONStringified,
  },
  {
    name: 'ApiGatewayV2Envelope',
    envelope: ApiGatewayV2Envelope,
    base: APIGatewayProxyEventV2Schema,
    makeEvent: withBody('apigw-http', 'no-auth'),
    wrap: JSONStringified,
  },
  {
    name: 'LambdaFunctionUrlEnvelope',
    envelope: LambdaFunctionUrlEnvelope,
    base: LambdaFunctionUrlSchema,
    makeEvent: withBody('lambda', 'base'),
    wrap: JSONStringified,
  },
  {
    name: 'VpcLatticeEnvelope',
    envelope: VpcLatticeEnvelope,
    base: VpcLatticeSchema,
    makeEvent: withBody('vpc-lattice', 'base'),
    wrap: JSONStringified,
  },
  {
    name: 'VpcLatticeV2Envelope',
    envelope: VpcLatticeV2Envelope,
    base: VpcLatticeV2Schema,
    makeEvent: withBody('vpc-lattice-v2', 'base'),
    wrap: JSONStringified,
  },
];

describe('Envelopes: extended schema cache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(cases)(
    'builds the extended schema once per schema in $name',
    ({ envelope, base, makeEvent, wrap }) => {
      // Prepare
      const extend = vi.spyOn(base, 'extend');
      const schema = wrap(z.object({ id: z.number() }));
      const event = makeEvent({ id: 1 });

      // Act
      envelope.parse(event, schema);
      envelope.safeParse(event, schema);
      envelope.parse(event, schema);

      // Assess
      expect(extend).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps a separate cache for each envelope', () => {
    // Prepare
    const schema = z.unknown();

    // Act & Assess
    for (const { envelope, makeEvent } of cases) {
      expect(() => envelope.parse(makeEvent({ id: 1 }), schema)).not.toThrow();
    }
  });

  it('reports an invalid schema', () => {
    // Prepare
    const event = { ...eventBridgeEvent, detail: { id: 1 } };

    // Act & Assess
    expect(() =>
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately omits the schema to verify runtime handling of an invalid JavaScript invocation
      EventBridgeEnvelope.parse(event, undefined as unknown as ZodType)
    ).toThrow(
      expect.objectContaining({
        name: 'ParseError',
        cause: expect.objectContaining({
          message: expect.stringMatching(/expected a Zod schema/),
        }),
      })
    );
  });
});
