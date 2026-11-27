import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { createApp } from "./app.js";
import { openDb } from "./db/client.js";
import { getEnv } from "./env.js";
import { startScheduler } from "./scheduler.js";
import { seed } from "./seed/seed.js";

const env = getEnv();
const db = openDb(env.DB_FILE);
seed(db, env.FUNDRAISER_ID, env.FUNDRAISER_NAME, env.SEED_DIR);

const scheduler = env.SCRAPE ? startScheduler(db, env) : null;
if (!scheduler) console.log("AMF reads are off (SCRAPE=off)");

const root = new Hono();
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app: root });
root.route("/", createApp(db, env, { upgradeWebSocket, readNow: scheduler?.readNow }));

const server = serve({ fetch: root.fetch, port: env.PORT, hostname: "0.0.0.0" }, (info) => {
  console.log(`API listening on :${info.port}`);
});
injectWebSocket(server);

const shutdown = () => {
  scheduler?.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
