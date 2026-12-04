import { createServer } from "node:http";
import { BedrockAgentRuntimeClient } from "@aws-sdk/client-bedrock-agent-runtime";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { loadConfig } from "./lib/common/config";
import { JSON_TYPE } from "./lib/common/types";
import { createHandler } from "./routes";
import { createOrchestrator } from "./lib/orchestration/orchestrator";
import { ReasoningService } from "./lib/reasoning/service";
import { GuidelineRetrievalService } from "./lib/guidelines/retrieval";


const config = loadConfig();
const retrieval = new GuidelineRetrievalService(new BedrockAgentRuntimeClient({}), config.knowledgeBaseId, config.maxResults);
const reasoning = new ReasoningService(new BedrockRuntimeClient({}), config);
const orchestrator = createOrchestrator(retrieval, reasoning, config);
const handler = createHandler({ orchestrator, retriever: retrieval, config });

const server = createServer((req, res) => {
  handler(req, res).catch(() => {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": JSON_TYPE });
      res.end(JSON.stringify({ message: "Internal error" }));
    } else {
      res.end();
    }
  });
});

// Lambda sets AWS_LAMBDA_HTTP_ENDPOINT ("host:port") and routes requests there.
const [host, port] = (process.env.AWS_LAMBDA_HTTP_ENDPOINT ?? "127.0.0.1:3000").split(":");
server.listen(Number(port), host, () => {
  console.info({ message: "quality gate listening", host, port: Number(port) });
});

// Lambda sends SIGTERM before it removes an environment and allows 1 second for cleanup.
process.on("SIGTERM", () => {
  server.close();
  process.exit(0);
});
