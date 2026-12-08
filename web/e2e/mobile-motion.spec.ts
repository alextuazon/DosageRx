import { devices, expect, test } from '@playwright/test'
import { PASS, newPatientViaWizard, skipFaceIdOffer } from './helpers'

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`prescription feedback works on touch with motion preference ${reducedMotion}`, async ({ browser, browserName, baseURL }) => {
    const device = devices[browserName === 'webkit' ? 'iPhone SE' : 'Pixel 7']
    const context = await browser.newContext({ ...device, baseURL, reducedMotion })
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
      await page.getByRole('button', { name: 'Do this later' }).tap()
      await newPatientViaWizard(page)

      const progress = page.getByRole('list', { name: 'Prescription progress' })
      await expect(progress.locator('[aria-current="step"]')).toHaveText('Medicine')
      await expect(progress.getByText('(done)', { exact: true })).toHaveCount(1)
      await page.getByLabel('Search medicines').fill('Paracetamol')
      await page.getByRole('button', { name: /^Paracetamol/ }).first().tap()
      await page.getByRole('button', { name: /^120 mg\/5 mL syrup/ }).tap()
      const dose = page.getByRole('region', { name: 'Dose' })
      await expect(dose).toContainText('Give 10 mL')
      await expect(dose.getByRole('img', { name: 'Oral syringe filled to 10 mL of 10 mL' })).toBeVisible()

      await page.getByRole('button', { name: 'Use this dose' }).tap()
      await page.getByLabel('Days', { exact: true }).fill('3')
      await page.getByRole('button', { name: 'Add to prescription' }).tap()
      await expect(page.getByRole('heading', { name: 'Paracetamol added' })).toBeVisible()
      await expect(page.locator('.wiz-added .draw-check path')).toHaveAttribute('stroke-dasharray', '1 0')

      await page.getByRole('button', { name: 'Done: see the prescription' }).tap()
      await expect(progress.locator('[aria-current="step"]')).toHaveText('Review')
      await expect(progress.getByText('(done)', { exact: true })).toHaveCount(2)
      await expect(page.getByText('Dispense', { exact: false }).filter({ hasText: '120 mL' })).toBeVisible()
    } finally {
      await context.close()
    }
  })
}
