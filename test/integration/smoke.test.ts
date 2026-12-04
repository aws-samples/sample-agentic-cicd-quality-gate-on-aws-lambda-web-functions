// Runs only when QUALITY_GATE_URL is set.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";


// =================================================================================================
// Constants and types
// =================================================================================================

const GATE_URL = process.env.QUALITY_GATE_URL?.replace(/\/+$/, "") ?? "";
const REGION = process.env.AWS_REGION ?? "";
const ROOT = resolve(__dirname, "../..");
const SCRIPT = join(ROOT, "scripts/quality-gate.sh");

const BAD_APP = readFileSync(join(ROOT, "samples/fixtures/bad/app.js"), "utf8");
const CLEAN_APP = readFileSync(join(ROOT, "samples/fixtures/clean/app.js"), "utf8");

const SCRIPT_TIMEOUT_MS = 15 * 60 * 1000;
const CURL_TIMEOUT_SECONDS = 120;

const STATUS_MARKER = "\nHTTP_STATUS:";
const EVENT_TYPES = new Set(["progress", "finding", "verdict", "error"]);

type GateEvent = { type?: string; verdict?: { status?: string } };
type ScriptRun = { exitCode: number | null; log: string; events: GateEvent[]; report: string };
type Credentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

// =================================================================================================
// Helpers
// =================================================================================================

function parseEvents(text: string): GateEvent[] {
  const events: GateEvent[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const value: unknown = JSON.parse(line);
      if (value !== null && typeof value === "object" && !Array.isArray(value)) events.push(value as GateEvent);
    } catch {
      // Not JSON, such as a Lambda error page.
    }
  }
  return events;
}

function verdictOf(events: GateEvent[]): string | undefined {
  const last = events.at(-1);
  return last?.type === "verdict" ? last.verdict?.status : undefined;
}

const scratchDirs: string[] = [];

function scratchRepo(appJs: string): string {
  const dir = mkdtempSync(join(tmpdir(), "quality-gate-smoke-"));
  scratchDirs.push(dir);
  // Identity via env, so the user's git config is never used.
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "smoke",
    GIT_AUTHOR_EMAIL: "smoke@example.com",
    GIT_COMMITTER_NAME: "smoke",
    GIT_COMMITTER_EMAIL: "smoke@example.com",
  };
  const git = (...args: string[]): void => {
    const r = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: dir, env, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr}`);
  };

  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  // The script fetches origin/main itself, so origin is the fixture repository.
  git("remote", "add", "origin", dir);

  git("switch", "-q", "-c", "feature");
  mkdirSync(join(dir, "test-app"));
  writeFileSync(join(dir, "test-app/app.js"), appJs);
  git("add", "test-app");
  git("commit", "-q", "-m", "change");

  return dir;
}

function readIfExists(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function runScript(appJs: string, mode: "stream" | "buffered"): ScriptRun {
  const dir = scratchRepo(appJs);
  const env = {
    ...process.env,
    TARGET_BRANCH: "main",
    AWS_REGION: REGION,
    QUALITY_GATE_URL: GATE_URL,
    QUALITY_GATE_MODE: mode,
  };
  const r = spawnSync("bash", [SCRIPT], { cwd: dir, env, encoding: "utf8", timeout: SCRIPT_TIMEOUT_MS });

  return {
    exitCode: r.status,
    log: `${r.stdout}${r.stderr}`,
    events: parseEvents(readIfExists(join(dir, "gate-output.ndjson"))),
    report: readIfExists(join(dir, "artifacts/quality-gate-report.md")),
  };
}

function loadCredentials(): Credentials {
  if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    return {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      sessionToken: process.env.AWS_SESSION_TOKEN || undefined,
    };
  }
  const r = spawnSync("aws", ["configure", "export-credentials", "--format", "process"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("could not load AWS credentials from the provider chain");
  const c = JSON.parse(r.stdout) as { AccessKeyId: string; SecretAccessKey: string; SessionToken?: string };
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken };
}

// Secrets go to curl on stdin (-K -), so they never appear in the process list.
function curlConfig(c: Credentials): string {
  const quote = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  let config = `user = ${quote(`${c.accessKeyId}:${c.secretAccessKey}`)}\n`;
  if (c.sessionToken) config += `header = ${quote(`x-amz-security-token: ${c.sessionToken}`)}\n`;
  return config;
}

function callGate(
  method: "GET" | "POST",
  path: string,
  { body, signed = true }: { body?: string; signed?: boolean } = {},
): { status: string; body: string } {
  const args = ["-sS", "--no-buffer", "--max-time", String(CURL_TIMEOUT_SECONDS), "-X", method];
  args.push("-H", "Content-Type: application/json");

  let config = "";
  if (signed) {
    config = curlConfig(loadCredentials());
    // A Web Function endpoint rejects a signed request without x-amz-content-sha256.
    args.push("--aws-sigv4", `aws:amz:${REGION}:lambda`, "-H", "x-amz-content-sha256: UNSIGNED-PAYLOAD", "-K", "-");
  }
  if (body !== undefined) args.push("--data-binary", body);
  args.push("-w", `${STATUS_MARKER}%{http_code}`, `${GATE_URL}${path}`);

  const r = spawnSync("curl", args, { input: config, encoding: "utf8", timeout: (CURL_TIMEOUT_SECONDS + 30) * 1000 });
  if (r.status !== 0) throw new Error(`curl exited with status ${r.status}`);

  const at = r.stdout.lastIndexOf(STATUS_MARKER);
  return { status: r.stdout.slice(at + STATUS_MARKER.length).trim(), body: r.stdout.slice(0, at) };
}

// =================================================================================================
// Tests
// =================================================================================================

describe.skipIf(!GATE_URL)("smoke: deployed Web Function endpoint", () => {
  afterAll(() => {
    for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true });
  });

  describe("quality-gate.sh", () => {
    it("known-bad diff streams findings and ends with fail", () => {
      const run = runScript(BAD_APP, "stream");

      expect(run.events.some((e) => e.type === "finding")).toBe(true);
      expect(verdictOf(run.events)).toBe("fail");
      expect(run.exitCode).not.toBe(0);
      expect(run.log).toMatch(/^\[FINDING\]: \[ERROR\] /m);
      expect(run.log).toMatch(/^\[VERDICT\]: \[FAIL\] /m);
      expect(run.report).toMatch(/^# Review result: FAIL/);
    }, SCRIPT_TIMEOUT_MS);

    it("known-bad diff in buffered mode ends with fail and shows only the verdict", () => {
      const run = runScript(BAD_APP, "buffered");

      expect(verdictOf(run.events)).toBe("fail");
      expect(run.exitCode).not.toBe(0);
      expect(run.log).toMatch(/^\[VERDICT\]: \[FAIL\] /m);
      expect(run.log).not.toMatch(/^\[(PROGRESS|FINDING)\]/m);
      expect(run.report).toMatch(/^# Review result: FAIL/);
    }, SCRIPT_TIMEOUT_MS);

    it("clean diff ends with pass", () => {
      const run = runScript(CLEAN_APP, "stream");

      expect(verdictOf(run.events)).toBe("pass");
      expect(run.exitCode, run.log).toBe(0);
    }, SCRIPT_TIMEOUT_MS);
  });

  describe("endpoint", () => {
    it("malformed request body streams exactly one error event and no verdict", () => {
      const res = callGate("POST", "/review", { body: '{"diff":' });
      const events = parseEvents(res.body);

      expect(res.status).toBe("200");
      expect(events.map((e) => e.type)).toEqual(["error"]);
    });

    it("guideline set status is ready and carries no guideline text", () => {
      const res = callGate("GET", "/guidelines/status");
      const status = JSON.parse(res.body) as { ready?: boolean; sources?: string[] };

      expect(res.status).toBe("200");
      expect(status.ready).toBe(true);
      expect(status.sources?.length ?? 0).toBeGreaterThan(0);
      expect(res.body).not.toContain("LedgerClient");
    });

    it("report route renders Markdown and recomputes the verdict", () => {
      const body = JSON.stringify({
        verdict: { status: "pass", reason: "edited", counts: { info: 0, warning: 0, error: 0 } },
        findings: [{ severity: "error", filePath: "test-app/app.js", line: 1, message: "Calls the ledger directly" }],
      });
      const res = callGate("POST", "/report", { body });

      expect(res.status).toBe("200");
      expect(res.body).toMatch(/^# Review result: FAIL/);
    });

    it("unsigned request is rejected with no review events", () => {
      const body = JSON.stringify({ diff: { patch: "diff --git a/x b/x\n" } });
      const res = callGate("POST", "/review", { body, signed: false });
      const events = parseEvents(res.body);

      expect(res.status).not.toBe("200");
      expect(events.filter((e) => EVENT_TYPES.has(e.type ?? ""))).toHaveLength(0);
    });
  });
});
