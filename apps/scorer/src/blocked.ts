import { existsSync, readFileSync } from 'node:fs';
import type { Db } from './db.js';
import type { Move } from './moves.js';

// Keys and single events that whoever runs this server has shut out. What they sent stays stored but counts for
// nothing, so taking a line out of the file and starting again brings it back.

/** Read the list: on each line the 64 hex digits of a public key or of an event, then whatever notes. */
export function loadBlocked(path: string | null): string[] {
  if (path === null || !existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').flatMap((line, i) => {
    const entry = line.trim().split(/\s/)[0]!;
    if (entry === '' || entry.startsWith('#')) return [];
    if (/^[0-9a-f]{64}$/.test(entry)) return [entry];
    console.error(`${path}, line ${i + 1}: not 64 hex digits, so it blocks nothing`);
    return [];
  });
}

/** Make a list the one in force, with every other key that its people have used. Queries find it in the table `blocked`. */
export function block(db: Db, entries: string[], moves: Move[]): void {
  const all = new Set(entries);
  for (let before = -1; before !== all.size; ) {
    before = all.size;
    for (const { from, to } of moves) if (all.has(from) || all.has(to)) all.add(from).add(to);
  }
  db.transaction(() => {
    db.exec('DELETE FROM blocked');
    const add = db.prepare('INSERT INTO blocked (id) VALUES (?)');
    for (const entry of all) add.run(entry);
  })();
}
