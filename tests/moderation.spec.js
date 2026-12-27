import { test, expect } from '@playwright/test'
import { setupSupabaseMocks, setupMockAuth, MOCK_SESSION } from './mocks'

test.describe('Moderation — public badges', () => {
  test('a moderator profile shows their role badge', async ({ page }) => {
    await setupSupabaseMocks(page)
    // profiles GET by handle returns a warden (see mocks.js handle branch)
    await page.goto('/u/warden_wendy')
    await expect(page.locator('.mod-badge', { hasText: 'Warden' })).toBeVisible()
    await expect(page.locator('.member-badge', { hasText: 'Founding Member' })).toBeVisible()
  })
})

test.describe('Moderation — terminal gate', () => {
  test('non-mod sees a disguised 404, no tabs', async ({ page }) => {
    await setupSupabaseMocks(page)            // MOCK_PROFILE has mod_role: null
    await setupMockAuth(page)
    await page.goto('/moderation')
    await expect(page.getByText(/404 — page not found/i)).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Registry' })).toHaveCount(0)
  })

  test('keeper sees the terminal with Registry + Badges tabs', async ({ page }) => {
    await setupSupabaseMocks(page, { mod_role: 'keeper' })  // see mocks change below
    await setupMockAuth(page)
    await page.goto('/moderation')
    await expect(page.getByRole('tab', { name: 'Registry' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Badges' })).toBeVisible()
  })
})

test.describe('Moderation — registry', () => {
  test('keeper searches and assigns a role (calls set_mod_role)', async ({ page }) => {
    await setupSupabaseMocks(page, { mod_role: 'keeper' })
    await setupMockAuth(page)
    let rpcBody = null
    await page.route('**/rest/v1/rpc/set_mod_role*', async (route) => {
      rpcBody = JSON.parse(route.request().postData() || '{}')
      route.fulfill({ status: 204, contentType: 'application/json', body: '' })
    })
    await page.goto('/moderation')
    await page.getByRole('tab', { name: 'Registry' }).click()
    await page.getByLabel('Search users').fill('spooky')
    await page.getByRole('button', { name: /Search/i }).click()
    await expect(page.getByText('@spooky_newbie')).toBeVisible()
    await page.getByLabel(/Role for spooky_newbie/i).selectOption('moderator')
    await page.getByLabel(/Scope for spooky_newbie/i).selectOption('forum')
    await page.locator('.mod-user-row', { hasText: 'spooky_newbie' }).getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => rpcBody?.p_role).toBe('moderator')
    expect(rpcBody.p_scope).toBe('forum')
  })
})

test.describe('Moderation — badges tab', () => {
  test('keeper edits a badge label (calls set_role_badge)', async ({ page }) => {
    await setupSupabaseMocks(page, { mod_role: 'keeper' })
    await setupMockAuth(page)
    let rpcBody = null
    await page.route('**/rest/v1/rpc/set_role_badge*', async (route) => {
      rpcBody = JSON.parse(route.request().postData() || '{}')
      route.fulfill({ status: 204, contentType: 'application/json', body: '' })
    })
    await page.goto('/moderation')
    await page.getByRole('tab', { name: 'Badges' }).click()
    const label = page.getByLabel('Label for warden')
    await expect(label).toBeVisible()
    await label.fill('Lampbearer')
    await page.locator('li', { hasText: 'warden' }).getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => rpcBody?.p_role).toBe('warden')
    expect(rpcBody.p_label).toBe('Lampbearer')
  })

  test('keeper adds a member badge (calls save_member_badge)', async ({ page }) => {
    await setupSupabaseMocks(page, { mod_role: 'keeper' })
    await setupMockAuth(page)
    let rpcBody = null
    await page.route('**/rest/v1/rpc/save_member_badge*', async (route) => {
      rpcBody = JSON.parse(route.request().postData() || '{}')
      route.fulfill({ status: 200, contentType: 'application/json', body: '"b2"' })
    })
    await page.goto('/moderation')
    await page.getByRole('tab', { name: 'Badges' }).click()
    await expect(page.getByLabel('Label for Founding Member')).toBeVisible()
    await page.getByRole('button', { name: 'Emoji for the new badge' }).click()
    await page.getByRole('button', { name: 'bat', exact: true }).click()
    await page.getByLabel('Label for the new badge').fill('Night Owl')
    await page.getByRole('button', { name: 'Add badge' }).click()
    await expect.poll(() => rpcBody).toEqual({ p_id: null, p_emoji: '🦇', p_label: 'Night Owl' })
  })
})
