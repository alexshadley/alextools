// Keeps this browser connected to the Fetch server, so the Fetch agent can use the tabs of its tab group.
//
// The extension dials out to the server, which accepts the WebSocket in a Durable Object. The connection
// carries the same CDP messages as a connection to a local Playwright client. The server proves nothing to
// the extension: the extension trusts the server it was paired with, and the token proves the extension to it.

import { Channel } from './channel';

import type { ClientChannel } from './channel';
import type { ConnectionBroker } from './connectionBroker';
import type { FetchStatus, SessionOptions } from './types';

const STORAGE_KEY = 'fetchServer';
const PROTOCOL = 'fetch-browser.v1';
const PING_INTERVAL_MS = 20_000;
// The server answers each ping. Without an answer, the connection is dead even if the socket is open.
const PONG_TIMEOUT_MS = 65_000;
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000];
const ALARM = 'fetchServerReconnect';
// Must match the server's auto-response exactly, so the server answers without waking up.
const PING_MESSAGE = { method: 'Fetch.ping' };

const SESSION_OPTIONS: SessionOptions = {
  protocolVersion: 3,
  clientName: 'Fetch',
  tabGroup: { title: 'Fetch', color: 'blue' },
  // Fetch works beside the user, so its tabs never take focus.
  background: true,
  closeTabsOnDisconnect: false,
};

type Config = { serverUrl: string, token: string };

// Pages on these origins can pair the extension with themselves. Local development servers run on any port.
export function isPairingOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin === 'https://alextools.io')
    return true;
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
}

export class FetchServer {
  private _broker: ConnectionBroker;
  private _ready: Promise<unknown>;
  private _config: Config | undefined;
  private _channel: ClientChannel | undefined;
  private _state: FetchStatus['state'] = 'unpaired';
  private _error: string | undefined;
  private _attempt = 0;
  private _connecting = false;
  private _reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private _pingTimer: ReturnType<typeof setInterval> | undefined;
  private _lastPong = 0;

  constructor(broker: ConnectionBroker, ready: Promise<unknown>) {
    this._broker = broker;
    this._ready = ready;
    // Chrome stops the service worker when it is idle. The alarm starts it again and reconnects.
    chrome.alarms.onAlarm.addListener(alarm => {
      if (alarm.name === ALARM)
        void this._ensureConnected();
    });
    chrome.runtime.onStartup.addListener(() => void this._ensureConnected());
    void this._start();
  }

  status(): FetchStatus {
    return { state: this._state, serverUrl: this._config?.serverUrl, error: this._error };
  }

  async pair(serverUrl: string, token: string): Promise<void> {
    if (!isPairingOrigin(serverUrl))
      throw new Error(`Fetch cannot pair with ${serverUrl}`);
    if (!/^[A-Za-z0-9_-]{20,}$/.test(token))
      throw new Error('Invalid pairing token');
    this._config = { serverUrl: new URL(serverUrl).origin, token };
    await chrome.storage.local.set({ [STORAGE_KEY]: this._config });
    this._disconnect('Paired again');
    this._attempt = 0;
    await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
    await this._ensureConnected();
  }

  async unpair(): Promise<void> {
    this._config = undefined;
    await chrome.storage.local.remove(STORAGE_KEY);
    await chrome.alarms.clear(ALARM);
    this._disconnect('Unpaired');
    this._state = 'unpaired';
    this._error = undefined;
  }

  private async _start(): Promise<void> {
    const { [STORAGE_KEY]: config } = await chrome.storage.local.get(STORAGE_KEY);
    if (!config)
      return;
    this._config = config as Config;
    await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
    await this._ensureConnected();
  }

  private async _ensureConnected(): Promise<void> {
    if (!this._config || this._channel || this._connecting)
      return;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = undefined;
    this._connecting = true;
    this._state = 'connecting';
    const config = this._config;
    try {
      await this._ready;
      const url = new URL('/fetch/browser/connect', config.serverUrl);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      // Browsers cannot set headers on a WebSocket, so the token travels as a subprotocol.
      const socket = await Channel.open(url.toString(), [PROTOCOL, `token.${config.token}`]);
      if (this._config !== config) {
        socket.close('Paired again');
        return;
      }
      const channel = this._wrap(socket);
      this._channel = channel;
      await this._broker.connectServer(channel, SESSION_OPTIONS);
      this._state = 'connected';
      this._error = undefined;
      this._attempt = 0;
    } catch (error: any) {
      this._error = error.message;
      this._state = 'offline';
      this._channel = undefined;
      this._scheduleReconnect();
    } finally {
      this._connecting = false;
    }
  }

  // Answers to pings stay here. Everything else goes to the client session.
  private _wrap(socket: Channel): ClientChannel {
    const channel: ClientChannel = {
      get closed() {
        return socket.closed;
      },
      send: message => socket.send(message),
      close: reason => socket.close(reason),
    };
    socket.onMessage = message => {
      if (message?.method === 'Fetch.pong') {
        this._lastPong = Date.now();
        return;
      }
      channel.onMessage?.(message);
    };
    socket.onClose = () => {
      channel.onClose?.();
      if (this._channel !== channel)
        return;
      this._channel = undefined;
      clearInterval(this._pingTimer);
      if (this._config) {
        this._state = 'offline';
        this._error = 'Disconnected from the server';
        this._scheduleReconnect();
      }
    };
    this._lastPong = Date.now();
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      if (Date.now() - this._lastPong > PONG_TIMEOUT_MS) {
        socket.close('The server stopped answering');
        return;
      }
      // The ping also keeps the service worker running.
      socket.send(PING_MESSAGE);
    }, PING_INTERVAL_MS);
    return channel;
  }

  private _disconnect(reason: string): void {
    const channel = this._channel;
    this._channel = undefined;
    clearInterval(this._pingTimer);
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = undefined;
    channel?.close(reason);
  }

  private _scheduleReconnect(): void {
    if (this._reconnectTimer || !this._config)
      return;
    const delay = RECONNECT_DELAYS_MS[Math.min(this._attempt++, RECONNECT_DELAYS_MS.length - 1)];
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = undefined;
      void this._ensureConnected();
    }, delay);
  }
}
