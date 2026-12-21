import { expect, test, type Page } from '@playwright/test'
import { installed, loggedIn, pageVersion, putKv, resume, serveApp, updateWaiting } from './stub'

let app: Awaited<ReturnType<typeof serveApp>>
test.beforeEach(async () => {
  app = await serveApp()
})
test.afterEach(() => app.close())

const game = {
  groupKey: 'server:5',
  id: '11111111-1111-4111-8111-111111111111',
  state: {
    players: ['Ravi', 'Kees'], maxPenaltyPoints: 2, startedAt: Date.now(), scores: { Ravi: 1, Kees: 0 },
    boer: { Ravi: 0, Kees: 0 }, folds: { Ravi: 0, Kees: 0 }, klops: { Ravi: 0, Kees: 0 }, roundPoints: 1, history: [],
    isOver: false, endedEarly: false, winner: null, anita: null, durationMs: 0,
    log: [{ r: 1, t: 'penalty', s: 0, ms: 5, p: 1 }], round: 1,
  },
}
const strafpunt = (page: Page, name: string) => page.locator(`[data-player="${name}"]`).getByRole('button', { name: 'Strafpunt' })

async function openGame(page: Page) {
  await page.goto(app.url)
  await installed(page, true)
  await putKv(page, [...loggedIn(), { key: 'currentGame', value: game }])
  await page.goto(`${app.url}#/game`)
  await page.reload()
  await expect(strafpunt(page, 'Ravi')).toBeVisible()
}

test('an update never interrupts a game; it is installed when Revanche starts the next one', async ({ page }) => {
  await openGame(page)
  app.deploy()
  await resume(page)
  await updateWaiting(page)
  await strafpunt(page, 'Kees').click()
  await expect(page.locator('[data-player="Kees"] .score')).toHaveText('1')
  await strafpunt(page, 'Ravi').click()
  await expect(page.getByRole('heading', { name: 'Speloverzicht' })).toBeVisible()
  await page.waitForTimeout(1500)
  // The result stays on screen.
  await expect(page.getByRole('heading', { name: 'Speloverzicht' })).toBeVisible()
  expect(await pageVersion(page)).toBe('1')

  await page.getByRole('button', { name: 'Revanche' }).click()
  await expect.poll(() => pageVersion(page)).toBe('2')
  await expect(page.locator('[data-player="Kees"] .score')).toHaveText('0')
  await expect(strafpunt(page, 'Ravi')).toBeVisible()
})

test('an update is installed on return to a summary that was left open', async ({ page }) => {
  await openGame(page)
  await strafpunt(page, 'Ravi').click()
  await expect(page.getByRole('heading', { name: 'Speloverzicht' })).toBeVisible()
  app.deploy()
  await page.evaluate(() => {
    const later = Date.now() + 11 * 60_000
    Date.now = () => later
  })
  await resume(page)
  await expect.poll(() => pageVersion(page)).toBe('2')
})

test('an update waits while the login form is being filled in', async ({ page }) => {
  await page.goto(app.url)
  await installed(page, true)
  await page.getByLabel('Gebruikersnaam').fill('half')
  app.deploy()
  await resume(page)
  await updateWaiting(page)
  await page.waitForTimeout(1000)
  await expect(page.getByLabel('Gebruikersnaam')).toHaveValue('half')
  await page.getByLabel('Gebruikersnaam').fill('')
  await expect.poll(() => pageVersion(page)).toBe('2')
})

test('an update waits while a dialog is open', async ({ page }) => {
  await page.goto(app.url)
  await installed(page, true)
  await putKv(page, loggedIn())
  await page.goto(`${app.url}#/`)
  await page.reload()
  await page.getByRole('button', { name: 'Nieuwe groep' }).click()
  await page.getByLabel('Naam').fill('Thuis')
  app.deploy()
  await resume(page)
  await updateWaiting(page)
  await page.waitForTimeout(1000)
  await expect(page.getByLabel('Naam')).toHaveValue('Thuis')
  await page.getByRole('button', { name: 'Annuleren' }).click()
  await expect.poll(() => pageVersion(page)).toBe('2')
})

test('an update waits while players are being picked', async ({ page }) => {
  await page.goto(app.url)
  await installed(page, true)
  await putKv(page, loggedIn())
  await page.goto(`${app.url}#/`)
  await page.reload()
  await page.getByRole('button', { name: 'Nieuwe groep' }).click()
  await page.getByLabel('Naam').fill('Thuis')
  await page.getByRole('button', { name: 'Aanmaken' }).click()
  await page.getByRole('link', { name: /Thuis/ }).click()
  await page.getByRole('link', { name: 'Nieuw spel' }).click()
  await page.getByPlaceholder('Naam').fill('Ravi')
  await page.getByRole('button', { name: 'Speler toevoegen' }).click()
  await expect(page.getByRole('button', { name: 'Verwijder Ravi' })).toBeVisible()
  app.deploy()
  await resume(page)
  await updateWaiting(page)
  await page.waitForTimeout(1000)
  await expect(page.getByRole('button', { name: 'Verwijder Ravi' })).toBeVisible()
  await page.getByRole('link', { name: '‹ Thuis' }).click()
  await expect.poll(() => pageVersion(page)).toBe('2')
})

test('the first session after installing also gets updates', async ({ page }) => {
  await page.goto(app.url)
  await installed(page, false)
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(false)
  app.deploy()
  await resume(page)
  await expect.poll(() => pageVersion(page), { timeout: 10_000 }).toBe('2')
})
