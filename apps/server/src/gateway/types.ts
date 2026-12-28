import type { z } from 'zod';
import type { Config } from '../config.js';
import type { MacHub } from '../mac.js';
import type { Memories } from '../memory.js';

export type Level = 0 | 1 | 2;

export interface RunResult { data: unknown; undo?: unknown; /** Contenu tiers hostile possible : surcharge `untrusted`. */ untrusted?: boolean }

export interface Tool<A = any> {
  name: string;
  description: string;
  /** 0 lire, 1 écrire chez soi, 2 engager Gabriel. Le niveau 3 n'existe pas : pas d'outil. */
  level: Level | ((args: A) => Level);
  input: z.ZodType<A>;
  /** Le résultat contient du texte écrit par des tiers : les écritures suivantes du tour attendent un clic. */
  untrusted?: boolean;
  /** Phrase courte et vraie dite si l'outil dure plus de 2 s. */
  filler?: string;
  title?: (args: A) => string;
  /** À qui l'appel s'adresse, pour l'écran. */
  label?: (args: A) => string;
  /** Texte à dire après une validation par clic, quand personne n'attend plus le résultat. */
  report?: (data: unknown) => string | undefined;
  run: (args: A) => Promise<RunResult>;
  undo?: (data: any) => Promise<void>;
}

export interface Connector {
  id: string;
  label: string;
  /** Origine affichée, ex. « via ChatGPT ». */
  via?: string;
  /** Variables d'environnement manquantes. Non vide = « non connecté ». */
  missing: string[];
  tools: Tool[];
  /** Lecture minimale qui vérifie que l'accès répond. */
  probe?: () => Promise<void>;
}

export interface ConnectorDeps { config: Config; env: NodeJS.ProcessEnv; memories: Memories; fetch: typeof fetch; mac?: MacHub;
  /** Annoncer quelque chose à Gabriel hors d'un tour. */
  tell?: (text: string) => void; agentWaitMs?: number }
export type ConnectorFactory = (deps: ConnectorDeps) => Connector;

export const tool = <A>(t: Tool<A>): Tool<A> => t;
