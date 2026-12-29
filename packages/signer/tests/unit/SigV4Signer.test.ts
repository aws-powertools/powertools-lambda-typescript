import { SignatureV4 } from '@smithy/signature-v4';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestSigningError, SignerConfigError } from '../../src/errors.js';
import { Sha256 } from '../../src/Sha256.js';
import { SigV4Signer } from '../../src/sigv4.js';
import {
  credentials as signatureCredentials,
  verifySignature,
} from '../helpers/signature.js';

describe('Class: SigV4Signer', () => {
  beforeEach(() => {
    vi.stubEnv('AWS_REGION', 'us-east-1');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIAEXAMPLE');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'secret-example');
    vi.stubEnv('AWS_SESSION_TOKEN', 'session-example');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  describe('configuration', () => {
    it('throws a config error when no region can be determined', () => {
      // Prepare
      vi.stubEnv('AWS_REGION', undefined);
      const construct = () => new SigV4Signer({ service: 'execute-api' });

      // Act & Assess
      expect(construct).toThrow(SignerConfigError);
      expect(construct).toThrow(
        'Unable to determine the AWS region to sign the request with. Set the `region` option or the `AWS_REGION` environment variable.'
      );
    });

    it('uses the AWS_REGION environment variable by default', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      expect(signed.headers.get('authorization')).toContain('us-east-1');
    });

    it('uses the region passed in the options over the environment variable', async () => {
      // Prepare
      const signer = new SigV4Signer({
        service: 'execute-api',
        region: 'eu-west-1',
      });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.eu-west-1.amazonaws.com/items'
      );

      // Assess
      expect(signed.headers.get('authorization')).toContain('eu-west-1');
    });

    it('throws a config error when credentials cannot be resolved from the environment', async () => {
      // Prepare
      vi.stubEnv('AWS_ACCESS_KEY_ID', undefined);
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act & Assess
      await expect(
        signer.sign('https://example.execute-api.us-east-1.amazonaws.com/items')
      ).rejects.toMatchObject({
        name: 'SignerConfigError',
        message:
          'Unable to resolve AWS credentials to sign the request with. Ensure the standard AWS credentials environment variables are set, or pass the `credentials` option.',
      });
    });

    it('resolves credentials from an async provider', async () => {
      // Prepare
      vi.stubEnv('AWS_ACCESS_KEY_ID', undefined);
      vi.stubEnv('AWS_SECRET_ACCESS_KEY', undefined);
      const credentials = vi.fn().mockResolvedValue({
        accessKeyId: 'AKIAFROMPROVIDER',
        secretAccessKey: 'secret-from-provider',
      });
      const signer = new SigV4Signer({ service: 'execute-api', credentials });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      expect(credentials).toHaveBeenCalledTimes(1);
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('accepts static credentials', async () => {
      // Prepare
      vi.stubEnv('AWS_ACCESS_KEY_ID', undefined);
      vi.stubEnv('AWS_SECRET_ACCESS_KEY', undefined);
      const signer = new SigV4Signer({
        service: 'execute-api',
        credentials: {
          accessKeyId: 'AKIASTATIC',
          secretAccessKey: 'secret-static',
        },
      });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      expect(signed.headers.get('authorization')).toContain('AKIASTATIC');
    });
  });

  describe('signing', () => {
    it('adds the expected SigV4 headers', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      expect(signed.headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
      expect(signed.headers.has('x-amz-date')).toBe(true);
      expect(signed.headers.has('x-amz-content-sha256')).toBe(true);
    });

    /**
     * Guard test: we pass a plain object (typed as `HttpRequest` from
     * `@smithy/types`) to the underlying signing process instead of a
     * `@smithy/protocol-http` `HttpRequest` instance. This ensures a valid
     * signature is produced from that structural input, so a future smithy
     * upgrade tightening the contract is caught here rather than in production.
     */
    it('signs successfully from a structural (plain object) request', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items',
        { method: 'POST', body: 'payload' }
      );

      // Assess
      expect(signed.headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
      expect(signed.headers.has('x-amz-content-sha256')).toBe(true);
      expect(await signed.text()).toBe('payload');
    });

    it('includes the session token when present', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      expect(signed.headers.get('x-amz-security-token')).toBe(
        'session-example'
      );
    });

    it('omits the session token when the environment does not set one', async () => {
      // Prepare
      vi.stubEnv('AWS_SESSION_TOKEN', undefined);
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      expect(signed.headers.has('x-amz-security-token')).toBe(false);
    });

    it('signs requests with a body and preserves it', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });
      const body = JSON.stringify({ hello: 'world' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items',
        { method: 'POST', body }
      );

      // Assess
      expect(signed.method).toBe('POST');
      expect(await signed.text()).toBe(body);
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('accepts a Request object as input', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });
      const request = new Request(
        'https://example.execute-api.us-east-1.amazonaws.com/items',
        { method: 'PUT', body: 'payload' }
      );

      // Act
      const signed = await signer.sign(request);

      // Assess
      expect(signed.method).toBe('PUT');
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('accepts a URL object as input', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });
      const url = new URL(
        'https://example.execute-api.us-east-1.amazonaws.com/items?foo=bar'
      );

      // Act
      const signed = await signer.sign(url);

      // Assess
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('does not consume a body passed via init, leaving inputs reusable', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items',
        { method: 'POST', body: 'original' }
      );

      // Assess: the signed request carries the body, read exactly once here
      expect(await signed.text()).toBe('original');
    });

    it('wraps signing failures in a RequestSigningError', async () => {
      // Prepare
      const signer = new SigV4Signer({
        service: 'execute-api',
        credentials: {
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to force a signing failure
          accessKeyId: undefined as unknown as string,
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid to force a signing failure
          secretAccessKey: undefined as unknown as string,
        },
      });

      // Act
      const signing = signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items'
      );

      // Assess
      await expect(signing).rejects.toThrow(RequestSigningError);
      await expect(signing).rejects.toMatchObject({
        message: expect.stringMatching(
          /^Failed to sign the request\. This error was caused by: .+\.$/
        ),
        cause: expect.any(Error),
      });
    });

    it('signs a request without a body', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items',
        { method: 'GET' }
      );

      // Assess
      expect(signed.headers.has('authorization')).toBe(true);
      expect(signed.body).toBeNull();
    });

    it('signs a request with query string parameters', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items?foo=bar&baz=qux'
      );

      // Assess
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('signs every value of a repeated query string parameter', async () => {
      // Prepare
      vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
      const credentials = {
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'secret-example',
      };
      const signer = new SigV4Signer({ service: 'execute-api', credentials });
      const reference = new SignatureV4({
        service: 'execute-api',
        region: 'us-east-1',
        credentials,
        sha256: Sha256,
      });
      const host = 'example.execute-api.us-east-1.amazonaws.com';
      const expected = await reference.sign({
        method: 'GET',
        protocol: 'https:',
        hostname: host,
        path: '/items',
        query: { foo: 'bar', tag: ['red', 'blue'] },
        headers: { host },
      });

      try {
        // Act
        const signed = await signer.sign(
          `https://${host}/items?tag=red&foo=bar&tag=blue`
        );

        // Assess
        expect(signed.headers.get('authorization')).toBe(
          expected.headers.authorization
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      { query: 'a=1&&b=2', canonicalQuery: 'a=1&b=2' },
      { query: 'a=1&', canonicalQuery: 'a=1' },
      { query: 'flag', canonicalQuery: 'flag=' },
      { query: 'flag=', canonicalQuery: 'flag=' },
      { query: '=novalue', canonicalQuery: '=novalue' },
      { query: 'value=a+b', canonicalQuery: 'value=a%2Bb' },
      { query: 'value=a%2Bb', canonicalQuery: 'value=a%2Bb' },
      { query: 'tag=b&tag=a&tag=a+b', canonicalQuery: 'tag=a&tag=a%2Bb&tag=b' },
      { query: 'a=%E2%98%83', canonicalQuery: 'a=%E2%98%83' },
      { query: 'a=%zz', canonicalQuery: 'a=%25zz' },
      { query: 'a%2Bb=c+d', canonicalQuery: 'a%2Bb=c%2Bd' },
      { query: '__proto__=x', canonicalQuery: '__proto__=x' },
    ])(
      'signs the query $query as $canonicalQuery',
      async ({ query, canonicalQuery }) => {
        // Prepare
        const signer = new SigV4Signer({
          service: 'execute-api',
          region: 'us-east-1',
          credentials: signatureCredentials,
        });
        const url = `https://example.com/items?${query}`;

        // Act
        const signed = await signer.sign(url);

        // Assess
        expect(signed.url).toBe(url);
        expect(await verifySignature(signed, '/items', canonicalQuery)).toBe(
          true
        );
      }
    );

    /**
     * The expected value comes from signing the same request with botocore,
     * which expects the literal plus sign to be escaped as `%2B` by the caller.
     */
    it('signs a literal plus in the query as botocore does', async () => {
      // Prepare
      vi.useFakeTimers({ now: new Date('2026-01-02T03:04:05Z') });
      const signer = new SigV4Signer({
        service: 'execute-api',
        region: 'us-east-1',
        credentials: signatureCredentials,
      });

      try {
        // Act
        const signed = await signer.sign('https://example.com/items?value=a+b');

        // Assess
        expect(signed.headers.get('authorization')).toBe(
          `AWS4-HMAC-SHA256 Credential=${signatureCredentials.accessKeyId}/20260102/us-east-1/execute-api/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=4fd51cbc2e2a35a6824d6eab30efbb71f1c45654c9072ca0b287147293f4623d`
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('signs a request against a URL with an explicit port', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign('https://example.com:8443/items');

      // Assess
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('treats an empty body as no body', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });

      // Act
      const signed = await signer.sign(
        'https://example.execute-api.us-east-1.amazonaws.com/items',
        { method: 'POST', body: '' }
      );

      // Assess
      expect(signed.headers.has('authorization')).toBe(true);
    });

    it('throws a RequestSigningError when the body cannot be buffered', async () => {
      // Prepare
      const signer = new SigV4Signer({ service: 'execute-api' });
      // Force the internal buffering (clone().arrayBuffer()) to reject, as it
      // would for a non-replayable streaming body.
      const unreadableClone = {
        arrayBuffer: () => Promise.reject(new Error('stream cannot be read')),
      };
      const cloneSpy = vi.spyOn(Request.prototype, 'clone').mockImplementation(
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: partial Request whose only method the code under test calls is arrayBuffer
        () => unreadableClone as unknown as Request
      );

      // Act & Assess
      try {
        const signing = signer.sign(
          'https://example.execute-api.us-east-1.amazonaws.com/items',
          { method: 'POST', body: 'data' }
        );
        await expect(signing).rejects.toThrow(RequestSigningError);
        await expect(signing).rejects.toMatchObject({
          message:
            'Unable to read the request body to sign it. The body could not be buffered, for example because it is a stream that cannot be replayed. This error was caused by: stream cannot be read.',
          cause: new Error('stream cannot be read'),
        });
      } finally {
        cloneSpy.mockRestore();
      }
    });
  });
});
