import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db.js';
import { loadStations } from './stations.js';
import { station } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'openfumes-'));

test('opening a database twice keeps its data', () => {
  const path = join(dir, 'test.sqlite');
  const first = openDb(path);
  first.prepare("INSERT INTO reports (id, pubkey, created_at, json) VALUES ('x', 'y', 1, '{}')").run();
  first.close();
  expect(openDb(path).prepare('SELECT seq, id FROM reports').all()).toEqual([{ seq: 1, id: 'x' }]);
});

test('loads the station list', () => {
  const path = join(dir, 'stations.ndjson');
  const stations = [station('osm:node/1'), station('osm:way/2')];
  writeFileSync(path, stations.map((s) => JSON.stringify(s) + '\n').join(''));
  expect([...loadStations(path).values()]).toEqual(stations);
});

test('an empty station list is an error, since every report would be rejected', () => {
  const path = join(dir, 'empty.ndjson');
  writeFileSync(path, '');
  expect(() => loadStations(path)).toThrow('no stations');
});
