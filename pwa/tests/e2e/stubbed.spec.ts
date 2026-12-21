import { expect, test } from '@playwright/test'
import { loggedIn, putKv, serveApp, type Api } from './stub'

let close = () => {}
test.afterEach(() => close())

async function open(api: Api) {
  const app = await serveApp(api)
  close = app.close
  return app
}

test('double-tapping Starten starts one season', async ({ page }) => {
  let posts = 0
  const state = () => ({
    first_season_name: null,
    seasons: Array.from({ length: posts }, (_, i) => ({ id: i + 1, name: null, starts_at: `2026-12-0${i + 1}T12:00:00+00:00` })),
  })
  const app = await open((method, p) => {
    if (p === '/admin/groups/5/seasons' && method === 'POST') {
      posts++
      return { status: 201, body: state(), delayMs: 500 }
    }
    if (p === '/admin/groups') return { body: { groups: [{ id: 5, name: 'Werk', creator: 'tim', members: [], game_count: 0, ...state() }] } }
    if (p === '/admin/users') return { body: { users: [] } }
  })
  await page.goto(app.url)
  await putKv(page, loggedIn(true))
  await page.goto(`${app.url}#/admin/groups`)
  await page.reload()
  await page.getByRole('button', { name: 'Seizoenen' }).click()
  await page.getByRole('button', { name: 'Nieuw seizoen starten' }).click()
  const start = page.getByRole('button', { name: 'Starten' })
  await start.dblclick()
  await expect(page.getByTestId('admin-seasons').getByRole('listitem')).toHaveCount(2)
  await page.waitForTimeout(700)
  expect(posts).toBe(1)
})

test('Revanche after the group was approved mid-game stays in the server group', async ({ page }) => {
  let approved = false
  const uploads: { group_id: number }[] = []
  const app = await open((method, p, body) => {
    if (p === '/sync-requests' && method === 'POST') {
      return { status: 201, body: { request: { id: 9, status: 'pending' } } }
    }
    if (p === '/sync-requests/mine') {
      return { body: { requests: [{ id: 9, status: approved ? 'approved' : 'pending', resolved_group_id: approved ? 5 : null, reject_reason: null }] } }
    }
    if (p === '/games') {
      uploads.push(body as { group_id: number })
      return { status: 201, body: { game: {} } }
    }
    if (p === '/groups') {
      const g = { id: 5, name: 'Thuis', creator: 'tim', max_penalty_points: 1, players: [], games: [], first_season_name: null, seasons: [] }
      return { body: { groups: approved ? [g] : [] } }
    }
  })
  await page.goto(app.url)
  await putKv(page, loggedIn())
  await page.goto(`${app.url}#/`)
  await page.reload()
  await page.getByRole('button', { name: 'Nieuwe groep' }).click()
  await page.getByLabel('Naam').fill('Thuis')
  await page.getByRole('button', { name: 'Aanmaken' }).click()
  await page.getByLabel('Synchroniseren met server').click()
  await page.getByRole('button', { name: 'Aanvragen' }).click()
  await expect(page.getByText('Wacht op goedkeuring')).toBeVisible()
  await page.getByRole('link', { name: /Thuis/ }).click()
  await page.getByRole('link', { name: 'Nieuw spel' }).click()
  await page.getByLabel('Maximum aantal strafpunten').fill('1')
  for (const p of ['Ravi', 'Kees']) {
    await page.getByPlaceholder('Naam').fill(p)
    await page.getByRole('button', { name: 'Speler toevoegen' }).click()
    await expect(page.getByRole('button', { name: `Verwijder ${p}` })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Start spel' }).click()
  approved = true
  const lose = page.locator('[data-player="Ravi"]').getByRole('button', { name: 'Strafpunt' })
  await lose.click()
  await expect.poll(() => uploads.length).toBe(1)
  await expect(page.getByRole('link', { name: 'Naar groep' })).toHaveAttribute('href', '#/g/server:5')

  await page.getByRole('button', { name: 'Revanche' }).click()
  await lose.click()
  await expect.poll(() => uploads.length).toBe(2)
  expect(uploads.map((u) => u.group_id)).toEqual([5, 5])
  await page.getByRole('link', { name: 'Terug naar start' }).click()
  await expect(page.getByRole('link', { name: /Thuis/ })).toBeVisible()
  await expect(page.getByText('Herstelde groep')).toHaveCount(0)
})
