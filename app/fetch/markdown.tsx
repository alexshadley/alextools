import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const mono = { fontFamily: '"DM Mono", ui-monospace, monospace' };

// Raw HTML in model output is not rendered (react-markdown's default), only markdown.
const components: Components = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="underline decoration-1 underline-offset-2 hover:bg-[#f4d06f]">{children}</a>,
  code: ({ className, children }) => (
    <code className={className ?? 'bg-[#f4d06f]/40 px-1 text-[0.85em]'} style={mono}>{children}</code>
  ),
  pre: ({ children }) => <pre className="overflow-x-auto border border-[#121212] px-4 py-3 text-sm leading-snug [&_code]:bg-transparent [&_code]:p-0" style={mono}>{children}</pre>,
  table: ({ children }) => (
    <div className="overflow-x-auto"><table className="w-full border-collapse text-[0.95em]">{children}</table></div>
  ),
  th: ({ children }) => <th className="border border-[#121212] bg-[#f4d06f] px-3 py-1.5 text-left text-xs font-medium tracking-wide" style={mono}>{children}</th>,
  td: ({ children }) => <td className="border border-[#121212] px-3 py-1.5 align-top">{children}</td>,
};

export default function Markdown({ children, className = '' }: { children: string; className?: string }) {
  return (
    <div className={`space-y-3 break-words [&_blockquote]:border-l-2 [&_blockquote]:border-[#121212] [&_blockquote]:pl-4 [&_blockquote]:italic [&_h1]:text-2xl [&_h1]:font-semibold [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:font-semibold [&_hr]:border-[#121212] [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-6 ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{children}</ReactMarkdown>
    </div>
  );
}
