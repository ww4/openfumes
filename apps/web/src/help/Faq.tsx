import { useEffect, useRef } from 'react';
import { closeFaq, useFaq } from '../address.js';
import { config } from '../config.js';
import { ANSWERS } from './answers.js';

/** Questions and answers over the whole app, when the address asks for them. */
export function Faq() {
  const asked = useFaq();
  return asked === null ? null : <Pages asked={asked} />;
}

function Pages({ asked }: { asked: string }) {
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    page.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeFaq(); };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  useEffect(() => {
    const item = asked !== '' && document.getElementById(`faq-${asked}`);
    if (!(item instanceof HTMLDetailsElement)) return;
    item.open = true;
    item.scrollIntoView?.({ block: 'start' });
  }, [asked]);

  return (
    <div className="faq" role="dialog" aria-modal="true" aria-labelledby="faq-title" tabIndex={-1} ref={page}>
      <header className="faq-bar">
        <h2 id="faq-title">Questions and answers</h2>
        <button type="button" className="toggle" onClick={closeFaq}>Close</button>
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
        {config.feedback && <p>Is your question not here? <a href="#you/about">Send it to us</a>.</p>}
        <button type="button" className="button" onClick={closeFaq}>Close</button>
      </div>
    </div>
  );
}
