/** Which failure it was. */
export type ClaudeCodeErrorKind = 'NotFound' | 'Failed' | 'Timeout' | 'Unsupported' | 'BadAnswer';

/** Every failure of the CLI, and of an answer that failed its checks twice. The message starts with the kind. */
export class ClaudeCodeError extends Error {
  constructor(kind: ClaudeCodeErrorKind, why: string, extra?: Record<string, unknown>);
  name: 'ClaudeCodeError';
  kind: ClaudeCodeErrorKind;
  /** Failed: the CLI's exit code, or null when a signal ended it. */
  exitCode?: number | null;
  /** Failed: everything the CLI wrote to stderr. */
  stderr?: string;
  /** Failed: the CLI's own JSON result, when it printed one. */
  raw?: Record<string, unknown>;
  /** BadAnswer: what the validator said about the second answer. */
  problems?: string[];
  /** BadAnswer: how many requests were made (2). */
  calls?: number;
  /** BadAnswer: the second answer. */
  text?: string;
}

export interface BinOptions {
  /** The path of the claude program. Skips every lookup. */
  bin?: string;
  /** The environment to read CLAUDE_BIN and PATH from. Default: process.env. */
  env?: Record<string, string | undefined>;
  /** The home folder that holds .vscode/extensions. Default: os.homedir(). */
  home?: string;
}

export interface AskOptions extends BinOptions {
  /** A model alias or full name, passed as --model. Default: CLAUDE_CODE_ASK_MODEL, else the CLI's own default. */
  model?: string;
  /** A system prompt, passed as --system-prompt. */
  system?: string;
  /** Milliseconds to wait before the CLI is stopped and the call rejects. Default 30 minutes; 0 or Infinity waits for ever. */
  timeout?: number;
  /** The folder the CLI runs in. Default: the system temp folder. */
  cwd?: string;
  /** The CLI's environment. Default: process.env. ANTHROPIC_API_KEY is removed from the copy the CLI gets. */
  env?: Record<string, string | undefined>;
  /** Leave ANTHROPIC_API_KEY in the CLI's environment. Default false. */
  keepApiKey?: boolean;
  /** false: do not pass --safe-mode, so your own CLAUDE.md, hooks and other customisations load. Default true. */
  private?: boolean;
}

export interface Answer {
  /** The answer. */
  text: string;
  /** The model that was asked for, or null when the CLI chose. */
  model: string | null;
  /** Token counts as the CLI reports them, or null. */
  usage: Record<string, unknown> | null;
  /** The CLI's result subtype, normally "success". */
  stop: string;
  /** The CLI's whole JSON result. */
  raw: Record<string, unknown>;
}

export interface AskJsonOptions<T = unknown> extends AskOptions {
  /** Returns the problems with the data; an empty list (or nothing) accepts it. May be async. */
  validate?: (data: T) => string[] | string | null | undefined | void | Promise<string[] | string | null | undefined | void>;
}

export interface JsonAnswer<T = unknown> {
  /** The parsed, accepted value. */
  data: T;
  /** The answer it was parsed from. */
  text: string;
  /** How many requests it took: 1 or 2. */
  calls: number;
  model: string | null;
}

/** One question, one answer: a headless `claude -p` with no tools, no saved session and the prompt on stdin. */
export function ask(prompt: string, options?: AskOptions): Promise<Answer>;

/** The same function as ask(). */
export const askClaudeCode: typeof ask;

/** Ask for JSON, check it with `validate`, and send a refused answer back once with its problems listed. */
export function askJson<T = unknown>(prompt: string, options?: AskJsonOptions<T>): Promise<JsonAnswer<T>>;

/** The JSON value in an answer, with code fences and surrounding chat removed. Throws when there is none. */
export function parseJson<T = unknown>(text: string): T;

/** Where the CLI is: `bin`, CLAUDE_BIN, PATH, the Claude Code extension for VS Code, else "claude". */
export function claudeBin(options?: BinOptions): string;

/** ["--safe-mode"] when this CLI's --help lists the flag, else []. Read once per binary. */
export function privateArgs(bin?: string, options?: { env?: Record<string, string | undefined> }): string[];
