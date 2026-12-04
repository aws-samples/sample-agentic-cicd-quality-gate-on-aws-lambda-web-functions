import type { Finding, Severity, Verdict } from "../common/types";


// Decides the gate result. Fail if any finding has severity `error`, otherwise pass.
export function evaluateVerdict(findings: readonly Finding[]): Verdict {
  const counts: Record<Severity, number> = { info: 0, warning: 0, error: 0 };
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }

  return { status: counts.error > 0 ? "fail" : "pass", reason: `${counts.error} error finding(s)`, counts };
}
