import { isNonEmptyString, isRecord, isSeverity } from "../common/checks";
import { MAX_FIX_CHARS, MAX_GUIDELINE_CHARS, MAX_MESSAGE_CHARS } from "../common/types";
import type { Finding } from "../common/types";


// Return only the formated output
// Malformed or off-format line must not fail the whole review.
export function parseModelLine(line: string): Finding | null {
  const text = line.trim();
  if (text.length === 0) return null;

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;

  if (!isSeverity(value.severity)) return null;
  if (!isNonEmptyString(value.filePath) || !isNonEmptyString(value.message)) return null;

  // Text is cut to the finding limits, so one finding can't bloat the report
  const finding: Finding = {
    severity: value.severity,
    filePath: value.filePath,
    message: value.message.slice(0, MAX_MESSAGE_CHARS),
  };
  
  const lineNo = typeof value.line === "string" && /^\d+$/.test(value.line.trim()) ? Number(value.line) : value.line;
  if (typeof lineNo === "number" && Number.isInteger(lineNo) && lineNo > 0) finding.line = lineNo;
  if (typeof value.chunkId === "string") finding.chunkId = value.chunkId;
  if (typeof value.suggestedFix === "string") finding.suggestedFix = value.suggestedFix.slice(0, MAX_FIX_CHARS);
  if (typeof value.guideline === "string" && value.guideline.trim().length > 0) {
    finding.guideline = value.guideline.trim().slice(0, MAX_GUIDELINE_CHARS);
  }
  // citationUri comes from toReportFinding in the orchestrator
  return finding;
}
