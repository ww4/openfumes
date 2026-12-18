import { keyOf } from './MessagesTo.js';

test('an npub, nprofile or hex key is read, and anything else is not', () => {
  const hex = '2fcd318ab920a9ce0fab1ee0fab1df2add666fdcc671281c6d3d755c0e83d41e';
  expect(keyOf('npub19lxnrz4eyz5uuratrms04vwl9twkvm7ucecjs8rd8464cr5r6s0q6z3y20')).toBe(hex);
  expect(keyOf(` nostr:npub19lxnrz4eyz5uuratrms04vwl9twkvm7ucecjs8rd8464cr5r6s0q6z3y20 `)).toBe(hex);
  expect(keyOf(hex)).toBe(hex);
  for (const bad of ['', 'npub1nope', 'me@example.com', 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5']) expect(keyOf(bad)).toBeNull();
});
