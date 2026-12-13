/** Razorpay Standard Checkout in the browser. Only the public key id ever reaches here. */

const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

export interface RazorpayCheckoutOptions {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  description: string;
  prefill: { name: string; email: string };
}

export interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', cb: (r: { error: { description?: string; reason?: string } }) => void): void;
}
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

let loading: Promise<void> | null = null;

/** Loads checkout.js once; a failed load can be retried. */
function loadScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error('Could not load Razorpay. Check your connection or ad blocker and try again.'));
    };
    document.body.appendChild(s);
  });
  return loading;
}

/**
 * Opens the payment window. Resolves with Razorpay's signed success response,
 * or null if the user closed the window. A failed attempt calls onFailed and
 * leaves the window open so the user can retry with another method.
 */
export async function openRazorpayCheckout(
  opts: RazorpayCheckoutOptions,
  { businessName, onFailed }: { businessName: string; onFailed: (message: string) => void },
): Promise<RazorpaySuccess | null> {
  await loadScript();
  const Razorpay = window.Razorpay;
  if (!Razorpay) throw new Error('Razorpay did not load.');
  return new Promise((resolve) => {
    const rzp = new Razorpay({
      key: opts.keyId,
      order_id: opts.orderId,
      amount: opts.amount,
      currency: opts.currency,
      name: businessName,
      description: opts.description,
      prefill: opts.prefill,
      theme: { color: '#6366f1' },
      handler: (response: RazorpaySuccess) => resolve(response),
      modal: { ondismiss: () => resolve(null), confirm_close: true },
    });
    rzp.on('payment.failed', (r) => onFailed(r.error.description || r.error.reason || 'Payment failed.'));
    rzp.open();
  });
}
