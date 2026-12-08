// The doctor's own medicine: added from the medicine search, used on a prescription, refused
// when it is a dangerous drug, listed and removed in Settings.
import { expect, test, type Page } from '@playwright/test'
import { completeDoctorSetup, createVault, finalizeFirst, finishToReview, goTo, home, newPatientViaWizard, noShareSheet } from './helpers'

async function fillMedicine(page: Page) {
  const sheet = page.getByRole('dialog', { name: 'Add your own medicine' })
  await sheet.getByRole('textbox', { name: 'Generic name' }).fill('Cefalexin')
  await sheet.getByRole('textbox', { name: 'Brand names (optional)' }).fill('Keflex')
  await sheet.getByRole('radiogroup', { name: 'Antibiotic or anti-infective' }).getByRole('radio', { name: 'Yes' }).click()
  await sheet.getByRole('textbox', { name: 'Strength (mg)' }).fill('250')
  await sheet.getByRole('textbox', { name: 'per mL' }).fill('5')
  await sheet.getByRole('textbox', { name: 'mg/kg per dose' }).fill('12.5')
  await sheet.getByRole('radiogroup', { name: 'How often' }).getByRole('radio', { name: '6 h' }).click()
  await sheet.getByRole('textbox', { name: 'Most per dose (mg)' }).fill('500')
  await sheet.getByRole('textbox', { name: 'Usual days (optional)' }).fill('7')
  return sheet
}

test("the doctor's own medicine can be a fixed dose that ignores weight", async ({ page }) => {
  await noShareSheet(page)
  await createVault(page)
  await completeDoctorSetup(page)
  await newPatientViaWizard(page)

  // test values only: 2.5 mg of a 5 mg per 1 mL liquid, once a day
  await page.getByRole('button', { name: 'Add your own medicine' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add your own medicine' })
  await sheet.getByRole('textbox', { name: 'Generic name' }).fill('Testamine')
  await sheet.getByRole('textbox', { name: 'Strength (mg)' }).fill('5')
  await sheet.getByRole('textbox', { name: 'per mL' }).fill('1')
  await sheet.getByRole('radiogroup', { name: 'Dose' }).getByRole('radio', { name: 'Fixed mg' }).click()
  await expect(sheet.getByRole('textbox', { name: /mg\/kg/ })).toHaveCount(0)
  await sheet.getByRole('textbox', { name: 'mg per dose' }).fill('2.5')
  await sheet.getByRole('radiogroup', { name: 'How often' }).getByRole('radio', { name: 'Daily' }).click()
  await sheet.getByLabel('This is not a dangerous drug under RA 9165').check()
  await sheet.getByRole('button', { name: 'Save medicine' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.getByLabel('Search medicines').fill('Testamine')
  await page.getByRole('button', { name: /^Testamine/ }).click()
  const dose = page.getByRole('region', { name: 'Dose' })
  await expect(dose).toContainText('Give 0.5 mL')
  await expect(dose).toContainText('once a day')
})

test("the doctor's own medicine can switch to a fixed dose from an age, picked by the child's age", async ({ page }) => {
  await noShareSheet(page)
  await createVault(page)
  await completeDoctorSetup(page)
  await newPatientViaWizard(page) // Ana, 16.2 kg, 5 years 5 months

  // test values only: 0.1 mg/kg once a day of a 1 mg per 1 mL liquid, then 2.5 mg from an age
  const add = async (name: string, fromYears: string) => {
    await page.getByRole('button', { name: 'Add your own medicine' }).click()
    const sheet = page.getByRole('dialog', { name: 'Add your own medicine' })
    await sheet.getByRole('textbox', { name: 'Generic name' }).fill(name)
    await sheet.getByRole('textbox', { name: 'Strength (mg)' }).fill('1')
    await sheet.getByRole('textbox', { name: 'per mL' }).fill('1')
    await sheet.getByRole('textbox', { name: 'mg/kg per dose' }).fill('0.1')
    await sheet.getByRole('radiogroup', { name: 'Fixed dose from an age?' }).getByRole('radio', { name: 'Yes' }).click()
    await sheet.getByRole('textbox', { name: 'From age (years)' }).fill(fromYears)
    await sheet.getByRole('textbox', { name: 'Then mg per dose' }).fill('2.5')
    await sheet.getByRole('radiogroup', { name: 'How often' }).getByRole('radio', { name: 'Daily' }).click()
    await sheet.getByLabel('This is not a dangerous drug under RA 9165').check()
    await sheet.getByRole('button', { name: 'Save medicine' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  const dose = page.getByRole('region', { name: 'Dose' })

  // fixed from 6 years: Ana is younger, so by weight (0.1 x 16.2 = 1.62 mg), with no question about which dose
  await add('Testamine', '6')
  await page.getByLabel('Search medicines').fill('Testamine')
  await page.getByRole('button', { name: /^Testamine/ }).click()
  await expect(dose).toContainText('Give 1.6 mL')
  await page.getByRole('button', { name: 'Back', exact: true }).click()

  // fixed from 5 years: Ana is older, so the fixed 2.5 mg
  await add('Testazole', '5')
  await page.getByLabel('Search medicines').fill('Testazole')
  await page.getByRole('button', { name: /^Testazole/ }).click()
  await expect(dose).toContainText('Give 2.5 mL')
  await expect(dose).toContainText('once a day')
})

test("the doctor's own medicine works like any other, and dangerous drugs are refused", async ({ page }) => {
  await noShareSheet(page)
  await createVault(page)
  await completeDoctorSetup(page)
  await newPatientViaWizard(page)

  // Add it from the medicine search; nothing is saved until every value and the RA 9165 box are set
  await page.getByRole('button', { name: 'Add your own medicine' }).click()
  const sheet = await fillMedicine(page)
  await sheet.getByRole('button', { name: 'Save medicine' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Confirm it is not a dangerous drug.')
  await sheet.getByLabel('This is not a dangerous drug under RA 9165').check()
  await sheet.getByRole('button', { name: 'Save medicine' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // It is in the search, marked as yours, and calculates: 12.5 mg/kg x 16.2 kg of 250 mg/5 mL, every 6 hours
  await page.getByLabel('Search medicines').fill('Cefalexin')
  const pick = page.getByRole('button', { name: /^Cefalexin/ })
  await expect(pick).toContainText('Your medicine · Keflex')
  await pick.click()
  await expect(page.getByRole('region', { name: 'Dose' })).toContainText(/Give 4(\.\d)? mL/)
  await expect(page.getByRole('region', { name: 'Dose' })).toContainText('every 6 hours')
  await page.getByRole('button', { name: 'Use this dose' }).click()
  await page.getByLabel('Days', { exact: true }).fill('7')
  await page.getByRole('button', { name: 'Add to prescription' }).click()
  await expect(page.getByRole('heading', { name: /Cefalexin.* added/i })).toBeVisible()
  await finishToReview(page)
  await finalizeFirst(page)
  const issued = page.getByRole('region', { name: /^Rx \d{4}-\d{6}$/ })
  await expect(issued).toContainText('Cefalexin')
  await expect(issued).toContainText('250 mg/5 mL oral liquid')
  await expect(issued).toContainText(/valid until/) // an antibiotic: valid 7 days

  // A dangerous drug is refused by name
  await home(page)
  await goTo(page, 'Settings')
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Your medicines' }) })
  await expect(card).toContainText('Cefalexin')
  await card.getByRole('button', { name: 'Add' }).click()
  const again = await fillMedicine(page)
  await again.getByRole('textbox', { name: 'Generic name' }).fill('Diazepam')
  await again.getByLabel('This is not a dangerous drug under RA 9165').check()
  await again.getByRole('button', { name: 'Save medicine' }).click()
  await expect(again.getByRole('alert')).toContainText('Diazepam is a dangerous drug (RA 9165) and cannot be e-prescribed.')
  await again.getByRole('button', { name: 'Close' }).click()

  // Removed from the list; the issued prescription keeps it
  await card.getByRole('button', { name: 'Remove Cefalexin' }).click()
  await card.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(card).not.toContainText('Cefalexin')
  await home(page)
  await goTo(page, 'Issued prescriptions')
  await expect(page.getByRole('main')).toContainText('Cefalexin')
})
