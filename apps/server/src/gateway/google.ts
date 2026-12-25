/** Jeton d'accès Google à partir du jeton d'actualisation (un seul client OAuth pour Agenda et Gmail). */
export function googleClient(env: NodeJS.ProcessEnv, f: typeof fetch) {
  const vars = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN'];
  const missing = vars.filter((v) => !env[v]);
  let cache: { token: string; expires: number } | undefined;
  async function access() {
    if (cache && cache.expires > Date.now() + 60_000) return cache.token;
    const res = await f('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, refresh_token: env.GOOGLE_REFRESH_TOKEN!, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as any;
    if (!res.ok) throw new Error(`OAuth Google : ${body.error_description ?? body.error ?? res.status}`);
    cache = { token: body.access_token, expires: Date.now() + body.expires_in * 1000 };
    return cache.token;
  }
  async function api(url: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
    const res = await f(url, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${await access()}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 204) return {};
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Google ${res.status} : ${body.error?.message ?? ''}`);
    return body;
  }
  async function text(url: string): Promise<string> {
    const res = await f(url, { headers: { authorization: `Bearer ${await access()}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Google ${res.status}`);
    return res.text();
  }
  return { missing, api, text };
}
