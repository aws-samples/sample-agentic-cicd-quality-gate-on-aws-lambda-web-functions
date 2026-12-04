// ---------------------------------------------------------------------------
// Constants and Limits
// ---------------------------------------------------------------------------

// Content types of the gate's responses.
export const JSON_TYPE = "application/json";
export const NDJSON_TYPE = "application/x-ndjson";

// Request body of POST /review and POST /report.
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

// Text of one finding.
export const MAX_MESSAGE_CHARS = 2000;
export const MAX_FIX_CHARS = 2000;
export const MAX_GUIDELINE_CHARS = 500;

// The POST /report body
export const MAX_FINDINGS = 1000;
export const MAX_PATH_CHARS = 1024;
export const MAX_URI_CHARS = 2048;

// The list of severities.
export const SEVERITIES = ["info", "warning", "error"] as const;

// ---------------------------------------------------------------------------
// CodeDiff: the diff the gate reviews.
// ---------------------------------------------------------------------------

export interface ChangedFile {
  path: string;
  changeType: "added" | "modified" | "deleted";
  addedLines: number[];
}

export interface CodeDiff {
  patch: string;
  changedFiles: ChangedFile[];
}

// ---------------------------------------------------------------------------
// Guidelines: the chunks the knowledge base returns.
// ---------------------------------------------------------------------------

export interface GuidelineChunk {
  id: string;
  text: string;
  sourceUri?: string;
}

export interface GuidelineSet {
  chunks: GuidelineChunk[];
}

// ---------------------------------------------------------------------------
// Reasoning: model input.
// ---------------------------------------------------------------------------

export interface ReasoningInput {
  diff: CodeDiff;
  guidelines: GuidelineSet;
  modelId: string;
  maxInfoFindings: number;
}

// ---------------------------------------------------------------------------
// Shared: Severity and Finding, used by reasoning, the report, and events.
// ---------------------------------------------------------------------------

export type Severity = (typeof SEVERITIES)[number];

export interface Finding {
  severity: Severity;
  filePath: string;
  line?: number;
  chunkId?: string;
  message: string;
  suggestedFix?: string;
  guideline?: string;
  citationUri?: string;
}

// ---------------------------------------------------------------------------
// ReviewResult: the outcome of a review.
// ---------------------------------------------------------------------------

export interface Verdict {
  status: "pass" | "fail";
  reason: string;
  counts: Record<Severity, number>;
}

export interface ReviewResult {
  verdict: Verdict;
  findings: Finding[];
}

// ---------------------------------------------------------------------------
// ReviewEvent: one NDJSON line streamed to the pipeline, and the Emit callback.
// ---------------------------------------------------------------------------

export type ReviewEvent =
  | { type: "progress"; message: string }
  | { type: "finding"; finding: Finding }
  | { type: "verdict"; verdict: Verdict; findings: Finding[] }
  | { type: "error"; message: string };

export type Emit = (event: ReviewEvent) => void;
