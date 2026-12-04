import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import type { Config } from "../../../src/lib/common/config";
import type { ReviewResult } from "../../../src/lib/common/types";
import { createHandler } from "../../../src/routes";
import type { Orchestrator } from "../../../src/lib/orchestration/orchestrator";
import type { GuidelineRetrievalService } from "../../../src/lib/guidelines/retrieval";
import { fakeRetriever } from "./fakes";


export const CONFIG: Config = {
  modelId: "model",
  knowledgeBaseId: "KB12345678",
  maxInfoFindings: 10,
  maxPatchBytes: 10_000,
  maxResults: 5,
  maxOutputTokens: 4096,
};

export const PATCH =
  "diff --git a/src/app.js b/src/app.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/app.js\n" +
  "@@ -0,0 +1 @@\n+const amount = parseFloat(req.body.amount);\n";
export const REVIEW_BODY = { diff: { patch: PATCH } };

export const PASS_RESULT: ReviewResult = {
  verdict: { status: "pass", reason: "0 error finding(s)", counts: { info: 0, warning: 0, error: 0 } },
  findings: [],
};

export const FAIL_RESULT: ReviewResult = {
  verdict: { status: "fail", reason: "1 error finding(s)", counts: { info: 0, warning: 0, error: 1 } },
  findings: [],
};

type Run = Orchestrator;
type Retrieve = GuidelineRetrievalService["retrieve"];

const servers: Server[] = [];

export function closeServers(): void {
  for (const s of servers.splice(0)) s.close();
  vi.restoreAllMocks();
}

export async function start(opts: { run?: Run; retrieve?: Retrieve; config?: Partial<Config> } = {}) {
  const orchestrator = vi.fn<Run>(opts.run ?? (async () => PASS_RESULT));
  const retrieve = vi.fn<Retrieve>(
    opts.retrieve ?? (async () => ({ chunks: [], returned: 0, requested: CONFIG.maxResults })),
  );
  const retriever = { retrieve };
  const logs: Array<Record<string, unknown>> = [];
  vi.spyOn(console, "info").mockImplementation((record: Record<string, unknown>) => {
    logs.push(record);
  });
  const handler = createHandler({
    orchestrator,
    retriever: fakeRetriever(retrieve),
    config: { ...CONFIG, ...opts.config },
  });
  const server = createServer((req, res) => void handler(req, res));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, orchestrator, retriever, logs };
}

export async function send(
  base: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, type: res.headers.get("content-type"), text: await res.text() };
}

export const lines = (text: string) =>
  text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as { type: string; message?: string });
