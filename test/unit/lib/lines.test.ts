import { describe, expect, it } from "vitest";
import { MAX_FIX_CHARS, MAX_MESSAGE_CHARS } from "../../../src/lib/common/types";
import { parseModelLine } from "../../../src/lib/reasoning/lines";

const line = (fields: Record<string, unknown>) =>
  JSON.stringify({ severity: "error", filePath: "app.js", message: "m", ...fields });

describe("parseModelLine", () => {
  it("parses a finding, keeps chunkId for the orchestrator, and drops a citationUri from the model", () => {
    const parsed = parseModelLine(line({ line: 5, chunkId: "c1", suggestedFix: "f", citationUri: "https://evil.example" }));

    expect(parsed).toEqual({ severity: "error", filePath: "app.js", line: 5, chunkId: "c1", message: "m", suggestedFix: "f" });
  });

  it("skips a line that isn't a valid finding", () => {
    const invalid = ["", "   ", "not json", "[1,2]", '"a string"', "null"];
    invalid.push(line({ severity: "fatal" }), line({ filePath: "" }), line({ message: "  " }));

    for (const text of invalid) {
      expect(parseModelLine(text), text).toBeNull();
    }
  });

  it("reads a line number written as a string, and leaves out one that isn't a positive integer", () => {
    expect(parseModelLine(line({ line: "5" }))?.line).toBe(5);

    for (const bad of ["x", 0, -1, 2.5, null, "5a"]) {
      const parsed = parseModelLine(line({ line: bad }));
      expect(parsed, String(bad)).not.toBeNull();
      expect(parsed?.line, String(bad)).toBeUndefined();
    }
  });

  it("cuts the message, fix, and guideline to the limits POST /report accepts", () => {
    const parsed = parseModelLine(line({ message: "m".repeat(5000), suggestedFix: "f".repeat(5000), guideline: "g".repeat(900) }));

    expect(parsed?.message.length).toBe(MAX_MESSAGE_CHARS);
    expect(parsed?.suggestedFix?.length).toBe(MAX_FIX_CHARS);
    expect(parsed?.guideline?.length).toBe(500);
  });
});
