#!/usr/bin/env node
/**
 * Write the Malayalam phrasebook review sheet (docs/commentary/phrasebook-review.md) from
 * src/lib/commentary/phrasebook.ml.ts: every template with id, moment, level, ref, Malayalam text
 * and English gloss, for the owner and a native speaker to approve before rendering.
 *
 *   node scripts/commentary-review.ts            # write the sheet
 *   node scripts/commentary-review.ts --check    # exit 1 if the sheet is out of date
 *
 * The app code uses the `@/` alias, so it is loaded through Vite's module runner (no build step).
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

interface CommentaryModule {
  ML_PHRASEBOOK: { version: string; templates: unknown[] };
  phrasebookReviewMarkdown(book: CommentaryModule['ML_PHRASEBOOK']): string;
  validatePhrasebook(book: CommentaryModule['ML_PHRASEBOOK']): string[];
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'docs/commentary/phrasebook-review.md');

const { module: m } = await runnerImport<CommentaryModule>(resolve(root, 'src/lib/commentary/index.ts'), {
  configFile: false,
  root,
  logLevel: 'error',
  resolve: { alias: { '@': resolve(root, 'src') } },
});

const errors = m.validatePhrasebook(m.ML_PHRASEBOOK);
if (errors.length) {
  console.error(`Phrasebook has ${errors.length} problem(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
const md = m.phrasebookReviewMarkdown(m.ML_PHRASEBOOK);
if (process.argv.includes('--check')) {
  const have = existsSync(out) ? readFileSync(out, 'utf8') : '';
  if (have !== md) {
    console.error(`${out} is out of date: run node scripts/commentary-review.ts`);
    process.exit(1);
  }
  console.log('Review sheet is up to date.');
} else {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, md);
  console.log(`Wrote ${out} (${m.ML_PHRASEBOOK.templates.length} templates, ${m.ML_PHRASEBOOK.version}).`);
}
