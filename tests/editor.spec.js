import { test, expect } from '@playwright/test';
import { setupMockAuth, setupSupabaseMocks, MOCK_THREADS, MOCK_BOOKS } from './mocks';

// The writing box in a real browser: typing, undo and layout are things jsdom cannot show.
test.describe('Writing box', () => {
  test.beforeEach(async ({ page }) => {
    await setupSupabaseMocks(page);
    await setupMockAuth(page);
  });

  const thread = `/forum/thread/${MOCK_THREADS[0].id}`;
  const visualBox = async (page, name) => {
    // The editor is fetched once its box is near the screen; a plain box holds its place.
    const box = page.getByRole('textbox', { name });
    await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(box).toHaveAttribute('contenteditable', 'true');
    return box;
  };
  const tool = (page, name) => page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name, exact: true });

  test('a list goes on when Enter is pressed, and ends on a second Enter', async ({ page }) => {
    await page.goto(thread);
    const box = await visualBox(page, 'Write your reply…');
    await box.click();
    await page.keyboard.type('1. The lamp');
    await page.keyboard.press('Enter');
    await page.keyboard.type('The door');
    await expect(box.locator('ol > li')).toHaveText(['The lamp', 'The door']);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await tool(page, 'Bullet list').click();
    await page.keyboard.type('Cold');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Dark');
    await expect(box.locator('ul > li')).toHaveText(['Cold', 'Dark']);

    const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/rest\/v1\/posts/.test(r.url()));
    await page.getByRole('button', { name: 'Post reply' }).click();
    expect((await posted).postDataJSON().content).toBe('1. The lamp\n2. The door\n\n- Cold\n- Dark');
  });

  test('nothing typed is lost as the editor takes over from the plain box', async ({ page }) => {
    // The editor's code comes late, in the middle of the typing.
    await page.route('**/components/TextEditor.jsx*', async (route) => { await new Promise((r) => setTimeout(r, 500)); await route.continue(); });
    await page.goto(thread);
    await page.locator('textarea').click();
    const box = page.getByRole('textbox', { name: 'Write your reply…' });
    let typed = '';
    const more = async (n) => {
      for (let i = 0; i < n; i++) {
        const letter = 'abcdefghij'[typed.length % 10];
        await page.keyboard.type(letter);
        typed += letter;
      }
    };
    while (await page.locator('textarea').count()) await more(5);
    await more(20);
    await expect(box).toHaveAttribute('contenteditable', 'true');
    await expect(box).toHaveText(typed);
  });

  test('Quote quotes, and undo and redo step through it', async ({ page }) => {
    await page.goto(thread);
    const box = await visualBox(page, 'Write your reply…');
    await box.click();
    await page.keyboard.type('It was never locked.');
    await tool(page, 'Quote').click();
    await expect(box.locator('blockquote')).toHaveText('It was never locked.');
    await tool(page, 'Undo').click();
    await expect(box.locator('blockquote')).toHaveCount(0);
    await expect(box).toHaveText('It was never locked.');
    await tool(page, 'Redo').click();
    await expect(box.locator('blockquote')).toHaveCount(1);
  });

  test('an unposted critique is still there after the page is closed', async ({ page }) => {
    await page.goto(`/library/read/${MOCK_BOOKS[0].id}`);
    const name = /^What worked, what/;
    await (await visualBox(page, name)).fill('The door stayed with me.');
    await page.reload();
    await expect(await visualBox(page, name)).toHaveText('The door stayed with me.');
  });

  test('a quoted line can be marked up in a critique, but not in ordinary talk', async ({ page }) => {
    await page.goto(`/library/read/${MOCK_BOOKS[0].id}`);
    let box = await visualBox(page, /^What worked, what/);
    await box.click();
    await tool(page, 'Quote').click();
    await page.keyboard.type('The old door opened');
    await tool(page, 'Cut').click();
    await tool(page, 'Add').click();
    await page.keyboard.type('groaned');
    await expect(box.locator('blockquote s')).toHaveText('opened');
    await expect(box.locator('blockquote u')).toHaveText('groaned');
    const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/rest\/v1\/book_comments/.test(r.url()));
    await page.getByRole('button', { name: 'Post critique' }).click();
    expect((await posted).postDataJSON().content).toBe('> The old door ~~opened~~ <u>groaned</u>');

    await page.goto(thread);
    box = await visualBox(page, 'Write your reply…');
    await box.click();
    await tool(page, 'Quote').click();
    await expect(tool(page, 'Bullet list')).toBeVisible();
    await expect(tool(page, 'Cut')).toHaveCount(0);
  });

  test('on a phone the tools are one row, and a story keeps the rest behind a button', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    const bar = page.getByRole('toolbar', { name: 'Formatting' });
    const height = async () => (await bar.boundingBox()).height;
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

    await page.goto(thread);
    await visualBox(page, 'Write your reply…');
    expect(await height()).toBeLessThan(60);
    expect(await wide()).toBe(false);

    // A story in a series has a sticky bar of its own, which must not cover the tools.
    await page.goto(`/library/read/${MOCK_BOOKS[0].id}`);
    const critique = await visualBox(page, /^What worked, what/);
    await critique.click();
    await tool(page, 'Quote').click();
    await expect(tool(page, 'Highlight')).toBeVisible();
    expect(await height()).toBeLessThan(60);
    expect(await wide()).toBe(false);
    await tool(page, 'Quote').click();
    await expect(page.getByRole('button', { name: 'Expand series' })).toBeVisible();
    await critique.click();
    for (let i = 0; i < 12; i++) await page.keyboard.press('Enter');
    await page.locator('.text-editor').evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top + 60));
    // Asked of the page, because click() would scroll until the button was clear.
    await expect.poll(() => tool(page, 'Bold').evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);

    await page.goto('/library/publish');
    await visualBox(page, 'Story manuscript');
    expect(await height()).toBeLessThan(60);
    await expect(tool(page, 'Underline')).toBeHidden();
    await tool(page, 'More tools').click();
    await expect(tool(page, 'Underline')).toBeVisible();
    expect(await wide()).toBe(false);
  });
});
