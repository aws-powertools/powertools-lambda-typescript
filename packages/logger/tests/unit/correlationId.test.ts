import { PowertoolsFunctions } from '@aws-lambda-powertools/jmespath/functions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { search } from '../../src/correlationId.js';

describe('Correlation ID search', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shares the Powertools functions between searches', () => {
    // Prepare
    const jsonSpy = vi.spyOn(
      PowertoolsFunctions.prototype,
      'funcPowertoolsJson'
    );

    // Act
    const results = ['{"id":"a"}', '{"id":"b"}'].map((body) =>
      search('powertools_json(body).id', { body })
    );

    // Assess
    expect(results).toStrictEqual(['a', 'b']);
    expect(jsonSpy).toHaveBeenCalledTimes(2);
    expect(jsonSpy.mock.contexts[1]).toBe(jsonSpy.mock.contexts[0]);
  });
});
