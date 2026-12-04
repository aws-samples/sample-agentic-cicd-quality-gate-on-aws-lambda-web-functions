import { SEVERITIES } from "./types";
import type { Severity } from "./types";


export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

export function isSeverity(v: unknown): v is Severity {
  return (SEVERITIES as readonly unknown[]).includes(v);
}
