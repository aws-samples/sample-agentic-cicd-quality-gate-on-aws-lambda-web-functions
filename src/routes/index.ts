import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "../lib/common/config";
import type { Orchestrator } from "../lib/orchestration/orchestrator";
import type { GuidelineRetrievalService } from "../lib/guidelines/retrieval";
import { guidelinesStatusRoute } from "./guidelines-status";
import { healthRoute } from "./health";
import { reportRoute } from "./report";
import { reviewRoute } from "./review";
import { sendJson } from "../lib/http/helpers";
import type { RouteContext } from "../lib/http/helpers";

export interface HandlerDeps {
  orchestrator: Orchestrator;
  retriever: GuidelineRetrievalService;
  config: Config;
}

interface RequestLog {
  method: string;
  path: string;
  status: number;
  outcome: string;
  durationMs: number;
}

export type RequestListener = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function createHandler(deps: HandlerDeps): RequestListener {
  return async (req, res) => {
    // For the logged duration.
    const startedAt = Date.now();
    const method = req.method ?? "";
    
    // Exact, case-sensitive comparison of the path without the query string.
    const path = (req.url ?? "").split("?")[0] ?? "";
    const done = (status: number, outcome: string): void => {
      const record: RequestLog = { method, path, status, outcome, durationMs: Date.now() - startedAt };
      console.info(record);
    };
    const context = (): RouteContext => ({ req, res, config: deps.config, done });

    if (method === "GET" && path === "/health") return healthRoute(req, res, done);
    if (method === "GET" && path === "/guidelines/status") return guidelinesStatusRoute(context(), deps.retriever);
    if (method === "POST" && path === "/review") return reviewRoute(context(), deps.orchestrator);
    if (method === "POST" && path === "/report") return reportRoute(context());

    req.resume();
    sendJson(res, 404, { message: "Not found" });
    done(404, "not found");
  };
}
