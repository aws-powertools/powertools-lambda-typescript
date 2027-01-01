import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { KafkaEnvelope } from '../../../src/envelopes/kafka.js';
import { JSONStringified } from '../../../src/helpers/index.js';
import type { KafkaMskEventSchema } from '../../../src/schemas/kafka.js';
import { getTestEvent, omit } from '../helpers/utils.js';

describe('Envelope: Kafka', () => {
  const baseEvent = getTestEvent({
    eventsPath: 'kafka',
    filename: 'base',
  });
  const tombstoneEvent = getTestEvent<z.input<typeof KafkaMskEventSchema>>({
    eventsPath: 'kafka',
    filename: 'base',
  });
  const [record] = tombstoneEvent.records['mytopic-0'];
  tombstoneEvent.records['mytopic-0'] = [
    { ...record, value: null },
    omit(['value'], record),
    record,
  ];

  describe('Method: parse', () => {
    it('throws a ParseError if the payload of the value does not match the schema', () => {
      // Prepare
      const event = structuredClone(baseEvent);

      // Act & Assess
      expect(() => KafkaEnvelope.parse(event, z.number())).toThrow(
        expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining(
            'Failed to parse Kafka record at index 0 of mytopic-0'
          ),
          cause: expect.objectContaining({
            issues: [
              expect.objectContaining({
                code: 'invalid_type',
                path: ['records', 'mytopic-0', 0, 'value'],
              }),
            ],
          }),
        })
      );
    });

    it('throws a ParseError with the original error as cause when a transform throws', () => {
      // Prepare
      const event = structuredClone(baseEvent);
      const cause = new SyntaxError('boom');
      const throwingSchema = z.unknown().transform(() => {
        throw cause;
      });

      // Act & Assess
      expect(() => KafkaEnvelope.parse(event, throwingSchema)).toThrow(
        expect.objectContaining({ name: 'ParseError', cause })
      );
    });

    it('throws a ParseError if the event is not a valid Kafka event', () => {
      // Prepare
      const event = structuredClone(baseEvent);
      // @ts-expect-error - Intentionally invalid event
      event.records['mytopic-0'] = [];

      // Act & Assess
      expect(() => KafkaEnvelope.parse(event, z.string())).toThrow(
        expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining('Failed to parse Kafka envelope'),
          cause: expect.objectContaining({
            issues: [
              expect.objectContaining({
                code: 'too_small',
                path: ['records', 'mytopic-0'],
              }),
            ],
          }),
        })
      );
    });

    it('throws a ParseError if the event source is unknown', () => {
      // Prepare
      const event = structuredClone(baseEvent);
      event.eventSource = 'aws:sqs';

      // Act & Assess
      expect(() => KafkaEnvelope.parse(event, z.string())).toThrow(
        expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining('Failed to parse Kafka envelope'),
          cause: expect.objectContaining({
            issues: [expect.objectContaining({ path: ['eventSource'] })],
          }),
        })
      );
    });

    it('parses a Kafka event', () => {
      // Prepare
      const event = structuredClone(baseEvent);

      // Act
      const result = KafkaEnvelope.parse(event, z.string());

      // Assess
      expect(result).toEqual(['{"key":"value"}', '{"key":"value"}']);
    });

    it('parses a Kafka event and applies the schema transformation', () => {
      // Prepare
      const event = structuredClone(baseEvent);

      // Act
      const result = KafkaEnvelope.parse(
        event,
        JSONStringified(z.object({ key: z.string() }))
      );

      // Assess
      expect(result).toEqual([{ key: 'value' }, { key: 'value' }]);
    });

    it('returns null for tombstone records without running the schema', () => {
      // Prepare
      const event = structuredClone(tombstoneEvent);

      // Act
      const result = KafkaEnvelope.parse(
        event,
        JSONStringified(z.object({ key: z.string() }))
      );

      // Assess
      expect(result).toEqual([null, null, { key: 'value' }]);
    });

    it('parses a self managed Kafka event', () => {
      // Prepare
      const event = structuredClone(baseEvent);
      event.eventSource = 'SelfManagedKafka';

      // Act
      const result = KafkaEnvelope.parse(event, z.string());

      // Assess
      expect(result).toEqual(['{"key":"value"}', '{"key":"value"}']);
    });
  });

  describe('Method: safeParse', () => {
    it('returns null for tombstone records without running the schema', () => {
      // Prepare
      const event = structuredClone(tombstoneEvent);

      // Act
      const result = KafkaEnvelope.safeParse(
        event,
        JSONStringified(z.object({ key: z.string() }))
      );

      // Assess
      expect(result).toEqual({
        success: true,
        data: [null, null, { key: 'value' }],
      });
    });

    it('parses a Kafka event', () => {
      // Prepare
      const event = structuredClone(baseEvent);

      // Act
      const result = KafkaEnvelope.safeParse(event, z.string());

      // Assess
      expect(result).toEqual({
        success: true,
        data: ['{"key":"value"}', '{"key":"value"}'],
      });
    });

    it('returns an error if the event is not a valid Kafka event', () => {
      // Prepare
      const event = structuredClone(baseEvent);
      event.eventSource = 'SelfManagedKafka';
      // @ts-expect-error - Intentionally invalid event
      event.records['mytopic-0'] = [];

      // Act
      const result = KafkaEnvelope.safeParse(event, z.string());

      // Assess
      expect(result).toEqual({
        success: false,
        error: expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining('Failed to parse Kafka envelope'),
          cause: expect.objectContaining({
            issues: [
              {
                origin: 'array',
                code: 'too_small',
                minimum: 1,
                inclusive: true,
                message: 'Too small: expected array to have >=1 items',
                path: ['records', 'mytopic-0'],
              },
            ],
          }),
        }),
        originalEvent: event,
      });
    });

    it('returns the original event and the error if the payload of the value does not match the schema', () => {
      // Prepare
      const event = structuredClone(baseEvent);

      // Act
      const result = KafkaEnvelope.safeParse(event, z.number());

      // Assess
      expect(result).toEqual({
        success: false,
        error: expect.objectContaining({
          name: 'ParseError',
          message: expect.stringContaining('Failed to parse Kafka envelope'),
        }),
        originalEvent: event,
      });
    });

    it('reports the error path of each record that does not match the schema', () => {
      // Prepare
      const event = structuredClone(baseEvent);

      // Act
      const result = KafkaEnvelope.safeParse(event, z.number());

      // Assess
      expect(result).toEqual({
        success: false,
        error: expect.objectContaining({
          name: 'ParseError',
          cause: expect.objectContaining({
            issues: [
              expect.objectContaining({
                code: 'invalid_type',
                path: ['records', 'mytopic-0', 0, 'value'],
              }),
              expect.objectContaining({
                code: 'invalid_type',
                path: ['records', 'mytopic-0', 1, 'value'],
              }),
            ],
          }),
        }),
        originalEvent: event,
      });
    });
  });
});
