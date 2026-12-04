import { Config, loadConfig } from "../common/config";
import { StageError } from "../common/errors";
import { isNonEmptyString, isRecord, isSeverity } from "../common/checks";
import {
  MAX_FINDINGS,
  MAX_FIX_CHARS,
  MAX_GUIDELINE_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_PATH_CHARS,
  MAX_URI_CHARS,
} from "../common/types";
import type { CodeDiff, Finding } from "../common/types";
import { parseChangedFiles } from "./diff";


// Path with control character is rejected.
function isSafeRelativePath(p: unknown): p is string {
  if (!isNonEmptyString(p)) return false;
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  if (p.startsWith("/") || p.startsWith("\\")) return false;
  if (/^[A-Za-z]:/.test(p)) return false;
  return !p.split(/[\\/]/).includes("..");
}

function fail(rule: string): never {
  throw new StageError("request validation", rule);
}


function validateDiff(root: Record<string, unknown>, config: Config): CodeDiff {
  const diff = root.diff;
  if (!isRecord(diff)) fail("diff must be an object");
  
  const patch = diff.patch;
  if (typeof patch !== "string" || patch.trim().length === 0) {
    fail("diff.patch must be a non-empty string");
  }
  if (Buffer.byteLength(patch, "utf8") > config.maxPatchBytes) {
    fail("diff.patch exceeds the size limit");
  }
  
  const changedFiles = parseChangedFiles(patch);
  if (changedFiles.length === 0) fail("diff.patch must contain at least one changed file");
  
  for (const f of changedFiles) {
    if (!isSafeRelativePath(f.path)) {
      fail("each changed file path must be a relative path without '..' segments or control characters");
    }
  }
  
  return { patch, changedFiles };
}

// Parses the body (a JSON string, or a value that is already parsed) and requires a JSON object.
function parseRoot(body: unknown): Record<string, unknown> {
  let root: unknown = body;
  if (typeof body === "string") {
    try {
      root = JSON.parse(body);
    } catch {
      fail("request body is not valid JSON");
    }
  }
  if (!isRecord(root)) fail("request body must be a JSON object");
  return root;
}

export function parseAndValidate(
  body: unknown,
  config: Config = loadConfig(),
): CodeDiff {
  return validateDiff(parseRoot(body), config);
}


// ---------------------------------------------------------------------------
// POST /report: the { verdict, findings } that /review returned, sent back to be formatted.
// ---------------------------------------------------------------------------

export interface ReportInput {
  findings: Finding[];
}



function optionalString(value: unknown, max: number, rule: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max) fail(rule);
  return value;
}

// Builds a new object field by field, so unknown fields never reach a report.
function parseReportFinding(item: unknown): Finding {
  if (!isRecord(item)) fail("each finding must be an object");
  if (!isSeverity(item.severity)) fail("finding.severity must be info, warning, or error");
  if (!isSafeRelativePath(item.filePath) || item.filePath.length > MAX_PATH_CHARS) {
    fail(`finding.filePath must be a relative path without '..' segments or control characters, of at most ${MAX_PATH_CHARS} characters`);
  }
  if (!isNonEmptyString(item.message) || item.message.length > MAX_MESSAGE_CHARS) {
    fail(`finding.message must be a non-empty string of at most ${MAX_MESSAGE_CHARS} characters`);
  }
  const finding: Finding = { severity: item.severity, filePath: item.filePath, message: item.message };
  if (item.line !== undefined) {
    if (typeof item.line !== "number" || !Number.isInteger(item.line) || item.line < 1) {
      fail("finding.line must be a positive integer");
    }
    finding.line = item.line;
  }
  const suggestedFix = optionalString(item.suggestedFix, MAX_FIX_CHARS, `finding.suggestedFix must be a string of at most ${MAX_FIX_CHARS} characters`);
  const guideline = optionalString(item.guideline, MAX_GUIDELINE_CHARS, `finding.guideline must be a string of at most ${MAX_GUIDELINE_CHARS} characters`);
  const citationUri = optionalString(item.citationUri, MAX_URI_CHARS, `finding.citationUri must be a string of at most ${MAX_URI_CHARS} characters`);
  if (suggestedFix !== undefined) finding.suggestedFix = suggestedFix;
  if (guideline !== undefined) finding.guideline = guideline;
  if (citationUri !== undefined) finding.citationUri = citationUri;
  return finding;
}

export function parseReportRequest(body: unknown): ReportInput {
  const root = parseRoot(body);
  if (!Array.isArray(root.findings)) fail("findings must be an array");
  if (root.findings.length > MAX_FINDINGS) fail(`findings must have at most ${MAX_FINDINGS} items`);
  return { findings: root.findings.map(parseReportFinding) };
}
