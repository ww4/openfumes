import { updateApp } from './update.js';

function worker(found: 'nothing' | 'newer') {
  const container = Object.assign(new EventTarget(), {
    getRegistration: async () => ({ update: async () => {}, installing: found === 'newer' ? {} : null, waiting: null }),
  });
  vi.stubGlobal('navigator', { serviceWorker: container });
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  return { container, reload };
}

test('with a newer version, the page reloads once it has taken over', async () => {
  const { container, reload } = worker('newer');
  await updateApp();
  expect(reload).not.toHaveBeenCalled();
  container.dispatchEvent(new Event('controllerchange'));
  expect(reload).toHaveBeenCalledOnce();
});

test('without one, nothing reloads', async () => {
  const { container, reload } = worker('nothing');
  await updateApp();
  container.dispatchEvent(new Event('controllerchange'));
  expect(reload).not.toHaveBeenCalled();
});
