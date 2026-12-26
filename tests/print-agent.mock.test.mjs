import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_AGENT_PATH = path.resolve(__dirname, '..', 'print-agent.js');

function createTempAgentDir(configJsonText = null) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'print-agent-test-'));
    const tempAgent = path.join(tempDir, 'print-agent.js');
    fs.copyFileSync(REPO_AGENT_PATH, tempAgent);
    if (configJsonText !== null) {
        fs.writeFileSync(path.join(tempDir, 'print-agent.config.json'), configJsonText, 'utf8');
    }
    return { tempDir, tempAgent };
}

function startMockServer(handler) {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => handler(req, res, body));
        });
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, url: `http://127.0.0.1:${port}` });
        });
    });
}

function waitWithTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        new Promise((_, rej) => {
            timer = setTimeout(() => rej(new Error(`Timeout waiting for ${label}`)), ms);
        })
    ]);
}

async function cleanup(child, server, tempDir) {
    await new Promise(r => {
        if (!child || child.exitCode !== null) return r();
        const t = setTimeout(r, 1000);
        child.once('exit', () => { clearTimeout(t); r(); });
        child.kill();
    });
    if (server) {
        server.closeAllConnections?.();
        await new Promise(r => server.close(r));
    }
    if (tempDir) {
        try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_) {}
    }
}

describe('print-agent v1.4.0 local precheck & Bearer auth', () => {
    it('rejects invalid ethernet IP and empty USB path locally via /ack without invoking PowerShell', async () => {
        const { tempDir, tempAgent } = createTempAgentDir();
        const acks = [];
        let served = false;
        let resolveDone;
        const done = new Promise(r => { resolveDone = r; });

        const { server, url } = await startMockServer((req, res, body) => {
            if (req.url.startsWith('/api/config/printers/pending')) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                if (!served) {
                    served = true;
                    res.end(JSON.stringify([
                        { id: 101, printerKey: 'cocina', printerConfig: { type: 'ethernet', path: '999.999.1.1' }, hexData: '1b40' },
                        { id: 102, printerKey: 'caja', printerConfig: { type: 'usb', path: '' }, hexData: '1b40' }
                    ]));
                } else {
                    res.end('[]');
                }
                return;
            }
            if (req.url.startsWith('/api/config/printers/jobs/') && req.url.endsWith('/ack')) {
                acks.push({ url: req.url, ...JSON.parse(body || '{}') });
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true }));
                if (acks.length >= 2) resolveDone();
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
        });

        const child = spawn(process.execPath, [tempAgent, url], { cwd: tempDir, stdio: 'ignore' });
        try {
            await waitWithTimeout(done, 10000, 'precheck acks');
            assert.equal(acks.length, 2);
            assert.equal(acks[0].success, false);
            assert.ok(acks[0].error.startsWith('invalid_ip:'));
            assert.equal(acks[1].success, false);
            assert.equal(acks[1].error, 'usb_path_empty');
        } finally {
            await cleanup(child, server, tempDir);
        }
    });

    it('sends Authorization: Bearer on /pending, /agent-ping and /ack and never logs the token', async () => {
        const { tempDir, tempAgent } = createTempAgentDir();
        const seenAuth = { pending: null, ping: null, ack: null };
        let served = false;
        let resolveDone;
        const done = new Promise(r => { resolveDone = r; });

        const checkDone = () => {
            if (seenAuth.pending && seenAuth.ping && seenAuth.ack) resolveDone();
        };

        const { server, url } = await startMockServer((req, res) => {
            const auth = req.headers['authorization'] || '';
            if (req.url.startsWith('/api/config/printers/pending')) {
                seenAuth.pending = auth;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                if (!served) {
                    served = true;
                    res.end(JSON.stringify([
                        { id: 201, printerKey: 'caja', printerConfig: { type: 'usb', path: '' }, hexData: '1b40' }
                    ]));
                } else {
                    res.end('[]');
                }
                checkDone();
                return;
            }
            if (req.url === '/api/config/printers/agent-ping') {
                seenAuth.ping = auth;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true }));
                checkDone();
                return;
            }
            if (req.url.endsWith('/ack')) {
                seenAuth.ack = auth;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true }));
                checkDone();
                return;
            }
            res.writeHead(200);
            res.end('{}');
        });

        const child = spawn(process.execPath, [tempAgent, url], {
            cwd: tempDir,
            env: { ...process.env, PRINT_AGENT_TOKEN: 'pa_test_secret_token_xyz' },
            stdio: 'ignore'
        });

        try {
            await waitWithTimeout(done, 10000, 'Bearer auth on all 3 endpoints');
            assert.equal(seenAuth.pending, 'Bearer pa_test_secret_token_xyz');
            assert.equal(seenAuth.ping, 'Bearer pa_test_secret_token_xyz');
            assert.equal(seenAuth.ack, 'Bearer pa_test_secret_token_xyz');

            const logPath = path.join(tempDir, 'print-agent.log');
            const logContent = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
            assert.equal(logContent.includes('pa_test_secret_token_xyz'), false, 'Token must never appear in print-agent.log');
        } finally {
            await cleanup(child, server, tempDir);
        }
    });

    it('backs off ~60s on 401 (only 1 poll & <=1 ping in 2.5s) and logs [AUTH] without leaking token', async () => {
        const { tempDir, tempAgent } = createTempAgentDir();
        let pendingCalls = 0;
        let pingCalls = 0;

        const { server, url } = await startMockServer((req, res) => {
            if (req.url.startsWith('/api/config/printers/pending')) {
                pendingCalls++;
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ code: 'AGENT_TOKEN_INVALID' }));
                return;
            }
            if (req.url === '/api/config/printers/agent-ping') {
                pingCalls++;
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ code: 'AGENT_TOKEN_INVALID' }));
                return;
            }
            res.writeHead(401);
            res.end('{}');
        });

        const child = spawn(process.execPath, [tempAgent, url], {
            cwd: tempDir,
            env: { ...process.env, PRINT_AGENT_TOKEN: 'pa_revoked_12345' },
            stdio: 'ignore'
        });

        try {
            await new Promise(r => setTimeout(r, 2500));
            assert.equal(pendingCalls, 1, `Expected 1 poll on 401 backoff, got ${pendingCalls}`);
            assert.ok(pingCalls <= 1, `Expected <=1 ping on 401 backoff, got ${pingCalls}`);

            const logContent = fs.readFileSync(path.join(tempDir, 'print-agent.log'), 'utf8');
            assert.ok(logContent.includes('[AUTH]'), 'Expected [AUTH] message in log');
            assert.equal(logContent.includes('pa_revoked_12345'), false, 'Token must never appear in log');
        } finally {
            await cleanup(child, server, tempDir);
        }
    });

    it('reads serverUrl and token from UTF-8 BOM print-agent.config.json', async () => {
        let seenAuth = null;
        let resolveDone;
        const done = new Promise(r => { resolveDone = r; });

        const { server, url } = await startMockServer((req, res) => {
            if (req.url.startsWith('/api/config/printers/pending')) {
                seenAuth = req.headers['authorization'] || '';
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end('[]');
                resolveDone();
                return;
            }
            res.writeHead(200);
            res.end('{}');
        });

        const bomJson = '\uFEFF' + JSON.stringify({ serverUrl: url, token: 'pa_bom_token_999' });
        const { tempDir, tempAgent } = createTempAgentDir(bomJson);
        const child = spawn(process.execPath, [tempAgent], { cwd: tempDir, stdio: 'ignore' });

        try {
            await waitWithTimeout(done, 8000, 'BOM config poll');
            assert.equal(seenAuth, 'Bearer pa_bom_token_999');
        } finally {
            await cleanup(child, server, tempDir);
        }
    });
});
