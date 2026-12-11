import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { buildMoveTemplate, parseMove } from './index.js';

const [oldKey, newKey] = [generateSecretKey(), generateSecretKey()];
const [from, to] = [getPublicKey(oldKey), getPublicKey(newKey)];

test('each half says the same move, signed by its own key', () => {
  const out = finalizeEvent(buildMoveTemplate({ from, to, signedBy: 'from' }, 5), oldKey);
  const back = finalizeEvent(buildMoveTemplate({ from, to, signedBy: 'to' }, 5), newKey);
  expect(out.kind).toBe(3665);
  expect(out.tags[0]).toEqual(['p', to, '', 'to']);
  expect(back.tags[0]).toEqual(['p', from, '', 'from']);
  expect(parseMove(out)).toEqual({ ok: true, value: { from, to, signedBy: 'from' } });
  expect(parseMove(back)).toEqual({ ok: true, value: { from, to, signedBy: 'to' } });
});

test.each<[string, (t: EventTemplate) => void]>([
  ['no other key', (t) => { t.tags = []; }],
  ['two other keys', (t) => { t.tags.push(['p', 'a'.repeat(64), '', 'to']); }],
  ['no marker', (t) => { t.tags = [['p', to]]; }],
  ['a malformed key', (t) => { t.tags = [['p', 'npub1x', '', 'to']]; }],
  ['itself', (t) => { t.tags = [['p', from, '', 'to']]; }],
])('rejects %s', (_name, change) => {
  const tpl = buildMoveTemplate({ from, to, signedBy: 'from' }, 5);
  change(tpl);
  expect(parseMove(finalizeEvent(tpl, oldKey)).ok).toBe(false);
});
