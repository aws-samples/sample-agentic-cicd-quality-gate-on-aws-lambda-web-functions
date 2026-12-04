import type { RetrieveCommand, RetrieveCommandOutput } from "@aws-sdk/client-bedrock-agent-runtime";
import { describe, expect, it } from "vitest";
import { StageError } from "../../../src/lib/common/errors";
import { GuidelineRetrievalService } from "../../../src/lib/guidelines/retrieval";
import { fakeAgentRuntimeClient } from "../helpers/fakes";

const chunk = (text: string) => ({ content: { text }, location: { type: "S3", s3Location: { uri: `s3://b/guidelines/${text}.md` } } });

describe("GuidelineRetrievalService.retrieve", () => {
  it("sends the fixed query and search settings, and returns every chunk with text, in order", async () => {
    const sent: RetrieveCommand[] = [];
    const noText = { location: { type: "S3" } };
    const client = fakeAgentRuntimeClient(async (command) => {
      sent.push(command);
      return { retrievalResults: [chunk("b"), noText, chunk("a")] } as unknown as RetrieveCommandOutput;
    });
    const page = await new GuidelineRetrievalService(client, "KB12345678", 100).retrieve();

    expect(page.chunks.map((c) => [c.text, c.sourceUri])).toEqual([
      ["b", "s3://b/guidelines/b.md"],
      ["a", "s3://b/guidelines/a.md"],
    ]);
    expect(page).toEqual(expect.objectContaining({ returned: 3, requested: 100 }));
    expect(sent[0]?.input.retrievalQuery?.text).toBe("engineering guidelines");
    expect(sent[0]?.input.retrievalConfiguration?.managedSearchConfiguration).toEqual({ numberOfResults: 100, rerankingModelType: "NONE" });
  });

  it("reports an SDK error as a retrieval failure, without its text", async () => {
    const client = fakeAgentRuntimeClient(async () => {
      throw new Error("arn:aws:bedrock:us-east-1:123456789012:knowledge-base/KB12345678");
    });

    await expect(new GuidelineRetrievalService(client, "KB12345678", 100).retrieve()).rejects.toThrow(
      new StageError("guideline retrieval", "knowledge base retrieval failed"),
    );
  });
});
