import { describe, expect, it } from "vitest";
import { StageError } from "../../../src/lib/common/errors";
import { parseAndValidate, parseReportRequest } from "../../../src/lib/validation/validation";

const HUNK = "@@ -1 +1 @@\n-a\n+b\n";
const modified = (p: string) => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n${HUNK}`;
const request = (patch: unknown, extra: Record<string, unknown> = {}) => ({ diff: { patch, ...extra } });
const config = { maxPatchBytes: 1000 } as Parameters<typeof parseAndValidate>[1];

function errorOf(fn: () => unknown): StageError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(StageError);
    return e as StageError;
  }
  throw new Error("expected a StageError");
}

describe("parseAndValidate", () => {
  it("takes the changed files from the patch, never from the client", () => {
    const fake = [{ path: "evil.js", changeType: "added" }];
    const diff = parseAndValidate(request(modified("a.js"), { changedFiles: fake }), config);

    expect(diff.changedFiles).toEqual([{ path: "a.js", changeType: "modified", addedLines: [1] }]);
  });

  it("rejects an unsafe changed file path without echoing it", () => {
    const controlChar = 'diff --git "a/x\\ny.js" "b/x\\ny.js"\nnew file mode 100644\n--- /dev/null\n+++ "b/x\\ny.js"\n@@ -0,0 +1 @@\n+a\n';
    const cases = {
      "'..' segment": modified("../etc/passwd"),
      "absolute path": modified("/etc/passwd"),
      "drive letter": modified("C:/etc/passwd"),
      "control character": controlChar,
    };

    for (const [name, patch] of Object.entries(cases)) {
      const error = errorOf(() => parseAndValidate(request(patch), config));
      expect(error.message, name).toContain("must be a relative path");
      expect(error.message, name).not.toContain("passwd");
    }
  });

  it("rejects a body it can't review as one request validation error", () => {
    const cases = {
      "non-object body": "[]",
      "invalid JSON": "{",
      "missing patch": { diff: {} },
      "blank patch": request("  \n"),
      "oversized patch": request(modified("a.js") + "x".repeat(2000)),
      "no changed file": request("not a diff\n"),
    };

    for (const [name, body] of Object.entries(cases)) {
      expect(errorOf(() => parseAndValidate(body, config)).stage, name).toBe("request validation");
    }
  });
});

describe("parseReportRequest", () => {
  const finding = { severity: "error", filePath: "src/app.js", line: 3, message: "Calls the ledger directly" };
  const withFinding = (change: Record<string, unknown>) => ({ findings: [{ ...finding, ...change }] });

  it("keeps the known fields, drops unknown ones, and ignores the client's verdict", () => {
    const known = { guideline: "Use LedgerClient", citationUri: "s3://b/g.md", suggestedFix: "Use it" };
    const input = parseReportRequest({ verdict: { status: "pass" }, findings: [{ ...finding, ...known, id: "f1" }] });

    expect(input).toEqual({ findings: [{ ...finding, ...known }] });
  });

  it("rejects an invalid finding with a fixed message that doesn't echo it", () => {
    const cases: Array<[unknown, string]> = [
      [{ findings: {} }, "findings must be an array"],
      [{ findings: Array(1001).fill(finding) }, "findings must have at most 1000 items"],
      [{ findings: ["x"] }, "each finding must be an object"],
      [withFinding({ severity: "fatal" }), "finding.severity must be info, warning, or error"],
      [withFinding({ filePath: "../etc/passwd" }), "finding.filePath must be a relative path"],
      [withFinding({ filePath: "a/".repeat(600) + "x" }), "finding.filePath must be a relative path"],
      [withFinding({ message: " " }), "finding.message must be a non-empty string"],
      [withFinding({ message: "m".repeat(2001) }), "finding.message must be a non-empty string"],
      [withFinding({ line: 0 }), "finding.line must be a positive integer"],
      [withFinding({ line: 1.5 }), "finding.line must be a positive integer"],
      [withFinding({ suggestedFix: "f".repeat(2001) }), "finding.suggestedFix must be a string of at most 2000"],
      [withFinding({ guideline: "g".repeat(501) }), "finding.guideline must be a string of at most 500"],
      [withFinding({ citationUri: "u".repeat(2049) }), "finding.citationUri must be a string of at most 2048"],
    ];

    for (const [input, rule] of cases) {
      const message = errorOf(() => parseReportRequest(input)).message;
      expect(message, rule).toContain(rule);
      expect(message, rule).not.toContain("passwd");
    }
  });
});
