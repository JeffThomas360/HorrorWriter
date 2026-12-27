import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { setupMockAuth, setupSupabaseMocks, MOCK_PROFILE, MOCK_PASSKEYS } from './mocks';
import { PLAYWRIGHT_ENV } from '../src/lib/testMode';

// A phone-style photo: 4000x3000, over the 2 MB storage limit, stored sideways (EXIF orientation 6)
// and carrying a marker where a real one carries its location. The left half is red, so once it is
// turned upright the TOP half is red.
async function phonePhoto(page) {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 4000;
    canvas.height = 3000;
    const ctx = canvas.getContext('2d');
    const noise = new ImageData(500, 500);
    for (let i = 0; i < noise.data.length; i++) noise.data[i] = i % 4 === 3 ? 255 : Math.random() * 90;
    for (let x = 0; x < 4000; x += 500) for (let y = 0; y < 3000; y += 500) ctx.putImageData(noise, x, y);
    ctx.fillStyle = 'rgba(255, 0, 0, 0.7)';
    ctx.fillRect(0, 0, 2000, 3000);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  });
  const jpeg = Buffer.from(base64, 'base64');
  const tiff = Buffer.from('4d4d002a00000008000101120003000000010006000000000000', 'hex');
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from('SECRET-LOCATION')]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

test.describe('Profile Editor Flows', () => {
  test.beforeEach(async ({ page }) => {
    // Enable Supabase REST and profiles mocking
    await setupSupabaseMocks(page);
    // Inject mock session
    await setupMockAuth(page);
  });

  test('View profile details in editor', async ({ page }) => {
    await page.goto('/profile');

    // Verify title
    await expect(page.locator('h1.title')).toContainText('Edit profile');

    // Verify input fields are pre-populated with mock profile data
    await expect(page.locator('input[value="testwriter"]')).toBeVisible();
    await expect(page.locator('input[value="Test Writer"]')).toBeVisible();
    await expect(page.locator('textarea')).toHaveValue(MOCK_PROFILE.bio);
    await expect(page.locator('input[placeholder="Ohio"]')).toHaveValue(MOCK_PROFILE.location);
    await expect(page.locator('input[placeholder="she/her, they/them, …"]')).toHaveValue(MOCK_PROFILE.pronouns);
  });

  test('Modify and save profile details successfully', async ({ page }) => {
    await page.goto('/profile');

    // Set up request listener before clicking save
    const requestPromise = page.waitForRequest(req => 
      req.url().includes('/rest/v1/profiles') && (req.method() === 'PUT' || req.method() === 'PATCH' || req.method() === 'POST')
    );

    // Fill new location and bio details
    const locationInput = page.locator('input[placeholder="Ohio"]');
    await locationInput.fill('Transylvania');

    const bioInput = page.locator('textarea');
    await bioInput.fill('I write scary stories in a dark castle.');

    // Save changes
    const saveBtn = page.getByRole('button', { name: /Save changes/i });
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();

    // Verify request payload
    const request = await requestPromise;
    const postData = JSON.parse(request.postData() || '{}');
    expect(postData).toEqual({
      handle: 'testwriter',
      display_name: 'Test Writer',
      bio: 'I write scary stories in a dark castle.',
      location: 'Transylvania',
      pronouns: 'they/them',
      website_url: 'https://horrorwriter.org'
    });

    // Verify confirmation message
    await expect(page.locator('.form-ok')).toContainText('Saved');
  });

  test('Profile editor handles validation errors - invalid inputs', async ({ page }) => {
    await page.goto('/profile');

    // 1. Try to input an invalid website URL (no http/https but valid URL format for HTML5 type="url")
    const websiteInput = page.getByLabel('Website');
    await websiteInput.fill('ftp://invalid-website-format.com');

    // Click save
    await page.getByRole('button', { name: /Save changes/i }).click();

    // Verify error is shown
    await expect(page.locator('.form-err')).toContainText('Website must start with http:// or https://');

    // 2. Try to input an invalid handle (too short)
    const handleInput = page.getByLabel('Handle');
    await handleInput.fill('ab');

    // Click save
    await page.getByRole('button', { name: /Save changes/i }).click();

    // Verify error is shown
    await expect(page.locator('.form-err')).toContainText('Handle must be 3-30 chars: a-z, 0-9, hyphens, underscores, or dots only.');
  });

  test('Profile save fails - database error handling', async ({ page }) => {
    // Override profile update to fail
    await page.route('**/rest/v1/profiles*', async (route) => {
      const method = route.request().method();
      if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'That handle is already taken.' })
        });
      } else {
        route.fallback();
      }
    });

    await page.goto('/profile');

    // Save changes
    await page.getByRole('button', { name: /Save changes/i }).click();

    // Verify database error handling in UI
    await expect(page.locator('.form-err')).toContainText('That handle is already taken.');
  });

  test('List existing passkeys on profile page', async ({ page }) => {
    await page.goto('/profile');

    // Verify the passkey section exists and shows the mock passkey
    await expect(page.getByRole('heading', { name: /Fast sign-in/i })).toBeVisible();
    await expect(page.getByText(/Passkey/i).first()).toBeVisible();
    await expect(page.getByText(/Added/i)).toBeVisible();
  });

  test('Add a new passkey successfully', async ({ page, context }) => {
    // Enable virtual authenticator for registering a credential
    const cdpSession = await context.newCDPSession(page);
    await cdpSession.send('WebAuthn.enable');
    await cdpSession.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'usb',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
      }
    });

    await page.goto('/profile');

    const addBtn = page.getByRole('button', { name: /Add a passkey/i });
    await expect(addBtn).toBeVisible();
    await addBtn.click();

    // Verify confirmation message
    await expect(page.locator('.form-ok')).toContainText('Passkey added');

    await cdpSession.send('WebAuthn.disable');
  });

  test('Remove a passkey successfully', async ({ page }) => {
    let passkeysList = [...MOCK_PASSKEYS];

    // Setup dynamic route for passkey_credentials
    await page.route('**/rest/v1/passkey_credentials*', async (route) => {
      const method = route.request().method();
      if (method === 'GET') {
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(passkeysList)
        });
      } else if (method === 'DELETE') {
        passkeysList = []; // clear the list on delete
        route.fulfill({
          status: 204,
          contentType: 'application/json'
        });
      }
    });

    await page.goto('/profile');

    // Verify the passkey is shown
    await expect(page.getByRole('button', { name: /Remove/i })).toBeVisible();

    // Handle the window.confirm dialog automatically
    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('Remove this passkey?');
      await dialog.accept();
    });

    await page.getByRole('button', { name: /Remove/i }).click();

    // Verify the passkey is removed from the UI
    await expect(page.getByText('No passkeys set up yet.')).toBeVisible();
  });

  test('Download my writing saves a dated zip', async ({ page }) => {
    // The export pages with .range(), which supabase-js sends as offset/limit. The shared mocks
    // ignore offset and would hand back the same rows forever, so every later page is empty.
    // Registered after the shared setup, so it runs first; the first page falls through to it.
    await page.route('**/rest/v1/**', async (route) => {
      const request = route.request();
      if (request.method() === 'GET' && /[?&]offset=[1-9]/.test(request.url())) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      } else {
        await route.fallback();
      }
    });

    await page.goto('/profile');

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download my writing' }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^horrorwriter-writing-\d{4}-\d{2}-\d{2}\.zip$/);
    await expect(page.getByRole('status').filter({ hasText: /Saved \d+ pieces?\./ })).toBeVisible();
  });

  test('A large phone photo becomes the profile picture, and can be removed', async ({ page }) => {
    // Dev does not send public/_headers, so apply the live image policy here: it blocks blob: images.
    // Only the project's host is swapped, for the one tests are compiled against.
    const imgSrc = readFileSync('public/_headers', 'utf8').match(/img-src [^;]+/)[0]
      .replace(/https:\/\/\S+\.supabase\.co/, PLAYWRIGHT_ENV.VITE_SUPABASE_URL);
    await page.route('**/profile/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': imgSrc } });
    });

    let avatarUrl = null;
    let stored = ['avatar.png']; // left by an older upload
    let uploaded = null;
    const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/rest/v1/profiles*', async (route) => {
      const request = route.request();
      if (request.method() === 'PATCH') avatarUrl = request.postDataJSON().avatar_url;
      await route.fulfill(json({ ...MOCK_PROFILE, avatar_url: avatarUrl }));
    });
    await page.route('**/storage/v1/object/**', async (route) => {
      const request = route.request();
      const url = request.url();
      if (url.includes('/object/public/')) return route.fulfill({ status: 200, contentType: 'image/jpeg', body: uploaded });
      if (url.includes('/object/list/')) return route.fulfill(json(stored.map((name) => ({ name }))));
      if (request.method() === 'DELETE') {
        const gone = request.postDataJSON().prefixes;
        stored = stored.filter((name) => !gone.some((path) => path.endsWith(`/${name}`)));
        return route.fulfill(json(gone.map((name) => ({ name }))));
      }
      const form = request.postDataBuffer(); // multipart: keep just the JPEG
      uploaded = form.subarray(form.indexOf(Buffer.from([0xff, 0xd8, 0xff])), form.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2);
      stored.push('avatar.jpg');
      return route.fulfill(json({ Key: 'avatars/avatar.jpg' }));
    });

    await page.goto('/profile/');
    const bio = page.locator('textarea');
    await expect(bio).toHaveValue(MOCK_PROFILE.bio);
    await bio.fill('Typed but not saved');

    const photo = await phonePhoto(page);
    expect(photo.length).toBeGreaterThan(2 * 1024 * 1024);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add a picture' }).press('Enter');
    await (await chooser).setFiles({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: photo });
    await expect(page.getByText('Picture saved.')).toBeVisible();

    // What was sent: small, square, upright, and without the location.
    expect(uploaded.length).toBeLessThan(500 * 1024);
    expect(uploaded.includes('SECRET-LOCATION')).toBe(false);
    expect(stored).toEqual(['avatar.jpg']);
    const shown = page.locator('main img[src*="avatar.jpg"]');
    await expect(shown).toHaveJSProperty('naturalWidth', 512);
    await expect(shown).toHaveJSProperty('naturalHeight', 512);
    expect(await shown.boundingBox()).toMatchObject({ width: 80, height: 80 });
    const reds = await page.evaluate(async (bytes) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
      const ctx = Object.assign(document.createElement('canvas'), { width: 512, height: 512 }).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      return [ctx.getImageData(256, 60, 1, 1).data[0], ctx.getImageData(256, 450, 1, 1).data[0]];
    }, [...uploaded]);
    expect(reds[0]).toBeGreaterThan(150);
    expect(reds[1]).toBeLessThan(110);

    // The header is a separate island: it shows the new picture without a reload.
    await expect(page.locator('header img[src*="avatar.jpg"]').first()).toBeVisible();
    await expect(bio).toHaveValue('Typed but not saved');

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Remove picture' }).click();
    await expect(page.getByText('Picture removed.')).toBeVisible();
    expect(stored).toEqual([]);
    expect(avatarUrl).toBeNull();
    await expect(page.locator('img[src*="avatar.jpg"]')).toHaveCount(0);
  });

  test('A file that is not a picture is explained in plain words', async ({ page }) => {
    await page.goto('/profile/');
    await page.getByLabel('Choose a picture').setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
    await expect(page.locator('main').getByRole('alert')).toContainText("We couldn't open that file as a picture");
    await expect(page.getByRole('button', { name: 'Add a picture' })).toBeEnabled();
  });
});
