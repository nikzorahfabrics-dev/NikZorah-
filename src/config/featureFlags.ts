export interface IntegrationFeatureFlags {
  cod: boolean;
  jazzcash: boolean;
  easypaisa: boolean;
  stripe: boolean;
  raast: boolean;
  tcsCourier: boolean;
}

export type PaymentGatewayFlagKey = 'cod' | 'jazzcash' | 'easypaisa' | 'stripe' | 'raast';

function parseEnvFlag(raw: unknown, fallback: boolean): boolean {
  if (typeof raw !== 'string') return fallback;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  return fallback;
}

/**
 * Current development mode:
 * - Cash on Delivery (COD) is enabled as the primary active payment method.
 * - All external payment gateways (JazzCash, Easypaisa, Stripe, Raast) and TCS Courier API
 *   are disabled by default and require zero API credentials.
 */
export const DEFAULT_FEATURE_FLAGS: IntegrationFeatureFlags = {
  cod: parseEnvFlag(import.meta.env.VITE_ENABLE_COD, true),
  jazzcash: parseEnvFlag(import.meta.env.VITE_ENABLE_JAZZCASH, false),
  easypaisa: parseEnvFlag(import.meta.env.VITE_ENABLE_EASYPAISA, false),
  stripe: parseEnvFlag(import.meta.env.VITE_ENABLE_STRIPE, false),
  raast: parseEnvFlag(import.meta.env.VITE_ENABLE_RAAST, false),
  tcsCourier: parseEnvFlag(import.meta.env.VITE_ENABLE_TCS_COURIER, false),
};

export const DEFAULT_MANUAL_COURIER_OPTIONS: string[] = [
  'Standard Nationwide Delivery',
  'TCS Express (Manual Dispatch)',
  'Leopards Courier (Manual Dispatch)',
  'Local Rider Dispatch',
];

export function resolveFeatureFlags(
  remoteFlags?: Partial<IntegrationFeatureFlags> | null
): IntegrationFeatureFlags {
  return {
    cod: remoteFlags?.cod ?? DEFAULT_FEATURE_FLAGS.cod,
    jazzcash: remoteFlags?.jazzcash ?? DEFAULT_FEATURE_FLAGS.jazzcash,
    easypaisa: remoteFlags?.easypaisa ?? DEFAULT_FEATURE_FLAGS.easypaisa,
    stripe: remoteFlags?.stripe ?? DEFAULT_FEATURE_FLAGS.stripe,
    raast: remoteFlags?.raast ?? DEFAULT_FEATURE_FLAGS.raast,
    tcsCourier: remoteFlags?.tcsCourier ?? DEFAULT_FEATURE_FLAGS.tcsCourier,
  };
}
