#!/usr/bin/env node
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { downloadSmokeArchive } from "./runtime-smoke-download.mjs";
import { inspectRuntime } from "./runtime-archive.mjs";
import { sha256 } from "./build-runtime.mjs";
import { renderFormula } from "./generate-homebrew-formula.mjs";


function atomic(path, bytes, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, bytes); chmodSync(temporary, mode); renameSync(temporary, path);
}

const directory = resolve(process.argv[2] ?? "");
const workspaceBrowser = process.argv.includes("--workspace-browser");
if (workspaceBrowser) {
  assert.ok(!process.argv.includes("--archive-only"), "Browser smoke requires running the runtime");
  assert.ok(process.env.PLAYWRIGHT_BROWSERS_PATH, "Stage Chromium and set PLAYWRIGHT_BROWSERS_PATH before running the browser smoke");
}
const names = readdirSync(directory).filter((name) => /^alfred-\d+\.\d+\.\d+-runtime\.tar\.gz$/.test(name));
assert.equal(names.length, 1, "Expected exactly one runtime archive");
const archive = readFileSync(join(directory, names[0]));
const manifestBytes = readFileSync(join(directory, "runtime-manifest.json"));
const checked = inspectRuntime(archive, manifestBytes);
if (process.env.REVIEWED_SHA256) assert.equal(sha256(archive), process.env.REVIEWED_SHA256, "Candidate differs from reviewed checksum");
assert.equal(readFileSync(join(directory, `${names[0]}.sha256`), "utf8"), `${sha256(archive)}  ${names[0]}\n`);
const formula = readFileSync(join(directory, "alfred.rb"));
assert.equal(readFileSync(join(directory, "alfred.rb.sha256"), "utf8"), `${sha256(formula)}  alfred.rb\n`);
assert.deepEqual(formula, Buffer.from(renderFormula({ source: "release", version: checked.manifest.version, sha256: sha256(archive) })), "Formula does not match runtime URL/version/hash");
assert.equal(readFileSync(join(directory, "SHA256SUMS"), "utf8"),
  `${sha256(archive)}  ${names[0]}\n${sha256(manifestBytes)}  runtime-manifest.json\n${sha256(formula)}  alfred.rb\n`);
if (process.env.REVIEWED_FORMULA_SHA256) assert.equal(sha256(formula), process.env.REVIEWED_FORMULA_SHA256);
if (process.argv.includes("--archive-only")) {
  process.stdout.write(`${JSON.stringify({ status: "pass", verification: "archive-integrity-only", sha256: sha256(archive) })}\n`);
} else {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), "alfred-runtime-smoke-")));
  const runtime = join(temporary, "runtime with spaces"), home = join(temporary, "home with spaces"), workspace = join(temporary, "workspace with spaces");
  const deniedNetwork = join(temporary, "denied-network.log"), blockedBin = join(temporary, "blocked-bin");
  mkdirSync(runtime); mkdirSync(home); mkdirSync(workspace); mkdirSync(blockedBin);
  for (const command of ["curl", "wget", "gh", "npm", "npx", "brew", "go"]) {
    atomic(join(blockedBin, command), '#!/bin/sh\nprintf "blocked shell network/package command\\n" >> "$ALFRED_SMOKE_DENIED_NETWORK"\nexit 97\n', 0o755);
  }
  atomic(join(blockedBin, "git"), '#!/bin/sh\nif [ "$1" = "-C" ]; then shift 2; fi\nif [ "$1" = "rev-parse" ]; then exit 1; fi\nprintf "blocked git mutation/network command\\n" >> "$ALFRED_SMOKE_DENIED_NETWORK"\nexit 97\n', 0o755);
  const networkGuard = join(temporary, "network-guard.mjs");
  atomic(networkGuard, `
    import net from 'node:net';
    import { appendFileSync } from 'node:fs';
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...input) {
      const args = Array.isArray(input[0]) ? input[0] : input;
      const options = args[0];
      const host = typeof options === 'object' ? options.host ?? 'localhost' : typeof args[1] === 'string' ? args[1] : 'localhost';
      if (!['localhost', '127.0.0.1', '::1'].includes(host) || typeof options === 'object' && options.path) {
        appendFileSync(process.env.ALFRED_SMOKE_DENIED_NETWORK, 'blocked non-loopback socket\\n');
        throw new Error('Runtime smoke forbids external network');
      }
      return connect.apply(this, input);
    };
  `);
  const env = { PATH: [blockedBin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter), HOME: home, TMPDIR: temporary, ALFRED_MEMORY_REGISTRY: join(home, "registry.sqlite"), ALFRED_DISTRIBUTION: "homebrew", ALFRED_INSTALL_TUI_BACKEND: "node", ALFRED_SETUP_CHECK_UPDATES: "0", ALFRED_SMOKE_DENIED_NETWORK: deniedNetwork, NODE_OPTIONS: `--import=${pathToFileURL(networkGuard).href}`, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  const server = createServer((request, response) => {
    if (request.headers.authorization || request.headers.cookie) { response.writeHead(403).end(); return; }
    response.writeHead(200, { "Content-Type": "application/gzip" }); response.end(archive);
  });
  let service = null, serviceClosed = null, serviceStderr = "";
  await new Promise((done, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", done); });
  try {
    process.stdout.write(`Runtime smoke: verifying loopback archive transfer (${archive.length} bytes)\n`);
    const downloaded = await downloadSmokeArchive(`http://127.0.0.1:${server.address().port}/${names[0]}`, sha256(archive));
    const { files } = inspectRuntime(downloaded, manifestBytes);
    for (const [path, file] of files) atomic(join(runtime, path), file.bytes, file.mode);
    const run = (args, cwd = workspace, extraEnv = {}) => {
      const result = spawnSync(process.execPath, args, { cwd, env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 30000 });
      assert.equal(result.status, 0, `Runtime smoke failed: ${args.slice(0, 2).join(" ")}\n${result.stderr}`);
      return result.stdout;
    };
    const cli = join(runtime, "packages/cli/scripts/alfred.mjs");
    const wrapper = join(temporary, "bin with spaces", "alfred");
    const shellQuote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
    atomic(wrapper, `#!/bin/sh\nALFRED_DISTRIBUTION=homebrew exec ${shellQuote(process.execPath)} ${shellQuote(cli)} "$@"\n`, 0o755);
    const wrapped = spawnSync(wrapper, ["version"], { cwd: workspace, env, encoding: "utf8", timeout: 10000 });
    assert.equal(wrapped.status, 0, "Relocated formula wrapper failed: " + wrapped.stderr);
    assert.equal(wrapped.stdout.trim(), `alfred ${checked.manifest.version}`);
    const preview = run([cli, "setup", "--edition=coding", "--name=runtime-smoke", "--harness=none"]);
    assert.match(preview, /ALFRED SUITE INSTALL PREVIEW/);
    assert.doesNotMatch(preview, /raw\.githubusercontent\.com|codeload\.github\.com/);
    const nativeTarget = `${process.platform}-${process.arch === "x64" ? "amd64" : process.arch}`;
    const nativePath = `packages/setup-tui/dist/alfred-setup-${nativeTarget}`;
    assert.equal(checked.manifest.files.find((file) => file.path === nativePath)?.mode, "755", "Native setup executable missing from inventory");
    const nativeVersion = spawnSync(join(runtime, nativePath), ["--version"], { env, encoding: "utf8", timeout: 5000 });
    assert.equal(nativeVersion.status, 0, "Native setup executable cannot run on host");
    assert.match(nativeVersion.stdout, /Bubble Tea.*0\.25\.0/);
    assert.match(nativeVersion.stdout, /Lip Gloss.*0\.9\.1/);
    const nativeEnv = { ...env, TERM: "xterm-256color" };
    delete nativeEnv.ALFRED_INSTALL_TUI_BACKEND;
    const nativeSmoke = spawnSync("python3", ["-c", String.raw`
import errno, fcntl, os, pty, select, signal, struct, sys, termios, time
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], [sys.argv[1], sys.argv[2], "setup"])
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
original_terminal = termios.tcgetattr(fd)
output = bytearray()
sent = False
status = None
try:
    started = time.monotonic()
    deadline = started + 15
    first_menu_ms = None
    while time.monotonic() < deadline:
        if select.select([fd], [], [], 0.1)[0]:
            try:
                chunk = os.read(fd, 65536)
            except OSError as error:
                if error.errno != errno.EIO: raise
                chunk = b""
            output.extend(chunk)
        # Remain silent: startup must not depend on terminal color replies.
        if not sent:
            for query in (b"\x1b]10;?", b"\x1b]11;?", b"\x1b[6n"):
                assert query not in output, "Native setup issued a blocking startup query: " + repr(query)
        if not sent and all(text in output for text in (b"Alfred setup", b"Continue setup", b"Enter")):
            first_menu_ms = (time.monotonic() - started) * 1000
            os.write(fd, b"\x03")
            sent = True
        done, result = os.waitpid(pid, os.WNOHANG)
        if done:
            status = result
            # Drain terminal cleanup bytes written immediately before process exit.
            while select.select([fd], [], [], 0.1)[0]:
                try: chunk = os.read(fd, 65536)
                except OSError as error:
                    if error.errno != errno.EIO: raise
                    break
                if not chunk: break
                output.extend(chunk)
            break
    assert status is not None, "Native setup PTY timed out"
    assert sent, "Native setup did not render its actual menu"
    print("Native setup first useful menu: %.3fms" % first_menu_ms)
    assert termios.tcgetattr(fd) == original_terminal, "Native setup did not restore terminal attributes"
    assert os.waitstatus_to_exitcode(status) == 0, "Native setup cancellation failed"
    assert b"\x1b[?1049h" in output and b"\x1b[?1049l" in output, "Native setup did not restore alternate screen"
finally:
    if status is None:
        try: os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError: pass
        os.waitpid(pid, 0)
    os.close(fd)
`, process.execPath, cli], { cwd: workspace, env: nativeEnv, encoding: "utf8", timeout: 20000 });
    assert.equal(nativeSmoke.status, 0, `Native setup PTY smoke failed: ${nativeSmoke.stderr}`);
    process.stdout.write(nativeSmoke.stdout);
    assert.deepEqual(readdirSync(workspace), [], "Cancelled native setup wrote workspace files");
    const guided = run([cli, "setup"], workspace, { ALFRED_INSTALL_APP_TUI_EVENTS: "set:edition=coding,set:harnesses=none,set:profiles=false,set:name=guided-smoke,set:apply=false,submit" });
    assert.match(guided, /ALFRED SUITE INSTALL PREVIEW/);
    assert.ok(!existsSync(join(workspace, ".alfred")), "Setup preview wrote workspace configuration");
    // Exercise the shipped bridge and real adapters, not checkout imports or a
    // synthetic manifest. Preparation alone must never install live artifacts.
    const activationWorkspace = join(temporary, "activation project");
    mkdirSync(activationWorkspace);
    const activationSmoke = run(["--input-type=module", "-e", `
      import assert from 'node:assert/strict';
      import { existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
      import { createHash } from 'node:crypto';
      import { join } from 'node:path';
      import { pathToFileURL } from 'node:url';
      const runtime = ${JSON.stringify(runtime)};
      const { createSession, schema } = await import(pathToFileURL(join(runtime, 'scripts/setup/bridge.mjs')));
      const session = createSession({ installRoot: runtime });
      const selection = { edition: 'coding', harnesses: ['codex-cli', 'codex-app', 'opencode'], memory: 'decide-later', name: 'packaged-activation', path: runtime, profiles: false };
      const request = (id, operation, extra = {}) => ({ schema, id, operation, selection, ...extra });
      const p = await session(request('p', 'preview')); assert.equal(p.ok, true, JSON.stringify(p));
      const a = await session(request('a', 'apply', { previewToken: p.data.previewToken, confirmed: true }));
      assert.equal(a.data?.status, 'activation_review', JSON.stringify(a));
      assert.equal(existsSync('.agents'), false); assert.equal(existsSync('.opencode'), false);
      const installed = await session(request('install', 'activate', { previewToken: a.data.previewToken, confirmed: true }));
      assert.equal(installed.data?.status, 'activation_verified', JSON.stringify(installed));
      for (const path of ['.agents/skills/alfred/SKILL.md', '.codex/agents/developer.toml', '.opencode/skills/alfred/SKILL.md', '.opencode/commands/alfred.md']) assert.ok(existsSync(path), path);
      assert.equal(existsSync(join(runtime, '.agents')), false);
      assert.equal(installed.data.traceEvents[0].provider_calls, 0);
      const receipt = '.alfred/setup/installation.json';
      assert.ok(existsSync(receipt), 'Initial activation must record an installation receipt');
      // Recreate the pre-receipt1.0.1 layout, with an actual older agent body.
      // All changes are confined to this owned fixture; runtime bytes stay intact.
      const target = '.codex/agents/developer.toml';
      const expected = readFileSync(target, 'utf8');
      const older = expected + String.fromCharCode(10) + '# Prior installed release behavior' + String.fromCharCode(10);
      writeFileSync(target, older);
      const generation = readdirSync('.alfred/setup/previews')[0];
      for (const name of ['codex-install', 'codex-cli-install', 'codex-app-install']) {
        const dir = join('.alfred/setup/previews', generation, name);
        const manifestPath = join(dir, 'activation-manifest.json');
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        const artifact = manifest.files.find(file => file.target === target);
        writeFileSync(join(dir, artifact.source), older);
        artifact.sha256 = createHash('sha256').update(older).digest('hex');
        writeFileSync(manifestPath, JSON.stringify(manifest));
      }
      unlinkSync(receipt);
      const upgrade = createSession({ installRoot: runtime });
      const discovered = await upgrade({ schema, id: 'discover-update', operation: 'discover' });
      assert.equal(discovered.data.project.status, 'legacy', JSON.stringify(discovered));
      const saved = discovered.data.defaults;
      const check = await upgrade({ schema, id: 'check-update', operation: 'check-update' });
      assert.equal(check.data.canUpgrade, false, 'Offline smoke must never request Brew');
      const review = await upgrade({ schema, id: 'review-update', operation: 'project-preview', selection: saved });
      assert.equal(review.data.status, 'project_review', JSON.stringify(review));
      const updated = await upgrade({ schema, id: 'apply-update', operation: 'project-apply', selection: saved, previewToken: review.data.previewToken, confirmed: true });
      assert.equal(updated.data.status, 'project_verified', JSON.stringify(updated));
      assert.equal(readFileSync(target, 'utf8'), expected);
      assert.equal(JSON.parse(readFileSync(receipt)).integrationVersion, discovered.data.version);
      const again = await upgrade({ schema, id: 'current-update', operation: 'project-preview', selection: saved });
      assert.equal(again.data.status, 'project_current', JSON.stringify(again));
      console.log('Packaged two-stage activation, legacy migration and project update verified');
    `], activationWorkspace);
    process.stdout.write(activationSmoke);
    const withoutPackages = (names, verify) => {
      const moved = [];
      try {
        for (const name of names) {
          const source = join(runtime, 'packages', name), hidden = join(temporary, `absent-${name}`);
          renameSync(source, hidden); moved.push([source, hidden]);
        }
        return verify();
      } finally { for (const [source, hidden] of moved.reverse()) renameSync(hidden, source); }
    };
    // Exercise the actual compiled server and shipped frontend without either peer.
    withoutPackages(['memory-server', 'memory', 'memory-client', 'memory-mcp', 'agent-harness'], () => {
      assert.match(run([cli, 'workspace', '--help']), /Workspace/);
      process.stdout.write(run(['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { pathToFileURL } from 'node:url';
        const { startWorkspace } = await import(pathToFileURL(${JSON.stringify(join(runtime, 'packages/workspace/dist/server/server/index.js'))}));
        const { verifyWorkspaceNative } = await import(pathToFileURL(${JSON.stringify(join(runtime, 'scripts/verify-workspace-native.mjs'))}));
        const running = await startWorkspace({ env: { ...process.env,
          ALFRED_WORKSPACE_HOST: '127.0.0.1', ALFRED_WORKSPACE_PORT: '0',
          ALFRED_WORKSPACE_DATA_DIR: ${JSON.stringify(join(temporary, 'workspace state'))},
          ALFRED_WORKSPACE_ACCESS_TOKEN: 'packaged-workspace-fixture',
        } });
        try {
          const page = await fetch(running.address, { signal: AbortSignal.timeout(5000) });
          assert.equal(page.status, 200);
          const html = await page.text();
          const asset = html.match(/src="([^" ]+\\.js)"/)?.[1];
          assert.ok(asset, 'Packaged frontend has no JavaScript asset');
          const script = await fetch(new URL(asset, running.address), { signal: AbortSignal.timeout(5000) });
          assert.equal(script.status, 200); assert.ok((await script.text()).length > 1000);
          assert.equal((await fetch(running.address + '/api/state')).status, 401);
          if (${workspaceBrowser}) {
            // Resolve the browser driver only from the extracted production runtime.
            const { chromium } = await import(pathToFileURL(${JSON.stringify(join(runtime, 'node_modules/playwright/index.mjs'))}));
            const browser = await chromium.launch({ timeout: 10000 });
            try {
              const context = await browser.newContext({ serviceWorkers: 'block' });
              const origin = new URL(running.address).origin;
              const errors = [];
              await context.route('**/*', route => {
                if (new URL(route.request().url()).origin === origin) return route.continue();
                errors.push('Unexpected browser request to ' + new URL(route.request().url()).origin);
                return route.abort();
              });
              await context.routeWebSocket('**/*', socket => {
                if (new URL(socket.url()).host === new URL(origin).host) socket.connectToServer();
                else {
                  errors.push('Unexpected external browser WebSocket');
                  return socket.close();
                }
              });
              await context.addInitScript(() => {
                localStorage.setItem('alfred.language', 'en');
                localStorage.setItem('alfred.notifications.prompted', 'true');
              });
              const page = await context.newPage();
              page.on('pageerror', error => errors.push(error.message));
              let waitingForLogin = true;
              page.on('console', message => {
                if (message.type() !== 'error') return;
                // The initial session probe is deliberately unauthenticated.
                if (waitingForLogin && message.location().url === origin + '/api/state' && /\\b401\\b/.test(message.text())) return;
                errors.push(message.text());
              });
              try {
                await page.goto(origin, { timeout: 5000 });
                await page.getByLabel('Connection code').fill('packaged-workspace-fixture', { timeout: 5000 });
                waitingForLogin = false;
                await page.getByRole('button', { name: 'Enter my workspace' }).click({ timeout: 5000 });
                await page.getByRole('heading', { name: 'A place for your ideas.', exact: true }).waitFor({ timeout: 5000 });
                assert.equal((await page.request.get(origin + '/api/state', { timeout: 5000 })).status(), 200);
              } finally {
                assert.deepEqual(errors, [], 'Packaged Workspace emitted browser errors');
              }
              console.log('Packaged Workspace mounted and authenticated in Chromium');
            } finally { await browser.close(); }
          }
          await verifyWorkspaceNative(${JSON.stringify(join(runtime, 'node_modules'))}, process.env);
          console.log('Packaged Workspace web, assets and native PTY verified without Memory or Agent Harness');
        } finally { await running.stop(); }
      `], workspace, { ORCA_BACKGROUND_LAUNCH: '1', ...(workspaceBrowser && { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) }));
    });
    withoutPackages(['workspace', 'memory-server', 'agent-harness'], () => {
      assert.equal(run([cli, 'version']).trim(), `alfred ${checked.manifest.version}`);
      assert.match(run([cli, '--help']), /Usage: alfred/);
    });
    const ptyPath = join(runtime, 'node_modules/node-pty'), absentPty = join(temporary, 'absent-node-pty');
    renameSync(ptyPath, absentPty);
    try {
      withoutPackages(['workspace', 'agent-harness'], () => {
        assert.equal(JSON.parse(run([cli, 'memory', 'init', '--profile=coding', '--name=standalone-memory', '--non-interactive'])).ok, true);
        assert.match(run([cli, 'memory', 'list']), /standalone-memory/);
        assert.match(run([join(runtime, 'packages/memory-server/scripts/memory.mjs'), 'version']), /^alfred-memory /);
      });
      withoutPackages(['workspace', 'memory-server', 'memory', 'memory-client', 'memory-mcp'], () => {
        const skills = JSON.parse(run([cli, 'harness', 'skills', 'list', '--cwd', workspace, '--scope', 'project', '--json']));
        assert.equal(skills.status, 'ok'); assert.equal(skills.provider_calls, 0);
        assert.match(run([join(runtime, 'packages/agent-harness/scripts/cli.mjs'), '--help']), /Agent Harness/);
      });
    } finally { renameSync(absentPty, ptyPath); }
    const shared = join(temporary, "instructions.json"), playbook = join(temporary, "playbook.txt");
    atomic(playbook, Buffer.from("Reviewed shared instructions\n"));
    atomic(shared, Buffer.from(JSON.stringify({ version: 1, instructions: [{ id: "direct", action: "load", scope: "project", disposition: "execute", option: "playbook" }], options: [{ id: "playbook", action: "load", scope: "project", contract: "read-text-v1", source: playbook, digest: sha256(readFileSync(playbook)) }] })));
    assert.equal(JSON.parse(run([cli, "runtime", "init", "--instructions", shared])).initialized, true);
    const managed = JSON.parse(run([cli, "runtime", "run", "--action", "load", "--scope", "project", "--non-interactive"]));
    assert.equal(managed.result.content, "Reviewed shared instructions\n");
    assert.ok(existsSync(join(workspace, ".alfred/runtime/project.json")));
    assert.ok(!existsSync(join(runtime, ".alfred/runtime")), "Project state leaked into installed runtime");
    const initialized = JSON.parse(run([cli, "init", "--profile=coding", "--name", "runtime-smoke", "--non-interactive"]));
    assert.equal(initialized.ok, true);
    assert.match(run([cli, "list"]), /runtime-smoke/);
    assert.ok(existsSync(join(home, "registry.sqlite")), "CLI did not create isolated SQLite registry");

    run(["--input-type=module", "-e", `
      import { createRequire } from 'node:module';
      import { pathToFileURL } from 'node:url';
      const require = createRequire(process.cwd() + '/package.json');
      for (const name of ['pg', 'nodemailer', '@modelcontextprotocol/sdk/server/mcp.js', 'zod/v4', '@alfred-labs/memory-client', '@alfred-labs/memory-mcp']) {
        const path = require.resolve(name);
        if (!path.startsWith(process.cwd() + '/node_modules/')) throw new Error('Dependency escaped runtime: ' + name);
        await import(pathToFileURL(path).href);
      }
      const { buildCodexInstallPreview } = await import('./packages/codex-adapter/src/runtime.js');
      const { buildOpencodeInstallPreview } = await import('./packages/opencode-adapter/src/runtime.js');
      const { buildPiInstallPreview } = await import('./packages/pi-adapter/src/runtime.js');
      for (const build of [buildCodexInstallPreview, buildOpencodeInstallPreview, buildPiInstallPreview]) {
        const preview = build({ root: process.cwd(), projectRoot: process.cwd() });
        if (!preview.files.some(file => file.kind === 'agent') || !preview.files.some(file => ['skill', 'skills-registry'].includes(file.kind))) throw new Error('Incomplete coding preview');
      }
    `], runtime);

    const reserve = createServer();
    await new Promise((done, reject) => { reserve.once("error", reject); reserve.listen(0, "127.0.0.1", done); });
    const port = reserve.address().port;
    await new Promise((done) => reserve.close(done));
    const origin = `http://127.0.0.1:${port}`;
    service = spawn(process.execPath, [cli, "serve"], { cwd: runtime, env: { ...env, ALFRED_MEMORY_BIND: "127.0.0.1", ALFRED_MEMORY_PORT: String(port), ALFRED_MEMORY_REQUIRE_AUTH: "true" }, stdio: ["ignore", "pipe", "pipe"] });
    service.stdout.on("data", () => {});
    service.stderr.on("data", (chunk) => { serviceStderr += chunk; });
    serviceClosed = new Promise((done) => service.once("close", (code, signal) => done({ code, signal })));
    let spawnError;
    service.once("error", (error) => { spawnError = error; });
    let healthy = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (spawnError) throw spawnError;
      assert.equal(service.exitCode, null, `alfred serve exited before readiness: ${serviceStderr}`);
      try {
        const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) });
        if (response.status === 200 && (await response.json()).status === "ok") { healthy = true; break; }
      } catch {}
      await delay(50);
    }
    assert.ok(healthy, `alfred serve failed readiness: ${serviceStderr}`);
    for (const path of ["/console/", "/openapi.yaml", "/.well-known/oauth-protected-resource/mcp"]) {
      const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200, `Runtime HTTP surface unavailable: ${path}`);
      const body = await response.text();
      assert.ok(body.length > 20, `Runtime HTTP surface empty: ${path}`);
    }
    const anonymousMemories = await fetch(`${origin}/memories`, { signal: AbortSignal.timeout(5000) });
    assert.equal(anonymousMemories.status, 401, "Memory data must require the generated tenant credential");
    const httpCreatedResponse = await fetch(`${origin}/memories`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": initialized.api_key }, body: JSON.stringify({ type: "fact", content: "HTTP runtime evidence", source: "isolated-qa" }), signal: AbortSignal.timeout(5000) });
    const httpCreated = await httpCreatedResponse.json();
    assert.equal(httpCreatedResponse.status, 201, "Packaged HTTP create failed: " + JSON.stringify(httpCreated));
    assert.ok(httpCreated.id, "Packaged HTTP create did not return a memory ID");
    // The packaged SDK client launches the packaged MCP CLI, which calls the
    // running packaged HTTP server and its real temporary SQLite store.
    run(["--input-type=module", "-e", `
      import assert from 'node:assert/strict';
      import { Client } from '@modelcontextprotocol/sdk/client/index.js';
      import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
      const client = new Client({ name: 'runtime-smoke', version: '1.0.0' });
      const transport = new StdioClientTransport({ command: process.execPath, args: [process.cwd() + '/packages/memory-mcp/src/cli.js'], cwd: process.cwd(), env: process.env, stderr: 'pipe' });
      try {
        await client.connect(transport);
        assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['memory_search', 'memory_capture', 'memory_create', 'memory_update', 'memory_delete', 'memory_list']);
        const call = async (name, args) => {
          const result = await client.callTool({ name, arguments: args });
          assert.ok(!result.isError, 'Packaged MCP tool failed: ' + name + ' ' + JSON.stringify(result));
          return result.structuredContent;
        };
        const skipped = await call('memory_capture', { candidate: { content: 'Temporary smoke', source: 'user' }, context: { evidence: 'Temporary smoke', origin: 'user', persistenceDisabled: true } });
        assert.equal(skipped.status, 'skipped');
        const created = await call('memory_create', { type: 'fact', content: 'Runtime smoke evidence', source: 'isolated-qa' });
        assert.ok(created.id);
        assert.ok((await call('memory_list', {})).items.some(item => item.id === created.id));
        await call('memory_update', { id: created.id, patch: { content: 'Updated runtime evidence' } });
        assert.ok((await call('memory_search', { q: 'Updated runtime evidence' })).items.some(item => item.id === created.id));
        assert.equal((await call('memory_delete', { id: created.id })).deleted, true);
        assert.ok(!(await call('memory_list', {})).items.some(item => item.id === created.id));
      } finally { await client.close(); }
    `], runtime, { ALFRED_MEMORY_BASE_URL: origin, ALFRED_MEMORY_API_KEY: initialized.api_key });
    assert.ok(!existsSync(deniedNetwork), "Runtime attempted a blocked network/package operation");
    assert.ok(!existsSync(join(home, ".codex")) && !existsSync(join(home, ".config")), "Smoke wrote live harness configuration");
    service.kill("SIGTERM");
    const stopped = await Promise.race([serviceClosed, delay(5000).then(() => null)]);
    assert.equal(stopped?.code, 0, "Packaged HTTP server did not shut down cleanly");
    service = null;
    process.stdout.write(`${JSON.stringify({ status: "pass", verification: "anonymous-local-http,archive-integrity,relocated-wrapper,CLI,managed-runtime-project-isolation,native-Go-setup-PTY-cancel,guided-setup-preview,packaged-reviewed-harness-activation,legacy-project-update,SQLite,MCP-stdio-CRUD,live-HTTP,dependencies,coding-previews,independent-capabilities,Workspace-web-assets,native-Workspace-PTY" + (workspaceBrowser ? ",Workspace-Chromium" : ""), version: checked.manifest.version, sha256: sha256(archive), workspace_browser: workspaceBrowser ? "pass" : "not-requested", public_github_install: "pending-publication-approval", external_network_attempts: 0, provider_calls: 0 })}\n`);
  } finally {
    if (service) { service.kill("SIGKILL"); await serviceClosed; }
    await new Promise((done) => server.close(done));
    rmSync(temporary, { recursive: true, force: true });
  }
}
