// The FetchBrowser Durable Object: one per user, holding the WebSocket of their paired browser.
/* global WebSocketPair, WebSocketRequestResponsePair */
import { DurableObject } from 'cloudflare:workers';
import { BROWSER_PROTOCOL, isBrowserTool } from './fetch-browser.js';
import { BrowserToolError, browserTools } from './fetch-browser-tools.js';

// The extension pings every 20 seconds. The runtime answers without waking the object.
const PING = JSON.stringify({ method: 'Fetch.ping' });
const PONG = JSON.stringify({ method: 'Fetch.pong' });
const COMMAND_TIMEOUT_MS = 20_000;

export class FetchBrowser extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.pending = new Map();
    this.nextId = 1;
    this.notes = [];
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async fetch() {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // One browser per user: a new connection replaces the old one.
    for (const old of this.ctx.getWebSockets()) {
      try {
        old.close(4000, 'Replaced by a newer connection');
      } catch {
        // Already closed.
      }
    }
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connectedAt: new Date().toISOString() });
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': BROWSER_PROTOCOL } });
  }

  socket() {
    return this.ctx.getWebSockets().findLast((ws) => ws.readyState === WebSocket.OPEN);
  }

  async status() {
    const ws = this.socket();
    return { connected: Boolean(ws), connectedAt: ws?.deserializeAttachment()?.connectedAt ?? null };
  }

  async disconnect(reason) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4001, reason);
      } catch {
        // Already closed.
      }
    }
  }

  send(method, params = {}, sessionId, timeoutMs = COMMAND_TIMEOUT_MS) {
    const ws = this.socket();
    if (!ws) return Promise.reject(new BrowserToolError('The browser is not connected. Ask the user to open Chrome with the Fetch Browser extension.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BrowserToolError(`The browser did not answer ${method} in time.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  async runTool(name, args) {
    if (!isBrowserTool(name)) return { error: `Unknown browser tool ${name}.` };
    return this.withTools(name, async (tools) => {
      const output = await tools[name](args);
      return { output: this.notes.length ? `${this.notes.join('\n')}\n${output}` : output };
    });
  }

  /** Captures a proposed click without performing it. Returns { proposal } or { error }. */
  async proposeClick(args) {
    return this.withTools('proposeClick', async (tools) => ({ proposal: await tools.proposeClick(args) }));
  }

  /** Performs a click the user approved. Returns { result } or { error }. */
  async performClick(action) {
    return this.withTools('performClick', async (tools) => ({ result: await tools.performClick(action) }));
  }

  async withTools(name, run) {
    this.notes = [];
    const state = {
      get: (key) => this.ctx.storage.get(key),
      put: (key, value) => this.ctx.storage.put(key, value),
    };
    try {
      return await run(browserTools((...command) => this.send(...command), state));
    } catch (error) {
      if (error instanceof BrowserToolError) return { error: error.message };
      // CDP errors from Chrome carry a message that helps the agent, such as "No node with given id found".
      if (error?.cdp) return { error: `The browser refused the command: ${error.message}` };
      console.error(`Browser tool ${name} failed:`, error);
      return { error: 'The browser tool failed.' };
    }
  }

  async webSocketMessage(ws, data) {
    let message;
    try {
      message = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        const error = new Error(message.error.message ?? 'CDP error');
        error.cdp = true;
        pending.reject(error);
      } else {
        pending.resolve(message.result ?? {});
      }
      return;
    }
    // A dialog blocks the page until someone answers it. Fetch answers at once and says what it did.
    if (message.method === 'Page.javascriptDialogOpening') {
      const { type, message: text } = message.params ?? {};
      const accept = type !== 'prompt';
      this.notes.push(`A ${type ?? 'page'} dialog said "${String(text ?? '').slice(0, 300)}" and was ${accept ? 'accepted' : 'dismissed'}.`);
      ws.send(JSON.stringify({
        id: this.nextId++, method: 'Page.handleJavaScriptDialog', params: { accept }, sessionId: message.sessionId,
      }));
    }
  }

  async webSocketClose() {
    if (this.socket()) return;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new BrowserToolError('The browser disconnected.'));
      this.pending.delete(id);
    }
  }

  async webSocketError() {
    await this.webSocketClose();
  }
}
