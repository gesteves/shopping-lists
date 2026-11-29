// Adds and removes admins (#200). Only an admin can edit the store sections.
//
//   node scripts/admin.mjs grant <email>
//   node scripts/admin.mjs revoke <email>
//   node scripts/admin.mjs list
//
// Local: `npm run admin -- <command> [email]`. On Fly:
// `fly ssh console -a <app> -C "node /usr/local/lib/admin.mjs list"`.
// It opens DATABASE_PATH (default ./data/dev.db). The server can have the
// database open, thus it waits for a lock (busy_timeout). Each change is one
// transaction. Exit code 1 if the command fails.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const USAGE = "Usage: admin.mjs grant <email> | revoke <email> | list";

/** The user with this email, case-insensitive, or undefined. */
function findUser(db, email) {
  const key = email.trim().toLowerCase();
  return db
    .prepare("SELECT id, name, email FROM users")
    .all()
    .find((u) => u.email.toLowerCase() === key);
}

const NO_USER =
  "No account has this email. The person must sign in one time first.";

/**
 * Run one command on an open better-sqlite3 database. It gives the exit
 * code and the lines to print. It does not close the database.
 */
export function runAdmin(db, args) {
  const [command, email] = args;
  if (command === "list" && args.length === 1) {
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.email FROM admins a
         JOIN users u ON u.id = a.user_id
         ORDER BY lower(u.email)`,
      )
      .all();
    if (rows.length === 0) return { code: 0, lines: ["No admins."] };
    return {
      code: 0,
      lines: rows.map((u) => `${u.id}\t${u.name}\t${u.email}`),
    };
  }
  if ((command === "grant" || command === "revoke") && args.length === 2) {
    return db.transaction(() => {
      const user = findUser(db, email);
      if (!user) return { code: 1, lines: [NO_USER] };
      if (command === "grant") {
        const { changes } = db
          .prepare(
            "INSERT INTO admins (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING",
          )
          .run(user.id);
        return {
          code: 0,
          lines: [
            changes > 0
              ? `User ${user.id} is now an admin.`
              : `User ${user.id} is already an admin. No change.`,
          ],
        };
      }
      const { changes } = db
        .prepare("DELETE FROM admins WHERE user_id = ?")
        .run(user.id);
      return {
        code: 0,
        lines: [
          changes > 0
            ? `User ${user.id} is no longer an admin.`
            : `User ${user.id} is not an admin. No change.`,
        ],
      };
    })();
  }
  return { code: 1, lines: [USAGE] };
}

/** Load better-sqlite3 from the project, or from /app in the image. */
function loadDatabase() {
  try {
    return createRequire(import.meta.url)("better-sqlite3");
  } catch {
    return createRequire(`${process.env.APP_DIR ?? "/app"}/`)("better-sqlite3");
  }
}

function main() {
  const Database = loadDatabase();
  const path = process.env.DATABASE_PATH || "./data/dev.db";
  const db = new Database(path, { fileMustExist: true });
  let result;
  try {
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
    result = runAdmin(db, process.argv.slice(2));
  } finally {
    db.close();
  }
  for (const line of result.lines) {
    (result.code === 0 ? console.log : console.error)(line);
  }
  process.exit(result.code);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
