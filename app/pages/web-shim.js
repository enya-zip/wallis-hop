// Browser-Ersatz für die Cloudflare-Teile, die src/worker.ts und src/room.ts brauchen:
// WebSocketPair, WebSocketRequestResponsePair, Response mit Status 101 und Request mit
// frei setzbaren Headern (z. B. "Origin"). Wird beim Bauen in pages/runtime.js eingesetzt.
const NativeRequest = globalThis.Request;
const NativeResponse = globalThis.Response;

function copyHeaders(target, source) {
  if (!source) return;
  new Headers(source).forEach((value, key) => target.set(key, value));
}

export class Request extends NativeRequest {
  constructor(input, init) {
    let bodyInit;
    let method;
    const headers = new Headers();
    if (input instanceof Request) {
      copyHeaders(headers, input._h);
      bodyInit = input._body;
      method = input.method;
    } else if (input instanceof NativeRequest) {
      copyHeaders(headers, input.headers);
      method = input.method;
    }
    if (init instanceof Request) {
      init = { method: init.method, body: init._body, headers: init._h };
    }
    if (init) {
      if (init.headers !== undefined) {
        const fresh = new Headers();
        copyHeaders(fresh, init.headers);
        headers.forEach((_, key) => headers.delete(key));
        fresh.forEach((value, key) => headers.set(key, value));
      }
      if (init.method !== undefined) method = init.method;
      if (init.body !== undefined) bodyInit = init.body;
    }
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    const m = String(method || "GET").toUpperCase();
    super(url, { method: m, body: m === "GET" || m === "HEAD" ? undefined : bodyInit });
    this._h = headers;
    this._body = m === "GET" || m === "HEAD" ? undefined : bodyInit;
  }
  get headers() {
    return this._h;
  }
  clone() {
    return new Request(this);
  }
}

export class Response extends NativeResponse {
  constructor(body, init = {}) {
    const upgrade = init && init.status === 101;
    super(upgrade ? null : body, upgrade ? { status: 200 } : init);
    this.webSocket = (init && init.webSocket) || null;
    if (upgrade) Object.defineProperty(this, "status", { value: 101 });
  }
  static json(data, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new Response(JSON.stringify(data), { ...init, headers });
  }
}

class SocketEnd {
  constructor() {
    this.readyState = 1;
    this.peer = null;
    this.listeners = {};
    this._att = null;
    this.onDeliver = null;
    this.onPeerClose = null;
  }
  accept() {}
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
  }
  dispatch(type, event) {
    for (const fn of this.listeners[type] || []) {
      try {
        fn(event);
      } catch (err) {
        console.error(err);
      }
    }
  }
  send(data) {
    if (this.readyState !== 1) throw new Error("WebSocket is closed");
    const peer = this.peer;
    setTimeout(() => {
      if (peer.readyState !== 1) return;
      if (peer.onDeliver) peer.onDeliver(data);
      else peer.dispatch("message", { type: "message", data });
    }, 0);
  }
  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    const peer = this.peer;
    if (peer && peer.readyState !== 3) {
      peer.readyState = 3;
      setTimeout(() => {
        if (peer.onPeerClose) peer.onPeerClose(code, reason);
        else peer.dispatch("close", { type: "close", code, reason, wasClean: true });
      }, 0);
    }
  }
  serializeAttachment(value) {
    this._att = value === undefined ? null : JSON.parse(JSON.stringify(value));
  }
  deserializeAttachment() {
    return this._att === null ? null : JSON.parse(JSON.stringify(this._att));
  }
}

export class WebSocketPair {
  constructor() {
    const a = new SocketEnd();
    const b = new SocketEnd();
    a.peer = b;
    b.peer = a;
    this[0] = a;
    this[1] = b;
  }
}

export class WebSocketRequestResponsePair {
  constructor(request, response) {
    this.request = request;
    this.response = response;
  }
}
