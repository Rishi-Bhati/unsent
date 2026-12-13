/**
 * GET /api/senders (contract U2): the from addresses the caller may send from right now.
 *
 * The response is built from an explicit whitelist of fields. Provider records carry encrypted
 * credentials, so nothing is ever spread or copied wholesale from them.
 */
import type { Env } from './queue';
import { getActiveProviders, type ProviderRecord } from './providers';
import type { CallerIdentity } from './apiKeys';

interface SenderProvider {
  id: string | null;
  name: string;
  type: string;
  routing_policy: string;
  is_default: boolean;
  priority: number | null;
  daily_limit: number;
  daily_sent_today: number | null;
}

interface Sender {
  email: string;
  name: string | null;
  requires_provider_id: boolean;
  providers: SenderProvider[];
}

export interface SendersResponse {
  senders: Sender[];
  default_sender: string | null;
  api_key: { id: string | null; label: string; restricted: boolean };
}

function envFallbackSender(env: Env): { email: string; name: string | null } | null {
  const email = (env.SMTP_FROM_EMAIL || '').trim();
  if (!env.SMTP_HOST || !env.SMTP_USERNAME || !env.SMTP_PASSWORD || !email) return null;
  return { email: email.toLowerCase(), name: (env.SMTP_FROM_NAME || '').trim() || null };
}

export async function buildSenders(env: Env, identity: CallerIdentity | null): Promise<SendersResponse> {
  const providers = await getActiveProviders(env.DB);
  const today = new Date().toISOString().slice(0, 10);

  const groups = new Map<string, { name: string | null; providers: SenderProvider[] }>();
  const add = (email: string, name: string | null, entry: SenderProvider) => {
    const group = groups.get(email) || { name: null, providers: [] };
    if (!group.name && name) group.name = name;
    group.providers.push(entry);
    groups.set(email, group);
  };

  // getAllProviders orders by default first, then priority: that is also the order clients should try.
  for (const p of providers) {
    add(p.from_email.trim().toLowerCase(), (p.from_name || '').trim() || null, {
      id: p.id,
      name: p.name,
      type: p.type,
      routing_policy: p.routing_policy || 'priority',
      is_default: p.is_default === 1,
      priority: p.priority,
      daily_limit: p.daily_limit,
      daily_sent_today: p.last_reset_date === today ? p.daily_sent_count : 0,
    });
  }
  // The env SMTP sender can only be chosen as `from` while no D1 provider is active
  // (validateSenderAuthorization); after that it is only a silent failover path, so it is not listed.
  const fallback = providers.length === 0 ? envFallbackSender(env) : null;
  if (fallback) {
    add(fallback.email, fallback.name, {
      id: null,
      name: 'Environment SMTP',
      type: 'smtp',
      routing_policy: 'priority',
      is_default: false,
      priority: null,
      daily_limit: 0,
      daily_sent_today: null,
    });
  }

  const allowed = identity?.restricted && identity.allowedFrom
    ? identity.allowedFrom.map(a => a.toLowerCase())
    : null;
  const allowedSet = allowed ? new Set(allowed) : null;

  const senders: Sender[] = [];
  for (const [email, group] of groups) {
    if (allowedSet && !allowedSet.has(email)) continue;
    senders.push({
      email,
      name: group.name,
      requires_provider_id: group.providers.every(p => p.routing_policy === 'direct_only'),
      providers: group.providers,
    });
  }

  // The address used when `from` is omitted: what the queue would pick first.
  let defaultSender: string | null = null;
  if (allowed) {
    defaultSender = allowed.find(a => groups.has(a)) || null;
  } else {
    const firstOf = (list: ProviderRecord[]) => (list[0] ? list[0].from_email.trim().toLowerCase() : null);
    const normal = providers
      .filter(p => !p.routing_policy || p.routing_policy === 'priority')
      .sort((a, b) => (b.is_default - a.is_default) || (a.priority - b.priority) || a.id.localeCompare(b.id));
    const lastResort = providers
      .filter(p => p.routing_policy === 'last_resort')
      .sort((a, b) => (a.priority - b.priority) || a.id.localeCompare(b.id));
    defaultSender = firstOf(normal) || firstOf(lastResort) || (fallback ? fallback.email : null);
  }

  return {
    senders,
    default_sender: defaultSender,
    api_key: identity
      ? { id: identity.id, label: identity.label, restricted: identity.restricted }
      : { id: null, label: 'Dashboard session', restricted: false },
  };
}
