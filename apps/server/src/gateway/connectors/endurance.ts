import { z } from 'zod';
import { tool, type ConnectorFactory } from '../types.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'AAAA-MM-JJ');
const fields = {
  title: z.string().min(1).max(200).optional(),
  status: z.string().max(40).optional(),
  priority: z.string().max(40).optional(),
  project_id: z.string().nullable().optional(),
  planned: date.nullable().optional(),
  due: date.nullable().optional(),
  notes: z.string().max(5000).optional(),
};
const columns: Record<string, string> = { title: 'title', status: 'status', priority: 'priority', project_id: 'projectId', planned: 'planned', due: 'due', notes: 'notes' };

const factory: ConnectorFactory = ({ env, fetch }) => {
  const url = env.ENDURANCE_MCP_URL || 'https://endurance-os-gabriel.onrender.com/api/mcp';
  const token = env.ENDURANCE_MCP_TOKEN;
  async function call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(`Endurance HTTP ${res.status}`);
    const body = (await res.json()) as any;
    const text = body.result?.content?.[0]?.text;
    if (body.error || body.result?.isError || text === undefined) throw new Error(body.error?.message ?? text ?? 'réponse vide');
    return JSON.parse(text);
  }
  const read = (name: string, description: string, input: z.ZodType<any>, filler: string) =>
    tool({ name: `endurance_${name}`, description, level: 0, input, filler, run: async (args: Record<string, unknown>) => ({ data: await call(name, args) }) });

  return {
    id: 'endurance',
    label: 'Endurance',
    missing: token ? [] : ['ENDURANCE_MCP_TOKEN'],
    probe: async () => { await call('list_goals'); },
    tools: [
      read('get_week', 'Semaine de Gabriel : tâches, risques projets, objectifs, relances commerciales, événements. Source de vérité du travail.', z.object({ week_start: date.optional() }), 'Je regarde ta semaine.'),
      read('list_tasks', 'Chercher des tâches.', z.object({ status: z.string().optional(), project_id: z.string().optional(), q: z.string().optional(), planned_from: date.optional(), planned_to: date.optional(), limit: z.number().int().min(1).max(200).optional() }), 'Je regarde tes tâches.'),
      read('list_projects', 'Projets avec santé et échéances.', z.object({ status: z.string().optional() }), 'Je regarde tes projets.'),
      read('list_goals', 'Objectifs chiffrés et rythme nécessaire (argent en USD).', z.object({}), 'Je regarde tes objectifs.'),
      tool({
        name: 'endurance_create_task', description: 'Créer une tâche dans Endurance.', level: 1,
        input: z.object({ ...fields, title: z.string().min(1).max(200) }), filler: 'Je note la tâche.',
        title: (a) => `Tâche : ${a.title}`,
        run: async (a) => { const task = await call('create_task', a); return { data: task, undo: { id: task.id } }; },
        // Endurance n'a pas de suppression : annuler = passer la tâche en « Cancelled ».
        undo: async ({ id }) => { await call('update_task', { task_id: id, status: 'Cancelled' }); },
      }),
      tool({
        name: 'endurance_update_task', description: 'Modifier une tâche existante.', level: 1,
        input: z.object({ task_id: z.string().min(1), ...fields }), filler: 'Je mets la tâche à jour.',
        title: (a) => `Mise à jour de tâche${a.title ? ` : ${a.title}` : ''}`,
        run: async (a) => {
          const before = ((await call('list_tasks', { limit: 200 })) as any[]).find((t) => t.id === a.task_id);
          const task = await call('update_task', a);
          const previous = before && Object.fromEntries(Object.keys(a).filter((k) => columns[k]).map((k) => [k, before[columns[k]!] ?? null]));
          return { data: task, undo: previous ? { task_id: a.task_id, ...previous } : undefined };
        },
        undo: async (previous) => { await call('update_task', previous); },
      }),
      tool({
        name: 'endurance_log_activity', description: 'Journaliser une activité chiffrée sur un objectif (ex. 5 messages envoyés).', level: 1,
        input: z.object({ goal_id: z.string().min(1), amount: z.number().positive(), note: z.string().max(500).optional(), currency: z.enum(['USD', 'EUR']).optional() }),
        title: (a) => `Activité : +${a.amount}${a.note ? ` (${a.note})` : ''}`,
        run: async (a) => ({ data: await call('log_goal_activity', a) }),
      }),
    ],
  };
};
export default factory;
