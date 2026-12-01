/**
 * The Worker entry — everything that is not a static file lands here.
 *
 * Its whole job is routing a WebSocket upgrade to the right room. Static files
 * (`dist/client`) are served by the platform BEFORE this runs, so `/`,
 * `/client.js` and friends never reach this code.
 *
 * The `Room` re-export is required: a Durable Object class must be exported from
 * the Worker's entry module or the class does not ship and the deploy fails.
 */

import type { Env } from "./env";
import { Room } from "./room";

export { Room };

/** `/ws` and `/ws/<room>` — the only server-side route a game has by default. */
const WS_PREFIX = "/ws";

/**
 * A room name comes from the URL, so it is untrusted: it is used as a Durable
 * Object name, and an unbounded or exotic value would let anyone mint unlimited
 * rooms with unreadable ids. Restrict it to a short, boring label.
 */
const ROOM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_ROOM = "main";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if(url.pathname==='/api/leaderboard' && request.method==='GET'){
      return env.ROOMS.get(env.ROOMS.idFromName('__board_v2_wallis'+(url.searchParams.get('qa')==='1'?'_qa':''))).fetch(new Request('https://internal/internal/board'));
    }
    if(url.pathname.startsWith('/api/submit/')){
      if(request.method!=='POST')return new Response('method not allowed',{status:405});
      if(request.headers.get('Origin')!==url.origin)return new Response('invalid origin',{status:403});
      const room=url.pathname.slice('/api/submit/'.length);
      if(!/^solo-v2-[a-f0-9-]{36}$/.test(room))return new Response('invalid room',{status:400});
      const forwarded=new Request('https://internal/submit',request);
      forwarded.headers.set('X-Game-QA',url.searchParams.get('qa')==='1'?'1':'0');
      forwarded.headers.set('X-Game-IP',request.headers.get('CF-Connecting-IP')||'unknown');
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(forwarded);
    }


    if (url.pathname === WS_PREFIX || url.pathname.startsWith(WS_PREFIX + "/")) {
      // Reject non-upgrade traffic here rather than paying for a DO wake-up.
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected a websocket upgrade", { status: 426 });
      }
      const raw = url.pathname.slice(WS_PREFIX.length).replace(/^\/+/, "");
      // Trailing-slash and bare `/ws` both mean the default room, matching the
      // previous engine's shard naming.
      const room = raw === "" ? DEFAULT_ROOM : raw;
      if (!ROOM_RE.test(room) || room.startsWith("__")) {
        return new Response("invalid room name", { status: 400 });
      }
      // One DO instance per room name. Same name anywhere in the world = same
      // room, so all its players share one authoritative state.
      const id = env.ROOMS.idFromName(room);
      return env.ROOMS.get(id).fetch(request);
    }

    // A path that is neither a static file nor /ws. `not_found_handling: "none"`
    // means the platform already tried the assets, so this is a real 404 —
    // except for client-side routes, which want the app shell back.
    if (request.method === "GET" && request.headers.get("Accept")?.includes("text/html")) {
      return env.ASSETS.fetch(new Request(new URL("/", url), request));
    }
    return new Response("not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
