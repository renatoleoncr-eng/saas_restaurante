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

describe('print-agent v1.4.0 local precheck', () => {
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
                        {
                            id: 101,
                            printerKey: 'cocina',
                            printerConfig: { type: 'ethernet', path: '999.999.1.1' },
                            hexData: '1b40'
                        },
                        {
                            id: 102,
                            printerKey: 'caja',
                            printerConfig: { type: 'usb', path: '' },
                            hexData: '1b40'
                        }
                    ]));
                } else {
                    res.end('[]');
                }
                return;
            }
            if (req.url.startsWith('/api/config/printers/jobs/') && req.url.endsWith('/ack')) {
                const parsed = JSON.parse(body || '{}');
                acks.push({ url: req.url, ...parsed });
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
            await Promise.race([
                done,
                new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout waiting for precheck acks')), 10000))
            ]);
            assert.equal(acks.length, 2);
            assert.equal(acks[0].success, false);
            assert.ok(acks[0].error.startsWith('invalid_ip:'), `Unexpected error: ${acks[0].error}`);
            assert.equal(acks[1].success, false);
            assert.equal(acks[1].error, 'usb_path_empty');
        } finally {
            await new Promise(r => {
                if (child.exitCode !== null) return r();
                child.once('exit', r);
                child.kill();
                setTimeout(r, 1000);
            });
            server.closeAllConnections?.();
            await new Promise(r => server.close(r));
            try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_) {}
        }
    });
});
