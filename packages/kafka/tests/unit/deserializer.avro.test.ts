import { beforeAll, describe, expect, it } from 'vitest';
import { createDeserializer } from '../../src/deserializer/avro.js';
import { KafkaConsumerDeserializationError } from '../../src/errors.js';

describe('Avro Deserializer: ', () => {
  let deserialize: Awaited<ReturnType<typeof createDeserializer>>;
  const productSchema = `{
    "type": "record",
    "name": "Product",
    "fields": [
      { "name": "id", "type": "int" },
      { "name": "name", "type": "string" },
      { "name": "price", "type": "double" }
    ]
  }`;
  const userSchema = `{
    "type": "record",
    "name": "User",
    "fields": [
      { "name": "name", "type": "string" },
      { "name": "email", "type": ["null", "string"], "default": null }
    ]
  }`;

  beforeAll(async () => {
    deserialize = await createDeserializer();
  });

  it('returns avro deserialised value', async () => {
    // Prepare
    const message = '0g8MTGFwdG9wUrgehes/j0A=';
    const schema = `{
      "type": "record",
      "name": "Product",
      "fields": [
        { "name": "id", "type": "int" },
        { "name": "name", "type": "string" },
        { "name": "price", "type": "double" }
      ]
    }`;
    const expected = { id: 1001, name: 'Laptop', price: 999.99 };

    // Act & Assess
    expect(await deserialize(message, schema)).toEqual(expected);
  });

  it('throws when avro deserialiser fails', () => {
    // Prepare
    const message = '0g8MTGFwdG9wUrgehes/j0A=';
    const schema = `{
      "type": "record",
      "name": "Product",
      "fields": [
        { "name": "id", "type": "int" },
        { "name": "name", "type": "string" },
      ]
    }`; // Invalid schema, missing "price" field

    // Act & Assess
    expect(() => deserialize(message, schema)).toThrow(
      new KafkaConsumerDeserializationError(
        'Failed to deserialize Avro message (base64-decoded payload length: 17 bytes): invalid Avro schema'
      )
    );
  });

  it('does not include the payload or schema in deserialization errors', () => {
    // Prepare
    const plainText = 'sensitive-user-data';
    const message = Buffer.from(plainText).toString('base64');
    const schema = '"string"';

    // Act
    let result: unknown;
    try {
      deserialize(message, schema);
    } catch (error) {
      result = error;
    }

    // Assess
    expect(result).toEqual(
      new KafkaConsumerDeserializationError(
        'Failed to deserialize Avro message (base64-decoded payload length: 19 bytes): RangeError: Index out of range'
      )
    );
    expect(result).not.toHaveProperty('cause');
    expect(result).not.toHaveProperty(
      'message',
      expect.stringContaining(message)
    );
    expect(result).not.toHaveProperty(
      'message',
      expect.stringContaining(plainText)
    );
    expect(result).not.toHaveProperty(
      'message',
      expect.stringContaining(schema)
    );
  });

  it('throws when avro deserialiser has not matching schema', () => {
    // Prepare
    const message = '0g8MTGFwdG9wUrgehes/j0A=';
    const schema = `{
      "type": "record",
      "name": "Product",
      "fields": [
        { "name": "productId", "type": "int" },
        { "name": "productName", "type": "string" },
        { "name": "productPrice", "type": "double" },
      ]
    }`; // Valid schema, but does not match the message content

    // Act & Assess
    expect(() => deserialize(message, schema)).toThrow(
      KafkaConsumerDeserializationError
    );
  });

  it('strips the header from a Confluent wire format message', () => {
    // Prepare
    const message = 'AAAAAAHSDwxMYXB0b3BSuB6F6z+PQA==';
    const expected = { id: 1001, name: 'Laptop', price: 999.99 };

    // Act & Assess
    expect(
      deserialize(message, productSchema, { wireFormat: 'confluent' })
    ).toEqual(expected);
  });

  it('does not strip a leading zero byte when no wire format is set', () => {
    // Prepare
    const message = 'AAxMYXB0b3A=';
    const schema = `{
      "type": "record",
      "name": "Product",
      "fields": [
        { "name": "id", "type": "int" },
        { "name": "name", "type": "string" }
      ]
    }`;

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({ id: 0, name: 'Laptop' });
  });

  it.each([
    { description: 'shorter than the header', message: 'AAAAAQ==' },
    { description: 'empty', message: '' },
  ])('throws when the Confluent payload is $description', ({ message }) => {
    // Act & Assess
    expect(() =>
      deserialize(message, productSchema, { wireFormat: 'confluent' })
    ).toThrow(
      new KafkaConsumerDeserializationError(
        'Invalid Confluent wire format: payload must contain a 5-byte header'
      )
    );
  });

  it('returns the raw bytes of a Confluent wire format bytes schema', () => {
    // Prepare
    const message = Buffer.from([0, 0, 0, 0, 1, 0x02, 0x41]).toString('base64');

    // Act & Assess
    expect(
      deserialize(message, '"bytes"', { wireFormat: 'confluent' })
    ).toEqual(Buffer.from([0x02, 0x41]));
  });

  it('returns empty bytes for a header-only Confluent bytes schema payload', () => {
    // Prepare
    const message = Buffer.from([0, 0, 0, 0, 1]).toString('base64');

    // Act & Assess
    expect(
      deserialize(message, '"bytes"', { wireFormat: 'confluent' })
    ).toEqual(Buffer.alloc(0));
  });

  it('keeps the Avro length prefix for a bytes schema when no wire format is set', () => {
    // Prepare
    const message = Buffer.from([0x02, 0x41]).toString('base64');

    // Act & Assess
    expect(deserialize(message, '"bytes"')).toEqual(Buffer.from([0x41]));
  });

  it('decodes a union containing bytes as Avro with Confluent wire format', () => {
    // Prepare
    const message = Buffer.from([
      0, 0, 0, 0, 1, 0x02, 0x04, 0x02, 0x41,
    ]).toString('base64');

    // Act & Assess
    expect(
      deserialize(message, '["null", "bytes"]', { wireFormat: 'confluent' })
    ).toEqual(Buffer.from([0x02, 0x41]));
  });

  it('returns null for a header-only payload when the schema is null', () => {
    // Act & Assess
    expect(
      deserialize('AAAAAAE=', '"null"', { wireFormat: 'confluent' })
    ).toBeNull();
  });

  it('throws when the Confluent magic byte is wrong', () => {
    // Prepare
    const message = 'AQAAAAHSDwxMYXB0b3BSuB6F6z+PQA==';

    // Act & Assess
    expect(() =>
      deserialize(message, productSchema, { wireFormat: 'confluent' })
    ).toThrow(
      new KafkaConsumerDeserializationError(
        'Invalid Confluent wire format: expected magic byte 0x00'
      )
    );
  });

  it('throws when the wire format is not supported', () => {
    // Prepare
    const message = 'AAAAAAHSDwxMYXB0b3BSuB6F6z+PQA==';

    // Act & Assess
    expect(() =>
      // @ts-expect-error - testing unsupported wire format
      deserialize(message, productSchema, { wireFormat: 'glue' })
    ).toThrow(
      new KafkaConsumerDeserializationError(
        'Unsupported Avro wire format: glue'
      )
    );
  });

  it('decodes an optional field to the value of its branch', () => {
    // Prepare
    const message = 'BkJvYgIeYm9iQGV4YW1wbGUuY29t';

    // Act & Assess
    expect(deserialize(message, userSchema)).toEqual({
      name: 'Bob',
      email: 'bob@example.com',
    });
  });

  it('decodes an unset optional field to null', () => {
    // Prepare
    const message = 'BkJvYgA=';

    // Act & Assess
    expect(deserialize(message, userSchema)).toEqual({
      name: 'Bob',
      email: null,
    });
  });

  it('decodes a top-level union to the value of its branch', () => {
    // Prepare
    const message = 'AgpoZWxsbw==';

    // Act & Assess
    expect(deserialize(message, '["null","string"]')).toBe('hello');
  });

  it('decodes the unions nested in an array to the value of their branch', () => {
    // Prepare
    const message = 'BgICYQACAmIA';
    const schema = JSON.stringify({
      type: 'record',
      name: 'Tags',
      fields: [
        { name: 'tags', type: { type: 'array', items: ['null', 'string'] } },
      ],
    });

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({
      tags: ['a', null, 'b'],
    });
  });

  it('decodes the unions nested in a map to the value of their branch', () => {
    // Prepare
    const message = 'Aghvbmx5Ag4A';
    const schema = JSON.stringify({
      type: 'record',
      name: 'Meta',
      fields: [
        { name: 'meta', type: { type: 'map', values: ['null', 'int'] } },
      ],
    });

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({ meta: { only: 7 } });
  });

  it('decodes a union of a named type to the value of its branch', () => {
    // Prepare
    const message = 'Ag5TZWF0dGxlAgo5ODEwMQ==';
    const schema = JSON.stringify([
      'null',
      {
        type: 'record',
        name: 'com.example.Address',
        fields: [
          { name: 'city', type: 'string' },
          { name: 'zip', type: ['null', 'string'] },
        ],
      },
    ]);

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({
      city: 'Seattle',
      zip: '98101',
    });
  });

  it('decodes a union of an enum to the symbol of its branch', () => {
    // Prepare
    const message = 'AgI=';
    const schema = JSON.stringify([
      'null',
      { type: 'enum', name: 'Color', symbols: ['RED', 'GREEN'] },
    ]);

    // Act & Assess
    expect(deserialize(message, schema)).toBe('GREEN');
  });

  it('decodes the unions nested in an array nested in a union', () => {
    // Prepare
    const message = 'AgQCAgZBLTEAAA==';
    const schema = JSON.stringify({
      type: 'record',
      name: 'Order',
      fields: [
        {
          name: 'items',
          type: [
            'null',
            {
              type: 'array',
              items: [
                'null',
                {
                  type: 'record',
                  name: 'Item',
                  fields: [{ name: 'sku', type: ['null', 'string'] }],
                },
              ],
            },
          ],
        },
      ],
    });

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({
      items: [{ sku: 'A-1' }, null],
    });
  });

  it('keeps a record with a single field named after a type', () => {
    // Prepare
    const message = 'Fm5vdC1hLXVuaW9u';
    const schema = JSON.stringify({
      type: 'record',
      name: 'Wrapper',
      fields: [{ name: 'string', type: 'string' }],
    });

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({ string: 'not-a-union' });
  });

  it('keeps a map with a single key named after a type', () => {
    // Prepare
    const message = 'AgxzdHJpbmcWbm90LWEtdW5pb24A';
    const schema = JSON.stringify({ type: 'map', values: 'string' });

    // Act & Assess
    expect(deserialize(message, schema)).toEqual({ string: 'not-a-union' });
  });

  it('parses a schema once per schema string', () => {
    // Prepare
    const message = '0g8MTGFwdG9wUrgehes/j0A=';

    // Act
    const first = deserialize(message, productSchema);
    const second = deserialize(message, productSchema);

    // Assess
    expect(Object.getPrototypeOf(first)).toBe(Object.getPrototypeOf(second));
  });

  it('throws on every attempt to deserialize with an invalid schema', () => {
    // Prepare
    const message = '0g8MTGFwdG9wUrgehes/j0A=';
    const schema = '{ "type": "record" }';

    // Act & Assess
    expect(() => deserialize(message, schema)).toThrow(
      KafkaConsumerDeserializationError
    );
    expect(() => deserialize(message, schema)).toThrow(
      KafkaConsumerDeserializationError
    );
  });

  it('returns the same deserializer on repeated calls', async () => {
    // Prepare & Act
    const first = await createDeserializer();
    const second = await createDeserializer();

    // Assess
    expect(first).toBe(second);
  });
});
