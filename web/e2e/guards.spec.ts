// The safety guards that the M5–M7 report listed as not yet checked in a browser.
import { expect, test, type Page } from '@playwright/test'
import {
  addPatient, AMOXICILLIN, calculate, closeSheet, confirmDose, createVault, fillProfile, finalizeFirstDraft, noShareSheet,
  openPatientInCalculator, PARACETAMOL, PASS, tab, unlock,
} from './helpers'
import { loadPdf, textYs } from './pdf'

async function setup(page: Page) {
  await noShareSheet(page)
  await createVault(page)
  await fillProfile(page)
  await addPatient(page)
  await openPatientInCalculator(page)
}

test('an antibiotic cannot share a prescription: it goes on a separate one', async ({ page }) => {
  await setup(page)
  await calculate(page, PARACETAMOL)
  await confirmDose(page)
  await page.getByTestId('add-to-rx').click()
  await expect(page.getByText("Added to Ana's prescription")).toBeVisible()

  await calculate(page, AMOXICILLIN)
  await confirmDose(page)
  await page.getByTestId('add-to-rx').click()
  await expect(page.getByRole('alert')).toContainText(/only drug|own prescription|separate/i)
  await page.getByRole('button', { name: 'Start a separate prescription' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Added|separate/ })).toBeVisible()

  await tab(page, 'Rx')
  await expect(page.getByRole('button', { name: 'Finalize prescription' })).toHaveCount(2)
  await expect(page.getByRole('main')).toContainText('Amoxicillin')
  await expect(page.getByRole('main')).toContainText('Paracetamol')
})

test('an edited dose needs a written reason, which is not printed', async ({ page }) => {
  await setup(page)
  await calculate(page, PARACETAMOL)
  await page.getByLabel('Final amount per dose in mL').fill('9')
  await confirmDose(page)
  const add = page.getByTestId('add-to-rx')
  await expect(add).toBeDisabled()
  await page.getByLabel('Reason for this dose').fill('ab')
  await expect(add).toBeDisabled()
  await page.getByLabel('Reason for this dose').fill('Matches the 9 mL syringe mark the mother uses')
  await expect(add).toBeEnabled()
  await add.click()
  await expect(page.getByText("Added to Ana's prescription")).toBeVisible()

  await finalizeFirstDraft(page, '3', '108')
  const doc = page.getByRole('dialog', { name: 'Rx 2026-000001' }).getByRole('article')
  await expect(doc).toContainText('Give 9 mL')
  await expect(doc).not.toContainText('syringe mark the mother uses')
})

test('a weight retyped after choosing the patient blocks adding until it is saved', async ({ page }) => {
  await setup(page)
  await page.getByLabel('Weight in kg').fill('17')
  await calculate(page, PARACETAMOL)
  await confirmDose(page)
  await expect(page.getByTestId('add-to-rx')).toHaveCount(0)
  await page.getByRole('button', { name: "Save 17 kg as Ana's weight today" }).click()
  await expect(page.getByTestId('add-to-rx')).toBeVisible()
})

test('a tampered log is reported and new prescriptions are refused', async ({ page }) => {
  await setup(page)
  await calculate(page, PARACETAMOL)
  await confirmDose(page)
  await page.getByTestId('add-to-rx').click()
  await finalizeFirstDraft(page, '3', '120')
  await closeSheet(page)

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

  await tab(page, 'Rx')
  await expect(page.getByRole('alert')).toContainText('The prescription log is broken')

  // Finalizing another one is refused while the log is broken.
  await openPatientInCalculator(page)
  await calculate(page, PARACETAMOL)
  await confirmDose(page)
  await page.getByTestId('add-to-rx').click()
  await tab(page, 'Rx')
  await page.getByLabel('Days').first().fill('3')
  await page.getByLabel(/Total to dispense/).first().fill('120')
  const ack = page.getByRole('checkbox', { name: /I have read these/ }).first()
  if (await ack.isVisible()) await ack.check()
  await page.getByRole('button', { name: 'Finalize prescription' }).first().click()
  await page.getByRole('button', { name: 'Finalize', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was saved' })).toBeVisible()
  await expect(page.getByText(/2026-000002/)).toHaveCount(0)
})

test('a patient record exports as a PDF with no name in the file name', async ({ page }, info) => {
  await setup(page)
  await calculate(page, PARACETAMOL)
  await confirmDose(page)
  await page.getByTestId('add-to-rx').click()
  await finalizeFirstDraft(page, '3', '120')
  await closeSheet(page)

  await tab(page, 'Patients')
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
