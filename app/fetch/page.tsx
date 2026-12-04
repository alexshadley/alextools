import { useCallback, useEffect, useRef, useState } from 'react';
import { type Draft, DraftsPane } from './drafts';
import Facts from './facts';
import Jobs, { type Job } from './jobs';
import Markdown from './markdown';
import { api, chatTime, mono, serif, Spinner } from './ui';

type Step =
  | { id: string; kind: 'thinking'; content: string }
  | { id: string; kind: 'text'; content: string }
  | { id: string; kind: 'tool'; name: string; arguments: string; status: 'pending' | 'running' | 'done' | 'error'; result?: string };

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
  status: 'idle' | 'running';
  statusDetail: string | null;
  scheduledJobId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

type Chat = ChatSummary & { turns: Turn[]; drafts: Draft[] };
type Gmail = { emailAddress?: string; messagesTotal?: number; error?: string | { message: string } };

const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Newsreader:opsz,wght@6..72,400;6..72,600&display=swap';

const TOOL_LABELS: Record<string, string> = {
  gmail_search: 'Search Gmail',
  gmail_read: 'Read email',
  create_email_draft: 'Write draft',
  update_email_draft: 'Revise draft',
  facts_record: 'Save fact',
  facts_update: 'Update fact',
  facts_delete: 'Delete fact',
  schedule_job_create: 'Schedule job',
};

function parseJson(value: string | undefined) {
  try {
    return value ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
}

function pretty(value: string | undefined) {
  const parsed = parseJson(value);
  return parsed === undefined ? value ?? '' : JSON.stringify(parsed, null, 2);
}

function argsSummary(value: string) {
  const args = parseJson(value);
  if (!args || typeof args !== 'object') return value;
  return Object.entries(args).map(([key, arg]) => `${key}: ${typeof arg === 'string' ? arg : JSON.stringify(arg)}`).join(' · ');
}

function StepView({ step, live }: { step: Step; live: boolean }) {
  if (step.kind === 'text') {
    return <div className="px-4 py-3 text-base leading-relaxed" style={serif}><Markdown>{step.content}</Markdown></div>;
  }
  if (step.kind === 'thinking') {
    return (
      <details open={live} className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2 text-[11px] tracking-wide select-none hover:bg-[#f4d06f]/25" style={mono}>
          {live ? <Spinner /> : <span className="w-2.5 text-center group-open:rotate-90" aria-hidden="true">›</span>}
          <span className="font-medium">Thinking</span>
          {!live && <span className="truncate font-light group-open:hidden">{step.content.replace(/\s+/g, ' ').slice(0, 120)}</span>}
        </summary>
        <p className="whitespace-pre-wrap border-t border-dashed border-[#121212]/40 px-4 py-3 text-[0.95rem] leading-relaxed text-[#121212]/70 italic" style={serif}>{step.content}</p>
      </details>
    );
  }
  const working = live && (step.status === 'pending' || step.status === 'running');
  const badge = step.status === 'done' ? 'Done' : step.status === 'error' ? 'Failed' : working ? 'Running' : 'Stopped';
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2 text-[11px] tracking-wide select-none hover:bg-[#f4d06f]/25" style={mono}>
        {working ? <Spinner /> : <span className="w-2.5 text-center group-open:rotate-90" aria-hidden="true">›</span>}
        <span className="shrink-0 font-medium">{TOOL_LABELS[step.name] ?? step.name}</span>
        <span className="min-w-0 truncate font-light">{argsSummary(step.arguments)}</span>
        <span className={`ml-auto shrink-0 px-2 py-0.5 ${step.status === 'error' ? 'bg-[#f8e6ea] text-[#e20a39]' : step.status === 'done' ? 'bg-[#121212] text-[#f4d06f]' : 'bg-[#f4d06f]'}`}>{badge}</span>
      </summary>
      <div className="border-t border-dashed border-[#121212]/40 px-4 py-3 text-[11px]" style={mono}>
        <div className="mb-1 font-medium tracking-wide">Arguments</div>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words font-light">{pretty(step.arguments)}</pre>
        {step.result !== undefined && <>
          <div className="mt-3 mb-1 font-medium tracking-wide">Result</div>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words font-light">{pretty(step.result)}</pre>
        </>}
      </div>
    </details>
  );
}

export default function Fetch() {
  const user = document.querySelector<HTMLMetaElement>('meta[name="fetch-user"]')?.content;
  const [gmail, setGmail] = useState<Gmail | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => new URLSearchParams(location.search).get('chat'));
  const [jobId, setJobId] = useState<string | null>(() => new URLSearchParams(location.search).get('job'));
  const [showJobs, setShowJobs] = useState(() => new URLSearchParams(location.search).get('view') === 'jobs');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [activeChat, setActiveChat] = useState<Chat | null>(null);
  const [streamRevision, setStreamRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [view, setView] = useState<'chat' | 'facts'>(() => new URLSearchParams(location.search).get('view') === 'facts' ? 'facts' : 'chat');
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

  const openChat = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveId(id);
    setShowJobs(false);
    setError('');
    setSidebarOpen(false);
    setDraftsOpen(false);
    setView('chat');
    const url = new URL(location.href);
    if (id) url.searchParams.set('chat', id);
    else url.searchParams.delete('chat');
    url.searchParams.delete('view');
    url.searchParams.delete('job');
    history.replaceState(null, '', url);
  }, []);

  const openJobs = useCallback((id: string | null) => {
    setShowJobs(true);
    setView('chat');
    setJobId(id);
    setSidebarOpen(false);
    const url = new URL(location.href);
    url.searchParams.set('view', 'jobs');
    if (id) url.searchParams.set('job', id);
    else url.searchParams.delete('job');
    history.replaceState(null, '', url);
  }, []);

  const openFacts = () => {
    setView('facts');
    setShowJobs(false);
    setSidebarOpen(false);
    const url = new URL(location.href);
    url.searchParams.set('view', 'facts');
    url.searchParams.delete('job');
    history.replaceState(null, '', url);
  };

  const createChat = useCallback(async () => {
    const data = await api<{ chat: Chat }>('/fetch/api/chats', { method: 'POST' });
    setChats((current) => [data.chat, ...current.filter((chat) => chat.id !== data.chat.id)]);
    openChat(data.chat.id);
    setActiveChat(data.chat);
    return data.chat;
  }, [openChat]);

  useEffect(() => {
    void api<Gmail>('/fetch/api/gmail').then(setGmail, (reason) => setGmail({ error: String(reason) }));
    void loadJobs();
    void loadChats().then((list) => {
      if (activeIdRef.current || !list.length) return;
      // Pick a chat to show behind the jobs view without leaving it.
      if (new URLSearchParams(location.search).get('view') === 'jobs') {
        activeIdRef.current = list[0].id;
        setActiveId(list[0].id);
      } else openChat(list[0].id);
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
      setMessage('');
      setActiveChat({
        ...chat,
        title: chat.title === 'New chat' ? content.replace(/\s+/g, ' ').slice(0, 56) : chat.title,
        status: 'running',
        statusDetail: 'Starting agent…',
        turns: [...chat.turns,
          { id: `local-${now}`, role: 'user', content, createdAt: now },
          { id: `local-agent-${now}`, role: 'assistant', content: '', createdAt: now },
        ],
      });
      setChats((current) => current.map((item) => item.id === id ? { ...item, status: 'running', statusDetail: 'Starting agent…' } : item));
      await api<{ chat: Chat }>(`/fetch/api/chats/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (activeIdRef.current === id) setStreamRevision((revision) => revision + 1);
      void loadChats();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      if (activeIdRef.current) setStreamRevision((revision) => revision + 1);
    } finally {
      setSending(false);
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
  const activeJobs = jobs.filter((job) => !job.deletedAt);
  const jobTitle = (id: string | null | undefined) => jobs.find((job) => job.id === id)?.title;
  const running = visibleChat?.status === 'running';
  const drafts = visibleChat?.drafts ?? [];
  const unsentDrafts = drafts.filter((draft) => draft.status !== 'sent').length;
  const cost = (visibleChat?.turns ?? []).reduce((total, turn) => (
    total + Object.values(turn.costs ?? {}).reduce((sum, amount) => sum + amount, 0)
  ), 0);
  const gmailError = typeof gmail?.error === 'object' ? gmail.error.message : gmail?.error;
  const suggestions = ['Summarize my unread email', 'Find receipts from this month', 'Draft a reply to my latest message'];

  return (
    <div className="relative flex h-dvh overflow-hidden bg-[#fff7f4] text-[#121212]">
      <link rel="stylesheet" precedence="default" href={FONTS} />
      {sidebarOpen && <button aria-label="Close sidebar" onClick={() => setSidebarOpen(false)} className="absolute inset-0 z-20 bg-[#121212]/30 md:hidden" />}
      <aside className={`absolute inset-y-0 left-0 z-30 flex w-80 shrink-0 flex-col border-r border-[#121212] bg-[#fff7f4] transition-transform md:relative md:w-[340px] md:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex items-center justify-between border-b border-[#121212] px-5 py-4">
          <a href="/fetch" className="text-3xl font-semibold tracking-tight" style={serif}>Fetch</a>
          <div className="flex text-xs tracking-wide" style={mono}>
            <span className="bg-[#121212] px-3 py-1.5 text-[#f4d06f]">Inbox</span>
            <span className="bg-[#f4d06f] px-3 py-1.5">{chats.length} {chats.length === 1 ? 'chat' : 'chats'}</span>
          </div>
        </div>
        <button onClick={() => void newChat()} className="flex items-center justify-between border-b border-[#121212] px-5 py-3 text-sm font-medium tracking-wide hover:bg-[#121212] hover:text-[#fff7f4]" style={mono}>
          New chat <span aria-hidden="true">+</span>
        </button>
        <button onClick={() => openJobs(null)} className={`flex items-center justify-between border-b border-[#121212] px-5 py-3 text-sm font-medium tracking-wide ${showJobs ? 'bg-[#121212] text-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'}`} style={mono}>
          Scheduled jobs <span className="font-light">{activeJobs.length}</span>
        </button>
        <button onClick={openFacts} className={`flex items-center justify-between border-b border-[#121212] px-5 py-3 text-sm font-medium tracking-wide ${view === 'facts' ? 'bg-[#121212] text-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'}`} style={mono}>
          What Fetch knows about you <span aria-hidden="true">→</span>
        </button>
        <nav className="flex-1 overflow-y-auto" aria-label="Chats">
          {loading ? <div className="flex items-center gap-2 px-5 py-4 text-xs" style={mono}><Spinner /> Loading chats…</div>
            : chats.length === 0 ? <p className="px-5 py-4 text-base" style={serif}>No chats yet. Start something new.</p>
              : chats.map((chat) => (
                <button key={chat.id} onClick={() => openChat(chat.id)} className={`block w-full border-b border-[#121212] text-left ${activeId === chat.id && !showJobs && view === 'chat' ? 'bg-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'}`}>
                  <span className="block px-5 pt-4 pb-3 text-[1.15rem] leading-tight font-semibold" style={serif}>{chat.title}</span>
                  <span className="flex border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
                    {chat.status === 'running'
                      ? <span className="flex min-w-0 items-center gap-2 px-5 py-1.5"><Spinner /><span className="truncate">{chat.statusDetail || 'Working…'}</span></span>
                      : chat.scheduledJobId
                        ? <span className="min-w-0 truncate border-r border-[#121212] px-5 py-1.5" title={jobTitle(chat.scheduledJobId)}>Scheduled</span>
                        : <span className="border-r border-[#121212] px-5 py-1.5">Gmail</span>}
                    <span className="ml-auto shrink-0 px-5 py-1.5 font-light">{chatTime(chat.updatedAt)}</span>
                  </span>
                </button>
              ))}
        </nav>
        <div className="border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
          <div className="flex border-b border-[#121212]">
            <span className="border-r border-[#121212] px-5 py-2">Gmail</span>
            {!gmail ? <span className="px-3 py-2 font-light">Checking…</span>
              : gmailError ? <a href="/fetch/login" className="px-3 py-2 font-medium underline">Reconnect →</a>
                : <span className="px-3 py-2 font-light">Connected</span>}
          </div>
          <div className="flex items-center px-5 py-2">
            <span className="truncate font-light" title={user}>{user}</span>
            <a href="/fetch/logout" className="ml-auto shrink-0 pl-3 font-medium">Sign out →</a>
          </div>
        </div>
      </aside>

      {view === 'facts' ? <Facts onOpenChat={openChat} onOpenSidebar={() => setSidebarOpen(true)} /> : <main className="flex min-w-0 flex-1 flex-col">
        {showJobs ? <>
          <header className="shrink-0 border-b border-[#121212] px-6 pt-5 pb-4 md:px-10">
            <button onClick={() => setSidebarOpen(true)} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All chats</button>
            <h1 className="text-3xl leading-tight font-semibold md:text-4xl" style={serif}>Scheduled jobs</h1>
            <div className="mt-2 flex items-center gap-3 text-xs tracking-wide" style={mono}>
              <span className="font-light">Checked every 10 minutes · each run starts a new chat</span>
              <button onClick={() => openJobs('new')} className="ml-auto shrink-0 bg-[#f4d06f] px-3 py-1 font-medium hover:bg-[#121212] hover:text-[#f4d06f]">New job +</button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Jobs jobId={jobId} onSelectJob={openJobs} onOpenChat={openChat} onJobsChange={setJobs} />
          </div>
        </> : <>
        <header className="shrink-0 border-b border-[#121212] px-6 pt-5 pb-4 md:px-10">
          <button onClick={() => setSidebarOpen(true)} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All chats</button>
          <h1 className="line-clamp-2 text-3xl leading-tight font-semibold md:text-4xl" style={serif}>{visibleChat?.title || 'New chat'}</h1>
          <div className="mt-2 flex items-center gap-3 text-xs tracking-wide" style={mono}>
            {visibleChat?.scheduledJobId
              ? <button onClick={() => openJobs(visibleChat.scheduledJobId)} className="min-w-0 truncate text-left">From scheduled job <span className="font-medium underline">{jobTitle(visibleChat.scheduledJobId) ?? 'Open job'}</span> →</button>
              : <span>Words by <span className="font-medium">You</span> &amp; <span className="font-medium">Fetch</span><span className="font-light"> · DeepSeek V4.1 Flash · Gmail</span></span>}
            {running && <span className="ml-auto flex items-center gap-2 bg-[#f4d06f] px-3 py-1"><Spinner /><span className="hidden sm:inline">{visibleChat.statusDetail || 'Working…'}</span></span>}
            {drafts.length > 0 && <button onClick={() => setDraftsOpen(true)} className={`${running ? '' : 'ml-auto '}shrink-0 bg-[#121212] px-3 py-1 text-[#f4d06f] xl:hidden`}>{unsentDrafts ? `${unsentDrafts} ${unsentDrafts === 1 ? 'draft' : 'drafts'}` : 'Drafts'} →</button>}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!visibleChat || visibleChat.turns.length === 0 ? (
            <div className="mx-auto flex h-full max-w-3xl flex-col justify-center px-6 py-12 md:px-10">
              <div className="border border-[#121212] bg-[#f4d06f]">
                <div className="px-8 pt-8 pb-6">
                  <h2 className="text-3xl font-semibold" style={serif}>What can Fetch bring you?</h2>
                  <p className="mt-3 text-lg leading-snug" style={serif}>Ask about your inbox, find an old conversation, or have an email drafted for you to review and send.</p>
                </div>
                <div className="border-t border-[#121212]">{suggestions.map((suggestion) => (
                  <button key={suggestion} onClick={() => setMessage(suggestion)} className="flex w-full items-center justify-between border-b border-[#121212] px-8 py-3 text-left text-sm font-medium tracking-wide last:border-b-0 hover:bg-[#121212] hover:text-[#f4d06f]" style={mono}>
                    {suggestion} <span aria-hidden="true">→</span>
                  </button>
                ))}</div>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl px-6 py-8 md:px-10">
              <div className="flex flex-col gap-8">{visibleChat.turns.map((turn, turnIndex) => {
                const live = running && turnIndex === visibleChat.turns.length - 1;
                const steps = turn.steps ?? [];
                return (
                <article key={turn.id} className={turn.role === 'user' ? 'ml-auto max-w-[85%] border border-[#121212]' : 'max-w-[85%]'}>
                  {turn.role === 'user' ? <>
                    <div className="border-b border-[#121212] px-4 py-1.5 text-[11px] tracking-wide" style={mono}>Words by <span className="font-medium">{turn.scheduledJobId ? 'Schedule' : 'You'}</span></div>
                    <p className="whitespace-pre-wrap px-4 py-3 text-[1.05rem] leading-relaxed" style={serif}>{turn.content}</p>
                  </> : <>
                    <div className="mb-1 text-[11px] tracking-wide" style={mono}>Words by <span className="font-medium">Fetch</span></div>
                    {steps.length > 0 && <div className="mb-4 divide-y divide-[#121212] border border-[#121212]">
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
          )}
        </div>

        <div className="shrink-0 border-t border-[#121212]">
          <div className="mx-auto max-w-3xl px-6 py-5 md:px-10">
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
              <div className="flex border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
                <span className="min-w-0 truncate px-4 py-2 font-light" title="Model cost of this chat">${cost.toFixed(2)}</span>
                {running ? (
                  <button onClick={() => void stopAgent()} disabled={stopping || sending} className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap border-l border-[#121212] bg-[#121212] px-5 py-2 text-xs font-medium text-[#f4d06f] hover:bg-[#e20a39] hover:text-[#fff7f4] disabled:cursor-not-allowed disabled:opacity-60" aria-label="Stop agent">
                    {stopping ? <Spinner /> : <span aria-hidden="true" className="inline-block size-2 bg-current" />} Stop
                  </button>
                ) : (
                  <button onClick={() => void sendMessage()} disabled={!message.trim() || sending} className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap border-l border-[#121212] px-5 py-2 text-xs font-medium hover:bg-[#121212] hover:text-[#fff7f4] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#121212]" aria-label="Send message">
                    {sending ? <Spinner /> : null} Send →
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
        </>}
      </main>}

      {visibleChat && !showJobs && view === 'chat' && drafts.length > 0 && (
        <DraftsPane
          chatId={visibleChat.id}
          drafts={drafts}
          open={draftsOpen}
          onClose={() => setDraftsOpen(false)}
          onChange={updateDraft}
          onRemove={removeDraft}
        />
      )}
    </div>
  );
}
