import {
  RetrieveCommand,
  type BedrockAgentRuntimeClient,
  type KnowledgeBaseRetrievalResult,
  type RetrievalResultLocation,
  type RetrieveCommandOutput,
} from "@aws-sdk/client-bedrock-agent-runtime";
import { StageError } from "../common/errors";
import type { GuidelineChunk } from "../common/types";

// Every call asks for the whole set (MAX_RESULTS), so the query only orders the results.
const GUIDELINES_QUERY = "engineering guidelines";


function sourceUri(location: RetrievalResultLocation | undefined): string | undefined {
  if (!location) return undefined;
  return (
    location.s3Location?.uri ??
    location.webLocation?.url ??
    location.confluenceLocation?.url ??
    location.salesforceLocation?.url ??
    location.sharePointLocation?.url ??
    location.kendraDocumentLocation?.uri ??
    location.oneDriveLocation?.url ??
    location.googleDriveLocation?.url ??
    location.customDocumentLocation?.id
  );
}

function chunkId(result: KnowledgeBaseRetrievalResult, index: number): string {
  const id = result.metadata?.["x-amz-bedrock-kb-chunk-id"];
  return typeof id === "string" && id.length > 0 ? id : `chunk-${index + 1}`;
}


// One Retrieve page.
export interface RetrievedChunks {
  chunks: GuidelineChunk[];
  returned: number;
  requested: number;
}


// This service calls Retrieve
export class GuidelineRetrievalService {
  constructor(
    private readonly client: BedrockAgentRuntimeClient,
    private readonly knowledgeBaseId: string,
    private readonly maxResults: number,
  ) {}

  // One Retrieve call for the whole set, up to maxResults chunks.
  async retrieve(signal?: AbortSignal): Promise<RetrievedChunks> {
    let output: RetrieveCommandOutput;
    
    try {
      output = await this.client.send(
        new RetrieveCommand({
          knowledgeBaseId: this.knowledgeBaseId,
          retrievalQuery: { text: GUIDELINES_QUERY },
          // Reranking is off: every guideline goes to the model anyway
          retrievalConfiguration: { managedSearchConfiguration: { numberOfResults: this.maxResults, rerankingModelType: "NONE" } },
        }),
        { abortSignal: signal },
      );
    } catch {
      throw new StageError("guideline retrieval", "knowledge base retrieval failed");
    }

    const results = output.retrievalResults ?? [];
    const chunks: GuidelineChunk[] = [];
    results.forEach((result, index) => {
      const chunkText = result.content?.text;
      if (!chunkText) return;
      const chunk: GuidelineChunk = { id: chunkId(result, index), text: chunkText };
      const uri = sourceUri(result.location);
      if (uri) chunk.sourceUri = uri;
      chunks.push(chunk);
    });
    return { chunks, returned: results.length, requested: this.maxResults };
  }
}
