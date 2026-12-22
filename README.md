# claude-code-ask

**Ask Claude one question from a script, on the Claude Code sign-in you already have.**

If you use Claude Code, the `claude` program on your machine can already answer a prompt
without opening a session: `claude -p`. Calling it well from a cron job, a CI step or a
build script takes more care than it looks: a long prompt does not fit on a Windows
command line, the CLI will happily use tools and load your personal instructions unless
told not to, and an API key that happens to be in the environment changes who is billed.

`claude-code-ask` is that care in one function. Each call starts one headless
`claude -p` with no tools and no saved session, sends the prompt on stdin, waits for the
answer and gives it back as a string, or as JSON that your own validator has accepted.

No dependencies. Node 18+.

## What it is, and what it is not

- It **shells out to the official `claude` CLI**. It contains no model client, no HTTP
  calls and no credentials. Whatever the CLI is signed in to answers.
- It is **not an API client**. If you want the Claude API, with its own keys, billing
  and rate limits, use Anthropic's SDK instead.
- It is for **your own scripted use of your own account**. Every call counts against
  the usage limits of your Claude plan, exactly as if you had typed the prompt, and
  Anthropic's usage terms for Claude Code apply to it. Do not use it to resell access,
  to serve other people's requests, or to get around a limit. If you need volume, or you
  are building a product, that is what the API is for.
- It asks **one question and gets one answer**. No tools, no files, no conversation, no
  images, no streaming.

## Requirements

- Node 18 or later.
- Claude Code installed and signed in on the machine that runs the script. Check with
  `claude -p "hello"` in a terminal: if that answers, this will.

## Quick start

```
npm install claude-code-ask
```

```js
import { ask, askJson } from 'claude-code-ask';

const { text } = await ask('Write a one-line summary of this changelog:\n\n' + changelog);
console.log(text);

const { data } = await askJson(
  'Classify this support message. Answer as JSON: {"topic": "billing" | "bug" | "other", "urgent": true | false}\n\n' + message,
  { validate: (d) => (['billing', 'bug', 'other'].includes(d.topic) ? [] : ['topic must be billing, bug or other']) },
);
```

From a shell:

```
echo "Name three prime numbers" | npx claude-code-ask
npx claude-code-ask prompt.txt --model sonnet --timeout 120
npx claude-code-ask prompt.txt --json > answer.json
```

## `ask(prompt, options?)`

Resolves `{ text, model, usage, stop, raw }`:

| Field | Meaning |
|---|---|
| `text` | The answer. |
| `model` | The model you asked for, or `null` when the CLI chose its default. |
| `usage` | Token counts as the CLI reports them, or `null`. |
| `stop` | The CLI's result subtype, normally `"success"`. |
| `raw` | The CLI's whole JSON result, for anything else you want from it. |

Options:

| Option | Default | Meaning |
|---|---|---|
| `model` | `CLAUDE_CODE_ASK_MODEL`, else the CLI's own default | A model alias (`sonnet`, `opus`, ...) or a full model name, passed as `--model`. |
| `system` | none | A system prompt, passed as `--system-prompt`. |
| `timeout` | 30 minutes | Milliseconds to wait. When it passes, the CLI is stopped and the call rejects. `0` waits for ever. |
| `cwd` | the system temp folder | The folder the CLI runs in. The default keeps it away from your project and its `CLAUDE.md`. |
| `env` | `process.env` | The CLI's environment. It is copied, never changed. |
| `keepApiKey` | `false` | Leave `ANTHROPIC_API_KEY` in the CLI's environment. See below. |
| `private` | `true` | Pass `--safe-mode` when the CLI has it. See below. `false` loads your customisations. |
| `bin` | looked up | The path of the `claude` program. |
| `home` | your home folder | Where to look for `.vscode/extensions`. |

`askClaudeCode` is the same function under a longer name.

### The command it runs

```
claude -p [--model <model>] --output-format json --tools "" --no-session-persistence [--safe-mode] [--system-prompt <text>]
```

- `-p` prints the answer and exits.
- `--output-format json` gives one JSON result, so a failure is told apart from an answer.
- `--tools ""` makes no built-in tool available: the model cannot run a command, read a
  file or fetch a page. It can only answer.
- `--no-session-persistence` keeps the question out of your saved sessions.
- `--safe-mode` starts the CLI with your customisations off: your `CLAUDE.md` files,
  hooks, skills, plugins, MCP servers and custom commands. Without it, your personal
  instructions ride along with every scripted prompt, which is rarely what you want when
  the answer is going to be published or parsed. Not every version of the CLI has the
  flag, and one that does not would refuse to start, so the package reads `claude --help`
  once per binary and passes the flag only when the help lists it. Admin-managed settings
  still apply, and so does your sign-in.

### How the CLI is found

In this order:

1. the `bin` option;
2. the `CLAUDE_BIN` environment variable;
3. `claude` on `PATH` (on Windows `claude.exe`, then `claude.cmd`, in each folder);
4. the newest copy bundled in the Claude Code extension for VS Code, under
   `~/.vscode/extensions/anthropic.claude-code-<version>/resources/native-binary/`.
   Some machines have Claude Code only as the extension, with nothing on `PATH`.

`claudeBin()` returns the path it would use. If nothing is found the call rejects with
kind `NotFound`.

### Why the prompt goes on stdin

A command line has a length limit: about 32,000 characters on Windows, and a per-argument
limit on Linux. A prompt that carries a week of logs or a whole document passes it, and
the failure is an obscure spawn error. Stdin has no limit, needs no quoting, and keeps
the prompt out of the process list where other users of the machine could read it. The
system prompt is still an argument, so keep long material in the prompt.

### Why `ANTHROPIC_API_KEY` is removed

When `ANTHROPIC_API_KEY` is set, the CLI can use it instead of your sign-in, and the
request is billed to that API account. Scripts tend to run in environments where a key
is lying around for some other tool. So the variable is removed from the CLI's
environment by default (your own `process.env` is untouched), and the request goes to the
account the CLI is signed in to.

If billing the key is what you want, pass `keepApiKey: true` (or `--keep-api-key`). Other
variables, including other ways of pointing the CLI at a provider, are passed through as
they are.

## `askJson(prompt, options?)`

For when a program reads the answer.

```js
const { data, calls } = await askJson(prompt, {
  validate: (d) => {
    const problems = [];
    if (!Array.isArray(d.tags)) problems.push('tags must be a list');
    if (typeof d.title !== 'string' || d.title.length > 60) problems.push('title must be a string of at most 60 characters');
    return problems;
  },
});
```

1. The prompt is sent, and the JSON value is taken from the answer with `parseJson`.
2. `validate(data)` returns a list of problems. An empty list accepts the answer.
3. A refused answer (not JSON, or with problems) is sent back **once**: the original
   prompt, the problems, the previous answer, and a request for one corrected value.
4. If the second answer fails too, the call rejects with kind `BadAnswer`, carrying
   `problems`, `calls` and `text`. It never asks a third time, and it never returns data
   your validator refused, so the caller can stop instead of acting on a bad answer.

Resolves `{ data, text, calls, model }`. It takes every option `ask` takes. `validate`
may be async. A failure of the CLI itself is not retried.

`parseJson(text)` is exported too: it removes a Markdown code fence and any chat around
the value, reads an object or an array, and throws when there is none.

## Errors

Every rejection from the CLI is a `ClaudeCodeError` with a `kind`:

| `kind` | When | Also on the error |
|---|---|---|
| `NotFound` | The `claude` program could not be started because it is not there. | |
| `Failed` | The CLI exited non-zero, reported an error, or printed something that is not its JSON result. Not being signed in and being over a usage limit arrive here, in the CLI's own words. | `exitCode`, `stderr`, `raw` |
| `Timeout` | No answer within `timeout`. The CLI was stopped. | |
| `BadAnswer` | `askJson` only: the answer failed its checks twice. | `problems`, `calls`, `text` |
| `Unsupported` | Windows only: a system prompt with a line break, for a CLI that is a `.cmd` file. | |

The message starts with the kind and includes the end of what the CLI wrote to stderr.
An empty prompt is a `TypeError`.

```js
import { ask, ClaudeCodeError } from 'claude-code-ask';

try {
  await ask(prompt, { timeout: 120000 });
} catch (e) {
  if (e instanceof ClaudeCodeError && e.kind === 'Timeout') { /* try again later */ }
  else throw e;
}
```

## CLI

```
claude-code-ask [file] [options]      the prompt is the file, or stdin when there is no file (or it is "-")

--json               read the answer as JSON and print it indented (asks again once if it is not JSON)
--model <name>       a model alias or full name
--system <text>      a system prompt
--timeout <seconds>  stop waiting, and stop the CLI, after this long (default 1800)
--keep-api-key       leave ANTHROPIC_API_KEY in the CLI's environment
--no-private         load your own CLAUDE.md, hooks and other customisations
-h, --help           the usage, and nothing else
--version
```

The answer goes to stdout and nothing else does. `--help` never starts the CLI, wherever
it appears on the line, and an option it does not know is an error, never ignored.

| Exit code | Meaning |
|---|---|
| 0 | Answered. |
| 1 | Usage error: unknown option, missing value, no prompt, unreadable file. |
| 2 | The CLI failed or timed out, or `--json` got no usable answer. The reason is on stderr after `FAILED:`. |

## Limits

- **Your plan's limits are the limits.** A loop over a thousand files is a thousand
  prompts on your account. Batch, and leave room for your own interactive use.
- **It is slow to start.** Each call launches the CLI, which takes a second or more
  before the model is even asked. This is for jobs, not for request handlers.
- **One call at a time is the safe default.** Nothing here stops you running several, but
  they share one account's limits.
- **Text only.** No images or files, and no tools: the model sees the prompt and the
  system prompt, and nothing else.
- **The CLI's flags are the CLI's.** The flags above were checked against Claude Code
  2.1.353. A later version may rename one; the `--safe-mode` probe guards that flag only.
- **`--safe-mode` is not anonymity.** It keeps your local customisations out of the
  request. The request is still made by your signed-in account.
- **Windows and `.cmd`.** When the CLI is a `.cmd` file (an npm-installed copy), it has
  to be started through `cmd.exe`, which cannot carry a line break in an argument. A
  system prompt with line breaks is refused there (`Unsupported`); point `CLAUDE_BIN` at
  a `claude.exe`, or move the text into the prompt.
- **The extension lookup** covers VS Code's own extensions folder only, not forks or
  portable installs. Set `CLAUDE_BIN` for those.

## License

MIT
