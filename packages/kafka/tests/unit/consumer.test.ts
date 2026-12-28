import type { Context } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  KafkaConsumerDeserializationError,
  KafkaConsumerDeserializationFormatMismatchError,
  KafkaConsumerMissingSchemaError,
} from '../../src/errors.js';
import { kafkaConsumer, SchemaType } from '../../src/index.js';
import type { ConsumerRecords, MSKEvent } from '../../src/types/types.js';
import { loadEvent } from '../helpers/loadEvent.js';
import { com } from '../protos/complex.generated.js';
import { Product as ProductProto } from '../protos/product.generated.js';

describe('Kafka consumer', () => {
  const jsonTestEvent = loadEvent('default.json');
  const avroTestEvent = loadEvent('avro.json');
  const protobufTestEvent = loadEvent('protobuf.json');
  const protobufComplexConfluent = loadEvent('protobuf-complex.confluent.json');
  const protobufComplexGlue = loadEvent('protobuf-complex.glue.json');
  const context = { awsRequestId: 'test-request-id' } as Context;
  const productSchema = `{
    "type": "record",
    "name": "Product",
    "fields": [
      { "name": "id", "type": "int" },
      { "name": "name", "type": "string" },
      { "name": "price", "type": "double" }
    ]
  }`;

  it('deserializes json message', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(async (event) => event, {
      value: { type: 'json' },
      key: { type: 'json' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 'recordKey',
        value: { id: 12345, name: 'product5', price: 45 },
        originalKey: 'cmVjb3JkS2V5',
        originalValue:
          'ewogICJpZCI6IDEyMzQ1LAogICJuYW1lIjogInByb2R1Y3Q1IiwKICAicHJpY2UiOiA0NQp9',
        topic: 'mytopic',
        partition: 0,
        offset: 15,
        timestamp: 1545084650987,
        timestampType: 'CREATE_TIME',
        headers: [{ headerKey: 'headerValue' }],
        originalHeaders: [
          { headerKey: [104, 101, 97, 100, 101, 114, 86, 97, 108, 117, 101] },
        ],
      })
    );
  });

  it('deserializes avro message', async () => {
    // Prepare
    const event = structuredClone(avroTestEvent);
    const handler = kafkaConsumer(async (event) => event, {
      value: {
        type: 'avro',
        schema: `{
          "type": "record",
          "name": "Product",
          "fields": [
            { "name": "id", "type": "int" },
            { "name": "name", "type": "string" },
            { "name": "price", "type": "double" }
          ]
        }`,
      },
      key: { type: 'json' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 42,
        value: { id: 1001, name: 'Laptop', price: 999.99 },
        originalKey: 'NDI=',
        originalValue: '0g8MTGFwdG9wUrgehes/j0A=',
        topic: 'mytopic',
        partition: 0,
        offset: 15,
        timestamp: 1545084650987,
        timestampType: 'CREATE_TIME',
        headers: [{ headerKey: 'headerValue' }],
        originalHeaders: [
          { headerKey: [104, 101, 97, 100, 101, 114, 86, 97, 108, 117, 101] },
        ],
      })
    );
  });

  it('deserializes avro key and value in Confluent wire format', async () => {
    // Prepare
    const event = structuredClone(avroTestEvent);
    event.records['mytopic-0'][0].key = 'AAAAAAFU';
    event.records['mytopic-0'][0].value = 'AAAAAAHSDwxMYXB0b3BSuB6F6z+PQA==';
    const handler = kafkaConsumer(async (event) => event, {
      value: {
        type: 'avro',
        schema: productSchema,
        wireFormat: 'confluent',
      },
      key: { type: 'avro', schema: '"int"', wireFormat: 'confluent' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 42,
        value: { id: 1001, name: 'Laptop', price: 999.99 },
        originalKey: 'AAAAAAFU',
        originalValue: 'AAAAAAHSDwxMYXB0b3BSuB6F6z+PQA==',
      })
    );
  });

  it('applies wireFormat to the avro key without affecting an unframed value', async () => {
    // Prepare
    const event = structuredClone(avroTestEvent);
    event.records['mytopic-0'][0].key = 'AAAAAAFU';
    const handler = kafkaConsumer(async (event) => event, {
      value: {
        type: 'avro',
        schema: productSchema,
      },
      key: { type: 'avro', schema: '"int"', wireFormat: 'confluent' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 42,
        value: { id: 1001, name: 'Laptop', price: 999.99 },
      })
    );
  });

  it('deserializes protobuf message', async () => {
    // Prepare
    const event = structuredClone(protobufTestEvent);
    const handler = kafkaConsumer(async (event) => event, {
      value: {
        type: 'protobuf',
        schema: ProductProto,
      },
      key: { type: 'json' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 42,
        value: { id: 1001, name: 'Laptop', price: 999.99 },
        originalKey: 'NDI=',
        originalValue: 'COkHEgZMYXB0b3AZUrgehes/j0A=',
        topic: 'mytopic',
        partition: 0,
        offset: 15,
        timestamp: 1545084650987,
        timestampType: 'CREATE_TIME',
        headers: [{ headerKey: 'headerValue' }],
        originalHeaders: [
          { headerKey: [104, 101, 97, 100, 101, 114, 86, 97, 108, 117, 101] },
        ],
      })
    );
  });

  it.each([
    {
      type: SchemaType.PROTOBUF,
      event: structuredClone(protobufTestEvent),
      error: KafkaConsumerMissingSchemaError,
    },
    {
      type: SchemaType.AVRO,
      event: structuredClone(avroTestEvent),
      error: KafkaConsumerMissingSchemaError,
    },
  ])(
    'throws when schemaStr not passed for $type event',
    async ({ type, error, event }) => {
      // Prepare
      const handler = kafkaConsumer(
        async (event) => {
          const results = [];
          for (const record of event.records) {
            try {
              results.push(record.value);
            } catch (error) {
              return error;
            }
          }
          return results;
        },
        {
          // @ts-expect-error - testing missing schemaStr
          value: { type },
        }
      );

      // Act
      const result = await handler(event, context);

      // Assess
      expect(result).toEqual(
        expect.objectContaining({
          message: expect.stringContaining(
            `Schema string is required for ${type} deserialization`
          ),
          name: error.name,
        })
      );
    }
  );

  it('throws if using an unsupported schema type', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(async (event) => event, {
      value: {
        // @ts-expect-error - testing unsupported type
        type: 'xml',
      },
    });

    // Act & Assess
    await expect(handler(event, context)).rejects.toEqual(
      expect.objectContaining({
        message: expect.stringContaining(
          'Unsupported deserialization type: xml. Supported types are: json, avro, protobuf.'
        ),
        name: 'KafkaConsumerDeserializationError',
      })
    );
  });

  it('deserializes with no headers provided', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].headers = null;
    const handler = kafkaConsumer(async (event) => event, {
      value: { type: 'json' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 'recordKey',
        value: { id: 12345, name: 'product5', price: 45 },
        originalKey: 'cmVjb3JkS2V5',
        originalValue:
          'ewogICJpZCI6IDEyMzQ1LAogICJuYW1lIjogInByb2R1Y3Q1IiwKICAicHJpY2UiOiA0NQp9',
        headers: null,
        originalHeaders: null,
      })
    );
  });

  it.each([
    {
      type: 'key',
      event: (() => {
        const event = structuredClone(jsonTestEvent);
        event.records['mytopic-0'][0].key =
          'eyJpZCI6NDIsIm5hbWUiOiJpbnZhbGlkUHJvZHVjdCIsInByaWNlIjotMTAwfQ==';
        return event;
      })(),
    },
    {
      type: 'value',
      event: (() => {
        const event = structuredClone(jsonTestEvent);
        event.records['mytopic-0'][0].value =
          'eyJpZCI6NDIsIm5hbWUiOiJpbnZhbGlkUHJvZHVjdCIsInByaWNlIjotMTAwfQ==';
        return event;
      })(),
    },
  ])(
    'throws when parser schema validation fails for $type',
    async ({ event }) => {
      // Prepare
      const handler = kafkaConsumer(
        async (event) => {
          const results = [];
          for (const record of event.records) {
            try {
              const { value, key } = record;
              results.push([value, key]);
            } catch (error) {
              return error;
            }
          }
          return results;
        },
        {
          value: {
            type: SchemaType.JSON,
            parserSchema: z.object({
              id: z.number(),
              name: z.string(),
              price: z.number().positive({
                message: "Price can't be negative",
              }),
            }),
          },
          key: {
            type: SchemaType.JSON,
            parserSchema: z.string(),
          },
        }
      );

      // Act & Assess
      const result = await handler(event, context);

      expect(result).toEqual(
        expect.objectContaining({
          message: expect.stringContaining('Schema validation failed'),
          name: 'KafkaConsumerParserError',
          cause: expect.arrayContaining([
            expect.objectContaining({
              code: expect.any(String),
              message: expect.any(String),
            }),
          ]),
        })
      );
    }
  );

  it('throws when non MSK event passed kafka consumer', async () => {
    // Prepare
    const event = {} as unknown as MSKEvent;
    const handler = kafkaConsumer(async (event) => event, {
      value: { type: 'json' },
    });

    // Act & Assess
    await expect(handler(event, context)).rejects.toThrow(
      'Event is not a valid MSKEvent. Expected an object with a "records" property.'
    );
  });

  it.each([
    {
      type: 'key parserSchema but no value parserSchema',
      config: {
        key: {
          type: SchemaType.JSON,
          parserSchema: z.string(),
        },
        value: { type: SchemaType.JSON },
      },
    },
    {
      type: 'value parserSchema but no key parserSchema',
      config: {
        key: { type: SchemaType.JSON },
        value: {
          type: SchemaType.JSON,
          parserSchema: z.object({
            id: z.number(),
            name: z.string(),
            price: z.number().positive({
              message: "Price can't be negative",
            }),
          }),
        },
      },
    },
  ])('deserializes with $type', async ({ config }) => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].key = 'cmVjb3JkS2V5';
    event.records['mytopic-0'][0].value =
      'ewogICJpZCI6IDEyMzQ1LAogICJuYW1lIjogInByb2R1Y3Q1IiwKICAicHJpY2UiOiA0NQp9';
    event.records['mytopic-0'][0].headers = null;
    const handler = kafkaConsumer(async (event) => event, config);

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 'recordKey',
        value: { id: 12345, name: 'product5', price: 45 },
        originalKey: 'cmVjb3JkS2V5',
        originalValue:
          'ewogICJpZCI6IDEyMzQ1LAogICJuYW1lIjogInByb2R1Y3Q1IiwKICAicHJpY2UiOiA0NQp9',
        headers: null,
        originalHeaders: null,
      })
    );
  });

  it.each([
    {
      type: 'undefined',
      keyValue: undefined,
    },
    {
      type: 'empty string',
      keyValue: '',
    },
  ])('handles empty keys gracefully $type', async ({ keyValue }) => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].key = keyValue;
    const handler = kafkaConsumer(async (event) => event, {
      value: { type: 'json' },
      key: { type: 'json' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0].key).toBeUndefined();
  });

  it('handles null keys gracefully', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].key = null;
    const handler = kafkaConsumer(async (event) => event, {
      value: { type: 'json' },
      key: { type: 'json' },
    });

    // Act
    const result = (await handler(event, context)) as ConsumerRecords;

    // Assess
    expect(result.records[0].key).toBeNull();
  });

  it('defaults to primitive types when no SchemaConfig is provided', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(async (event) => event);

    // Act
    const result = (await handler(event, context)) as ConsumerRecords<
      unknown,
      unknown
    >;

    // Assess
    expect(result.records[0]).toEqual(
      expect.objectContaining({
        key: 'recordKey',
        value: JSON.stringify(
          { id: 12345, name: 'product5', price: 45 },
          null,
          2
        ),
        headers: [
          {
            headerKey: 'headerValue',
          },
        ],
      })
    );
  });

  it('handles protobuf messages with delimiters', async () => {
    // Prepare
    const event = structuredClone(protobufTestEvent);
    event.records['mytopic-0'][0].value = 'COkHEgZMYXB0b3AZUrgehes/j0A=';
    event.records['mytopic-0'][0].valueSchemaMetadata.schemaId = undefined;
    event.records['mytopic-0'][1].value = 'AAjpBxIGTGFwdG9wGVK4HoXrP49A';
    event.records['mytopic-0'][1].valueSchemaMetadata.schemaId =
      '1111111111111111';
    event.records['mytopic-0'][2].value = 'BAIACOkHEgZMYXB0b3AZUrgehes/j0A=';
    event.records['mytopic-0'][2].valueSchemaMetadata.schemaId = '1';

    const handler = kafkaConsumer(
      async (event) => {
        const results = [];
        for (const record of event.records) {
          try {
            const { value } = record;
            results.push(value);
          } catch (error) {
            results.push(error);
          }
        }
        return results;
      },
      {
        value: {
          type: SchemaType.PROTOBUF,
          schema: ProductProto,
        },
      }
    );

    // Act
    const result = (await handler(event, context)) as
      | (typeof ProductProto)[]
      | Error[];

    // Assess
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ id: 1001, name: 'Laptop', price: 999.99 });
    expect(result[1]).toEqual({ id: 1001, name: 'Laptop', price: 999.99 });
    expect(result[2]).toEqual({ id: 1001, name: 'Laptop', price: 999.99 });
  });

  it('handles complex protobuf messages from Confluent Schema Registry', async () => {
    // Prepare
    const event = structuredClone(protobufComplexConfluent);
    const handler = kafkaConsumer(
      async (event) => {
        const results = [];
        for (const record of event.records) {
          try {
            const { value } = record;
            results.push(value);
          } catch (error) {
            results.push(error);
          }
        }
        return results;
      },
      {
        value: {
          type: SchemaType.PROTOBUF,
          schema: com.example.protobuf.UserProfile,
          parserSchema: z.object({
            userId: z.string(),
            name: z.string(),
            email: z.string(),
            address: z.object({
              city: z.string(),
              street: z.string(),
              zip: z.string(),
            }),
            age: z.number().int().min(1),
            isActive: z.boolean(),
            preferences: z.object({
              theme: z.string().optional(),
            }),
            signupDate: z.string(),
            tags: z.array(z.string()),
          }),
        },
      }
    );

    // Act
    const result = (await handler(event, context)) as
      | (typeof com.example.protobuf.UserProfile)[]
      | Error[];

    // Assess
    const profile = {
      name: 'Bob',
      email: 'bob@example.com',
      age: 28,
      isActive: true,
      signupDate: '2024-02-02',
      tags: ['tag1', 'tag2'],
      preferences: { theme: 'light' },
      address: { street: '123 Ave', city: 'Seattle', zip: '98101' },
    };
    expect(result).toEqual(
      [
        'a8e40971-1552-420d-a7c9-b8982325702d',
        '4dcfc61b-3993-49c3-a04f-8a6c7aaf7881',
        '2a861628-0800-4b76-bd3f-6ecba7cd286c',
        '71320c73-ec57-446e-bd5b-9252d6943182',
      ].map((userId) => ({ userId, ...profile }))
    );
  });

  it('handles complex protobuf messages from Glue Schema Registry', async () => {
    // Prepare
    const event = structuredClone(protobufComplexGlue);
    const handler = kafkaConsumer(
      async (event) => {
        const results = [];
        for (const record of event.records) {
          try {
            const { value } = record;
            results.push(value);
          } catch (error) {
            results.push(error);
          }
        }
        return results;
      },
      {
        value: {
          type: SchemaType.PROTOBUF,
          schema: com.example.protobuf.UserProfile,
          parserSchema: z.object({
            userId: z.string(),
            address: z.object({
              city: z.string(),
              street: z.string(),
              zip: z.string(),
            }),
            age: z.number().int().min(1),
            isActive: z.boolean(),
            preferences: z.object({
              theme: z.string().optional(),
            }),
            signupDate: z.string(),
            tags: z.array(z.string()),
          }),
        },
      }
    );

    // Act
    const result = (await handler(event, context)) as
      | (typeof com.example.protobuf.UserProfile)[]
      | Error[];

    // Assess
    expect(result).toHaveLength(1);
    expect(result[0]).not.toStrictEqual(
      expect.objectContaining({
        message: expect.stringContaining(
          'Failed to deserialize Protobuf message'
        ),
      })
    );
  });

  it('handles tombstone events with null as message value', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].value = null;

    const handler = kafkaConsumer<string, unknown>(
      async (event) => {
        const firstRecord = event.records[0];
        if (firstRecord) {
          return firstRecord.value;
        }
        return undefined;
      },
      {
        value: {
          type: SchemaType.JSON,
        },
      }
    );

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toBeNull();
  });

  it('handles tombstone events without a message value', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    delete event.records['mytopic-0'][0].value;

    const handler = kafkaConsumer<string, unknown>(
      async (event) => {
        const firstRecord = event.records[0];
        if (firstRecord) {
          return firstRecord.value;
        }
        return undefined;
      },
      {
        value: {
          type: SchemaType.JSON,
        },
      }
    );

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toBeUndefined();
  });

  it('returns the same value on repeated reads', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(
      async (event) => {
        const record = event.records[0];
        return { first: record.value, second: record.value };
      },
      { value: { type: SchemaType.JSON } }
    );

    // Act
    const { first, second } = (await handler(event, context)) as {
      first: unknown;
      second: unknown;
    };

    // Assess
    expect(first).toBe(second);
  });

  it('keeps changes made to the value visible on later reads', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(
      async (event) => {
        const record = event.records[0] as { value: Record<string, unknown> };
        record.value.enriched = true;
        return record.value.enriched;
      },
      { value: { type: SchemaType.JSON } }
    );

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toBe(true);
  });

  it('returns the same headers on repeated reads', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(async (event) => {
      const record = event.records[0];
      return { first: record.headers, second: record.headers };
    });

    // Act
    const { first, second } = (await handler(event, context)) as {
      first: unknown;
      second: unknown;
    };

    // Assess
    expect(first).toBe(second);
  });

  it('throws on every read when the value cannot be deserialized', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].value = 'not-valid-base64!!!';
    const handler = kafkaConsumer(
      async (event) => {
        const record = event.records[0];
        const errors: unknown[] = [];
        try {
          void record.value;
        } catch (error) {
          errors.push(error);
        }
        try {
          void record.value;
        } catch (error) {
          errors.push(error);
        }
        return errors;
      },
      { value: { type: SchemaType.JSON } }
    );

    // Act
    const result = (await handler(event, context)) as unknown[];

    // Assess
    expect(result).toEqual([
      expect.any(KafkaConsumerDeserializationError),
      expect.any(KafkaConsumerDeserializationError),
    ]);
  });

  it('throws a KafkaConsumerDeserializationError when the value is not valid base64', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].value = 'not-valid-base64!!!';
    const handler = kafkaConsumer(async (event) => event.records[0].value, {
      value: { type: SchemaType.JSON },
    });

    // Act & Assess
    await expect(handler(event, context)).rejects.toEqual(
      expect.objectContaining({
        name: 'KafkaConsumerDeserializationError',
        message:
          'Failed to deserialize message: the payload is not valid base64',
        cause: expect.any(TypeError),
      })
    );
  });

  it('returns null headers when the record has no headers property', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    delete event.records['mytopic-0'][0].headers;
    const handler = kafkaConsumer(async (event) => ({
      headers: event.records[0].headers,
      originalHeaders: event.records[0].originalHeaders,
    }));

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toEqual({ headers: null, originalHeaders: undefined });
  });

  it.each([
    { field: 'value', dataFormat: 'AVRO' },
    { field: 'key', dataFormat: 'PROTOBUF' },
  ])(
    'throws when the $field data format does not match the configured schema type',
    async ({ field, dataFormat }) => {
      // Prepare
      const event = structuredClone(jsonTestEvent);
      event.records['mytopic-0'][0][
        field === 'value' ? 'valueSchemaMetadata' : 'keySchemaMetadata'
      ] = { dataFormat };
      const handler = kafkaConsumer(
        async (event) =>
          field === 'value' ? event.records[0].value : event.records[0].key,
        {
          value: { type: SchemaType.JSON },
          key: { type: SchemaType.JSON },
        }
      );

      // Act & Assess
      await expect(handler(event, context)).rejects.toEqual(
        expect.objectContaining({
          name: 'KafkaConsumerDeserializationFormatMismatchError',
          message: `Expected the record data format to be JSON, but the record reports ${dataFormat}`,
        })
      );
    }
  );

  it('throws a KafkaConsumerDeserializationError subclass when the data format does not match', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].valueSchemaMetadata = {
      dataFormat: 'PROTOBUF',
    };
    const handler = kafkaConsumer(async (event) => event.records[0].value, {
      value: { type: SchemaType.JSON },
    });

    // Act & Assess
    await expect(handler(event, context)).rejects.toThrow(
      KafkaConsumerDeserializationFormatMismatchError
    );
  });

  it('deserializes the value when the data format matches the configured schema type', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    event.records['mytopic-0'][0].valueSchemaMetadata = {
      dataFormat: 'JSON',
    };
    const handler = kafkaConsumer(async (event) => event.records[0].value, {
      value: { type: SchemaType.JSON },
    });

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toEqual({ id: 12345, name: 'product5', price: 45 });
  });

  it('throws a KafkaConsumerParserError when the parser schema validates asynchronously', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(async (event) => event.records[0].value, {
      value: {
        type: SchemaType.JSON,
        parserSchema: {
          '~standard': {
            version: 1,
            vendor: 'test',
            validate: async (value: unknown) => ({ value }),
          },
        },
      },
    });

    // Act & Assess
    await expect(handler(event, context)).rejects.toEqual(
      expect.objectContaining({
        name: 'KafkaConsumerParserError',
        message: 'Schema parsing supports only synchronous validation',
      })
    );
  });

  it('throws when a topic of the event does not map to an array of records', async () => {
    // Prepare
    const event = {
      ...jsonTestEvent,
      records: { 'mytopic-0': [], 'mytopic-1': { offset: 1 } },
    } as unknown as MSKEvent;
    const handler = kafkaConsumer(async (event) => event.records);

    // Act & Assess
    await expect(handler(event, context)).rejects.toThrow(
      'Event is not a valid MSKEvent. Expected an object with a "records" property.'
    );
  });

  it('passes an empty record list to the handler when the event has no topics', async () => {
    // Prepare
    const event = { ...jsonTestEvent, records: {} } as MSKEvent;
    const handler = kafkaConsumer(async (event) => event.records);

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toEqual([]);
  });

  it('passes the records of every topic and partition to the handler in order', async () => {
    // Prepare
    const [record] = jsonTestEvent.records['mytopic-0'];
    const event = {
      ...jsonTestEvent,
      records: {
        'orders-0': [
          { ...record, topic: 'orders', partition: 0, offset: 1 },
          { ...record, topic: 'orders', partition: 0, offset: 2 },
        ],
        'orders-1': [{ ...record, topic: 'orders', partition: 1, offset: 1 }],
        'payments-0': [
          { ...record, topic: 'payments', partition: 0, offset: 1 },
        ],
      },
    } as MSKEvent;
    const handler = kafkaConsumer(async (event) =>
      event.records.map(({ topic, partition, offset }) => ({
        topic,
        partition,
        offset,
      }))
    );

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toEqual([
      { topic: 'orders', partition: 0, offset: 1 },
      { topic: 'orders', partition: 0, offset: 2 },
      { topic: 'orders', partition: 1, offset: 1 },
      { topic: 'payments', partition: 0, offset: 1 },
    ]);
  });

  it('calls the handler without loading a deserializer when the event has no records', async () => {
    // Prepare
    const event = {
      ...jsonTestEvent,
      records: { 'mytopic-0': [] },
    } as MSKEvent;
    const handler = kafkaConsumer(
      async (event, context) => ({ event, context }),
      {
        // @ts-expect-error - an unsupported type throws if a deserializer is requested
        value: { type: 'xml' },
      }
    );

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toEqual({ event: { ...event, records: [] }, context });
  });

  it('passes the other event fields and the context to the handler', async () => {
    // Prepare
    const event = structuredClone(jsonTestEvent);
    const handler = kafkaConsumer(async (event, context) => ({
      event,
      context,
    }));

    // Act
    const result = await handler(event, context);

    // Assess
    expect(result).toEqual({
      event: { ...event, records: expect.any(Array) },
      context,
    });
  });
});
