import { Readable } from 'node:stream';
import { assert, describe, expect, it } from 'vitest';
import {
  HttpVerbs,
  MULTI_VALUE_HEADERS_ALLOWLIST,
} from '../../../src/http/constants.js';
import {
  bodyToNodeStream,
  isStreamedResponse,
  webHeadersToApiGatewayHeaders,
} from '../../../src/http/converters.js';
import { InvalidHttpMethodError } from '../../../src/http/errors.js';
import {
  HttpStatusCodes,
  handlerResultToWebResponse,
  proxyEventToWebRequest,
  webResponseToProxyResult,
} from '../../../src/http/index.js';
import {
  createTestALBEvent,
  createTestEvent,
  createTestEventV2,
} from './helpers.js';

describe('Converters', () => {
  describe('proxyEventToWebRequest (V1)', () => {
    const baseEvent = createTestEvent('/test', 'GET');
    it('converts basic GET request', () => {
      // Prepare & Act
      const request = proxyEventToWebRequest(baseEvent);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.url).toBe('https://api.example.com/test');
      expect(request.body).toBe(null);
    });

    it('uses Host header over domainName', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: { Host: 'custom.example.com' },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('https://custom.example.com/test');
    });

    it('uses X-Forwarded-Proto header for protocol', () => {
      // Prepare
      const event = createTestEvent('/test', 'GET', {
        'X-Forwarded-Proto': 'http',
      });

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('http://api.example.com/test');
    });

    it('handles undefined values in multiValueHeaders arrays', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueHeaders: {
          Accept: undefined,
          'Custom-Header': ['value1'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Accept')).toBe(null);
      expect(request.headers.get('Custom-Header')).toBe('value1');
    });

    it('handles undefined values in multiValueQueryStringParameters arrays', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueQueryStringParameters: {
          filter: undefined,
          sort: ['desc'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.has('filter')).toBe(false);
      expect(url.searchParams.get('sort')).toBe('desc');
    });

    it('handles POST request with string body', async () => {
      // Prepare
      const event = {
        ...baseEvent,
        httpMethod: 'POST',
        body: '{"key":"value"}',
        headers: { 'Content-Type': 'application/json' },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('POST');
      await expect(request.text()).resolves.toBe('{"key":"value"}');
      expect(request.headers.get('Content-Type')).toBe('application/json');
    });

    it('ignores a body on GET request', () => {
      // Prepare
      const event = {
        ...baseEvent,
        httpMethod: HttpVerbs.GET,
        body: '{"q":"x"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.body).toBe(null);
    });

    it('ignores a body on HEAD request', () => {
      // Prepare
      const event = {
        ...baseEvent,
        httpMethod: HttpVerbs.HEAD,
        body: '{"q":"x"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('HEAD');
      expect(request.body).toBe(null);
    });

    it('ignores a body on a lowercase get request', () => {
      // Prepare
      const event = {
        ...baseEvent,
        httpMethod: 'get',
        body: '{"q":"x"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.body).toBe(null);
    });

    it('normalizes a lowercase patch method', () => {
      // Prepare
      const event = {
        ...baseEvent,
        httpMethod: 'patch',
        body: '{"key":"value"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('PATCH');
    });

    it('decodes base64 encoded body', async () => {
      // Prepare
      const originalText = 'Hello World';
      const base64Text = Buffer.from(originalText).toString('base64');
      const event = {
        ...baseEvent,
        httpMethod: 'POST',
        body: base64Text,
        isBase64Encoded: true,
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      await expect(request.text()).resolves.toBe(originalText);
    });

    it('handles single-value headers', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          Authorization: 'Bearer token123',
          'User-Agent': 'test-agent',
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Authorization')).toBe('Bearer token123');
      expect(request.headers.get('User-Agent')).toBe('test-agent');
    });

    it('handles multiValueHeaders', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueHeaders: {
          Accept: ['application/json', 'text/html'],
          'Custom-Header': ['value1', 'value2'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Accept')).toBe('application/json, text/html');
      expect(request.headers.get('Custom-Header')).toBe('value1, value2');
    });

    it('handles both single and multi-value headers', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          Authorization: 'Bearer token123',
        },
        multiValueHeaders: {
          Accept: ['application/json', 'text/html'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Authorization')).toBe('Bearer token123');
      expect(request.headers.get('Accept')).toBe('application/json, text/html');
    });

    it('deduplicates headers when same header exists in both headers and multiValueHeaders', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          Host: 'abcd1234.execute-api.eu-west-1.amazonaws.com',
          'X-Forwarded-Proto': 'https',
        },
        multiValueHeaders: {
          Host: ['abcd1234.execute-api.eu-west-1.amazonaws.com'],
          'X-Forwarded-Proto': ['https'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Host')).toBe(
        'abcd1234.execute-api.eu-west-1.amazonaws.com'
      );
      expect(request.headers.get('X-Forwarded-Proto')).toBe('https');
    });

    it('appends unique values from multiValueHeaders when header already exists', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          Accept: 'application/json',
        },
        multiValueHeaders: {
          Accept: ['application/json', 'text/html'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Accept')).toBe('application/json, text/html');
    });

    it('uses the multiValueHeaders order when headers carries the last value', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          'x-tag': 'second',
        },
        multiValueHeaders: {
          'X-Tag': ['first', 'second'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request.headers.get('X-Tag')).toBe('first, second');
    });

    it.each([
      {
        header: 'Accept-Language',
        single: 'en',
        multi: ['en-US', 'en'],
        expected: 'en-US, en',
      },
      {
        header: 'X-Proto',
        single: 'https',
        multi: ['http', 'https'],
        expected: 'http, https',
      },
      {
        header: 'Cache-Control',
        single: 'max-age=600',
        multi: ['max-age=60', 'max-age=600'],
        expected: 'max-age=60, max-age=600',
      },
    ])(
      'keeps values that are substrings of earlier values ($header)',
      ({ header, single, multi, expected }) => {
        // Prepare
        const event = {
          ...baseEvent,
          headers: {
            [header]: single,
          },
          multiValueHeaders: {
            [header]: multi,
          },
        };

        // Act
        const request = proxyEventToWebRequest(event);

        // Assess
        expect(request.headers.get(header)).toBe(expected);
      }
    );

    it('keeps repeated values', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueHeaders: {
          'X-Dup': ['dup', 'dup'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request.headers.get('X-Dup')).toBe('dup, dup');
    });

    it('falls back to headers when the multiValueHeaders entry is empty', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          'X-Fallback': 'from-headers',
        },
        multiValueHeaders: {
          'X-Fallback': [],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request.headers.get('X-Fallback')).toBe('from-headers');
    });

    it('handles queryStringParameters', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          name: 'john',
          age: '25',
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.get('name')).toBe('john');
      expect(url.searchParams.get('age')).toBe('25');
    });

    it('handles multiValueQueryStringParameters', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueQueryStringParameters: {
          filter: ['name', 'age'],
          sort: ['desc'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.getAll('filter')).toEqual(['name', 'age']);
      expect(url.searchParams.get('sort')).toBe('desc');
    });

    it('uses the single query string value when the multi-value entry is empty', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          tag: 'one',
        },
        multiValueQueryStringParameters: {
          tag: [],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(new URL(request.url).searchParams.getAll('tag')).toEqual(['one']);
    });

    it('handles both queryStringParameters and multiValueQueryStringParameters', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          single: 'value',
        },
        multiValueQueryStringParameters: {
          multi: ['value1', 'value2'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.get('single')).toBe('value');
      expect(url.searchParams.getAll('multi')).toEqual(['value1', 'value2']);
    });

    it('handles same parameter in both queryStringParameters and multiValueQueryStringParameters without duplication', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          filter: 'published', // Last value (API Gateway behavior)
        },
        multiValueQueryStringParameters: {
          filter: ['active', 'published'], // All values (API Gateway behavior)
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.getAll('filter')).toEqual([
        'active',
        'published',
      ]);
    });

    it('handles mixed single and multi-value query parameters correctly', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          single: 'value1', // Only in single-value
          multi: 'last', // Also in multi-value (should be ignored)
        },
        multiValueQueryStringParameters: {
          multi: ['first', 'last'], // Should take precedence
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.get('single')).toBe('value1');
      expect(url.searchParams.getAll('multi')).toEqual(['first', 'last']);
    });

    it('skips undefined queryStringParameter values', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          valid: 'value',
          null: undefined,
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.get('valid')).toBe('value');
      expect(url.searchParams.has('null')).toBe(false);
    });

    it('skips undefined header values', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: {
          valid: 'value',
          undefined: undefined,
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('valid')).toBe('value');
      expect(request.headers.has('undefined')).toBe(false);
    });

    it('handles null headers and multiValueHeaders', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: null,
        multiValueHeaders: null,
      };

      // Act
      // The type in the aws-lambda package is incorrect, headers and multiValueHeaders
      // can be null if you use the test functionality in the AWS console
      // @ts-expect-error - testing null headers fallback
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('https://api.example.com/test');
    });
  });

  describe('proxyEventToWebRequest (ALB)', () => {
    const baseEvent = createTestALBEvent('/test', 'GET');
    it('converts basic GET request', () => {
      // Prepare & Act
      const request = proxyEventToWebRequest(baseEvent);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.url).toBe('https://localhost/test');
      expect(request.body).toBe(null);
    });

    it('uses Host header over default', () => {
      // Prepare
      const event = {
        ...baseEvent,
        headers: { Host: 'custom.example.com' },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('https://custom.example.com/test');
    });

    it('uses X-Forwarded-Proto header for protocol', () => {
      // Prepare
      const event = createTestALBEvent('/test', 'GET', {
        'X-Forwarded-Proto': 'http',
      });

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('http://localhost/test');
    });

    it('handles POST request with string body', async () => {
      // Prepare
      const event = {
        ...baseEvent,
        httpMethod: 'POST',
        body: '{"key":"value"}',
        headers: { 'Content-Type': 'application/json' },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('POST');
      await expect(request.text()).resolves.toBe('{"key":"value"}');
      expect(request.headers.get('Content-Type')).toBe('application/json');
    });

    it('handles PATCH request with string body', async () => {
      // Prepare
      const event = createTestALBEvent(
        '/test',
        HttpVerbs.PATCH,
        { 'Content-Type': 'application/json' },
        { key: 'value' }
      );

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('PATCH');
      expect(await request.text()).toBe('{"key":"value"}');
      expect(request.headers.get('Content-Type')).toBe('application/json');
    });

    it('handles HEAD request without a body', () => {
      // Prepare
      const event = createTestALBEvent(
        '/test',
        HttpVerbs.HEAD,
        {},
        {
          key: 'value',
        }
      );

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('HEAD');
      expect(request.body).toBe(null);
    });

    it('decodes base64 encoded body', async () => {
      // Prepare
      const originalText = 'Hello World';
      const base64Text = Buffer.from(originalText).toString('base64');
      const event = {
        ...baseEvent,
        httpMethod: 'POST',
        body: base64Text,
        isBase64Encoded: true,
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      await expect(request.text()).resolves.toBe(originalText);
    });

    it('handles multiValueHeaders', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueHeaders: {
          Accept: ['application/json', 'text/html'],
          'Custom-Header': ['value1', 'value2'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Accept')).toBe('application/json, text/html');
      expect(request.headers.get('Custom-Header')).toBe('value1, value2');
    });

    it.each([
      {
        header: 'Accept-Language',
        multi: ['en-US', 'en'],
        expected: 'en-US, en',
      },
      {
        header: 'X-Permission',
        multi: ['read-only', 'read'],
        expected: 'read-only, read',
      },
    ])(
      'preserves substring header values in ALB multiValueHeaders ($header)',
      ({ header, multi, expected }) => {
        // Prepare
        const event = {
          ...baseEvent,
          multiValueHeaders: {
            [header]: multi,
          },
        };

        // Act
        const request = proxyEventToWebRequest(event);

        // Assess
        expect(request.headers.get(header)).toBe(expected);
      }
    );

    it('handles queryStringParameters', () => {
      // Prepare
      const event = {
        ...baseEvent,
        queryStringParameters: {
          name: 'john',
          age: '25',
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.get('name')).toBe('john');
      expect(url.searchParams.get('age')).toBe('25');
    });

    it('handles multiValueQueryStringParameters', () => {
      // Prepare
      const event = {
        ...baseEvent,
        multiValueQueryStringParameters: {
          filter: ['name', 'age'],
          sort: ['desc'],
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      const url = new URL(request.url);
      expect(url.searchParams.getAll('filter')).toEqual(['name', 'age']);
      expect(url.searchParams.get('sort')).toBe('desc');
    });
  });

  describe('proxyEventToWebRequest (V2)', () => {
    it('converts basic GET request', () => {
      // Prepare
      const event = createTestEventV2('/test', 'GET');

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.url).toBe('https://api.example.com/test');
      expect(request.body).toBe(null);
    });

    it('handles query string', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'GET'),
        rawQueryString: 'name=john&age=25',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('https://api.example.com/test?name=john&age=25');
    });

    it('handles empty query string', () => {
      // Prepare
      const event = createTestEventV2('/test', 'GET');

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('https://api.example.com/test');
    });

    it('uses Host header over domainName', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'GET'),
        headers: { Host: 'custom.example.com' },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('https://custom.example.com/test');
    });

    it('uses X-Forwarded-Proto header for protocol', () => {
      // Prepare
      const event = createTestEventV2('/test', 'GET', {
        'X-Forwarded-Proto': 'http',
      });

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.url).toBe('http://api.example.com/test');
    });

    it('handles POST request with string body', async () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'POST'),
        body: '{"key":"value"}',
        headers: { 'Content-Type': 'application/json' },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('POST');
      await expect(request.text()).resolves.toBe('{"key":"value"}');
      expect(request.headers.get('Content-Type')).toBe('application/json');
    });

    it('ignores a body on GET request', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', HttpVerbs.GET),
        body: '{"q":"x"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.body).toBe(null);
    });

    it('ignores a body on HEAD request', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', HttpVerbs.HEAD),
        body: '{"q":"x"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('HEAD');
      expect(request.body).toBe(null);
    });

    it('ignores a body on a lowercase get request', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'get'),
        body: '{"q":"x"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('GET');
      expect(request.body).toBe(null);
    });

    it('normalizes a lowercase patch method', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'patch'),
        body: '{"key":"value"}',
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.method).toBe('PATCH');
    });

    it('decodes base64 encoded body', async () => {
      // Prepare
      const originalText = 'Hello World';
      const base64Text = Buffer.from(originalText).toString('base64');
      const event = {
        ...createTestEventV2('/test', 'POST'),
        body: base64Text,
        isBase64Encoded: true,
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      await expect(request.text()).resolves.toBe(originalText);
    });

    it('handles cookies array', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'GET'),
        cookies: ['session=abc123', 'user=john'],
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Cookie')).toBe('session=abc123; user=john');
    });

    it('handles undefined cookies', () => {
      // Prepare
      const event = createTestEventV2('/test', 'GET');

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.has('Cookie')).toBe(false);
    });

    it('handles headers', () => {
      // Prepare
      const event = createTestEventV2('/test', 'GET', {
        Authorization: 'Bearer token123',
        'User-Agent': 'test-agent',
      });

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('Authorization')).toBe('Bearer token123');
      expect(request.headers.get('User-Agent')).toBe('test-agent');
    });

    it('skips undefined header values', () => {
      // Prepare
      const event = {
        ...createTestEventV2('/test', 'GET'),
        headers: {
          valid: 'value',
          undefined: undefined,
        },
      };

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.headers.get('valid')).toBe('value');
      expect(request.headers.has('undefined')).toBe(false);
    });

    it('handles undefined body', () => {
      // Prepare
      const event = createTestEventV2('/test', 'GET');

      // Act
      const request = proxyEventToWebRequest(event);

      // Assess
      expect(request).toBeInstanceOf(Request);
      expect(request.body).toBe(null);
    });
  });

  describe('proxyEventToWebRequest (unsupported HTTP method)', () => {
    it.each([
      {
        version: 'V1',
        createEvent: () => createTestEvent('/test', 'CONNECT'),
      },
      {
        version: 'V2',
        createEvent: () => createTestEventV2('/test', 'CONNECT'),
      },
      {
        version: 'ALB',
        createEvent: () => createTestALBEvent('/test', 'CONNECT'),
      },
    ])(
      'throws InvalidHttpMethodError with the correct name for $version events',
      ({ createEvent }) => {
        // Prepare
        const event = createEvent();

        // Act & Assess
        expect(() => proxyEventToWebRequest(event)).toThrow(
          InvalidHttpMethodError
        );

        try {
          proxyEventToWebRequest(event);
        } catch (err) {
          assert(err instanceof InvalidHttpMethodError);
          expect(err.name).toBe('InvalidHttpMethodError');
          expect(err.message).toBe('HTTP method CONNECT is not supported.');
        }
      }
    );
  });

  describe('responseToProxyResult', () => {
    it('converts basic Response to API Gateway result', async () => {
      // Prepare
      const response = new Response('Hello World', {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.statusCode).toBe(200);
      expect(result.body).toBe('Hello World');
      expect(result.isBase64Encoded).toBe(false);
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
    });

    it('handles single-value headers', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 201,
        headers: { 'content-type': 'text/plain', 'x-custom': 'value' },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.statusCode).toBe(201);
      expect(result.headers).toEqual({
        'content-type': 'text/plain',
        'x-custom': 'value',
      });
    });

    it('handles multi-value headers', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 200,
        headers: {
          'Set-Cookie': 'cookie1=value1; HttpOnly, cookie2=value2',
          'Content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
      expect(result.multiValueHeaders).toEqual({
        'set-cookie': ['cookie1=value1; HttpOnly', 'cookie2=value2'],
      });
    });

    it('handles mixed single and multi-value headers', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'Set-Cookie': 'session=abc, theme=dark',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.headers).toEqual({
        'content-type': 'application/json',
      });
      expect(result.multiValueHeaders).toEqual({
        'set-cookie': ['session=abc', 'theme=dark'],
      });
    });

    it('handles different status codes', async () => {
      // Prepare
      const response = new Response('Not Found', { status: 404 });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.statusCode).toBe(404);
      expect(result.body).toBe('Not Found');
    });

    it('handles empty response body', async () => {
      const response = new Response(null, { status: 204 });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.statusCode).toBe(204);
      expect(result.body).toBe('');
    });

    it('respects isBase64Encoded option', async () => {
      // Prepare
      const response = new Response('Hello World', {
        status: 200,
        headers: {
          'content-encoding': 'gzip',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1', {
        isBase64Encoded: true,
      });

      // Assess
      expect(result.isBase64Encoded).toBe(true);
      expect(result.body).toEqual(
        Buffer.from('Hello World').toString('base64')
      );
    });
  });

  describe('webResponseToProxyResult - ALB', () => {
    it('converts basic Response to ALB result', async () => {
      // Prepare
      const response = new Response('Hello World', {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ALB');

      // Assess
      expect(result.statusCode).toBe(200);
      expect(result.statusDescription).toBe('200 OK');
      expect(result.body).toBe('Hello World');
      expect(result.isBase64Encoded).toBe(false);
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
    });

    it('handles multi-value headers', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 200,
        headers: {
          'Set-Cookie': 'cookie1=value1; HttpOnly, cookie2=value2',
          'Content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ALB');

      // Assess
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
      expect(result.multiValueHeaders).toEqual({
        'set-cookie': ['cookie1=value1; HttpOnly', 'cookie2=value2'],
      });
    });

    it('respects isBase64Encoded option', async () => {
      // Prepare
      const response = new Response('Hello World', {
        status: 200,
        headers: {
          'content-encoding': 'gzip',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ALB', {
        isBase64Encoded: true,
      });

      // Assess
      expect(result.isBase64Encoded).toBe(true);
      expect(result.body).toBe(Buffer.from('Hello World').toString('base64'));
    });

    it('keeps each value of a custom multi-value header apart', async () => {
      // Prepare
      const response = handlerResultToWebResponse({
        statusCode: HttpStatusCodes.OK,
        body: 'ok',
        multiValueHeaders: { 'X-Audit': ['first,second', 'third'] },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ALB', {
        multiValueHeaders: true,
      });

      // Assess
      expect(result.multiValueHeaders?.['x-audit']).toEqual([
        'first,second',
        'third',
      ]);
    });

    it('keeps a custom status description returned by a handler', async () => {
      // Prepare
      const response = new Response('accepted', {
        status: 299,
        statusText: 'Custom',
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ALB');

      // Assess
      expect(result.statusDescription).toBe('299 Custom');
    });

    it('splits comma-list headers as for API Gateway REST when multiValueHeaders is omitted', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 200,
        headers: {
          'cache-control': 'no-store, private',
          'content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ALB');

      // Assess
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
      expect(result.multiValueHeaders).toEqual({
        'cache-control': ['no-store', 'private'],
      });
    });

    it.each([
      {
        multiValueHeaders: false,
        expected: {
          headers: {
            'cache-control': 'no-store, private',
            'content-type': 'application/json',
          },
        },
      },
      {
        multiValueHeaders: true,
        expected: {
          multiValueHeaders: {
            'cache-control': ['no-store, private'],
            'content-type': ['application/json'],
          },
        },
      },
    ])(
      'returns every header in the field ALB reads (multiValueHeaders: $multiValueHeaders)',
      async ({ multiValueHeaders, expected }) => {
        // Prepare
        const response = new Response('Hello', {
          status: 200,
          headers: {
            'cache-control': 'no-store, private',
            'content-type': 'application/json',
          },
        });

        // Act
        const result = await webResponseToProxyResult(response, 'ALB', {
          multiValueHeaders,
        });

        // Assess
        expect(result).toEqual({
          statusCode: 200,
          statusDescription: '200 OK',
          body: 'Hello',
          isBase64Encoded: false,
          ...expected,
        });
      }
    );
  });

  describe('webResponseToProxyResult - V2', () => {
    it('converts basic Response to API Gateway V2 result', async () => {
      // Prepare
      const response = new Response('Hello World', {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2');

      // Assess
      expect(result.statusCode).toBe(200);
      expect(result.body).toBe('Hello World');
      expect(result.isBase64Encoded).toBe(false);
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
      expect(result.cookies).toBeUndefined();
    });

    it('handles single-value headers', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 201,
        headers: { 'content-type': 'text/plain', 'x-custom': 'value' },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2');

      // Assess
      expect(result.statusCode).toBe(201);
      expect(result.headers).toEqual({
        'content-type': 'text/plain',
        'x-custom': 'value',
      });
    });

    it('extracts Set-Cookie headers into cookies array', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 200,
        headers: {
          'Set-Cookie': 'session=abc; HttpOnly, theme=dark',
          'content-type': 'application/json',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2');

      // Assess
      expect(result.headers).toEqual({ 'content-type': 'application/json' });
      expect(result.cookies).toEqual(['session=abc; HttpOnly', 'theme=dark']);
    });

    it('handles multiple Set-Cookie headers', async () => {
      // Prepare
      const response = new Response('Hello', {
        status: 200,
        headers: {
          'Set-Cookie':
            'cookie1=value1; HttpOnly; Max-Age=3600, cookie2=value2, cookie3=value3',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2');

      // Assess
      expect(result.cookies).toEqual([
        'cookie1=value1; HttpOnly; Max-Age=3600',
        'cookie2=value2',
        'cookie3=value3',
      ]);
      expect(result.headers?.['set-cookie']).toBeUndefined();
    });

    it('handles different status codes', async () => {
      // Prepare
      const response = new Response('Not Found', { status: 404 });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2');

      // Assess
      expect(result.statusCode).toBe(404);
      expect(result.body).toBe('Not Found');
    });

    it('handles empty response body', async () => {
      // Prepare
      const response = new Response(null, { status: 204 });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2');

      // Assess
      expect(result.statusCode).toBe(204);
      expect(result.body).toBe('');
    });

    it('respects isBase64Encoded option', async () => {
      // Prepare
      const response = new Response('Hello World', {
        status: 200,
        headers: {
          'content-encoding': 'gzip',
        },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV2', {
        isBase64Encoded: true,
      });

      // Assess
      expect(result.isBase64Encoded).toBe(true);
      expect(result.body).toBe(Buffer.from('Hello World').toString('base64'));
    });
  });

  describe('handlerResultToResponse', () => {
    it('converts APIGatewayProxyResult to Response', async () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.CREATED,
        body: 'Hello World',
        headers: { 'content-type': 'text/plain' },
        isBase64Encoded: false,
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result).toBeInstanceOf(Response);
      expect(result.status).toBe(HttpStatusCodes.CREATED);
      await expect(result.text()).resolves.toBe('Hello World');
      expect(result.headers.get('content-type')).toBe('text/plain');
    });

    it('converts APIGatewayProxyResult with multiValueHeaders', () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: 'test',
        headers: { 'content-type': 'application/json' },
        multiValueHeaders: {
          'Cache-Control': ['no-cache', 'no-store'],
        },
        isBase64Encoded: false,
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result.status).toBe(HttpStatusCodes.OK);
      expect(result.headers.get('content-type')).toBe('application/json');
      expect(result.headers.get('Cache-Control')).toBe('no-cache, no-store');
    });

    it.each([
      {
        scenario: 'the JSON default',
        headers: undefined,
      },
      {
        scenario: 'the content type in headers',
        headers: { 'content-type': 'text/html' },
      },
    ])(
      'replaces $scenario with the content type in multiValueHeaders',
      ({ headers }) => {
        // Prepare
        const proxyResult = {
          statusCode: HttpStatusCodes.OK,
          body: '<h1>Hello</h1>',
          headers,
          multiValueHeaders: { 'Content-Type': ['text/html'] },
        };

        // Act
        const result = handlerResultToWebResponse(proxyResult);

        // Assess
        expect(result.headers.get('content-type')).toBe('text/html');
      }
    );

    it('keeps the JSON default when multiValueHeaders has an empty content type', () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: '{}',
        multiValueHeaders: { 'Content-Type': [] },
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result.headers.get('content-type')).toBe('application/json');
    });

    it('converts plain object to JSON Response with default headers', async () => {
      // Prepare
      const obj = { message: 'success' };

      // Act
      const result = handlerResultToWebResponse(obj);

      // Assess
      expect(result).toBeInstanceOf(Response);
      expect(result.status).toBe(HttpStatusCodes.OK);
      await expect(result.text()).resolves.toBe(JSON.stringify(obj));
      expect(result.headers.get('Content-Type')).toBe('application/json');
    });

    it('uses provided headers for plain object', () => {
      // Prepare
      const obj = { message: 'success' };
      const headers = new Headers({ 'x-custom': 'value' });

      // Act
      const result = handlerResultToWebResponse(obj, {
        statusCode: HttpStatusCodes.OK,
        resHeaders: headers,
      });

      // Assess
      expect(result.headers.get('Content-Type')).toBe('application/json');
      expect(result.headers.get('x-custom')).toBe('value');
    });

    it('handles APIGatewayProxyResult with undefined headers', () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: 'test',
        headers: undefined,
        isBase64Encoded: false,
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result).toBeInstanceOf(Response);
      expect(result.status).toBe(HttpStatusCodes.OK);
    });

    it('handles APIGatewayProxyResult with undefined multiValueHeaders', () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: 'test',
        headers: { 'content-type': 'text/plain' },
        multiValueHeaders: undefined,
        isBase64Encoded: false,
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result.status).toBe(HttpStatusCodes.OK);
      expect(result.headers.get('content-type')).toBe('text/plain');
    });

    it('handles APIGatewayProxyResult with undefined values in multiValueHeaders', () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: 'test',
        headers: { 'content-type': 'text/plain' },
        multiValueHeaders: { 'Set-Cookie': undefined },
        isBase64Encoded: false,
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result.status).toBe(HttpStatusCodes.OK);
      expect(result.headers.get('content-type')).toBe('text/plain');
    });

    it('merges headers from resHeaders with Response object, headers from Response take precedence', async () => {
      // Prepare
      const response = new Response('Hello', {
        headers: { 'content-type': 'text/plain' },
      });
      const resHeaders = new Headers({
        'x-custom': 'value',
        'content-type': 'application/json', // should not override existing
      });

      // Act
      const result = handlerResultToWebResponse(response, {
        statusCode: HttpStatusCodes.OK,
        resHeaders,
      });

      // Assess
      expect(result.status).toBe(HttpStatusCodes.OK);
      expect(result.headers.get('content-type')).toBe('text/plain');
      expect(result.headers.get('x-custom')).toBe('value');
      await expect(result.text()).resolves.toBe('Hello');
    });

    it('keeps the multi-value headers of a response when merging response headers', async () => {
      // Prepare
      const response = handlerResultToWebResponse({
        statusCode: HttpStatusCodes.OK,
        body: 'ok',
        multiValueHeaders: { 'X-Audit': ['first,second', 'third'] },
      });

      // Act
      const merged = handlerResultToWebResponse(response, {
        resHeaders: new Headers({ 'x-middleware': 'value' }),
      });

      // Assess
      const result = await webResponseToProxyResult(merged, 'ApiGatewayV1');
      expect(result.multiValueHeaders?.['x-audit']).toEqual([
        'first,second',
        'third',
      ]);
    });

    it('keeps the status text of a response when merging response headers', () => {
      // Prepare
      const response = new Response('accepted', {
        status: 299,
        statusText: 'Custom',
      });

      // Act
      const result = handlerResultToWebResponse(response, {
        resHeaders: new Headers({ 'x-middleware': 'value' }),
      });

      // Assess
      expect(result.statusText).toBe('Custom');
    });

    it('serializes JSON object body in APIGatewayProxyResult', async () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: { message: 'hello' },
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result).toBeInstanceOf(Response);
      expect(result.status).toBe(HttpStatusCodes.OK);
      await expect(result.text()).resolves.toBe(
        JSON.stringify({ message: 'hello' })
      );
      expect(result.headers.get('content-type')).toContain('application/json');
    });

    it('serializes JSON array body in APIGatewayProxyResult', async () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: [1, 2, 3],
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      await expect(result.text()).resolves.toBe('[1,2,3]');
    });

    it.each([
      { case: 'number', body: 42 },
      { case: 'boolean', body: true },
    ])(
      'serializes $case body as JSON in APIGatewayProxyResult',
      async ({ body }) => {
        // Prepare
        const proxyResult = { statusCode: HttpStatusCodes.OK, body };

        // Act
        const result = handlerResultToWebResponse(proxyResult);

        // Assess
        await expect(result.text()).resolves.toBe(JSON.stringify(body));
      }
    );

    it('returns empty body when body is null in APIGatewayProxyResult', async () => {
      // Prepare
      const proxyResult = { statusCode: HttpStatusCodes.OK, body: null };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      await expect(result.text()).resolves.toBe('');
    });

    it.each([200, 204, 205, 304])(
      'handles an empty base64 proxy body with status %i',
      async (statusCode) => {
        // Prepare
        const proxyResult = {
          statusCode,
          body: '',
          isBase64Encoded: true,
        };

        // Act
        const result = handlerResultToWebResponse(proxyResult);

        // Assess
        expect(result.status).toBe(statusCode);
        expect(result.body).toBeNull();
        await expect(result.text()).resolves.toBe('');
      }
    );

    it('does not double-encode a pre-serialized string body in APIGatewayProxyResult', async () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: '{"message":"hello"}',
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      await expect(result.text()).resolves.toBe('{"message":"hello"}');
    });

    it('preserves user-provided Content-Type when body is a JSON object', async () => {
      // Prepare
      const proxyResult = {
        statusCode: HttpStatusCodes.OK,
        body: { message: 'hello' },
        headers: { 'content-type': 'application/vnd.api+json' },
      };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result.headers.get('content-type')).toBe(
        'application/vnd.api+json'
      );
      await expect(result.text()).resolves.toBe(
        JSON.stringify({ message: 'hello' })
      );
    });

    it('returns empty body with correct status code when body is omitted', async () => {
      // Prepare
      const proxyResult = { statusCode: 204 };

      // Act
      const result = handlerResultToWebResponse(proxyResult);

      // Assess
      expect(result.status).toBe(204);
      await expect(result.text()).resolves.toBe('');
    });

    it('returns Response object as-is when resHeaders is undefined', () => {
      // Prepare
      const response = new Response('Hello', {
        status: HttpStatusCodes.CREATED,
        headers: { 'content-type': 'text/plain' },
      });

      // Act
      const result = handlerResultToWebResponse(response);

      // Assess
      expect(result).toBe(response);
      expect(result.status).toBe(HttpStatusCodes.CREATED);
    });
  });

  describe('isStreamedResponse', () => {
    const webStream = () =>
      new ReadableStream({
        start(controller) {
          controller.close();
        },
      });

    it.each([
      { description: 'a Web ReadableStream', result: webStream },
      { description: 'a Node.js Readable', result: () => Readable.from([]) },
      {
        description: 'a proxy result with a Web ReadableStream body',
        result: () => ({ statusCode: 200, body: webStream() }),
      },
      {
        description: 'a proxy result with a Node.js Readable body',
        result: () => ({ statusCode: 200, body: Readable.from([]) }),
      },
    ])('reports a response built from $description', ({ result }) => {
      // Act
      const response = handlerResultToWebResponse(result());

      // Assess
      expect(isStreamedResponse(response)).toBe(true);
    });

    it.each([
      { description: 'an object', result: () => ({ ok: true }) },
      { description: 'an ArrayBuffer', result: () => new ArrayBuffer(4) },
      {
        description: 'a proxy result with an ArrayBuffer body',
        result: () => ({ statusCode: 200, body: new ArrayBuffer(4) }),
      },
      {
        description: 'a Response built around a stream',
        result: () => new Response(webStream()),
      },
    ])('does not report a response built from $description', ({ result }) => {
      // Act
      const response = handlerResultToWebResponse(result());

      // Assess
      expect(isStreamedResponse(response)).toBe(false);
    });

    it('keeps reporting a streamed response when headers are merged into it', () => {
      // Prepare
      const streamed = handlerResultToWebResponse(webStream());

      // Act
      const merged = handlerResultToWebResponse(streamed, {
        resHeaders: new Headers({ 'x-trace': 'abc' }),
      });

      // Assess
      expect(merged).not.toBe(streamed);
      expect(merged.headers.get('x-trace')).toBe('abc');
      expect(isStreamedResponse(merged)).toBe(true);
    });
  });

  describe('webHeadersToApiGatewayHeaders', () => {
    it('handles single-value headers', () => {
      // Prepare
      const headers = new Headers({
        'content-type': 'application/json',
        authorization: 'Bearer token123',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer token123',
        },
        multiValueHeaders: {},
      });
    });

    it('handles multi-value headers split by comma', () => {
      // Prepare
      const headers = new Headers({
        accept: 'application/json, text/html',
        'cache-control': 'no-cache, no-store',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          accept: ['application/json', 'text/html'],
          'cache-control': ['no-cache', 'no-store'],
        },
      });
    });

    it('handles multi-value headers split by semicolon', () => {
      // Prepare
      const headers = new Headers({
        'cache-control': 'no-cache, no-store',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          'cache-control': ['no-cache', 'no-store'],
        },
      });
    });

    it('handles comma delimiter with semicolon parameters', () => {
      // Prepare
      const headers = new Headers({
        accept: 'application/json; charset=UTF-8, text/html',
        'cache-control': 'no-cache, no-store',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          accept: ['application/json; charset=UTF-8', 'text/html'],
          'cache-control': ['no-cache', 'no-store'],
        },
      });
    });

    it('handles duplicate header keys by accumulating values', () => {
      // Prepare
      const headers = new Headers();
      headers.append('x-forwarded-for', 'value1');
      headers.append('x-forwarded-for', 'value2');

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          'x-forwarded-for': ['value1', 'value2'],
        },
      });
    });

    it('moves header from headers to multiValueHeaders when duplicate appears', () => {
      // Prepare
      const headers = new Headers();
      headers.set('x-forwarded-for', 'value1');
      headers.append('x-forwarded-for', 'value2');

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          'x-forwarded-for': ['value1', 'value2'],
        },
      });
    });

    it('handles complex multi-value scenario with existing multiValueHeaders', () => {
      // Prepare
      const headers = new Headers();
      headers.append('accept', 'application/json');
      headers.append('accept', 'text/html');
      headers.append('accept', 'text/plain');

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          accept: ['application/json', 'text/html', 'text/plain'],
        },
      });
    });

    it('does not split single-value headers containing commas', () => {
      // Prepare
      const headers = new Headers();
      headers.set('date', 'Sun, 06 Nov 1994 08:49:37 GMT');
      headers.set('last-modified', 'Sunday, 06-Nov-94 08:49:37 GMT');
      headers.set('x-custom-string', 'foo, bar, baz');

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {
          date: 'Sun, 06 Nov 1994 08:49:37 GMT',
          'last-modified': 'Sunday, 06-Nov-94 08:49:37 GMT',
          'x-custom-string': 'foo, bar, baz',
        },
        multiValueHeaders: {},
      });
    });

    it.each(Array.from(MULTI_VALUE_HEADERS_ALLOWLIST))(
      'splits allowed comma-separated header: %s',
      (headerName) => {
        // Prepare
        const headers = new Headers();
        headers.set(headerName, 'value1, value2, value3');

        // Act
        const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

        // Assess
        expect(result).toEqual({
          headers: {},
          multiValueHeaders: {
            [headerName]: ['value1', 'value2', 'value3'],
          },
        });
      }
    );

    it('trims whitespace from start of split values', () => {
      // Prepare
      const headers = new Headers({
        accept: 'application/json,  text/html  ,text/plain',
        'cache-control': 'no-cache  ,   no-store',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          accept: ['application/json', 'text/html  ', 'text/plain'],
          'cache-control': ['no-cache  ', 'no-store'],
        },
      });
    });

    it('handles empty headers', () => {
      // Prepare
      const headers = new Headers();

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {},
      });
    });

    it('keeps each value of a custom multi-value header apart', async () => {
      // Prepare
      const response = handlerResultToWebResponse({
        statusCode: HttpStatusCodes.OK,
        body: 'ok',
        multiValueHeaders: { 'X-Audit': ['first,second', 'third'] },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.multiValueHeaders?.['x-audit']).toEqual([
        'first,second',
        'third',
      ]);
      expect(result.headers?.['x-audit']).toBeUndefined();
    });

    it('keeps a single-value header out of multiValueHeaders', async () => {
      // Prepare
      const response = handlerResultToWebResponse({
        statusCode: HttpStatusCodes.OK,
        body: 'ok',
        multiValueHeaders: { 'X-Audit': ['only'] },
      });

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.headers?.['x-audit']).toBe('only');
      expect(result.multiValueHeaders).toBeUndefined();
    });

    it('splits a comma-list header when middleware replaced the recorded values', async () => {
      // Prepare
      const response = handlerResultToWebResponse({
        statusCode: HttpStatusCodes.OK,
        body: 'ok',
        multiValueHeaders: { 'Cache-Control': ['no-cache', 'no-store'] },
      });
      response.headers.set('cache-control', 'private, max-age=60');

      // Act
      const result = await webResponseToProxyResult(response, 'ApiGatewayV1');

      // Assess
      expect(result.multiValueHeaders?.['cache-control']).toEqual([
        'private',
        'max-age=60',
      ]);
    });

    it('handles mixed single and multi-value headers', () => {
      // Prepare
      const headers = new Headers({
        'content-type': 'application/json',
        accept: 'application/json, text/html',
        authorization: 'Bearer token123',
        'set-cookie': 'session=abc; HttpOnly, theme=dark',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer token123',
        },
        multiValueHeaders: {
          accept: ['application/json', 'text/html'],
          'set-cookie': ['session=abc; HttpOnly', 'theme=dark'],
        },
      });
    });

    it('handles single set-cookie header with multiple attributes', () => {
      // Prepare
      const headers = new Headers({
        'set-cookie': 'session=abc; HttpOnly',
      });

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {
          'set-cookie': 'session=abc; HttpOnly',
        },
        multiValueHeaders: {},
      });
    });

    it('handles set-cookie headers with multiple attributes', () => {
      // Prepare
      const headers = new Headers({
        'set-cookie': 'session=abc; HttpOnly, foo=bar; HttpOnly',
      });

      headers.append('set-cookie', 'theme=dark; Max-Age=3600');

      // Act
      const result = webHeadersToApiGatewayHeaders(headers, 'ApiGatewayV1');

      // Assess
      expect(result).toEqual({
        headers: {},
        multiValueHeaders: {
          'set-cookie': [
            'session=abc; HttpOnly',
            'foo=bar; HttpOnly',
            'theme=dark; Max-Age=3600',
          ],
        },
      });
    });
  });

  describe('bodyToNodeStream', () => {
    it('returns Node.js Readable stream as-is', () => {
      // Prepare
      const nodeStream = Readable.from(['Hello World']);

      // Act
      const result = bodyToNodeStream(nodeStream);

      // Assess
      expect(result).toBe(nodeStream);
    });

    it('converts Web ReadableStream to Node.js Readable stream', () => {
      // Prepare
      const webStream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('Hello World'));
          controller.close();
        },
      });

      // Act
      const result = bodyToNodeStream(webStream);

      // Assess
      expect(result).toBeInstanceOf(Readable);
    });

    it('converts string body to Node.js Readable stream', async () => {
      // Prepare
      const stringBody = 'Hello World';

      // Act
      const stream = bodyToNodeStream(stringBody);

      // Assess
      expect(stream).toBeInstanceOf(Readable);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const result = Buffer.concat(chunks).toString();
      expect(result).toBe('Hello World');
    });

    it('converts ArrayBuffer body to Node.js Readable stream', async () => {
      // Prepare
      const payload = 'Hello World';
      const buffer = new TextEncoder().encode(payload).buffer;

      // Act
      const stream = bodyToNodeStream(buffer);

      // Assess
      expect(stream).toBeInstanceOf(Readable);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const result = Buffer.concat(chunks).toString();
      expect(result).toBe(payload);
    });

    it('serializes JSON object body to Node.js Readable stream', async () => {
      // Prepare
      const jsonBody = { message: 'hello' };

      // Act
      const stream = bodyToNodeStream(jsonBody);

      // Assess
      expect(stream).toBeInstanceOf(Readable);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const result = Buffer.concat(chunks).toString();
      expect(result).toBe(JSON.stringify(jsonBody));
    });
  });
});
