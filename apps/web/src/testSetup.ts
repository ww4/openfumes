import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { clear } from 'idb-keyval';

afterEach(async () => {
  cleanup();
  await clear();
  if (typeof localStorage !== 'undefined') localStorage.clear(); // some tests run without a page
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
