import { devices, expect, test } from '@playwright/test'
import { completeDoctorSetup, skipFaceIdOffer } from './helpers'

test('phone setup keeps passcode confirmation reachable at narrow widths', async ({ browser, browserName, baseURL }) => {
  const device = devices[browserName === 'webkit' ? 'iPhone SE' : 'Pixel 7']
  const context = await browser.newContext({ ...device, baseURL, reducedMotion: 'reduce' })
  try {
    const page = await context.newPage()
    await page.goto('/?dev')
    if (browserName === 'webkit') {
      await page.getByRole('button', { name: 'Continue in Safari anyway (testing only)' }).tap()
    }

    const first = page.getByLabel('New passcode')
    const repeat = page.getByLabel('Repeat passcode')
    await first.fill('fictional-demo')
    await first.press('Enter')
    await expect(repeat).toBeFocused()

    await page.setViewportSize({ width: 320, height: 360 })
    await repeat.fill('different')
    await expect(page.getByRole('status')).toHaveText('The two passcodes differ.')
    await expect(page.getByRole('button', { name: 'Create passcode' })).toBeDisabled()
    await repeat.fill('fictional-demo')
    await expect(page.getByRole('status')).toHaveText('Passcodes match.')
    const submit = page.getByRole('button', { name: 'Create passcode' })
    await submit.scrollIntoViewIfNeeded()
    await expect(submit).toBeInViewport({ ratio: 1 })
    await expect(submit).toBeEnabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await page.setViewportSize({ width: 320, height: 568 })
    await submit.tap()
    await skipFaceIdOffer(page)
    await completeDoctorSetup(page)
    const start = page.getByRole('button', { name: /New prescription/ })
    await expect(start).toBeInViewport({ ratio: 1 })
    for (const name of ['Home', 'Lock now']) {
      const target = page.getByRole('banner').getByRole('button', { name, exact: true })
      const box = await target.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(48)
      expect(box?.height).toBeGreaterThanOrEqual(48)
    }
    await start.tap()
    await expect(page.getByRole('button', { name: 'New patient' })).toBeVisible()
  } finally {
    await context.close()
  }
})
