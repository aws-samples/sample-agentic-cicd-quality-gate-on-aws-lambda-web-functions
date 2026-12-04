import { afterEach, describe, expect, it } from "vitest";
import { PASS_RESULT, PATCH, REVIEW_BODY, closeServers, lines, send, start } from "../helpers/server";

afterEach(closeServers);

describe("routing", () => {
  it("GET /health returns ok without calling any AWS service", async () => {
    const { base, retriever, orchestrator } = await start();
    const res = await send(base, "GET", "/health");

    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ status: "ok" });
    expect(retriever.retrieve).not.toHaveBeenCalled();
    expect(orchestrator).not.toHaveBeenCalled();
  });

  it("matches the method and the exact path, ignoring the query string, and answers 404 otherwise", async () => {
    const { base, retriever } = await start();
    const cases: Array<[string, string, number]> = [
      ["POST", "/review?source=test", 200],
      ["POST", "/review/", 404],
      ["POST", "/Review", 404],
      ["GET", "/review", 404],
      ["GET", "/report", 404],
      ["POST", "/guidelines/status", 404],
      ["POST", "/guidelines", 404],
    ];

    for (const [method, path, status] of cases) {
      const res = await send(base, method, path, method === "POST" ? REVIEW_BODY : undefined);
      expect(res.status, `${method} ${path}`).toBe(status);
      if (status === 404) expect(JSON.parse(res.text), `${method} ${path}`).toEqual({ message: "Not found" });
    }
    expect(retriever.retrieve).not.toHaveBeenCalled();
  });

  it("serves concurrent reviews from one server without mixing their streams", async () => {
    const { base } = await start({
      run: async (diff, emit) => {
        await new Promise((r) => setTimeout(r, 20));
        emit({ type: "progress", message: diff.changedFiles[0]?.path ?? "" });
        await new Promise((r) => setTimeout(r, 20));
        emit({ type: "verdict", verdict: PASS_RESULT.verdict, findings: PASS_RESULT.findings });
        return PASS_RESULT;
      },
    });
    const body = (file: string) => ({ diff: { patch: PATCH.replaceAll("src/app.js", file) } });
    const results = await Promise.all(["a.js", "b.js", "c.js"].map((file) => send(base, "POST", "/review", body(file))));

    results.forEach((r, i) => {
      const events = lines(r.text);
      expect(events.map((e) => e.type)).toEqual(["progress", "verdict"]);
      expect(events[0]?.message).toBe(["a.js", "b.js", "c.js"][i]);
    });
  });
});
