import type { ReactNode } from 'react';
import Markdown from './markdown';
import { mono, serif, Spinner } from './ui';

export type Step =
  | { id: string; kind: 'thinking'; content: string }
  | { id: string; kind: 'text'; content: string }
  | { id: string; kind: 'tool'; name: string; arguments: string; status: 'pending' | 'running' | 'done' | 'error'; result?: string; wakeAt?: string };

type ToolStep = Extract<Step, { kind: 'tool' }>;
type Json = Record<string, unknown>;
type EmailSummary = { id?: string; from?: string; subject?: string; date?: string; snippet?: string };
type SearchResult = { title?: string; url?: string; description?: string };

function parseJson(value: string | undefined): unknown {
  try {
    return value ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
}

function asObject(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function str(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function pretty(value: string | undefined) {
  const parsed = parseJson(value);
  return parsed === undefined ? value ?? '' : JSON.stringify(parsed, null, 2);
}

/**
 * The workflow cuts long tool results off at a fixed length, leaving invalid JSON. These helpers
 * recover what they can: whole string fields, a cut-off trailing string, and complete array items.
 */
function decodeJsonString(raw: string) {
  try {
    return JSON.parse(`"${raw.replace(/\\u?[0-9a-fA-F]{0,3}$|\\$/, '')}"`) as string;
  } catch {
    return raw;
  }
}

function salvageString(raw: string, key: string, allowCutOff = false) {
  const match = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)(")?`).exec(raw);
  if (!match || (!match[2] && !allowCutOff)) return '';
  return decodeJsonString(match[1]);
}

function salvageObjects(raw: string, key: string): Json[] {
  const start = raw.indexOf(`"${key}":[`);
  if (start < 0) return [];
  const items: Json[] = [];
  let depth = 0;
  let inString = false;
  let itemStart = -1;
  for (let index = start + key.length + 4; index < raw.length; index++) {
    const char = raw[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') {
      if (depth++ === 0) itemStart = index;
    } else if (char === '}' && --depth === 0) {
      const item = parseJson(raw.slice(itemStart, index + 1));
      if (item) items.push(asObject(item));
    } else if (char === ']' && depth === 0) break;
  }
  return items;
}

function senderName(from: string | undefined) {
  if (!from) return '';
  const match = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(from);
  return match?.[1] || from;
}

function shortDate(value: string | undefined) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

function GmailIcon() {
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-label="Gmail">
      <path fill="#4caf50" d="M45 16.2l-5 2.75-5 4.75V40h7a3 3 0 0 0 3-3V16.2z" />
      <path fill="#1e88e5" d="M3 16.2l3.614 1.71L13 23.7V40H6a3 3 0 0 1-3-3V16.2z" />
      <polygon fill="#e53935" points="35,11.2 24,19.45 13,11.2 12,17 13,23.7 24,31.95 35,23.7 36,17" />
      <path fill="#c62828" d="M3 12.298V16.2l10 7.5V11.2L9.876 8.859A4.298 4.298 0 0 0 3 12.298z" />
      <path fill="#fbc02d" d="M45 12.298V16.2l-10 7.5V11.2l3.124-2.341A4.298 4.298 0 0 1 45 12.298z" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Schedule">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.5V8l2.5 1.5" strokeLinecap="square" />
    </svg>
  );
}

function FactIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Facts">
      <path d="M4 2.5h8v11l-4-2.75-4 2.75z" strokeLinejoin="round" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Web">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M1.75 8h12.5M8 1.75c1.75 1.9 2.6 3.95 2.6 6.25S9.75 12.35 8 14.25C6.25 12.35 5.4 10.3 5.4 8S6.25 3.65 8 1.75z" />
    </svg>
  );
}

function hostname(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Links only to web pages, never to javascript: or other schemes a tool result might carry. */
function webHref(url: string | undefined) {
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

function SearchResults({ results, truncated }: { results: SearchResult[]; truncated: boolean }) {
  if (!results.length) return <p className="px-4 py-3 text-sm italic" style={serif}>{truncated ? 'Results were too long to show.' : 'No results.'}</p>;
  return (
    <ul className="divide-y divide-[#121212]/15">
      {results.map((result, index) => (
        <li key={result.url ?? index} className="px-4 py-2.5">
          <div className="truncate text-[11px] font-light tracking-wide" style={mono}>{hostname(result.url ?? '')}</div>
          <a href={webHref(result.url)} target="_blank" rel="noreferrer" className="block truncate text-[0.95rem] font-semibold underline-offset-2 hover:underline" style={serif}>
            {result.title || result.url}
          </a>
          {result.description && <div className="line-clamp-2 text-sm text-[#121212]/70" style={serif}>{result.description}</div>}
        </li>
      ))}
      {truncated && <li className="px-4 py-2 text-[11px] font-light tracking-wide" style={mono}>More results were cut off.</li>}
    </ul>
  );
}

function ToolIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Tool">
      <path d="M10.5 2.5a3 3 0 0 0-2.8 4.1L2.5 11.8l1.7 1.7 5.2-5.2a3 3 0 0 0 4.1-2.8l-1.8 1.8-1.7-.4-.4-1.7 1.8-1.8a3 3 0 0 0-.9-.9z" strokeLinejoin="round" />
    </svg>
  );
}

function BrowserIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Browser">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" />
      <path d="M1.75 5.75h12.5" />
    </svg>
  );
}

// [working, done] titles for each browser tool.
const BROWSER_TITLES: Record<string, [string, string]> = {
  browser_tabs: ['Checking tabs', 'Checked tabs'],
  browser_open: ['Opening page', 'Opened page'],
  browser_navigate: ['Loading page', 'Loaded page'],
  browser_back: ['Going back', 'Went back'],
  browser_snapshot: ['Reading page', 'Read page'],
  browser_find: ['Searching page', 'Searched page'],
  browser_click: ['Clicking', 'Clicked'],
  browser_type: ['Typing', 'Typed'],
  browser_select: ['Choosing option', 'Chose option'],
  browser_press: ['Pressing key', 'Pressed key'],
  browser_scroll: ['Scrolling', 'Scrolled'],
  browser_wait: ['Waiting', 'Waited'],
  browser_close: ['Closing tab', 'Closed tab'],
};

function browserCard(step: ToolStep, done: boolean, args: Json): CardView {
  const raw = step.result ?? '';
  // Results that show a page start with "Tab <id>: <title>" and "URL: <url>", after an optional note.
  const title = /^Tab \d+: (.*)$/m.exec(raw)?.[1];
  const url = /^URL: (.*)$/m.exec(raw)?.[1] ?? str(args.url);
  const action = [
    str(args.ref) && `ref ${str(args.ref)}`,
    str(args.text) && `“${str(args.text)}”`,
    str(args.key), str(args.option), str(args.direction),
  ].filter(Boolean).join(' · ');
  const [working, finished] = BROWSER_TITLES[step.name] ?? [step.name, step.name];
  return {
    icon: <BrowserIcon />,
    title: done ? finished : working,
    primary: title ? <span className="font-semibold" style={serif}>{title}</span> : undefined,
    meta: [action, url].filter(Boolean).join(' · ') || undefined,
    details: step.status === 'done' && raw ? (
      <pre className="max-h-80 overflow-auto px-4 py-3 text-[11px] font-light whitespace-pre-wrap break-words" style={mono}>{raw}</pre>
    ) : undefined,
  };
}

type CardView = {
  icon: ReactNode;
  title: string;
  /** The main parameter, shown large. */
  primary?: ReactNode;
  /** Secondary parameters, shown small under the primary one. */
  meta?: ReactNode;
  /** Shown when the card is expanded; undefined makes the card static. */
  details?: ReactNode;
};

function EmailList({ messages, truncated }: { messages: EmailSummary[]; truncated: boolean }) {
  if (!messages.length) return <p className="px-4 py-3 text-sm italic" style={serif}>{truncated ? 'Results were too long to show.' : 'No messages matched.'}</p>;
  return (
    <ul className="divide-y divide-[#121212]/15">
      {messages.map((message, index) => (
        <li key={message.id ?? index} className="px-4 py-2.5">
          <div className="flex items-baseline gap-3 text-[11px] tracking-wide" style={mono}>
            <span className="min-w-0 truncate font-medium" title={message.from}>{senderName(message.from) || 'Unknown sender'}</span>
            <span className="ml-auto shrink-0 font-light">{shortDate(message.date)}</span>
          </div>
          <div className="truncate text-[0.95rem] font-semibold" style={serif}>{message.subject || '(no subject)'}</div>
          {message.snippet && <div className="line-clamp-2 text-sm text-[#121212]/70" style={serif}>{decodeEntities(message.snippet)}</div>}
        </li>
      ))}
      {truncated && <li className="px-4 py-2 text-[11px] font-light tracking-wide" style={mono}>More results were cut off.</li>}
    </ul>
  );
}

function decodeEntities(value: string) {
  return value.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (code[0] !== '#') return named[code.toLowerCase()] ?? entity;
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(point) ? String.fromCodePoint(point) : entity;
  });
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 text-[11px] tracking-wide" style={mono}>
      <span className="w-14 shrink-0 font-light">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function EmailBody({ children, truncated }: { children: string; truncated?: boolean }) {
  return (
    <div className="max-h-96 overflow-y-auto px-4 py-3">
      <p className="whitespace-pre-wrap break-words text-[0.95rem] leading-relaxed" style={serif}>{children.trim()}</p>
      {truncated && <p className="mt-2 text-[11px] font-light tracking-wide" style={mono}>Cut off for length.</p>}
    </div>
  );
}

function DraftDetails({ draft }: { draft: Json }) {
  return <>
    <div className="space-y-1 border-b border-[#121212]/15 px-4 py-2.5">
      <Field label="To">{str(draft.to) || '—'}</Field>
      {str(draft.cc) && <Field label="Cc">{str(draft.cc)}</Field>}
      <Field label="Subject">{str(draft.subject) || '(no subject)'}</Field>
    </div>
    {str(draft.body) && <EmailBody>{str(draft.body)}</EmailBody>}
  </>;
}

function cardFor(step: ToolStep, done: boolean): CardView {
  const args = asObject(parseJson(step.arguments));
  const raw = step.result ?? '';
  const result = asObject(parseJson(raw));
  const parsed = parseJson(raw) !== undefined;

  if (step.name in BROWSER_TITLES) return browserCard(step, done, args);
  if (step.name === 'browser_propose_action') {
    const action = asObject(result.action);
    return {
      icon: <BrowserIcon />,
      title: done ? 'Proposed an action' : 'Proposing an action',
      primary: <span className="font-semibold" style={serif}>{str(action.description) || str(args.description)}</span>,
      meta: step.status === 'done' && action.id
        ? [str(action.target), 'Waiting for your approval in Drafts'].filter(Boolean).join(' · ')
        : undefined,
    };
  }
  switch (step.name) {
    case 'gmail_search': {
      const messages = (parsed ? (Array.isArray(result.messages) ? result.messages : []) : salvageObjects(raw, 'messages')) as EmailSummary[];
      return {
        icon: <GmailIcon />,
        title: done ? 'Searched Gmail' : 'Searching Gmail',
        primary: <code className="bg-[#f4d06f]/40 px-1.5 py-0.5 text-[0.8rem]" style={mono}>{str(args.query)}</code>,
        meta: step.status === 'done' ? `${messages.length}${parsed ? '' : '+'} ${messages.length === 1 ? 'message' : 'messages'}` : undefined,
        details: step.status === 'done' ? <EmailList messages={messages} truncated={!parsed} /> : undefined,
      };
    }
    case 'gmail_read': {
      const field = (key: string) => parsed ? str(result[key]) : salvageString(raw, key);
      const subject = field('subject');
      const from = field('from');
      const content = parsed ? str(result.content) : salvageString(raw, 'content', true);
      return {
        icon: <GmailIcon />,
        title: done ? 'Read email' : 'Reading email',
        primary: subject ? <span className="font-semibold" style={serif}>{subject}</span>
          : <span className="text-[0.8rem] font-light" style={mono}>{str(args.message_id)}</span>,
        meta: from ? [senderName(from), shortDate(field('date'))].filter(Boolean).join(' · ') : undefined,
        details: step.status === 'done' ? <>
          <div className="space-y-1 border-b border-[#121212]/15 px-4 py-2.5">
            <Field label="From">{from || '—'}</Field>
            {field('to') && <Field label="To">{field('to')}</Field>}
            <Field label="Date">{field('date') || '—'}</Field>
          </div>
          <EmailBody truncated={!parsed || result.truncated === true}>{content || '(empty message)'}</EmailBody>
        </> : undefined,
      };
    }
    case 'web_search': {
      const results = (parsed ? (Array.isArray(result.results) ? result.results : []) : salvageObjects(raw, 'results')) as SearchResult[];
      return {
        icon: <GlobeIcon />,
        title: done ? 'Searched the web' : 'Searching the web',
        primary: <code className="bg-[#f4d06f]/40 px-1.5 py-0.5 text-[0.8rem]" style={mono}>{str(args.query)}</code>,
        meta: step.status === 'done' ? `${results.length}${parsed ? '' : '+'} ${results.length === 1 ? 'result' : 'results'}` : undefined,
        details: step.status === 'done' ? <SearchResults results={results} truncated={!parsed} /> : undefined,
      };
    }
    case 'web_fetch': {
      const field = (key: string) => parsed ? str(result[key]) : salvageString(raw, key);
      const url = field('url') || str(args.url);
      const title = field('title');
      const content = parsed ? str(result.content) : salvageString(raw, 'content', true);
      const start = typeof args.start === 'number' && args.start > 0 ? args.start : 0;
      return {
        icon: <GlobeIcon />,
        title: done ? 'Read web page' : 'Reading web page',
        primary: title ? <span className="font-semibold" style={serif}>{title}</span>
          : <span className="text-[0.8rem] font-light" style={mono}>{url}</span>,
        meta: [hostname(url), start ? `from character ${start.toLocaleString()}` : ''].filter(Boolean).join(' · '),
        details: step.status === 'done' ? <>
          <div className="space-y-1 border-b border-[#121212]/15 px-4 py-2.5">
            <Field label="URL"><a href={webHref(url)} target="_blank" rel="noreferrer" className="underline underline-offset-2">{url}</a></Field>
          </div>
          <EmailBody truncated={!parsed || typeof result.next_start === 'number'}>{content || '(empty page)'}</EmailBody>
        </> : undefined,
      };
    }
    case 'create_email_draft':
    case 'update_email_draft': {
      const creating = step.name === 'create_email_draft';
      // The saved draft reflects every field; an update's arguments may only hold the changes.
      const draft = { ...args, ...asObject(result.draft) };
      const changed = creating ? [] : ['to', 'cc', 'subject', 'body'].filter((key) => key in args);
      return {
        icon: <GmailIcon />,
        title: creating ? (done ? 'Drafted email' : 'Drafting email') : (done ? 'Revised draft' : 'Revising draft'),
        primary: <span className="font-semibold" style={serif}>{str(draft.subject) || (creating ? '(no subject)' : 'Draft')}</span>,
        meta: [str(draft.to) && `To ${str(draft.to)}`, changed.length ? `Changed ${changed.join(', ')}` : ''].filter(Boolean).join(' · ') || undefined,
        details: <DraftDetails draft={draft} />,
      };
    }
    case 'send_email_to_self': {
      const to = str(result.to);
      return {
        icon: <GmailIcon />,
        title: done ? 'Emailed you' : 'Emailing you',
        primary: <span className="font-semibold" style={serif}>{str(args.subject) || '(no subject)'}</span>,
        meta: to ? `To ${to}` : undefined,
        details: <DraftDetails draft={{ to: to || 'You', subject: args.subject, body: args.body }} />,
      };
    }
    case 'facts_record':
    case 'facts_update':
    case 'facts_delete': {
      const fact = str(asObject(result.fact).content) || str(args.fact);
      const verb = step.name === 'facts_record' ? ['Remembering', 'Remembered'] : step.name === 'facts_update' ? ['Updating', 'Updated'] : ['Forgetting', 'Forgot'];
      return {
        icon: <FactIcon />,
        title: `${done ? verb[1] : verb[0]} ${step.name === 'facts_record' ? 'a fact' : 'fact'}`,
        primary: fact ? <span style={serif}>{fact}</span> : undefined,
        meta: !fact && str(args.fact_id) ? `Fact ${str(args.fact_id)}` : undefined,
      };
    }
    case 'sleep': {
      const minutes = typeof args.minutes === 'number' ? args.minutes : 0;
      const length = minutes >= 1 ? `${+minutes.toFixed(1)} min` : `${Math.round(minutes * 60)} sec`;
      const until = step.wakeAt ? new Date(step.wakeAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
      return {
        icon: <ClockIcon />,
        // A stopped sleep never finished, so only a completed one reads as slept.
        title: step.status === 'done' ? `Slept ${length}` : `Sleeping ${length}`,
        primary: str(args.reason) ? <span style={serif}>{str(args.reason)}</span> : undefined,
        meta: until ? `${step.status === 'done' ? 'Woke at' : 'Until'} ${until}` : undefined,
      };
    }
    case 'schedule_job_create': {
      const job = asObject(result.job);
      const nextRuns = Array.isArray(job.nextRuns) ? job.nextRuns.map(str) : [];
      return {
        icon: <ClockIcon />,
        title: done ? 'Scheduled job' : 'Scheduling job',
        primary: <span className="font-semibold" style={serif}>{str(args.title)}</span>,
        meta: [str(args.cron), str(job.timezone) || str(args.timezone)].filter(Boolean).join(' · '),
        details: <>
          {nextRuns.length > 0 && <div className="space-y-1 border-b border-[#121212]/15 px-4 py-2.5">
            {nextRuns.map((run, index) => <Field key={run} label={index ? '' : 'Next'}>{run}</Field>)}
          </div>}
          <EmailBody>{str(args.instructions)}</EmailBody>
        </>,
      };
    }
    case 'schedule_job_list': {
      const jobs = Array.isArray(result.jobs) ? result.jobs.map(asObject) : [];
      return {
        icon: <ClockIcon />,
        title: done ? 'Checked scheduled jobs' : 'Checking scheduled jobs',
        meta: step.status === 'done' ? `${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}` : undefined,
        details: jobs.length ? <div className="space-y-1 px-4 py-2.5">
          {jobs.map((job) => <div key={str(job.id)} className="flex gap-3 text-[11px] tracking-wide" style={mono}>
            <span className="min-w-0 flex-1 truncate font-medium">{str(job.title)}</span>
            <span className="shrink-0 font-light">{[str(job.cron), str(job.timezone)].filter(Boolean).join(' · ')}</span>
          </div>)}
        </div> : undefined,
      };
    }
    case 'schedule_job_update': {
      const job = asObject(result.job);
      const nextRuns = Array.isArray(job.nextRuns) ? job.nextRuns.map(str) : [];
      const changed = ['title', 'instructions', 'cron', 'timezone'].filter((key) => key in args);
      return {
        icon: <ClockIcon />,
        title: done ? 'Edited scheduled job' : 'Editing scheduled job',
        primary: <span className="font-semibold" style={serif}>{str(job.title) || str(args.title) || 'Scheduled job'}</span>,
        meta: [str(job.cron), str(job.timezone), changed.length ? `Changed ${changed.join(', ')}` : ''].filter(Boolean).join(' · ') || undefined,
        details: job.instructions ? <>
          {nextRuns.length > 0 && <div className="space-y-1 border-b border-[#121212]/15 px-4 py-2.5">
            {nextRuns.map((run, index) => <Field key={run} label={index ? '' : 'Next'}>{run}</Field>)}
          </div>}
          <EmailBody>{str(job.instructions)}</EmailBody>
        </> : undefined,
      };
    }
    case 'schedule_job_delete': {
      const job = asObject(result.job);
      return {
        icon: <ClockIcon />,
        title: done ? 'Deleted scheduled job' : 'Deleting scheduled job',
        primary: job.title ? <span className="font-semibold" style={serif}>{str(job.title)}</span> : undefined,
        meta: job.title ? 'Restore it from Scheduled jobs' : undefined,
      };
    }
    default: {
      // Tools from connected MCP servers are named <server>__<tool>.
      const [server, tool] = step.name.includes('__') ? [step.name.slice(0, step.name.indexOf('__')), step.name.slice(step.name.indexOf('__') + 2)] : ['', step.name];
      return {
        icon: <ToolIcon />,
        title: server ? `${server} · ${tool}` : step.name,
        meta: Object.entries(args).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(' · '),
        details: (
          <div className="space-y-3 px-4 py-3 text-[11px]" style={mono}>
            <div>
              <div className="mb-1 font-medium tracking-wide">Arguments</div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-words font-light">{pretty(step.arguments)}</pre>
            </div>
            {step.result !== undefined && <div>
              <div className="mb-1 font-medium tracking-wide">Result</div>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words font-light">{pretty(step.result)}</pre>
            </div>}
          </div>
        ),
      };
    }
  }
}

function ToolCard({ step, live }: { step: ToolStep; live: boolean }) {
  const working = live && (step.status === 'pending' || step.status === 'running');
  const stopped = !working && (step.status === 'pending' || step.status === 'running');
  const error = step.status === 'error' ? str(asObject(parseJson(step.result)).error) || 'The tool failed.' : '';
  const card = cardFor(step, !working);
  const details = error ? undefined : card.details;

  const header = (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <span className="mt-px flex size-4 shrink-0 items-center justify-center">{card.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[11px] tracking-wide" style={mono}>
          <span className="font-medium">{card.title}</span>
          {working && <Spinner />}
          {stopped && <span className="font-light">· Stopped</span>}
          {error && <span className="text-[#e20a39]">· Failed</span>}
          {details && <span className="ml-auto shrink-0 font-light transition-transform group-open:rotate-90" aria-hidden="true">›</span>}
        </div>
        {card.primary && <div className="mt-1 truncate text-[1.02rem] leading-snug">{card.primary}</div>}
        {card.meta && <div className="mt-0.5 truncate text-[11px] font-light tracking-wide" style={mono}>{card.meta}</div>}
        {error && <div className="mt-1 text-[11px] text-[#e20a39]" style={mono}>{error}</div>}
      </div>
    </div>
  );

  if (!details) return <div className="border border-[#121212]">{header}</div>;
  return (
    <details className="group border border-[#121212]">
      <summary className="cursor-pointer list-none select-none hover:bg-[#f4d06f]/25 [&::-webkit-details-marker]:hidden">{header}</summary>
      <div className="border-t border-[#121212]">{details}</div>
    </details>
  );
}

function Thinking({ content, live }: { content: string; live: boolean }) {
  return (
    <details open={live} className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-[11px] tracking-wide text-[#121212]/60 select-none hover:text-[#121212] [&::-webkit-details-marker]:hidden" style={mono}>
        {live ? <Spinner /> : <span className="w-2.5 text-center transition-transform group-open:rotate-90" aria-hidden="true">›</span>}
        <span className="font-medium">Thinking</span>
        {!live && <span className="min-w-0 truncate font-light group-open:hidden">{content.replace(/\s+/g, ' ').slice(0, 120)}</span>}
      </summary>
      <p className="mt-1 ml-1 border-l border-[#121212]/25 pl-4 whitespace-pre-wrap text-[0.95rem] leading-relaxed text-[#121212]/60 italic" style={serif}>{content}</p>
    </details>
  );
}

export function StepView({ step, live }: { step: Step; live: boolean }) {
  if (step.kind === 'text') return <div className="text-base leading-relaxed" style={serif}><Markdown>{step.content}</Markdown></div>;
  if (step.kind === 'thinking') return <Thinking content={step.content} live={live} />;
  return <ToolCard step={step} live={live} />;
}
