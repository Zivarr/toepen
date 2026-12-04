import { expect, test } from '@playwright/test'
import { login } from './helpers'
import { seed } from './seed'

test.beforeEach(() => seed({ playstyles: true }))

test('notice leads to the Speelstijlen screen and disappears once seen', async ({ page }) => {
  await login(page, 'tim', 'tim12345')
  await page.getByRole('link', { name: 'Work' }).first().click()

  const notice = page.getByRole('link', { name: 'Nieuwe speelstijlen van deze week →' })
  await expect(notice).toBeVisible()
  await notice.click()

  await expect(page.getByRole('heading', { name: 'Speelstijlen', level: 1 })).toBeVisible()
  await expect(page.getByTestId('ps-lead')).toHaveText(
    /Gijs klopt het vaakst, Anna past\s+het vaakst, en de klops van Anna slagen het best\./,
  )
  await expect(page.getByTestId('ps-sub')).toContainText('6 partijen')
  await expect(page.getByRole('img', { name: /Speelstijlkaart/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Gijs.*Aanvaller/ })).toBeVisible()

  // Never wider than the phone.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  // Labels of the dots don't overlap each other.
  const boxes = await page.locator('.ps-label').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom }
    }),
  )
  expect(boxes).toHaveLength(8)
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j]
      expect(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0, `labels ${i} and ${j} overlap`).toBe(false)
    }

  // Tap a card to unfold the rest.
  const cas = page.getByRole('button', { name: /Cas.*Wanhoopsklopper/ })
  await cas.click()
  await expect(cas.getByText('Klops op 8+')).toBeVisible()
  await expect(cas).toHaveAttribute('aria-expanded', 'true')
  await page.screenshot({ path: 'test-results/speelstijlen.png', fullPage: true })

  await page.getByRole('link', { name: '‹ Work' }).click()
  await expect(page.getByRole('heading', { name: 'Work' })).toBeVisible()
  await expect(notice).toBeHidden()

  await page.getByRole('link', { name: 'Ranglijst' }).click()
  await expect(page.getByRole('link', { name: 'Speelstijlen ›' })).toBeVisible()
})
