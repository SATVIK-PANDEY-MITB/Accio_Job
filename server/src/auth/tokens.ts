import { createHash, randomBytes } from 'node:crypto';

/** Secrets are 256-bit random values. Only their SHA-256 hash reaches the database. */
export const newSecret = (prefix: string): string => `${prefix}_${randomBytes(32).toString('base64url')}`;
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
