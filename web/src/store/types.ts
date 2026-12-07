// What the vault stores. Only what a Philippine prescription needs (RA 10173: data minimisation).
import { z } from 'zod'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const DoctorSchema = z.object({
  fullName: z.string(),
  /** e.g. "MD, FPPS" */
  credentials: z.string(),
  prcLicenseNo: z.string(),
  ptrNo: z.string(),
  /** S2 licence (PDEA). Empty if none. */
  s2LicenseNo: z.string(),
  clinicName: z.string(),
  clinicAddress: z.string(),
  contact: z.string(),
  /** PNG data URL of the drawn signature, or null. */
  signaturePng: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).nullable(),
  updatedAt: z.string(),
})
export type Doctor = z.infer<typeof DoctorSchema>

export const WeightEntrySchema = z.object({ date: isoDate, kg: z.number().positive() })
export type WeightEntry = z.infer<typeof WeightEntrySchema>

export const PatientSchema = z.object({
  id: z.string(),
  lastName: z.string(),
  firstName: z.string(),
  middleName: z.string(),
  birthDate: isoDate,
  sex: z.enum(['female', 'male']),
  address: z.string(),
  weights: z.array(WeightEntrySchema),
  /** Consent to keep this record on the doctor's device, and who gave it. Required to save. */
  consent: z.object({ date: isoDate, by: z.enum(['parent', 'guardian', 'patient']) }),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Patient = z.infer<typeof PatientSchema>

export const emptyDoctor = (): Doctor => ({
  fullName: '',
  credentials: 'MD',
  prcLicenseNo: '',
  ptrNo: '',
  s2LicenseNo: '',
  clinicName: '',
  clinicAddress: '',
  contact: '',
  signaturePng: null,
  updatedAt: new Date().toISOString(),
})

export const patientName = (p: Pick<Patient, 'lastName' | 'firstName' | 'middleName'>) =>
  `${p.lastName}, ${p.firstName}${p.middleName ? ` ${p.middleName.charAt(0)}.` : ''}`

export const latestWeight = (p: Patient): WeightEntry | null =>
  p.weights.length ? [...p.weights].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0] : null
