// ==============================================================
// File: auto-healer/server.js
// Autonomous SSH-based incident recovery webhook receiver.
//
// Receives Alertmanager webhook payloads, extracts the target
// server IP from labels (supports both Prometheus `instance`
// and Loki `host` label schemas), and executes the heal_action
// annotation command via PKI-authenticated SSH.
//
// Rate-limiter: an in-memory Map tracks how many restarts have
// been attempted per host in the last 15 minutes. After 3 attempts
// the healer backs off and logs a human-intervention warning,
// preventing infinite restart loops (Bug 38 class).
// ==============================================================

const express = require('express');
const { Client } = require('ssh2');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

// ── SSH key loaded ONCE at startup, not per-request (Bug 30 fix) ──
const SSH_KEY_PATH = process.env.SSH_KEY_PATH || '/etc/ssh_keys/id_rsa';
let SSH_PRIVATE_KEY;
try {
    SSH_PRIVATE_KEY = fs.readFileSync(SSH_KEY_PATH);
    console.log(`[Auto-Healer] SSH private key loaded from ${SSH_KEY_PATH}`);
} catch (err) {
    if (process.env.NODE_ENV === 'production') {
        console.error(`[Auto-Healer] FATAL: Cannot read SSH key at ${SSH_KEY_PATH}:`, err.message);
        process.exit(1);
    } else {
        console.warn(`[Auto-Healer] WARNING: Cannot read SSH key at ${SSH_KEY_PATH}: ${err.message}. Entering SIMULATION mode.`);
    }
}

const SSH_USER = process.env.SSH_USER || 'deploy';
const SSH_PORT = parseInt(process.env.SSH_PORT || '22', 10);
const SSH_READY_TIMEOUT = parseInt(process.env.SSH_READY_TIMEOUT || '30000', 10);
const MAX_HEALS_PER_WINDOW = parseInt(process.env.MAX_HEALS_PER_WINDOW || '3', 10);
const RATE_WINDOW_MS = parseInt(process.env.RATE_WINDOW_MS || String(15 * 60 * 1000), 10);

// ── In-memory rate limiter: { ip -> [timestamp, ...] } ────────
const healAttempts = new Map();

function isRateLimited(ip) {
    const now = Date.now();
    const attempts = (healAttempts.get(ip) || []).filter(ts => now - ts < RATE_WINDOW_MS);
    healAttempts.set(ip, attempts);
    if (attempts.length >= MAX_HEALS_PER_WINDOW) {
        return true;
    }
    attempts.push(now);
    healAttempts.set(ip, attempts);
    return false;
}

// ── SSH executor with exponential backoff retry ────────────────
function executeOverSSH(host, command, attempt = 1) {
    return new Promise((resolve, reject) => {
        const conn = new Client();

        conn.on('ready', () => {
            console.log(`[Auto-Healer] SSH connected to ${host}. Executing: ${command}`);
            conn.exec(command, (err, stream) => {
                if (err) {
                    conn.end();
                    return reject(err);
                }

                let stdout = '';
                let stderr = '';

                stream
                    .on('close', (code) => {
                        conn.end();
                        if (code === 0) {
                            console.log(`[Auto-Healer] ✅ Success on ${host}. Exit code: ${code}`);
                            resolve({ stdout, stderr, code });
                        } else {
                            reject(new Error(`Command exited with code ${code}. STDERR: ${stderr}`));
                        }
                    })
                    .on('data', (data) => { stdout += data; })
                    .stderr.on('data', (data) => { stderr += data; });
            });
        });

        conn.on('error', async (err) => {
            if (attempt < 3) {
                const delay = attempt * 5000; // 5s, 10s
                console.warn(`[Auto-Healer] SSH attempt ${attempt} to ${host} failed: ${err.message}. Retrying in ${delay / 1000}s...`);
                await new Promise(r => setTimeout(r, delay));
                return executeOverSSH(host, command, attempt + 1).then(resolve).catch(reject);
            }
            reject(err);
        });

        conn.connect({
            host,
            port: SSH_PORT,
            username: SSH_USER,
            privateKey: SSH_PRIVATE_KEY,
            readyTimeout: SSH_READY_TIMEOUT,
        });
    });
}

// ── Webhook endpoint ───────────────────────────────────────────
app.post('/heal', async (req, res) => {
    try {
        const alerts = req.body.alerts;
        if (!alerts || alerts.length === 0) {
            return res.status(200).send('No alerts received.');
        }

        const firingAlerts = alerts.filter(a => a.status === 'firing');
        if (firingAlerts.length === 0) {
            return res.status(200).send('No firing alerts to process.');
        }

        console.log(`[Auto-Healer] Received ${firingAlerts.length} firing alert(s).`);

        for (const alert of firingAlerts) {
            const alertName = alert.labels?.alertname || 'Unknown';

            // Bug 2 fix: support both Prometheus `instance` and Loki `host` labels
            const instance = alert.labels?.instance || alert.labels?.host;
            if (!instance) {
                console.error(`[Auto-Healer] SKIP: Alert "${alertName}" has no instance or host label.`);
                continue;
            }

            // Strip port if present (e.g., "10.10.10.55:9100" → "10.10.10.55")
            const host = instance.split(':')[0];

            const action = alert.annotations?.heal_action || 'pm2 restart all';

            console.log(`[Auto-Healer] 🚨 ALERT: ${alertName} | Target: ${host} | Action: ${action}`);

            // Rate limiter check
            if (isRateLimited(host)) {
                console.error(
                    `[Auto-Healer] ⛔ RATE LIMIT: ${host} has been restarted ${MAX_HEALS_PER_WINDOW}+ times ` +
                    `in the last ${RATE_WINDOW_MS / 60000} minutes. ` +
                    `HUMAN INTERVENTION REQUIRED. Skipping autonomous action.`
                );
                continue;
            }

            try {
                const start = Date.now();
                if (!SSH_PRIVATE_KEY) {
                    console.log(`[Auto-Healer] [SIMULATION] Simulating execution of action "${action}" on host ${host}...`);
                    await new Promise(resolve => setTimeout(resolve, 500));
                } else {
                    await executeOverSSH(host, action);
                }
                const mttr = ((Date.now() - start) / 1000).toFixed(1);
                console.log(`[Auto-Healer] ✅ Recovery complete for ${host}. MTTR: ${mttr}s`);
            } catch (sshErr) {
                console.error(`[Auto-Healer] ❌ SSH execution failed for ${host}:`, sshErr.message);
            }
        }

        res.status(200).send('Webhook processed.');
    } catch (error) {
        console.error('[Auto-Healer] Unhandled error processing webhook:', error.message);
        res.status(500).send('Internal Server Error');
    }
});

// ── Health endpoint ────────────────────────────────────────────
app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));

const PORT = process.env.PORT || 8081;
app.listen(PORT, () => {
    console.log(`[Auto-Healer] Service listening on port ${PORT}`);
});
