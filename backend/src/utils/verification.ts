import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { ENV } from '../config/env';

export const hashVerificationValue = (value: string): string =>
  createHmac('sha256', ENV.VERIFICATION_CODE_SECRET).update(value).digest('hex');

export const generateVerificationCode = (): string => randomInt(100000, 1000000).toString();

export const generateOpaqueVerificationToken = (): string => randomBytes(32).toString('base64url');

export const matchesVerificationHash = (stored: string | undefined, submitted: string): boolean => {
  if (!stored || !/^[a-f0-9]{64}$/i.test(stored)) return false;
  return timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(submitted, 'hex'));
};
