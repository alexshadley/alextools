import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, mono, serif, Spinner } from './ui';

type Connection = {
  id: string;
  name: string;
  serverUrl: string;
  status: 'pending' | 'connected';
  createdAt: string;
  updatedAt: string;
};

const action = 'border-l border-[#121212] px-4 py-1.5 font-medium hover:bg-[#121212] hover:text-[#fff7f4] disabled:cursor-not-allowed disabled:opacity-40';

/** Reads and clears the result the OAuth callback left in the URL. */
function takeCallbackResult() {
  const url = new URL(location.href);
  const connected = url.searchParams.get('connected');
  const failed = url.searchParams.get('mcp_error');
  if (connected || failed) {
    url.searchParams.delete('connected');
    url.searchParams.delete('mcp_error');
    history.replaceState(null, '', url);
  }
  return { notice: connected ? `Connected ${connected}.` : '', error: failed ?? '' };
}

export default function Connections({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const [initial] = useState(takeCallbackResult);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(initial.error);
  const [notice, setNotice] = useState(initial.notice);

  const load = useCallback(async () => {
    try {
      setConnections((await api<{ connections: Connection[] }>('/fetch/api/mcp')).connections);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const connect = async (id: string, input: { name: string; url: string }) => {
    setBusy(id);
    setError('');
    setNotice('');
    try {
      const result = await api<{ authorizeUrl?: string; connection?: Connection }>('/fetch/api/mcp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
      if (result.authorizeUrl) {
        location.assign(result.authorizeUrl);
        return;
      }
      setName('');
      setUrl('');
      setNotice(`Connected ${input.name}.`);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    }
    setBusy(null);
  };

  const remove = async (connection: Connection) => {
    setBusy(connection.id);
    setError('');
    try {
      await api(`/fetch/api/mcp/${encodeURIComponent(connection.id)}`, { method: 'DELETE' });
      setConnections((current) => current?.filter((item) => item.id !== connection.id) ?? null);
    } catch (reason) {
      setError(errorMessage(reason));
    }
    setBusy(null);
  };

  const canAdd = name.trim() && url.trim() && busy === null;
  const input = 'block w-full bg-transparent px-5 py-3 outline-none placeholder:text-[#121212]/40';

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-[#121212] px-6 pt-5 pb-4 md:px-10">
        <button onClick={onOpenSidebar} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All chats</button>
        <h1 className="text-3xl leading-tight font-semibold md:text-4xl" style={serif}>Connected tools</h1>
        <p className="mt-2 text-xs tracking-wide" style={mono}>
          <span className="font-light">Add a remote MCP server and Fetch can use its tools in every chat.</span>
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-8 md:px-10">
          {error && <div className="flex items-center justify-between gap-3 border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
          {notice && <div className="flex items-center justify-between gap-3 border border-[#121212] bg-[#f4d06f]/40 px-3 py-2 text-xs" style={mono}><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}

          <form
            className="border border-[#121212]"
            onSubmit={(event) => {
              event.preventDefault();
              if (canAdd) void connect('new', { name: name.trim(), url: url.trim() });
            }}
          >
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://mcp.notion.com/mcp"
              className={`${input} text-[0.95rem]`}
              style={mono}
              aria-label="Server URL"
            />
            <input
              value={name}
              onChange={(event) => setName(event.target.value.toLowerCase())}
              maxLength={20}
              placeholder="Name, e.g. notion"
              className={`${input} border-t border-dashed border-[#121212]/40 text-[1.1rem]`}
              style={serif}
              aria-label="Name"
            />
            <div className="flex border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
              <span className="px-5 py-1.5 font-light">You’ll sign in to the service to approve access</span>
              <button type="submit" disabled={!canAdd} className={`ml-auto flex items-center gap-2 ${action}`}>
                {busy === 'new' && <Spinner />} Connect →
              </button>
            </div>
          </form>

          {connections === null ? <div className="flex items-center gap-2 text-xs" style={mono}><Spinner /> Loading connections…</div>
            : connections.length === 0 ? <p className="text-lg" style={serif}>No servers connected yet.</p>
              : <ul className="border border-[#121212]">
                {connections.map((connection) => (
                  <li key={connection.id} className="border-b border-[#121212] last:border-b-0">
                    <div className="px-5 py-3">
                      <p className="text-[1.15rem] leading-tight font-semibold" style={serif}>{connection.name}</p>
                      <p className="mt-1 truncate text-[11px] font-light" style={mono} title={connection.serverUrl}>{connection.serverUrl}</p>
                    </div>
                    <div className="flex items-stretch border-t border-dashed border-[#121212]/40 text-[11px] tracking-wide" style={mono}>
                      <span className="flex items-center px-5 py-1.5 font-light">
                        {connection.status === 'connected' ? 'Connected' : 'Waiting for authorization'}
                      </span>
                      <span className="ml-auto flex shrink-0">
                        {busy === connection.id && <span className="flex items-center px-3"><Spinner /></span>}
                        <button onClick={() => void connect(connection.id, { name: connection.name, url: connection.serverUrl })} disabled={busy !== null} className={action}>Reconnect</button>
                        <button onClick={() => void remove(connection)} disabled={busy !== null} className={action}>Remove</button>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>}
        </div>
      </div>
    </main>
  );
}
