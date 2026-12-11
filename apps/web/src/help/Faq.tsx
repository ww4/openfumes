import { useEffect, useRef, useSyncExternalStore } from 'react';
import { config } from '../config.js';
import { ANSWERS } from './answers.js';

// The page's address says whether this is open, so the phone's back button closes it and any screen can link to it.
const ADDRESS = /^#faq(?:\/([a-z-]+))?$/;

function subscribe(tell: () => void): () => void {
  addEventListener('hashchange', tell);
  return () => removeEventListener('hashchange', tell);
}

function close(): void {
  history.replaceState(null, '', location.pathname + location.search);
  dispatchEvent(new HashChangeEvent('hashchange')); // replaceState does not say so itself
}

/** Questions and answers over the whole app, when the address asks for them. */
export function Faq() {
  const match = ADDRESS.exec(useSyncExternalStore(subscribe, () => location.hash));
  return match ? <Pages asked={match[1] ?? null} /> : null;
}

function Pages({ asked }: { asked: string | null }) {
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    page.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  useEffect(() => {
    const item = asked && document.getElementById(`faq-${asked}`);
    if (!(item instanceof HTMLDetailsElement)) return;
    item.open = true;
    item.scrollIntoView?.({ block: 'start' });
  }, [asked]);

  return (
    <div className="faq" role="dialog" aria-modal="true" aria-labelledby="faq-title" tabIndex={-1} ref={page}>
      <header className="faq-bar">
        <h2 id="faq-title">Questions and answers</h2>
        <button type="button" className="toggle" onClick={close}>Close</button>
      </header>
      <div className="faq-body">
        {ANSWERS.map(({ topic, answers }) => (
          <section key={topic}>
            <h3>{topic}</h3>
            {answers.map(({ id, question, answer }) => (
              <details key={id} id={`faq-${id}`}>
                <summary>{question}</summary>
                <div className="answer">{answer}</div>
              </details>
            ))}
          </section>
        ))}
        {config.feedback && <p>Is your question not here? Ask it under <strong>Feedback</strong> in the You tab.</p>}
        <button type="button" className="button" onClick={close}>Close</button>
      </div>
    </div>
  );
}
