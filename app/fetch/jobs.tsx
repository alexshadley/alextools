import { useCallback, useEffect, useState } from 'react';

export type JobRun = { scheduledFor: string; chatId: string; chatTitle: string | null; status: 'idle' | 'running' | null };

export type Job = {
  id: string;
  title: string;
  instructions: string;
  cron: string;
  timezone: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  sourceChatId: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  upcoming: string[];
  runs: JobRun[];
};

type Draft = { title: string; instructions: string; cron: string; timezone: string };

const mono = { fontFamily: '"DM Mono", ui-monospace, monospace' };
const serif = { fontFamily: '"Newsreader", Georgia, serif' };
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
const PRESETS = [
  { label: 'Hourly', cron: '0 * * * *' },
  { label: 'Daily 8:00', cron: '0 8 * * *' },
  { label: 'Weekdays 8:00', cron: '0 8 * * 1-5' },
  { label: 'Mondays 9:00', cron: '0 9 * * 1' },
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export function when(value: string | null) {
  if (!value) return '—';
  if (value.startsWith('manual:')) value = value.slice(7);
  return new Date(value).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <label className="block border-b border-[#121212] last:border-b-0">
      <span className="flex items-center border-b border-[#121212] px-4 py-1.5 text-[11px] tracking-wide" style={mono}>
        {label}{hint && <span className="ml-auto font-light">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function Editor({ job, onSaved, onDeleted, onRestored, onOpenChat, onBack }: {
  job: Job | null;
  onSaved: (job: Job) => void;
  onDeleted: (job: Job) => void;
  onRestored: (job: Job) => void;
  onOpenChat: (id: string) => void;
  onBack: () => void;
}) {
  // The parent remounts the editor when the saved job changes, so polling never clobbers edits.
  const [initial] = useState<Draft>(() => job
    ? { title: job.title, instructions: job.instructions, cron: job.cron, timezone: job.timezone }
    : { title: '', instructions: '', cron: '0 8 * * 1-5', timezone: browserZone });
  const [draft, setDraft] = useState(initial);
  const [preview, setPreview] = useState<{ upcoming?: string[]; error?: string }>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ cron: draft.cron, timezone: draft.timezone });
      fetch(`/fetch/api/jobs/preview?${query}`, { signal: controller.signal })
        .then((response) => response.json())
        .then(setPreview, () => {});
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [draft.cron, draft.timezone]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const deleted = Boolean(job?.deletedAt);
  const act = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(null);
    }
  };
  const save = () => act('save', async () => {
    const data = job
      ? await api<{ job: Job }>(`/fetch/api/jobs/${job.id}`, send('PATCH', draft))
      : await api<{ job: Job }>('/fetch/api/jobs', send('POST', draft));
    onSaved(data.job);
  });
  const runNow = () => act('run', async () => {
    const data = await api<{ chatId: string; job: Job }>(`/fetch/api/jobs/${job!.id}/run`, send('POST'));
    onSaved(data.job);
    onOpenChat(data.chatId);
  });
  const remove = () => act('delete', async () => {
    onDeleted((await api<{ job: Job }>(`/fetch/api/jobs/${job!.id}`, send('DELETE'))).job);
  });
  const restore = () => act('restore', async () => {
    onRestored((await api<{ job: Job }>(`/fetch/api/jobs/${job!.id}/restore`, send('POST'))).job);
  });
  const input = 'block w-full bg-transparent px-4 py-3 outline-none placeholder:text-[#121212]/40 disabled:cursor-not-allowed disabled:opacity-60';
  const button = 'border-l border-[#121212] px-5 py-2.5 text-xs font-medium tracking-wide hover:bg-[#121212] hover:text-[#fff7f4] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#121212]';

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 md:px-10">
      <button onClick={onBack} className="mb-4 text-xs font-medium tracking-wide" style={mono}>← All jobs</button>
      {deleted && (
        <div className="mb-4 flex items-center border border-[#121212] bg-[#f4d06f] text-xs" style={mono}>
          <span className="px-4 py-2.5">Deleted {when(job!.deletedAt)}. It will not run until restored.</span>
          <button onClick={() => void restore()} disabled={busy !== null} className={`ml-auto ${button}`}>Restore →</button>
        </div>
      )}
      <div className="border border-[#121212]">
        <Field label="Title">
          <input value={draft.title} disabled={deleted} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Defaults to the start of the instructions" className={`${input} text-xl font-semibold`} style={serif} maxLength={120} />
        </Field>
        <Field label="Startup instructions" hint="The first message of each run’s chat">
          <textarea value={draft.instructions} disabled={deleted} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} rows={5} placeholder="Summarize anything important in my inbox from the last day." className={`${input} min-h-32 resize-y text-[1.05rem] leading-relaxed`} style={serif} />
        </Field>
        <Field label="Schedule" hint="minute hour day month weekday">
          <input value={draft.cron} disabled={deleted} onChange={(event) => setDraft({ ...draft, cron: event.target.value })} className={`${input} text-base`} style={mono} spellCheck={false} />
          <span className="flex flex-wrap border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
            {PRESETS.map((preset) => (
              <button key={preset.cron} type="button" disabled={deleted} onClick={() => setDraft({ ...draft, cron: preset.cron })} className={`border-r border-[#121212] px-3 py-1.5 disabled:opacity-40 ${draft.cron === preset.cron ? 'bg-[#121212] text-[#f4d06f]' : 'hover:bg-[#f4d06f]'}`}>{preset.label}</button>
            ))}
          </span>
        </Field>
        <Field label="Time zone">
          <input value={draft.timezone} disabled={deleted} list="fetch-time-zones" onChange={(event) => setDraft({ ...draft, timezone: event.target.value })} className={`${input} text-sm`} style={mono} spellCheck={false} />
          <datalist id="fetch-time-zones">{zones.map((zone) => <option key={zone} value={zone} />)}</datalist>
        </Field>
        <div className="border-b border-[#121212] px-4 py-2 text-[11px] tracking-wide" style={mono}>
          {preview.error ? <span className="text-[#e20a39]">{preview.error}</span>
            : preview.upcoming ? <span><span className="font-medium">Next runs</span> <span className="font-light">· {preview.upcoming.length ? preview.upcoming.map(when).join(' · ') : 'never'} · starts within 10 min</span></span>
              : <span className="font-light">Checking schedule…</span>}
        </div>
        <div className="flex text-xs" style={mono}>
          {job && !deleted && <button onClick={() => void remove()} disabled={busy !== null} className="px-5 py-2.5 font-medium tracking-wide text-[#e20a39] hover:bg-[#f8e6ea] disabled:opacity-40">Delete</button>}
          <span className="ml-auto flex">
            {job && !deleted && <button onClick={() => void runNow()} disabled={busy !== null || dirty} title={dirty ? 'Save changes first' : undefined} className={button}>{busy === 'run' ? 'Starting…' : 'Run now'}</button>}
            {!deleted && <button onClick={() => void save()} disabled={busy !== null || (job !== null && !dirty) || !draft.instructions.trim()} className={`${button} bg-[#f4d06f]`}>{busy === 'save' ? 'Saving…' : job ? 'Save changes →' : 'Create job →'}</button>}
          </span>
        </div>
      </div>
      {error && <p className="mt-3 border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}>{error}</p>}

      {job && (
        <section className="mt-8">
          <h3 className="mb-2 flex text-[11px] tracking-wide" style={mono}>
            <span className="font-medium">Recent runs</span>
            {job.sourceChatId && <button onClick={() => onOpenChat(job.sourceChatId!)} className="ml-auto underline">Created in chat →</button>}
          </h3>
          {job.runs.length === 0 ? <p className="border border-[#121212] px-4 py-3 text-base" style={serif}>No runs yet.</p> : (
            <div className="border border-[#121212]">{job.runs.map((run) => (
              <button key={run.scheduledFor} onClick={() => onOpenChat(run.chatId)} className="flex w-full items-center gap-3 border-b border-[#121212] px-4 py-2.5 text-left text-xs last:border-b-0 hover:bg-[#f4d06f]/25" style={mono}>
                <span className="font-medium">{when(run.scheduledFor)}</span>
                {run.scheduledFor.startsWith('manual:') && <span className="bg-[#121212] px-1.5 text-[#f4d06f]">Manual</span>}
                <span className="truncate font-light">{run.status === 'running' ? 'Running…' : run.chatTitle ?? 'Chat'}</span>
                <span className="ml-auto shrink-0">Open →</span>
              </button>
            ))}</div>
          )}
        </section>
      )}
    </div>
  );
}

export default function Jobs({ jobId, onSelectJob, onOpenChat, onJobsChange }: {
  jobId: string | null;
  onSelectJob: (id: string | null) => void;
  onOpenChat: (id: string) => void;
  onJobsChange: (jobs: Job[]) => void;
}) {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);

  const update = useCallback((next: Job[]) => {
    setJobs(next);
    onJobsChange(next);
  }, [onJobsChange]);
  const load = useCallback(async () => {
    try {
      update((await api<{ jobs: Job[] }>('/fetch/api/jobs')).jobs);
    } catch (reason) {
      setError(message(reason));
    }
  }, [update]);
  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), 10_000);
    return () => clearInterval(interval);
  }, [load]);

  const replace = (job: Job) => update([job, ...(jobs ?? []).filter((item) => item.id !== job.id)]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
  const active = (jobs ?? []).filter((job) => !job.deletedAt);
  const deleted = (jobs ?? []).filter((job) => job.deletedAt);
  const selected = jobId && jobId !== 'new' ? jobs?.find((job) => job.id === jobId) ?? null : null;

  if (jobId && (jobId === 'new' || selected)) {
    return (
      <Editor
        key={selected ? `${selected.id}:${selected.updatedAt}:${selected.deletedAt}` : 'new'}
        job={selected}
        onSaved={(job) => { replace(job); onSelectJob(job.id); }}
        onDeleted={(job) => { replace(job); onSelectJob(null); }}
        onRestored={replace}
        onOpenChat={onOpenChat}
        onBack={() => onSelectJob(null)}
      />
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 md:px-10">
      {error && <p className="mb-4 border border-[#e20a39] bg-[#f8e6ea] px-3 py-2 text-xs text-[#e20a39]" style={mono}>{error}</p>}
      {jobs === null ? <p className="text-xs" style={mono}>Loading jobs…</p> : active.length === 0 ? (
        <div className="border border-[#121212] bg-[#f4d06f]">
          <div className="px-8 pt-8 pb-6">
            <h2 className="text-3xl font-semibold" style={serif}>Nothing scheduled yet.</h2>
            <p className="mt-3 text-lg leading-snug" style={serif}>A scheduled job starts a new chat with your instructions on a cron schedule. Create one here, or ask Fetch to schedule something for you.</p>
          </div>
          <button onClick={() => onSelectJob('new')} className="flex w-full items-center justify-between border-t border-[#121212] px-8 py-3 text-left text-sm font-medium tracking-wide hover:bg-[#121212] hover:text-[#f4d06f]" style={mono}>New scheduled job <span aria-hidden="true">+</span></button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">{active.map((job) => (
          <button key={job.id} onClick={() => onSelectJob(job.id)} className="block w-full border border-[#121212] text-left hover:bg-[#f4d06f]/25">
            <span className="block px-5 pt-4 text-[1.3rem] leading-tight font-semibold" style={serif}>{job.title}</span>
            <span className="line-clamp-2 px-5 pt-1 pb-3 text-base leading-snug" style={serif}>{job.instructions}</span>
            <span className="flex flex-wrap border-t border-[#121212] text-[11px] tracking-wide" style={mono}>
              <span className="border-r border-[#121212] bg-[#121212] px-4 py-1.5 text-[#f4d06f]">{job.cron}</span>
              <span className="border-r border-[#121212] px-4 py-1.5 font-light">{job.timezone}</span>
              <span className="px-4 py-1.5">Next <span className="font-light">{when(job.nextRunAt)}</span></span>
              <span className="ml-auto px-4 py-1.5">Last <span className="font-light">{when(job.lastRunAt)}</span></span>
            </span>
          </button>
        ))}</div>
      )}

      {deleted.length > 0 && (
        <section className="mt-8">
          <button onClick={() => setShowDeleted(!showDeleted)} className="mb-2 text-[11px] font-medium tracking-wide" style={mono}>
            {showDeleted ? '▾' : '▸'} Deleted · {deleted.length}
          </button>
          {showDeleted && <div className="border border-[#121212]">{deleted.map((job) => (
            <div key={job.id} className="flex items-center border-b border-[#121212] last:border-b-0">
              <button onClick={() => onSelectJob(job.id)} className="min-w-0 flex-1 px-4 py-2.5 text-left">
                <span className="block truncate text-base text-[#121212]/60 line-through" style={serif}>{job.title}</span>
                <span className="block text-[11px] font-light tracking-wide" style={mono}>{job.cron} · deleted {when(job.deletedAt)}</span>
              </button>
              <button onClick={() => void api<{ job: Job }>(`/fetch/api/jobs/${job.id}/restore`, send('POST')).then((data) => replace(data.job), (reason) => setError(message(reason)))} className="self-stretch border-l border-[#121212] px-5 text-xs font-medium tracking-wide hover:bg-[#121212] hover:text-[#fff7f4]" style={mono}>Restore</button>
            </div>
          ))}</div>}
        </section>
      )}
    </div>
  );
}
