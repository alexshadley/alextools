import { useCallback, useEffect, useState } from 'react';
import { api, button, errorMessage, mono, serif, Spinner } from './ui';

type BrowserStatus = {
  paired: boolean;
  connected: boolean;
  pairedAt?: string;
  lastSeenAt?: string | null;
  connectedAt?: string | null;
};

type ChromeRuntime = {
  sendMessage(extensionId: string, message: object, callback: (response?: { success: boolean; error?: string }) => void): void;
  lastError?: { message?: string };
};

// Chrome gives pages `chrome.runtime` only when an extension lists the page in externally_connectable.
const chromeRuntime = () => (window as unknown as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;

function sendToExtension(extensionId: string, message: object) {
  return new Promise<void>((resolve, reject) => {
    const runtime = chromeRuntime();
    if (!runtime?.sendMessage) {
      reject(new Error('Open this page in Chrome with the Fetch Browser extension installed.'));
      return;
    }
    runtime.sendMessage(extensionId, message, (response) => {
      if (runtime.lastError || !response) reject(new Error(runtime.lastError?.message || 'The extension did not answer.'));
      else if (!response.success) reject(new Error(response.error || 'The extension refused the pairing.'));
      else resolve();
    });
  });
}

/** Reads and clears ?pair_browser=<extension id>, which the extension's Pair button opens. */
export function takePairingRequest() {
  const url = new URL(location.href);
  const extensionId = url.searchParams.get('pair_browser');
  if (extensionId) {
    url.searchParams.delete('pair_browser');
    history.replaceState(null, '', url);
  }
  return extensionId && /^[a-p]{32}$/.test(extensionId) ? extensionId : null;
}

/** Confirms pairing, then gives the extension a token that lets it connect to Fetch. */
export function PairBrowser({ extensionId, onClose }: { extensionId: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const pair = async () => {
    setBusy(true);
    setError('');
    try {
      const { token } = await api<{ token: string }>('/fetch/api/browser/pair', { method: 'POST' });
      await sendToExtension(extensionId, { type: 'fetchPair', token });
      setDone(true);
    } catch (reason) {
      setError(errorMessage(reason));
    }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[#121212]/40" />
      <div role="dialog" aria-modal="true" aria-labelledby="pair-title" className="relative w-full max-w-lg border border-[#121212] bg-[#fff7f4] px-6 py-6">
        <h2 id="pair-title" className="text-3xl font-semibold tracking-tight" style={serif}>{done ? 'Browser connected' : 'Connect this browser?'}</h2>
        {done ? (
          <p className="mt-3 text-lg leading-snug" style={serif}>
            Paired. Fetch can now open pages in a blue “Fetch” tab group here, and use any tab you drag into it.
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-3 text-lg leading-snug" style={serif}>
            <p>Fetch will be able to open pages in this Chrome, where you’re signed in, and click and type in them.</p>
            <p>It only sees the tabs in its own tab group. Chrome will show that the extension is debugging the browser while Fetch is connected.</p>
          </div>
        )}
        {error && <p className="mt-4 border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}>{error}</p>}
        <div className="mt-6 flex justify-end gap-2 text-xs" style={mono}>
          <button onClick={onClose} className={button()}>{done ? 'Done' : 'Cancel'}</button>
          {!done && <button onClick={() => void pair()} disabled={busy} className={button('primary')}>{busy && <Spinner />} Connect browser</button>}
        </div>
      </div>
    </div>
  );
}

function since(value?: string | null) {
  return value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
}

export default function BrowserSettings() {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setStatus((await api<{ browser: BrowserStatus }>('/fetch/api/browser')).browser);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const unpair = async () => {
    setBusy(true);
    setError('');
    try {
      setStatus((await api<{ browser: BrowserStatus }>('/fetch/api/browser', { method: 'DELETE' })).browser);
    } catch (reason) {
      setError(errorMessage(reason));
    }
    setBusy(false);
  };

  const summary = !status ? null
    : !status.paired ? 'Not paired. Install the Fetch Browser extension, open it from the toolbar, and click Pair with Fetch.'
      : status.connected ? `Connected since ${since(status.connectedAt)}.`
        : `Paired, but offline. Last connected ${since(status.lastSeenAt)}.`;

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-2xl leading-tight font-semibold" style={serif}>Browser</h3>
        <p className="mt-1 text-xs font-light tracking-wide" style={mono}>Let Fetch use your Chrome, in its own tab group, where you’re already signed in.</p>
      </div>
      {error && <div className="border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}>{error}</div>}
      <div className="flex items-center gap-3 border border-[#121212] py-2 pr-2.5 text-[11px] tracking-wide" style={mono}>
        <span className="min-w-0 flex-1 px-5 font-light">{summary ?? <span className="flex items-center gap-2"><Spinner /> Loading…</span>}</span>
        {busy && <Spinner />}
        {status?.paired && <button onClick={() => void load()} disabled={busy} className={button()}>Refresh</button>}
        {status?.paired && <button onClick={() => void unpair()} disabled={busy} className={button('danger')}>Unpair</button>}
      </div>
    </section>
  );
}
