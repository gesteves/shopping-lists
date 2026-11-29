// The admin command (#200, scripts/admin.mjs).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "@/db/client";
import { MIGRATIONS_FOLDER } from "@/db/migrate";
import { users } from "@/db/schema";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { runAdmin } from "../../scripts/admin.mjs";
import { isAdmin } from "./admins";

type Result = { code: number; lines: string[] };

let db: Db;
const run = (...args: string[]): Result => runAdmin(db.$client, args);

beforeEach(() => {
  db = createTestDb();
});

afterEach(() => {
  db.$client.close();
});

describe("admin.mjs", () => {
  it("grants admin by email, and prints the user ID", () => {
    expect(run("grant", SAM.email)).toEqual({
      code: 0,
      lines: [`User ${SAM.id} is now an admin.`],
    });
    expect(isAdmin(SAM.id, db)).toBe(true);
    expect(isAdmin(ALEX.id, db)).toBe(false);
  });

  it("changes nothing on a second grant", () => {
    run("grant", SAM.email);
    expect(run("grant", SAM.email)).toEqual({
      code: 0,
      lines: [`User ${SAM.id} is already an admin. No change.`],
    });
    expect(run("list").lines).toHaveLength(1);
  });

  it("revokes admin", () => {
    run("grant", SAM.email);
    expect(run("revoke", SAM.email)).toEqual({
      code: 0,
      lines: [`User ${SAM.id} is no longer an admin.`],
    });
    expect(isAdmin(SAM.id, db)).toBe(false);
  });

  it("changes nothing on a revoke of a user who is not an admin", () => {
    run("grant", SAM.email);
    expect(run("revoke", ALEX.email)).toEqual({
      code: 0,
      lines: [`User ${ALEX.id} is not an admin. No change.`],
    });
    expect(isAdmin(SAM.id, db)).toBe(true);
  });

  it("lists the admins with ID, name, and email, by email", () => {
    expect(run("list")).toEqual({ code: 0, lines: ["No admins."] });
    run("grant", SAM.email);
    run("grant", ALEX.email);
    expect(run("list")).toEqual({
      code: 0,
      lines: [
        `${ALEX.id}\t${ALEX.name}\t${ALEX.email}`,
        `${SAM.id}\t${SAM.name}\t${SAM.email}`,
      ],
    });
  });

  it("fails for an unknown email, and changes nothing", () => {
    for (const command of ["grant", "revoke"]) {
      const result = run(command, "nobody@example.com");
      expect(result.code).toBe(1);
      expect(result.lines[0]).toMatch(/must sign in one time first/);
    }
    expect(run("list").lines).toEqual(["No admins."]);
  });

  it("matches an email with other capitals", () => {
    expect(run("grant", "  SAM@Example.COM ").code).toBe(0);
    expect(isAdmin(SAM.id, db)).toBe(true);
    expect(run("revoke", "Sam@EXAMPLE.com").code).toBe(0);
    expect(isAdmin(SAM.id, db)).toBe(false);
  });

  it("fails with the usage for a bad command", () => {
    for (const args of [[], ["grant"], ["list", "x"], ["promote", SAM.email]]) {
      const result = run(...args);
      expect(result.code).toBe(1);
      expect(result.lines[0]).toMatch(/^Usage:/);
    }
  });

  it("removes the admin row with the user", () => {
    run("grant", SAM.email);
    db.$client.prepare("DELETE FROM users WHERE id = ?").run(SAM.id);
    expect(run("list").lines).toEqual(["No admins."]);
  });
});

describe("admin.mjs from the terminal", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "admin-script-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("opens DATABASE_PATH, and gives the exit code", () => {
    const path = join(dir, "test.db");
    const file = openDatabase(path);
    migrate(file, { migrationsFolder: MIGRATIONS_FOLDER });
    file.insert(users).values([SAM]).run();
    file.$client.close();

    const cli = (...args: string[]) =>
      execFileSync(process.execPath, ["scripts/admin.mjs", ...args], {
        env: { ...process.env, DATABASE_PATH: path },
        encoding: "utf8",
        stdio: "pipe",
      });
    expect(cli("grant", "Sam@Example.com")).toBe(
      `User ${SAM.id} is now an admin.\n`,
    );
    expect(cli("list")).toBe(`${SAM.id}\t${SAM.name}\t${SAM.email}\n`);
    expect(() => cli("grant", "nobody@example.com")).toThrow(
      expect.objectContaining({ status: 1 }),
    );
  });
});
