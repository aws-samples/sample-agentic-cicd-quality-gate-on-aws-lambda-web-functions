import { afterEach, describe, expect, it } from "vitest";
import { StageError } from "../../../src/lib/common/errors";
import type { GuidelineChunk } from "../../../src/lib/common/types";
import { summarizeGuidelines } from "../../../src/lib/guidelines/status";
import { CONFIG, closeServers, send, start } from "../helpers/server";

afterEach(closeServers);

const g = (text: string, sourceUri?: string): GuidelineChunk => ({ id: text.slice(0, 8), text, ...(sourceUri ? { sourceUri } : {}) });
const page = (chunks: GuidelineChunk[], returned = chunks.length, requested = 100) => ({ chunks, returned, requested });

describe("summarizeGuidelines", () => {
  it("is not ready when a review would fail closed, and otherwise lists each source once, sorted", () => {
    const full = page([g("a", "s3://b/a.md"), g("b", "s3://b/b.md")], 2, 2);
    const ready = page([g("c", "s3://b/z.md"), g("a", "s3://b/a.md"), g("d"), g("e", "s3://b/z.md")]);

    expect(summarizeGuidelines(page([], 2)).reason).toBe("the knowledge base returned no guidelines");
    expect(summarizeGuidelines(full)).toEqual(expect.objectContaining({ ready: false, reason: "the guideline corpus is larger than one review can load" }));
    expect(summarizeGuidelines(ready)).toEqual({ ready: true, sources: ["s3://b/a.md", "s3://b/z.md"] });
  });
});

describe("GET /guidelines/status", () => {
  it("returns 200 with whether the set is ready, no-store, and no guideline text", async () => {
    const chunks = [g("Never log customer IDs; use customerRef()", "s3://b/guidelines/data-handling.md")];
    const ready = await start({ retrieve: async () => ({ chunks, returned: 1, requested: CONFIG.maxResults }) });
    const res = await send(ready.base, "GET", "/guidelines/status");

    expect(res.status).toBe(200);
    expect(res.type).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.parse(res.text)).toEqual({ ready: true, sources: ["s3://b/guidelines/data-handling.md"] });
    expect(res.text).not.toContain("customerRef");
    expect(ready.logs[0]).toEqual(expect.objectContaining({ method: "GET", path: "/guidelines/status", status: 200, outcome: "ready" }));

    const empty = await start();
    const notReady = await send(empty.base, "GET", "/guidelines/status");
    expect(notReady.status).toBe(200);
    expect(JSON.parse(notReady.text)).toEqual({ ready: false, reason: "the knowledge base returned no guidelines", sources: [] });
    expect(empty.logs[0]?.outcome).toBe("not ready");
  });

  it("maps a retrieval failure to 502 and missing configuration to 500, still with no-store", async () => {
    const failing = await start({
      retrieve: async () => {
        throw new StageError("guideline retrieval", "knowledge base retrieval failed");
      },
    });
    const res = await send(failing.base, "GET", "/guidelines/status");

    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.parse(res.text)).toEqual({ message: "Status failed at stage 'guideline retrieval': knowledge base retrieval failed" });
    expect(failing.logs[0]?.outcome).toBe("error: guideline retrieval");

    const unconfigured = await start({ config: { knowledgeBaseId: "" } });
    const missing = await send(unconfigured.base, "GET", "/guidelines/status");
    expect(missing.status).toBe(500);
    expect(JSON.parse(missing.text).message).toBe("Status failed at stage 'internal': required configuration is missing");
    expect(unconfigured.retriever.retrieve).not.toHaveBeenCalled();
  });
});
