import type { ZodType } from 'zod';
import type { envelopeDiscriminator } from '../envelopes/envelope.js';
import type { ParsedResult } from './parser.js';

/**
 * Images of a DynamoDB item, parsed with your schema by the {@link DynamoDBStreamEnvelope | `DynamoDBStreamEnvelope`}.
 *
 * @typeParam T - The type of the parsed item
 */
type DynamoDBStreamEnvelopeResponse<T> = {
  NewImage?: T;
  OldImage?: T;
};

/**
 * Envelope that extracts and parses a list of items, for events with several records.
 */
interface ArrayEnvelope {
  [envelopeDiscriminator]: 'array';
  parse<T>(data: unknown, schema: ZodType<T>): T[];
  safeParse<T>(data: unknown, schema: ZodType<T>): ParsedResult<unknown, T[]>;
}

/**
 * Envelope that extracts and parses the new and old images of each record in a DynamoDB Stream event.
 */
interface DynamoDBArrayEnvelope {
  [envelopeDiscriminator]: 'array';
  parse<T>(
    data: unknown,
    schema: ZodType<T>
  ): DynamoDBStreamEnvelopeResponse<T>[];
  safeParse<T>(
    data: unknown,
    schema: ZodType<T>
  ): ParsedResult<unknown, DynamoDBStreamEnvelopeResponse<T>[]>;
}

/**
 * Envelope that extracts and parses a single item.
 */
interface ObjectEnvelope {
  [envelopeDiscriminator]: 'object';
  parse<T>(data: unknown, schema: ZodType<T>): T;
  safeParse<T>(data: unknown, schema: ZodType<T>): ParsedResult<unknown, T>;
}

/**
 * Any of the envelopes that can be passed to the parser, or `undefined` to parse the event itself.
 */
type Envelope =
  | ArrayEnvelope
  | DynamoDBArrayEnvelope
  | ObjectEnvelope
  | undefined;

export type {
  ArrayEnvelope,
  DynamoDBArrayEnvelope,
  DynamoDBStreamEnvelopeResponse,
  Envelope,
  ObjectEnvelope,
};
