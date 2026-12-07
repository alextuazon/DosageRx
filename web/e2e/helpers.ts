import { expect, type Page } from '@playwright/test'

export const PASS = 'e2e-passcode-91'
export const snap = async (page: Page, tag: string) => console.log(`\n=== ${tag}\n` + (await page.locator('body').ariaSnapshot()))

export async function createVault(page: Page) {
  await page.goto('/')
  await page.getByLabel('New passcode').fill(PASS)
  await page.getByLabel('Repeat passcode').fill(PASS)
  await page.getByRole('button', { name: 'Create passcode' }).click()
  await skipFaceIdOffer(page)
}

/** The Face ID offer only appears where passkeys are available (not in WebKit test builds). */
export async function skipFaceIdOffer(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Screens' })
  const notNow = page.getByRole('button', { name: 'Not now' })
  await expect(nav.or(notNow)).toBeVisible({ timeout: 20_000 })
  if (await notNow.isVisible()) await notNow.click()
  await expect(nav).toBeVisible()
}

export const tab = (page: Page, name: 'Dose' | 'Rx' | 'Patients' | 'Profile') =>
  page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name, exact: true }).click()

export async function drawSignature(page: Page) {
  const pad = page.getByRole('img', { name: 'Signature pad' })
  await pad.scrollIntoViewIfNeeded()
  const b = (await pad.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + b.height * 0.6)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + 20 + i * 18, b.y + b.height * (0.6 + (i % 2 ? -0.25 : 0.15)), { steps: 3 })
  await page.mouse.up()
}

export async function fillProfile(page: Page) {
  await tab(page, 'Profile')
  await page.getByLabel('Full name').fill('Test Doctor Yee')
  await page.getByLabel('PRC license no.').fill('0123456')
  await page.getByLabel('PTR no.').fill('PTR-777')
  await page.getByLabel('Clinic name').fill('Test Clinic')
  await page.getByLabel('Clinic address').fill('1 Test St., Quezon City')
  await page.getByLabel('Clinic contact').fill('0917 000 0000')
  await drawSignature(page)
  await page.getByRole('button', { name: 'Save profile' }).click()
}

export async function addPatient(page: Page, p = { last: 'Santos', first: 'Ana', birth: '2021-06-19', address: 'Calamba, Laguna', kg: '16.2' }) {
  await tab(page, 'Patients')
  await page.getByRole('button', { name: '+ Add patient' }).click()
  const d = page.getByRole('dialog', { name: 'New patient' })
  await d.getByLabel('Last name').fill(p.last)
  await d.getByLabel('First name').fill(p.first)
  await d.getByLabel('Birth date').fill(p.birth)
  await d.getByLabel('Address').fill(p.address)
  await d.getByLabel('Weight today').fill(p.kg)
  await d.getByRole('checkbox').check()
  await d.getByRole('button', { name: 'Save patient' }).click()
  await expect(d).toBeHidden()
}

/** Stop the share sheet so PDFs and backups take the download path (no share sheet in tests). */
export async function noShareSheet(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', { value: undefined, configurable: true })
    Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true })
  })
}

export async function openPatientInCalculator(page: Page, name = /Santos, Ana/) {
  await tab(page, 'Patients')
  await page.getByRole('button', { name }).click()
  await page.getByRole('button', { name: 'Use in dose calculator' }).click()
}

type Dose = { drug: string; indication?: string; product: RegExp; value: string; freq?: string }
export const PARACETAMOL: Dose = { drug: 'Paracetamol', product: /^120 mg\/5 mL \(24 mg\/mL\)/, value: '15', freq: 'every 6 hours (max 4 doses in 24 h)' }
export const AMOXICILLIN: Dose = { drug: 'Amoxicillin', indication: 'Usual infection', product: /^250 mg\/5 mL \(50 mg\/mL\)/, value: '20' }

/** Choose drug, indication, product, mg/kg and frequency, then acknowledge every warning. Does not confirm. */
export async function calculate(page: Page, d: Dose) {
  const main = page.getByRole('main')
  const changeDrug = main.getByRole('button', { name: 'Change', exact: true })
  if (await changeDrug.isVisible()) await changeDrug.click()
  await main.getByRole('button', { name: d.drug, exact: true }).click()
  if (d.indication) await main.getByRole('button', { name: d.indication, exact: true }).click()
  await main.getByRole('button', { name: d.product }).click()
  await main.getByRole('button', { name: d.value, exact: true }).click()
  if (d.freq) await main.getByRole('button', { name: d.freq, exact: true }).click()
  await expect(page.getByTestId('confirm')).toBeVisible()
  for (const w of await page.locator('[data-testid^="warning-"]').all()) if ((await w.getAttribute('aria-pressed')) !== 'true') await w.click()
}

export async function confirmDose(page: Page) {
  await page.getByTestId('confirm').click()
  await expect(page.getByRole('button', { name: 'Confirmed' })).toBeVisible()
}

export async function finalizeFirstDraft(page: Page, days: string, total: string) {
  await tab(page, 'Rx')
  await page.getByLabel('Days').first().fill(days)
  await page.getByLabel(/Total to dispense/).first().fill(total)
  const ack = page.getByRole('checkbox', { name: /I have read these/ }).first()
  if (await ack.isVisible()) await ack.check()
  await page.getByRole('button', { name: 'Finalize prescription' }).first().click()
  await page.getByRole('button', { name: 'Finalize', exact: true }).click()
  await expect(page.getByRole('dialog', { name: /^Rx \d{4}-\d{6}$/ })).toBeVisible()
}

export async function closeSheet(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

export async function unlock(page: Page, pass = PASS) {
  await page.getByLabel('Passcode', { exact: true }).fill(pass)
  await page.getByLabel('Passcode', { exact: true }).press('Enter')
  await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible()
}
