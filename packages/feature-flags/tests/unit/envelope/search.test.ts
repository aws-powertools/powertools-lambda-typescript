import { PowertoolsFunctions } from '@aws-lambda-powertools/jmespath/functions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { search } from '../../../src/envelope/index.js';

describe('Envelope search', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    {
      expression: 'settings.flags',
      document: { settings: { flags: { checkout: { default: true } } } },
    },
    {
      expression: 'powertools_json(settings).flags',
      document: { settings: '{"flags":{"checkout":{"default":true}}}' },
    },
  ])('selects a Flag Document with $expression', ({ expression, document }) => {
    // Prepare
    const expected = { checkout: { default: true } };
    // Act
    const result = search(expression, document);
    // Assess
    expect(result).toEqual(expected);
  });

  it('shares the Powertools functions between searches', () => {
    // Prepare
    const jsonSpy = vi.spyOn(
      PowertoolsFunctions.prototype,
      'funcPowertoolsJson'
    );

    // Act
    const results = ['{"flags":1}', '{"flags":2}'].map((settings) =>
      search('powertools_json(settings).flags', { settings })
    );

    // Assess
    expect(results).toStrictEqual([1, 2]);
    expect(jsonSpy).toHaveBeenCalledTimes(2);
    expect(jsonSpy.mock.contexts[1]).toBe(jsonSpy.mock.contexts[0]);
  });
});
