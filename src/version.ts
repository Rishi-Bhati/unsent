/** Server version reported by GET /api/health. Keep in sync with package.json (test/server/smoke.test.mjs checks it). */
export const SERVER_VERSION = '1.2.1';

/**
 * Features this server supports, reported by GET /api/health so clients (for example Bydel's adapter) can detect
 * older servers without a test send. Ids match CONTRACT/README: u1 reply_to + allowlisted headers, u2 GET /api/senders,
 * u3 priority, u4 signed webhooks + provider events, u5 metadata, u6 several API keys.
 */
export const SERVER_FEATURES = { u1: true, u2: true, u3: true, u4: true, u5: true, u6: true } as const;
