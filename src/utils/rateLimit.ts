import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';

/** Baseline limit for all API traffic. */
export const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

/**
 * Tighter limit for credential and OTP endpoints, to slow down password guessing,
 * OTP brute force and email flooding.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts, please try again later.' },
});
