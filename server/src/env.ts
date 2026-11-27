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
});

export type ServerEnv = z.infer<typeof Env>;

let cached: ServerEnv | undefined;
export function getEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  if (source !== process.env) return Env.parse(source);
  return (cached ??= Env.parse(source));
}
