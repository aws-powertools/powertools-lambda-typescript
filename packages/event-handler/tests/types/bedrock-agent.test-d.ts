import { describe, expectTypeOf, it } from 'vitest';
import { BedrockFunctionResponse } from '../../src/bedrock-agent/index.js';
import type {
  BedrockAgentFunctionResponse,
  KnowledgeBaseConfiguration,
} from '../../src/types/bedrock-agent.js';

describe('Bedrock agent types', () => {
  it('types knowledgeBasesConfiguration as a list of knowledge base configurations', () => {
    // Assess
    expectTypeOf<
      BedrockAgentFunctionResponse['knowledgeBasesConfiguration']
    >().toEqualTypeOf<KnowledgeBaseConfiguration[] | undefined>();
  });

  it('accepts the documented knowledge base configuration list', () => {
    // Prepare
    const response = new BedrockFunctionResponse({
      body: 'ok',
      knowledgeBasesConfiguration: [
        {
          knowledgeBaseId: 'KB12345678',
          retrievalConfiguration: {
            vectorSearchConfiguration: { numberOfResults: 3 },
          },
        },
      ],
    });

    // Assess
    expectTypeOf(response.knowledgeBasesConfiguration).toEqualTypeOf<
      KnowledgeBaseConfiguration[] | undefined
    >();
  });
});
