// The app server of one Playwright worker (#174). Each worker has its own
// server process and its own database, thus a test cannot change what a test
// in a different worker sees. No Playwright import here: the guard test
// (src/test/no-claude.test.ts) imports this file.
import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { connect } from "node:net";
import { generateVAPIDKeys } from "web-push";

/** The accounts that the e2e tests can sign in with. */
export const E2E_ALLOWED_EMAIL = "allowed@example.com";
/** A second person, for the tests with two users (#11, #12). */
export const E2E_SECOND_EMAIL = "second@example.com";

/** The port of the first worker. Worker N uses this port + N. */
export const E2E_BASE_PORT = Number(process.env.E2E_PORT || 3100);

/** The database of a worker. Each server starts with a new one. */
export function e2eDatabasePath(index: number) {
  return `./data/e2e-${index}.db`;
}

/** The env of the server of a worker. */
export function serverEnv(
  port: number,
  databasePath: string,
): NodeJS.ProcessEnv {
  // New VAPID keys for each server. Pushes in e2e go to fake endpoints.
  const vapid = generateVAPIDKeys();
  const url = `http://localhost:${port}`;
  return {
    ...process.env,
    PORT: String(port),
    HOSTNAME: "0.0.0.0",
    DATABASE_PATH: databasePath,
    BETTER_AUTH_URL: url,
    BETTER_AUTH_SECRET: "e2e-secret-that-is-at-least-32-characters",
    ALLOWED_EMAILS: `${E2E_ALLOWED_EMAIL},${E2E_SECOND_EMAIL}`,
    GOOGLE_CLIENT_ID: "e2e-client-id",
    GOOGLE_CLIENT_SECRET: "e2e-client-secret",
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: "https://shopping-lists.invalid",
    // Turns on the sign-in stub (src/lib/auth-stub.ts).
    AUTH_STUB: "1",
    // No Claude: the same as CI, also when .env.local has a key (the env
    // wins over the file, also an empty value). Thus no summary worker
    // (#143) and no API calls.
    ANTHROPIC_API_KEY: "",
  };
}

/** True if a server answers on the port. */
export function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "localhost" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

export type E2eServer = {
  url: string;
  databasePath: string;
  stop: () => Promise<void>;
};

const START_TIMEOUT_MS = 60_000;

/**
 * Start the standalone build (`npm run build` first) on `port`, with a new
 * database. It waits for the health route.
 */
export async function startServer(
  port: number,
  databasePath: string,
): Promise<E2eServer> {
  // Never use a server that is already on the port: it can have the key of
  // .env.local (for example `PORT=3100 npm start`), and then each run calls
  // Claude. A busy port stops the run.
  if (await portInUse(port)) {
    throw new Error(
      `Port ${port} is in use. Stop that server, or set E2E_PORT.`,
    );
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    rmSync(`${databasePath}${suffix}`, { force: true });
  }

  const child = spawn(process.execPath, ["scripts/start.mjs"], {
    env: serverEnv(port, databasePath),
    stdio: ["ignore", "pipe", "pipe"],
  });
  // The server log goes to the output of the run, with the port first.
  const prefix = `[server ${port}] `;
  const forward = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
    const lines = chunk.toString().replace(/\n$/, "").split("\n");
    stream.write(lines.map((line) => prefix + line).join("\n") + "\n");
  };
  child.stdout.on("data", forward(process.stdout));
  child.stderr.on("data", forward(process.stderr));

  const exited = new Promise<number | null>((resolve) =>
    child.once("exit", (code) => resolve(code)),
  );
  let gone = false;
  void exited.then(() => (gone = true));

  const url = `http://localhost:${port}`;
  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    if (gone) throw new Error(`The e2e server on port ${port} stopped.`);
    try {
      const res = await fetch(`${url}/api/health/live`);
      if (res.ok) break;
    } catch {
      // Not ready.
    }
    if (Date.now() > deadline) {
      await stop(child, exited);
      throw new Error(`The e2e server on port ${port} did not start.`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  return { url, databasePath, stop: () => stop(child, exited) };
}

/** Stop the server, and wait until the port is free. */
async function stop(child: ChildProcess, exited: Promise<number | null>) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(timer);
}
