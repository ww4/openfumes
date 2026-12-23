import type { ClaimView } from '@openfumes/scorer/views';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Identity } from '../identity/identity.js';
import { RewardPill } from './RewardPill.js';
import { useRewardNews } from './useRewardNews.js';

const api = vi.hoisted(() => ({ won: [] as unknown[] }));
vi.mock('../api/client.js', () => ({ getClaims: async () => ({ data: api.won }) }));
const paid = (id: string, sats = 21) => ({ id, sats, paidAt: Math.floor(Date.now() / 1000) - 60, status: 'paid', stationName: 'Hess' }) as ClaimView;

test('says the amount at once where nothing may move, with the same few coins for any amount', () => {
  const { container } = render(<RewardPill rewards={[paid('a', 15_000), paid('b')]} onOpen={() => {}} onGone={() => {}} />);
  expect(screen.getByRole('button').textContent).toContain('+15,021 sats');
  expect(container.querySelectorAll('.flying-coins > span')).toHaveLength(4);
});

test('a tap opens it, and it goes by itself', async () => {
  const [onOpen, onGone] = [vi.fn(), vi.fn()];
  const { unmount } = render(<RewardPill rewards={[paid('a')]} onOpen={onOpen} onGone={onGone} />);
  await userEvent.setup().click(screen.getByRole('button'));
  expect(onOpen).toHaveBeenCalledOnce();
  unmount();
  vi.useFakeTimers();
  try {
    render(<RewardPill rewards={[paid('a')]} onOpen={onOpen} onGone={onGone} />);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(onGone).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

test('a reward is announced once, and its card stays until it is answered', async () => {
  api.won = [paid('a')];
  const me = { pubkey: 'a'.repeat(64) } as Identity;
  const open = async () => {
    let hook!: { result: { current: ReturnType<typeof useRewardNews> }; unmount: () => void };
    await act(async () => { hook = renderHook(() => useRewardNews(me)); });
    return hook;
  };
  const first = await open();
  expect([first.result.current.fresh.length, first.result.current.news.length]).toEqual([1, 1]);
  act(() => first.result.current.onAnnounced(first.result.current.fresh));
  first.unmount();
  const second = await open(); // the app opened again after the announcement was missed
  expect([second.result.current.fresh.length, second.result.current.news.length]).toEqual([0, 1]);
  act(() => second.result.current.onSeen(second.result.current.news));
  second.unmount();
  expect((await open()).result.current.news).toEqual([]);
});
