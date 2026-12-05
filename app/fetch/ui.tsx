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

// Pressable buttons get a 1px rule and a hard offset shadow that collapses when pressed;
// list rows and text links stay flat so the shadow always means "this is a button".
const pressable = 'inline-flex shrink-0 items-center gap-2 whitespace-nowrap border border-[#121212] font-medium tracking-wide shadow-[2px_2px_0_#121212] transition-[translate,box-shadow] duration-75 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:cursor-not-allowed disabled:opacity-40';
const variants = {
  plain: 'bg-[#fff7f4] hover:bg-[#f4d06f]/40 disabled:hover:bg-[#fff7f4]',
  primary: 'bg-[#f4d06f] hover:bg-[#f0c650] disabled:hover:bg-[#f4d06f]',
  dark: 'bg-[#121212] text-[#f4d06f] hover:bg-[#333]',
  stop: 'bg-[#121212] text-[#f4d06f] hover:bg-[#e20a39] hover:text-[#fff7f4]',
  danger: 'bg-[#fff7f4] text-[#e20a39] hover:bg-[#f8e6ea] disabled:hover:bg-[#fff7f4]',
};
const sizes = { sm: 'px-3 py-1', md: 'px-4 py-1.5', lg: 'px-3.5 py-2' };
export function button(variant: keyof typeof variants = 'plain', size: keyof typeof sizes = 'sm') {
  return `${pressable} ${variants[variant]} ${sizes[size]}`;
}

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
