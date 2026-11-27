// Everyone watching the page gets new donations and totals as they happen.
import type { WSContext } from "hono/ws";

export type LiveMessage =
  | { type: "donations"; donations: unknown[] }
  | { type: "totals"; totals: unknown }
  | { type: "hello"; at: number }
  /** New draws, as they're made. */
  | { type: "draws"; campaign: string; draws: unknown[] }
  /** Something in a campaign changed: fetch it again. */
  | { type: "campaign"; campaign: string };

const sockets = new Set<WSContext>();

export const live = {
  join(ws: WSContext) {
    sockets.add(ws);
    ws.send(JSON.stringify({ type: "hello", at: Date.now() } satisfies LiveMessage));
  },
  leave(ws: WSContext) {
    sockets.delete(ws);
  },
  send(message: LiveMessage) {
    const text = JSON.stringify(message);
    for (const ws of sockets) {
      try {
        ws.send(text);
      } catch {
        sockets.delete(ws);
      }
    }
  },
  get count() {
    return sockets.size;
  },
};
