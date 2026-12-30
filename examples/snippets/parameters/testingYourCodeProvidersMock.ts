import { AppConfigProvider } from '@aws-lambda-powertools/parameters/appconfig';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from './testingYourCodeProvidersHandler.js';

describe('Function tests', () => {
  const providerSpy = vi.spyOn(AppConfigProvider.prototype, 'get');

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('retrieves the config once and uses the correct name', async () => {
    // Prepare
    const expectedConfig = new TextEncoder().encode(
      JSON.stringify({ feature: { enabled: true, name: 'paywall' } })
    );
    providerSpy.mockResolvedValueOnce(expectedConfig);

    // Act
    const result = await handler({}, {});

    // Assess
    expect(result).toStrictEqual({ value: expectedConfig });
    expect(providerSpy).toHaveBeenCalledTimes(1);
    expect(providerSpy).toHaveBeenCalledWith('my-config');
  });
});
