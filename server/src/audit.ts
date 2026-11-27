// The audit log: every change a person makes. Public rows are about the
// raffle itself (entries, draws, campaigns); the rest only admins see.
import { desc, eq } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { audit } from "./db/schema.js";

export interface AuditEntry {
  actor: string;
  action: string;
  target: string;
  detail?: unknown;
  reason?: string | null;
  public: boolean;
}

/** Writes one entry. Pass the transaction when the change itself is in one. */
export function record(db: Pick<Db, "insert">, entry: AuditEntry, at = Date.now()) {
  db.insert(audit).values({
    at,
    actor: entry.actor,
    action: entry.action,
    target: entry.target,
    detail: entry.detail === undefined ? null : JSON.stringify(entry.detail),
    reason: entry.reason ?? null,
    public: entry.public,
  }).run();
}

export function readAudit(db: Db, opts: { full: boolean; limit: number }) {
  const q = db.select().from(audit);
  const rows = (opts.full ? q : q.where(eq(audit.public, true))).orderBy(desc(audit.at), desc(audit.id)).limit(opts.limit).all();
  return rows.map((r) => ({ ...r, detail: r.detail ? (JSON.parse(r.detail) as unknown) : null }));
}
