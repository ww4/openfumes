import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { usePull, type Pull } from './usePull.js';

function Harness({ onRefresh, seen }: { onRefresh: () => Promise<void>; seen: (pull: Pull) => void }) {
  const root = useRef<HTMLDivElement>(null);
  seen(usePull(root, true, onRefresh));
  return (
    <div ref={root}>
      <header id="bar">bar</header>
      <main className="map-area" id="map">map</main>
      <aside className="panel" id="panel">list</aside>
    </div>
  );
}

function drag(id: string, dy: number) {
  const el = document.getElementById(id)!;
  const touch = (y: number) => ({ clientY: y, target: el }) as unknown as Touch;
  act(() => {
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(100)] }));
    el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [touch(100 + dy)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [] }));
  });
}

test('a long enough pull on the bar or the list refreshes, and one on the map or a short one does not', async () => {
  const onRefresh = vi.fn(async () => {});
  const states: Pull['state'][] = [];
  render(<Harness onRefresh={onRefresh} seen={(p) => states.push(p.state)} />);
  drag('map', 200);
  drag('bar', 30);
  expect(onRefresh).not.toHaveBeenCalled();
  drag('bar', 120);
  await vi.waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  expect(states).toContain('refreshing');
  await vi.waitFor(() => expect(states.at(-1)).toBe('idle'));
  drag('panel', 120);
  await vi.waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
});

test('a list scrolled down scrolls back up instead', () => {
  const onRefresh = vi.fn(async () => {});
  render(<Harness onRefresh={onRefresh} seen={() => {}} />);
  document.getElementById('panel')!.scrollTop = 300;
  Object.defineProperty(document.getElementById('panel')!, 'scrollTop', { value: 300 });
  drag('panel', 120);
  expect(onRefresh).not.toHaveBeenCalled();
});
