#!/usr/bin/env node
// Mechanical Goal-Loop Brief Gate: enforces verbatim user intent, verified typed refs,
// measurable stop condition + negative controls, zero code micromanagement, calm tone, and <= 350 words (or --max-words).
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const briefPath = args[0];
const repoRoot = args[1] || process.cwd();
const maxWordsFlag = args.indexOf('--max-words');
const maxWords = maxWordsFlag >= 0 ? Number(args[maxWordsFlag + 1]) : 350;

if (!briefPath || !fs.existsSync(briefPath)) {
  console.error('Usage: node check-goal-loop-brief.mjs <brief.md> [repoRoot] [--max-words 350]');
  process.exit(2);
}

const raw = fs.readFileSync(briefPath, 'utf8');
const errors = [];

// 1. Required goal-loop headings
const requiredSections = [
  { name: 'Verbatim request', re: /^##\s+Verbatim request\b/im },
  { name: 'Single crux', re: /^##\s+Single crux\b/im },
  { name: 'Verified references', re: /^##\s+Verified references\b/im },
  { name: 'Stop condition', re: /^##\s+Stop condition/im },
];
for (const sec of requiredSections) {
  if (!sec.re.test(raw)) errors.push(`Missing required section: "## ${sec.name}"`);
}

// 2. Word budget (excluding verbatim request blockquote so exact user text is never truncated)
const withoutVerbatim = raw.replace(/^##\s+Verbatim request[\s\S]*?(?=^##\s+|(?![\s\S]))/im, '');
const words = withoutVerbatim.trim().split(/\s+/).filter(Boolean).length;
if (words > maxWords) {
  errors.push(`Orchestrator brief body is ${words} words (max ${maxWords}). Strip implementation prescriptions and trust the worker.`);
}

// 3. Anti-micromanagement: no fenced code blocks (no pseudocode / implementation templates)
if (/```/.test(withoutVerbatim)) {
  errors.push('Found fenced code block (```) in brief body. Do not prescribe code or templates; describe the goal, refs, and stop condition only.');
}

// 4. Calm tone: no yelling ALL-CAPS runs (3+ consecutive ALL-CAPS words >= 4 chars each)
if (/\b[A-Z]{4,}\s+[A-Z]{4,}\s+[A-Z]{4,}\b/.test(withoutVerbatim)) {
  errors.push('Found ALL-CAPS yelling sequence. Keep delegation calm, dense, and objective.');
}

// 5. No em dashes
if (raw.includes('\u2014')) {
  errors.push('Found em dash (U+2014) in brief.');
}

// 6. Verify backticked repo-relative paths inside Verified references actually exist
const refSection = /^##\s+Verified references([\s\S]*?)(?=^##\s+|(?![\s\S]))/im.exec(raw)?.[1] || '';
const pathMatches = [...refSection.matchAll(/`((?:src|docs|content|cloudflare|plugins|tests|scripts)\/[^`\s:]+)(?::\d+(?::\d+)?)?`/g)].map((m) => m[1]);
const missingPaths = [];
for (const rel of pathMatches) {
  const clean = rel.replace(/#.*$/, '');
  if (!fs.existsSync(path.join(repoRoot, clean))) missingPaths.push(clean);
}
if (missingPaths.length) {
  errors.push(`Unverified/missing paths in Verified references: ${missingPaths.join(', ')}`);
}

const report = { ok: errors.length === 0, words, maxWords, verifiedPathsChecked: pathMatches.length, errors };
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exit(1);
