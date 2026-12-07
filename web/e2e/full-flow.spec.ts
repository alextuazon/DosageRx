// The whole life of a prescription on one phone, then moving it to a "new phone":
// passcode → profile + signature → patient → dose → add to Rx → finalize → PDF → void →
// backup → erase everything → new passcode → restore → the same log, intact.
import { expect, test } from '@playwright/test'
import {
  addPreset, AMOXICILLIN, closeSheet, completeDoctorSetup, createVault, finalizeFirst, finishToReview, goTo, newPatientViaWizard, noShareSheet,
  PARACETAMOL, PASS, skipFaceIdOffer,
} from './helpers'
import { loadPdf, textYs } from './pdf'

test('prescription from first launch to restore after erase', async ({ page }, info) => {
  await noShareSheet(page)
  await createVault(page)
  await completeDoctorSetup(page)

  // Patient → paracetamol → review → finalize
  await newPatientViaWizard(page)
  await addPreset(page, PARACETAMOL)
  await expect(page.getByRole('heading', { name: /Paracetamol added/ })).toBeVisible()

  // An antibiotic goes on its own prescription automatically
  await page.getByRole('button', { name: 'Add another medicine' }).click()
  await addPreset(page, AMOXICILLIN)
  await expect(page.getByText('Antibiotics must be on their own prescription, so this one is on a separate prescription.')).toBeVisible()
  await finishToReview(page)
  await expect(page.getByRole('button', { name: 'Finalize prescription' })).toHaveCount(2)

  // Finalize the paracetamol one (first draft)
  await finalizeFirst(page, '2026-000001')
  const issued1 = page.getByRole('region', { name: 'Rx 2026-000001' })
  await expect(issued1.getByRole('article')).toContainText('Give 10 mL (240 mg) by mouth every 6 hours (max 4 doses in 24 h) for 3 days.')
  await expect(issued1.getByRole('article')).toContainText('Dispense: 120 mL')

  // Finalize the amoxicillin one
  await finalizeFirst(page, '2026-000002')
  await expect(page.getByRole('region', { name: 'Rx 2026-000002' }).getByRole('article')).toContainText('Give 6.5 mL (325 mg)')
  await expect(page.getByRole('region', { name: 'Rx 2026-000002' }).getByRole('article')).toContainText('Dispense: 137 mL')
  await goTo(page, 'Issued prescriptions')
  await expect(page.getByText(/Log intact · 2 entries/)).toBeVisible()
  await page.getByRole('button', { name: /2026-000001/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Rx 2026-000001' })

  // Share PDF (download path in a desktop browser)
  const [dl] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Share PDF' }).click()])
  expect(dl.suggestedFilename()).toBe('Rx-2026-000001.pdf')
  const pdfPath = info.outputPath('rx.pdf')
  await dl.saveAs(pdfPath)
  const pdf = await loadPdf(pdfPath)
  expect(pdf.getPageCount()).toBe(1)
  expect(pdf.getTitle()).toBe('Prescription 2026-000001')
  const page0 = pdf.getPage(0)
  const ys = textYs(page0).filter((y) => y > -1) // rotated DRAFT mark uses its own matrix
  expect(ys.length).toBeGreaterThan(10)
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(20) // the footer lines stay on the page
  expect(Math.max(...ys)).toBeLessThanOrEqual(page0.getHeight() - 20)

  // Void
  await sheet.getByRole('button', { name: 'Void this prescription…' }).click()
  await sheet.getByLabel('Reason for voiding').fill('Wrong strength chosen')
  await sheet.getByLabel('Type VOID to confirm').fill('VOID')
  await sheet.getByRole('button', { name: 'Void prescription' }).click()
  await expect(page.getByText(/Log intact · 3 entries/)).toBeVisible()
  await closeSheet(page)
  await expect(page.getByRole('listitem').filter({ hasText: '2026-000001' })).toContainText(/void/i)

  // Backup (download)
  await goTo(page, 'Settings')
  await page.getByRole('button', { name: 'Make backup' }).click()
  const bsheet = page.getByRole('dialog', { name: 'Make backup' })
  await bsheet.getByLabel('Current passcode').fill(PASS)
  const [bdl] = await Promise.all([page.waitForEvent('download'), bsheet.getByRole('button', { name: 'Make backup' }).click()])
  expect(bdl.suggestedFilename()).toMatch(/^dosagerx-backup-\d{4}-\d{2}-\d{2}\.json$/)
  const backupPath = info.outputPath('backup.json')
  await bdl.saveAs(backupPath)
  const { readFile } = await import('node:fs/promises')
  const backupText = await readFile(backupPath, 'utf8')
  expect(backupText).not.toMatch(/Santos|Calamba|Paracetamol|Amoxicillin|Test Doctor/) // encrypted, no readable patient data

  // Erase everything: nothing left in the browser's storage. (The welcome screen opens a new,
  // empty database straight away, so check it holds nothing rather than that it is absent.)
  await page.getByRole('button', { name: 'Erase everything…' }).click()
  await page.getByLabel('Type ERASE to confirm').fill('ERASE')
  await page.getByRole('button', { name: 'Erase all DosageRx data' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome to DosageRx' })).toBeVisible()
  const left = await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name ?? '')
    const counts: Record<string, number> = {}
    for (const name of names) {
      const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      for (const store of [...db.objectStoreNames]) {
        counts[`${name}/${store}`] = await new Promise<number>((res, rej) => {
          const r = db.transaction(store).objectStore(store).count(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
        })
      }
      db.close()
    }
    return { names, counts, local: localStorage.length, session: sessionStorage.length }
  })
  expect(left.names.every((n) => n === 'dosagerx')).toBe(true)
  expect(Object.values(left.counts).every((n) => n === 0)).toBe(true)
  expect([left.local, left.session]).toEqual([0, 0])

  // "New phone": a different passcode, then restore with the backup's passcode
  await page.getByLabel('New passcode').fill('second-phone-55')
  await page.getByLabel('Repeat passcode').fill('second-phone-55')
  await page.getByRole('button', { name: 'Create passcode' }).click()
  await skipFaceIdOffer(page)
  // A fresh vault asks for doctor details first; skip (the backup brings them back).
  await page.getByRole('button', { name: 'Do this later' }).click()
  await goTo(page, 'Settings')
  await page.locator('input[type="file"]').setInputFiles(backupPath)
  const rsheet = page.getByRole('dialog', { name: 'Restore backup' })
  await rsheet.getByLabel('Current passcode').fill('wrong-passcode')
  await rsheet.getByRole('button', { name: 'Replace with backup' }).click()
  await expect(rsheet.getByText('Wrong passcode for this backup.')).toBeVisible()
  await rsheet.getByLabel('Current passcode').fill(PASS)
  await rsheet.getByRole('button', { name: 'Replace with backup' }).click()
  await expect(page.getByText('Restored 1 patient and 2 prescriptions.')).toBeVisible()
  await expect(page.getByLabel('Full name')).toHaveValue('Test Doctor Yee')

  await goTo(page, 'Issued prescriptions')
  await expect(page.getByText(/Log intact · 3 entries/)).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: '2026-000001' })).toContainText(/void/i)

  // After a restore the phone opens with ITS OWN passcode (the backup's passcode was only for reading the file).
  await page.reload()
  await page.getByLabel('Passcode', { exact: true }).fill('second-phone-55')
  await page.getByLabel('Passcode', { exact: true }).press('Enter')
  await expect(page.getByRole('button', { name: 'New prescription' })).toBeVisible()
  await goTo(page, 'Issued prescriptions')
  await expect(page.getByText(/Log intact · 3 entries/)).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: '2026-000001' })).toBeVisible()
  await goTo(page, 'Patients')
  await expect(page.getByRole('button', { name: /Santos, Ana/ })).toBeVisible()
})
