import type { AwsCredentialIdentity } from '@smithy/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SigV4Signer } from '../../src/sigv4.js';
import { SigV4aSigner } from '../../src/sigv4a.js';
import type { Signer } from '../../src/types/index.js';

/**
 * Creates a signer with static credentials for signing preparation tests.
 *
 * @param variant - The signing variant to exercise.
 */
const createSigner = (variant: 'SigV4' | 'SigV4a'): Signer => {
  const options = {
    service: 'execute-api',
    credentials: {
      accessKeyId: 'EXAMPLE',
      secretAccessKey: 'example-secret',
    },
  };
  return variant === 'SigV4'
    ? new SigV4Signer({ ...options, region: 'us-east-1' })
    : new SigV4aSigner({ ...options, regionSet: ['*'] });
};

describe.each(['SigV4', 'SigV4a'] as const)(
  '%s signing preparation',
  (variant) => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it('starts reading the body while credentials are pending', async () => {
      // Prepare
      const pendingCredentials = Promise.withResolvers<AwsCredentialIdentity>();
      const options = {
        service: 'execute-api',
        credentials: () => pendingCredentials.promise,
      };
      const signer =
        variant === 'SigV4'
          ? new SigV4Signer({ ...options, region: 'us-east-1' })
          : new SigV4aSigner({ ...options, regionSet: ['*'] });
      const readBody = vi.spyOn(Request.prototype, 'arrayBuffer');

      // Act
      const pendingSigning = signer.sign('https://example.com/items', {
        method: 'POST',
        body: 'payload',
      });
      const bodyReadStarted = readBody.mock.calls.length > 0;
      pendingCredentials.resolve({
        accessKeyId: 'EXAMPLE',
        secretAccessKey: 'example-secret',
      });
      const signed = await pendingSigning;

      // Assess
      expect(bodyReadStarted).toBe(true);
      expect(await signed.text()).toBe('payload');
    });

    it('leaves the body of a Request input unread', async () => {
      // Prepare
      const signer = createSigner(variant);
      const request = new Request('https://example.com/items', {
        method: 'POST',
        body: 'payload',
      });

      // Act
      const signed = await signer.sign(request);

      // Assess
      expect(request.bodyUsed).toBe(false);
      expect(await request.text()).toBe('payload');
      expect(await signed.text()).toBe('payload');
    });

    it('signs the same Request in two concurrent calls', async () => {
      // Prepare
      const signer = createSigner(variant);
      const request = new Request('https://example.com/items', {
        method: 'POST',
        body: 'payload',
      });

      // Act
      const [first, second] = await Promise.all([
        signer.sign(request),
        signer.sign(request),
      ]);

      // Assess
      expect(await first.text()).toBe('payload');
      expect(await second.text()).toBe('payload');
      expect(request.bodyUsed).toBe(false);
    });

    it('signs a Request a second time with the same result', async () => {
      // Prepare
      vi.useFakeTimers({ now: new Date('2026-01-02T03:04:05Z') });
      const signer = createSigner(variant);
      const request = new Request('https://example.com/items', {
        method: 'POST',
        body: 'payload',
      });

      // Act
      const first = await signer.sign(request);
      const second = await signer.sign(request);

      // Assess
      expect(await second.text()).toBe('payload');
      expect(second.headers.get('x-amz-content-sha256')).toBe(
        first.headers.get('x-amz-content-sha256')
      );
    });
  }
);
