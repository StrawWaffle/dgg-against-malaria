// The raffle's database. Money is stored in cents, days as "YYYY-MM-DD"
// (AMF gives only the day), times as Unix milliseconds.
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** An AMF fundraising page. The id is AMF's FundraiserID (8960 is DGG's). */
export const fundraisers = sqliteTable("fundraisers", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
});

/**
 * One row of the page's sponsor list. AMF's donation id isn't unique: one
 * donation can be split over several rows, so a row is (amf id, position among
 * the rows with that id).
 */
export const donations = sqliteTable(
  "donations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    fundraiserId: integer("fundraiser_id").notNull().references(() => fundraisers.id),
    amfId: text("amf_id").notNull(),
    seq: integer("seq").notNull(),
    day: text("day").notNull(),
    sponsor: text("sponsor").notNull(),
    location: text("location").notNull(),
    /** AMF's flag code ("us", "england", "ww"); empty when none. */
    country: text("country").notNull(),
    /** The flag's title, "Los Angeles, USA". */
    place: text("place").notNull(),
    /** As given, in the donor's currency: "AUD15.00". */
    amount: text("amount").notNull(),
    usdCents: integer("usd_cents").notNull(),
    giftAidCents: integer("gift_aid_cents").notNull(),
    message: text("message").notNull(),
    /** Where the nets went: "Guinea, 6 regions". */
    distribution: text("distribution").notNull(),
    nets: integer("nets").notNull(),
    people: integer("people").notNull(),
    /** YEE or PEPE from the message, sponsor and location; null for neither or both. */
    autoTeam: text("auto_team", { enum: ["yee", "pepe"] }),
    /** When the scraper first saw it; null for rows imported from a saved list. */
    firstSeen: integer("first_seen"),
    lastSeen: integer("last_seen"),
  },
  (t) => [
    uniqueIndex("donations_amf_row").on(t.fundraiserId, t.amfId, t.seq),
    index("donations_day").on(t.fundraiserId, t.day),
  ],
);

/** The page's own totals, kept from every full read: the figures to trust. */
export const pageTotals = sqliteTable("page_totals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fundraiserId: integer("fundraiser_id").notNull().references(() => fundraisers.id),
  fetchedAt: integer("fetched_at").notNull(),
  subtotalCents: integer("subtotal_cents").notNull(),
  giftAidCents: integer("gift_aid_cents").notNull(),
  nets: integer("nets").notNull(),
  sponsorCount: integer("sponsor_count").notNull(),
});

/** A raffle over one fundraiser's donations between two days. */
export const campaigns = sqliteTable("campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  fundraiserId: integer("fundraiser_id").notNull().references(() => fundraisers.id),
  /** Donations before this day don't count. */
  cutoffDay: text("cutoff_day").notNull(),
  /** Donations after this day don't count; null for no end. */
  endDay: text("end_day"),
  state: text("state", { enum: ["open", "paused", "closed"] }).notNull(),
  createdAt: integer("created_at").notNull(),
  createdBy: text("created_by").notNull(),
});

/**
 * A donation's state in one campaign. A donation with no row here is in the
 * pool with its automatic team; rows exist once something happened to it.
 */
export const entries = sqliteTable(
  "entries",
  {
    campaignId: integer("campaign_id").notNull().references(() => campaigns.id),
    donationId: integer("donation_id").notNull().references(() => donations.id),
    status: text("status", { enum: ["pool", "drawn", "played", "excluded"] }).notNull().default("pool"),
    /** A conductor's choice, overriding the automatic team. "none" clears it. */
    team: text("team", { enum: ["yee", "pepe", "none"] }),
    updatedAt: integer("updated_at").notNull(),
    updatedBy: text("updated_by").notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.donationId] })],
);

/** Every draw, public. Pool fields are null for 2023 draws, which didn't record them. */
export const draws = sqliteTable(
  "draws",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id").notNull().references(() => campaigns.id),
    donationId: integer("donation_id").notNull().references(() => donations.id),
    at: integer("at").notNull(),
    /** The conductor's destiny.gg name. */
    byName: text("by_name").notNull(),
    poolCount: integer("pool_count"),
    poolCents: integer("pool_cents"),
    /** The number drawn, in cents from 0 to poolCents. */
    number: integer("number"),
    outcome: text("outcome", { enum: ["pending", "played", "voided"] }).notNull(),
    reason: text("reason"),
    resolvedAt: integer("resolved_at"),
    resolvedBy: text("resolved_by"),
  },
  (t) => [index("draws_campaign").on(t.campaignId, t.at)],
);

export const scrapeRuns = sqliteTable("scrape_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fundraiserId: integer("fundraiser_id").notNull(),
  kind: text("kind", { enum: ["head", "full"] }).notNull(),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
  pages: integer("pages").notNull().default(0),
  added: integer("added").notNull().default(0),
  changed: integer("changed").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  error: text("error"),
});

/* Sign-in and roles (step 2). */

/** Someone who has signed in with destiny.gg. */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  dggUserId: text("dgg_user_id").notNull().unique(),
  username: text("username").notNull(),
  createdAt: integer("created_at").notNull(),
  lastSeenAt: integer("last_seen_at").notNull(),
});

/**
 * A conductor, by destiny.gg username (lower case), so a role can be given
 * before the person has ever signed in. The super admin isn't stored here;
 * it comes from SUPER_ADMINS in the settings.
 */
export const roles = sqliteTable("roles", {
  username: text("username").primaryKey(),
  role: text("role", { enum: ["admin", "moderator"] }).notNull(),
  grantedBy: text("granted_by").notNull(),
  grantedAt: integer("granted_at").notNull(),
});

/** A signed-in browser. Only the token's hash is kept. */
export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

/** A sign-in on its way through destiny.gg: five minutes, used once. */
export const oauthStates = sqliteTable("oauth_states", {
  stateHash: text("state_hash").primaryKey(),
  verifier: text("verifier").notNull(),
  next: text("next").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

/**
 * Everything a person changed: who, what, when and why. Rows marked public
 * (anything about entries, draws and campaigns) are shown to everyone; the
 * rest (who was made a conductor) only to admins.
 */
export const audit = sqliteTable(
  "audit",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: integer("at").notNull(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    /** What it was done to: "moderator:somename", "campaign:2023", "donation:123". */
    target: text("target").notNull(),
    /** Before and after, or other details, as JSON. */
    detail: text("detail"),
    reason: text("reason"),
    public: integer("public", { mode: "boolean" }).notNull(),
  },
  (t) => [index("audit_at").on(t.at)],
);
