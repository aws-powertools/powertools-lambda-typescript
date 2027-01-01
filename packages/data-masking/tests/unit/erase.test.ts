import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DataMaskingConfigurationError,
  DataMaskingFieldNotFoundError,
  DataMaskingUnsupportedTypeError,
} from '../../src/errors.js';
import { DataMasking } from '../../src/index.js';
import type { EraseOptions, MaskingRule } from '../../src/types.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('DataMasking.erase()', () => {
  const masker = new DataMasking();

  it('masks specified nested fields with default mask value', () => {
    // Prepare
    const data = {
      name: 'Jane',
      customer: { ssn: '123-45-6789', city: 'Anytown' },
    };

    // Act
    const result = masker.erase(data, {
      fields: ['customer.ssn'],
    });

    // Assess
    expect(result.customer.ssn).toBe('*****');
    expect(result.customer.city).toBe('Anytown');
    expect(result.name).toBe('Jane');
  });

  it('masks multiple fields', () => {
    // Prepare
    const data = { email: 'j@example.com', phone: '555-1234', name: 'Jane' };

    // Act
    const result = masker.erase(data, {
      fields: ['email', 'phone'],
    });

    // Assess
    expect(result.email).toBe('*****');
    expect(result.phone).toBe('*****');
    expect(result.name).toBe('Jane');
  });

  it('masks wildcard array paths', () => {
    // Prepare
    const data = {
      orders: [
        { id: 1, payment: '4111-1111' },
        { id: 2, payment: '5500-0000' },
      ],
    };

    // Act
    const result = masker.erase(data, {
      fields: ['orders[*].payment'],
    });

    // Assess
    expect(result.orders[0].payment).toBe('*****');
    expect(result.orders[1].payment).toBe('*****');
    expect(result.orders[0].id).toBe(1);
  });

  it('skips array elements where the nested field is missing', () => {
    // Prepare
    const data = {
      items: [
        { id: 1, secret: 'hidden' },
        { id: 2 },
        { id: 3, secret: 'also hidden' },
      ],
    };

    // Act
    const result = masker.erase(data, {
      fields: ['items[*].secret'],
    });

    // Assess
    expect(result.items[0].secret).toBe('*****');
    expect(result.items[1]).toEqual({ id: 2 });
    expect(result.items[2].secret).toBe('*****');
  });

  it('handles wildcard on an empty array', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data: { orders: unknown[] } = { orders: [] };

    // Act
    const result = lenientMasker.erase(data, {
      fields: ['orders[*].payment'],
    });

    // Assess
    expect(result.orders).toEqual([]);
  });

  it('masks a deeply nested field', () => {
    // Prepare
    const data = {
      a: { b: { c: { d: { secret: 'hidden', keep: 'visible' } } } },
    };

    // Act
    const result = masker.erase(data, { fields: ['a.b.c.d.secret'] });

    // Assess
    expect(result.a.b.c.d.secret).toBe('*****');
    expect(result.a.b.c.d.keep).toBe('visible');
  });

  it('returns null/undefined as-is', () => {
    // Act & Assess
    expect(masker.erase(null)).toBeNull();
    expect(masker.erase(undefined)).toBeUndefined();
  });

  it('applies a rule once to a path reached by overlapping field expressions', () => {
    // Prepare
    const data = { a: { b: '123' } };

    // Act
    const result = masker.erase(data, {
      fields: ['a.*', 'a.b'],
      regexPattern: /\d/,
      maskFormat: '#',
    });

    // Assess
    expect(result).toEqual({ a: { b: '###' } });
  });

  it.each([
    { label: 'an empty array', data: { orders: [] } },
    { label: 'an empty object', data: { orders: {} } },
  ])(
    'does not report a wildcard over $label as a missing field',
    ({ data }) => {
      // Act
      const result = masker.erase(data, { fields: ['orders.*.card'] });

      // Assess
      expect(result).toEqual(data);
    }
  );

  it('reports a wildcard whose entries all lack the next segment as missing', () => {
    // Prepare
    const data = { users: { alice: { name: 'Alice' } } };

    // Act & Assess
    expect(() => masker.erase(data, { fields: ['users.*.ssn'] })).toThrow(
      DataMaskingFieldNotFoundError
    );
  });

  it('does not resolve non-index keys on arrays', () => {
    // Prepare
    const data = { items: [1, 2] };

    // Act & Assess
    expect(() => masker.erase(data, { fields: ['items.length'] })).toThrow(
      DataMaskingFieldNotFoundError
    );
  });

  it('masks a field that is present with an undefined value', () => {
    // Prepare
    const data = { ssn: undefined, name: 'Jane' };

    // Act
    const result = masker.erase(data, { fields: ['ssn'] });

    // Assess
    expect(result).toEqual({ ssn: '*****', name: 'Jane' });
  });

  it('throws DataMaskingFieldNotFoundError for missing field when throwOnMissingField is true', () => {
    // Prepare
    const data = { name: 'Jane' };

    // Act & Assess
    expect(() => masker.erase(data, { fields: ['nonexistent'] })).toThrow(
      DataMaskingFieldNotFoundError
    );
  });

  it('skips missing field with a warning when throwOnMissingField is false', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { name: 'Jane' };

    // Act
    const result = lenientMasker.erase(data, { fields: ['nonexistent'] });

    // Assess
    expect(result).toEqual({ name: 'Jane' });
    expect(console.warn).toHaveBeenCalledWith("Field not found: 'nonexistent'");
  });

  it('handles circular references by cloning them via structuredClone', () => {
    // Prepare
    const data: Record<string, unknown> = { name: 'Jane' };
    data.self = data;

    // Act
    const result = masker.erase(data, { fields: ['name'] });

    // Assess
    expect(result.name).toBe('*****');
  });

  it('keeps circular references in the result', () => {
    // Prepare
    const data: Record<string, unknown> = { name: 'Jane' };
    data.self = data;

    // Act
    const result = masker.erase(data, { fields: ['name'] });

    // Assess
    expect(result.self).toBe(result);
    expect(result).not.toBe(data);
  });

  it('masks only the named path when two paths hold the same object', () => {
    // Prepare
    const address = { street: '123 Main St', city: 'Anytown' };
    const data = { billing: address, shipping: address };

    // Act
    const result = masker.erase(data, { fields: ['billing.street'] });

    // Assess
    expect(result).toEqual({
      billing: { street: '*****', city: 'Anytown' },
      shipping: { street: '123 Main St', city: 'Anytown' },
    });
  });

  it('applies the rule of each path when two paths hold the same object', () => {
    // Prepare
    const address = { street: '123 Main St' };
    const data = { addresses: [address, address] };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        'addresses[0].street': { customMask: 'FIRST' },
        'addresses[1].street': { customMask: 'SECOND' },
      },
    });

    // Assess
    expect(result).toEqual({
      addresses: [{ street: 'FIRST' }, { street: 'SECOND' }],
    });
  });

  it('throws DataMaskingUnsupportedTypeError for non-cloneable data', () => {
    // Prepare
    const data = { fn: () => {} };

    // Act & Assess
    expect(() => masker.erase(data, { fields: ['fn'] })).toThrow(
      DataMaskingUnsupportedTypeError
    );
  });

  it('masks all properties of an object with .* wildcard', () => {
    // Prepare
    const data = {
      credentials: { username: 'admin', password: 's3cret', token: 'abc123' },
    };

    // Act
    const result = masker.erase(data, { fields: ['credentials.*'] });

    // Assess
    expect(result.credentials.username).toBe('*****');
    expect(result.credentials.password).toBe('*****');
    expect(result.credentials.token).toBe('*****');
  });

  it('masks nested fields via .* on an intermediate object', () => {
    // Prepare
    const data = {
      users: {
        alice: { ssn: '111', name: 'Alice' },
        bob: { ssn: '222', name: 'Bob' },
      },
    };

    // Act
    const result = masker.erase(data, { fields: ['users.*.ssn'] });

    // Assess
    expect(result.users.alice.ssn).toBe('*****');
    expect(result.users.bob.ssn).toBe('*****');
    expect(result.users.alice.name).toBe('Alice');
    expect(result.users.bob.name).toBe('Bob');
  });

  it('masks an own __proto__ key during .* object wildcard traversal', () => {
    // Prepare
    const data = JSON.parse(
      '{"secrets": {"__proto__": "injected", "safe": "value"}}'
    );

    // Act
    const result = masker.erase(data, { fields: ['secrets.*'] });

    // Assess
    expect(result.secrets.safe).toBe('*****');
    expect(
      Object.getOwnPropertyDescriptor(result.secrets, '__proto__')
    ).toEqual({
      value: '*****',
      writable: true,
      enumerable: true,
      configurable: true,
    });
    expect(Object.getPrototypeOf(result.secrets)).toBe(Object.prototype);
  });

  it('masks an own __proto__ key named as an explicit field', () => {
    // Prepare
    const data = JSON.parse('{"__proto__": "injected", "safe": "value"}');

    // Act
    const result = masker.erase(data, { fields: ['__proto__'] });

    // Assess
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe(
      '*****'
    );
    expect(result.safe).toBe('value');
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it.each([
    { label: 'constructor', field: 'constructor' },
    { label: 'prototype', field: 'prototype' },
  ])('masks an own $label key named as an explicit field', ({ field }) => {
    // Prepare
    const data = JSON.parse(`{"${field}": "secret", "safe": "value"}`);

    // Act
    const result = masker.erase(data, { fields: [field, 'safe'] });

    // Assess
    expect(result[field]).toBe('*****');
    expect(result.safe).toBe('*****');
    expect(Object.prototype.constructor).toBe(Object);
  });

  it('masks through an own __proto__ key without polluting Object.prototype', () => {
    // Prepare
    const data = JSON.parse('{"__proto__": {"polluted": "yes"}}');

    // Act
    const result = masker.erase(data, { fields: ['__proto__.polluted'] });

    // Assess
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toEqual(
      {
        polluted: '*****',
      }
    );
    expect({}).not.toHaveProperty('polluted');
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it('masks own reserved keys reached by a top-level rule', () => {
    // Prepare
    const data = JSON.parse(
      '{"constructor": "secret", "__proto__": "injected", "a": "x"}'
    );

    // Act
    const result = masker.erase(data, { customMask: 'X' });

    // Assess
    expect(result.constructor).toBe('X');
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe(
      'X'
    );
    expect(result.a).toBe('X');
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it('reports an inherited key as a missing field', () => {
    // Prepare
    const data = JSON.parse(
      '{"secrets": {"__proto__": "injected", "safe": "value"}}'
    );

    // Act & Assess
    expect(() => masker.erase(data, { fields: ['constructor'] })).toThrow(
      DataMaskingFieldNotFoundError
    );
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  });

  it('prevents prototype pollution when __proto__ is used as a direct field path', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { safe: 'value' };

    // Act
    const result = lenientMasker.erase(data, {
      fields: ['__proto__', 'constructor', 'safe'],
    });

    // Assess
    expect(result.safe).toBe('*****');
    expect(Object.getPrototypeOf(result)).toEqual(Object.getPrototypeOf({}));
  });

  it('prevents prototype pollution on nested paths like foo.__proto__', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { foo: { bar: 'value' } };

    // Act
    const result = lenientMasker.erase(data, {
      fields: ['foo.__proto__', 'foo.bar'],
    });

    // Assess
    expect(result.foo.bar).toBe('*****');
    expect(Object.getPrototypeOf(result.foo)).toEqual(
      Object.getPrototypeOf({})
    );
  });

  it('skips primitives inside array wildcard paths', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { items: ['a', 'b', 'c'] };

    // Act
    const result = lenientMasker.erase(data, {
      fields: ['items[*].nested'],
    });

    // Assess
    expect(result.items).toEqual(['a', 'b', 'c']);
  });

  it.each([
    { label: 'a number', data: { a: 42 } },
    { label: 'a string', data: { a: 'secret' } },
    { label: 'a boolean', data: { a: true } },
    { label: 'null', data: { a: null } },
  ])('reports a path that runs into $label as a missing field', ({ data }) => {
    // Act & Assess
    expect(() => masker.erase(data, { fields: ['a.b'] })).toThrow(
      new DataMaskingFieldNotFoundError("Field not found: 'a.b'")
    );
  });

  it('warns instead of masking when a path runs into a primitive and throwing is off', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { a: 42 };

    // Act
    const result = lenientMasker.erase(data, { fields: ['a.b'] });

    // Assess
    expect(result).toEqual({ a: 42 });
    expect(console.warn).toHaveBeenCalledWith("Field not found: 'a.b'");
  });
});

describe('DataMasking.erase() - path expressions', () => {
  const masker = new DataMasking();

  it.each([
    { label: 'a bracketed index', field: 'address[0].street' },
    { label: 'a dotted index', field: 'address.0.street' },
  ])('masks the array element named by $label', ({ field }) => {
    // Prepare
    const data = {
      address: [{ street: '123 Any Drive' }, { street: '100 Main Street' }],
    };

    // Act
    const result = masker.erase(data, { fields: [field] });

    // Assess
    expect(result.address[0].street).toBe('*****');
    expect(result.address[1].street).toBe('100 Main Street');
  });

  it.each([
    { label: 'a bracketed index', field: 'cards[11]' },
    { label: 'a dotted index', field: 'cards.11' },
  ])('masks an element past the first ten named by $label', ({ field }) => {
    // Prepare
    const data = {
      cards: Array.from({ length: 12 }, (_, index) => `${index}`),
    };

    // Act
    const result = masker.erase(data, { fields: [field] });

    // Assess
    expect(result.cards[11]).toBe('*****');
    expect(result.cards[1]).toBe('1');
  });

  it('reports an index past the end of the array as a missing field', () => {
    // Prepare
    const data = { items: ['a', 'b'] };

    // Act & Assess
    expect(() => masker.erase(data, { fields: ['items[2]'] })).toThrow(
      new DataMaskingFieldNotFoundError("Field not found: 'items[2]'")
    );
  });

  it('masks a numeric key of an object named by a bracketed index', () => {
    // Prepare
    const data = { versions: { 0: 'first', 1: 'second' } };

    // Act
    const result = masker.erase(data, { fields: ['versions[1]'] });

    // Assess
    expect(result.versions).toEqual({ 0: 'first', 1: '*****' });
  });

  it.each([
    { label: 'a trailing dot', field: 'a.' },
    { label: 'a leading dot', field: '.a' },
    { label: 'an empty segment', field: 'a..b' },
    { label: 'an empty expression', field: '' },
    { label: 'an unclosed bracket', field: 'a[0' },
    { label: 'an empty bracket', field: 'a[]' },
    { label: 'a negative index', field: 'a[-1]' },
    { label: 'a non-numeric index', field: 'a[key]' },
    { label: 'a key after a bracket', field: 'a[*]b' },
  ])('throws for a field expression with $label', ({ field }) => {
    // Act & Assess
    expect(() => masker.erase({ a: 'x' }, { fields: [field] })).toThrow(
      DataMaskingConfigurationError
    );
  });

  it('throws for a malformed masking rule path', () => {
    // Act & Assess
    expect(() =>
      masker.erase(
        { a: 'x' },
        { maskingRules: { 'a..b': { dynamicMask: true } } }
      )
    ).toThrow(DataMaskingConfigurationError);
  });

  it('names the malformed expression in the error message', () => {
    // Act & Assess
    expect(() => masker.erase({ a: 'x' }, { fields: ['a.'] })).toThrow(
      new DataMaskingConfigurationError(
        "Invalid path expression: 'a.'. A path is a list of keys joined by '.', each optionally followed by '[*]' or '[<index>]'"
      )
    );
  });

  it('does not report a field as missing when a listed grandparent matched it', () => {
    // Prepare
    const data = { user: { ssn: '123' } };

    // Act
    const result = masker.erase(data, { fields: ['user', 'user.ssn.last4'] });

    // Assess
    expect(result).toEqual({ user: '*****' });
  });

  it('does not warn for a field a listed ancestor matched when throwing is off', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { user: { name: 'Jane' } };

    // Act
    const result = lenientMasker.erase(data, {
      fields: ['user', 'user.ssn'],
    });

    // Assess
    expect(result).toEqual({ user: '*****' });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('reports a field as missing when the listed ancestor matched nothing either', () => {
    // Prepare
    const data = { user: { name: 'Jane' } };

    // Act & Assess
    expect(() =>
      masker.erase(data, { fields: ['client', 'client.ssn'] })
    ).toThrow(new DataMaskingFieldNotFoundError("Field not found: 'client'"));
  });
});

describe('DataMasking.erase() - custom masking rules', () => {
  const masker = new DataMasking();

  it('applies regex pattern masking', () => {
    // Prepare
    const data = { email: 'jane@example.com' };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        email: {
          regexPattern: /^(.)([^@]*)(@.*)$/,
          maskFormat: '$1****$3',
        },
      },
    });

    // Assess
    expect(result.email).toBe('j****@example.com');
  });

  it('replaces every occurrence of a pattern that lacks the g flag', () => {
    // Prepare
    const data = { card: '1111 2222' };

    // Act
    const result = masker.erase(data, {
      maskingRules: { card: { regexPattern: /\d{4}/, maskFormat: '####' } },
    });

    // Assess
    expect(result.card).toBe('#### ####');
  });

  it('applies the default mask value when a pattern matches nothing', () => {
    // Prepare
    const data = { ssn: '123456789' };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        ssn: { regexPattern: /\d{3}-\d{2}-(\d{4})/, maskFormat: '***-**-$1' },
      },
    });

    // Assess
    expect(result.ssn).toBe('*****');
  });

  it('keeps a match whose replacement equals the original value', () => {
    // Prepare
    const data = { tag: 'abc' };

    // Act
    const result = masker.erase(data, {
      maskingRules: { tag: { regexPattern: /b/, maskFormat: 'b' } },
    });

    // Assess
    expect(result.tag).toBe('abc');
  });

  it('ignores the match state of a reused pattern', () => {
    // Prepare
    const data = { ssn: '123-45-6789' };
    const regexPattern = /\d{3}/g;
    regexPattern.lastIndex = 8;

    // Act
    const first = masker.erase(data, {
      maskingRules: { ssn: { regexPattern, maskFormat: '#' } },
    });
    const second = masker.erase(data, {
      maskingRules: { ssn: { regexPattern, maskFormat: '#' } },
    });

    // Assess
    expect(first.ssn).toBe('#-45-#9');
    expect(second.ssn).toBe('#-45-#9');
    expect(regexPattern.lastIndex).toBe(8);
  });

  it('applies a rule to every element of an array, keeping its structure', () => {
    // Prepare
    const data = { cards: ['4111-1111', '4222-2222'] };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        cards: { regexPattern: /4111-\d{4}/, maskFormat: 'XXXX' },
      },
    });

    // Assess
    expect(result.cards).toEqual(['XXXX', '*****']);
  });

  it('applies a rule to every leaf of a nested object', () => {
    // Prepare
    const data = {
      customer: { ssn: '123-45-6789', orders: [{ card: '4111' }] },
    };

    // Act
    const result = masker.erase(data, {
      maskingRules: { customer: { customMask: 'X' } },
    });

    // Assess
    expect(result).toEqual({ customer: { ssn: 'X', orders: [{ card: 'X' }] } });
  });

  it('masks a leaf that is neither a primitive nor a container', () => {
    // Prepare
    const data = { when: new Date(0) };

    // Act
    const result = masker.erase(data, {
      maskingRules: { when: { customMask: 'X' } },
    });

    // Assess
    expect(result.when).toBe('X');
  });

  it('throws DataMaskingFieldNotFoundError for a rule that matches no field when throwOnMissingField is true', () => {
    // Prepare
    const data = { ssn: '123-45-6789' };

    // Act & Assess
    expect(() =>
      masker.erase(data, { maskingRules: { snn: { dynamicMask: true } } })
    ).toThrow(DataMaskingFieldNotFoundError);
  });

  it('skips a rule that matches no field with a warning when throwOnMissingField is false', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const data = { ssn: '123-45-6789', name: 'Jane' };

    // Act
    const result = lenientMasker.erase(data, {
      maskingRules: {
        snn: { dynamicMask: true },
        name: { customMask: 'XXXX' },
      },
    });

    // Assess
    expect(result).toEqual({ ssn: '123-45-6789', name: 'XXXX' });
    expect(console.warn).toHaveBeenCalledWith("Field not found: 'snn'");
  });

  it.each([
    { order: 'parent first', rules: ['a', 'a.b'] },
    { order: 'child first', rules: ['a.b', 'a'] },
  ])(
    'resolves every rule before masking so key order does not matter ($order)',
    ({ rules }) => {
      // Prepare
      const data = { a: { b: 'x' } };
      const maskingRules = Object.fromEntries(
        rules.map((field) => [field, { customMask: 'M' }])
      );

      // Act
      const result = masker.erase(data, { maskingRules });

      // Assess
      expect(result).toEqual({ a: { b: 'M' } });
    }
  );

  it('does not report a field as missing when a rule covers its parent', () => {
    // Prepare
    const data = { a: { b: 'x' } };

    // Act
    const result = masker.erase(data, {
      fields: ['a.b'],
      maskingRules: { a: { customMask: 'M' } },
    });

    // Assess
    expect(result).toEqual({ a: { b: 'M' } });
  });

  it('lets a rule on a parent see the original values of its children', () => {
    // Prepare
    const data = { cards: ['4111', '4222'] };

    // Act
    const result = masker.erase(data, {
      fields: ['cards[*]'],
      maskingRules: { cards: { dynamicMask: true } },
    });

    // Assess
    expect(result).toEqual({ cards: ['****', '****'] });
  });

  it('applies the first rule given to a path reached by several expressions', () => {
    // Prepare
    const data = { a: { b: '123' } };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        'a.*': { customMask: 'X' },
        'a.b': { dynamicMask: true },
      },
    });

    // Assess
    expect(result).toEqual({ a: { b: 'X' } });
  });

  it('does not report a wildcard over an empty collection as a missing field', () => {
    // Prepare
    const data = { orders: [] };

    // Act
    const result = masker.erase(data, {
      maskingRules: { 'orders[*].card': { dynamicMask: true } },
    });

    // Assess
    expect(result).toEqual({ orders: [] });
  });

  it('passes a present but undefined value through a masking rule', () => {
    // Prepare
    const data = { ssn: undefined, name: 'Jane' };

    // Act
    const result = masker.erase(data, {
      maskingRules: { ssn: { customMask: 'X' }, name: { customMask: 'X' } },
    });

    // Assess
    expect(result).toEqual({ ssn: undefined, name: 'X' });
  });

  it('applies dynamic mask matching original length', () => {
    // Prepare
    const data = { ssn: '123-45-6789' };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        ssn: { dynamicMask: true },
      },
    });

    // Assess
    expect(result.ssn).toBe('***********');
    expect(result.ssn.length).toBe('123-45-6789'.length);
  });

  it('applies custom mask string', () => {
    // Prepare
    const data = { zip: '90210' };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        zip: { customMask: 'XXXXX' },
      },
    });

    // Assess
    expect(result.zip).toBe('XXXXX');
  });

  it('stringifies non-string values before applying a rule', () => {
    // Prepare
    const data: Record<string, unknown> = { age: 30 };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        age: { dynamicMask: true },
      },
    });

    // Assess
    expect(result.age).toBe('**'); // String(30) -> '30' -> '**'
  });

  it('applies default mask when no rule options specified', () => {
    // Prepare
    const data = { secret: 'hidden' };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        secret: {},
      },
    });

    // Assess
    expect(result.secret).toBe('*****');
  });
});

describe('DataMasking.erase() - options validation', () => {
  const masker = new DataMasking();
  const data = { ssn: '123-45-6789' };

  it('throws when fields is an empty array', () => {
    // Act & Assess
    expect(() => masker.erase(data, { fields: [] })).toThrow(
      DataMaskingConfigurationError
    );
  });

  it('throws when maskingRules is an empty object', () => {
    // Act & Assess
    expect(() => masker.erase(data, { maskingRules: {} })).toThrow(
      DataMaskingConfigurationError
    );
  });

  it.each([
    {
      label: 'a top-level rule',
      options: { regexPattern: /\d{3}-\d{2}-\d{4}/y, maskFormat: '***' },
    },
    {
      label: 'a per-field rule',
      options: {
        maskingRules: {
          ssn: { regexPattern: /\d{3}-\d{2}-\d{4}/y, maskFormat: '***' },
        },
      },
    },
  ])('throws for a sticky pattern given as $label', ({ options }) => {
    // Act & Assess
    expect(() => masker.erase(data, options)).toThrow(
      new DataMaskingConfigurationError(
        "Sticky regex patterns are not supported: remove the 'y' flag from /\\d{3}-\\d{2}-\\d{4}/y"
      )
    );
  });

  it.each([
    {
      label: 'a top-level rule',
      options: { fields: ['ssn'], regexPattern: /\d+/ },
    },
    {
      label: 'a per-field rule',
      options: { maskingRules: { ssn: { regexPattern: /\d+/ } } },
    },
  ])(
    'throws for a regex pattern given without a mask format as $label',
    ({ options }) => {
      // Act & Assess
      expect(() =>
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test the runtime validation
        masker.erase(data, options as EraseOptions)
      ).toThrow(
        new DataMaskingConfigurationError(
          'A masking rule with a `regexPattern` requires a string `maskFormat`: add one to the rule for /\\d+/ or remove its pattern'
        )
      );
    }
  );

  it.each([
    {
      label: 'a top-level rule',
      options: { fields: ['ssn'], maskFormat: '***' },
    },
    {
      label: 'a per-field rule',
      options: { maskingRules: { ssn: { maskFormat: '***' } } },
    },
  ])(
    'throws for a mask format given without a regex pattern as $label',
    ({ options }) => {
      // Act & Assess
      expect(() =>
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test the runtime validation
        masker.erase(data, options as EraseOptions)
      ).toThrow(
        new DataMaskingConfigurationError(
          'A masking rule with a `maskFormat` requires a `regexPattern`: add one or remove the format'
        )
      );
    }
  );

  it('throws for a mask format given as a non-string value', () => {
    // Prepare
    const maskFormat: unknown = 42;
    const options: EraseOptions = {
      fields: ['ssn'],
      regexPattern: /\d+/,
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to test the runtime validation
      maskFormat: maskFormat as string,
    };

    // Act & Assess
    expect(() => masker.erase(data, options)).toThrow(
      DataMaskingConfigurationError
    );
  });

  it('reports an empty fields list in the configuration error message', () => {
    // Act & Assess
    expect(() => masker.erase(data, { fields: [] })).toThrow(
      new DataMaskingConfigurationError(
        '`fields` must not be empty: it must name at least one path to mask'
      )
    );
  });

  it('reports an empty masking rule set in the configuration error message', () => {
    // Act & Assess
    expect(() => masker.erase(data, { maskingRules: {} })).toThrow(
      new DataMaskingConfigurationError(
        '`maskingRules` must not be empty: it must name at least one path to mask'
      )
    );
  });
});

describe('DataMasking.erase() - top-level masking rule', () => {
  const masker = new DataMasking();

  it('applies a top-level rule to every listed field', () => {
    // Prepare
    const data = { ssn: '123-45-6789', card: '4111-1111', name: 'Jane' };

    // Act
    const result = masker.erase(data, {
      fields: ['ssn', 'card'],
      dynamicMask: true,
    });

    // Assess
    expect(result.ssn).toBe('***********');
    expect(result.card).toBe('*********');
    expect(result.name).toBe('Jane');
  });

  it('lets per-field maskingRules override the top-level rule', () => {
    // Prepare
    const data = { ssn: '123-45-6789', card: '4111-1111' };

    // Act
    const result = masker.erase(data, {
      fields: ['ssn', 'card'],
      dynamicMask: true,
      maskingRules: {
        card: { customMask: 'XXXX' },
      },
    });

    // ssn falls through to the top-level dynamic mask, card uses its own rule

    // Assess
    expect(result.ssn).toBe('***********');
    expect(result.card).toBe('XXXX');
  });

  it('masks fields named only in maskingRules even without listing them in fields', () => {
    // Prepare
    const data = { ssn: '123-45-6789', card: '4111-1111', name: 'Jane' };

    // Act
    const result = masker.erase(data, {
      fields: ['ssn'],
      dynamicMask: true,
      maskingRules: {
        card: { customMask: 'XXXX' },
      },
    });

    // Assess
    expect(result.ssn).toBe('***********');
    expect(result.card).toBe('XXXX');
    expect(result.name).toBe('Jane');
  });

  it('applies a top-level rule to every leaf when no fields are given', () => {
    // Prepare
    const data = {
      ssn: '123-45-6789',
      customer: { card: '4111', city: 'Anytown' },
    };

    // Act
    const result = masker.erase(data, { dynamicMask: true });

    // Assess
    expect(result.ssn).toBe('***********');
    expect(result.customer.card).toBe('****');
    expect(result.customer.city).toBe('*******');
  });

  it('stringifies non-string leaves when applying a top-level rule to all leaves', () => {
    // Prepare
    const data: Record<string, unknown> = { age: 30, active: true };

    // Act
    const result = masker.erase(data, {
      dynamicMask: true,
    });

    // Assess
    expect(result.age).toBe('**'); // String(30) -> '30' -> '**'
    expect(result.active).toBe('****'); // String(true) -> 'true' -> '****'
  });

  it('applies a top-level rule to array elements element-wise', () => {
    // Prepare
    const data = { cards: ['4111', '5500-0000'] };

    // Act
    const result = masker.erase(data, { dynamicMask: true });

    // Assess
    expect(result.cards).toEqual(['****', '*********']);
  });

  it('masks a top-level scalar payload with a top-level rule', () => {
    // Act
    const result = masker.erase('123-45-6789', { dynamicMask: true });

    // Assess
    expect(result).toBe('***********');
  });

  it('passes null/undefined leaves through unchanged when masking all leaves', () => {
    // Prepare
    const data: Record<string, unknown> = {
      ssn: '123',
      maybe: null,
      missing: undefined,
    };

    // Act
    const result = masker.erase(data, { customMask: 'X' });

    // Assess
    expect(result.ssn).toBe('X');
    expect(result.maybe).toBeNull();
    expect(result.missing).toBeUndefined();
  });

  it('stringifies non-string fields before applying a top-level rule', () => {
    // Prepare
    const data: Record<string, unknown> = { age: 30 };

    // Act
    const result = masker.erase(data, {
      fields: ['age'],
      dynamicMask: true,
    });

    // Assess
    expect(result.age).toBe('**'); // String(30) -> '30' -> '**'
  });

  it('applies a top-level regex rule across listed fields', () => {
    // Prepare
    const data = { primary: 'jane@example.com', backup: 'bob@example.com' };

    // Act
    const result = masker.erase(data, {
      fields: ['primary', 'backup'],
      regexPattern: /^(.)([^@]*)(@.*)$/,
      maskFormat: '$1****$3',
    });

    // Assess
    expect(result.primary).toBe('j****@example.com');
    expect(result.backup).toBe('b****@example.com');
  });

  it('applies a top-level rule to each leaf of a listed container field', () => {
    // Prepare
    const data = { cards: ['4111-1111', '4222-2222'], name: 'Jane' };

    // Act
    const result = masker.erase(data, {
      fields: ['cards'],
      regexPattern: /4111-\d{4}/,
      maskFormat: 'XXXX',
    });

    // Assess
    expect(result.cards).toEqual(['XXXX', '*****']);
    expect(result.name).toBe('Jane');
  });

  it('masks leaves that are neither primitives nor containers', () => {
    // Prepare
    const data = { when: new Date(0), tags: new Set(['a']) };

    // Act
    const result = masker.erase(data, { customMask: 'X' });

    // Assess
    expect(result.when).toBe('X');
    expect(result.tags).toBe('X');
  });

  it('does not mutate the data when a top-level rule masks every leaf', () => {
    // Prepare
    const data = { user: { ssn: '123456' }, cards: ['4111'] };

    // Act
    const result = masker.erase(data, { dynamicMask: true });

    // Assess
    expect(data).toEqual({ user: { ssn: '123456' }, cards: ['4111'] });
    expect(result).toEqual({ user: { ssn: '******' }, cards: ['****'] });
  });

  it('applies a top-level rule to every leaf no masking rule claims when no fields are given', () => {
    // Prepare
    const data = { ssn: '123456', nickname: 'Jane', notes: 'sensitive note' };

    // Act
    const result = masker.erase(data, {
      customMask: 'REDACTED',
      maskingRules: { ssn: { dynamicMask: true } },
    });

    // Assess
    expect(result).toEqual({
      ssn: '******',
      nickname: 'REDACTED',
      notes: 'REDACTED',
    });
  });

  it('masks a scalar payload with a top-level rule alongside a masking rule', () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });

    // Act
    const result = lenientMasker.erase('123456', {
      customMask: 'REDACTED',
      maskingRules: { ssn: { dynamicMask: true } },
    });

    // Assess
    expect(result).toBe('REDACTED');
  });

  it('applies a per-field rule to a path whose parent is listed in fields', () => {
    // Prepare
    const data = { user: { ssn: '123-45-6789', phone: '555-0100' } };

    // Act
    const result = masker.erase(data, {
      fields: ['user'],
      regexPattern: /(\d{3})-(\d{2})-(\d{4})/,
      maskFormat: '$1-**-****',
      maskingRules: { 'user.ssn': { customMask: 'XXXX' } },
    });

    // Assess
    expect(result).toEqual({ user: { ssn: 'XXXX', phone: '*****' } });
  });

  it('applies a per-field rule to a path whose parent carries a rule of its own', () => {
    // Prepare
    const data = { user: { ssn: '123456', phone: '5550100' } };

    // Act
    const result = masker.erase(data, {
      maskingRules: {
        user: { dynamicMask: true },
        'user.ssn': { customMask: 'XXXX' },
      },
    });

    // Assess
    expect(result).toEqual({ user: { ssn: 'XXXX', phone: '*******' } });
  });

  it('applies the most specific rule at every depth of nested rules', () => {
    // Prepare
    const data = { a: { b: { c: 'cc', d: 'dd' }, e: 'ee' }, f: 'ff' };

    // Act
    const result = masker.erase(data, {
      customMask: 'TOP',
      maskingRules: {
        a: { customMask: 'A' },
        'a.b': { customMask: 'B' },
        'a.b.c': { customMask: 'C' },
      },
    });

    // Assess
    expect(result).toEqual({ a: { b: { c: 'C', d: 'B' }, e: 'A' }, f: 'TOP' });
  });

  it('collapses a parent listed without a rule even when a descendant has one', () => {
    // Prepare
    const data = { user: { ssn: '123-45-6789', phone: '555-0100' } };

    // Act
    const result = masker.erase(data, {
      fields: ['user'],
      maskingRules: { 'user.ssn': { customMask: 'XXXX' } },
    });

    // Assess
    expect(result).toEqual({ user: '*****' });
  });

  it('collapses a parent listed without a rule even when a grandchild has one', () => {
    // Prepare
    const data = { user: { name: { first: 'Jane', last: 'Doe' } } };

    // Act
    const result = masker.erase(data, {
      fields: ['user'],
      maskingRules: { 'user.name.first': { customMask: 'XXXX' } },
    });

    // Assess
    expect(result).toEqual({ user: '*****' });
  });

  it.each([
    {
      case: 'fields',
      options: {
        dynamicMask: true as const,
        fields: ['items[*].ssn', 'items[*].card'],
      },
    },
    {
      case: 'masking rules',
      options: {
        dynamicMask: true as const,
        maskingRules: {
          'items[*].ssn': { customMask: '***' },
          'items[*].card': { customMask: '****' },
        },
      },
    },
  ])(
    'masks a long list with a rule and $case about as fast as without a rule',
    ({ options }) => {
      // Prepare
      const data = {
        items: Array.from({ length: 10_000 }, () => ({
          ssn: '123',
          card: '4111',
        })),
      };
      const start = performance.now();
      masker.erase(data, { fields: ['items[*].ssn', 'items[*].card'] });
      const timeWithoutRule = performance.now() - start;

      // Act
      const startWithRule = performance.now();
      const result = masker.erase(data, options);
      const timeWithRule = performance.now() - startWithRule;

      // Assess
      expect(timeWithRule).toBeLessThan(timeWithoutRule * 10);
      expect(result.items).toHaveLength(10_000);
      expect(result.items.at(-1)).toEqual({ ssn: '***', card: '****' });
    }
  );
});

const pathKey = fc.stringMatching(/^[a-z][a-z0-9_]{0,10}$/);

describe('DataMasking.erase() - property tests', () => {
  const masker = new DataMasking();

  it('never mutates the original input', async () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });

    // Act & Assess
    await fc.assert(
      fc.property(
        fc.dictionary(pathKey, fc.jsonValue(), { minKeys: 1 }),
        (data) => {
          const original = structuredClone(data);
          lenientMasker.erase(data, { fields: Object.keys(data) });

          expect(data).toEqual(original);
        }
      )
    );
  });

  it('with no fields returns the default mask, masking arrays element-wise', async () => {
    // Act & Assess
    await fc.assert(
      fc.property(fc.jsonValue(), (data) => {
        if (data === null || data === undefined) return;
        const result = masker.erase(data);

        if (Array.isArray(data)) {
          expect(result).toEqual(data.map(() => '*****'));
        } else {
          expect(result).toBe('*****');
        }
      })
    );
  });

  it('replaces every value under parent.* with the mask', async () => {
    // Act & Assess
    await fc.assert(
      fc.property(
        pathKey,
        fc.dictionary(pathKey, fc.string(), { minKeys: 1 }),
        (parent, nested) => {
          const data = { [parent]: nested };
          const result = masker.erase(data, {
            fields: [`${parent}.*`],
          });

          for (const key of Object.keys(nested)) {
            expect(result[parent][key]).toBe('*****');
          }
        }
      )
    );
  });

  it('masks nested field under each key with parent.*.child', async () => {
    // Act & Assess
    await fc.assert(
      fc.property(
        pathKey,
        pathKey.filter((key) => key !== 'keep'),
        fc.dictionary(
          pathKey,
          fc.record({ secret: fc.string(), keep: fc.string() }),
          { minKeys: 1 }
        ),
        (parent, child, nested) => {
          const inner = Object.fromEntries(
            Object.entries(nested).map(([k, v]) => [
              k,
              { [child]: v.secret, keep: v.keep },
            ])
          );
          const data = { [parent]: inner };
          const result = masker.erase(data, {
            fields: [`${parent}.*.${child}`],
          });

          for (const key of Object.keys(inner)) {
            expect(result[parent][key][child]).toBe('*****');
            expect(result[parent][key].keep).toBe(inner[key].keep);
          }
        }
      )
    );
  });

  it('replaces every element field under parent[*].child with the mask', async () => {
    // Act & Assess
    await fc.assert(
      fc.property(
        pathKey,
        pathKey.filter((key) => key !== 'keep'),
        fc.array(fc.string(), { minLength: 1, maxLength: 10 }),
        (parent, child, values) => {
          const data = {
            [parent]: values.map((v) => ({ [child]: v, keep: 'visible' })),
          };
          const result = masker.erase(data, {
            fields: [`${parent}[*].${child}`],
          });

          for (let i = 0; i < values.length; i++) {
            expect(result[parent][i][child]).toBe('*****');
            expect(result[parent][i].keep).toBe('visible');
          }
        }
      )
    );
  });

  it('[*] skips array elements missing the targeted field', async () => {
    // Act & Assess
    await fc.assert(
      fc.property(
        pathKey,
        pathKey.filter((key) => key !== 'id'),
        fc.array(fc.string(), { minLength: 1, maxLength: 10 }),
        (parent, child, values) => {
          const items: Record<string, unknown>[] = values.map((v, i) =>
            i % 2 === 0 ? { [child]: v, id: i } : { id: i }
          );
          const data = { [parent]: items };
          const result = masker.erase(data, {
            fields: [`${parent}[*].${child}`],
          });

          for (let i = 0; i < items.length; i++) {
            if (i % 2 === 0) {
              expect(result[parent][i][child]).toBe('*****');
            } else {
              expect(result[parent][i][child]).toBeUndefined();
            }
            expect(result[parent][i].id).toBe(i);
          }
        }
      )
    );
  });

  it('replaces every targeted top-level field with the mask', async () => {
    // Act & Assess
    await fc.assert(
      fc.property(
        fc.dictionary(pathKey, fc.string(), { minKeys: 1 }),
        (data) => {
          const fields = Object.keys(data);
          const result = masker.erase(data, { fields });

          for (const field of fields) {
            expect(result[field]).toBe('*****');
          }
        }
      )
    );
  });

  it('masks every value with the rule of the closest matching path', async () => {
    // Prepare
    const lenientMasker = new DataMasking({ throwOnMissingField: false });
    const matches = (expression: string, path: string[]) => {
      const segments = expression.split('.');

      return (
        segments.length === path.length &&
        segments.every((segment, i) => segment === '*' || segment === path[i])
      );
    };
    // Compares every value with every expression, which is slow but simple
    const referenceErase = (data: unknown, options: EraseOptions) => {
      const { fields, maskingRules = {}, ...topLevelRule } = options;
      const hasTopLevelRule = Object.keys(topLevelRule).length > 0;

      const mask = (
        value: unknown,
        path: string[],
        inheritedRule?: MaskingRule
      ): unknown => {
        let rule =
          Object.entries(maskingRules).find(([expression]) =>
            matches(expression, path)
          )?.[1] ?? inheritedRule;
        if (!rule && fields?.some((field) => matches(field, path))) {
          if (!hasTopLevelRule) return '*****';
          rule = topLevelRule;
        }
        if (Array.isArray(value)) {
          return value.map((item, i) => mask(item, [...path, `${i}`], rule));
        }
        if (value !== null && typeof value === 'object') {
          return Object.fromEntries(
            Object.entries(value).map(([key, child]) => [
              key,
              mask(child, [...path, key], rule),
            ])
          );
        }

        return rule ? masker.erase(value, rule) : value;
      };

      return mask(
        data,
        [],
        !fields && hasTopLevelRule ? topLevelRule : undefined
      );
    };

    const key = fc.constantFrom('a', 'b', 'c');
    const { container } = fc.letrec((tie) => ({
      container: fc.oneof(
        fc.array(tie('value'), { maxLength: 3 }),
        fc.dictionary(key, tie('value'))
      ),
      value: fc.oneof(
        { maxDepth: 4 },
        fc.constantFrom('text', 'a1b2', 42, true, null),
        tie('container')
      ),
    }));
    const expression = fc
      .array(fc.oneof(key, fc.constantFrom('*', '0', '1')), {
        minLength: 1,
        maxLength: 4,
      })
      .map((segments) => segments.join('.'));
    const rule = fc.constantFrom<MaskingRule>(
      { customMask: 'custom' },
      { dynamicMask: true },
      { regexPattern: /[a-z]/, maskFormat: '#' }
    );
    const options = fc
      .record({
        topLevelRule: fc.option<MaskingRule, MaskingRule>(rule, { nil: {} }),
        fields: fc.option(
          fc.array(expression, { minLength: 1, maxLength: 3 }),
          {
            nil: undefined,
          }
        ),
        maskingRules: fc.option(
          fc.dictionary(expression, rule, { minKeys: 1, maxKeys: 4 }),
          { nil: undefined }
        ),
      })
      .filter(({ fields, maskingRules }) => !!(fields || maskingRules))
      .map(
        ({ topLevelRule, ...paths }): EraseOptions => ({
          ...topLevelRule,
          ...paths,
        })
      );

    // Act & Assess
    await fc.assert(
      fc.property(container, options, (data, options) => {
        expect(lenientMasker.erase(data, options)).toEqual(
          referenceErase(data, options)
        );
      }),
      { numRuns: 1000 }
    );
  });
});
