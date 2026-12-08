import { expect, test } from '@playwright/test'
import { addPreset, completeDoctorSetup, createVault, finalizeFirst, finishToReview, home, newPatientViaWizard, PARACETAMOL } from './helpers'

test('an older weight is visible but a new measurement is entered and saved even at the same weight', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
  await createVault(page)
  await completeDoctorSetup(page)
  await newPatientViaWizard(page, { first: 'Ana', last: 'Santos', birth: '2021-06-19', address: 'Calamba, Laguna', kg: '16.125' })
  await addPreset(page, PARACETAMOL)
  await finishToReview(page)

  await page.clock.setFixedTime(new Date(2026, 11, 9, 12))
  await home(page)
  const draft = page.getByRole('region', { name: 'Continue a draft' })
  await draft.getByRole('button', { name: /Santos, Ana/ }).click()
  const addAnother = page.getByRole('button', { name: 'Add another medicine' })
  await addAnother.click()

  const weight = page.getByLabel('Weight', { exact: true })
  await expect(weight).toHaveValue('')
  await expect(page.getByText(/Last recorded.*16\.125 kg/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Review prescription' })).toBeVisible()

  await addAnother.click()
  await weight.fill('16.125')
  await weight.press('Enter')
  await expect(page.getByLabel('Search medicines')).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByText('Saved today · 16.125 kg')).toBeVisible()
})

test('a recent prescription opens its record directly and Escape closes it', async ({ page }) => {
  await createVault(page)
  await completeDoctorSetup(page)
  await newPatientViaWizard(page)
  await addPreset(page, PARACETAMOL)
  await finishToReview(page)
  await finalizeFirst(page)

  await home(page)
  await page.getByRole('region', { name: 'Recently issued' }).getByRole('button', { name: /Santos, Ana/ }).click()
  const record = page.getByRole('dialog', { name: /^Rx / })
  await expect(record.getByRole('article')).toContainText('SANTOS, Ana')
  await expect(record.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(record).toHaveCount(0)
  await expect(page.getByLabel('Search prescriptions')).toBeVisible()
})
