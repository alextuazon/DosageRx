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
  const nav = page.getByRole('heading', { name: 'What is your name?' }).or(page.getByRole('button', { name: 'New prescription' }))
  const notNow = page.getByRole('button', { name: 'Not now' })
  await expect(nav.or(notNow)).toBeVisible({ timeout: 20_000 })
  if (await notNow.isVisible()) await notNow.click()
  await expect(nav).toBeVisible()
}

export async function drawSignature(page: Page) {
  const pad = page.getByRole('img', { name: 'Signature pad' })
  await pad.scrollIntoViewIfNeeded()
  const b = (await pad.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + b.height * 0.6)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + 20 + i * 18, b.y + b.height * (0.6 + (i % 2 ? -0.25 : 0.15)), { steps: 3 })
  await page.mouse.up()
}

/** Doctor setup after the vault is created: name → license → clinic → signature. */
export async function completeDoctorSetup(page: Page) {
  const next = () => page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByLabel('Full name').fill('Test Doctor Yee')
  await next()
  await page.getByLabel('PRC license no.').fill('0123456')
  await page.getByLabel('PTR no.').fill('PTR-777')
  await next()
  await page.getByLabel('Clinic name').fill('Test Clinic')
  await page.getByLabel('Clinic address').fill('1 Test St., Quezon City')
  await page.getByLabel('Clinic contact').fill('0917 000 0000')
  await next()
  await drawSignature(page)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'New prescription' })).toBeVisible()
}

export const home = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Home', exact: true }).click()
export const openFromHome = (page: Page, link: 'Patients' | 'Issued prescriptions' | 'Settings') =>
  page.getByRole('navigation', { name: 'Menu' }).getByRole('button', { name: new RegExp(`^${link}\\b`) }).click()
/** Go to Home, then to one of its links. */
export async function goTo(page: Page, link: 'Patients' | 'Issued prescriptions' | 'Settings') {
  await home(page)
  await openFromHome(page, link)
}

export type NewPatient = { last: string; first: string; birth: string; address: string; kg: string }
export const ANA: NewPatient = { last: 'Santos', first: 'Ana', birth: '2021-06-19', address: 'Calamba, Laguna', kg: '16.2' }

/** Home → New prescription → add a new patient through the questions, ending on the medicine screen. */
export async function newPatientViaWizard(page: Page, p: NewPatient = ANA) {
  const next = () => page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('button', { name: 'New prescription' }).click()
  await page.getByRole('button', { name: 'New patient' }).click()
  await page.getByLabel('First name').fill(p.first)
  await page.getByLabel('Last name').fill(p.last)
  await next()
  await page.getByLabel('Birth date').fill(p.birth)
  await next()
  await page.getByRole('button', { name: 'Girl' }).click()
  await page.getByLabel('Address').fill(p.address)
  await next()
  await page.getByRole('button', { name: 'The parent' }).click()
  await enterWeight(page, p.kg)
}

/** Start a prescription for an already saved patient (searched by name), ending on the medicine screen. */
export async function savedPatientViaWizard(page: Page, search = 'Santos', kg?: string) {
  await page.getByRole('button', { name: 'New prescription' }).click()
  await page.getByLabel('Search patients').fill(search)
  await page.getByRole('button', { name: new RegExp(search) }).first().click()
  await enterWeight(page, kg)
}

export async function enterWeight(page: Page, kg?: string) {
  await expect(page.getByRole('heading', { name: /weigh today/ })).toBeVisible()
  if (kg) await page.getByLabel('Weight', { exact: true }).fill(kg)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByLabel('Search medicines')).toBeVisible()
}

/** Medicine screen → search, indication, product, accept the pre-filled dose, days → added. */
export async function addMedicine(page: Page, name: string, o: { indication?: string; product?: RegExp; days: string }) {
  await page.getByLabel('Search medicines').fill(name)
  await page.getByRole('button', { name: new RegExp('^' + name) }).first().click()
  if (o.indication) await page.getByRole('button', { name: o.indication, exact: true }).click()
  if (o.product) await page.getByRole('button', { name: o.product }).click()
  await page.getByRole('button', { name: 'Use this dose' }).click()
  await page.getByLabel('Days', { exact: true }).fill(o.days)
  await page.getByRole('button', { name: 'Add to prescription' }).click()
  await expect(page.getByRole('heading', { name: new RegExp(name + '.* added', 'i') })).toBeVisible()
}

export const PARACETAMOL = { name: 'Paracetamol', product: /^120 mg\/5 mL syrup/, days: '3' }
export const AMOXICILLIN = { name: 'Amoxicillin', indication: 'Usual infection', product: /^250 mg\/5 mL granules/, days: '7' }
export const addPreset = (page: Page, d: { name: string; indication?: string; product?: RegExp; days: string }) =>
  addMedicine(page, d.name, d)

export async function finishToReview(page: Page) {
  await page.getByRole('button', { name: 'Done: see the prescription' }).click()
  await expect(page.getByRole('button', { name: 'Finalize prescription' }).first()).toBeVisible()
}

/** Finalize the first draft on the review screen; waits for its issued view (any serial, or the given one). */
export async function finalizeFirst(page: Page, serial?: string) {
  await page.getByRole('button', { name: 'Finalize prescription' }).first().click()
  await expect(page.getByRole('region', { name: serial ? `Rx ${serial}` : /^Rx \d{4}-\d{6}$/ })).toBeVisible()
}

/** Stop the share sheet so PDFs and backups take the download path (no share sheet in tests). */
export async function noShareSheet(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', { value: undefined, configurable: true })
    Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true })
  })
}

export async function unlock(page: Page, pass = PASS) {
  await page.getByLabel('Passcode', { exact: true }).fill(pass)
  await page.getByLabel('Passcode', { exact: true }).press('Enter')
  await expect(page.getByRole('button', { name: 'New prescription' })).toBeVisible()
}

export async function closeSheet(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
