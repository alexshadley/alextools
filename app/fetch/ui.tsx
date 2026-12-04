export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

export function errorMessage(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}

// Styled after Works in Progress (worksinprogress.co): cream paper, 1px near-black rules,
// yellow highlight, serif headlines with mono labels, and no rounded corners.
export const mono = { fontFamily: '"DM Mono", ui-monospace, monospace' };
export const serif = { fontFamily: '"Newsreader", Georgia, serif' };

export function Spinner({ className = '' }: { className?: string }) {
  return <span className={`inline-block size-2.5 shrink-0 animate-spin border-[1.5px] border-current border-r-transparent ${className}`} aria-label="Working" />;
}

export function chatTime(value: string) {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
