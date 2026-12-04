import { MAX_BODY_BYTES } from "../lib/common/types";
import { renderMarkdown } from "../lib/output/formats";
import { evaluateVerdict } from "../lib/output/verdict";
import { parseReportRequest } from "../lib/validation/validation";
import { readBody, respondOnce } from "../lib/http/helpers";
import type { RouteContext } from "../lib/http/helpers";

// POST /report: the Markdown report of a finished review's findings.
export async function reportRoute(ctx: RouteContext): Promise<void> {
  await respondOnce(ctx, "Report", {}, async () => {
    const { findings } = parseReportRequest(await readBody(ctx.req, MAX_BODY_BYTES));
    return {
      body: renderMarkdown({ verdict: evaluateVerdict(findings), findings }),
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": 'attachment; filename="quality-gate-report.md"',
      },
      outcome: "ok",
    };
  });
}
