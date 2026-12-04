import { afterEach, describe, expect, it } from "vitest";
import { MAX_BODY_BYTES } from "../../../src/lib/common/types";
import type { Finding, Verdict } from "../../../src/lib/common/types";
import { closeServers, send, start } from "../helpers/server";

afterEach(closeServers);

const FINDINGS: Finding[] = [
  { severity: "error", filePath: "src/app.js", line: 5, message: "Calls the ledger directly", suggestedFix: "Use LedgerClient" },
  { severity: "warning", filePath: "src/app.js", message: "Prefer formatMoney()" },
];
const CLAIMED_PASS: Verdict = { status: "pass", reason: "edited", counts: { info: 0, warning: 0, error: 0 } };

describe("POST /report", () => {
  it("returns the Markdown report, without any AWS configuration or call", async () => {
    const { base, orchestrator, retriever, logs } = await start({ config: { modelId: "", knowledgeBaseId: "" } });
    const res = await send(base, "POST", "/report", { verdict: CLAIMED_PASS, findings: FINDINGS });

    expect(res.status).toBe(200);
    expect(res.type).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="quality-gate-report.md"');
    expect(orchestrator).not.toHaveBeenCalled();
    expect(retriever.retrieve).not.toHaveBeenCalled();
    expect(logs[0]).toEqual(expect.objectContaining({ path: "/report", status: 200, outcome: "ok" }));
  });

  it("recomputes the verdict from the findings and ignores the client's verdict", async () => {
    const { base } = await start();
    const res = await send(base, "POST", "/report", { verdict: CLAIMED_PASS, findings: FINDINGS });

    expect(res.text).toMatch(/^# Review result: FAIL/);
    expect(res.text).toContain("| **Error** | **Warning** | **Info** |\n|---|---|---|\n| 1 | 1 | 0 |");
  });

  it("rejects an invalid or oversized body with 400 and a fixed message", async () => {
    const cases: Array<[unknown, string]> = [
      [{ findings: [{ severity: "fatal" }] }, "finding.severity must be info, warning, or error"],
      ["x".repeat(MAX_BODY_BYTES + 1), "request body exceeds the size limit"],
    ];

    for (const [body, rule] of cases) {
      const { base, logs } = await start();
      const res = await send(base, "POST", "/report", body);
      expect(res.status, rule).toBe(400);
      expect(res.headers.get("content-disposition"), rule).toBeNull();
      expect(JSON.parse(res.text), rule).toEqual({ message: `Report failed at stage 'request validation': ${rule}` });
      expect(logs[0]?.outcome, rule).toBe("error: request validation");
    }
  });
});
