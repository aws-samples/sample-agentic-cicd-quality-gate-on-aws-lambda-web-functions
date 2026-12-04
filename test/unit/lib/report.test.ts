import { describe, expect, it } from "vitest";
import type { Finding, Verdict } from "../../../src/lib/common/types";
import { renderMarkdown } from "../../../src/lib/output/formats";

const FAIL: Verdict = { status: "fail", reason: "1 error finding(s)", counts: { info: 1, warning: 1, error: 1 } };
const PASS: Verdict = { status: "pass", reason: "0 error finding(s)", counts: { info: 0, warning: 0, error: 0 } };

describe("renderMarkdown", () => {
  it("puts the verdict only in the title, then the counts, and says when there are no findings", () => {
    const md = renderMarkdown({ verdict: PASS, findings: [] });

    expect(md).toMatch(/^# Review result: PASS\n\n\| \*\*Error\*\* \| \*\*Warning\*\* \| \*\*Info\*\* \|\n\|---\|---\|---\|\n\| 0 \| 0 \| 0 \|\n/);
    expect(md.match(/PASS/g)).toHaveLength(1);
    expect(md).toContain("No findings.");
  });

  it("puts each finding in one numbered row, errors first, and links only an https source", () => {
    const findings: Finding[] = [
      { severity: "info", filePath: "a.js", message: "Info finding" },
      { severity: "warning", filePath: "c.js", message: "Whole-file finding", citationUri: "s3://bucket/guidelines/x.md" },
      {
        severity: "error",
        filePath: "b.js",
        line: 3,
        message: "Calls the ledger directly",
        guideline: "Never call the payments ledger HTTP API directly.",
        suggestedFix: "Use LedgerClient",
        citationUri: "https://bucket.s3.amazonaws.com/guidelines/service-conventions.md",
      },
    ];
    const md = renderMarkdown({ verdict: FAIL, findings });

    expect(md).toContain("| **#** | **Severity** | **Location** | **Finding** | **Guideline** | **Suggested fix** | **Source** |");
    expect(md).toContain(
      "| 1 | ERROR | `b.js:3` | Calls the ledger directly | Never call the payments ledger HTTP API directly. | Use LedgerClient | [service-conventions.md](<https://bucket.s3.amazonaws.com/guidelines/service-conventions.md>) |",
    );
    expect(md).toContain("| 2 | WARNING | `c.js` | Whole-file finding |  |  | x.md |");
    expect(md).toContain("| 3 | INFO | `a.js` | Info finding |");
    expect(md.match(/FAIL/g)).toHaveLength(1);
    expect(findings[0]?.severity).toBe("info");
  });

  it("escapes text that would break the table or render as HTML", () => {
    const findings: Finding[] = [{ severity: "error", filePath: "b.js", message: "one\ntwo | three", guideline: "Name files <resource>.js & more." }];

    expect(renderMarkdown({ verdict: FAIL, findings })).toContain("| one two \\| three | Name files &lt;resource&gt;.js &amp; more. |");
  });

  it("escapes a file path that can't go in a code span because it holds a backtick", () => {
    const findings: Finding[] = [{ severity: "error", filePath: "a`<img src=x onerror=alert(1)>.js", line: 2, message: "m" }];
    const md = renderMarkdown({ verdict: FAIL, findings });

    expect(md).toContain("| 1 | ERROR | a`&lt;img src=x onerror=alert(1)&gt;.js:2 | m |");
    expect(md).not.toContain("<img");
  });
});
