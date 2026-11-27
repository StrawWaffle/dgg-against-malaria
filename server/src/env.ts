// Settings, from environment variables, checked once at start.
import { z } from "zod";

const list = z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const flag = z.enum(["on", "off"]).transform((v) => v === "on");

const Env = z.object({
  PORT: z.coerce.number().int().default(8787),
  /** The SQLite file. In Docker it lives on the /data volume. */
  DB_FILE: z.string().default("./raffle.db"),
  /** Where the saved AMF list and the 2023 sheet export are read from on first start. */
  SEED_DIR: z.string().default("../src/data"),
  /** DGG's AMF page. */
  FUNDRAISER_ID: z.coerce.number().int().default(8960),
  FUNDRAISER_NAME: z.string().default("DGG Against Malaria"),
  /** Read AMF on a timer. Off for tests and for working on the API without touching AMF. */
  SCRAPE: flag.default(true),
  /** How often to read the first page for new donations. */
  HEAD_EVERY_MINUTES: z.coerce.number().positive().default(3),
  /** Hour of the day (server time) for the full read. */
  FULL_AT_HOUR: z.coerce.number().int().min(0).max(23).default(4),
  /** Pause between pages. */
  PAGE_DELAY_MS: z.coerce.number().int().min(1000).default(4000),
  /** Sites allowed to call the API from a browser. */
  CORS_ORIGINS: list.default(["https://strawwaffle.dev", "http://localhost:4321"]),

  /* Sign-in. Without a client id and secret, sign-in is off and the API stays read-only. */
  /** This service's own destiny.gg OAuth app. */
  DGG_CLIENT_ID: z.string().default(""),
  DGG_CLIENT_SECRET: z.string().default(""),
  /** Where destiny.gg sends people back: this API's /auth/callback, exactly as registered. */
  DGG_REDIRECT_URI: z.string().default("http://localhost:8790/auth/callback"),
  /** Where the server reaches destiny.gg. The dev/dgg-oauth stand-in locally. */
  DGG_ORIGIN: z.string().url().default("https://www.destiny.gg"),
  /** Where the browser is sent to sign in, when that differs from DGG_ORIGIN (the stand-in inside Docker). */
  DGG_AUTHORIZE_ORIGIN: z.string().url().optional(),
  /** destiny.gg usernames that are super admins. Not stored in the database, can't be removed in the app. */
  SUPER_ADMINS: list.default([]),
  /** The page people return to after signing in or out. */
  SITE_URL: z.string().url().default("http://localhost:4321/dgg-against-malaria/"),
}).superRefine((env, ctx) => {
  // A fake destiny.gg is for local work only: refuse it once the API is served over https.
  if (env.DGG_REDIRECT_URI.startsWith("https://") && new URL(env.DGG_ORIGIN).hostname !== "www.destiny.gg") {
    ctx.addIssue({ code: "custom", path: ["DGG_ORIGIN"], message: "must be https://www.destiny.gg when the API is served over https" });
  }
});

export type ServerEnv = z.infer<typeof Env>;

let cached: ServerEnv | undefined;
export function getEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  if (source !== process.env) return Env.parse(source);
  return (cached ??= Env.parse(source));
}
