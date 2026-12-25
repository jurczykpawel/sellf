'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';

function TaskCheckbox({ checked }: React.ComponentProps<'input'>) {
  const t = useTranslations('markdownView');
  return <input type="checkbox" disabled checked={checked} aria-label={t('task')} />;
}

function CodeBlock({ children }: React.PropsWithChildren) {
  const t = useTranslations('markdownView');
  const block = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState<'copyCode' | 'copied' | 'copyFailed'>('copyCode');

  useEffect(() => {
    if (status === 'copyCode') return;
    const timer = setTimeout(() => setStatus('copyCode'), 2500);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    if (!block.current) return;
    try {
      await navigator.clipboard.writeText(block.current.textContent);
      setStatus('copied');
    } catch {
      setStatus('copyFailed');
    }
  }

  return (
    <div className="mb-4 rounded-lg border border-sf-border bg-sf-raised p-4">
      <button type="button" className="ml-auto mb-2 block text-sm text-sf-accent underline" onClick={copy}>
        <span aria-live="polite">{t(status)}</span>
      </button>
      <pre ref={block} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</pre>
    </div>
  );
}

function MarkdownTable({ children }: React.PropsWithChildren) {
  const t = useTranslations('markdownView');
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setWide(element.scrollWidth > element.clientWidth));
    observer.observe(element);
    observer.observe(element.querySelector('table')!);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {wide && <div className="mb-1 text-sm text-sf-body">{t('scrollTable')}</div>}
      <div ref={box} className="overflow-x-auto mb-4"
        {...(wide && { role: 'region', tabIndex: 0, 'aria-label': t('scrollTable') })}>
        <table className="min-w-full border-collapse text-sf-body">{children}</table>
      </div>
    </>
  );
}

interface MarkdownContentProps {
  children: string;
  /** `rel` of the links in the text; all of them open in a new tab. */
  linkRel?: string;
}

/** Seller-written markdown: sanitized, raw HTML is not rendered. */
export default function MarkdownContent({ children, linkRel = 'noopener noreferrer' }: MarkdownContentProps) {
  return (
    <div className="prose dark:prose-invert prose-sm max-w-none break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          h1: ({ children }) => <h1 className="text-2xl font-bold text-sf-heading mb-4">{children}</h1>,
          h2: ({ children }) => <h2 className="text-xl font-bold text-sf-heading mb-3 mt-6">{children}</h2>,
          h3: ({ children }) => <h3 className="text-lg font-semibold text-sf-heading mb-2 mt-4">{children}</h3>,
          p: ({ children }) => <p className="text-sf-body leading-relaxed mb-4">{children}</p>,
          ul: ({ children }) => <ul className="list-disc list-inside text-sf-body space-y-2 mb-4">{children}</ul>,
          ol: ({ children, start }) => <ol start={start} className="list-decimal list-inside text-sf-body space-y-2 mb-4">{children}</ol>,
          li: ({ children, className }) => <li className={className === 'task-list-item' ? 'list-none text-sf-body' : 'text-sf-body'}>{children}</li>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel={linkRel} className="text-sf-accent hover:opacity-80 underline transition-colors">
              {children}
            </a>
          ),
          strong: ({ children }) => <strong className="font-bold text-sf-heading">{children}</strong>,
          em: ({ children }) => <em className="italic text-sf-body">{children}</em>,
          code: ({ children }) => (
            <code className="px-1.5 py-0.5 bg-sf-raised rounded text-sm text-sf-accent font-mono">{children}</code>
          ),
          pre: CodeBlock,
          table: MarkdownTable,
          input: TaskCheckbox,
          // `style` carries the column alignment from the markdown.
          th: ({ children, style }) => (
            <th style={style} className="border border-sf-border bg-sf-raised px-3 py-2 text-left font-semibold text-sf-heading">{children}</th>
          ),
          td: ({ children, style }) => <td style={style} className="border border-sf-border px-3 py-2 align-top">{children}</td>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-sf-border-accent pl-4 italic text-sf-body my-4">{children}</blockquote>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
