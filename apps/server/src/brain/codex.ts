import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Config } from '../config.js';
import type { Brain, Mode, Quota, TurnEvents, TurnInput } from './types.js';

const DISABLED_FEATURES = ['shell_tool', 'unified_exec', 'plugins', 'apps', 'multi_agent', 'computer_use', 'browser_use', 'browser_use_external', 'in_app_browser', 'image_generation', 'goals', 'hooks'];
const MAX_TURNS_PER_THREAD = 40;

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export interface CodexOptions {
  config: Config;
  mcpUrl: string;
  mcpToken: string;
  instructions: () => string;
  onQuota?: () => void;
  /** Sans gateway ni recherche web : le modèle ne peut que répondre. */
  isolated?: boolean;
  /** Pour les tests. */
  command?: string;
}

/** codex app-server sur stdio, connecté à l'abonnement ChatGPT de la machine. */
export class CodexBrain implements Brain {
  private child?: ChildProcessWithoutNullStreams;
  private booting?: Promise<void>;
  private threading?: Promise<string>;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private listeners = new Set<(method: string, params: any) => void>();
  private models: string[] = [];
  private threadId?: string;
  private turns = 0;
  private generation = 0;
  private fresh = true;
  private rate?: Quota;
  private state: { ok: boolean; detail?: string } = { ok: false, detail: 'démarrage' };
  private disabledServers: string[] = [];

  constructor(private o: CodexOptions) {}

  status() { return { ...this.state, model: this.pick('fast') }; }
  quota() { return this.rate; }

  private pick(mode: Mode): string | undefined {
    const wanted = mode === 'deep' ? this.o.config.deepModel : this.o.config.fastModel;
    if (!this.models.length) return undefined;
    // Ne jamais supposer qu'un modèle existe : repli sur un modèle listé.
    if (this.models.includes(wanted)) return wanted;
    return this.models.includes(this.o.config.fastModel) ? this.o.config.fastModel : this.models[0];
  }

  private spawnServer() {
    const c = this.o.config;
    mkdirSync(c.workDir, { recursive: true });
    const args = ['app-server', ...DISABLED_FEATURES.flatMap((f) => ['--disable', f]),
      '-c', `web_search="${this.o.isolated ? 'disabled' : 'live'}"`,
      ...(this.o.isolated ? [] : [
      '-c', `mcp_servers.jarvis-gateway.url="${this.o.mcpUrl}"`,
      '-c', 'mcp_servers.jarvis-gateway.bearer_token_env_var="JARVIS_MCP_TOKEN"',
      '-c', 'mcp_servers.jarvis-gateway.default_tools_approval_mode="approve"']),
      ...this.disabledServers.flatMap((s) => ['-c', `mcp_servers.${s}.enabled=false`])];
    // Aucun secret de Jarvis dans l'environnement du cerveau.
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG, TMPDIR: process.env.TMPDIR };
    if (!this.o.isolated) env.JARVIS_MCP_TOKEN = this.o.mcpToken;
    if (c.codexHome) env.CODEX_HOME = c.codexHome;
    const child = spawn(this.o.command ?? c.codexBin, args, { cwd: c.workDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    child.stderr.on('data', () => {});
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line));
    const down = (detail: string) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.booting = this.threading = undefined;
      this.threadId = undefined;
      this.state = { ok: false, detail };
      for (const p of this.pending.values()) p.reject(new Error(detail));
      this.pending.clear();
      for (const l of this.listeners) l('jarvis/down', { detail });
    };
    child.on('error', (e) => down(`codex introuvable : ${e.message}`));
    child.on('exit', (code) => down(`codex app-server arrêté (${code})`));
  }

  private send(message: unknown) { this.child?.stdin.write(`${JSON.stringify(message)}\n`); }

  private rpc(method: string, params?: unknown, timeoutMs = 60_000): Promise<any> {
    if (!this.child) return Promise.reject(new Error('codex app-server arrêté'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} : pas de réponse`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.send({ id, method, params });
    });
  }

  private onLine(line: string) {
    let m: any;
    try { m = JSON.parse(line); } catch { return; }
    if (m.method && m.id !== undefined) return this.onServerRequest(m);
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p?.reject(new Error(m.error.message));
      else p?.resolve(m.result);
      return;
    }
    if (m.method === 'account/rateLimits/updated') this.setQuota(m.params?.rateLimits);
    for (const l of this.listeners) l(m.method, m.params);
  }

  /** Le cerveau n'obtient jamais de droit supplémentaire : tout est refusé, sauf la gateway. */
  private onServerRequest(m: any) {
    if (m.method === 'mcpServer/elicitation/request') {
      const ours = !this.o.isolated && m.params?.serverName === 'jarvis-gateway';
      return this.send({ id: m.id, result: { action: ours ? 'accept' : 'decline', content: ours ? {} : null } });
    }
    if (m.method === 'item/commandExecution/requestApproval' || m.method === 'item/fileChange/requestApproval') return this.send({ id: m.id, result: { decision: 'decline' } });
    this.send({ id: m.id, error: { code: -32601, message: 'refusé par Jarvis' } });
  }

  private setQuota(r: any) {
    if (!r?.primary) return;
    this.rate = { fiveHourPct: r.primary.usedPercent, weekPct: r.secondary?.usedPercent ?? 0, resetsAt: r.primary.resetsAt };
    this.o.onQuota?.();
  }

  private async boot(): Promise<void> {
    this.spawnServer();
    await this.rpc('initialize', { clientInfo: { name: 'jarvis', title: 'Jarvis', version: '0.1.0' }, capabilities: null });
    this.send({ method: 'initialized' });
    // Aucun autre serveur MCP que la gateway : on désactive ceux de la configuration locale.
    const read = await this.rpc('config/read', {});
    const others = Object.entries(read?.config?.mcp_servers ?? {}).filter(([n, s]: [string, any]) => (this.o.isolated || n !== 'jarvis-gateway') && s?.enabled !== false).map(([n]) => n);
    if (others.some((n) => !this.disabledServers.includes(n))) {
      this.disabledServers = [...new Set([...this.disabledServers, ...others])];
      const old = this.child;
      this.child = undefined;
      old?.kill();
      return this.boot();
    }
    const account = await this.rpc('account/read', {});
    if (!account?.account) throw new Error('Codex non connecté : lancer « codex login --device-auth »');
    if (account.account.type !== 'chatgpt') throw new Error('Codex doit utiliser la connexion ChatGPT, pas une clé API');
    const list = await this.rpc('model/list', {});
    this.models = (list?.data ?? []).map((m: any) => m.model);
    this.rpc('account/rateLimits/read').then((r) => this.setQuota(r?.rateLimits)).catch(() => {});
    this.state = { ok: true };
  }

  private ensureThread(): Promise<string> {
    if (this.threadId && this.turns < MAX_TURNS_PER_THREAD) return Promise.resolve(this.threadId);
    const generation = this.generation;
    this.threading ??= (async () => {
      this.booting ??= this.boot();
      await this.booting;
      const res = await this.rpc('thread/start', {
        model: this.pick('fast'), cwd: this.o.config.workDir, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true,
        baseInstructions: this.o.instructions(),
      });
      // Les outils ont changé pendant la création : ce fil est périmé, on recommence.
      if (generation !== this.generation) return this.restartThread();
      this.threadId = res.thread.id;
      this.turns = 0;
      this.fresh = true;
      return this.threadId!;
    })().catch((e: Error) => {
      this.close();
      this.state = { ok: false, detail: e.message };
      throw e;
    }).finally(() => { if (generation === this.generation) this.threading = undefined; });
    return this.threading;
  }

  private restartThread(): Promise<string> {
    this.threading = undefined;
    return this.ensureThread();
  }

  async prewarm() { await this.ensureThread(); }

  /** Quota du compte ChatGPT, sans appel au modèle. */
  async refreshQuota() {
    try {
      this.booting ??= this.boot();
      await this.booting;
      this.setQuota((await this.rpc('account/rateLimits/read'))?.rateLimits);
    } catch (e) {
      this.close();
      throw e;
    }
  }

  async run(input: TurnInput, events: TurnEvents, signal: AbortSignal) {
    const threadId = await this.ensureThread();
    if (signal.aborted) return { text: '', interrupted: true };
    const history = this.fresh ? input.history() : '';
    this.fresh = false;
    this.turns++;

    let text = '';
    let item = '';
    let turnId: string | undefined;
    let finish!: (interrupted: boolean, error?: string) => void;
    const done = new Promise<boolean>((resolve, reject) => { finish = (i, e) => (e ? reject(new Error(e)) : resolve(i)); });
    done.catch(() => {});
    let giveUp: NodeJS.Timeout | undefined;
    const interrupt = () => {
      if (turnId) this.rpc('turn/interrupt', { threadId, turnId }).catch(() => {});
      // Si l'app-server ne confirme pas l'interruption, on repart d'un fil neuf.
      giveUp ??= setTimeout(() => { this.reset(); finish(true); }, 3000);
    };
    const listener = (method: string, p: any) => {
      if (method === 'jarvis/down') return finish(false, p.detail);
      if (p?.threadId !== threadId) return;
      // Les événements d'un tour précédent interrompu sont ignorés.
      const eventTurn = p.turnId ?? p.turn?.id;
      if (turnId && eventTurn && eventTurn !== turnId) return;
      if (method === 'turn/started') { turnId ??= p.turn.id; if (signal.aborted) interrupt(); }
      else if (method === 'item/agentMessage/delta' && !signal.aborted) {
        const delta = item && item !== p.itemId ? `\n${p.delta}` : p.delta;
        item = p.itemId;
        text += delta;
        events.onDelta(delta);
      } else if (method === 'item/started' && p.item?.type === 'webSearch') { events.onWebSearch(); events.onStep?.({ id: p.item.id ?? 'web', connector: 'web', phase: 'start' }); }
      else if (method === 'turn/completed') finish(p.turn.status === 'interrupted', p.turn.status === 'failed' ? (p.turn.error?.message ?? 'échec du tour') : undefined);
    };
    this.listeners.add(listener);
    signal.addEventListener('abort', interrupt);
    try {
      const start = await this.rpc('turn/start', {
        threadId, input: [{ type: 'text', text: history ? `${history}\n\n${input.text}` : input.text, text_elements: [] }],
        model: this.pick(input.mode), effort: input.mode === 'deep' ? 'medium' : 'low',
      });
      turnId ??= start?.turn?.id;
      if (signal.aborted) interrupt();
      const interrupted = await done;
      this.state = { ok: true };
      return { text, interrupted: interrupted || signal.aborted };
    } catch (e) {
      this.reset();
      throw e;
    } finally {
      clearTimeout(giveUp);
      this.listeners.delete(listener);
      signal.removeEventListener('abort', interrupt);
    }
  }

  reset() { this.generation++; this.threadId = undefined; this.threading = undefined; }

  close() {
    const child = this.child;
    this.child = undefined;
    this.booting = undefined;
    this.threadId = undefined;
    child?.kill();
  }
}
