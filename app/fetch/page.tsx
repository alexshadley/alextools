import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowserAction } from './actions';
import { PairBrowser, takePairingRequest } from './browser';
import { type Draft, DraftsPane } from './drafts';
import Jobs, { type Job, when } from './jobs';
import Markdown from './markdown';
import ModelPicker, { type Model } from './model-picker';
import Settings from './settings';
import { type Step, StepView } from './steps';
import { api, button, mono, serif, Spinner } from './ui';

type Turn = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  error?: string;
  scheduledJobId?: string;
  steps?: Step[];
  /** DeepInfra's estimated cost in USD for each model call in this turn. */
  costs?: Record<string, number>;
  stopped?: boolean;
};

type ChatSummary = {
  id: string;
  title: string;
  /** The DeepInfra model id, chosen before the first message and fixed after. */
  model: string;
  /** Whether the agent is working; separate from progress, which the user sets. */
  status: 'idle' | 'running';
  statusDetail: string | null;
  progress: 'in_progress' | 'done';
  scheduledJobId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

type Chat = ChatSummary & { turns: Turn[]; drafts: Draft[]; actions?: BrowserAction[] };
type Gmail = { emailAddress?: string; messagesTotal?: number; error?: string | { message: string } };

const MODEL_KEY = 'fetch:model';

const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Newsreader:opsz,wght@6..72,400;6..72,600&display=swap';

/** A sidebar section label on a tinted band that sticks while its rows scroll, with a count chip. */
function SectionHeading({ label, count, open, onToggle }: { label: string; count: number; open?: boolean; onToggle?: () => void }) {
  const className = 'sticky top-0 z-10 flex w-full items-center gap-2 border-b border-[#121212] bg-[#efe3da] px-5 py-2 text-left text-[11px] font-medium tracking-[0.14em] text-[#121212] uppercase';
  const content = <>
    {onToggle && <svg aria-hidden="true" viewBox="0 0 8 8" className={`size-2 shrink-0 fill-current transition-transform ${open ? 'rotate-90' : ''}`}><path d="M2 0.5 7 4 2 7.5Z" /></svg>}
    <span>{label}</span>
    <span className="ml-auto min-w-6 bg-[#121212] px-1.5 text-center text-[10px] leading-[1.15rem] tracking-normal text-[#fff7f4]">{count}</span>
  </>;
  return onToggle
    ? <button onClick={onToggle} aria-expanded={open} className={`${className} hover:bg-[#e8d9ce]`} style={mono}>{content}</button>
    : <h2 className={className} style={mono}>{content}</h2>;
}

export default function Fetch() {
  const user = document.querySelector<HTMLMetaElement>('meta[name="fetch-user"]')?.content;
  const [gmail, setGmail] = useState<Gmail | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => new URLSearchParams(location.search).get('chat'));
  const [jobId, setJobId] = useState<string | null>(() => new URLSearchParams(location.search).get('job'));
  const [showJobs, setShowJobs] = useState(() => new URLSearchParams(location.search).get('view') === 'jobs');
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  // The model for chats that haven't started yet; remembered as the next chat's default.
  const [newModel, setNewModel] = useState(() => localStorage.getItem(MODEL_KEY) ?? '');
  const [activeChat, setActiveChat] = useState<Chat | null>(null);
  const [streamRevision, setStreamRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [runsOpen, setRunsOpen] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(false);
  // The MCP OAuth callback returns to ?view=connections; older links use ?view=facts.
  const [settingsOpen, setSettingsOpen] = useState(() => ['settings', 'facts', 'connections'].includes(new URLSearchParams(location.search).get('view') ?? ''));
  const [settingsSection, setSettingsSection] = useState<'connections' | undefined>(() => new URLSearchParams(location.search).get('view') === 'connections' ? 'connections' : undefined);
  const [pairingExtension, setPairingExtension] = useState(takePairingRequest);
  const activeIdRef = useRef(activeId);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadChats = useCallback(async () => {
    try {
      const data = await api<{ chats: ChatSummary[] }>('/fetch/api/chats');
      setChats(data.chats);
      return data.chats;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  // Refreshes the sidebar's job titles and count; the jobs view polls on its own.
  const loadJobs = useCallback(async () => {
    try {
      setJobs((await api<{ jobs: Job[] }>('/fetch/api/jobs')).jobs);
    } catch {
      // The jobs view reports errors; the sidebar keeps its last list.
    }
  }, []);

  const openChat = useCallback((id: string | null, keepSidebar = false) => {
    activeIdRef.current = id;
    setActiveId(id);
    setShowJobs(false);
    setError('');
    if (!keepSidebar) setSidebarOpen(false);
    setDraftsOpen(false);
    const url = new URL(location.href);
    if (id) url.searchParams.set('chat', id);
    else url.searchParams.delete('chat');
    url.searchParams.delete('view');
    url.searchParams.delete('job');
    history.replaceState(null, '', url);
  }, []);

  const openJobs = useCallback((id: string | null, keepSidebar = false) => {
    setShowJobs(true);
    setJobId(id);
    if (!keepSidebar) setSidebarOpen(false);
    const url = new URL(location.href);
    url.searchParams.set('view', 'jobs');
    if (id) url.searchParams.set('job', id);
    else url.searchParams.delete('job');
    history.replaceState(null, '', url);
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSettingsSection(undefined);
  }, []);

  const createChat = useCallback(async () => {
    const data = await api<{ chat: Chat }>('/fetch/api/chats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newModel ? { model: newModel } : {}),
    });
    setChats((current) => [data.chat, ...current.filter((chat) => chat.id !== data.chat.id)]);
    openChat(data.chat.id);
    setActiveChat(data.chat);
    return data.chat;
  }, [openChat, newModel]);

  useEffect(() => {
    void api<Gmail>('/fetch/api/gmail').then(setGmail, (reason) => setGmail({ error: String(reason) }));
    void api<{ models: Model[]; default: string }>('/fetch/api/models').then((data) => {
      setModels(data.models);
      setNewModel((current) => data.models.some((model) => model.id === current) ? current : data.default);
    }, (reason) => setError(reason instanceof Error ? reason.message : String(reason)));
    void loadJobs();
    void loadChats().then((list) => {
      if (activeIdRef.current || !list.length) return;
      const first = list.find((chat) => chat.progress !== 'done') ?? list[0];
      // Pick a chat to show behind the jobs view without leaving it.
      if (new URLSearchParams(location.search).get('view') === 'jobs') {
        activeIdRef.current = first.id;
        setActiveId(first.id);
      } else openChat(first.id);
    });
    const interval = setInterval(() => void loadChats(), 4000);
    return () => clearInterval(interval);
  }, [loadChats, loadJobs, openChat]);

  useEffect(() => {
    activeIdRef.current = activeId;
    if (!activeId || showJobs) return;
    const controller = new AbortController();
    let buffer = '';

    const handleEvent = (block: string) => {
      const event = block.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
      const dataLine = block.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
      if (!dataLine) return;
      const data = JSON.parse(dataLine);
      if (event === 'chat') {
        const chat = data as Chat;
        setActiveChat(chat);
        setChats((current) => current.map((item) => item.id === chat.id ? { ...item, ...chat } : item));
      } else if (event === 'error') {
        setError(data.error || 'Live updates disconnected.');
      }
    };

    const connect = async () => {
      try {
        const response = await fetch(`/fetch/api/chats/${encodeURIComponent(activeId)}/stream`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          const data = await response.json();
          throw new Error(data.error || 'Could not load this chat.');
        }
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';
          for (const block of blocks) if (block.trim()) handleEvent(block);
          if (done) break;
        }
        if (!controller.signal.aborted) {
          void loadChats();
          void loadJobs();
        }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void connect();
    return () => controller.abort();
  }, [activeId, showJobs, streamRevision, loadChats, loadJobs]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [activeChat]);

  const updateDraft = useCallback((draft: Draft) => {
    setActiveChat((chat) => chat?.drafts.some((item) => item.id === draft.id)
      ? { ...chat, drafts: chat.drafts.map((item) => item.id === draft.id ? draft : item) }
      : chat);
  }, []);

  const removeDraft = useCallback((id: string) => {
    setActiveChat((chat) => chat && { ...chat, drafts: chat.drafts.filter((item) => item.id !== id) });
  }, []);

  const updateAction = useCallback((action: BrowserAction) => {
    setActiveChat((chat) => chat && { ...chat, actions: (chat.actions ?? []).map((item) => item.id === action.id ? action : item) });
  }, []);

  const removeAction = useCallback((id: string) => {
    setActiveChat((chat) => chat && { ...chat, actions: (chat.actions ?? []).filter((item) => item.id !== id) });
  }, []);

  const newChat = async () => {
    try {
      setError('');
      await createChat();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const sendMessage = async () => {
    const content = message.trim();
    if (!content || sending || (activeChat?.id === activeId && activeChat.status === 'running')) return;
    setSending(true);
    setError('');
    try {
      const chat = activeId ? (activeChat?.id === activeId ? activeChat : null) : await createChat();
      if (!chat) throw new Error('This chat is still loading. Please try again.');
      const id = chat.id;
      const now = new Date().toISOString();
      const model = chat.turns.length === 0 && newModel ? newModel : chat.model;
      setMessage('');
      setActiveChat({
        ...chat,
        model,
        title: chat.title === 'New chat' ? content.replace(/\s+/g, ' ').slice(0, 56) : chat.title,
        status: 'running',
        statusDetail: 'Starting agent…',
        turns: [...chat.turns,
          { id: `local-${now}`, role: 'user', content, createdAt: now },
          { id: `local-agent-${now}`, role: 'assistant', content: '', createdAt: now },
        ],
      });
      setChats((current) => current.map((item) => item.id === id ? { ...item, status: 'running', statusDetail: 'Starting agent…', progress: 'in_progress' } : item));
      await api<{ chat: Chat }>(`/fetch/api/chats/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, model, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (chat.turns.length === 0) void titleChat(id);
      if (activeIdRef.current === id) setStreamRevision((revision) => revision + 1);
      void loadChats();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      if (activeIdRef.current) setStreamRevision((revision) => revision + 1);
    } finally {
      setSending(false);
    }
  };

  // Runs alongside the agent so a slow title never delays the reply; the placeholder stays on failure.
  const titleChat = async (id: string) => {
    try {
      const { title } = await api<{ title: string }>(`/fetch/api/chats/${encodeURIComponent(id)}/title`, { method: 'POST' });
      setChats((current) => current.map((item) => item.id === id ? { ...item, title } : item));
      setActiveChat((chat) => chat?.id === id ? { ...chat, title } : chat);
    } catch {
      // The truncated first message remains the title.
    }
  };

  const setProgress = async (id: string, progress: ChatSummary['progress']) => {
    const previous = chats.find((chat) => chat.id === id)?.progress;
    const apply = (value: ChatSummary['progress']) => {
      setChats((current) => current.map((item) => item.id === id ? { ...item, progress: value } : item));
      setActiveChat((chat) => chat?.id === id ? { ...chat, progress: value } : chat);
    };
    apply(progress);
    try {
      await api<{ chat: Chat }>(`/fetch/api/chats/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress }),
      });
    } catch (reason) {
      if (previous) apply(previous);
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const stopAgent = async () => {
    const id = activeId;
    if (!id || stopping) return;
    setStopping(true);
    setError('');
    try {
      const data = await api<{ chat: Chat }>(`/fetch/api/chats/${encodeURIComponent(id)}/stop`, { method: 'POST' });
      if (activeIdRef.current === id) setActiveChat(data.chat);
      setChats((current) => current.map((item) => item.id === id ? { ...item, ...data.chat } : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setStopping(false);
    }
  };

  const visibleChat = activeChat?.id === activeId ? activeChat : null;
  const jobTitle = (id: string | null | undefined) => jobs?.find((job) => job.id === id)?.title;
  const running = visibleChat?.status === 'running';
  // A chat's model can be picked until its first message; a chat still loading shows neither.
  const pickingModel = !activeId || visibleChat?.turns.length === 0;
  const chatModelId = pickingModel ? newModel : visibleChat?.model;
  const chatModelName = models.find((model) => model.id === chatModelId)?.name ?? chatModelId;
  const chooseModel = (id: string) => {
    setNewModel(id);
    localStorage.setItem(MODEL_KEY, id);
  };
  const drafts = visibleChat?.drafts ?? [];
  const actions = visibleChat?.actions ?? [];
  const hasDrafts = drafts.length + actions.length > 0;
  const waitingDrafts = drafts.filter((draft) => draft.status !== 'sent').length + actions.filter((action) => action.status !== 'done').length;
  const cost = (visibleChat?.turns ?? []).reduce((total, turn) => (
    total + Object.values(turn.costs ?? {}).reduce((sum, amount) => sum + amount, 0)
  ), 0);
  const openChats = chats.filter((chat) => chat.progress !== 'done' && !chat.scheduledJobId);
  const automationRuns = chats.filter((chat) => chat.progress !== 'done' && chat.scheduledJobId);
  const doneChats = chats.filter((chat) => chat.progress === 'done');
  const chatRow = (chat: ChatSummary) => {
    const done = chat.progress === 'done';
    const active = activeId === chat.id && !showJobs;
    return (
      <div key={chat.id} className={`group flex items-center border-b border-[#121212] ${active ? 'bg-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'}`}>
        <button onClick={() => openChat(chat.id)} title={chat.title} className={`flex min-w-0 flex-1 items-center gap-2 py-2.5 pl-5 text-left text-[1.05rem] leading-tight ${done ? 'pr-5' : 'pr-2 pointer-fine:pr-5 pointer-fine:group-hover:pr-2'} ${done && !active ? 'text-[#121212]/55' : ''}`} style={serif}>
          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
          {chat.status === 'running' && <Spinner className={done ? '' : 'pointer-fine:group-hover:hidden'} />}
        </button>
        {!done && (
          <button onClick={() => void setProgress(chat.id, 'done')} title="Mark done" aria-label={`Mark “${chat.title}” done`} className="mr-3 flex size-6 shrink-0 items-center justify-center border border-transparent text-sm hover:border-[#121212] hover:bg-[#fff7f4] pointer-fine:hidden pointer-fine:group-hover:flex pointer-fine:focus-visible:flex">
            <span aria-hidden="true">✓</span>
          </button>
        )}
      </div>
    );
  };
  const activeJobs = (jobs ?? []).filter((job) => !job.deletedAt);
  const archivedJobs = (jobs ?? []).filter((job) => job.deletedAt);
  const jobRow = (job: Job) => {
    const archived = Boolean(job.deletedAt);
    const active = showJobs && jobId === job.id;
    return (
      <button key={job.id} onClick={() => openJobs(job.id)} title={job.title} className={`flex w-full items-center gap-2 border-b border-[#121212] px-5 py-2.5 text-left ${active ? 'bg-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'} ${archived && !active ? 'text-[#121212]/55' : ''}`}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1.05rem] leading-tight" style={serif}>{job.title}</span>
          <span className="mt-0.5 block truncate text-[11px] font-light tracking-wide" style={mono}>{archived ? `Archived ${when(job.deletedAt)}` : `${job.cron} · next ${when(job.nextRunAt)}`}</span>
        </span>
        {job.runs.some((run) => run.status === 'running') && <Spinner />}
      </button>
    );
  };
  const gmailError = typeof gmail?.error === 'object' ? gmail.error.message : gmail?.error;
  const suggestions = ['Summarize my unread email', 'Find receipts from this month', 'Draft a reply to my latest message'];

  const empty = !visibleChat || visibleChat.turns.length === 0;
  const composer = <>
    {error && <div className="mb-3 flex items-center justify-between border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
    <div className="border border-[#121212]">
      <textarea
        value={message}
        onChange={(event) => {
          setMessage(event.target.value);
          event.target.style.height = 'auto';
          event.target.style.height = `${Math.min(event.target.scrollHeight, 180)}px`;
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void sendMessage();
          }
        }}
        disabled={sending || running}
        rows={2}
        placeholder={running ? 'Fetch is working in this chat…' : 'Ask Fetch anything…'}
        className="block max-h-44 min-h-16 w-full resize-none bg-transparent px-4 py-3 text-[1.05rem] leading-relaxed outline-none placeholder:text-[#121212]/40 disabled:cursor-not-allowed"
        style={serif}
        aria-label="Message Fetch"
      />
      <div className="flex items-center border-t border-[#121212] py-2 pr-2.5 text-[11px] tracking-wide" style={mono}>
        {pickingModel && models.length > 0 ? (
          <div className="ml-2.5 min-w-0">
            <ModelPicker models={models} value={newModel} onChange={chooseModel} disabled={sending} />
          </div>
        ) : (
          <span className="min-w-0 truncate px-4 font-light" title="Model and cost of this chat">{chatModelName ? `${chatModelName} · ` : ''}${cost.toFixed(2)}</span>
        )}
        {running ? (
          <button onClick={() => void stopAgent()} disabled={stopping || sending} className={`ml-auto text-xs ${button('stop', 'md')}`} aria-label="Stop agent">
            {stopping ? <Spinner /> : <span aria-hidden="true" className="inline-block size-2 bg-current" />} Stop
          </button>
        ) : (
          <button onClick={() => void sendMessage()} disabled={!message.trim() || sending} className={`ml-auto text-xs ${button('primary', 'md')}`} aria-label="Send message">
            {sending ? <Spinner /> : null} Send →
          </button>
        )}
      </div>
    </div>
  </>;

  return (
    <div className="relative flex h-dvh overflow-hidden bg-[#fff7f4] text-[#121212]">
      <link rel="stylesheet" precedence="default" href={FONTS} />
      {sidebarOpen && <button aria-label="Close sidebar" onClick={() => setSidebarOpen(false)} className="absolute inset-0 z-20 bg-[#121212]/30 md:hidden" />}
      <aside className={`absolute inset-y-0 left-0 z-30 flex w-80 shrink-0 flex-col border-r border-[#121212] bg-[#fff7f4] transition-transform md:relative md:w-[340px] md:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="border-b border-[#121212] px-5 py-4">
          <a href="/fetch" className="text-3xl font-semibold tracking-tight" style={serif}>Fetch</a>
        </div>
        <div role="tablist" aria-label="Sidebar" className="grid grid-cols-2 border-b border-[#121212] text-xs font-medium tracking-[0.08em] uppercase" style={mono}>
          {([['Chats', false], ['Automations', true]] as const).map(([label, jobsTab]) => {
            const selected = showJobs === jobsTab;
            return (
              <button key={label} role="tab" aria-selected={selected} onClick={() => { if (!selected) { if (jobsTab) openJobs(null, true); else openChat(activeId, true); } }} className={`py-2.5 ${jobsTab ? 'border-l border-[#121212]' : ''} ${selected ? 'bg-[#121212] text-[#f4d06f]' : 'text-[#121212]/60 hover:bg-[#f4d06f]/25 hover:text-[#121212]'}`}>
                {label}
              </button>
            );
          })}
        </div>
        <div className="border-b border-[#121212] px-5 py-3">
          <button onClick={() => showJobs ? openJobs('new') : void newChat()} className={`${button('primary', 'lg')} w-full justify-between text-sm`} style={mono}>
            {showJobs ? 'New automation' : 'New chat'} <span aria-hidden="true">+</span>
          </button>
        </div>
        {showJobs ? (
          <nav className="flex-1 overflow-y-auto" aria-label="Automations">
            {jobs === null ? <div className="flex items-center gap-2 px-5 py-4 text-xs" style={mono}><Spinner /> Loading automations…</div>
              : <>
                <SectionHeading label="Active" count={activeJobs.length} />
                {activeJobs.length === 0 && <p className="border-b border-[#121212] px-5 py-3 text-base" style={serif}>No active automations.</p>}
                {activeJobs.map(jobRow)}
                <SectionHeading label="Archived" count={archivedJobs.length} open={archivedOpen} onToggle={() => setArchivedOpen((open) => !open)} />
                {archivedOpen && archivedJobs.map(jobRow)}
              </>}
          </nav>
        ) : <nav className="flex-1 overflow-y-auto" aria-label="Chats">
          {loading ? <div className="flex items-center gap-2 px-5 py-4 text-xs" style={mono}><Spinner /> Loading chats…</div>
            : chats.length === 0 ? <p className="px-5 py-4 text-base" style={serif}>No chats yet. Start something new.</p>
              : <>
                <SectionHeading label="In progress" count={openChats.length} />
                {openChats.length === 0 && <p className="border-b border-[#121212] px-5 py-3 text-base" style={serif}>Nothing in progress.</p>}
                {openChats.map(chatRow)}
                <SectionHeading label="Done" count={doneChats.length} open={doneOpen} onToggle={() => setDoneOpen((open) => !open)} />
                {doneOpen && doneChats.map(chatRow)}
                {automationRuns.length > 0 && <>
                  <SectionHeading label="Automation runs" count={automationRuns.length} open={runsOpen} onToggle={() => setRunsOpen((open) => !open)} />
                  {runsOpen && automationRuns.map(chatRow)}
                </>}
              </>}
        </nav>}
        <div className="border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
          {gmailError && <a href="/fetch/login" className="block border-b border-[#121212] bg-[#f8e6ea] px-5 py-2 font-medium text-[#e20a39] underline">Gmail disconnected · Reconnect →</a>}
          <div className="flex items-center gap-2 px-5 py-2.5">
            <span className="min-w-0 flex-1 truncate font-light" title={user}>{user}</span>
            <button onClick={() => { setSettingsOpen(true); setSidebarOpen(false); }} className={button()}>Settings</button>
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {showJobs ? <>
          <header className="shrink-0 border-b border-[#121212] px-6 pt-5 pb-4 md:px-10">
            <button onClick={() => setSidebarOpen(true)} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All automations</button>
            <h1 className="text-3xl leading-tight font-semibold md:text-4xl" style={serif}>Automations</h1>
            <div className="mt-2 flex items-center gap-3 text-xs tracking-wide" style={mono}>
              <span className="font-light">Checked every 10 minutes · each run starts a new chat</span>
              <button onClick={() => openJobs('new')} className={`ml-auto ${button('primary')}`}>New automation +</button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Jobs jobId={jobId} models={models} defaultModel={newModel} onSelectJob={openJobs} onOpenChat={openChat} onJobsChange={setJobs} />
          </div>
        </> : <>
        <header className="shrink-0 border-b border-[#121212] px-6 pt-5 pb-4 md:px-10">
          <button onClick={() => setSidebarOpen(true)} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All chats</button>
          <h1 className="line-clamp-2 text-3xl leading-tight font-semibold md:text-4xl" style={serif}>{visibleChat?.title || 'New chat'}</h1>
          <div className="mt-2 flex items-center gap-3 text-xs tracking-wide" style={mono}>
            {visibleChat?.scheduledJobId
              ? <button onClick={() => openJobs(visibleChat.scheduledJobId)} className="min-w-0 truncate text-left">From automation <span className="font-medium underline">{jobTitle(visibleChat.scheduledJobId) ?? 'Open automation'}</span> →</button>
              : <span className="font-light">{chatModelName ? `${chatModelName} · ` : ''}Gmail</span>}
            {running && <span className="ml-auto flex items-center gap-2 bg-[#f4d06f] px-3 py-1"><Spinner /><span className="hidden sm:inline">{visibleChat.statusDetail || 'Working…'}</span></span>}
            {hasDrafts && <button onClick={() => setDraftsOpen(true)} className={`${running ? '' : 'ml-auto '}${button('dark')} xl:hidden`}>{waitingDrafts ? `${waitingDrafts} ${waitingDrafts === 1 ? 'draft' : 'drafts'}` : 'Drafts'} →</button>}
          </div>
        </header>

        {empty ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-6 py-10 md:px-10">
              <div className="mb-3 flex flex-wrap gap-2 text-[11px] tracking-wide" style={mono}>{suggestions.map((suggestion) => (
                <button key={suggestion} onClick={() => setMessage(suggestion)} className="border border-[#121212]/20 px-2.5 py-1 text-[#121212]/55 transition-colors hover:border-[#121212] hover:text-[#121212]">
                  {suggestion}
                </button>
              ))}</div>
              {composer}
            </div>
          </div>
        ) : <>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-3xl px-6 py-8 md:px-10">
              <div className="flex flex-col gap-8">{visibleChat.turns.map((turn, turnIndex) => {
                const live = running && turnIndex === visibleChat.turns.length - 1;
                const steps = turn.steps ?? [];
                return (
                <article key={turn.id} className={turn.role === 'user' ? 'ml-auto max-w-[85%]' : 'max-w-[85%]'}>
                  {turn.role === 'user' ? <>
                    <div className="mb-1 text-right text-[11px] font-medium tracking-wide" style={mono}>{turn.scheduledJobId ? 'Automation' : 'You'}</div>
                    <p className="whitespace-pre-wrap border border-[#121212] bg-[#f4d06f]/30 px-4 py-3 text-[1.05rem] leading-relaxed" style={serif}>{turn.content}</p>
                  </> : <>
                    <div className="mb-1 text-[11px] font-medium tracking-wide" style={mono}>Fetch</div>
                    {steps.length > 0 && <div className="mb-4 flex flex-col gap-2">
                      {steps.map((step, index) => <StepView key={step.id} step={step} live={live && (step.kind === 'tool' || (index === steps.length - 1 && !turn.content))} />)}
                    </div>}
                    {!turn.content && live ? <div className="flex items-center gap-2 text-xs" style={mono}><Spinner /><span>{visibleChat.statusDetail || 'Thinking…'}</span></div>
                      : <div className="text-[1.15rem] leading-relaxed" style={serif}><Markdown>{turn.content}</Markdown></div>}
                    {turn.stopped && <p className="mt-2 text-[11px] font-light tracking-wide" style={mono}>■ Stopped</p>}
                    {turn.error && <p className="mt-3 border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}>{turn.error}</p>}
                  </>}
                </article>
                );
              })}</div>
              <div ref={bottomRef} className="h-4" />
            </div>
          </div>
          <div className="shrink-0">
            <div className="mx-auto max-w-3xl px-6 py-5 md:px-10">
              {composer}
            </div>
          </div>
        </>}
        </>}
      </main>

      {visibleChat && !showJobs && hasDrafts && (
        <DraftsPane
          chatId={visibleChat.id}
          drafts={drafts}
          actions={actions}
          onActionChange={updateAction}
          onActionRemove={removeAction}
          open={draftsOpen}
          onClose={() => setDraftsOpen(false)}
          onChange={updateDraft}
          onRemove={removeDraft}
        />
      )}

      {pairingExtension && <PairBrowser extensionId={pairingExtension} onClose={() => setPairingExtension(null)} />}
      {settingsOpen && <Settings user={user} section={settingsSection} onClose={closeSettings} onOpenChat={(id) => { closeSettings(); openChat(id); }} />}
    </div>
  );
}
