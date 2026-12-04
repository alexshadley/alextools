import { useEffect, useState } from 'react';

type Gmail = { emailAddress?: string; messagesTotal?: number; error?: string | { message: string } };

export default function Fetch() {
  const user = document.querySelector<HTMLMetaElement>('meta[name="fetch-user"]')?.content;
  const [gmail, setGmail] = useState<Gmail | null>(null);

  useEffect(() => {
    fetch('/fetch/api/gmail').then((r) => r.json()).then(setGmail, (e) => setGmail({ error: String(e) }));
  }, []);

  const error = typeof gmail?.error === 'object' ? gmail.error.message : gmail?.error;

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">🐕 Fetch</h1>
        <div className="flex items-center gap-3 text-sm text-zinc-500">
          <span>{user}</span>
          <a href="/fetch/logout" className="underline hover:text-zinc-900 dark:hover:text-zinc-50">Sign out</a>
        </div>
      </header>
      <p className="text-sm text-zinc-500">
        {!gmail ? 'Checking Gmail…'
          : error ? <>Gmail: {error}. <a href="/fetch/login" className="underline">Reconnect</a></>
          : `Gmail connected · ${gmail.messagesTotal?.toLocaleString()} messages`}
      </p>
    </div>
  );
}
