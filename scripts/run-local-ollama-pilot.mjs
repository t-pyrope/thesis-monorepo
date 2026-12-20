// Real browser -> local Next serverless route -> Ollama. No cloud AI fallback.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createSession } from '../packages/backend-common/dist/session.js';

const root = process.cwd();
// Keep macOS awake while a long local inference request is in flight.
const awake = spawn('/usr/bin/caffeinate', ['-i', '-s', '-w', String(process.pid)], {stdio: 'ignore'});
const require = createRequire(path.join(root, 'apps/frontend/package.json'));
require('@next/env').loadEnvConfig(path.join(root, 'apps/frontend'));
Object.assign(process.env, {
  BACKEND_MODE: 'serverless', AI_PROVIDER: 'ollama', AI_MODEL: 'qwen3:8b-q8_0',
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434', OLLAMA_NUM_CTX: '40960',
  OPENAI_API_KEY: '', AI_GATEWAY_API_KEY: '',
  SESSION_SECRET: randomBytes(48).toString('hex'),
});
const dir = path.join(root, 'experiments/ollama-q8', `pilot-${Date.now()}`);
await fs.mkdir(dir, {recursive: true});
const write = (name, value) => fs.writeFile(path.join(dir, name), JSON.stringify(value, null, 2));
const pdfDir = '/Users/begaiym/Downloads/PEF závěrečné práce';
const names = Array.from({length: 5}, (_, i) => `zaverecna_prace (${i + 1}).pdf`);
const manifest = [];
for (const name of names) {
  const data = await fs.readFile(path.join(pdfDir, name));
  manifest.push({name, size: data.length, sha256: createHash('sha256').update(data).digest('hex')});
}
await write('config.json', {mode: 'serverless', protocol: 'batch-v1-multipart',
  model: process.env.AI_MODEL, numCtx: 40960, temperature: 0, think: 'model default',
  profile: 'czu.pef.bakalarka', assignment: '', warmup: 0, repeats: 1, concurrency: 1,
  note: 'Local production Next runtime; cloud Upstash rate limiter retained. Not a Vercel cold-start benchmark.',
  revision: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim(), documents: manifest});
console.log(`Output: ${dir}`);
const deadline = Date.now() + 40 * 60_000;
for (;;) {
  try { execFileSync('ollama', ['show', process.env.AI_MODEL], {stdio: 'pipe'}); break; }
  catch { if (Date.now() > deadline) throw new Error('Model download did not finish in 40 minutes'); }
  await new Promise(resolve => setTimeout(resolve, 10_000));
}
await fs.writeFile(path.join(dir, 'model.txt'), execFileSync('ollama', ['show', process.env.AI_MODEL]));
const serverLog = await fs.open(path.join(dir, 'server.log'), 'a');
const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-p', '3227'], {
  cwd: path.join(root, 'apps/frontend'), env: process.env, stdio: ['ignore', serverLog.fd, serverLog.fd],
});
let browser;
const results = [];
try {
  const origin = 'http://localhost:3227';
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error(`Next exited: ${server.exitCode}`);
    try { if ((await fetch(`${origin}/login`)).ok) {ready = true; break;} } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error('Next readiness timed out');
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  browser = await chromium.launch({headless: true, channel: 'chrome', args: [
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  ]});
  const context = await browser.newContext();
  await context.addCookies([{name: '__Host-app-session', value: createSession(),
    domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax'}]);
  const page = await context.newPage();
  await page.goto(`${origin}/measurements/runner.html`);
  if (new URL(page.url()).pathname === '/login') throw new Error('Local session rejected');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  for (const event of ['requestWillBeSent', 'responseReceived', 'loadingFinished', 'loadingFailed']) {
    cdp.on(`Network.${event}`, data => {
      // Avoid recording cookies, headers or uploaded PDF content.
      const record = {event, requestId: data.requestId, timestamp: data.timestamp,
        url: data.request?.url ?? data.response?.url, status: data.response?.status,
        encodedDataLength: data.encodedDataLength, errorText: data.errorText};
      fs.appendFile(path.join(dir, 'browser-network.jsonl'), JSON.stringify(record) + '\n').catch(() => {});
    });
  }
  for (const [index, name] of names.entries()) {
    console.log(`Starting ${index + 1}/5: ${name}`);
    const bytes = await fs.readFile(path.join(pdfDir, name));
    const outcome = await page.evaluate(async ({name, base64}) => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const form = new FormData();
      form.append('documents', new File([bytes], name, {type: 'application/pdf'}));
      form.append('rules', 'czu.pef.bakalarka'); form.append('assignment', '');
      const startedAt = new Date().toISOString(), start = performance.now();
      try {
        const response = await fetch('/api/analyze', {method: 'POST', body: form});
        const text = await response.text();
        let body; try {body = JSON.parse(text);} catch {body = {unparsed: text};}
        const success = response.ok && !!body[name]?.pdf && !!body[name]?.ai;
        return {name, startedAt, elapsedMs: performance.now() - start, status: response.status,
          requestId: response.headers.get('x-analysis-request-id'), success, body};
      } catch (error) {return {name, startedAt, elapsedMs: performance.now() - start,
        success: false, outcome: 'unknown', error: error.message};}
    }, {name, base64: bytes.toString('base64')});
    results.push(outcome); await write(`document-${index + 1}.json`, outcome);
    await write('summary.json', {completed: results.length === 5, results: results.map(({body, ...rest}) => rest)});
    console.log(`Finished ${index + 1}/5: HTTP ${outcome.status}, ${Math.round(outcome.elapsedMs / 1000)}s, success=${outcome.success}`);
    if (outcome.outcome === 'unknown' || [502, 503, 504].includes(outcome.status)) break;
  }
} finally {
  await browser?.close(); server.kill('SIGTERM'); await serverLog.close(); awake.kill();
}
if (results.length !== 5 || results.some(r => !r.success)) process.exitCode = 1;
