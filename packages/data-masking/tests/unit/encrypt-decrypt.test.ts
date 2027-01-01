import assert from 'node:assert';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DataMaskingConfigurationError,
  DataMaskingEncryptionError,
  DataMaskingFieldNotFoundError,
  DataMaskingUnsupportedTypeError,
} from '../../src/errors.js';
import { DataMasking } from '../../src/index.js';
import type { EncryptionProvider } from '../../src/types.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const createMockProvider = (): EncryptionProvider => ({
  encrypt: vi.fn(async (data: string) => `ENC:${data}`),
  decrypt: vi.fn(async (data: string) => data.replace('ENC:', '')),
});

describe('DataMasking.encrypt()', () => {
  it('encrypts specified fields in place', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = {
      name: 'Jane',
      customer: { ssn: '123-45-6789', city: 'Anytown' },
    };

    // Act
    const result = await masker.encrypt(data, {
      fields: ['customer.ssn'],
    });

    // Assess
    expect(result).toEqual({
      name: 'Jane',
      customer: { ssn: 'ENC:"123-45-6789"', city: 'Anytown' },
    });
  });

  it('encrypts only the named path when two paths hold the same object', async () => {
    // Prepare
    const masker = new DataMasking({ provider: createMockProvider() });
    const address = { street: '123 Main St', city: 'Anytown' };
    const data = { billing: address, shipping: address };
    const fields = ['billing.street'];

    // Act
    const encrypted = await masker.encrypt(data, { fields });
    const decrypted = await masker.decrypt(
      JSON.parse(JSON.stringify(encrypted)),
      { fields }
    );

    // Assess
    expect(encrypted).toEqual({
      billing: { street: 'ENC:"123 Main St"', city: 'Anytown' },
      shipping: { street: '123 Main St', city: 'Anytown' },
    });
    expect(decrypted).toEqual(data);
  });

  it('passes encryption context to provider', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    await masker.encrypt(
      { secret: 'val' },
      {
        fields: ['secret'],
        context: { tenantId: 'acme' },
      }
    );

    // Assess
    expect(provider.encrypt).toHaveBeenCalledWith(
      '"val"',
      { tenantId: 'acme' },
      undefined
    );
  });

  it('encrypts nested and array fields', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = {
      orders: [
        { id: 1, card: '4111' },
        { id: 2, card: '5500' },
      ],
    };

    // Act
    const result = await masker.encrypt(data, {
      fields: ['orders[*].card'],
    });

    if (typeof result === 'string') throw new Error('Expected object');

    // Assess
    expect(result.orders[0].card).toBe('ENC:"4111"');
    expect(result.orders[1].card).toBe('ENC:"5500"');
    expect(result.orders[0].id).toBe(1);
  });

  it('prevents prototype pollution when __proto__ is used as a field path', async () => {
    // Prepare
    const provider = createMockProvider();
    const lenientMasker = new DataMasking({
      provider,
      throwOnMissingField: false,
    });
    const data = { safe: 'value' };

    // Act
    const result = await lenientMasker.encrypt(data, {
      fields: ['__proto__', 'safe'],
    });

    if (typeof result === 'string') throw new Error('Expected object');

    // Assess
    expect(result.safe).toBe('ENC:"value"');
    expect(Object.getPrototypeOf(result)).toEqual(Object.getPrototypeOf({}));
  });

  it('throws DataMaskingEncryptionError without provider', async () => {
    // Prepare
    const masker = new DataMasking();

    // Act & Assess
    await expect(masker.encrypt({ a: 1 }, { fields: ['a'] })).rejects.toThrow(
      DataMaskingEncryptionError
    );
  });

  it('throws DataMaskingFieldNotFoundError for missing field when throwOnMissingField is true', async () => {
    // Prepare
    const masker = new DataMasking({ provider: createMockProvider() });
    const data = { ssn: '123' };

    // Act & Assess
    await expect(masker.encrypt(data, { fields: ['snn'] })).rejects.toThrow(
      DataMaskingFieldNotFoundError
    );
  });

  it('resolves every field before calling the provider', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { ssn: '123' };

    // Act & Assess
    await expect(
      masker.encrypt(data, { fields: ['ssn', 'snn'] })
    ).rejects.toThrow(DataMaskingFieldNotFoundError);
    expect(provider.encrypt).not.toHaveBeenCalled();
  });

  it('does not report a wildcard over an empty collection as a missing field', async () => {
    // Prepare
    const masker = new DataMasking({ provider: createMockProvider() });
    const data = { orders: [] };

    // Act
    const result = await masker.encrypt(data, { fields: ['orders[*].card'] });

    // Assess
    expect(result).toEqual({ orders: [] });
  });

  it('leaves a present but undefined value untouched and round-trips it', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { ssn: undefined, name: 'Jane' };

    // Act
    const encrypted = await masker.encrypt(data, { fields: ['ssn', 'name'] });
    const decrypted = await masker.decrypt(encrypted, {
      fields: ['ssn', 'name'],
    });

    // Assess
    expect(encrypted).toEqual({ ssn: undefined, name: 'ENC:"Jane"' });
    expect(decrypted).toEqual({ ssn: undefined, name: 'Jane' });
    expect(provider.encrypt).toHaveBeenCalledTimes(1);
    expect(provider.decrypt).toHaveBeenCalledTimes(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('encrypts only the parent when both a parent and its child are listed', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { a: { b: 'x' } };

    // Act
    const result = await masker.encrypt(data, { fields: ['a', 'a.b'] });

    // Assess
    expect(result).toEqual({ a: 'ENC:{"b":"x"}' });
    expect(provider.encrypt).toHaveBeenCalledTimes(1);
  });

  it('skips missing field with a warning when throwOnMissingField is false', async () => {
    // Prepare
    const lenientMasker = new DataMasking({
      provider: createMockProvider(),
      throwOnMissingField: false,
    });
    const data = { ssn: '123' };

    // Act
    const result = await lenientMasker.encrypt(data, {
      fields: ['snn', 'ssn'],
    });

    // Assess
    expect(result).toEqual({ ssn: 'ENC:"123"' });
    expect(console.warn).toHaveBeenCalledWith("Field not found: 'snn'");
  });

  it('throws when fields is an empty array', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await expect(
      masker.encrypt({ ssn: '123' }, { fields: [] })
    ).rejects.toThrow(DataMaskingConfigurationError);
    expect(provider.encrypt).not.toHaveBeenCalled();
  });

  it('encrypts an own __proto__ key without touching the prototype', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = JSON.parse('{"__proto__": "injected"}');

    // Act
    const result = await masker.encrypt(data, { fields: ['__proto__'] });

    // Assess
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe(
      'ENC:"injected"'
    );
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it('does not mutate original input', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { secret: 'original' };

    // Act
    await masker.encrypt(data, { fields: ['secret'] });

    // Assess
    expect(data.secret).toBe('original');
  });

  it('forwards the provider options to the provider for every field', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    await masker.encrypt(
      { secret: 'val' },
      { fields: ['secret'], providerOptions: { frameLength: 2048 } }
    );

    // Assess
    expect(provider.encrypt).toHaveBeenCalledWith('"val"', undefined, {
      frameLength: 2048,
    });
  });

  it('throws for a malformed path expression', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await expect(
      masker.encrypt({ a: 'val' }, { fields: ['a..b'] })
    ).rejects.toThrow(DataMaskingConfigurationError);
    expect(provider.encrypt).not.toHaveBeenCalled();
  });

  it('does not report a field as missing when a listed ancestor matched it', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { user: { name: 'Jane' } };

    // Act
    const result = await masker.encrypt(data, {
      fields: ['user', 'user.ssn'],
    });

    // Assess
    expect(result).toEqual({ user: 'ENC:{"name":"Jane"}' });
    expect(provider.encrypt).toHaveBeenCalledTimes(1);
  });
});

describe('DataMasking.encrypt() - full payload', () => {
  it('encrypts entire payload when no fields specified', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { name: 'Jane', ssn: '123-45-6789' };

    // Act
    const result = await masker.encrypt(data);

    // Assess
    expect(typeof result).toBe('string');
    expect(result).toBe(`ENC:${JSON.stringify(data)}`);
  });

  it('passes encryption context for full payload', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    await masker.encrypt({ a: 1 }, { context: { env: 'prod' } });

    // Assess
    expect(provider.encrypt).toHaveBeenCalledWith(
      '{"a":1}',
      { env: 'prod' },
      undefined
    );
  });

  it('forwards the provider options for the full payload', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    await masker.encrypt({ a: 1 }, { providerOptions: { frameLength: 1024 } });

    // Assess
    expect(provider.encrypt).toHaveBeenCalledWith('{"a":1}', undefined, {
      frameLength: 1024,
    });
  });
});

describe('DataMasking.decrypt() - full payload', () => {
  it('decrypts opaque string and restores original data', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const original = { name: 'Jane', age: 30 };
    const encrypted = `ENC:${JSON.stringify(original)}`;

    // Act
    const result = await masker.decrypt(encrypted);

    // Assess
    expect(result).toEqual(original);
  });

  it('forwards the provider options for the full payload', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    await masker.decrypt('ENC:{"a":1}', {
      providerOptions: { maxBodySize: 1024 },
    });

    // Assess
    expect(provider.decrypt).toHaveBeenCalledWith('ENC:{"a":1}', undefined, {
      maxBodySize: 1024,
    });
  });

  it.each([
    { value: { secret: 'OBJECT-VALUE' }, type: 'object' },
    { value: 42, type: 'number' },
    { value: true, type: 'boolean' },
    { value: null, type: 'null' },
    { value: undefined, type: 'undefined' },
  ])('rejects a non-string value of type $type', async ({ value, type }) => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    const error = await masker
      .decrypt(value)
      .catch((reason: unknown) => reason);

    // Assess
    assert(error instanceof DataMaskingUnsupportedTypeError);
    expect(error.message).toBe(
      `Cannot decrypt value of type ${type}; expected an encrypted string`
    );
    expect(error.message).not.toContain('OBJECT-VALUE');
    expect(provider.decrypt).not.toHaveBeenCalled();
  });
});

describe('DataMasking.decrypt() - field level', () => {
  it('decrypts specified fields and restores original values', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const encrypted = {
      name: 'Jane',
      customer: { ssn: 'ENC:"123-45-6789"', city: 'Anytown' },
    };

    // Act
    const result = await masker.decrypt(encrypted, {
      fields: ['customer.ssn'],
    });

    // Assess
    expect(result).toEqual({
      name: 'Jane',
      customer: { ssn: '123-45-6789', city: 'Anytown' },
    });
  });

  it('throws DataMaskingFieldNotFoundError for missing field when throwOnMissingField is true', async () => {
    // Prepare
    const masker = new DataMasking({ provider: createMockProvider() });
    const encrypted = { ssn: 'ENC:"123"' };

    // Act & Assess
    await expect(
      masker.decrypt(encrypted, { fields: ['snn'] })
    ).rejects.toThrow(DataMaskingFieldNotFoundError);
  });

  it('rejects an object when decrypting without fields', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { name: 'Jane', age: 30 };

    // Act & Assess
    await expect(masker.decrypt(data)).rejects.toThrow(
      DataMaskingUnsupportedTypeError
    );
    expect(provider.decrypt).not.toHaveBeenCalled();
  });

  it('rejects non-string values before field-level decryption', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { num: 42, text: 'ENC:"hello"' };

    // Act & Assess
    await expect(
      masker.decrypt(data, { fields: ['num', 'text'] })
    ).rejects.toThrow(
      "Cannot decrypt value of type number at 'num'; expected an encrypted string"
    );
    expect(provider.decrypt).not.toHaveBeenCalled();
  });

  it.each([
    { value: { secret: 'OBJECT-VALUE' }, type: 'object' },
    { value: 42, type: 'number' },
    { value: true, type: 'boolean' },
    { value: null, type: 'null' },
  ])(
    'rejects a non-string value of type $type at an explicit field',
    async ({ value, type }) => {
      // Prepare
      const provider = createMockProvider();
      const masker = new DataMasking({ provider });

      // Act
      const error = await masker
        .decrypt({ profile: value }, { fields: ['profile'] })
        .catch((reason: unknown) => reason);

      // Assess
      assert(error instanceof DataMaskingUnsupportedTypeError);
      expect(error.message).toBe(
        `Cannot decrypt value of type ${type} at 'profile'; expected an encrypted string`
      );
      expect(error.message).not.toContain('OBJECT-VALUE');
      expect(provider.decrypt).not.toHaveBeenCalled();
    }
  );

  it.each([
    { value: { secret: 'OBJECT-VALUE' }, type: 'object' },
    { value: 42, type: 'number' },
    { value: true, type: 'boolean' },
    { value: null, type: 'null' },
  ])(
    'rejects a non-string value of type $type at a wildcard target',
    async ({ value, type }) => {
      // Prepare
      const provider = createMockProvider();
      const masker = new DataMasking({ provider });

      // Act
      const error = await masker
        .decrypt({ profiles: [value] }, { fields: ['profiles[*]'] })
        .catch((reason: unknown) => reason);

      // Assess
      assert(error instanceof DataMaskingUnsupportedTypeError);
      expect(error.message).toBe(
        `Cannot decrypt value of type ${type} at 'profiles.0'; expected an encrypted string`
      );
      expect(error.message).not.toContain('OBJECT-VALUE');
      expect(provider.decrypt).not.toHaveBeenCalled();
    }
  );

  it('rejects the whole operation and leaves the original untouched when one field fails to decrypt', async () => {
    // Prepare
    const provider: EncryptionProvider = {
      encrypt: vi.fn(async (data: string) => `ENC:${data}`),
      decrypt: vi.fn(async (data: string) => {
        if (data === 'BAD') throw new Error('decryption failed');

        return data.replace('ENC:', '');
      }),
    };
    const masker = new DataMasking({ provider });
    const data = { good: 'ENC:"ok"', bad: 'BAD' };

    // Act & Assess
    await expect(
      masker.decrypt(data, { fields: ['good', 'bad'] })
    ).rejects.toThrow('decryption failed');
    expect(data).toEqual({ good: 'ENC:"ok"', bad: 'BAD' });
  });

  it('rejects the whole operation and leaves the original untouched when one field fails to encrypt', async () => {
    // Prepare
    const provider: EncryptionProvider = {
      encrypt: vi.fn(async (data: string) => {
        if (data.includes('boom')) throw new Error('encryption failed');

        return `ENC:${data}`;
      }),
      decrypt: vi.fn(async (data: string) => data),
    };
    const masker = new DataMasking({ provider });
    const data = { a: 'fine', b: 'boom' };

    // Act & Assess
    await expect(masker.encrypt(data, { fields: ['a', 'b'] })).rejects.toThrow(
      'encryption failed'
    );
    expect(data).toEqual({ a: 'fine', b: 'boom' });
  });

  it('throws DataMaskingEncryptionError without provider', async () => {
    // Prepare
    const masker = new DataMasking();

    // Act & Assess
    await expect(
      masker.decrypt({ a: 'encrypted' }, { fields: ['a'] })
    ).rejects.toThrow(DataMaskingEncryptionError);
  });

  it('throws when fields is an empty array', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await expect(
      masker.decrypt({ ssn: 'ENC:"123"' }, { fields: [] })
    ).rejects.toThrow(DataMaskingConfigurationError);
    expect(provider.decrypt).not.toHaveBeenCalled();
  });

  it('throws for a malformed path expression', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await expect(
      masker.decrypt({ ssn: 'ENC:"123"' }, { fields: ['ssn['] })
    ).rejects.toThrow(DataMaskingConfigurationError);
    expect(provider.decrypt).not.toHaveBeenCalled();
  });

  it('forwards the provider options to the provider for every field', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act
    await masker.decrypt(
      { ssn: 'ENC:"123"' },
      { fields: ['ssn'], providerOptions: { maxBodySize: 2048 } }
    );

    // Assess
    expect(provider.decrypt).toHaveBeenCalledWith('ENC:"123"', undefined, {
      maxBodySize: 2048,
    });
  });

  it('restores a payload whose parent and child fields were both encrypted', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });
    const data = { user: { ssn: '123-45-6789' } };
    const fields = ['user', 'user.ssn'];
    const encrypted = await masker.encrypt(data, { fields });

    // Act
    const decrypted = await masker.decrypt(encrypted, { fields });

    // Assess
    expect(decrypted).toEqual(data);
  });
});

describe('DataMasking.decrypt() - invalid plaintext', () => {
  const provider: EncryptionProvider = {
    encrypt: vi.fn(async (data: string) => data),
    decrypt: vi.fn(async () => 'not json SECRET-123'),
  };

  it.each([
    { label: 'a full payload', data: 'ciphertext', options: undefined },
    {
      label: 'a field',
      data: { ssn: 'ciphertext' },
      options: { fields: ['ssn'] },
    },
  ])(
    'throws without leaking the plaintext when $label does not hold JSON',
    async ({ data, options }) => {
      // Prepare
      const masker = new DataMasking({ provider });

      // Act
      const error = await masker
        .decrypt(data, options)
        .catch((reason: unknown) => reason);

      // Assess
      assert(error instanceof DataMaskingEncryptionError);
      expect(error.message).not.toContain('SECRET-123');
      expect(error.cause).toBeUndefined();
    }
  );
});

const pathKey = fc.stringMatching(/^[a-z][a-z0-9_]{0,10}$/);

describe('DataMasking encrypt/decrypt - property tests', () => {
  it('full-payload encrypt then decrypt is identity', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await fc.assert(
      fc.property(fc.jsonValue(), async (data) => {
        if (data === null || data === undefined) return;
        const encrypted = await masker.encrypt(data);
        const result = await masker.decrypt(encrypted);

        // Compare via JSON since encrypt/decrypt round-trips through JSON.stringify/parse
        expect(JSON.stringify(result)).toBe(JSON.stringify(data));
      })
    );
  });

  it('parent.* encrypt then decrypt restores original values', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await fc.assert(
      fc.property(
        pathKey,
        fc.dictionary(pathKey, fc.string(), { minKeys: 1 }),
        async (parent, nested) => {
          const data = { [parent]: nested };
          const encrypted = await masker.encrypt(data, {
            fields: [`${parent}.*`],
          });
          const decrypted = await masker.decrypt(encrypted, {
            fields: [`${parent}.*`],
          });

          expect(decrypted).toEqual(data);
        }
      )
    );
  });

  it('parent[*].child encrypt then decrypt restores original values', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await fc.assert(
      fc.property(
        pathKey,
        pathKey,
        fc.array(fc.string(), { minLength: 1, maxLength: 10 }),
        async (parent, child, values) => {
          const data = {
            [parent]: values.map((v) => ({ [child]: v })),
          };
          const encrypted = await masker.encrypt(data, {
            fields: [`${parent}[*].${child}`],
          });
          const decrypted = await masker.decrypt(encrypted, {
            fields: [`${parent}[*].${child}`],
          });

          expect(decrypted).toEqual(data);
        }
      )
    );
  });

  it('field-level encrypt then decrypt restores original values', async () => {
    // Prepare
    const provider = createMockProvider();
    const masker = new DataMasking({ provider });

    // Act & Assess
    await fc.assert(
      fc.property(
        fc.dictionary(pathKey, fc.string(), { minKeys: 1 }),
        async (data) => {
          const fields = Object.keys(data);
          const encrypted = await masker.encrypt(data, { fields });
          const decrypted = await masker.decrypt(encrypted, { fields });

          expect(decrypted).toEqual(data);
        }
      )
    );
  });
});
