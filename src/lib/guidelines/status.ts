import type { RetrievedChunks } from "./retrieval";

const NO_GUIDELINES = "the knowledge base returned no guidelines";
const CORPUS_TOO_LARGE = "the guideline corpus is larger than one review can load";


// The GET /guidelines/status response body.
export interface GuidelineStatus {
  ready: boolean;
  reason?: string;
  sources: string[];
}

export function checkGuidelineSet(page: RetrievedChunks): string | undefined {
  if (page.chunks.length === 0) return NO_GUIDELINES;
  if (page.returned >= page.requested) return CORPUS_TOO_LARGE;
  return undefined;
}

// The GET /guidelines/status answer for one Retrieve page.
export function summarizeGuidelines(page: RetrievedChunks): GuidelineStatus {
  const reason = checkGuidelineSet(page);
  const sources = [...new Set(page.chunks.flatMap((c) => (c.sourceUri ? [c.sourceUri] : [])))].sort();
  return { ready: reason === undefined, ...(reason !== undefined ? { reason } : {}), sources };
}
