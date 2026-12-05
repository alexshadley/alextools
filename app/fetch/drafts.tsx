import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActionCard, type BrowserAction, DoneAction } from './actions';
import { api, button, chatTime, errorMessage, mono, serif, Spinner } from './ui';

export type Draft = {
  id: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  replyToMessageId: string | null;
  status: 'draft' | 'sending' | 'sent' | 'discarded';
  version: number;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
};

type Fields = Pick<Draft, 'to' | 'cc' | 'subject' | 'body'>;
type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const AUTOSAVE_DELAY = 700;

function fieldsOf(draft: Draft): Fields {
  return { to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body };
}

function DraftEditor({ chatId, draft, onChange, onRemove }: {
  chatId: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  onRemove: (id: string) => void;
}) {
  const [fields, setFields] = useState(() => fieldsOf(draft));
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [showCc, setShowCc] = useState(Boolean(draft.cc));
  const fieldsRef = useRef(fields);
  const versionRef = useRef(draft.version);
  // Local edits are counted so a save only marks the editor clean if nothing changed meanwhile.
  const editsRef = useRef(0);
  const savedEditsRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const url = `/fetch/api/chats/${encodeURIComponent(chatId)}/drafts/${encodeURIComponent(draft.id)}`;

  // Take the agent's revisions, unless the user has edits that haven't been saved yet.
  useEffect(() => {
    if (draft.version > versionRef.current && editsRef.current === savedEditsRef.current) {
      versionRef.current = draft.version;
      fieldsRef.current = fieldsOf(draft);
      setFields(fieldsOf(draft));
      if (draft.cc) setShowCc(true);
    }
  }, [draft]);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [fields.body]);

  const save = useCallback(() => {
    window.clearTimeout(timerRef.current);
    queueRef.current = queueRef.current.then(async () => {
      const edits = editsRef.current;
      if (edits === savedEditsRef.current) return;
      setSaveState('saving');
      try {
        const data = await api<{ draft: Draft }>(url, {
          method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(fieldsRef.current),
        });
        savedEditsRef.current = edits;
        versionRef.current = data.draft.version;
        setSaveState(editsRef.current === edits ? 'saved' : 'unsaved');
        onChange(data.draft);
      } catch (reason) {
        setSaveState('error');
        setError(errorMessage(reason));
      }
    });
    return queueRef.current;
  }, [url, onChange]);

  // Flush unsaved edits when switching chats or leaving the page.
  useEffect(() => {
    const flush = () => {
      window.clearTimeout(timerRef.current);
      if (editsRef.current === savedEditsRef.current) return;
      const body = JSON.stringify(fieldsRef.current);
      savedEditsRef.current = editsRef.current;
      void fetch(url, { method: 'PATCH', headers: JSON_HEADERS, body, keepalive: body.length < 60_000 })
        .catch(() => undefined);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [url]);

  const update = (name: keyof Fields, value: string) => {
    fieldsRef.current = { ...fieldsRef.current, [name]: value };
    setFields(fieldsRef.current);
    editsRef.current++;
    setSaveState('unsaved');
    setError('');
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void save(), AUTOSAVE_DELAY);
  };

  const send = async () => {
    setSending(true);
    setError('');
    try {
      await save();
      const edits = editsRef.current;
      const data = await api<{ draft: Draft }>(`${url}/send`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(fieldsRef.current),
      });
      savedEditsRef.current = edits;
      versionRef.current = data.draft.version;
      onChange(data.draft);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSending(false);
    }
  };

  const discard = async () => {
    window.clearTimeout(timerRef.current);
    savedEditsRef.current = editsRef.current;
    try {
      await api(url, { method: 'DELETE' });
      onRemove(draft.id);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const locked = sending || draft.status !== 'draft';
  const status = sending || draft.status === 'sending' ? 'Sending…'
    : saveState === 'saving' ? 'Saving…'
      : saveState === 'unsaved' ? 'Editing'
        : saveState === 'error' ? 'Not saved'
          : 'Saved';
  const row = 'flex border-b border-[#121212]';
  const label = 'w-16 shrink-0 border-r border-[#121212] px-3 py-2 text-[11px] tracking-wide';
  const input = 'min-w-0 flex-1 bg-transparent px-3 py-2 text-[0.95rem] outline-none placeholder:text-[#121212]/35 focus:bg-[#f4d06f]/20 disabled:cursor-not-allowed';

  return (
    <article className="border-b border-[#121212]">
      <div className="flex items-center border-b border-[#121212] bg-[#121212] text-[11px] tracking-wide text-[#fff7f4]" style={mono}>
        <span className="px-4 py-1.5">{draft.replyToMessageId ? 'Reply' : 'New email'}</span>
        <span className={`ml-auto flex items-center gap-2 px-4 py-1.5 font-light ${saveState === 'error' ? 'text-[#ff8fa3]' : ''}`}>
          {(sending || saveState === 'saving') && <Spinner />}{status}
        </span>
      </div>
      <label className={row}>
        <span className={label} style={mono}>To</span>
        <input value={fields.to} onChange={(event) => update('to', event.target.value)} disabled={locked} placeholder="name@example.com" className={input} style={serif} />
        {!showCc && <button onClick={() => setShowCc(true)} disabled={locked} className="shrink-0 px-3 text-[11px] tracking-wide hover:underline" style={mono}>Cc</button>}
      </label>
      {showCc && <label className={row}>
        <span className={label} style={mono}>Cc</span>
        <input value={fields.cc} onChange={(event) => update('cc', event.target.value)} disabled={locked} className={input} style={serif} />
      </label>}
      <label className={row}>
        <span className={label} style={mono}>Subject</span>
        <input value={fields.subject} onChange={(event) => update('subject', event.target.value)} disabled={locked} className={`${input} font-semibold`} style={serif} />
      </label>
      <textarea
        ref={bodyRef}
        value={fields.body}
        onChange={(event) => update('body', event.target.value)}
        disabled={locked}
        aria-label="Email body"
        className="block min-h-56 w-full resize-none overflow-hidden bg-transparent px-4 py-3 text-[1.05rem] leading-relaxed outline-none focus:bg-[#f4d06f]/10 disabled:cursor-not-allowed"
        style={serif}
      />
      {error && <p className="border-t border-[#e20a39] bg-[#f8e6ea] px-4 py-2 text-xs text-[#e20a39]" style={mono}>{error}</p>}
      <div className="flex items-center border-t border-[#121212] px-4 py-2.5 text-xs tracking-wide" style={mono}>
        <button onClick={() => void discard()} disabled={locked} className={button('plain', 'md')}>Discard</button>
        <button onClick={() => void send()} disabled={locked || !fields.to.trim()} className={`ml-auto ${button('primary', 'md')}`}>
          {sending && <Spinner />} Send →
        </button>
      </div>
    </article>
  );
}

function SentDraft({ draft }: { draft: Draft }) {
  return (
    <details className="group border-b border-[#121212]">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-[#f4d06f]/25">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1.05rem] font-semibold" style={serif}>{draft.subject || '(no subject)'}</span>
          <span className="block truncate text-[11px] font-light tracking-wide" style={mono}>To {draft.to}</span>
        </span>
        <span className="shrink-0 bg-[#121212] px-2 py-1 text-[11px] tracking-wide text-[#f4d06f]" style={mono}>
          Sent {draft.sentAt ? chatTime(draft.sentAt) : ''}
        </span>
      </summary>
      <p className="whitespace-pre-wrap border-t border-[#121212] px-4 py-3 text-[1rem] leading-relaxed" style={serif}>{draft.body}</p>
    </details>
  );
}

export function DraftsPane({ chatId, drafts, actions, open, onClose, onChange, onRemove, onActionChange, onActionRemove }: {
  chatId: string;
  drafts: Draft[];
  actions: BrowserAction[];
  open: boolean;
  onClose: () => void;
  onChange: (draft: Draft) => void;
  onRemove: (id: string) => void;
  onActionChange: (action: BrowserAction) => void;
  onActionRemove: (id: string) => void;
}) {
  // Newest first, with email drafts and browser actions mixed in the order Fetch made them.
  type Item = { kind: 'draft'; draft: Draft; at: string } | { kind: 'action'; action: BrowserAction; at: string };
  const newestFirst = (items: Item[]) => items.sort((left, right) => right.at.localeCompare(left.at));
  const waiting = newestFirst([
    ...drafts.filter((draft) => draft.status !== 'sent').map((draft): Item => ({ kind: 'draft', draft, at: draft.createdAt })),
    ...actions.filter((action) => action.status !== 'done').map((action): Item => ({ kind: 'action', action, at: action.createdAt })),
  ]);
  const finished = newestFirst([
    ...drafts.filter((draft) => draft.status === 'sent').map((draft): Item => ({ kind: 'draft', draft, at: draft.sentAt ?? draft.updatedAt })),
    ...actions.filter((action) => action.status === 'done').map((action): Item => ({ kind: 'action', action, at: action.completedAt ?? action.updatedAt })),
  ]);
  return <>
    {open && <button aria-label="Close drafts" onClick={onClose} className="absolute inset-0 z-20 bg-[#121212]/30 xl:hidden" />}
    <aside className={`absolute inset-y-0 right-0 z-30 flex w-full max-w-[460px] shrink-0 flex-col border-l border-[#121212] bg-[#fff7f4] transition-transform xl:relative xl:w-[440px] xl:translate-x-0 ${open ? 'translate-x-0' : 'translate-x-full'}`} aria-label="Drafts">
      <div className="flex items-center justify-between border-b border-[#121212] px-5 py-4">
        <h2 className="text-3xl font-semibold tracking-tight" style={serif}>Drafts</h2>
        <div className="flex text-xs tracking-wide" style={mono}>
          <span className="bg-[#f4d06f] px-3 py-1.5">{waiting.length} waiting</span>
          <button onClick={onClose} className={`ml-2 ${button('dark', 'md')} xl:hidden`}>Close →</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {waiting.map((item) => item.kind === 'draft'
          ? <DraftEditor key={item.draft.id} chatId={chatId} draft={item.draft} onChange={onChange} onRemove={onRemove} />
          : <ActionCard key={item.action.id} chatId={chatId} action={item.action} onChange={onActionChange} onRemove={onActionRemove} />)}
        {finished.length > 0 && <>
          <div className="border-b border-[#121212] px-4 py-1.5 text-[11px] tracking-wide" style={mono}>Done</div>
          {finished.map((item) => item.kind === 'draft'
            ? <SentDraft key={item.draft.id} draft={item.draft} />
            : <DoneAction key={item.action.id} chatId={chatId} action={item.action} />)}
        </>}
      </div>
    </aside>
  </>;
}
