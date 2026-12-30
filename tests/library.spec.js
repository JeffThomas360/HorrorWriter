import { test, expect } from '@playwright/test';
import { setupMockAuth, setupSupabaseMocks, MOCK_BOOKS, MOCK_BOOK_COMMENTS, MOCK_SERIES } from './mocks';

// Stories must be at least 50 words (src/lib/storyValidation.js). Sixty, from Poe.
const STORY =
  'During the whole of a dull, dark, and soundless day in the autumn of the year, when the clouds hung ' +
  'oppressively low in the heavens, I had been passing alone, on horseback, through a singularly dreary ' +
  'tract of country; and at length found myself, as the shades of the evening drew on, within view of the ' +
  'melancholy House of Usher.';

test.describe('Library Flows', () => {
  test.beforeEach(async ({ page }) => {
    // Enable Supabase REST and profiles mocking
    await setupSupabaseMocks(page);
  });

  test('Navigate to library, view book lists and open book reader', async ({ page }) => {
    await page.goto('/library');
    
    // Check main title (scoped by name: Astro's dev toolbar adds its own headings)
    await expect(page.getByRole('heading', { level: 1, name: /The Library/ })).toBeVisible();

    // Check book card is visible (the same story can sit in more than one shelf)
    await expect(page.getByText(MOCK_BOOKS[0].title).first()).toBeVisible();
    await expect(page.getByText(MOCK_BOOKS[0].lede).first()).toBeVisible();

    // Click the book card to read
    await page.getByText(MOCK_BOOKS[0].title).first().click();

    // Verify Reader page loaded
    await expect(page.locator('h1.title')).toContainText(MOCK_BOOKS[0].title);
    await expect(page.getByText(MOCK_BOOKS[0].content)).toBeVisible();
  });

  test('Publish a story (authenticated)', async ({ page }) => {
    // Inject mock session
    await setupMockAuth(page);
    
    await page.goto('/library/publish');

    // Verify page title
    await expect(page.getByRole('heading', { level: 1, name: 'Write a story' })).toBeVisible();

    // Set up request listener before clicking submit
    const requestPromise = page.waitForRequest(req => 
      req.url().includes('/rest/v1/books') && req.method() === 'POST'
    );

    // Fill form fields
    await page.getByRole('textbox', { name: 'Story title' }).fill('The Fall of the House of Usher');
    await page.getByRole('textbox', { name: 'Story manuscript' }).fill(STORY);
    await page.getByRole('button', { name: 'It’s finished' }).click();
    await page.getByPlaceholder("In the Rue d'Auseil").fill('An eerie story about family decay.');

    // Submit form
    await page.getByRole('checkbox', { name: /I wrote this myself/i }).check();
    const publishBtn = page.getByRole('button', { name: /Publish Story/i });
    await expect(publishBtn).toBeEnabled();
    await publishBtn.click();

    // Verify request payload
    const request = await requestPromise;
    const postData = JSON.parse(request.postData() || '{}');
    expect(postData).toEqual({
      title: 'The Fall of the House of Usher',
      lede: 'An eerie story about family decay.',
      cover: 'blood',
      content: STORY,
      author_id: 'da141b7f-712c-47bc-9173-mockuserid01',
      version: 1
    });

    // Verify redirect to reader
    await page.waitForURL('**/library/read/**');
    await expect(page.locator('h1.title')).toContainText(MOCK_BOOKS[0].title);
  });

  test('Publish a story fails - error handling', async ({ page }) => {
    // Inject mock session
    await setupMockAuth(page);

    // Override the books POST request to return a database error
    await page.route('**/rest/v1/books*', async (route) => {
      const method = route.request().method();
      if (method === 'POST') {
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Database RLS / insertion policy failure' })
        });
      } else {
        route.fallback();
      }
    });

    await page.goto('/library/publish');

    // Fill form fields
    await page.getByRole('textbox', { name: 'Story title' }).fill('Failed Story');
    await page.getByRole('textbox', { name: 'Story manuscript' }).fill(STORY);
    await page.getByRole('button', { name: 'It’s finished' }).click();
    await page.getByPlaceholder("In the Rue d'Auseil").fill('This will not save.');

    // Submit
    await page.getByRole('checkbox', { name: /I wrote this myself/i }).check();
    const publishBtn = page.getByRole('button', { name: /Publish Story/i });
    await expect(publishBtn).toBeEnabled();
    await publishBtn.click();

    // Verify error message is rendered
    await expect(page.locator('.form-err')).toContainText('Database RLS / insertion policy failure');

    // Verify we are still on the publish page
    expect(page.url()).toContain('/library/publish');
  });

  test('Submit a critique on a story (authenticated)', async ({ page }) => {
    // Inject mock session
    await setupMockAuth(page);

    await page.goto('/library');
    
    // Click the book card to read
    await page.getByText(MOCK_BOOKS[0].title).first().click();

    // Verify comments list is loaded
    await expect(page.locator('h2', { hasText: 'Critiques & responses' })).toBeVisible();
    await expect(page.getByText(MOCK_BOOK_COMMENTS[0].content)).toBeVisible();

    // Verify submit form is visible for authenticated user
    const textSelector = page.getByRole('textbox', { name: /^What worked, what/ });
    await expect(textSelector).toBeVisible();

    // Leave a critique
    await textSelector.fill('Fascinating atmosphere, but the ending could build more tension.');
    await page.getByRole('button', { name: /Post Critique/i }).click();

    // Verify it got submitted (text area cleared)
    await expect(textSelector).toHaveText('');
  });

  test('Publish a story with a series selected attaches it', async ({ page }) => {
    await setupMockAuth(page);
    await page.goto('/library/publish');

    await page.getByRole('textbox', { name: 'Story title' }).fill('A Sequel');
    await page.getByRole('textbox', { name: 'Story manuscript' }).fill(STORY);
    await page.getByRole('button', { name: 'It’s finished' }).click();
    await page.getByPlaceholder("In the Rue d'Auseil").fill('Continuing the descent.');
    await page.getByLabel('Part of a series?').selectOption({ label: MOCK_SERIES[0].title });

    const seriesRequestPromise = page.waitForRequest(req =>
      req.url().includes('/rest/v1/series_books') && req.method() === 'POST'
    );

    await page.getByRole('checkbox', { name: /I wrote this myself/i }).check();
    await page.getByRole('button', { name: /Publish Story/i }).click();
    await seriesRequestPromise;

    await page.waitForURL('**/library/read/**');
  });
});
