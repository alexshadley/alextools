import { useCallback, useEffect, useRef, useState } from 'react';
import { type Draft, DraftsPane } from './drafts';
import Jobs, { type Job } from './jobs';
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
  status: 'idle' | 'running';
  statusDetail: string | null;
  scheduledJobId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

type Chat = ChatSummary & { turns: Turn[]; drafts: Draft[] };
type Gmail = { emailAddress?: string; messagesTotal?: number; error?: string | { message: string } };

const MODEL_KEY = 'fetch:model';

const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Newsreader:opsz,wght@6..72,400;6..72,600&display=swap';

export default function Fetch() {
  const user = document.querySelector<HTMLMetaElement>('meta[name="fetch-user"]')?.content;
  const [gmail, setGmail] = useState<Gmail | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => new URLSearchParams(location.search).get('chat'));
  const [jobId, setJobId] = useState<string | null>(() => new URLSearchParams(location.search).get('job'));
  const [showJobs, setShowJobs] = useState(() => new URLSearchParams(location.search).get('view') === 'jobs');
  const [jobs, setJobs] = useState<Job[]>([]);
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
  // The MCP OAuth callback returns to ?view=connections; older links use ?view=facts.
  const [settingsOpen, setSettingsOpen] = useState(() => ['settings', 'facts', 'connections'].includes(new URLSearchParams(location.search).get('view') ?? ''));
  const [settingsSection, setSettingsSection] = useState<'connections' | undefined>(() => new URLSearchParams(location.search).get('view') === 'connections' ? 'connections' : undefined);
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
    const url = new URL(location.href);
    if (id) url.searchParams.set('chat', id);
    else url.searchParams.delete('chat');
    url.searchParams.delete('view');
    url.searchParams.delete('job');
    history.replaceState(null, '', url);
  }, []);

  const openJobs = useCallback((id: string | null) => {
    setShowJobs(true);
    setJobId(id);
    setSidebarOpen(false);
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
      setChats((current) => current.map((item) => item.id === id ? { ...item, status: 'running', statusDetail: 'Starting agent…' } : item));
      await api<{ chat: Chat }>(`/fetch/api/chats/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, model, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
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
  const jobTitle = (id: string | null | undefined) => jobs.find((job) => job.id === id)?.title;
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
        <div className="border-b border-[#121212] px-5 py-3">
          <button onClick={() => void newChat()} className={`${button('primary', 'lg')} w-full justify-between text-sm`} style={mono}>
            New chat <span aria-hidden="true">+</span>
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto" aria-label="Chats">
          {loading ? <div className="flex items-center gap-2 px-5 py-4 text-xs" style={mono}><Spinner /> Loading chats…</div>
            : chats.length === 0 ? <p className="px-5 py-4 text-base" style={serif}>No chats yet. Start something new.</p>
              : chats.map((chat) => (
                <button key={chat.id} onClick={() => openChat(chat.id)} title={chat.title} className={`flex w-full items-center gap-2 border-b border-[#121212] px-5 py-2.5 text-left text-[1.05rem] leading-tight ${activeId === chat.id && !showJobs ? 'bg-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'}`} style={serif}>
                  <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                  {chat.status === 'running' && <Spinner />}
                </button>
              ))}
        </nav>
        <button onClick={() => openJobs(null)} className={`border-t border-[#121212] px-5 py-2.5 text-left text-sm font-medium tracking-wide ${showJobs ? 'bg-[#121212] text-[#f4d06f]' : 'hover:bg-[#f4d06f]/25'}`} style={mono}>
          Scheduled jobs
        </button>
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
            <button onClick={() => setSidebarOpen(true)} className="mb-3 text-xs font-medium tracking-wide md:hidden" style={mono} aria-label="Open sidebar">← All chats</button>
            <h1 className="text-3xl leading-tight font-semibold md:text-4xl" style={serif}>Scheduled jobs</h1>
            <div className="mt-2 flex items-center gap-3 text-xs tracking-wide" style={mono}>
              <span className="font-light">Checked every 10 minutes · each run starts a new chat</span>
              <button onClick={() => openJobs('new')} className={`ml-auto ${button('primary')}`}>New job +</button>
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
              : <span className="font-light">{chatModelName ? `${chatModelName} · ` : ''}Gmail</span>}
            {running && <span className="ml-auto flex items-center gap-2 bg-[#f4d06f] px-3 py-1"><Spinner /><span className="hidden sm:inline">{visibleChat.statusDetail || 'Working…'}</span></span>}
            {drafts.length > 0 && <button onClick={() => setDraftsOpen(true)} className={`${running ? '' : 'ml-auto '}${button('dark')} xl:hidden`}>{unsentDrafts ? `${unsentDrafts} ${unsentDrafts === 1 ? 'draft' : 'drafts'}` : 'Drafts'} →</button>}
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
                <article key={turn.id} className={turn.role === 'user' ? 'ml-auto max-w-[85%]' : 'max-w-[85%]'}>
                  {turn.role === 'user' ? <>
                    <div className="mb-1 text-right text-[11px] font-medium tracking-wide" style={mono}>{turn.scheduledJobId ? 'Schedule' : 'You'}</div>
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
          </div>
        </div>
        </>}
      </main>

      {visibleChat && !showJobs && drafts.length > 0 && (
        <DraftsPane
          chatId={visibleChat.id}
          drafts={drafts}
          open={draftsOpen}
          onClose={() => setDraftsOpen(false)}
          onChange={updateDraft}
          onRemove={removeDraft}
        />
      )}

      {settingsOpen && <Settings user={user} section={settingsSection} onClose={closeSettings} onOpenChat={(id) => { closeSettings(); openChat(id); }} />}
    </div>
  );
}
