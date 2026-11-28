import { env } from "cloudflare:workers";

declare global {
  namespace Cloudflare {
    interface Env {
      AI: Ai;
      // Unset (the default) means the real model. Only ever "test" in
      // vitest's own miniflare bindings (see vitest.config.ts) - never
      // set in wrangler.jsonc's committed vars, so `wrangler dev` and
      // production always embed with the real model.
      EMBEDDER?: string;
    }
  }
}

// bge-m3's own fixed output size - every column and index that stores
// one of these vectors (policy_passages.embedding, products.
// description_embedding) is typed vector(1024) to match, so a vector of
// any other length is rejected by Postgres itself, not just by this
// check.
export const EMBEDDING_DIMENSIONS = 1024;

export interface Embedder {
  embed(text: string): Promise<number[]>;
}

// The real model this whole course embeds and searches with - called
// through the AI binding (never a raw fetch to Cloudflare's API), so
// local dev and production behave identically. Fails loudly rather than
// silently storing a short vector that would corrupt every distance
// calculation against it.
class WorkersAiEmbedder implements Embedder {
  async embed(text: string): Promise<number[]> {
    const result = (await env.AI.run("@cf/baai/bge-m3", { text: [text] })) as { data: number[][] };
    const vector = result.data[0];
    if (!vector || vector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `bge-m3 returned a ${vector?.length ?? 0}-dimension vector, expected ${EMBEDDING_DIMENSIONS}.`,
      );
    }
    return vector;
  }
}

// Deterministic, not semantic: the same text always produces the same
// vector, so unit tests and CI can exercise every bit of real plumbing
// (dimension checks, storage, the nearest-neighbour SQL, tenant
// isolation) with no network call and no Workers AI usage - but it
// cannot measure retrieval quality. Only `npm run eval:retrieval`,
// against the real model, does that.
class DeterministicTestEmbedder implements Embedder {
  async embed(text: string): Promise<number[]> {
    let seed = 0;
    for (let i = 0; i < text.length; i++) {
      seed = (seed * 31 + text.charCodeAt(i)) >>> 0;
    }
    const vector: number[] = [];
    for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      vector.push((seed / 0xffffffff) * 2 - 1);
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    return vector.map((value) => value / norm);
  }
}

export function getEmbedder(): Embedder {
  return env.EMBEDDER === "test" ? new DeterministicTestEmbedder() : new WorkersAiEmbedder();
}
