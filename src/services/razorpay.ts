import { createHmac, timingSafeEqual } from 'crypto';
import Razorpay from 'razorpay';
import { requireEnv } from '../config/env';

let instance: Razorpay | undefined;

/** Created on first use so the gateway can boot without Razorpay keys. */
export function getRazorpay(): Razorpay {
  instance ??= new Razorpay({
    key_id: requireEnv('RAZORPAY_KEY_ID', 'Payments'),
    key_secret: requireEnv('RAZORPAY_KEY_SECRET', 'Payments'),
  });
  return instance;
}

export function razorpayKeyId(): string {
  return requireEnv('RAZORPAY_KEY_ID', 'Payments');
}

/**
 * Checks the signature Razorpay Checkout returns after payment:
 *   HMAC_SHA256(order_id + "|" + payment_id, key_secret) == razorpay_signature
 * This is what proves the payment really happened for this order; without it a
 * client could claim any payment succeeded.
 */
export function isValidPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
): boolean {
  if (!orderId || !paymentId || !signature) return false;
  const expected = createHmac('sha256', requireEnv('RAZORPAY_KEY_SECRET', 'Payments'))
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}
