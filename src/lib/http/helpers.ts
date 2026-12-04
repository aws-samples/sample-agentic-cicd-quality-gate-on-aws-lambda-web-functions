import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "../common/config";
import { StageError, toSafeMessage } from "../common/errors";
import type { Action, Stage } from "../common/errors";
import { JSON_TYPE } from "../common/types";


// HTTP status of every JSON (non-streamed) error response. A streamed /review reports errors in
// the stream instead, because its status line is sent before the review starts.
export const ERROR_STATUS: Record<Stage, number> = {
  "request validation": 400,
  "guideline retrieval": 502,
  reasoning: 500,
  internal: 500,
};

// What a route needs from the listener.
export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  config: Config;
  done: (status: number, outcome: string) => void;
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, { "Content-Type": JSON_TYPE });
  res.end(JSON.stringify(payload));
}

// Reads the request body up to `limit` bytes.
export function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(new StageError("request validation", "request body exceeds the size limit"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => reject(new StageError("request validation", "request body could not be read")));
  });
}


export function stageOf(err: unknown): Stage {
  return err instanceof StageError ? err.stage : "internal";
}

// A Web Function owns the connection, so the gate sees when the client goes away (for example, a
// cancelled job) and stops the Bedrock calls instead of paying for an answer that nobody reads.
export function watchDisconnect(ctx: RouteContext): AbortSignal {
  const disconnect = new AbortController();
  ctx.res.on("close", () => {
    if (!ctx.res.writableFinished) disconnect.abort();
  });
  return disconnect.signal;
}

export interface RouteResult {
  body: string;
  headers: Record<string, string>;
  outcome: string;
}

// Wraps a non-streamed route
export async function respondOnce(
  ctx: RouteContext,
  action: Action,
  commonHeaders: Record<string, string>,
  work: (signal: AbortSignal) => Promise<RouteResult>,
): Promise<void> {
  const disconnected = watchDisconnect(ctx);
  let statusCode = 200;
  let result: RouteResult;
  try {
    result = await work(disconnected);
  } catch (err) {
    ctx.req.resume();
    statusCode = err instanceof StageError ? ERROR_STATUS[err.stage] : 500;
    result = {
      body: JSON.stringify({ message: toSafeMessage(err, action) }),
      headers: { "Content-Type": JSON_TYPE },
      outcome: `error: ${stageOf(err)}`,
    };
  }
  if (disconnected.aborted) {
    ctx.done(499, "client disconnected");
    return;
  }
  ctx.res.writeHead(statusCode, { ...result.headers, ...commonHeaders });
  ctx.res.end(result.body);
  ctx.done(statusCode, result.outcome);
}
