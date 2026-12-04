export type Stage =
  | "request validation"
  | "guideline retrieval"
  | "reasoning"
  | "internal";

export class StageError extends Error {
  readonly stage: Stage;
  readonly rule: string;

  constructor(stage: Stage, rule: string) {
    super(`${stage}: ${rule}`);
    this.name = "StageError";
    this.stage = stage;
    this.rule = rule;
  }
}

export type Action = "Review" | "Report" | "Status";
export function toSafeMessage(err: unknown, action: Action = "Review"): string {
  if (err instanceof StageError) {
    return `${action} failed at stage '${err.stage}': ${err.rule}`;
  }
  return `${action} failed at stage 'internal': unexpected error`;
}
