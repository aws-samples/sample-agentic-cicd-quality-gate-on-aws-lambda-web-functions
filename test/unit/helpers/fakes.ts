import type {
  BedrockAgentRuntimeClient,
  RetrieveCommand,
  RetrieveCommandOutput,
} from "@aws-sdk/client-bedrock-agent-runtime";
import type {
  BedrockRuntimeClient,
  ConverseStreamCommand,
  ConverseStreamCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import type { GuidelineRetrievalService } from "../../../src/lib/guidelines/retrieval";
import type { ReasoningService } from "../../../src/lib/reasoning/service";

// Each fake implements only the one method the code calls.

export function fakeAgentRuntimeClient(
  send: (command: RetrieveCommand) => Promise<RetrieveCommandOutput>,
): BedrockAgentRuntimeClient {
  return { send } as unknown as BedrockAgentRuntimeClient;
}

export function fakeRuntimeClient(
  send: (command: ConverseStreamCommand) => Promise<ConverseStreamCommandOutput>,
): BedrockRuntimeClient {
  return { send } as unknown as BedrockRuntimeClient;
}

export function fakeRetriever(retrieve: GuidelineRetrievalService["retrieve"]): GuidelineRetrievalService {
  return { retrieve } as unknown as GuidelineRetrievalService;
}

export function fakeReasoning(reviewStream: ReasoningService["reviewStream"]): ReasoningService {
  return { reviewStream } as unknown as ReasoningService;
}
