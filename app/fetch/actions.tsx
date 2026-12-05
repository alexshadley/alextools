import { useState } from 'react';
import { api, button, chatTime, errorMessage, mono, serif, Spinner } from './ui';

/** A click Fetch proposed in the user's browser instead of making it. */
export type BrowserAction = {
  id: string;
  description: string;
  /** The element's role and name, e.g. `button "Send"`. */
  target: string;
  tabId: number;
  url: string;
  title: string;
  hasScreenshot: boolean;
  /** The element's box as fractions of the screenshot. */
  highlight: { x: number; y: number; width: number; height: number } | null;
  status: 'proposed' | 'running' | 'done' | 'dismissed';
  error: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

function actionUrl(chatId: string, action: BrowserAction) {
  return `/fetch/api/chats/${encodeURIComponent(chatId)}/actions/${encodeURIComponent(action.id)}`;
}

function host(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The page as Fetch saw it, with the element it wants to click outlined and the rest dimmed. */
function Screenshot({ chatId, action }: { chatId: string; action: BrowserAction }) {
  if (!action.hasScreenshot) {
    return <p className="px-4 py-6 text-center text-xs font-light tracking-wide text-[#121212]/60" style={mono}>Chrome couldn’t take a screenshot of this tab.</p>;
  }
  const src = `${actionUrl(chatId, action)}/screenshot`;
  const box = action.highlight;
  const pad = 4;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="relative block overflow-hidden bg-[#121212]" title="Open full size">
      <img src={src} alt={`Screenshot of ${action.title || host(action.url)}`} className="block w-full" />
      {box && <span
        aria-hidden="true"
        className="pointer-events-none absolute outline-2 outline-[#e20a39] shadow-[0_0_0_9999px_rgba(18,18,18,0.3)]"
        style={{
          left: `calc(${box.x * 100}% - ${pad}px)`,
          top: `calc(${box.y * 100}% - ${pad}px)`,
          width: `calc(${box.width * 100}% + ${pad * 2}px)`,
          height: `calc(${box.height * 100}% + ${pad * 2}px)`,
        }}
      />}
    </a>
  );
}

export function ActionCard({ chatId, action, onChange, onRemove }: {
  chatId: string;
  action: BrowserAction;
  onChange: (action: BrowserAction) => void;
  onRemove: (id: string) => void;
}) {
  const [busy, setBusy] = useState<'approve' | 'dismiss' | null>(null);
  const [error, setError] = useState('');
  const url = actionUrl(chatId, action);
  const shownError = error || action.error;

  const approve = async () => {
    setBusy('approve');
    setError('');
    try {
      const response = await fetch(`${url}/approve`, { method: 'POST' });
      const data = await response.json() as { action?: BrowserAction; error?: string };
      if (data.action) onChange(data.action);
      if (!response.ok) setError(data.error || 'The click failed.');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    setBusy('dismiss');
    setError('');
    try {
      await api(url, { method: 'DELETE' });
      onRemove(action.id);
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(null);
    }
  };

  const running = busy === 'approve' || action.status === 'running';
  return (
    <article className="border-b border-[#121212]">
      <div className="flex items-center border-b border-[#121212] bg-[#121212] text-[11px] tracking-wide text-[#fff7f4]" style={mono}>
        <span className="px-4 py-1.5">Browser action</span>
        <span className="ml-auto flex items-center gap-2 px-4 py-1.5 font-light">
          {running ? <><Spinner /> Clicking…</> : 'Needs your approval'}
        </span>
      </div>
      <div className="border-b border-[#121212] px-4 py-3">
        <p className="text-[1.15rem] leading-snug font-semibold" style={serif}>{action.description}</p>
        <p className="mt-1 truncate text-[11px] font-light tracking-wide" style={mono} title={action.url}>
          {action.target} · {action.title || host(action.url)}
        </p>
      </div>
      <div className="border-b border-[#121212]"><Screenshot chatId={chatId} action={action} /></div>
      {shownError && <p className="border-b border-[#e20a39] bg-[#f8e6ea] px-4 py-2 text-xs text-[#e20a39]" style={mono}>{shownError}</p>}
      <div className="flex items-center px-4 py-2.5 text-xs tracking-wide" style={mono}>
        <button onClick={() => void dismiss()} disabled={busy !== null || running} className={button('plain', 'md')}>Dismiss</button>
        <button onClick={() => void approve()} disabled={busy !== null || running} className={`ml-auto ${button('primary', 'md')}`}>
          {running && <Spinner />} Approve &amp; click →
        </button>
      </div>
    </article>
  );
}

export function DoneAction({ chatId, action }: { chatId: string; action: BrowserAction }) {
  return (
    <details className="group border-b border-[#121212]">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-[#f4d06f]/25">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1.05rem] font-semibold" style={serif}>{action.description}</span>
          <span className="block truncate text-[11px] font-light tracking-wide" style={mono}>{action.target} · {host(action.url)}</span>
        </span>
        <span className="shrink-0 bg-[#121212] px-2 py-1 text-[11px] tracking-wide text-[#f4d06f]" style={mono}>
          Clicked {action.completedAt ? chatTime(action.completedAt) : ''}
        </span>
      </summary>
      <div className="border-t border-[#121212]"><Screenshot chatId={chatId} action={action} /></div>
    </details>
  );
}
