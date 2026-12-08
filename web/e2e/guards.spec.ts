// The safety guards that the M5–M7 report listed as not yet checked in a browser.
// (Wizard redesign, 2026-12-08: one question per screen; no override reason; antibiotics share the one prescription.)
import { expect, test, type Page } from '@playwright/test'
import {
  addPreset, AMOXICILLIN, completeDoctorSetup, createVault, finalizeFirst, finishToReview, goTo, home, newPatientViaWizard,
  noShareSheet, PARACETAMOL, PASS, savedPatientViaWizard, unlock,
} from './helpers'
import { loadPdf, textYs } from './pdf'

/** Vault + doctor + new patient Ana (16.2 kg), ready on the medicine screen. */
async function setup(page: Page) {
  await noShareSheet(page)
  await createVault(page)
  await completeDoctorSetup(page)
  await newPatientViaWizard(page)
}

test('all medicines for one patient, antibiotics included, go on one prescription; the same drug twice is refused', async ({ page }) => {
  await setup(page)
  await addPreset(page, PARACETAMOL)
  await page.getByRole('button', { name: 'Add another medicine' }).click()
  await addPreset(page, AMOXICILLIN)
  await finishToReview(page)
  await expect(page.getByRole('button', { name: 'Finalize prescription' })).toHaveCount(1)
  await expect(page.getByRole('main')).toContainText('Amoxicillin')
  await expect(page.getByRole('main')).toContainText('Paracetamol')
  await page.getByRole('button', { name: '+ Add another medicine' }).click()
  await page.getByLabel('Search medicines').fill('Paracetamol')
  await page.getByRole('button', { name: /^Paracetamol/ }).first().click()
  await page.getByRole('button', { name: PARACETAMOL.product }).click()
  await page.getByRole('button', { name: 'Use this dose' }).click()
  await page.getByLabel('Days', { exact: true }).fill('3')
  await page.getByRole('button', { name: 'Add to prescription' }).click()
  await expect(page.getByText(/Paracetamol is already on this prescription/)).toBeVisible()
})

test("the weight screen saves today's weight, so a retyped weight is the recorded weight", async ({ page }) => {
  // The old "retyped weight blocks adding until saved" guard cannot be reached through the UI any more:
  // the wizard's weight screen saves a changed weight for today before the medicine screens.
  // This checks that replacement behaviour: retype 17 kg for a saved patient, and it is recorded and used.
  await setup(page)
  await home(page)
  await savedPatientViaWizard(page, 'Santos', '17')
  await addPreset(page, PARACETAMOL)
  await expect(page.getByRole('heading', { name: /Paracetamol added/ })).toBeVisible()
  await finishToReview(page)
  await finalizeFirst(page, '2026-000001')
  await expect(page.getByRole('region', { name: 'Rx 2026-000001' }).getByRole('article')).toContainText('17 kg')
  await goTo(page, 'Patients')
  await page.getByRole('button', { name: /Santos, Ana/ }).click()
  await expect(page.getByRole('dialog', { name: 'Patient' })).toContainText('17')
})

test('a tampered log is reported and new prescriptions are refused', async ({ page }) => {
  await setup(page)
  await addPreset(page, PARACETAMOL)
  await finishToReview(page)
  await finalizeFirst(page, '2026-000001')

  // Someone removes the log entry directly from the phone's storage.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('dosagerx'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    await new Promise<void>((res, rej) => {
      const t = db.transaction('records', 'readwrite')
      t.objectStore('records').delete('log:000000001')
      t.oncomplete = () => res()
      t.onerror = () => rej(t.error)
    })
    db.close()
  })
  await page.reload()
  await page.getByLabel('Passcode', { exact: true }).fill('not-the-passcode')
  await page.getByLabel('Passcode', { exact: true }).press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await unlock(page, PASS)

  await goTo(page, 'Issued prescriptions')
  await expect(page.getByRole('alert')).toContainText('The prescription log is broken')

  // Finalizing another one is refused while the log is broken.
  await home(page)
  await savedPatientViaWizard(page, 'Santos')
  await addPreset(page, PARACETAMOL)
  await finishToReview(page)
  await page.getByRole('button', { name: 'Finalize prescription' }).first().click()
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was saved' })).toBeVisible()
  await expect(page.getByText(/2026-000002/)).toHaveCount(0)
})

test('a patient record exports as a PDF with no name in the file name', async ({ page }, info) => {
  await setup(page)
  await addPreset(page, PARACETAMOL)
  await finishToReview(page)
  await finalizeFirst(page, '2026-000001')

  await goTo(page, 'Patients')
  await page.getByRole('button', { name: /Santos, Ana/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Patient' })
  await expect(sheet).toContainText('2026-000001')
  const [dl] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Export record (PDF)' }).click()])
  expect(dl.suggestedFilename()).toMatch(/^Patient-record-\d{4}-\d{2}-\d{2}\.pdf$/)
  const path = info.outputPath('patient.pdf')
  await dl.saveAs(path)
  const pdf = await loadPdf(path)
  expect(pdf.getTitle()).toBe('Patient record')
  expect(pdf.getPageCount()).toBe(1)
  const p0 = pdf.getPage(0)
  const ys = textYs(p0)
  expect(ys.length).toBeGreaterThan(10)
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(20)
  expect(Math.max(...ys)).toBeLessThanOrEqual(p0.getHeight() - 20)
})
