import type { ScriptHTMLAttributes } from 'react';
import type { SnippetScript } from '@/lib/consent/external/settings';

const REACT_NAMES: Record<string, string> = { crossorigin: 'crossOrigin', referrerpolicy: 'referrerPolicy', charset: 'charSet' };

function scriptProps(script: SnippetScript): ScriptHTMLAttributes<HTMLScriptElement> & Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(script.attrs)) {
    props[REACT_NAMES[name] ?? name] = name === 'async' || name === 'defer' ? true : value;
  }
  if (script.src) props.src = script.src;
  return props;
}

/** The seller's banner code, rendered on the server as nonced `<script>` elements for `<head>`. */
export function ConsentHeadScripts({ scripts, nonce }: { scripts: SnippetScript[]; nonce?: string }) {
  return (
    <>
      {scripts.map((script, index) => (
        <script
          key={index}
          {...scriptProps(script)}
          nonce={nonce}
          suppressHydrationWarning
          {...(script.inline ? { dangerouslySetInnerHTML: { __html: script.inline } } : {})}
        />
      ))}
    </>
  );
}
