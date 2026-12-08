import type { Client } from "pg";

export type Tier = "shared" | "dedicated";

// Resolved once per request, from the verified token and the tenants
// registry - never from a tool argument. Every tool, resource and
// prompt handler reads this, never orgId/userId/role directly off the
// request, so there's exactly one place a bug in resolving it could
// hide, not one per tool.
export interface TenantContext {
  orgId: string;
  userId: string;
  role: string;
  tier: Tier;
}

// Looked up with the SHARED connection, before we know which database
// a dedicated-tier company's own data lives in - this table is the one
// thing every tier's lookup starts from. New companies default to
// "shared" (the table's own column default) without needing a row at
// all: COALESCE falls back to that when none exists yet, so creating a
// company never requires a provisioning step just to use it.
export async function resolveTier(sharedClient: Client, orgId: string): Promise<Tier> {
  const result = await sharedClient.query<{ tier: Tier }>("select tier from tenants where org_id = $1", [
    orgId,
  ]);
  return result.rows[0]?.tier ?? "shared";
}

// A name that starts with the company, so two companies can never
// collide in the same KV namespace by accident - "org:<orgId>:..." for
// company-wide entries (settings, caches), or pass userId too for
// something scoped to one person within that company.
export function tenantKey(ctx: TenantContext, ...parts: string[]): string {
  return `org:${ctx.orgId}:${parts.join(":")}`;
}

// A name for a Durable Object instance scoped to this company and user
// - never the company alone for anything holding one person's state,
// and never built from anything but the verified context.
export function tenantObjectName(ctx: TenantContext): string {
  return `org:${ctx.orgId}:user:${ctx.userId}`;
}

// Carried with every queue message, Workflow run, task and event from
// step 12 onward - whatever handles it re-checks membership against
// this orgId/userId before touching anything, the same way every tool
// call does, rather than trusting that the envelope alone is enough.
export interface TenantEnvelope {
  orgId: string;
  userId: string;
  // The role the user had when this unit of background work was
  // started. Optional so a message already on the queue from before
  // this field existed still parses; recheckEnvelope() below treats
  // a missing role as "no role to compare against", not as a match.
  role?: string;
  requestId: string;
}

export function buildEnvelope(ctx: TenantContext): TenantEnvelope {
  return { orgId: ctx.orgId, userId: ctx.userId, role: ctx.role, requestId: crypto.randomUUID() };
}

// Looks a user's membership up in the auth database (D1), by the two
// IDs the envelope carries. A function type instead of a bare D1
// binding so the check below can be tested with a plain fake, and so
// a queue consumer and a Workflow can share one implementation.
export type MembershipLookup = (userId: string, orgId: string) => Promise<{ role: string } | null>;

export function d1MembershipLookup(db: D1Database): MembershipLookup {
  return (userId, orgId) =>
    db
      .prepare("select role from member where userId = ? and organizationId = ?")
      .bind(userId, orgId)
      .first<{ role: string }>();
}

export type EnvelopeCheck = { ok: true; role: string } | { ok: false; reason: string };

// Background work (a queue message, a Workflow run) outlives the
// request that started it, so "the company owns this import" is not
// enough: the person who started it must still be a member of that
// company, with the same role, at the moment the work writes. A user
// removed or changed (demoted OR promoted) partway through a run stops
// the run; nothing already written is rolled back, but nothing further
// is written on their behalf. Called before each write, not once per
// run, because a run can span minutes.
export async function recheckEnvelope(lookup: MembershipLookup, envelope: TenantEnvelope): Promise<EnvelopeCheck> {
  const member = await lookup(envelope.userId, envelope.orgId);
  if (!member) {
    return { ok: false, reason: "the user who started this is no longer a member of the company" };
  }
  if (envelope.role !== undefined && member.role !== envelope.role) {
    return {
      ok: false,
      reason: `the role of the user who started this changed from ${envelope.role} to ${member.role}`,
    };
  }
  return { ok: true, role: member.role };
}
