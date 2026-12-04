import type { ConverseStreamCommand, ConverseStreamCommandOutput, ConverseStreamOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import { StageError } from "../../../src/lib/common/errors";
import type { Finding, ReasoningInput } from "../../../src/lib/common/types";
import { ReasoningService } from "../../../src/lib/reasoning/service";
import { fakeRuntimeClient } from "../helpers/fakes";

const INPUT: ReasoningInput = {
  diff: { patch: "diff --git a/app.js b/app.js\n", changedFiles: [{ path: "app.js", changeType: "modified", addedLines: [1] }] },
  guidelines: { chunks: [{ id: "c1", text: "Never log customer IDs." }] },
  modelId: "model",
  maxInfoFindings: 10,
};
const signal = new AbortController().signal;
const finding = (message: string) => JSON.stringify({ severity: "error", filePath: "b/app.js", line: 1, message });
const text = (t: string): ConverseStreamOutput => ({ contentBlockDelta: { contentBlockIndex: 0, delta: { text: t } } });
const stop = (stopReason: string): ConverseStreamOutput => ({ messageStop: { stopReason } }) as ConverseStreamOutput;

function service(events: () => AsyncGenerator<ConverseStreamOutput>) {
  const sent: ConverseStreamCommand[] = [];
  const client = fakeRuntimeClient(async (command) => {
    sent.push(command);
    return { stream: events() } as unknown as ConverseStreamCommandOutput;
  });
  return { svc: new ReasoningService(client, { maxOutputTokens: 2048 }), sent };
}

async function collect(svc: ReasoningService): Promise<{ findings: string[]; error?: unknown }> {
  const findings: Finding[] = [];
  try {
    for await (const f of svc.reviewStream(INPUT, signal)) findings.push(f);
    return { findings: findings.map((f) => f.message) };
  } catch (error) {
    return { findings: findings.map((f) => f.message), error };
  }
}

describe("ReasoningService.reviewStream", () => {
  it("sends one ConverseStream request and yields findings split across chunks", async () => {
    const one = finding("one");
    const { svc, sent } = service(async function* () {
      yield text(one.slice(0, 10));
      yield text(one.slice(10) + "\r\nnot json\n");
      yield text(finding("two"));
      yield stop("end_turn");
    });

    expect(await collect(svc)).toEqual({ findings: ["one", "two"] });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.input.modelId).toBe("model");
    expect(sent[0]?.input.inferenceConfig).toEqual({ maxTokens: 2048 }); // no temperature: newer models reject it
    expect(sent[0]?.input.messages?.[0]?.content?.[0]?.text).toContain("Never log customer IDs.");
  });

  it("fails a reply that didn't finish, and drops its unfinished last line", async () => {
    const cases: Array<[string | undefined, string]> = [
      ["max_tokens", "model output reached the token limit"],
      ["guardrail_intervened", "model reply ended before the review was complete"],
      [undefined, "model reply ended before the review was complete"],
    ];

    for (const [reason, rule] of cases) {
      const { svc } = service(async function* () {
        yield text(finding("whole") + "\n" + finding("cut"));
        if (reason) yield stop(reason);
      });
      expect(await collect(svc), String(reason)).toEqual({ findings: ["whole"], error: new StageError("reasoning", rule) });
    }
  });

  it("reports an SDK error, before or during the stream, as an invocation failure without its text", async () => {
    const arn = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/x";
    const before = new ReasoningService(fakeRuntimeClient(async () => { throw new Error(arn); }), { maxOutputTokens: 2048 });
    const during = service(async function* () {
      yield text(finding("one") + "\n");
      throw new Error(arn);
    }).svc;

    for (const svc of [before, during]) {
      expect((await collect(svc)).error).toEqual(new StageError("reasoning", "model invocation failed"));
    }
  });
});
