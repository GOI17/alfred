import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const codexIds = {
  active: '019503de-a832-7120-8000-000000000001',
  unmatched: '019503de-a832-7120-8000-000000000002',
  archived: '019503de-a832-7120-8000-000000000003',
  other: '019503de-a832-7120-8000-000000000004',
}
export const literalMessage = '<img src="https://example.invalid/do-not-load.png">'

export const answer = '**Synthetic answer** with [a local file](./hello.txt).'

export async function mockCodex(home: string, cwd: string, other: string) {
  const bin = join(home, 'bin')
  const script = join(bin, 'mock-app-server.mjs')
  await mkdir(bin, { recursive: true })
  await writeFile(script, `
import { createInterface } from 'node:readline';
if (process.env.TEST_PRIVATE_KEY || process.argv[2] !== 'app-server') process.exit(2);
const ids = ${JSON.stringify(codexIds)};
const cwd = ${JSON.stringify(cwd)};
const other = ${JSON.stringify(other)};
const answer = ${JSON.stringify(answer)};
const outside = ${JSON.stringify(dirname(cwd) + '-outside')};
const literal = ${JSON.stringify(literalMessage)};
const thread = (id, name, path) => ({ id, name, cwd: path, updatedAt: 1740000000 });
const response = (id, result) => console.log(JSON.stringify({ id, result }));
let initialized = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') { response(id, {}); continue; }
  if (method === 'initialized') { initialized = true; continue; }
  if (!initialized) process.exit(3);
  if (method === 'thread/list') {
    if (params.archived) response(id, { data: [thread(ids.archived, 'Archived session', cwd)], nextCursor: null });
    else if (params.cursor === 'next list+page') response(id, { data: [thread(ids.unmatched, 'Unmatched session', outside), thread(ids.other, 'Other project session', other)], nextCursor: null });
    else if (!params.cursor) response(id, { data: [thread(ids.active, 'Active session', cwd), { id: 'invalid' }], nextCursor: 'next list+page' });
    else process.exit(4);
  } else if (method === 'thread/read') {
    if (params.threadId === ids.active && !params.includeTurns) response(id, { thread: { id: ids.active, cwd, historyMode: 'paginated' } });
    else if (params.threadId === ids.archived) response(id, { thread: { id: ids.archived, cwd, turns: [{ items: [...Array.from({ length: 101 }, (_, i) => ({ type: 'agentMessage', text: 'Legacy message ' + i })), { type: 'reasoning', text: 'internal trace' }] }] } });
    else if (params.threadId === ids.unmatched && !params.includeTurns) response(id, { thread: { id: ids.unmatched, cwd: outside } });
    else process.exit(5);
  } else if (method === 'thread/items/list' && params.threadId === ids.active && params.sortDirection === 'asc') {
    if (!params.cursor) response(id, { data: [
      { item: { type: 'userMessage', content: [{ type: 'text', text: literal }, { type: 'localImage', path: 'internal image' }] } },
      { item: { type: 'commandExecution', text: 'internal tool trace' } },
    ], nextCursor: 'next items+page' });
    else if (params.cursor === 'next items+page') response(id, { data: [{ item: { type: 'agentMessage', text: answer } }], nextCursor: null });
    else process.exit(6);
  } else process.exit(7);
}
`)
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
  if (process.platform !== 'win32') await writeFile(join(bin, 'codex'), `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`, { mode: 0o700 })
  return { home, env: { PATH: bin, CODEX_HOME: join(home, '.codex'), TEST_PRIVATE_KEY: 'synthetic-test-key' } }
}
