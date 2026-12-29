import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

export async function startSecurityRulesEmulator(rules) {
  const tools = process.env.SECURITY_EMULATOR_TOOLS || process.env.OPERATIONS_EMULATOR_TOOLS
    || '/home/ubuntu/global-launch-readiness/operations/emulator-tools/node_modules';
  assert.ok(fs.existsSync(path.join(tools, '@firebase/rules-unit-testing/dist/esm/index.esm.js')),
    'Set SECURITY_EMULATOR_TOOLS to existing emulator-tools/node_modules (no cloud fallback)');
  const testing = await import(pathToFileURL(path.join(tools, '@firebase/rules-unit-testing/dist/esm/index.esm.js')));
  const sdk = await import(pathToFileURL(path.join(tools, 'firebase/firestore/dist/esm/index.esm.js')));
  const projectId = 'demo-saint-angels-shelf-security';
  let child, environment;
  let host = process.env.SECURITY_RULES_EMULATOR_HOST;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-security-emulator-'));
  const logPath = path.join(temp, 'emulator.log');
  const cleanup = async () => {
    if (environment) await environment.cleanup();
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(timer);
    }
  };
  try {
    if (host) {
      // Reuse only by explicit security-specific opt-in, never implicitly from
      // FIRESTORE_EMULATOR_HOST belonging to another concurrent suite.
      assert.match(host, /^(127\.0\.0\.1|localhost):[0-9]+$/, 'loopback emulator only');
    } else {
      const jar = process.env.SECURITY_FIRESTORE_EMULATOR_JAR
        || path.join(os.homedir(), '.cache/firebase/emulators/cloud-firestore-emulator-v1.20.2.jar');
      assert.ok(fs.existsSync(jar), 'Set SECURITY_FIRESTORE_EMULATOR_JAR to existing Firestore emulator JAR');
      const port = await freePort();
      host = `127.0.0.1:${port}`;
      const fd = fs.openSync(logPath, 'w');
      child = spawn('java', ['-Djava.net.preferIPv4Stack=true', '-jar', jar, '--host', '127.0.0.1',
        '--port', String(port), '--project_id', projectId, '--single_project_mode', 'true'],
      { cwd: temp, stdio: ['ignore', fd, fd] });
      fs.closeSync(fd);
      let spawnError;
      child.on('error', error => { spawnError = error; });
      const deadline = Date.now() + 45000;
      let ready = false;
      while (Date.now() < deadline) {
        if (spawnError) throw spawnError;
        if (child.exitCode !== null) throw Error(`Emulator exited: ${fs.readFileSync(logPath, 'utf8')}`);
        try { await fetch(`http://${host}/`, { signal: AbortSignal.timeout(500) }); ready = true; break; }
        catch { await new Promise(resolve => setTimeout(resolve, 150)); }
      }
      assert.equal(ready, true, `Emulator startup timed out; inspect ${logPath}`);
    }
    const [hostname, port] = host.split(':');
    environment = await testing.initializeTestEnvironment({ projectId,
      firestore: { host: hostname, port: Number(port), rules } });
    return { environment, sdk, testing, cleanup, host, projectId, logPath };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
