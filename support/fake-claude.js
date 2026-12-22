// A stand-in for the `claude` program. It appends one JSON line per run to FAKE_CLAUDE_RECORD
// (its arguments, environment, stdin, pid and working directory) and prints a canned answer.
//   FAKE_CLAUDE_HELP     extra text for --help (the tests put a flag in it, or leave it out)
//   FAKE_CLAUDE_MODE     ok (default) | exit | error-json | garbage | hang
//   FAKE_CLAUDE_ANSWERS  a JSON file holding a list of answers, one used per run, in order
import fs from 'node:fs';

const argv = process.argv.slice(2);
const file = process.env.FAKE_CLAUDE_RECORD;
const earlier = () => {
  try { return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
};
const record = (entry) => { if (file) fs.appendFileSync(file, `${JSON.stringify(entry)}\n`); };

if (argv.includes('--help')) {
  record({ help: true, argv });
  console.log(`Usage: claude [options] [prompt]\n\n  -p, --print    Print response and exit\n${process.env.FAKE_CLAUDE_HELP || ''}`);
  process.exit(0);
}

const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
const base = { argv, env: process.env, pid: process.pid, cwd: process.cwd() };

if (mode === 'hang') {
  record({ ...base, stdin: null });
  setInterval(() => {}, 1000);
} else {
  let stdin = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { stdin += d; });
  process.stdin.on('end', () => {
    const turn = earlier().filter((e) => !e.help).length;
    record({ ...base, stdin });
    if (mode === 'exit') {
      console.error('fake claude: something went wrong on the way');
      process.exit(3);
    }
    if (mode === 'garbage') {
      console.log('this is not the JSON you are looking for');
      process.exit(0);
    }
    if (mode === 'error-json') {
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in' }));
      process.exit(1);
    }
    let answer = 'canned answer';
    if (process.env.FAKE_CLAUDE_ANSWERS) {
      const answers = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_ANSWERS, 'utf8'));
      answer = answers[Math.min(turn, answers.length - 1)];
    }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, usage: { input_tokens: 3, output_tokens: 2 } }));
  });
}
