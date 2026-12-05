import { useEffect, useRef } from 'react';
import BrowserSettings from './browser';
import Connections from './connections';
import Facts from './facts';
import { button, mono, serif } from './ui';

export default function Settings({ user, section, onClose, onOpenChat }: {
  user?: string;
  /** Scrolls to this section on open, e.g. after the MCP OAuth callback. */
  section?: 'connections';
  onClose: () => void;
  onOpenChat: (id: string) => void;
}) {
  const connectionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (section === 'connections') connectionsRef.current?.scrollIntoView({ block: 'start' });
  }, [section]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button aria-label="Close settings" onClick={onClose} className="absolute inset-0 bg-[#121212]/40" />
      <div role="dialog" aria-modal="true" aria-labelledby="settings-title" className="relative flex max-h-full w-full max-w-2xl flex-col border border-[#121212] bg-[#fff7f4]">
        <header className="flex shrink-0 items-center justify-between border-b border-[#121212] px-6 py-4">
          <h2 id="settings-title" className="text-3xl font-semibold tracking-tight" style={serif}>Settings</h2>
          <button onClick={onClose} className={`${button()} text-xs`} style={mono}>Close ×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <Facts onOpenChat={onOpenChat} />
          <div ref={connectionsRef} className="mt-10 scroll-mt-6"><Connections /></div>
          <div className="mt-10"><BrowserSettings /></div>
          <section className="mt-10 flex flex-col gap-4">
            <h3 className="text-2xl leading-tight font-semibold" style={serif}>Account</h3>
            <div className="flex items-center gap-3 border border-[#121212] py-2 pr-2.5 text-[11px] tracking-wide" style={mono}>
              <span className="min-w-0 flex-1 truncate px-5 font-light" title={user}>Signed in as {user}</span>
              <a href="/fetch/logout" className={button()}>Sign out</a>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
