import { requireConfig } from "../lib/common/config";
import { toSafeMessage } from "../lib/common/errors";
import type { Emit, ReviewEvent } from "../lib/common/types";
import type { Orchestrator } from "../lib/orchestration/orchestrator";
import { parseAndValidate } from "../lib/validation/validation";
import { JSON_TYPE, MAX_BODY_BYTES, NDJSON_TYPE } from "../lib/common/types";
import { readBody, respondOnce, stageOf, watchDisconnect } from "../lib/http/helpers";
import type { RouteContext } from "../lib/http/helpers";

// Buffered JSON only when the client asks for JSON and not for NDJSON.
export function wantsBufferedJson(accept: string | undefined): boolean {
  const types = (accept ?? "")
    .split(",")
    .map((part) => (part.split(";")[0] ?? "").trim().toLowerCase())
    .filter((t) => t.length > 0);
  return types.includes(JSON_TYPE) && !types.includes(NDJSON_TYPE);
}

// POST /review: one handler, two response modes chosen per request by the Accept header.
export async function reviewRoute(ctx: RouteContext, orchestrator: Orchestrator): Promise<void> {
  if (wantsBufferedJson(ctx.req.headers.accept)) return reviewBuffered(ctx, orchestrator);
  return reviewStream(ctx, orchestrator);
}

// Returns one JSON body with a real status code.
async function reviewBuffered(ctx: RouteContext, orchestrator: Orchestrator): Promise<void> {
  await respondOnce(ctx, "Review", { Vary: "Accept" }, async (signal) => {
    requireConfig(ctx.config);
    const diff = parseAndValidate(await readBody(ctx.req, MAX_BODY_BYTES), ctx.config);
    
    // The orchestrator streams events through emit.
    const result = await orchestrator(diff, () => {}, signal);
    return {
      body: JSON.stringify({ verdict: result.verdict, findings: result.findings }),
      headers: { "Content-Type": JSON_TYPE },
      outcome: result.verdict.status,
    };
  });
}

// NDJSON stream.
async function reviewStream(ctx: RouteContext, orchestrator: Orchestrator): Promise<void> {
  const { req, res, config } = ctx;
  const disconnected = watchDisconnect(ctx);
  
  res.writeHead(200, { "Content-Type": NDJSON_TYPE, Vary: "Accept" });
  // Send the status line now, so the pipeline sees the response start before the first event.
  res.flushHeaders();

  // Invariant: one terminal event, and the stream ends exactly once.
  // After an `error` event, or after the stream has ended, emit is a no-op so nothing can be
  // written after the terminal event (for example by a late callback from a cancelled call).
  let terminated = false;
  let ended = false;
  let outcome = "error: internal";
  const emit: Emit = (e: ReviewEvent): void => {
    if (terminated || ended || res.destroyed) return;
    if (e.type === "error") terminated = true;
    res.write(JSON.stringify(e) + "\n");
  };

  try {
    requireConfig(config);
    const diff = parseAndValidate(await readBody(req, MAX_BODY_BYTES), config);
    const result = await orchestrator(diff, emit, disconnected);
    outcome = result.verdict.status;
  } catch (err) {
    req.resume();
    outcome = `error: ${stageOf(err)}`;
    emit({ type: "error", message: toSafeMessage(err, "Review") });
  } finally {
    if (!ended) {
      ended = true;
      res.end();
    }
  }
  ctx.done(200, disconnected.aborted ? "client disconnected" : outcome);
}
