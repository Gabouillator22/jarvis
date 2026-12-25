import { createHash, randomBytes } from 'node:crypto';

export const GOOGLE_SCOPES = ['gmail.readonly', 'gmail.compose', 'calendar.events', 'drive.readonly'].map((s) => `https://www.googleapis.com/auth/${s}`);

/** Connexion Google depuis la page : PKCE, `state` à usage unique, valable 10 minutes. */
export class GoogleOAuth {
  private pending = new Map<string, { verifier: string; redirect: string; expires: number }>();
  constructor(private env: NodeJS.ProcessEnv, private f: typeof fetch = fetch) {}

  start(origin: string): string {
    if (!this.env.GOOGLE_CLIENT_ID || !this.env.GOOGLE_CLIENT_SECRET) throw new Error('Enregistre d’abord l’ID et le secret client.');
    const state = randomBytes(24).toString('hex');
    const verifier = randomBytes(48).toString('base64url');
    const redirect = `${origin}/api/oauth/google/callback`;
    this.pending.set(state, { verifier, redirect, expires: Date.now() + 600_000 });
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: this.env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: GOOGLE_SCOPES.join(' '), state,
      access_type: 'offline', prompt: 'consent', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    })}`;
  }

  async finish(state: string, code: string): Promise<string> {
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p || p.expires < Date.now() || !code) throw new Error('Demande expirée, recommence depuis le menu Connexions.');
    const res = await this.f('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ code, client_id: this.env.GOOGLE_CLIENT_ID!, client_secret: this.env.GOOGLE_CLIENT_SECRET!, redirect_uri: p.redirect, grant_type: 'authorization_code', code_verifier: p.verifier }),
    });
    const body = (await res.json()) as any;
    if (!body.refresh_token) throw new Error(`Google a refusé : ${body.error_description ?? body.error ?? res.status}`);
    return body.refresh_token as string;
  }
}
