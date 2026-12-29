import assert from 'node:assert';
import { describe, expect, it } from 'vitest';
import { isRecord } from '../../src/typeUtils.js';
import {
  UnmarshallDynamoDBAttributeError,
  unmarshallDynamoDB,
} from '../../src/unmarshallDynamoDB.js';

describe('Function: unmarshallDynamoDB', () => {
  it('unmarshalls a DynamoDB string attribute', () => {
    // Prepare
    const value = { Message: { S: 'test string' } };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Message: 'test string' });
  });

  it('unmarshalls a DynamoDB number attribute', () => {
    // Prepare
    const value = { Id: { N: '123' } };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Id: 123 });
  });

  it('unmarshalls a DynamoDB boolean attribute', () => {
    // Prepare
    const value = { Message: { BOOL: true } };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Message: true });
  });

  it('unmarshalls a DynamoDB null attribute', () => {
    // Prepare
    const value = { Message: { NULL: true } };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Message: null });
  });

  it('unmarshalls a DynamoDB list attribute', () => {
    // Prepare
    const value = {
      Messages: {
        L: [{ S: 'string' }, { N: '123' }, { BOOL: true }, { NULL: true }],
      },
    };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Messages: ['string', 123, true, null] });
  });

  it('unmarshalls a DynamoDB map attribute', () => {
    // Prepare
    const value = {
      Settings: {
        M: {
          string: { S: 'test' },
          number: { N: '123' },
          boolean: { BOOL: true },
          null: { NULL: true },
        },
      },
    };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({
      Settings: {
        string: 'test',
        number: 123,
        boolean: true,
        null: null,
      },
    });
  });

  it('unmarshalls a DynamoDB string set attribute', () => {
    // Prepare
    const value = { Messages: { SS: ['a', 'b', 'c'] } };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Messages: new Set(['a', 'b', 'c']) });
  });

  it('unmarshalls a DynamoDB number set attribute', () => {
    // Prepare
    const value = { Ids: { NS: ['1', '2', '3'] } };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Ids: new Set([1, 2, 3]) });
  });

  it('unmarshalls nested DynamoDB structures', () => {
    // Prepare
    const value = {
      Messages: {
        M: {
          nested: {
            M: {
              list: {
                L: [
                  { S: 'string' },
                  {
                    M: {
                      key: { S: 'value' },
                    },
                  },
                ],
              },
            },
          },
        },
      },
    };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({
      Messages: {
        nested: {
          list: ['string', { key: 'value' }],
        },
      },
    });
  });

  it('unmarshalls a DynamoDB binary attribute', () => {
    // Prepare
    const value = {
      Data: {
        B: new Uint8Array(
          Buffer.from('dGhpcyB0ZXh0IGlzIGJhc2U2NC1lbmNvZGVk', 'base64')
        ),
      },
    };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Data: expect.any(Uint8Array) });
  });

  it('unmarshalls a DynamoDB binary set attribute', () => {
    // Prepare
    const value = {
      Data: {
        BS: [
          new Uint8Array(
            Buffer.from('dGhpcyB0ZXh0IGlzIGJhc2U2NC1lbmNvZGVk', 'base64')
          ),
          new Uint8Array(
            Buffer.from('dGhpcyB0ZXh0IGlzIGJhc2U2NC1lbmNvZGVk', 'base64')
          ),
        ],
      },
    };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Data: expect.any(Set) });
  });

  it('throws if an unsupported type is passed', () => {
    // Prepare
    const value = { Message: { NNN: '123' } };

    // Act & Assess
    // @ts-expect-error - Intentionally invalid value
    expect(() => unmarshallDynamoDB(value)).toThrow(
      UnmarshallDynamoDBAttributeError
    );
  });

  it('unmarshalls a DynamoDB large number attribute to BigInt', () => {
    // Prepare
    const value = { Balance: { N: '9007199254740992' } }; // Number.MAX_SAFE_INTEGER + 1

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Balance: BigInt('9007199254740992') });
  });

  it('unmarshalls a DynamoDB negative large number attribute to BigInt', () => {
    // Prepare
    const value = { Balance: { N: '-9007199254740992' } }; // Number.MIN_SAFE_INTEGER - 1

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    expect(result).toStrictEqual({ Balance: BigInt('-9007199254740992') });
  });

  it('throws when trying to convert an invalid number string to BigInt', () => {
    // Prepare
    const value = { Balance: { N: '9007199254740992.5' } }; // Invalid BigInt string (decimals not allowed)

    // Act & Assess
    expect(() => unmarshallDynamoDB(value)).toThrow(
      new UnmarshallDynamoDBAttributeError(
        "9007199254740992.5 can't be converted to BigInt"
      )
    );
  });

  it('throws when no data is found', () => {
    // Prepare
    const value = undefined;

    // Act & Assess
    // @ts-expect-error - Intentionally invalid value
    expect(() => unmarshallDynamoDB(value)).toThrow(
      UnmarshallDynamoDBAttributeError
    );
  });

  it('unmarshalls a top-level attribute named __proto__ as an own property', () => {
    // Prepare
    const value = Object.fromEntries([['__proto__', { S: 'test string' }]]);

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    assert(isRecord(result));
    expect(Object.hasOwn(result, '__proto__')).toBe(true);
    expect(result).toStrictEqual(
      Object.fromEntries([['__proto__', 'test string']])
    );
  });

  it('unmarshalls an attribute named __proto__ inside a map as an own property', () => {
    // Prepare
    const value = {
      Message: {
        M: Object.fromEntries([
          ['__proto__', { M: { nested: { S: 'test' } } }],
        ]),
      },
    };

    // Act
    const result = unmarshallDynamoDB(value);

    // Assess
    assert(isRecord(result));
    assert(isRecord(result.Message));
    expect(Object.hasOwn(result.Message, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(result.Message)).toBe(Object.prototype);
  });
});
