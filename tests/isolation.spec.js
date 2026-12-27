import { test, expect } from '@playwright/test';
import { PLAYWRIGHT_ENV } from '../src/lib/testMode';

/*
 * No test may reach the live Supabase project. The app is compiled against a host that does not
 * exist (PLAYWRIGHT_ENV), so this page, with no mocks at all, must get no answer from anywhere.
 */
test('Supabase requests that no mock answers go nowhere', async ({ page }) => {
  // If the wiring ever breaks, this fails without the test itself calling the live project.
  const live = [];
  const withoutQuery = (url) => url.split('?')[0]; // the socket's query holds the API key
  await page.route(/^https:\/\/[^/]+\.supabase\.co\//, (route) => {
    live.push(withoutQuery(route.request().url()));
    return route.abort();
  });
  await page.routeWebSocket(/^wss:\/\/[^/]+\.supabase\.co\//, (ws) => {
    live.push(withoutQuery(ws.url()));
    ws.close();
  });

  const mockHost = new URL(PLAYWRIGHT_ENV.VITE_SUPABASE_URL).host;
  const toMockHost = (url) => new URL(url).host === mockHost;
  const blocked = [];
  const answered = [];
  const sockets = [];
  page.on('requestfailed', (request) => { if (toMockHost(request.url())) blocked.push(request.failure().errorText); });
  page.on('response', (response) => { if (toMockHost(response.url())) answered.push(response.url()); });
  // Playwright's websocket event needs a handshake, and this socket never gets that far.
  page.on('console', (message) => {
    const [, url, error] = message.text().match(/^WebSocket connection to '([^']+)' failed: .*(net::ERR_\w+)/) ?? [];
    if (url && toMockHost(url)) sockets.push(error);
  });

  // The forum reads its threads over HTTP and opens a realtime socket for who is online.
  await page.goto('/forum/');
  await expect.poll(() => [...blocked, ...live].length, { message: 'an HTTP request was tried' }).toBeGreaterThan(0);
  await expect.poll(() => [...sockets, ...live].length, { message: 'a realtime socket was tried' }).toBeGreaterThan(0);

  expect(live, 'requests to the live project').toEqual([]);
  expect(answered, 'requests that got an answer').toEqual([]);
  expect([...new Set([...blocked, ...sockets])]).toEqual(['net::ERR_NAME_NOT_RESOLVED']);
});
