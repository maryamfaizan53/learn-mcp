import type { Client } from "pg";
import type { EnvelopeCheck, TenantEnvelope } from "./tenant";

declare global {
  namespace Cloudflare {
    interface Env {
      ORDER_IMPORTS: Queue<ImportBatchMessage>;
    }
  }
}

// What a producer (bulk_import_orders) puts on the queue, and what the
// consumer (queue(), in src/index.ts) reads back. Carries the tenant
// envelope, never a bare orgId/userId, so the consumer re-checks
// membership the same way a live tool call would - a background
// message is never trusted just because it's already on the queue.
export interface ImportCsvRow {
  rowNumber: number;
  orderDate: string;
  customerName: string;
  productName: string;
  quantity: number;
}

export interface ImportBatchMessage {
  envelope: TenantEnvelope;
  importId: string;
  rows: ImportCsvRow[];
}

export const IMPORT_BATCH_SIZE = 50;
export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_CSV_BYTES = 200_000;

const EXPECTED_HEADER = "orderDate,customerName,productName,quantity";

export class ImportValidationError extends Error {}

// A deliberately naive CSV parser (split on comma, no quoted-field
// support) - teaching code, and the header check below means a file
// that needs real CSV quoting is rejected up front with a clear error
// rather than silently parsed wrong.
export function parseImportCsv(csv: string): ImportCsvRow[] {
  if (csv.length > MAX_IMPORT_CSV_BYTES) {
    throw new ImportValidationError(
      `This CSV is too large (${csv.length} bytes, limit ${MAX_IMPORT_CSV_BYTES}). Split it into smaller files and import each separately.`,
    );
  }

  const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    throw new ImportValidationError("This CSV has no rows.");
  }

  const header = lines[0]!.trim();
  if (header !== EXPECTED_HEADER) {
    throw new ImportValidationError(
      `This CSV's header must be exactly "${EXPECTED_HEADER}", got "${header}". ` +
        "No quoted fields are supported - keep customer and product names free of commas.",
    );
  }

  const dataLines = lines.slice(1);
  if (dataLines.length === 0) {
    throw new ImportValidationError("This CSV has a header but no data rows.");
  }
  if (dataLines.length > MAX_IMPORT_ROWS) {
    throw new ImportValidationError(
      `This CSV has ${dataLines.length} rows, over the limit of ${MAX_IMPORT_ROWS}. Split it into smaller files.`,
    );
  }

  return dataLines.map((line, index) => {
    const rowNumber = index + 1;
    const parts = line.split(",");
    if (parts.length !== 4) {
      throw new ImportValidationError(
        `Row ${rowNumber} has ${parts.length} fields, expected 4 (orderDate,customerName,productName,quantity): "${line}"`,
      );
    }
    const [orderDate, customerName, productName, quantityText] = parts.map((part) => part.trim());
    const quantity = Number(quantityText);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new ImportValidationError(`Row ${rowNumber} has an invalid quantity "${quantityText}": "${line}"`);
    }
    if (!orderDate || !customerName || !productName) {
      throw new ImportValidationError(`Row ${rowNumber} is missing a required field: "${line}"`);
    }
    return { rowNumber, orderDate: orderDate!, customerName: customerName!, productName: productName!, quantity };
  });
}

// Inserted once, by the tool, before any message reaches the queue -
// so by the time the first message is consumed, get_import_status
// already has something to report ("queued, 0 of N rows done").
export async function recordImport(client: Client, orgId: string, userId: string, totalRows: number): Promise<string> {
  const result = await client.query<{ import_id: string }>(
    "insert into imports (org_id, user_id, total_rows) values ($1, $2, $3) returning import_id",
    [orgId, userId, totalRows],
  );
  return result.rows[0]!.import_id;
}

// True only when this import row really exists under this org - the
// consumer's one check before trusting a queued message's envelope,
// the same principle as every tool's "no company ID as input" rule
// applied to a background message instead of a live request.
export async function importBelongsToOrg(client: Client, orgId: string, importId: string): Promise<boolean> {
  const result = await client.query("select 1 from imports where org_id = $1 and import_id = $2", [
    orgId,
    importId,
  ]);
  return result.rows.length > 0;
}

// Returns false when this exact row already has a result - the
// consumer's idempotency check against Queues' at-least-once delivery.
// A row that's already been recorded done or failed is skipped, not
// reprocessed, so a redelivered message never creates a second order.
export async function rowAlreadyProcessed(
  client: Client,
  orgId: string,
  importId: string,
  rowNumber: number,
): Promise<boolean> {
  const result = await client.query(
    "select 1 from import_row_results where org_id = $1 and import_id = $2 and row_number = $3",
    [orgId, importId, rowNumber],
  );
  return result.rows.length > 0;
}

export type RowResult =
  | { status: "done"; orderId: string }
  | { status: "failed"; error: string };

export async function recordRowResult(
  client: Client,
  orgId: string,
  importId: string,
  rowNumber: number,
  result: RowResult,
): Promise<void> {
  await client.query(
    `insert into import_row_results (org_id, import_id, row_number, status, order_id, error)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (org_id, import_id, row_number) do nothing`,
    [
      orgId,
      importId,
      rowNumber,
      result.status,
      result.status === "done" ? result.orderId : null,
      result.status === "failed" ? result.error : null,
    ],
  );
}

export interface ImportStatus {
  importId: string;
  totalRows: number;
  rowsDone: number;
  rowsFailed: number;
  finished: boolean;
  failures: Array<{ rowNumber: number; error: string }>;
}

const MAX_FAILURES_REPORTED = 10;

export async function getImportStatus(client: Client, orgId: string, importId: string): Promise<ImportStatus | null> {
  const importRow = await client.query<{ total_rows: number }>(
    "select total_rows from imports where org_id = $1 and import_id = $2",
    [orgId, importId],
  );
  if (importRow.rows.length === 0) return null;
  const totalRows = Number(importRow.rows[0]!.total_rows);

  const counts = await client.query<{ status: string; count: string }>(
    "select status, count(*) from import_row_results where org_id = $1 and import_id = $2 group by status",
    [orgId, importId],
  );
  const rowsDone = Number(counts.rows.find((row) => row.status === "done")?.count ?? 0);
  const rowsFailed = Number(counts.rows.find((row) => row.status === "failed")?.count ?? 0);

  const failures = await client.query<{ row_number: number; error: string }>(
    "select row_number, error from import_row_results where org_id = $1 and import_id = $2 and status = 'failed' order by row_number limit $3",
    [orgId, importId, MAX_FAILURES_REPORTED],
  );

  return {
    importId,
    totalRows,
    rowsDone,
    rowsFailed,
    finished: rowsDone + rowsFailed >= totalRows,
    failures: failures.rows.map((row) => ({ rowNumber: row.row_number, error: row.error })),
  };
}

// What the consumer needs from the outside world to process rows,
// as plain functions - the SQL and the D1 lookup stay in index.ts, so
// the one rule this file exists to enforce (re-check the person who
// started the import before EVERY write) can be tested with fakes,
// without a database.
export interface ImportRowDeps {
  authorize: () => Promise<EnvelopeCheck>;
  alreadyProcessed: (rowNumber: number) => Promise<boolean>;
  createRow: (row: ImportCsvRow) => Promise<{ orderId: string }>;
  record: (rowNumber: number, result: RowResult) => Promise<void>;
  // A bad row (unknown product, bad quantity) is recorded and skipped;
  // anything else is a real failure and rethrown so the message retries.
  isRowError: (error: unknown) => error is Error;
}

// Walks a batch's rows. Before each row it asks `authorize` again: if
// the person who started the import has been removed from the company
// or had their role changed since, this row and every row after it are
// recorded as failed with the reason (so get_import_status shows what
// happened and the import still finishes), nothing further is created,
// and the queue message is acked instead of retried - retrying cannot
// make a removed user a member again.
export async function runImportRows(
  rows: ImportCsvRow[],
  deps: ImportRowDeps,
): Promise<{ stoppedBecause: string | null }> {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (await deps.alreadyProcessed(row.rowNumber)) {
      continue; // at-least-once redelivery of a row already recorded
    }
    const check = await deps.authorize();
    if (!check.ok) {
      const error = `Stopped: ${check.reason}.`;
      for (const remaining of rows.slice(i)) {
        if (await deps.alreadyProcessed(remaining.rowNumber)) continue;
        await deps.record(remaining.rowNumber, { status: "failed", error });
      }
      return { stoppedBecause: check.reason };
    }
    try {
      const order = await deps.createRow(row);
      await deps.record(row.rowNumber, { status: "done", orderId: order.orderId });
    } catch (error) {
      if (deps.isRowError(error)) {
        await deps.record(row.rowNumber, { status: "failed", error: error.message });
      } else {
        throw error;
      }
    }
  }
  return { stoppedBecause: null };
}
