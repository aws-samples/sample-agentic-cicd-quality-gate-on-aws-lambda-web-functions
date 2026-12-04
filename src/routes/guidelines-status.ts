import { requireConfig } from "../lib/common/config";
import type { GuidelineRetrievalService } from "../lib/guidelines/retrieval";
import { summarizeGuidelines } from "../lib/guidelines/status";
import { JSON_TYPE } from "../lib/common/types";
import { respondOnce } from "../lib/http/helpers";
import type { RouteContext } from "../lib/http/helpers";

// GET /guidelines/status: whether the guideline set is ready for reviews.
// A set that isn't ready is still a 200 answer: clients check `.ready`.
export async function guidelinesStatusRoute(ctx: RouteContext, retriever: GuidelineRetrievalService): Promise<void> {
  ctx.req.resume();
  
  await respondOnce(ctx, "Status", { "Cache-Control": "no-store" }, async (signal) => {
    requireConfig(ctx.config);
    const status = summarizeGuidelines(await retriever.retrieve(signal));
    return {
      body: JSON.stringify(status),
      headers: { "Content-Type": JSON_TYPE },
      outcome: status.ready ? "ready" : "not ready",
    };
  });
}
