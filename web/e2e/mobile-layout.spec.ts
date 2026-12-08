import { devices, expect, test, type Locator, type Page } from '@playwright/test'
import { addPreset, AMOXICILLIN, ANA, completeDoctorSetup, finalizeFirst, finishToReview, home, newPatientViaWizard, openFromHome, PARACETAMOL, PASS, skipFaceIdOffer } from './helpers'

const medicines = [
  PARACETAMOL,
  AMOXICILLIN,
  { name: 'Clarithromycin', product: /^125 mg\/5 mL granules/, days: '7' },
  { name: 'Ibuprofen', product: /^100 mg\/5 mL syrup/, days: '3' },
]

async function expectFixedPage(page: Page) {
  expect(await page.evaluate(() => {
    window.scrollTo(2000, 2000)
    const root = document.documentElement
    return {
      x: window.scrollX, y: window.scrollY,
      overflowsWidth: root.scrollWidth > root.clientWidth,
      overflowsHeight: root.scrollHeight > root.clientHeight,
    }
  })).toEqual({ x: 0, y: 0, overflowsWidth: false, overflowsHeight: false })
}

async function expectUnclipped(locator: Locator) {
  expect(await locator.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect()
    return left >= 0 && right <= document.documentElement.clientWidth
  })).toBe(true)
}

test('long prescription details stay inside a fixed phone viewport', async ({ browser, browserName, baseURL }) => {
  const device = devices[browserName === 'webkit' ? 'iPhone SE' : 'Pixel 7']
  const context = await browser.newContext({ ...device, baseURL, colorScheme: 'dark', reducedMotion: 'reduce' })
  try {
    const page = await context.newPage()
    await page.goto('/?dev')
    if (browserName === 'webkit') {
      await page.getByRole('button', { name: 'Continue in Safari anyway (testing only)' }).tap()
    }
    await page.getByLabel('New passcode').fill(PASS)
    await page.getByLabel('Repeat passcode').fill(PASS)
    await page.getByRole('button', { name: 'Create passcode' }).tap()
    await skipFaceIdOffer(page)
    await completeDoctorSetup(page)
    await newPatientViaWizard(page, { ...ANA, first: 'Alexandria Isabel', last: 'De La Cruz Santos' })

    for (const [i, medicine] of medicines.entries()) {
      if (i > 0) await page.getByRole('button', { name: 'Add another medicine' }).tap()
      await addPreset(page, medicine)
    }
    await finishToReview(page)
    await home(page)
    const drafts = page.getByRole('region', { name: 'Continue a draft' })
    await expect(drafts.getByRole('button', { name: /De La Cruz Santos.*4 medicines/ })).toBeVisible()
    await expectFixedPage(page)

    await newPatientViaWizard(page, { ...ANA, first: 'Nina', last: 'Bautista' })
    await addPreset(page, PARACETAMOL)
    await home(page)
    await expect(drafts.getByRole('button', { name: /Bautista/ })).toBeVisible()
    await expect(page.locator('.screen-content')).toHaveJSProperty('scrollTop', 0)

    await page.setViewportSize({ width: 320, height: 568 })
    await expect(page.getByText('Patient data stays on this device')).toBeInViewport({ ratio: 1 })
    await expect.poll(() => page.locator('.screen-content').evaluate((el) => ({
      x: el.scrollWidth - el.clientWidth,
      y: el.scrollHeight - el.clientHeight,
    }))).toEqual({ x: 0, y: 0 })
    await expectFixedPage(page)
    await drafts.getByRole('button', { name: 'All drafts' }).tap()
    await page.getByRole('dialog', { name: 'Draft prescriptions' }).getByRole('button', { name: /De La Cruz Santos/ }).tap()
    await expect(page.getByRole('heading', { name: 'Review prescription' })).toBeVisible()
    const viewport = page.locator('.screen-content')
    const finalize = page.getByRole('button', { name: 'Finalize prescription' })
    await finalize.scrollIntoViewIfNeeded()
    expect(await viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await expect(page.getByRole('banner')).toBeInViewport({ ratio: 1 })
    await expectFixedPage(page)
    await finalizeFirst(page)
    await home(page)

    const recent = page.getByRole('region', { name: 'Recently issued' }).getByRole('button', { name: /De La Cruz Santos.*4 medicines/ })
    await expect(recent).toBeInViewport({ ratio: 0.99 })
    await expectUnclipped(recent)
    await expectFixedPage(page)

    await page.setViewportSize({ width: 390, height: 740 })
    await expect(page.getByText('Patient data stays on this device')).toBeInViewport({ ratio: 1 })
    await expectUnclipped(recent)
    await recent.tap()
    const dialog = page.getByRole('dialog', { name: /^Rx / })
    const record = dialog.getByRole('article')
    await expect(record).toBeVisible()
    await expectUnclipped(record)
    for (const { name } of medicines) await expect(record).toContainText(name)
    await dialog.getByRole('button', { name: 'Share PDF' }).scrollIntoViewIfNeeded()
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 })
    await expectFixedPage(page)
    await dialog.getByRole('button', { name: 'Close' }).tap()

    await home(page)
    await openFromHome(page, 'Issued prescriptions')
    await expectUnclipped(page.getByRole('button', { name: /De La Cruz Santos/ }))
  } finally {
    await context.close()
  }
})
