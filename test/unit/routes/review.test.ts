import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_BODY_BYTES } from "../../../src/lib/common/types";
import { StageError } from "../../../src/lib/common/errors";
import { wantsBufferedJson } from "../../../src/routes/review";
import { FAIL_RESULT, PASS_RESULT, REVIEW_BODY, closeServers, lines, send, start } from "../helpers/server";

afterEach(closeServers);

const JSON_ACCEPT = { Accept: "application/json" };

describe("wantsBufferedJson", () => {
  it("buffers only when Accept prefers application/json", () => {
    const cases: Array<[string | undefined, boolean]> = [
      [undefined, false],
      ["*/*", false],
      ["application/x-ndjson", false],
      ["application/json, application/x-ndjson", false],
      ["application/json", true],
      ["application/json; charset=utf-8", true],
      ["text/html, APPLICATION/JSON;q=0.9", true],
    ];

    for (const [accept, expected] of cases) {
      expect(wantsBufferedJson(accept), String(accept)).toBe(expected);
    }
  });
});

describe("POST /review (stream)", () => {
  it("streams NDJSON events and ends with the verdict", async () => {
    const { base, orchestrator, logs } = await start({
      run: async (_diff, emit) => {
        emit({ type: "progress", message: "Retrieved 0 guideline chunk(s)" });
        emit({ type: "verdict", verdict: PASS_RESULT.verdict, findings: PASS_RESULT.findings });
        return PASS_RESULT;
      },
    });
    const res = await send(base, "POST", "/review", REVIEW_BODY);

    expect(res.status).toBe(200);
    expect(res.type).toBe("application/x-ndjson");
    expect(res.headers.get("vary")).toBe("Accept");
    expect(lines(res.text).map((e) => e.type)).toEqual(["progress", "verdict"]);
    expect(orchestrator).toHaveBeenCalledTimes(1);
    expect(logs).toEqual([expect.objectContaining({ method: "POST", path: "/review", status: 200, outcome: "pass" })]);
  });

  it("writes each event as soon as it is emitted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { base } = await start({
      run: async (_diff, emit) => {
        emit({ type: "progress", message: "first" });
        await gate;
        emit({ type: "verdict", verdict: PASS_RESULT.verdict, findings: PASS_RESULT.findings });
        return PASS_RESULT;
      },
    });
    const res = await fetch(`${base}/review`, { method: "POST", body: JSON.stringify(REVIEW_BODY) });
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);

    expect(lines(first).map((e) => e.type)).toEqual(["progress"]);
    release();
    let rest = "";
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += new TextDecoder().decode(r.value);
    expect(lines(rest).map((e) => e.type)).toEqual(["verdict"]);
  });

  it("streams exactly one error event, without calling the orchestrator, for a request it can't review", async () => {
    const cases: Array<[string, Parameters<typeof start>[0], string]> = [
      ['{"diff":', {}, "'request validation': request body is not valid JSON"],
      ["x".repeat(MAX_BODY_BYTES + 1), {}, "'request validation': request body exceeds the size limit"],
      [JSON.stringify(REVIEW_BODY), { config: { modelId: "" } }, "'internal': required configuration is missing"],
    ];

    for (const [body, options, rule] of cases) {
      const { base, orchestrator, logs } = await start(options);
      const res = await send(base, "POST", "/review", body);
      expect(res.status, rule).toBe(200);
      expect(lines(res.text), rule).toEqual([{ type: "error", message: `Review failed at stage ${rule}` }]);
      expect(orchestrator, rule).not.toHaveBeenCalled();
      expect(String(logs[0]?.outcome), rule).toMatch(/^error: /);
    }
  });

  it("aborts the review when the client disconnects", async () => {
    let seen: AbortSignal | undefined;
    const aborted = new Promise<void>((resolve) => {
      void start({
        run: (_diff, emit, signal) => {
          seen = signal;
          emit({ type: "progress", message: "started" });
          return new Promise((_r, reject) =>
            signal.addEventListener("abort", () => {
              resolve();
              reject(new Error("aborted"));
            }),
          );
        },
      }).then(({ base }) => {
        const req = request(`${base}/review`, { method: "POST" }, (res) => {
          res.once("data", () => req.destroy());
        });
        req.on("error", () => {});
        req.end(JSON.stringify(REVIEW_BODY));
      });
    });

    await aborted;
    expect(seen?.aborted).toBe(true);
  });
});

describe("POST /review (buffered JSON)", () => {
  it("returns 200 with only the verdict and the findings, also for a fail verdict", async () => {
    const { base, logs } = await start({
      run: async (_diff, emit) => {
        emit({ type: "progress", message: "Retrieved 3 guideline chunk(s)" });
        emit({ type: "finding", finding: { severity: "error", filePath: "src/app.js", message: "x" } });
        emit({ type: "verdict", verdict: FAIL_RESULT.verdict, findings: FAIL_RESULT.findings });
        return FAIL_RESULT;
      },
    });
    const res = await send(base, "POST", "/review", REVIEW_BODY, JSON_ACCEPT);

    expect(res.status).toBe(200);
    expect(res.type).toBe("application/json");
    expect(res.headers.get("vary")).toBe("Accept");
    expect(JSON.parse(res.text)).toEqual({ verdict: FAIL_RESULT.verdict, findings: FAIL_RESULT.findings });
    expect(logs[0]).toEqual(expect.objectContaining({ status: 200, outcome: "fail" }));
  });

  it("maps errors to 400, 502, and 500, without the error's own text", async () => {
    const retrieval = async () => {
      throw new StageError("guideline retrieval", "knowledge base retrieval failed");
    };
    const unexpected = async () => {
      throw new Error("arn:aws:bedrock:us-east-1:123456789012:knowledge-base/KB12345678");
    };
    const cases: Array<[string, Parameters<typeof start>[0], number, RegExp]> = [
      ['{"diff":', {}, 400, /^Review failed at stage 'request validation': request body is not valid JSON$/],
      [JSON.stringify(REVIEW_BODY), { run: retrieval }, 502, /^Review failed at stage 'guideline retrieval': knowledge base retrieval failed$/],
      [JSON.stringify(REVIEW_BODY), { run: unexpected }, 500, /^Review failed at stage 'internal'/],
    ];

    for (const [body, options, status, message] of cases) {
      const { base, logs } = await start(options);
      const res = await send(base, "POST", "/review", body, JSON_ACCEPT);
      expect(res.status).toBe(status);
      expect(res.headers.get("vary")).toBe("Accept");
      expect(JSON.parse(res.text)).toEqual({ message: expect.stringMatching(message) });
      expect(res.text + JSON.stringify(logs)).not.toContain("arn:");
    }
  });
});
