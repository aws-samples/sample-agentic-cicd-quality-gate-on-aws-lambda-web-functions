import { describe, expect, it, vi } from "vitest";
import { StageError } from "../../../src/lib/common/errors";
import type { CodeDiff, Emit, Finding, ReviewEvent } from "../../../src/lib/common/types";
import type { RetrievedChunks } from "../../../src/lib/guidelines/retrieval";
import { createOrchestrator } from "../../../src/lib/orchestration/orchestrator";
import { fakeReasoning, fakeRetriever } from "../helpers/fakes";

const header = (p: string) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1,2 @@\n x\n+y\n`;
const DIFF: CodeDiff = {
  patch: header("app.js") + header("a/file.ts") + header("file.ts"),
  changedFiles: [
    { path: "app.js", changeType: "modified", addedLines: [2] },
    { path: "a/file.ts", changeType: "modified", addedLines: [2] },
    { path: "file.ts", changeType: "modified", addedLines: [2] },
    { path: "img.png", changeType: "modified", addedLines: [] },
  ],
};
const PAGE: RetrievedChunks = {
  chunks: [{ id: "c1", text: "Call the ledger only through LedgerClient", sourceUri: "s3://bucket/guidelines/service.md" }],
  returned: 1,
  requested: 100,
};
const signal = new AbortController().signal;
const error = (fields: Partial<Finding>): Finding => ({ severity: "error", filePath: "app.js", line: 2, message: "x", ...fields });

async function review(candidates: Finding[], page: RetrievedChunks = PAGE) {
  const retrieve = vi.fn(async () => page);
  const reviewStream = vi.fn(async function* () {
    for (const c of candidates) yield c;
  });
  const events: ReviewEvent[] = [];
  const emit: Emit = (e) => events.push(e);
  const impl = createOrchestrator(fakeRetriever(retrieve), fakeReasoning(reviewStream), { maxInfoFindings: 2, modelId: "m" });
  return { run: () => impl(DIFF, emit, signal), events, reviewStream };
}

describe("createOrchestrator", () => {
  it("fails closed, before any model call, on an empty or a full page", async () => {
    const cases: Array<[RetrievedChunks, string]> = [
      [{ chunks: [], returned: 0, requested: 100 }, "the knowledge base returned no guidelines"],
      [{ ...PAGE, returned: 100 }, "the guideline corpus is larger than one review can load"],
    ];

    for (const [page, rule] of cases) {
      const { run, events, reviewStream } = await review([error({})], page);
      await expect(run()).rejects.toThrow(new StageError("guideline retrieval", rule));
      expect(events).toEqual([]);
      expect(reviewStream).not.toHaveBeenCalled();
    }
  });

  it("emits progress, streams error and warning findings, and ends with a verdict holding every finding", async () => {
    const warning = error({ severity: "warning", message: "w" });
    const infos = [1, 2, 3].map((i) => error({ severity: "info", message: `i${i}` }));
    const { run, events } = await review([error({}), warning, ...infos]);
    const result = await run();

    expect(events[0]).toEqual({ type: "progress", message: "Retrieved 1 guideline chunk(s)" });
    expect(events.filter((e) => e.type === "finding").map((e) => e.type === "finding" && e.finding.severity)).toEqual(["error", "warning"]);
    expect(result.findings.map((f) => f.message)).toEqual(["x", "w", "i1", "i2"]);
    expect(result.verdict).toEqual(expect.objectContaining({ status: "fail", counts: { error: 1, warning: 1, info: 2 } }));
    expect(events.at(-1)).toEqual({ type: "verdict", verdict: result.verdict, findings: result.findings });
  });

  it("keeps the quoted guideline, takes the source only from the retrieved guideline, and drops the model's ids", async () => {
    const rule = "Call the ledger only through LedgerClient";
    const fromModel = { chunkId: "c1", guideline: rule, citationUri: "https://evil.example/rules.md" } as Partial<Finding>;
    const { run } = await review([error(fromModel), error({ ...fromModel, chunkId: "unknown" })]);
    const [known, unknown] = (await run()).findings;

    expect(known).toEqual({ severity: "error", filePath: "app.js", line: 2, message: "x", guideline: rule, citationUri: "s3://bucket/guidelines/service.md" });
    expect(unknown).not.toHaveProperty("citationUri");
    expect(unknown).not.toHaveProperty("chunkId");
  });

  it("keeps a finding on a line the change didn't add, for the whole file", async () => {
    const { run } = await review([error({ line: 99 }), error({ line: 2 }), error({ filePath: "img.png", line: 1 })]);

    expect((await run()).findings.map((f) => [f.filePath, f.line])).toEqual([
      ["app.js", undefined],
      ["app.js", 2],
      ["img.png", undefined],
    ]);
  });

  it("matches the model's filePath to a changed file, and drops the rest with a progress note", async () => {
    const cases: Array<[string, string | undefined]> = [
      ["b/app.js", "app.js"],
      ["a/app.js", "app.js"],
      ["./b/app.js", "app.js"],
      ["app.js", "app.js"],
      ["b/a/file.ts", "a/file.ts"],
      ["a/file.ts", "a/file.ts"],
      ["b/file.ts", "file.ts"],
      ["b/b/app.js", undefined],
      ["b/../app.js", undefined],
      ["../app.js", undefined],
      ["other.js", undefined],
    ];

    for (const [filePath, expected] of cases) {
      const { run, events } = await review([error({ filePath })]);
      const result = await run();
      const note = events.some((e) => e.type === "progress" && e.message.includes("named no file this change adds or modifies"));
      expect(result.findings[0]?.filePath, filePath).toBe(expected);
      expect(note, filePath).toBe(expected === undefined);
    }
  });
});
