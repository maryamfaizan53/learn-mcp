// Applies every numbered file in db/migrations/, in filename order, that
// hasn't already run against this database - once each, never twice.
// Run from your own machine with `npm run migrate`, never from the Worker:
// migrations are a one-time admin action, not something a deployed Worker
// does on every request. Always run as the owner role (DATABASE_URL) -
// the connector role the Worker uses (via Hyperdrive) can't change the
// schema on purpose.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

// Node's built-in .env-file loader reads .dev.vars's KEY=VALUE lines
// (dotenv-compatible format) straight into process.env. Optional: CI or a
// production migration run might already have DATABASE_URL set directly.
if (existsSync(".dev.vars")) {
  process.loadEnvFile(".dev.vars");
}

// Every tenant database gets the exact same migrations, in the exact same
// order - the shared one (DATABASE_URL), and one more per dedicated-tier
// company (TENANT_DATABASE_URLS, comma-separated: the shared database's
// own URL again, plus each dedicated company's own). No tool code ever
// knows which database it's talking to, and migrations don't either - a
// dedicated company's database just happens to end up with exactly one
// company's rows in otherwise identical tables.
const databaseUrls = process.env.TENANT_DATABASE_URLS
  ? process.env.TENANT_DATABASE_URLS.split(",").map((url) => url.trim()).filter(Boolean)
  : process.env.DATABASE_URL
    ? [process.env.DATABASE_URL]
    : [];
if (databaseUrls.length === 0) {
  console.error(
    "Neither DATABASE_URL nor TENANT_DATABASE_URLS is set. Add one to .dev.vars, or export it before " +
      "running `npm run migrate`.",
  );
  process.exit(1);
}

// Splits a migration file into statements on top-level `;` only. A `;`
// inside a dollar-quoted body ($$ ... $$ or $tag$ ... $tag$) or a
// single-quoted string literal is part of that statement, not the end of
// it. The first version split on every `;`, which cut 0004's `do $$ ...
// end $$` block in half: on a fresh database `npm run migrate` failed with
// "unterminated dollar-quoted string", row-level security was never
// applied, and every test that relies on it failed. Line comments are
// stripped first (outside strings), since a `;` inside one is fair game.
export function splitStatements(sqlText: string): string[] {
  const statements: string[] = [];
  let current = "";
  let dollarTag: string | null = null;
  let inString = false;
  let i = 0;
  while (i < sqlText.length) {
    const rest = sqlText.slice(i);
    if (dollarTag) {
      if (rest.startsWith(dollarTag)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
      } else {
        current += sqlText[i++];
      }
      continue;
    }
    if (inString) {
      // '' is an escaped quote inside a string, not its end.
      if (rest.startsWith("''")) {
        current += "''";
        i += 2;
      } else {
        if (sqlText[i] === "'") inString = false;
        current += sqlText[i++];
      }
      continue;
    }
    if (rest.startsWith("--")) {
      const end = sqlText.indexOf("\n", i);
      i = end === -1 ? sqlText.length : end;
      continue;
    }
    const tag = /^\$[A-Za-z_]*\$/.exec(rest);
    if (tag) {
      dollarTag = tag[0];
      current += dollarTag;
      i += dollarTag.length;
      continue;
    }
    if (sqlText[i] === "'") {
      inString = true;
      current += sqlText[i++];
      continue;
    }
    if (sqlText[i] === ";") {
      statements.push(current);
      current = "";
      i++;
      continue;
    }
    current += sqlText[i++];
  }
  statements.push(current);
  return statements.map((statement) => statement.trim()).filter((statement) => statement.length > 0);
}

async function migrateOne(databaseUrl: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`
      create table if not exists schema_migrations (
        filename text primary key,
        applied_at timestamptz not null default now()
      )
    `);

    const migrationsDir = join(import.meta.dirname, "migrations");
    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();

    const applied = await client.query<{ filename: string }>("select filename from schema_migrations");
    const alreadyApplied = new Set(applied.rows.map((row) => row.filename));

    for (const file of files) {
      if (alreadyApplied.has(file)) {
        console.log(`skip  ${file} (already applied)`);
        continue;
      }

      const text = readFileSync(join(migrationsDir, file), "utf8");
      const statements = splitStatements(text);

      console.log(`apply ${file} (${statements.length} statement${statements.length === 1 ? "" : "s"})`);
      await client.query("begin");
      try {
        for (const statement of statements) {
          await client.query(statement);
        }
        await client.query("insert into schema_migrations (filename) values ($1)", [file]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    }

  } finally {
    await client.end();
  }
}

async function main() {
  for (const [index, databaseUrl] of databaseUrls.entries()) {
    console.log(`--- database ${index + 1}/${databaseUrls.length} ---`);
    await migrateOne(databaseUrl);
  }
  console.log("Done.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
