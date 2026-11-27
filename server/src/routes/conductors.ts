// Conductors: admins add and remove moderators, the super admin also admins.
import { Hono } from "hono";
import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { roles, users } from "../db/schema.js";
import type { ServerEnv } from "../env.js";
import { record } from "../audit.js";
import { canManage, ROLE_NAMES } from "../auth/permissions.js";
import { requirePermission, type AppEnv } from "./auth.js";

/** destiny.gg usernames: letters, digits and underscores. */
const Username = z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/, "Not a destiny.gg username.");
const Grant = z.object({ username: Username, role: z.enum(["admin", "moderator"]) });

export function conductorRoutes(db: Db, env: ServerEnv) {
  const supers = new Set(env.SUPER_ADMINS.map((s) => s.toLowerCase()));
  /** Their destiny.gg spelling and last sign-in, once they've signed in. */
  const seen = (name: string) =>
    db.select({ at: users.lastSeenAt, username: users.username }).from(users)
      .where(sql`lower(${users.username}) = ${name}`).orderBy(desc(users.lastSeenAt)).get();

  return new Hono<AppEnv>()
    .get("/api/conductors", requirePermission("manageModerators"), (c) => {
      const list = [
        ...env.SUPER_ADMINS.map((username) => ({ username, role: "super" as const, grantedBy: null, grantedAt: null })),
        ...db.select().from(roles).orderBy(asc(roles.role), asc(roles.username)).all(),
      ];
      return c.json(list.map((r) => {
        const user = seen(r.username.toLowerCase());
        return { ...r, username: user?.username ?? r.username, roleName: ROLE_NAMES[r.role], lastSeenAt: user?.at ?? null };
      }));
    })

    .post("/api/conductors", requirePermission("manageModerators"), async (c) => {
      const viewer = c.get("viewer")!;
      const parsed = Grant.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Bad request." }, 400);
      const username = parsed.data.username.toLowerCase();
      const role = parsed.data.role;
      if (supers.has(username)) return c.json({ error: "That's a super admin already." }, 409);
      if (!canManage(viewer.role, role)) return c.json({ error: `You can't make someone ${ROLE_NAMES[role].toLowerCase()}.` }, 403);
      const current = db.select().from(roles).where(eq(roles.username, username)).get();
      // Changing someone's role means taking away the old one, too.
      if (current && !canManage(viewer.role, current.role)) {
        return c.json({ error: `${parsed.data.username} is ${ROLE_NAMES[current.role].toLowerCase()}; you can't change that.` }, 403);
      }
      if (current?.role === role) return c.json({ error: `${parsed.data.username} is ${ROLE_NAMES[role].toLowerCase()} already.` }, 409);
      const now = Date.now();
      const name = seen(username)?.username ?? parsed.data.username;
      db.transaction((tx) => {
        tx.insert(roles).values({ username, role, grantedBy: viewer.username, grantedAt: now })
          .onConflictDoUpdate({ target: roles.username, set: { role, grantedBy: viewer.username, grantedAt: now } }).run();
        record(tx, {
          actor: viewer.username, action: current ? "conductor.change" : "conductor.add", target: `conductor:${username}`,
          detail: { from: current?.role ?? null, to: role, name }, public: false,
        }, now);
      });
      return c.json({ username, role, roleName: ROLE_NAMES[role] }, current ? 200 : 201);
    })

    .delete("/api/conductors/:username", requirePermission("manageModerators"), (c) => {
      const viewer = c.get("viewer")!;
      const username = c.req.param("username").toLowerCase();
      if (supers.has(username)) return c.json({ error: "Super admins are set in the server's settings, not here." }, 403);
      const current = db.select().from(roles).where(eq(roles.username, username)).get();
      if (!current) return c.json({ error: "Not a conductor." }, 404);
      if (!canManage(viewer.role, current.role)) {
        return c.json({ error: `You can't remove ${ROLE_NAMES[current.role].toLowerCase()}s.` }, 403);
      }
      db.transaction((tx) => {
        tx.delete(roles).where(eq(roles.username, username)).run();
        record(tx, {
          actor: viewer.username, action: "conductor.remove", target: `conductor:${username}`,
          detail: { from: current.role, name: seen(username)?.username ?? c.req.param("username") }, public: false,
        });
      });
      return c.json({ ok: true });
    });
}
