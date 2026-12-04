import { useCallback, useEffect, useState } from 'react';
import { api, mono, serif, Spinner } from './ui';

type Fact = {
  id: string;
  content: string;
  source: 'fetch' | 'user';
  chatId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

function day(value: string) {
  return new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

const action = 'border-l border-[#121212] px-4 py-1.5 font-medium hover:bg-[#121212] hover:text-[#fff7f4] disabled:cursor-not-allowed disabled:opacity-40';

function FactRow({ fact, busy, onSave, onDelete, onRestore, onOpenChat }: {
  fact: Fact;
  busy: boolean;
  onSave: (content: string) => Promise<boolean>;
  onDelete: () => void;
  onRestore: () => void;
  onOpenChat: (id: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const deleted = Boolean(fact.deletedAt);
  const save = async () => {
    if (draft === null || !draft.trim()) return;
    if (draft.trim() === fact.content || await onSave(draft)) setDraft(null);
  };

  return (
    <li className={`border-b border-[#121212] last:border-b-0 ${deleted ? 'bg-[#121212]/[0.03]' : ''}`}>
      {draft === null
        ? <p className={`px-5 py-3 text-[1.1rem] leading-snug ${deleted ? 'text-[#121212]/50 line-through decoration-1' : ''}`} style={serif}>{fact.content}</p>
        : <textarea
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void save();
            }
            if (event.key === 'Escape') setDraft(null);
          }}
          maxLength={500}
          rows={2}
          className="block w-full resize-none bg-[#f4d06f]/25 px-5 py-3 text-[1.1rem] leading-snug outline-none"
          style={serif}
          aria-label="Edit fact"
        />}
      <div className="flex items-stretch border-t border-dashed border-[#121212]/40 text-[11px] tracking-wide" style={mono}>
        <span className="flex min-w-0 items-center gap-1 truncate px-5 py-1.5 font-light">
          {fact.source === 'user' ? 'Added by you' : 'Learned by Fetch'}
          {fact.chatId && <> in <button onClick={() => onOpenChat(fact.chatId!)} className="underline hover:bg-[#f4d06f]">this chat</button></>}
          {' · '}{deleted ? `deleted ${day(fact.deletedAt!)}` : day(fact.updatedAt)}
        </span>
        <span className="ml-auto flex shrink-0">
          {busy && <span className="flex items-center px-3"><Spinner /></span>}
          {deleted ? <button onClick={onRestore} disabled={busy} className={action}>Restore</button>
            : draft !== null ? <>
              <button onClick={() => setDraft(null)} disabled={busy} className={action}>Cancel</button>
              <button onClick={() => void save()} disabled={busy || !draft.trim()} className={`${action} bg-[#f4d06f]`}>Save</button>
            </> : <>
              <button onClick={() => setDraft(fact.content)} disabled={busy} className={action}>Edit</button>
              <button onClick={onDelete} disabled={busy} className={action}>Delete</button>
            </>}
        </span>
      </div>
    </li>
  );
}

export default function Facts({ onOpenChat, onOpenSidebar }: { onOpenChat: (id: string) => void; onOpenSidebar: () => void }) {
  const [facts, setFacts] = useState<Fact[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setFacts((await api<{ facts: Fact[] }>('/fetch/api/facts')).facts);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const mutate = async (id: string, path: string, init: RequestInit) => {
    setBusy(id);
    setError('');
    try {
      const { fact } = await api<{ fact: Fact }>(path, init);
      setFacts((current) => {
        const list = current ?? [];
        return list.some((item) => item.id === fact.id)
          ? list.map((item) => item.id === fact.id ? fact : item)
          : [...list, fact];
      });
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const withContent = (method: string, content: string): RequestInit => ({
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }),
  });
  const factPath = (id: string) => `/fetch/api/facts/${encodeURIComponent(id)}`;

  const add = async () => {
    if (!draft.trim()) return;
    if (await mutate('new', '/fetch/api/facts', withContent('POST', draft))) setDraft('');
  };

  const active = facts?.filter((fact) => !fact.deletedAt) ?? [];
  const deleted = (facts?.filter((fact) => fact.deletedAt) ?? [])
    .sort((left, right) => right.deletedAt!.localeCompare(left.deletedAt!));
  const row = (fact: Fact) => (
    <FactRow
      key={fact.id}
      fact={fact}
      busy={busy === fact.id}
      onSave={(content) => mutate(fact.id, factPath(fact.id), withContent('PATCH', content))}
      onDelete={() => void mutate(fact.id, factPath(fact.id), { method: 'DELETE' })}
      onRestore={() => void mutate(fact.id, `${factPath(fact.id)}/restore`, { method: 'POST' })}
      onOpenChat={onOpenChat}
    />
  );

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-[#121212] px-6 pt-5 pb-4 md:px-10">
        <button onClick={onOpenSidebar} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All chats</button>
        <h1 className="text-3xl leading-tight font-semibold md:text-4xl" style={serif}>What Fetch knows about you</h1>
        <p className="mt-2 text-xs tracking-wide" style={mono}>
          <span className="font-light">Fetch reads these at the start of every chat and adds what it learns from your Gmail.</span>
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-8 md:px-10">
          {error && <div className="flex items-center justify-between border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}

          <div className="border border-[#121212]">
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) void add();
              }}
              maxLength={500}
              placeholder="Add a fact, e.g. “Prefers aisle seats”"
              className="block w-full bg-transparent px-5 py-3 text-[1.1rem] outline-none placeholder:text-[#121212]/40"
              style={serif}
              aria-label="New fact"
            />
            <div className="flex border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
              <span className="px-5 py-1.5 font-light">{active.length} {active.length === 1 ? 'fact' : 'facts'}</span>
              <button onClick={() => void add()} disabled={!draft.trim() || busy === 'new'} className={`ml-auto flex items-center gap-2 ${action}`}>
                {busy === 'new' && <Spinner />} Add fact +
              </button>
            </div>
          </div>

          {facts === null ? <div className="flex items-center gap-2 text-xs" style={mono}><Spinner /> Loading facts…</div>
            : active.length === 0 ? <p className="text-lg" style={serif}>Nothing yet. Fetch will save facts here as it learns about you.</p>
              : <ul className="border border-[#121212]">{active.map(row)}</ul>}

          {deleted.length > 0 && (
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium tracking-wide select-none" style={mono}>
                <span className="w-2.5 text-center group-open:rotate-90" aria-hidden="true">›</span>
                Deleted ({deleted.length})
              </summary>
              <ul className="mt-3 border border-[#121212]">{deleted.map(row)}</ul>
            </details>
          )}
        </div>
      </div>
    </main>
  );
}
