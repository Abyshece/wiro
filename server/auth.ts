import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify<string, Buffer, number, Buffer>(scrypt)

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`
}

export async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':').map((s) => Buffer.from(s, 'hex'))
  return timingSafeEqual(await derive(password, salt, 32), hash)
}

/** Twenty characters that are hard to mix up, in groups of five. */
export const newRecoveryCode = () => [...randomBytes(20)].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('').replace(/.{5}(?=.)/g, '$&-')
/** The code is long and random, so unlike a password it needs no slow hash. */
export const hashRecoveryCode = (code: string) => hashToken(code.toUpperCase().replace(/[^A-Z0-9]/g, ''))

export const newToken = () => randomBytes(32).toString('base64url')
/** Only the hash is stored, so a leaked database does not leak live sessions. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Token buckets: `burst` actions at once, then `perSecond` sustained. */
export function limiter(perSecond: number, burst: number) {
  const buckets = new Map<string | number, { left: number; at: number }>()
  setInterval(() => {
    const now = Date.now()
    for (const [k, b] of buckets) if (b.left + ((now - b.at) / 1000) * perSecond >= burst) buckets.delete(k)
  }, 60_000).unref()
  return (key: string | number) => {
    const now = Date.now()
    const b = buckets.get(key) ?? { left: burst, at: now }
    b.left = Math.min(burst, b.left + ((now - b.at) / 1000) * perSecond)
    b.at = now
    buckets.set(key, b)
    if (b.left < 1) return false
    b.left--
    return true
  }
}
