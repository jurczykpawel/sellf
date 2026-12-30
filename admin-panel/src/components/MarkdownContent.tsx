'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { isCourseUrl } from '@/lib/content-items';

function TaskCheckbox({ checked }: React.ComponentProps<'input'>) {
  const t = useTranslations('markdownView');
  return <input type="checkbox" disabled checked={checked} aria-label={t('task')} />;
}

function CodeBlock({ children, large }: React.PropsWithChildren<{ large?: boolean }>) {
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
    <div className={`mb-4 rounded-lg border border-sf-border bg-sf-raised ${large ? 'p-3' : 'p-4'}`}>
      <button type="button" className={large
        ? 'ml-auto mb-2 flex min-h-11 items-center rounded-lg border border-sf-accent px-4 text-sm font-semibold text-sf-accent hover:bg-sf-accent-soft'
        : 'ml-auto mb-2 block text-sm text-sf-accent underline'} onClick={copy}>
        <span aria-live="polite">{t(status)}</span>
      </button>
      {/* In a course the text to copy reads like body text, not like inline code. */}
      <pre ref={block} className={`whitespace-pre-wrap [overflow-wrap:anywhere]${large ? ' !m-0 !bg-transparent !p-0 !text-sf-body [&_code]:!bg-transparent [&_code]:!p-0 [&_code]:!text-sf-body' : ''}`}>{children}</pre>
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

function CourseCodeBlock({ children }: React.PropsWithChildren) {
  return <CodeBlock large>{children}</CodeBlock>;
}

const COURSE_HEADINGS = ['text-xl', 'text-lg', 'text-base', 'text-base', 'text-sm', 'text-sm'];

/**
 * Course lesson text: headings start at `headingLevel` (second-level ones are listed in the lesson
 * outline), an image needs an HTTPS address.
 */
function courseComponents(headingLevel: 2 | 3, id: string): Components {
  const headings = COURSE_HEADINGS.map((size, index) => {
    const Tag = `h${Math.min(6, headingLevel + index)}` as 'h2';
    const outlined = index === 1;
    function Heading({ children, node }: React.PropsWithChildren<ExtraProps>) {
      return (
        <Tag id={outlined ? `${id}-${node?.position?.start.offset}` : undefined} data-outline={outlined || undefined}
          className={`${size} mb-3 mt-6 scroll-mt-20 font-bold text-sf-heading`}>
          {children}
        </Tag>
      );
    }
    return [`h${index + 1}`, Heading];
  });
  return {
    ...Object.fromEntries(headings),
    pre: CourseCodeBlock,
    img: ({ src, alt }) => (typeof src === 'string' && isCourseUrl(src)
      // The browser fetches the seller's image itself (lazily); width and height only reserve space until it loads.
      ? <Image src={src} alt={alt ?? ''} unoptimized width={690} height={388} referrerPolicy="no-referrer" className="h-auto w-auto max-w-full rounded-lg" />
      : <span>{alt}</span>),
  };
}

interface MarkdownContentProps {
  children: string;
  /** `rel` of the links in the text; all of them open in a new tab. */
  linkRel?: string;
  /** Lesson text of a course; absent everywhere else. */
  course?: { headingLevel: 2 | 3 };
}

/** Seller-written markdown: sanitized, raw HTML is not rendered. */
export default function MarkdownContent({ children, linkRel = 'noopener noreferrer', course }: MarkdownContentProps) {
  const id = useId();
  const headingLevel = course?.headingLevel;
  // Stable components: a new set on every render would remount the text and reload its images.
  const lessonComponents = useMemo(() => (headingLevel ? courseComponents(headingLevel, id) : undefined), [headingLevel, id]);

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
          ...lessonComponents,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
