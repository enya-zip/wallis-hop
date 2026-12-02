// Spielserver im Browser, für Hosting ohne eigenen Server (GitHub Pages).
// Bündelt src/worker.ts + src/room.ts + src/logic.js und leitet "/ws/…" und "/api/…"
// an diesen Browser-Server um. Der Spielstand bleibt im Browser (localStorage) gespeichert.
// Wird von .github/workflows/pages.yml gebaut und vor client.js in index.html eingebunden.
import * as workerModule from "../src/worker";
import { DurableObject } from "./cf-shim.js";

(() => {
  const host = location.hostname;
  const params = new URLSearchParams(location.search);
  if (!(host.endsWith("github.io") || params.get("local") === "1")) return;

  const NativeWebSocket = globalThis.WebSocket;
  const NativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const script = document.currentScript;
  const BASE = new URL("./", (script && script.src) || location.href);
  const basePath = BASE.pathname;
  const PREFIX = "hf-local:" + basePath + ":";

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // ---- Speicher eines Durable Objects (localStorage) ----
  class Storage {
    constructor(key, owner) {
      this.key = key;
      this.owner = owner;
      let data = null;
      try {
        data = JSON.parse(localStorage.getItem(key) || "null");
      } catch {}
      this.kv = (data && data.kv) || {};
      this.alarmAt = (data && data.alarm) || null;
      this.timer = null;
      if (this.alarmAt !== null) this.schedule();
    }
    save() {
      try {
        localStorage.setItem(this.key, JSON.stringify({ kv: this.kv, alarm: this.alarmAt }));
      } catch (err) {
        console.warn("Spielstand konnte nicht gespeichert werden", err);
      }
    }
    async get(key) {
      if (Array.isArray(key)) {
        const out = new Map();
        for (const k of key) if (k in this.kv) out.set(k, clone(this.kv[k]));
        return out;
      }
      return clone(this.kv[key]);
    }
    async put(key, value) {
      if (typeof key === "object" && key !== null) {
        for (const [k, v] of Object.entries(key)) if (v !== undefined) this.kv[k] = clone(v);
      } else if (value !== undefined) {
        this.kv[key] = clone(value);
      }
      this.save();
    }
    async delete(key) {
      if (Array.isArray(key)) {
        let n = 0;
        for (const k of key) if (k in this.kv) { delete this.kv[k]; n++; }
        this.save();
        return n;
      }
      const had = key in this.kv;
      delete this.kv[key];
      this.save();
      return had;
    }
    async deleteAll() {
      this.kv = {};
      this.save();
    }
    async list(options = {}) {
      let keys = Object.keys(this.kv).sort();
      if (options.prefix) keys = keys.filter((k) => k.startsWith(options.prefix));
      if (options.start) keys = keys.filter((k) => k >= options.start);
      if (options.startAfter) keys = keys.filter((k) => k > options.startAfter);
      if (options.end) keys = keys.filter((k) => k < options.end);
      if (options.reverse) keys.reverse();
      if (options.limit) keys = keys.slice(0, options.limit);
      return new Map(keys.map((k) => [k, clone(this.kv[k])]));
    }
    async transaction(fn) {
      return fn(this);
    }
    async sync() {}
    async getAlarm() {
      return this.alarmAt;
    }
    async setAlarm(at) {
      this.alarmAt = at instanceof Date ? at.getTime() : Number(at);
      this.save();
      this.schedule();
    }
    async deleteAlarm() {
      this.alarmAt = null;
      clearTimeout(this.timer);
      this.save();
    }
    schedule() {
      clearTimeout(this.timer);
      if (this.alarmAt === null) return;
      const due = this.alarmAt;
      this.timer = setTimeout(() => {
        if (this.alarmAt !== due) return;
        this.alarmAt = null;
        this.save();
        this.owner.run(async () => {
          if (this.owner.instance && typeof this.owner.instance.alarm === "function") {
            await this.owner.instance.alarm({ retryCount: 0, isRetry: false });
          }
        });
      }, Math.max(0, due - Date.now()));
    }
  }

  // ---- Durable-Object-Instanz mit Warteschlange (wie auf dem Server: eins nach dem anderen) ----
  class Host {
    constructor(Klass, nsName, id) {
      this.queue = Promise.resolve();
      this.sockets = [];
      this.autoResponse = null;
      const host = this;
      const storage = new Storage(PREFIX + nsName + ":" + id.toString(), this);
      this.ctx = {
        id,
        storage,
        waitUntil() {},
        blockConcurrencyWhile: (fn) => fn(),
        acceptWebSocket(ws, tags = []) {
          ws._tags = tags;
          host.sockets.push(ws);
          ws.onDeliver = (data) => {
            const auto = host.autoResponse;
            if (auto && data === auto.request) {
              try { ws.send(auto.response); } catch {}
              return;
            }
            host.run(() => host.instance.webSocketMessage && host.instance.webSocketMessage(ws, data));
          };
          ws.onPeerClose = (code, reason) => {
            host.sockets = host.sockets.filter((s) => s !== ws);
            host.run(() => host.instance.webSocketClose && host.instance.webSocketClose(ws, code, reason, true));
          };
        },
        getWebSockets(tag) {
          return host.sockets.filter((s) => s.readyState === 1 && (!tag || (s._tags || []).includes(tag)));
        },
        getTags(ws) {
          return ws._tags || [];
        },
        setWebSocketAutoResponse(pair) {
          host.autoResponse = pair || null;
        },
        getWebSocketAutoResponse() {
          return host.autoResponse;
        },
        abort() {},
      };
      this.instance = new Klass(this.ctx, env);
    }
    run(fn) {
      const next = this.queue.then(fn);
      this.queue = next.catch((err) => console.error(err));
      return next;
    }
  }

  function makeNamespace(name, Klass) {
    const hosts = new Map();
    const idFor = (key) => ({ name: key, toString: () => key, equals: (o) => o && o.toString() === key });
    const ns = {
      idFromName: (n) => idFor(String(n)),
      idFromString: (s) => idFor(String(s)),
      newUniqueId: () => idFor(crypto.randomUUID().replace(/-/g, "")),
      get(id) {
        const key = id.toString();
        if (!hosts.has(key)) hosts.set(key, new Host(Klass, name, id));
        const h = hosts.get(key);
        const stub = {
          id,
          name: id.name,
          fetch(input, init) {
            const req = input instanceof Request && !init ? input : new Request(input, init);
            return h.run(() => h.instance.fetch(req));
          },
        };
        return new Proxy(stub, {
          get(target, prop) {
            if (prop in target || typeof prop === "symbol") return target[prop];
            if (prop === "then") return undefined;
            return (...args) => h.run(() => h.instance[prop](...args));
          },
        });
      },
    };
    ns.getByName = (n) => ns.get(ns.idFromName(n));
    return ns;
  }

  // ---- Umgebung (env) wie auf dem Server ----
  const env = {
    HF_ENV: "prod",
    APP_SLUG: basePath.replace(/\//g, "") || "game",
    ASSETS: {
      fetch(input) {
        const u = new URL(typeof input === "string" ? input : input.url);
        return nativeFetch(new URL("." + u.pathname, BASE));
      },
    },
  };
  const classes = Object.values(workerModule).filter(
    (v) => typeof v === "function" && v.prototype instanceof DurableObject,
  );
  const roomClass = workerModule.Room || classes[0];
  if (roomClass) env.ROOMS = makeNamespace("ROOMS", roomClass);
  for (const k of classes) {
    const n = k.name.toUpperCase();
    if (!env[n]) env[n] = makeNamespace(n, k);
  }

  const execCtx = { waitUntil() {}, passThroughOnException() {} };
  const def = workerModule.default;
  let entry = def;
  if (typeof def === "function") entry = new def(execCtx, env);
  const callWorker = (req) =>
    typeof entry.fetch === "function" && entry.fetch.length >= 2
      ? entry.fetch(req, env, execCtx)
      : entry.fetch(req, env, execCtx);

  // Welche Adressen gehen an den Browser-Server?
  function route(raw) {
    let u;
    try {
      u = new URL(raw, location.href);
    } catch {
      return null;
    }
    if (u.host !== location.host) return null;
    let p = u.pathname;
    if (p.startsWith(basePath)) p = "/" + p.slice(basePath.length);
    if (!/^\/(ws|api)(\/|$)/.test(p)) return null;
    return location.origin + p + u.search;
  }

  // ---- fetch("/api/…") ----
  globalThis.fetch = async function (input, init) {
    const isReq = input instanceof NativeRequest;
    const target = route(isReq ? input.url : String(input));
    if (!target) return nativeFetch(input, init);
    try {
      const method = String((init && init.method) || (isReq ? input.method : "GET")).toUpperCase();
      const headers = new Headers(isReq ? input.headers : undefined);
      if (init && init.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
      let body = init && init.body !== undefined ? init.body : undefined;
      if (body === undefined && isReq && method !== "GET" && method !== "HEAD") body = await input.text();
      if (body instanceof Blob) body = await body.text();
      headers.set("Origin", location.origin);
      if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", "127.0.0.1");
      const req = new Request(target, { method, headers, body });
      const res = await callWorker(req);
      return res || new Response("not found", { status: 404 });
    } catch (err) {
      console.error(err);
      return new Response(JSON.stringify({ error: "Lokaler Spielserver: Fehler" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
  };

  // ---- new WebSocket("…/ws/…") ----
  class LocalWebSocket {
    constructor(url, protocols) {
      const target = route(String(url).replace(/^ws(s?):/, "http$1:"));
      if (!target) return new NativeWebSocket(url, protocols);
      this.url = String(url);
      this.readyState = 0;
      this.protocol = "";
      this.extensions = "";
      this.bufferedAmount = 0;
      this.binaryType = "blob";
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this._listeners = {};
      this._end = null;
      this._connect(target);
    }
    async _connect(target) {
      try {
        const res = await callWorker(new Request(target, { headers: { Upgrade: "websocket" } }));
        if (this.readyState === 3) return;
        if (!res || res.status !== 101 || !res.webSocket) throw new Error("upgrade refused");
        const end = res.webSocket;
        this._end = end;
        end.onDeliver = (data) => this._emit("message", { data });
        end.onPeerClose = (code, reason) => {
          this.readyState = 3;
          this._emit("close", { code, reason, wasClean: true });
        };
        this.readyState = 1;
        this._emit("open", {});
      } catch (err) {
        console.error(err);
        this.readyState = 3;
        this._emit("error", {});
        this._emit("close", { code: 1006, reason: "", wasClean: false });
      }
    }
    _emit(type, extra) {
      const event = Object.assign({ type, target: this, currentTarget: this }, extra);
      const handler = this["on" + type];
      if (typeof handler === "function") {
        try { handler.call(this, event); } catch (err) { console.error(err); }
      }
      for (const fn of this._listeners[type] || []) {
        try {
          typeof fn === "function" ? fn.call(this, event) : fn.handleEvent(event);
        } catch (err) {
          console.error(err);
        }
      }
    }
    addEventListener(type, fn, opts) {
      if (!fn) return;
      const once = opts && opts.once;
      const wrapped = once
        ? (e) => { this.removeEventListener(type, wrapped); typeof fn === "function" ? fn.call(this, e) : fn.handleEvent(e); }
        : fn;
      (this._listeners[type] ||= []).push(wrapped);
    }
    removeEventListener(type, fn) {
      this._listeners[type] = (this._listeners[type] || []).filter((f) => f !== fn);
    }
    send(data) {
      if (this.readyState !== 1 || !this._end) return;
      if (typeof data !== "string") data = String(data);
      this._end.send(data);
    }
    close(code = 1000, reason = "") {
      if (this.readyState === 3) return;
      this.readyState = 3;
      if (this._end) this._end.close(code, reason);
      setTimeout(() => this._emit("close", { code, reason, wasClean: true }), 0);
    }
  }
  for (const [k, v] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) {
    LocalWebSocket[k] = v;
    LocalWebSocket.prototype[k] = v;
  }
  globalThis.WebSocket = LocalWebSocket;
})();
