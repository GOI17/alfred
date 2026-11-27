import { appendFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export const memoryCommands = new Set(['init', 'provision', 'list', 'validate-policy', 'keys', 'key', 'migrate', 'serve', 'adapters', 'dashboard']);
export const harnessCommands = new Set(['runtime', 'skills', 'profiles']);

const shells = ['bash', 'zsh'];
const groups = new Map([
  ['', ['workspace', 'memory', 'harness', 'agent-harness', 'setup', 'update', 'version', 'help', 'completion', ...memoryCommands, ...harnessCommands]],
  ['workspace', ['start', 'stop', 'restart', 'serve', 'version', 'help']],
  ['memory', [...memoryCommands, 'version', 'help']],
  ['completion', [...shells, 'install']],
  ['completion install', shells],
]);
for (const prefix of ['', 'memory ']) {
  groups.set(prefix + 'key', ['list', 'rotate', 'revoke']);
  groups.set(prefix + 'keys', ['issue']);
}
for (const prefix of ['', 'harness ', 'agent-harness ']) {
  if (prefix) groups.set(prefix.trim(), [...harnessCommands, 'version', 'help']);
  groups.set(prefix + 'runtime', ['init', 'run', 'status']);
  groups.set(prefix + 'skills', ['list', 'info', 'add', 'install', 'update', 'remove', 'search', 'validate']);
  groups.set(prefix + 'profiles', ['init', 'doctor', 'plan', 'switch']);
}

const installUsage = 'Usage: alfred completion install [bash|zsh]\nDefaults to $SHELL. Appends completion setup to your shell startup file.\n';
function install(args, env) {
  const shell = args[0] ?? basename(env.SHELL || '');
  if (args.length === 1 && ['--help', '-h'].includes(shell)) {
    process.stdout.write(installUsage);
    return 0;
  }
  if (args.length > 1 || !shells.includes(shell)) {
    process.stderr.write(installUsage);
    return 2;
  }
  const home = env.HOME || homedir();
  const rc = shell === 'bash' ? join(home, '.bashrc') : join(env.ZDOTDIR || home, '.zshrc');
  let existing = '';
  try { existing = readFileSync(rc, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const source = shell === 'bash' ? 'eval "$(alfred completion bash)"' : 'source <(alfred completion zsh)';
  if (existing.split('\n').some(line => line.trim() === source)) {
    process.stdout.write(`Completion already configured in ${rc}.\n`);
    return 0;
  }
  const init = shell === 'zsh' ? '  if (( ! $+functions[compdef] )); then autoload -Uz compinit && compinit; fi\n' : '';
  appendFileSync(rc, `${existing && !existing.endsWith('\n') ? '\n' : ''}\n# Alfred shell completion\nif command -v alfred >/dev/null 2>&1; then\n${init}  ${source}\nfi\n`, { mode: 0o600 });
  process.stdout.write(`Completion configured in ${rc}. Open a new ${shell} session to activate it.\n`);
  return 0;
}

// Emit only static shell code: pressing Tab never invokes a product command.
export function completion(args, env = process.env) {
  const [shell] = args;
  if (shell === 'install') return install(args.slice(1), env);
  if (args.length !== 1 || !shells.includes(shell)) {
    const help = args.length === 1 && ['--help', '-h'].includes(shell);
    (help ? process.stdout : process.stderr).write('Usage: alfred completion <bash|zsh>\nBash (~/.bashrc): eval "$(alfred completion bash)"\nZsh (~/.zshrc, after compinit): source <(alfred completion zsh)\n' + installUsage);
    return help ? 0 : 2;
  }
  const bash = shell === 'bash';
  const cases = [...groups].map(([path, names]) => `    '${path}') candidates=(${names.join(' ')}) ;;`).join('\n');
  const context = bash ? 'for ((i=1; i<COMP_CWORD; i++)); do parts+=("${COMP_WORDS[i]}"); done' : 'for ((i=2; i<CURRENT; i++)); do parts+=("${words[i]}"); done';
  process.stdout.write(`_alfred_complete() {
  local IFS=' ' i candidate
  local -a parts=() candidates=()
  ${context}
  case "${'${parts[*]}'}" in
${cases}
  esac
  ${bash ? 'COMPREPLY=()\n  for candidate in "${candidates[@]}"; do\n    if [[ $candidate == "${COMP_WORDS[COMP_CWORD]}"* ]]; then COMPREPLY+=("$candidate"); fi\n  done' : 'compadd -- "${candidates[@]}"'}
}
${bash ? 'complete -F _alfred_complete alfred' : 'compdef _alfred_complete alfred'}
`);
  return 0;
}
