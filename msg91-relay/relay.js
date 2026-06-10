// ==============================================================
// File: msg91-relay/relay.js  →  email-relay/relay.js
// Replaced: SMS via MSG91 (commented-out stub, never worked)
// Replaced with: SMTP email relay via Nodemailer
//
// Receives Alertmanager webhook payloads and sends a rich HTML
// alert email to the configured recipient(s). Supports both
// Prometheus `instance` and Loki `host` label schemas.
// All credentials are injected via environment variables.
// ==============================================================

const express = require('express');
const nodemailer = require('nodemailer');
const app = express();
app.use(express.json());

// ── SMTP configuration — all values from environment variables ──
const SMTP_HOST     = process.env.SMTP_HOST     || 'smtp.hospital.internal';
const SMTP_PORT     = parseInt(process.env.SMTP_PORT || '587', 10);
const SMTP_SECURE   = process.env.SMTP_SECURE   === 'true';  // false = STARTTLS on 587
const SMTP_USER     = process.env.SMTP_USER     || 'fortress-alerts@hospital.internal';
const SMTP_PASS     = process.env.SMTP_PASS     || '';
const EMAIL_FROM    = process.env.EMAIL_FROM    || '"Fortress Alerts" <fortress-alerts@hospital.internal>';
const EMAIL_TO      = process.env.EMAIL_TO      || 'ranjith@dalvkot.com, samuel.p@dalvkot.com'; // comma-separated for multiple
const EMAIL_CC      = process.env.EMAIL_CC      || '';

// ── Create reusable Nodemailer transporter once at startup ──────
const transporter = nodemailer.createTransport({
    host:   SMTP_HOST,
    port:   SMTP_PORT,
    secure: SMTP_SECURE,
    auth: {
        user: SMTP_USER,
        pass: SMTP_PASS,
    },
    requireTLS: true,  // enforce STARTTLS on port 587
    tls: {
        rejectUnauthorized: false, // allow internal self-signed certs
    },
});

// Verify connection at startup
transporter.verify((err, success) => {
    if (err) {
        console.error('[Email-Relay] ⚠️  SMTP connection failed at startup:', err.message);
        console.error('[Email-Relay]    Emails will fail until SMTP is reachable.');
    } else {
        console.log('[Email-Relay] ✅ SMTP connection verified. Ready to send alerts.');
    }
});

// ── Build an HTML email body for an alert ─────────────────────
function buildHtml(alerts) {
    const rows = alerts.map(alert => {
        const name     = alert.labels?.alertname  || 'Unknown';
        const severity = alert.labels?.severity   || 'unknown';
        const instance = alert.labels?.instance   || alert.labels?.host || 'Unknown';
        const summary  = alert.annotations?.summary     || 'No summary provided.';
        const description = alert.annotations?.description || 'No description provided.';
        const startsAt = alert.startsAt ? new Date(alert.startsAt).toUTCString() : 'Unknown';

        const severityColor = {
            fatal:    '#dc2626',
            critical: '#dc2626',
            warning:  '#d97706',
            info:     '#2563eb',
        }[severity] || '#6b7280';

        return `
        <tr>
          <td style="padding:12px;border-bottom:1px solid #374151;">
            <strong style="color:${severityColor};">${name}</strong>
          </td>
          <td style="padding:12px;border-bottom:1px solid #374151;">
            <span style="background:${severityColor};color:#fff;padding:2px 8px;border-radius:4px;font-size:12px;">
              ${severity.toUpperCase()}
            </span>
          </td>
          <td style="padding:12px;border-bottom:1px solid #374151;font-family:monospace;">${instance}</td>
          <td style="padding:12px;border-bottom:1px solid #374151;">${summary}</td>
          <td style="padding:12px;border-bottom:1px solid #374151;font-size:12px;color:#9ca3af;">${startsAt}</td>
        </tr>
        <tr>
          <td colspan="5" style="padding:8px 12px 16px;border-bottom:1px solid #374151;font-size:13px;color:#d1d5db;background:#111827;">
            <em>${description}</em>
          </td>
        </tr>`;
    }).join('');

    return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"/></head>
    <body style="margin:0;padding:0;background:#0f172a;font-family:Arial,sans-serif;color:#e2e8f0;">
      <div style="max-width:800px;margin:24px auto;background:#1e293b;border-radius:8px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.5);">
        
        <div style="background:#dc2626;padding:20px 24px;">
          <h1 style="margin:0;font-size:20px;color:#fff;">🚨 Fortress Observability — Alert Notification</h1>
          <p style="margin:4px 0 0;font-size:13px;color:#fecaca;">${alerts.length} alert(s) firing · ${new Date().toUTCString()}</p>
        </div>

        <div style="padding:0 24px;">
          <table style="width:100%;border-collapse:collapse;margin:16px 0;">
            <thead>
              <tr style="background:#0f172a;">
                <th style="padding:10px 12px;text-align:left;font-size:12px;color:#94a3b8;text-transform:uppercase;">Alert</th>
                <th style="padding:10px 12px;text-align:left;font-size:12px;color:#94a3b8;text-transform:uppercase;">Severity</th>
                <th style="padding:10px 12px;text-align:left;font-size:12px;color:#94a3b8;text-transform:uppercase;">Instance</th>
                <th style="padding:10px 12px;text-align:left;font-size:12px;color:#94a3b8;text-transform:uppercase;">Summary</th>
                <th style="padding:10px 12px;text-align:left;font-size:12px;color:#94a3b8;text-transform:uppercase;">Started At</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <div style="padding:16px 24px;border-top:1px solid #374151;font-size:12px;color:#64748b;">
          This is an automated alert from the Fortress Observability Stack. 
          Do not reply to this email. 
          View the live dashboard at <a href="https://${SMTP_HOST.split('.').slice(1).join('.')}" style="color:#60a5fa;">Grafana</a>.
        </div>
      </div>
    </body>
    </html>`;
}

// ── Webhook endpoint ───────────────────────────────────────────
app.post('/webhook', async (req, res) => {
    try {
        const alerts = req.body.alerts;
        if (!alerts || alerts.length === 0) {
            return res.status(200).send('No alerts received.');
        }

        const firingAlerts = alerts.filter(a => a.status === 'firing');
        if (firingAlerts.length === 0) {
            return res.status(200).send('No firing alerts — ignoring resolved notification.');
        }

        console.log(`[Email-Relay] Sending alert email for ${firingAlerts.length} firing alert(s)...`);

        const alertNames = firingAlerts.map(a => a.labels?.alertname || 'Alert').join(', ');
        const highestSeverity = firingAlerts.some(a => ['fatal', 'critical'].includes(a.labels?.severity))
            ? '🔴 CRITICAL'
            : '🟡 WARNING';

        const mailOptions = {
            from:    EMAIL_FROM,
            to:      EMAIL_TO,
            cc:      EMAIL_CC || undefined,
            subject: `[Intriguing Monitoring System] ${highestSeverity}: ${alertNames}`,
            html:    buildHtml(firingAlerts),
        };

        const info = await transporter.sendMail(mailOptions);
        console.log(`[Email-Relay] ✅ Email sent. Message-ID: ${info.messageId}`);

        res.status(200).send('Alert email sent successfully.');
    } catch (error) {
        console.error('[Email-Relay] ❌ Failed to send email:', error.message);
        res.status(500).send('Failed to send email.');
    }
});

// ── Health endpoint ────────────────────────────────────────────
app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
    console.log(`[Email-Relay] Service listening on port ${PORT}`);
});
