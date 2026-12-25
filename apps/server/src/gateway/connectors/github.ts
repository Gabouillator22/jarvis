import { z } from 'zod';
import { tool, type ConnectorFactory } from '../types.js';

const repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'proprietaire/depot');

const factory: ConnectorFactory = ({ env, fetch }) => {
  const token = env.GITHUB_TOKEN;
  async function api(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
    const res = await fetch(`https://api.github.com/${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'jarvis', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`GitHub ${res.status} : ${body.message ?? ''}`);
    return body;
  }
  const item = (i: any) => ({ id: i.id, depot: i.repository_url?.split('/repos/')[1], numero: i.number, titre: i.title, type: i.pull_request ? 'pull request' : 'issue', auteur: i.user?.login, etat: i.state, modifie: i.updated_at, url: i.html_url });

  return {
    id: 'github',
    label: 'GitHub',
    missing: token ? [] : ['GITHUB_TOKEN'],
    probe: async () => { await api('user'); },
    tools: [
      tool({
        name: 'github_search', level: 0, untrusted: true, filler: 'Je regarde GitHub.',
        description: 'Issues et pull requests (syntaxe de recherche GitHub).',
        input: z.object({ query: z.string().max(300).default('involves:@me is:open'), max: z.number().int().min(1).max(30).default(10) }),
        run: async (a) => ({ data: (await api(`search/issues?${new URLSearchParams({ q: a.query, per_page: String(a.max), sort: 'updated', advanced_search: 'true' })}`)).items.map(item) }),
      }),
      tool({
        name: 'github_read', level: 0, untrusted: true, description: 'Lire une issue ou une pull request et ses derniers commentaires.',
        input: z.object({ repo, number: z.number().int().positive() }),
        run: async (a) => {
          const [issue, comments] = await Promise.all([api(`repos/${a.repo}/issues/${a.number}`), api(`repos/${a.repo}/issues/${a.number}/comments?per_page=20`)]);
          return { data: { ...item(issue), texte: issue.body?.slice(0, 4000), commentaires: comments.map((c: any) => ({ de: c.user?.login, texte: c.body?.slice(0, 1500) })) } };
        },
      }),
      tool({
        name: 'github_create_issue', level: 2, description: 'Proposer la création d’une issue. Visible par d’autres : Gabriel valide.',
        input: z.object({ repo, title: z.string().min(1).max(200), body: z.string().max(10_000).default('') }),
        title: (a) => `Issue dans ${a.repo} : ${a.title}`,
        run: async (a) => ({ data: item(await api(`repos/${a.repo}/issues`, { method: 'POST', body: { title: a.title, body: a.body } })) }),
      }),
    ],
  };
};
export default factory;
