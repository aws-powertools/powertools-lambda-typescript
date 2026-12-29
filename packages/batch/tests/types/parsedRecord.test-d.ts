import type { DynamoDBRecord } from 'aws-lambda';
import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import type { ParsedRecord } from '../../src/types.js';

describe('Type: ParsedRecord', () => {
  const newImageSchema = z.object({
    id: z.string(),
    status: z.string(),
    updatedAt: z.string(),
  });
  const oldImageSchema = z.object({ id: z.string(), status: z.string() });
  type NewImage = z.infer<typeof newImageSchema>;
  type OldImage = z.infer<typeof oldImageSchema>;

  it('types both DynamoDB images as optional with a single schema', () => {
    // Prepare
    type ParsedDynamoDBRecord = ParsedRecord<DynamoDBRecord, NewImage>;

    // Act
    type Images = ParsedDynamoDBRecord['dynamodb'];

    // Assess
    expectTypeOf<Images['NewImage']>().toEqualTypeOf<NewImage | undefined>();
    expectTypeOf<Images['OldImage']>().toEqualTypeOf<NewImage | undefined>();
  });

  it('types both DynamoDB images as optional with separate schemas', () => {
    // Prepare
    type ParsedDynamoDBRecord = ParsedRecord<
      DynamoDBRecord,
      NewImage,
      OldImage
    >;

    // Act
    type Images = ParsedDynamoDBRecord['dynamodb'];

    // Assess
    expectTypeOf<Images['NewImage']>().toEqualTypeOf<NewImage | undefined>();
    expectTypeOf<Images['OldImage']>().toEqualTypeOf<OldImage | undefined>();
  });
});
