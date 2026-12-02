// Ersatz für "cloudflare:workers", damit src/worker.ts und src/room.ts im Browser laufen
// (GitHub Pages hat keinen Spielserver). Wird nur von pages/runtime.js verwendet.
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}
export class WorkerEntrypoint {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}
export const env = {};
