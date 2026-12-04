import { useCallback, useEffect, useRef, useState } from 'react';

type Turn = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  error?: string;
};

type ChatSummary = {
  id: string;
  title: string;
  status: 'idle' | 'running';
  statusDetail: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

type Chat = ChatSummary & { turns: Turn[] };
type Gmail = { emailAddress?: string; messagesTotal?: number; error?: string | { message: string } };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function PlusIcon() {
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="size-4"><path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>;
}

function SidebarIcon() {
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="size-5"><rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" stroke="currentColor" strokeWidth="1.5" /><path d="M7.25 4v12" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

function ArrowUpIcon() {
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="size-4"><path d="M10 15V5m0 0L5.5 9.5M10 5l4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Spinner({ className = '' }: { className?: string }) {
  return <span className={`inline-block size-3 animate-spin rounded-full border-[1.5px] border-current border-r-transparent ${className}`} aria-label="Working" />;
}

function chatTime(value: string) {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function Fetch() {
  const user = document.querySelector<HTMLMetaElement>('meta[name="fetch-user"]')?.content;
  const [gmail, setGmail] = useState<Gmail | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => new URLSearchParams(location.search).get('chat'));
  const [activeChat, setActiveChat] = useState<Chat | null>(null);
  const [streamRevision, setStreamRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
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

  const openChat = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveId(id);
    setError('');
    setSidebarOpen(false);
    const url = new URL(location.href);
    if (id) url.searchParams.set('chat', id);
    else url.searchParams.delete('chat');
    history.replaceState(null, '', url);
  }, []);

  const createChat = useCallback(async () => {
    const data = await api<{ chat: Chat }>('/fetch/api/chats', { method: 'POST' });
    setChats((current) => [data.chat, ...current.filter((chat) => chat.id !== data.chat.id)]);
    openChat(data.chat.id);
    setActiveChat(data.chat);
    return data.chat;
  }, [openChat]);

  useEffect(() => {
    void api<Gmail>('/fetch/api/gmail').then(setGmail, (reason) => setGmail({ error: String(reason) }));
    void loadChats().then((list) => {
      if (!activeIdRef.current && list.length) openChat(list[0].id);
    });
    const interval = setInterval(() => void loadChats(), 4000);
    return () => clearInterval(interval);
  }, [loadChats, openChat]);

  useEffect(() => {
    activeIdRef.current = activeId;
    if (!activeId) return;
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
        if (!controller.signal.aborted) void loadChats();
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void connect();
    return () => controller.abort();
  }, [activeId, streamRevision, loadChats]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [activeChat]);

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
        body: JSON.stringify({ content }),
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

  const visibleChat = activeChat?.id === activeId ? activeChat : null;
  const running = visibleChat?.status === 'running';
  const gmailError = typeof gmail?.error === 'object' ? gmail.error.message : gmail?.error;
  const suggestions = ['Summarize my unread email', 'Find receipts from this month', 'Draft a reply to my latest message'];

  return (
    <div className="flex h-dvh overflow-hidden bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {sidebarOpen && <button aria-label="Close sidebar" onClick={() => setSidebarOpen(false)} className="absolute inset-0 z-20 bg-black/30 md:hidden" />}
      <aside className={`absolute inset-y-0 left-0 z-30 flex w-72 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 transition-transform md:relative md:translate-x-0 dark:border-zinc-800 dark:bg-zinc-900/60 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-16 items-center justify-between px-4">
          <a href="/fetch" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><span aria-hidden="true">🐕</span> Fetch</a>
          <button onClick={() => setSidebarOpen(false)} className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-200/70 md:hidden dark:hover:bg-zinc-800" aria-label="Close sidebar"><SidebarIcon /></button>
        </div>
        <div className="px-3">
          <button onClick={() => void newChat()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-900 px-3 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white">
            <PlusIcon /> New chat
          </button>
        </div>
        <nav className="mt-5 flex-1 overflow-y-auto px-2 pb-4" aria-label="Chats">
          <p className="px-2 pb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">Your chats</p>
          {loading ? <div className="flex items-center gap-2 px-3 py-2 text-sm text-zinc-500"><Spinner /> Loading chats…</div>
            : chats.length === 0 ? <p className="px-3 py-2 text-sm text-zinc-500">No chats yet. Start something new.</p>
              : <div className="space-y-1">{chats.map((chat) => (
                <button key={chat.id} onClick={() => openChat(chat.id)} className={`group w-full rounded-lg px-3 py-2.5 text-left transition-colors ${activeId === chat.id ? 'bg-zinc-200/80 dark:bg-zinc-800' : 'hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60'}`}>
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{chat.title}</span>
                    {chat.status === 'running' ? <Spinner className="shrink-0 text-amber-600 dark:text-amber-400" /> : <span className="shrink-0 text-[11px] text-zinc-400">{chatTime(chat.updatedAt)}</span>}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-zinc-500">{chat.status === 'running' ? chat.statusDetail || 'Working…' : new Date(chat.updatedAt).toLocaleDateString()}</span>
                </button>
              ))}</div>}
        </nav>
        <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <span className={`size-2 rounded-full ${gmail && !gmailError ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-600'}`} />
            {!gmail ? 'Checking Gmail…' : gmailError ? <a href="/fetch/login" className="text-amber-600 underline">Reconnect Gmail</a> : 'Gmail connected'}
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="truncate text-xs text-zinc-500" title={user}>{user}</span>
            <a href="/fetch/logout" className="shrink-0 text-xs text-zinc-500 underline hover:text-zinc-900 dark:hover:text-zinc-100">Sign out</a>
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-zinc-200 px-4 md:px-6 dark:border-zinc-800">
          <button onClick={() => setSidebarOpen(true)} className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-800" aria-label="Open sidebar"><SidebarIcon /></button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{visibleChat?.title || 'New chat'}</h1>
            <p className="mt-0.5 text-[11px] text-zinc-400">DeepSeek V4.1 Flash · Gmail</p>
          </div>
          {running && <div className="flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1.5 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"><Spinner /> <span className="hidden sm:inline">{visibleChat.statusDetail || 'Working…'}</span></div>}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!visibleChat || visibleChat.turns.length === 0 ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-6 py-12 text-center">
              <div className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-zinc-100 text-3xl dark:bg-zinc-900">🐕</div>
              <h2 className="text-2xl font-semibold tracking-tight">What can Fetch bring you?</h2>
              <p className="mt-2 max-w-md text-sm leading-6 text-zinc-500">Ask about your inbox, find an old conversation, or have a Gmail draft ready for review.</p>
              <div className="mt-7 flex flex-wrap justify-center gap-2">{suggestions.map((suggestion) => <button key={suggestion} onClick={() => setMessage(suggestion)} className="rounded-full border border-zinc-200 px-3.5 py-2 text-xs text-zinc-600 hover:border-zinc-400 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-100">{suggestion}</button>)}</div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl px-4 py-8 md:px-8">
              <div className="space-y-7">{visibleChat.turns.map((turn) => (
                <article key={turn.id} className={turn.role === 'user' ? 'flex justify-end' : 'w-full'}>
                  {turn.role === 'user' ? <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-zinc-900 px-4 py-3 text-sm leading-6 text-white dark:bg-zinc-800">{turn.content}</div>
                    : <div className="flex gap-3">
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-sm dark:bg-zinc-900">🐕</span>
                      <div className="min-w-0 flex-1 pt-0.5">
                        {!turn.content && running ? <div className="flex items-center gap-2 text-sm text-zinc-500"><Spinner /><span>{visibleChat.statusDetail || 'Thinking…'}</span></div>
                          : <div className="whitespace-pre-wrap text-[15px] leading-7 text-zinc-800 dark:text-zinc-200">{turn.content}</div>}
                        {turn.error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">{turn.error}</p>}
                      </div>
                    </div>}
                </article>
              ))}</div>
              <div ref={bottomRef} className="h-4" />
            </div>
          )}
        </div>

        <div className="shrink-0 bg-gradient-to-t from-white via-white to-white/0 px-4 pb-4 pt-3 md:px-8 dark:from-zinc-950 dark:via-zinc-950 dark:to-zinc-950/0">
          <div className="mx-auto max-w-3xl">
            {error && <div className="mb-2 flex items-center justify-between rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
            <div className="flex items-end gap-2 rounded-2xl border border-zinc-300 bg-white p-2 shadow-sm focus-within:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:focus-within:border-zinc-500">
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
                rows={1}
                placeholder={running ? 'Fetch is working in this chat…' : 'Ask Fetch anything…'}
                className="max-h-44 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-6 outline-none placeholder:text-zinc-400 disabled:cursor-not-allowed"
                aria-label="Message Fetch"
              />
              <button onClick={() => void sendMessage()} disabled={!message.trim() || sending || running} className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-30 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white" aria-label="Send message">{sending ? <Spinner /> : <ArrowUpIcon />}</button>
            </div>
            <p className="mt-2 text-center text-[11px] text-zinc-400">Fetch can search and read Gmail, and create drafts for your review.</p>
          </div>
        </div>
      </main>
    </div>
  );
}
