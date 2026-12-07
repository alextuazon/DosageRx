// Face ID unlock through a passkey with the WebAuthn PRF extension (Safari on iOS 18+).
// The passkey never leaves the phone's Secure Enclave / iCloud Keychain; after Face ID it
// returns a 32-byte secret (PRF output) bound to this site, which unwraps the data key.
// There is no server: the challenge is random and only the PRF secret is used.
// The passkey is tied to this web address. If the app moves to another address, Face ID must
// be set up again there; the passcode always works.

import { fromB64, randomBytes, toB64, type B64 } from './crypto'

export const passkeysAvailable = async (): Promise<boolean> =>
  typeof window !== 'undefined' &&
  !!window.PublicKeyCredential &&
  window.isSecureContext &&
  (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false))

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } }

async function getPrf(credentialId: Uint8Array<ArrayBuffer>, prfSalt: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [{ id: credentialId, type: 'public-key', transports: ['internal', 'hybrid'] }],
      userVerification: 'required',
      timeout: 60_000,
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null
  const first = (cred?.getClientExtensionResults() as PrfResults | undefined)?.prf?.results?.first
  if (!first) throw new Error('Face ID did not return a key. This phone or browser may not support it.')
  return new Uint8Array(first)
}

/** Creates a passkey and returns its id, PRF salt and PRF output. Throws if PRF is unsupported. */
export async function enrollPasskey(): Promise<{ credentialId: B64; prfSalt: B64; prfOutput: Uint8Array<ArrayBuffer> }> {
  const prfSalt = randomBytes(32)
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'DosageRx' },
      user: { id: randomBytes(16), name: 'DosageRx doctor', displayName: 'DosageRx doctor' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required' },
      timeout: 60_000,
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null
  if (!cred) throw new Error('Face ID setup was cancelled.')
  const ext = cred.getClientExtensionResults() as PrfResults
  if (!ext.prf?.enabled && !ext.prf?.results?.first) {
    throw new Error('This phone does not support Face ID unlock for web apps. Use the passcode.')
  }
  const credentialId = new Uint8Array(cred.rawId)
  // Safari may confirm PRF at creation without returning the secret: ask once more.
  const prfOutput = ext.prf?.results?.first ? new Uint8Array(ext.prf.results.first) : await getPrf(credentialId, prfSalt)
  return { credentialId: toB64(credentialId), prfSalt: toB64(prfSalt), prfOutput }
}

export const passkeyPrf = (credentialId: B64, prfSalt: B64) => getPrf(fromB64(credentialId), fromB64(prfSalt))
