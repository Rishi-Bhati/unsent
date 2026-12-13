/** An email address, either `"a@b.com"`, `"Name <a@b.com>"`, or `{ email, name }`. */
export type Address = string | { email: string; name?: string };

/** A file to attach. */
export interface Attachment {
  /** File name shown to the recipient, e.g. `invoice.pdf`. Defaults to `File.name` when `content` is a `File`. */
  filename?: string;
  /**
   * The file bytes. A `string` is treated as **already base64-encoded** (the API's wire format);
   * pass a `Uint8Array`/`Buffer`/`ArrayBuffer`/`Blob` and the SDK encodes it for you.
   */
  content: string | Uint8Array | ArrayBuffer | Blob;
  /** MIME type, e.g. `application/pdf`. Alias: `mimeType`. */
  contentType?: string;
  /** Alias of `contentType` (the API's field name). */
  mimeType?: string;
}

/** Per-call transport options, accepted by every method. */
export interface RequestOptions {
  /** Abort the call (and any retries). */
  signal?: AbortSignal;
  /** Per-attempt timeout in ms. Overrides the client default. */
  timeoutMs?: number;
  /** Maximum retries after the first attempt. Overrides the client default. `0` disables retries. */
  maxRetries?: number;
}

/** Queue priority: `high` is sent before `normal`, which is sent before `bulk`. Default `normal`. */
export type EmailPriority = 'high' | 'normal' | 'bulk';

/**
 * Extra message headers. Only `List-Unsubscribe`, `List-Unsubscribe-Post` and `List-Id` are allowed
 * (names are case-insensitive). Anything else is rejected before a request is made.
 */
export type EmailHeaders = Partial<Record<'List-Unsubscribe' | 'List-Unsubscribe-Post' | 'List-Id', string>> &
  Record<string, string | undefined>;

export interface SendEmailOptions extends RequestOptions {
  /**
   * Sender. Must match a provider configured in your Unsent dashboard. Omit it to use the default provider.
   * Falls back to the client's `defaultFrom`.
   */
  from?: Address;
  /** One or more recipients (max 100). */
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  /** HTML body. Provide `html`, `text`, or both. */
  html?: string;
  /** Plain-text body. If `html` is omitted, the SDK derives an HTML body from it. */
  text?: string;
  attachments?: Attachment[];
  /** One bare address that replies go to, e.g. `support@example.com`. No names, no lists. */
  replyTo?: string;
  /**
   * One-click unsubscribe and list headers: `List-Unsubscribe` (`<https://...>, <mailto:...>`),
   * `List-Unsubscribe-Post` (exactly `List-Unsubscribe=One-Click`, needs an https `List-Unsubscribe` entry) and
   * `List-Id` (text ending in `<list.example.com>`).
   */
  headers?: EmailHeaders;
  /** Queue order: `high` before `normal` before `bulk`. Default `normal`. */
  priority?: EmailPriority;
  /**
   * Up to 20 string labels stored with the email, returned on reads, filterable with `list({ metadata })` and included
   * in webhook payloads. Keys: 1-40 of `A-Za-z0-9_.-`. Values: up to 256 characters. At most 4096 bytes in total.
   */
  metadata?: Record<string, string>;
  /** Force a specific provider by its ID (see the dashboard). Falls back to the client's `defaultProviderId`. */
  providerId?: string;
  /**
   * Key that makes retries safe: the same key + same message never sends twice (remembered ~24h by default).
   * Omitted, the SDK generates a UUID per call and reuses it for automatic retries.
   * Pass your own (e.g. `order-123:receipt`) to deduplicate across processes/calls.
   * Pass `false` to disable idempotency; the SDK then never retries a send that might have been delivered.
   */
  idempotencyKey?: string | false;
}

export type EmailStatus = 'queued' | 'sending' | 'sent' | 'failed';

export interface SendEmailResult {
  /** Email ID. Use with `emails.get(id)` / `emails.wait(id)`. */
  id: number;
  /** `queued` for a new email; the current status when this was an idempotent replay. */
  status: EmailStatus;
  /** The key used for this send (yours, or the SDK-generated one). `null` if idempotency was disabled. */
  idempotencyKey: string | null;
  /** `true` when the key matched an email already queued; no new email was created. */
  idempotentReplay: boolean;
  /** Provider name the server targeted, or `Automatic Priority / Default`. */
  targetProvider: string;
  message: string;
}

export interface FailoverAttempt {
  provider: string;
  type: string;
  error: string;
  timestamp: Date;
}

export interface AttachmentInfo {
  filename: string;
  mimeType: string | null;
  /** Decoded size in bytes. */
  size: number;
}

/** An email as stored by the service. */
export interface Email {
  id: number;
  status: EmailStatus;
  to: string[];
  cc: string[] | null;
  bcc: string[] | null;
  subject: string;
  htmlBody: string;
  /** `null` when the email was sent without a plain-text alternative. */
  textBody: string | null;
  fromEmail: string | null;
  fromName: string | null;
  /** Provider ID requested at send time, if any. */
  providerId: string | null;
  /** Name of the provider that actually delivered it. */
  providerUsed: string | null;
  /** Providers that failed before this one succeeded (or all of them, if it failed). */
  failoverHistory: FailoverAttempt[];
  idempotencyKey: string | null;
  attempts: number;
  /** Last delivery error, if any. */
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  attachments: AttachmentInfo[];
  /** Reply-To address, or `null`. */
  replyTo: string | null;
  /** The extra headers that were sent (canonical names). `{}` when none. */
  headers: Record<string, string>;
  /** `normal` for emails queued without a priority and by servers that predate priorities. */
  priority: EmailPriority;
  /** Labels set at send time. `{}` when none. */
  metadata: Record<string, string>;
  /** The API key that queued the email: `root` (the environment key), `key_...`, or `null` (older or dashboard emails). */
  apiKeyId: string | null;
  /** The message id the provider returned when it accepted the email, once sent. */
  providerMessageId: string | null;
}

/** A delivery event the provider reported for an email (bounce, complaint, delivery). */
export interface EmailEvent {
  /** What happened, as stored by the service (for example `bounced`, `complained` or `delivered`). */
  type: string;
  recipient: string | null;
  reason: string | null;
  /** The provider's own event name. */
  providerEvent: string | null;
  occurredAt: Date;
  receivedAt: Date;
}

/** Full email, from `emails.get(id)`. Attachments include their base64 content. */
export interface EmailDetail extends Omit<Email, 'attachments'> {
  attachments: Array<AttachmentInfo & { content: string }>;
  /** Provider events matched to this email, oldest first as the server returns them. `[]` on servers without event tracking. */
  events: EmailEvent[];
}

export interface ListEmailsOptions extends RequestOptions {
  /** 1-200, default 100. */
  limit?: number;
  offset?: number;
  status?: EmailStatus;
  /** Matches subject, recipients, sender, provider, body and error text. */
  search?: string;
  /** Created on/after this day (UTC). `Date` or `YYYY-MM-DD`. */
  from?: Date | string;
  /** Created on/before this day (UTC). `Date` or `YYYY-MM-DD`. */
  to?: Date | string;
  sort?: 'updated_at_desc' | 'updated_at_asc' | 'created_at_desc' | 'created_at_asc' | 'attempts_desc';
  /** Only emails with this priority. */
  priority?: EmailPriority;
  /**
   * Only emails whose metadata has all of these exact (case-sensitive) values, e.g. `{ project: 'acme' }`.
   * At most 5 keys; values must be non-empty strings.
   */
  metadata?: Record<string, string>;
}

export interface ListEmailsResult {
  emails: Email[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface WaitOptions {
  /** Give up after this many ms with an `UnsentTimeoutError`. Default 60000. */
  timeoutMs?: number;
  /** First poll interval in ms; backs off up to 5s. Default 1000. */
  intervalMs?: number;
  /** Stop waiting early. */
  signal?: AbortSignal;
}

export interface QueueStatus {
  queued: number;
  sending: number;
  sent: number;
  failed: number;
  /** Queue depth per priority. Missing when the server predates priorities. */
  queuedByPriority?: { high: number; normal: number; bulk: number };
}

/** A provider that can send from a given address. */
export interface SenderProvider {
  /** `null` for the environment SMTP fallback. */
  id: string | null;
  name: string;
  /** `smtp`, `resend`, `sendgrid`, `mailgun`, `postmark`... */
  type: string;
  routingPolicy: string;
  isDefault: boolean;
  /** Failover order (1 first); `null` for the environment SMTP fallback. */
  priority: number | null;
  /** `0` means unlimited. */
  dailyLimit: number;
  /** Emails sent today (UTC); `null` when the service does not count them (environment SMTP fallback). */
  dailySentToday: number | null;
}

/** An address the API key may send from right now. */
export interface Sender {
  /** Lowercase address. */
  email: string;
  name: string | null;
  /** `true` when every provider for this address is direct-only, so a send must pass `providerId`. */
  requiresProviderId: boolean;
  providers: SenderProvider[];
}

/** Result of `unsent.senders()`. */
export interface SendersResult {
  senders: Sender[];
  /** The address used when `from` is omitted, or `null`. */
  defaultSender: string | null;
  /** The key that made the call. `null` on servers that do not report it. */
  apiKey: { id: string; label: string; restricted: boolean } | null;
}

export interface Health {
  status: string;
  runtime: string;
  d1: string;
  timestamp: Date;
  /** Server release, e.g. `1.2.1`. Absent on servers that predate the field. */
  version?: string;
  /** Contract features the server supports (`u1`…`u6`). Absent on servers that predate the field. */
  features?: Record<string, boolean>;
}

export interface UnsentOptions {
  /** Your deployment URL, e.g. `https://unsent.example.com`. Default: `UNSENT_BASE_URL` env var. */
  baseUrl?: string;
  /** The `API_KEY` of your deployment. Default: `UNSENT_API_KEY` env var. */
  apiKey?: string;
  /**
   * The `API_SECRET` of your deployment; used to HMAC-sign requests. Default: `UNSENT_API_SECRET` env var.
   * Required unless your server runs with `SECURITY_MODE=api-key-only`. Safe to pass in every mode.
   */
  apiSecret?: string;
  /** Default sender for `send()`. */
  defaultFrom?: Address;
  /** Default provider ID for `send()`. */
  defaultProviderId?: string;
  /** Per-attempt timeout in ms. Default 30000. */
  timeoutMs?: number;
  /** Retries after the first attempt for network errors, 408, 429 and 5xx. Default 3. */
  maxRetries?: number;
  /** Custom `fetch` (testing, proxies, instrumentation). Default: `globalThis.fetch`. */
  fetch?: typeof fetch;
  /**
   * The SDK refuses to run in a browser because that would expose your API secret to every visitor.
   * Set this to `true` only if you understand the risk (e.g. an internal tool).
   */
  dangerouslyAllowBrowser?: boolean;
}
