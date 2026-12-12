// Prints the help page's questions and answers as plain text, for the account that answers questions on Nostr.
// Run in the app's folder: node faq-text.mjs > faq.md
import { createServer } from 'vite';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const server = await createServer({ logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { ANSWERS } = await server.ssrLoadModule('/src/help/answers.tsx');
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ' };
  const text = (html) => html
    // A link inside the app is of no use to someone reading a Nostr post, so only its words are kept.
    .replace(/<a href="(https?:[^"]+)"[^>]*>(.*?)<\/a>/g, '$2 ($1)')
    .replace(/<li>/g, '\n- ').replace(/<\/ul>/g, '\n\n').replace(/<\/p>/g, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&(#?\w+);/g, (all, name) => entities[name] ?? all)
    .replace(/\n{3,}/g, '\n\n').trim();
  const out = ANSWERS.map(({ topic, answers }) => `## ${topic}\n\n${answers.map(({ question, answer }) =>
    `### ${question}\n\n${text(renderToStaticMarkup(createElement(Fragment, null, answer)))}`).join('\n\n')}`).join('\n\n');
  process.stdout.write(`# OpenFumes help page\n\n${out}\n`);
} finally {
  await server.close();
}
