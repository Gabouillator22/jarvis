import { z } from 'zod';
import { tool, type ConnectorFactory } from '../types.js';

/** Lecture seule, avec une clé restreinte : Jarvis ne peut ni payer ni rembourser. */
const factory: ConnectorFactory = ({ env, fetch }) => {
  const key = env.STRIPE_RESTRICTED_KEY;
  async function api(path: string): Promise<any> {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Stripe ${res.status} : ${body.error?.message ?? ''}`);
    return body;
  }
  return {
    id: 'stripe',
    label: 'Stripe',
    missing: key ? [] : ['STRIPE_RESTRICTED_KEY'],
    probe: async () => { await api('charges?limit=1'); },
    tools: [
      tool({
        name: 'stripe_payments', level: 0, untrusted: true, filler: 'Je regarde les paiements.', description: 'Paiements Stripe récents (montants dans la devise indiquée).',
        input: z.object({ days: z.number().int().min(1).max(90).default(30) }),
        run: async (a) => {
          const since = Math.floor(Date.now() / 1000) - a.days * 86_400;
          const list = await api(`charges?limit=100&created[gte]=${since}`);
          return { data: { tronque: list.has_more, paiements: list.data.map((c: any) => ({ montant: c.amount / 100, devise: c.currency, statut: c.status, rembourse: c.amount_refunded / 100, client: c.billing_details?.name, date: new Date(c.created * 1000).toISOString() })) } };
        },
      }),
    ],
  };
};
export default factory;
