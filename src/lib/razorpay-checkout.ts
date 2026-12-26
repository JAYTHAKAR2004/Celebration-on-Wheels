/**
 * Dynamic, deduplicated loader for Razorpay Checkout (checkout.razorpay.com/v1/checkout.js).
 * No secrets are ever stored or read in the frontend; only the public key_id returned by the backend is used.
 */

export const RAZORPAY_CHECKOUT_SCRIPT_URL =
  'https://checkout.razorpay.com/v1/checkout.js';

export const RAZORPAY_SCRIPT_TIMEOUT_MS = 15_000;

export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayPaymentFailedEvent {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number; // integer paise
  currency: 'INR';
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
  };
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    confirm_close?: boolean;
  };
  handler: (response: RazorpaySuccessResponse) => void;
}

export interface RazorpayCheckoutInstance {
  open: () => void;
  close?: () => void;
  on: (
    event: 'payment.failed',
    handler: (event: RazorpayPaymentFailedEvent) => void
  ) => void;
}

export type RazorpayConstructor = new (
  options: RazorpayCheckoutOptions
) => RazorpayCheckoutInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

export interface RazorpayScriptDomAdapter {
  getGlobalRazorpay: () => RazorpayConstructor | undefined;
  findExistingScript: (src: string) => HTMLScriptElement | null;
  appendScript: (
    src: string,
    onLoad: () => void,
    onError: () => void
  ) => HTMLScriptElement;
  removeScript: (el: HTMLScriptElement | null) => void;
}

export interface LoadRazorpayScriptOptions {
  timeoutMs?: number;
}

function createBrowserDomAdapter(): RazorpayScriptDomAdapter {
  return {
    getGlobalRazorpay: () =>
      typeof window !== 'undefined' ? window.Razorpay : undefined,
    findExistingScript: (src: string) =>
      typeof document !== 'undefined'
        ? document.querySelector<HTMLScriptElement>(`script[src="${src}"]`)
        : null,
    appendScript: (src, onLoad, onError) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.addEventListener('load', onLoad, { once: true });
      script.addEventListener('error', onError, { once: true });
      document.head.appendChild(script);
      return script;
    },
    removeScript: (el) => {
      if (el && el.parentNode) {
        el.parentNode.removeChild(el);
      }
    },
  };
}

let inFlightLoad: Promise<RazorpayConstructor> | null = null;

/**
 * Resets internal loader state (intended for unit tests).
 */
export function resetRazorpayLoaderState(): void {
  inFlightLoad = null;
}

/**
 * Dynamically loads Razorpay Checkout script once and deduplicates concurrent calls.
 * - Resolves immediately if window.Razorpay is already available.
 * - Enforces a bounded timeout (default 15s) so stalled CDN requests cannot hang the UI.
 * - Replaces an orphaned existing script tag (whose load event may have already fired)
 *   so retries never hang indefinitely.
 * - Guards against late load/error callbacks after timeout so subsequent retries are never corrupted.
 */
export function loadRazorpayCheckoutScript(
  adapter: RazorpayScriptDomAdapter = createBrowserDomAdapter(),
  options: LoadRazorpayScriptOptions = {}
): Promise<RazorpayConstructor> {
  const existingGlobal = adapter.getGlobalRazorpay();
  if (existingGlobal) {
    return Promise.resolve(existingGlobal);
  }

  if (inFlightLoad) {
    return inFlightLoad;
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : RAZORPAY_SCRIPT_TIMEOUT_MS;

  let currentPromise: Promise<RazorpayConstructor> | null = null;

  currentPromise = new Promise<RazorpayConstructor>((resolve, reject) => {
    let settled = false;
    let appendedScript: HTMLScriptElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanupTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const clearInFlightIfCurrent = () => {
      if (inFlightLoad === currentPromise) {
        inFlightLoad = null;
      }
    };

    const failAttempt = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      clearInFlightIfCurrent();
      adapter.removeScript(appendedScript);
      reject(error);
    };

    const handleLoaded = () => {
      if (settled) return;
      const ctor = adapter.getGlobalRazorpay();
      if (ctor) {
        settled = true;
        cleanupTimer();
        clearInFlightIfCurrent();
        resolve(ctor);
      } else {
        failAttempt(
          new Error(
            'Razorpay Checkout script loaded, but window.Razorpay was unavailable.'
          )
        );
      }
    };

    const handleError = () => {
      failAttempt(
        new Error(
          'Unable to load Razorpay Checkout. Please check your internet connection and retry.'
        )
      );
    };

    // If an orphaned <script> tag already exists in the DOM without window.Razorpay and without
    // an active inFlightLoad, its load/error event may have already fired. Remove it before
    // appending a fresh tag so we never hang forever waiting for a past event.
    const existingScript = adapter.findExistingScript(
      RAZORPAY_CHECKOUT_SCRIPT_URL
    );
    if (existingScript) {
      adapter.removeScript(existingScript);
    }

    timer = setTimeout(() => {
      failAttempt(
        new Error(
          'Timed out loading Razorpay Checkout. Please check your connection and retry.'
        )
      );
    }, timeoutMs);

    appendedScript = adapter.appendScript(
      RAZORPAY_CHECKOUT_SCRIPT_URL,
      handleLoaded,
      handleError
    );
  });

  inFlightLoad = currentPromise;
  return currentPromise;
}
