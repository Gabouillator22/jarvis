import { z } from 'zod';
import { tool, type ConnectorFactory } from '../types.js';

const factory: ConnectorFactory = ({ env, fetch }) => {
  const token = env.NOTION_TOKEN;
  async function api(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
    const res = await fetch(`https://api.notion.com/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${token}`, 'notion-version': '2022-06-28', 'content-type': 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Notion ${res.status} : ${body.message ?? ''}`);
    return body;
  }
  const rich = (content: string) => [{ type: 'text', text: { content } }];
  const titleOf = (page: any) => (Object.values(page.properties ?? {}) as any[]).find((p) => p.type === 'title')?.title?.map((t: any) => t.plain_text).join('') ?? page.title?.map((t: any) => t.plain_text).join('') ?? 'Sans titre';

  return {
    id: 'notion',
    label: 'Notion',
    missing: token ? [] : ['NOTION_TOKEN'],
    probe: async () => { await api('users/me'); },
    tools: [
      tool({
        name: 'notion_search', level: 0, filler: 'Je cherche dans Notion.', description: 'Chercher des pages partagées avec Jarvis.',
        input: z.object({ query: z.string().max(200) }),
        run: async (a) => ({ data: (await api('search', { method: 'POST', body: { query: a.query, page_size: 8 } })).results.map((p: any) => ({ id: p.id, titre: titleOf(p), url: p.url, modifie: p.last_edited_time })) }),
      }),
      tool({
        name: 'notion_read', level: 0, description: 'Lire le texte d’une page Notion.',
        input: z.object({ pageId: z.string().regex(/^[0-9a-f-]{32,36}$/i) }),
        run: async (a) => ({ data: (await api(`blocks/${a.pageId}/children?page_size=100`)).results.map((b: any) => b[b.type]?.rich_text?.map((t: any) => t.plain_text).join('') ?? '').filter(Boolean).join('\n').slice(0, 8000) }),
      }),
      tool({
        name: 'notion_create_page', level: 1, filler: 'Je crée la page.', description: 'Créer une page sous une page partagée.',
        input: z.object({ parentPageId: z.string().regex(/^[0-9a-f-]{32,36}$/i), title: z.string().min(1).max(200), content: z.string().max(10_000).default('') }),
        title: (a) => `Page Notion : ${a.title}`,
        run: async (a) => {
          const children = a.content.split('\n').filter(Boolean).slice(0, 90).map((line) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: rich(line.slice(0, 2000)) } }));
          const page = await api('pages', { method: 'POST', body: { parent: { page_id: a.parentPageId }, properties: { title: { title: rich(a.title) } }, children } });
          return { data: { id: page.id, url: page.url }, undo: { id: page.id } };
        },
        undo: async ({ id }) => { await api(`pages/${id}`, { method: 'PATCH', body: { archived: true } }); },
      }),
    ],
  };
};
export default factory;
