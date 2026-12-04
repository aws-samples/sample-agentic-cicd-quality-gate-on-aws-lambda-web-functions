import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Severity } from "../../../src/lib/common/types";
import { evaluateVerdict } from "../../../src/lib/output/verdict";

describe("evaluateVerdict", () => {
  it("fails only on an error finding, over random findings", () => {
    const severities = fc.array(fc.constantFrom<Severity>("info", "warning", "error"));

    fc.assert(
      fc.property(severities, (list) => {
        const v = evaluateVerdict(list.map((severity) => ({ severity, filePath: "app.js", message: "m" })));
        const count = (s: Severity) => list.filter((x) => x === s).length;

        expect(v.status).toBe(count("error") > 0 ? "fail" : "pass");
        expect(v.counts).toEqual({ info: count("info"), warning: count("warning"), error: count("error") });
        expect(v.reason).toBe(`${count("error")} error finding(s)`);
      }),
    );
  });
});
