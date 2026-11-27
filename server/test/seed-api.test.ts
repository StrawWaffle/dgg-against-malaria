// The real saved list and 2023 export, loaded into a fresh database, read
// back through the public API.
import { beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { openDb, type Db } from "../src/db/client.js";
import { getEnv } from "../src/env.js";
import { createApp } from "../src/app.js";
import { seed } from "../src/seed/seed.js";

const DATA = fileURLToPath(new URL("../../src/data", import.meta.url));
const env = getEnv({ SCRAPE: "off", FUNDRAISER_ID: "8960" });
let db: Db;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  db = openDb(":memory:");
  seed(db, 8960, "DGG Against Malaria", DATA, () => {});
  app = createApp(db, env);
});

const get = async (path: string) => {
  const res = await app.request(path, { headers: { origin: "https://strawwaffle.dev" } });
  return { status: res.status, body: await res.json(), cors: res.headers.get("access-control-allow-origin") };
};

describe("seeded API", () => {
  it("serves the page's totals and every donation", async () => {
    const { body, cors } = await get("/api/summary");
    expect(cors).toBe("https://strawwaffle.dev");
    expect(body.totals.raisedCents).toBe(3519199);
    expect(body.totals.nets).toBe(15723);
    expect(body.rows.count).toBe(986);
    expect(body.featured).toBe("2023");
  });

  it("rebuilds the 2023 raffle from the sheet", async () => {
    const { body } = await get("/api/campaigns/2023");
    expect(body.state).toBe("closed");
    expect(body.stats.played).toBeGreaterThan(450);
    expect(body.stats.teams.yee.usdCents).toBeGreaterThan(body.stats.teams.pepe.usdCents);
    expect(Math.round(body.stats.teams.yee.usdCents / 100)).toBeGreaterThan(8000);
    expect(body.draws.length).toBe(50);
    expect(body.draws[0].byName).toBeTruthy();
  });

  it("lists donations with the campaign's view of them", async () => {
    const { body } = await get("/api/donations?campaign=2023");
    expect(body.donations).toHaveLength(986);
    const late = body.donations.find((d: { day: string }) => d.day > "2023-08-07");
    expect(late.status).toBeNull();
    const { status } = await get("/api/donations?campaign=nope");
    expect(status).toBe(404);
  });

  it("refuses browsers from other sites", async () => {
    const res = await app.request("/api/summary", { headers: { origin: "https://evil.example" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});
