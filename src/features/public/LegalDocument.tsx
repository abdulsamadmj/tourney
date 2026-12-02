import React from 'react';
import { Link } from 'react-router-dom';

export interface LegalSection {
  title: string;
  /** Paragraphs, then an optional bullet list. */
  body: React.ReactNode[];
  list?: React.ReactNode[];
}

/** Shared layout of /privacy and /terms: eyebrow, title, intro, numbered sections, cross link. */
export const LegalDocument: React.FC<{
  eyebrow: string;
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
  other: { to: string; label: string };
  testId: string;
}> = ({ eyebrow, title, updated, intro, sections, other, testId }) => (
  <article className="max-w-2xl pt-2 sm:pt-6 [overflow-wrap:anywhere]" data-testid={testId}>
    <p className="tf-label mb-4">{eyebrow}</p>
    <h1 className="tf-display text-[44px] sm:text-[64px]">{title}</h1>
    <p className="mt-3 tf-label">Last updated {updated}</p>
    <p className="mt-6 text-base sm:text-lg text-muted leading-relaxed">{intro}</p>

    <div className="mt-8 sm:mt-10">
      {sections.map((s, i) => (
        <section key={s.title} className="border-t border-line py-6 sm:py-7">
          <h2 className="flex items-baseline gap-3">
            <span className="tf-label text-accent tabular-nums">{String(i + 1).padStart(2, '0')}</span>
            <span className="tf-display text-[20px] sm:text-[24px] !leading-tight">{s.title}</span>
          </h2>
          <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-muted sm:pl-9">
            {s.body.map((p, j) => (
              <p key={j}>{p}</p>
            ))}
            {s.list && (
              <ul className="list-disc space-y-1.5 pl-5 marker:text-line">
                {s.list.map((li, j) => (
                  <li key={j}>{li}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ))}
    </div>

    <p className="border-t border-line pt-5 text-sm text-muted">
      Also read the{' '}
      <Link to={other.to} className="text-ink underline underline-offset-4 hover:text-accent">
        {other.label}
      </Link>
      .
    </p>
  </article>
);
