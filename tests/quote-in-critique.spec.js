import { test, expect } from '@playwright/test';
import { setupMockAuth, setupSupabaseMocks, MOCK_BOOKS, MOCK_THREADS, MOCK_POSTS, MOCK_USER_ID } from './mocks';

// Selecting words in someone else's writing offers to quote them in the critique. Selecting,
// tapping and scrolling are things jsdom cannot show.
test.describe('Quote in critique', () => {
  const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of the long walk down to the harbour, where nothing had moved in years.`);
  const story = {
    ...MOCK_BOOKS[1],
    id: 'book-theirs',
    author_id: 'user-2',
    content: ['The old door opened, *slowly*, as if it had been asked.', 'She did not go in.', ...filler].join('\n\n'),
    profiles: { handle: 'goth_reader' },
  };
  const critique = (page) => page.getByRole('textbox', { name: /^What worked, what/ });
  const quoteButton = (page) => page.getByRole('button', { name: 'Quote in critique' });
  const serve = (page, table, rows) => page.route(`**/rest/v1/${table}?*`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const one = (route.request().headers().accept || '').includes('pgrst.object');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(one ? rows[0] : rows) });
  });

  test.beforeEach(async ({ page }) => {
    await setupSupabaseMocks(page);
    await setupMockAuth(page);
    await serve(page, 'books', [story]);
  });

  test('two lines go into the critique, one after the other, and are posted as quotes', async ({ page }) => {
    await page.goto(`/library/read/${story.id}`);
    await page.getByText('The old door opened').click({ clickCount: 3 });
    const button = quoteButton(page);
    await expect(button).toBeVisible();
    // Beside the words, and not over them.
    const line = await page.getByText('The old door opened').boundingBox();
    const at = await button.boundingBox();
    expect(at.y + at.height).toBeLessThanOrEqual(line.y + 8);
    expect(line.y - (at.y + at.height)).toBeLessThan(40);

    const where = () => page.evaluate(() => window.scrollY);
    const before = await where();
    await button.click();
    await expect(page.getByText('Added')).toBeVisible();
    expect(await where()).toBe(before);

    await page.getByText('She did not go in.').dblclick({ position: { x: 12, y: 14 } });
    await quoteButton(page).click();
    await page.getByRole('button', { name: 'Go to critique' }).click();
    await expect(critique(page)).toHaveAttribute('contenteditable', 'true');
    await expect(critique(page)).toBeFocused();
    await expect(critique(page)).toBeInViewport();
    await expect(critique(page).locator('blockquote em')).toHaveText('slowly');
    await page.keyboard.type('That word earns its place.');

    const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/rest\/v1\/book_comments/.test(r.url()));
    await page.getByRole('button', { name: 'Post critique' }).click();
    expect((await posted).postDataJSON().content).toMatch(
      /^> The old door opened, \*slowly\*, as if it had been asked\.\n\n> \w+\n\nThat word earns its place\.$/,
    );
  });

  test('works in Focus mode, in a light theme, and leads back to the critique', async ({ page }) => {
    await page.goto(`/library/read/${story.id}`);
    await page.getByRole('button', { name: 'Focus mode' }).click();
    await page.keyboard.press('t');
    await page.getByText('She did not go in.').click({ clickCount: 3 });
    await quoteButton(page).click();
    const added = page.getByText('Added', { exact: true });
    await expect(added).toBeVisible();
    // The light themes darken every span; this one sits on a dark ground.
    expect(await added.evaluate((el) => getComputedStyle(el).color)).toBe(
      await page.getByRole('button', { name: 'Go to critique' }).evaluate((el) => getComputedStyle(el).color),
    );
    await page.getByRole('button', { name: 'Go to critique' }).click();
    await expect(critique(page).locator('blockquote')).toHaveText('She did not go in.');
    await expect(critique(page)).toBeFocused();
    await expect(critique(page)).toBeInViewport();
  });

  test('is not offered on your own story', async ({ page }) => {
    await serve(page, 'books', [{ ...story, author_id: MOCK_USER_ID }]);
    await page.goto(`/library/read/${story.id}`);
    await expect(page.getByRole('link', { name: 'Edit story' })).toBeVisible();
    await page.getByText('She did not go in.').click({ clickCount: 3 });
    await page.waitForTimeout(600);
    await expect(quoteButton(page)).toHaveCount(0);
  });

  test('a line of a Ritual entry opens that entry’s critique with the line in it', async ({ page }) => {
    const ritual = { ...MOCK_THREADS[0], id: 'thread-ritual', category_id: 'rituals', prompt_id: null, author_id: null, profiles: null };
    const post = (id, over) => ({ ...MOCK_POSTS[1], id, thread_id: ritual.id, parent_post_id: null, mod_status: 'live', ...over });
    await serve(page, 'threads', [ritual]);
    await serve(page, 'posts', [
      post('op', { author_id: null, profiles: null, content: 'The prompt.' }),
      post('one', { title: 'Salt', content: 'The sea came up the stairs.', created_at: '2026-05-26T12:40:00Z' }),
      post('two', { title: 'Paper', content: 'It wrote back.', created_at: '2026-05-26T12:50:00Z' }),
    ]);
    await page.goto(`/forum/thread/${ritual.id}`);
    await page.getByText('It wrote back.').click({ clickCount: 3 });
    await quoteButton(page).click();
    await page.getByRole('button', { name: 'Go to critique' }).click();
    const box = page.getByRole('region', { name: 'Critique of Paper' }).getByRole('textbox');
    await expect(box.locator('blockquote')).toHaveText('It wrote back.');
    await expect(box).toBeFocused();
  });

  test.describe('on a phone', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 740 } });

    test('the button waits at the bottom of the screen, and a tap does not lose the words', async ({ page }) => {
      await page.goto(`/library/read/${story.id}`);
      const words = page.getByText('She did not go in.');
      await words.scrollIntoViewIfNeeded();
      await expect(critique(page)).toBeAttached();
      await words.evaluate((el) => getSelection().selectAllChildren(el));
      const at = await quoteButton(page).boundingBox();
      expect(at.y).toBeGreaterThan(740 * 0.75);
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(375);
      // Phones drop the selection as the finger lands, before the tap counts as a click.
      await quoteButton(page).evaluate((el) => el.addEventListener('pointerdown', () => getSelection().removeAllRanges()));
      // A slow connection: the button stays put until its words are in the box.
      await page.route('**/quoteText*', async (route) => { await new Promise((r) => setTimeout(r, 1000)); await route.continue(); });
      await quoteButton(page).tap();
      const added = page.getByText('Added', { exact: true });
      await expect(added).toBeVisible();
      const { y } = await added.boundingBox();
      expect(y).toBeGreaterThan(740 * 0.75);
      expect(y).toBeLessThan(740);
      await page.getByRole('button', { name: 'Go to critique' }).tap();
      await expect(critique(page).locator('blockquote')).toHaveText('She did not go in.');
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    });
  });
});
