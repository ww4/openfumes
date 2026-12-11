/**
 * Look for a newer version of the app, and switch to it when there is one. The service worker that makes the app work
 * offline also keeps the old code until it is told to look, so a refresh that never reloads the page has to ask.
 */
export async function updateApp(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (!registration) return;
  await registration.update().catch(() => {}); // offline, or the server is down: keep what we have
  if (!registration.installing && !registration.waiting) return;
  // The new worker takes over as soon as it is installed. Reports waiting to be sent are in storage and survive this.
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
}
