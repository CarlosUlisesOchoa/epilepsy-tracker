import bcrypt from 'bcryptjs'

/** Initial cost; measure latency/throughput on the VPS before raising it. */
export const BCRYPT_COST = 12

/**
 * Cost-12 hash of a random throwaway string. Compared against when the email is unknown so
 * login timing does not reveal whether an account exists. Must keep the same cost as above.
 */
export const DUMMY_HASH = '$2b$12$jxWB6Mil7/QaiUjeoIWvbOybM/FqBORffg9Z.zAxOi9jDQODU5Iga'

/** A fresh random salt is generated per call. */
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST)
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}
