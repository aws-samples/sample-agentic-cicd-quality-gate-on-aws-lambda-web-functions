import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import {
  ConverseStreamCommand,
  type BedrockRuntimeClient,
  type ConverseStreamOutput,
} from "@aws-sdk/client-bedrock-runtime";
import { loadConfig } from "../common/config";
import type { Config } from "../common/config";
import { StageError } from "../common/errors";
import type { Finding, ReasoningInput } from "../common/types";
import { parseModelLine } from "./lines";
import { buildPrompt } from "./prompt";

// The stop reasons of a reply the model finished.
const FINISHED: readonly string[] = ["end_turn", "stop_sequence"];

function invocationFailed(): StageError {
  return new StageError("reasoning", "model invocation failed");
}

// Yields the reply's text as it arrives. Throws when the reply can't be trusted to be whole.
async function* replyText(stream: AsyncIterable<ConverseStreamOutput>, signal: AbortSignal): AsyncGenerator<string> {
  let stopReason: string | undefined;
  for await (const event of stream) {
    if (signal.aborted) throw invocationFailed();
    const text = event.contentBlockDelta?.delta?.text;
    if (text) yield text;
    if (event.messageStop) stopReason = event.messageStop.stopReason;
  }
  // A reply cut off at maxTokens may be missing findings, including errors.
  if (stopReason === "max_tokens") throw new StageError("reasoning", "model output reached the token limit");
  if (stopReason === undefined || !FINISHED.includes(stopReason)) {
    throw new StageError("reasoning", "model reply ended before the review was complete");
  }
}

export class ReasoningService {
  constructor(
    private readonly client: BedrockRuntimeClient,
    private readonly config: Pick<Config, "maxOutputTokens"> = loadConfig(),
  ) {}

  async *reviewStream(input: ReasoningInput, signal: AbortSignal): AsyncGenerator<Finding> {
    if (signal.aborted) throw invocationFailed();

    try {
      const response = await this.client.send(
        new ConverseStreamCommand({
          modelId: input.modelId,
          messages: [{ role: "user", content: [{ text: buildPrompt(input) }] }],
          inferenceConfig: { maxTokens: this.config.maxOutputTokens },
        }),
        { abortSignal: signal },
      );
      if (!response.stream) throw new StageError("reasoning", "model returned no response stream");

      
      const lines = createInterface({
        input: Readable.from(replyText(response.stream, signal)),
        crlfDelay: Infinity,
      });
      // Each line is yielded when its line break arrives.
      for await (const line of lines) {
        // A truncated or off-format line fails JSON.parse in parseModelLine and is dropped.
        const parsed = parseModelLine(line);
        if (parsed) yield parsed;
      }
    } catch (err) {
      if (err instanceof StageError) throw err;
      throw invocationFailed();
    }
  }
}
