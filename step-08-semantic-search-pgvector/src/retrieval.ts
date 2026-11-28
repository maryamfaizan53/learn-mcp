import type { Client } from "pg";

// Tuned once the eval set runs for real (see evals/retrieval.json and
// NOTES.md) - a starting point, not a measured value yet. Cosine
// similarity (1 - cosine distance) ranges from -1 to 1; bge-m3's own
// passages for genuinely related text cluster well above 0.5.
export const SIMILARITY_THRESHOLD = 0.5;

function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export interface PolicyPassage {
  document: string;
  line: number;
  content: string;
  similarity: number;
}

export interface PolicySearchResult {
  passages: PolicyPassage[];
  abstained: boolean;
}

// Called inside forTenant, so the caller's org_id is the only one row-
// level security lets this query see at all - the explicit org_id
// filter below is a second, independent check on top of that, the same
// belt-and-suspenders pattern every other tool's SQL already uses
// (see orders.ts). Always asks Postgres for the nearest three, then
// drops any below the threshold in application code (computing a
// similarity alias in the WHERE clause itself needs a subquery, and
// three rows is cheap either way) - below the threshold, every one of
// them gets dropped and the search abstains.
export async function searchSalesPolicy(
  client: Client,
  orgId: string,
  questionEmbedding: number[],
): Promise<PolicySearchResult> {
  const vector = toVectorLiteral(questionEmbedding);
  const result = await client.query<{ document: string; line: number; content: string; similarity: string }>(
    `select pd.name as document, pp.line, pp.content,
            1 - (pp.embedding <=> $2::vector) as similarity
     from policy_passages pp
     join policy_documents pd on pd.org_id = pp.org_id and pd.document_id = pp.document_id
     where pp.org_id = $1
     order by pp.embedding <=> $2::vector
     limit 3`,
    [orgId, vector],
  );
  const passages = result.rows
    .map((row) => ({ ...row, similarity: Number(row.similarity) }))
    .filter((row) => row.similarity >= SIMILARITY_THRESHOLD);
  return { passages, abstained: passages.length === 0 };
}

export interface ProductMatch {
  name: string;
  description: string;
  similarity: number;
}

export async function findProducts(
  client: Client,
  orgId: string,
  questionEmbedding: number[],
  limit = 5,
): Promise<ProductMatch[]> {
  const vector = toVectorLiteral(questionEmbedding);
  const result = await client.query<{ name: string; description: string; similarity: string }>(
    `select name, description,
            1 - (description_embedding <=> $2::vector) as similarity
     from products
     where org_id = $1 and description_embedding is not null
     order by description_embedding <=> $2::vector
     limit $3`,
    [orgId, vector, limit],
  );
  return result.rows.map((row) => ({ ...row, similarity: Number(row.similarity) }));
}
