import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "../lib/http/helpers";

// GET /health calls no AWS service and reads no configuration. 
// A failure here is a URL, signature, or permission problem.
export function healthRoute(req: IncomingMessage, res: ServerResponse, done: (status: number, outcome: string) => void): void {
  req.resume();
  sendJson(res, 200, { status: "ok" });
  done(200, "ok");
}
