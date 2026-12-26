import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Config } from '../config.js';

/** Les seuls outils ChatGPT que Jarvis peut appeler. Tout le reste est refusé ici, avant Codex. */
export const APP_TOOLS = new Set([
  'gmail.search_emails', 'gmail.read_email_thread', 'gmail.create_draft', 'gmail.send_email',
  'google_calendar.search', 'google_calendar.create_event',
  'google_drive.search', 'google_drive.fetch',
  'github.search_issues', 'github.create_issue',
  'notion.search', 'notion.fetch',
  'slack.slack_search_public_and_private', 'slack.slack_send_message',
]);
const OFF = ['shell_tool', 'unified_exec', 'plugins', 'multi_agent', 'computer_use', 'browser_use', 'browser_use_external', 'in_app_browser', 'image_generation', 'goals', 'hooks'];

export interface Apps {
  /** Outils réellement branchés sur le compte ChatGPT. */
  available(): Promise<Set<string>>;
  call(tool: string, args: Record<string, unknown>): Promise<any>;
  close(): void;
}

/**
 * Connecteurs du compte ChatGPT, appelés directement, sans modèle.
 * Processus séparé du cerveau : le modèle ne voit jamais ces outils, tout passe par la gateway.
 */
export class ChatGptApps implements Apps {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private seq = 0;
  private thread?: Promise<string>;

  constructor(private config: Config, private command = config.codexBin) {}

  private rpc(method: string, params: unknown, timeoutMs = 60_000): Promise<any> {
    const child = this.child;
    if (!child) return Promise.reject(new Error('Connecteurs ChatGPT arrêtés'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} : pas de réponse`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  private connect(): Promise<string> {
    this.thread ??= (async () => {
      mkdirSync(this.config.workDir, { recursive: true });
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG, TMPDIR: process.env.TMPDIR };
      if (this.config.codexHome) env.CODEX_HOME = this.config.codexHome;
      const child = spawn(this.command, ['app-server', ...OFF.flatMap((f) => ['--disable', f]), '--enable', 'apps'], { cwd: this.config.workDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
      this.child = child;
      child.stderr.on('data', () => {});
      child.stdin.on('error', () => {});
      createInterface({ input: child.stdout }).on('line', (line) => {
        let m: any;
        try { m = JSON.parse(line); } catch { return; }
        // Aucune demande du serveur n'est acceptée.
        if (m.method && m.id !== undefined) return void child.stdin.write(`${JSON.stringify({ id: m.id, error: { code: -32601, message: 'refusé par Jarvis' } })}\n`);
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p?.reject(new Error(m.error.message));
        else p?.resolve(m.result);
      });
      const down = () => {
        if (this.child !== child) return;
        this.close();
      };
      child.on('error', down);
      child.on('exit', down);
      await this.rpc('initialize', { clientInfo: { name: 'jarvis', title: 'Jarvis', version: '0.1.0' }, capabilities: null });
      child.stdin.write('{"method":"initialized"}\n');
      const res = await this.rpc('thread/start', { cwd: this.config.workDir, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true });
      return res.thread.id as string;
    })().catch((e: Error) => { this.close(); throw e; });
    return this.thread;
  }

  async available() {
    const threadId = await this.connect();
    const status = await this.rpc('mcpServerStatus/list', { threadId }, 120_000);
    const tools = status?.data?.find((s: any) => s.name === 'codex_apps')?.tools ?? {};
    return new Set(Object.keys(tools).filter((t) => APP_TOOLS.has(t)));
  }

  async call(tool: string, args: Record<string, unknown>) {
    if (!APP_TOOLS.has(tool)) throw new Error(`Outil non autorisé : ${tool}`);
    const threadId = await this.connect();
    const res = await this.rpc('mcpServer/tool/call', { threadId, server: 'codex_apps', tool, arguments: args });
    const text = res?.content?.map((c: any) => c.text ?? '').join('\n') ?? '';
    if (res?.isError) throw new Error(text.slice(0, 250) || `${tool} a échoué`);
    return res?.structuredContent ?? text;
  }

  close() {
    const child = this.child;
    this.child = undefined;
    this.thread = undefined;
    for (const p of this.pending.values()) p.reject(new Error('Connecteurs ChatGPT arrêtés'));
    this.pending.clear();
    child?.kill();
  }
}
