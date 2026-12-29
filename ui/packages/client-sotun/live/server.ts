/**
 * Start a real `sarbast-server` for the live tests and the sotun e2e. Plain Node (type stripping),
 * so the vitest globalSetup, the Playwright webServer command and the Playwright global setup all
 * share it. Credentials are read in-process and never printed.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const serverDir = path.join(repoRoot, "server");

export interface DbUrls {
  app: string;
  owner: string;
}

/**
 * URLs of the database `sarbast_test_<suffix>`. When both SARBAST_TEST_*DATABASE_URL variables are
 * set (CI) they win; otherwise `server/tools/test_db.sh` creates the database.
 */
export function databaseUrls(suffix: string): DbUrls {
  const app = process.env.SARBAST_TEST_DATABASE_URL;
  const owner = process.env.SARBAST_TEST_OWNER_DATABASE_URL;
  if (app && owner) return { app, owner };
  const out = execFileSync(
    "bash",
    [
      path.join(serverDir, "tools/test_db.sh"),
      suffix,
      "bash",
      "-c",
      'printf "%s\\n%s\\n" "$SARBAST_TEST_DATABASE_URL" "$SARBAST_TEST_OWNER_DATABASE_URL"',
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const [a, o] = out.trim().split("\n");
  if (!a || !o) throw new Error("test_db.sh did not return database URLs");
  return { app: a, owner: o };
}

/** The server binary: SARBAST_SERVER_BIN, else a `cargo build` (it honours CARGO_TARGET_DIR). */
export function serverBinary(): string {
  if (process.env.SARBAST_SERVER_BIN) return process.env.SARBAST_SERVER_BIN;
  // Serialised with the other agents on the shared build lock when flock exists (Linux hosts).
  const build = ["build", "-j", "4", "-p", "sarbast-server", "--message-format=json"];
  const flock = existsSync("/usr/bin/flock");
  const cmd = flock ? "/usr/bin/flock" : "cargo";
  const args = flock ? ["/tmp/sotun-build.lock", "cargo", ...build] : build;
  const out = execFileSync(cmd, args, {
    cwd: serverDir,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let exe: string | undefined;
  for (const line of out.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const m = JSON.parse(line) as {
        reason?: string;
        executable?: string | null;
        target?: { name?: string; kind?: string[] };
      };
      if (
        m.reason === "compiler-artifact" &&
        m.target?.name === "sarbast-server" &&
        m.target.kind?.includes("bin") &&
        m.executable
      ) {
        exe = m.executable;
      }
    } catch {
      /* not a JSON line */
    }
  }
  if (!exe) throw new Error("cargo build did not report the sarbast-server binary");
  return exe;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export interface RunningServer {
  origin: string;
  stop(): Promise<void>;
}

export interface StartOptions {
  /** Database suffix: `sarbast_test_<suffix>`. */
  suffix: string;
  /** Fixed port; a free one when omitted. */
  port?: number;
  /** Prebuilt binary; see `serverBinary()` otherwise. */
  bin?: string;
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  const db = databaseUrls(options.suffix);
  const bin = options.bin ?? serverBinary();
  const port = options.port ?? (await freePort());
  const origin = `http://127.0.0.1:${port}`;
  const stderrTail: string[] = [];
  const env = {
    ...process.env,
    SOTUN_DATABASE_URL: db.app,
    SOTUN_OWNER_DATABASE_URL: db.owner,
    SOTUN_BIND: `127.0.0.1:${port}`,
    SOTUN_ENV: "dev",
    // the specs name a client address each, so one run is not cut off by the sign-up limit
    SOTUN_TRUST_PROXY: "1",
    SOTUN_PUBLIC_URL: origin,
    SOTUN_DATA_DIR: mkdtempSync(path.join(tmpdir(), "sarbast-live-")),
  };
  // Production layout: `serve` drops the owner credential after `--migrate`, and a separate
  // `provisioner` process (started once the server is healthy) creates new workspace schemas.
  const child: ChildProcess = spawn(bin, ["serve", "--migrate"], {
    cwd: serverDir,
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr?.on("data", (d: Buffer) => {
    stderrTail.push(d.toString());
    if (stderrTail.length > 40) stderrTail.shift();
  });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });

  const stopServer = async (): Promise<void> => {
    if (exited) return;
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    });
  };

  const deadline = Date.now() + 120_000;
  for (;;) {
    if (exited) throw new Error(`sarbast-server exited during start-up:\n${redact(stderrTail.join(""))}`);
    try {
      const r = await fetch(`${origin}/healthz`);
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) {
      await stopServer();
      throw new Error(`sarbast-server did not become healthy:\n${redact(stderrTail.join(""))}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const provisioner: ChildProcess = spawn(bin, ["provisioner"], {
    cwd: serverDir,
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  provisioner.stderr?.on("data", (d: Buffer) => {
    stderrTail.push(d.toString());
    if (stderrTail.length > 40) stderrTail.shift();
  });
  const stop = async (): Promise<void> => {
    if (provisioner.exitCode === null) provisioner.kill("SIGTERM");
    await stopServer();
  };
  return { origin, stop };
}

function redact(s: string): string {
  return s.replace(/postgres(?:ql)?:\/\/\S+/g, "postgres://***");
}

/** Unique credentials for one run (the databases persist between runs). */
export function freshAccount(tag: string): {
  email: string;
  password: string;
  name: string;
  slug: string;
  workspace: string;
} {
  const n = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return {
    email: `${tag}-${n}@example.com`,
    password: `pw-${n}-Aa1!x`,
    name: `Live ${tag}`,
    slug: `${tag}-${n}`.slice(0, 40),
    workspace: `Live workspace ${tag}`,
  };
}
