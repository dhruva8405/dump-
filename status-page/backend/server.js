const express = require('express');
const axios = require('axios');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();

// ── Bug 3 Fix: CORS locked to known origins, not wildcard ──────
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map(o => o.trim());

app.use(cors({
    origin: (origin, callback) => {
        // Allow requests with no origin (server-to-server, curl) or known origins
        if (!origin || ALLOWED_ORIGINS.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error(`CORS: origin '${origin}' is not allowed.`));
        }
    },
    methods: ['GET'],
}));

// Frontend is mapped as a child directory inside the container, but may be a sibling during standalone local execution
const frontendPath = fs.existsSync(path.join(__dirname, 'frontend'))
    ? path.join(__dirname, 'frontend')
    : path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendPath));

const PROMETHEUS_URL = process.env.PROMETHEUS_URL || 'http://prometheus:9090';

// A mapping to mask internal IPs with friendly names
const friendlyNames = {
    '127.0.0.1': 'Core Network Router',
    'google.com': 'External API Gateway',
    'http://host.docker.internal:3001/api/login': 'Patient Authentication Portal',
    'windows-host': 'Primary Database Server',
    'localhost:9090': 'Observability Engine',
    'host.docker.internal:3000': 'Grafana Production UI',
    'host.docker.internal:3001': 'Grafana Staging UI',
    'alertmanager:9093': 'Alert Routing Cluster',
    'loki:3100': 'Log Aggregation Engine',
    'blackbox:9115': 'Synthetic Prober',
};

function getFriendlyName(instance) {
    if (friendlyNames[instance]) return friendlyNames[instance];
    if (instance.match(/[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/)) {
        return `Internal Service (${instance.split(':')[0].substring(0, 5)}***)`;
    }
    return instance;
}

app.get('/api/status', async (req, res) => {
    try {
        const [probeRes, upRes] = await Promise.all([
            axios.get(`${PROMETHEUS_URL}/api/v1/query?query=probe_success`),
            axios.get(`${PROMETHEUS_URL}/api/v1/query?query=up`),
        ]);

        let services = [];

        // Parse Probe Results
        if (probeRes.data?.data?.result) {
            const seenInstances = new Set();
            probeRes.data.data.result.forEach(metric => {
                const instance = metric.metric.instance || 'Unknown';
                if (seenInstances.has(instance)) return;
                seenInstances.add(instance);
                const isUp = parseInt(metric.value[1]) === 1;
                services.push({
                    id: instance,
                    name: getFriendlyName(instance),
                    type: 'Application',
                    status: isUp ? 'operational' : 'outage',
                    lastUpdated: new Date().toISOString(),
                });
            });
        }

        // Parse Server Up Results (skip blackbox — already counted above)
        if (upRes.data?.data?.result) {
            const seenInfrastructure = new Set();
            upRes.data.data.result.forEach(metric => {
                // Ignore all blackbox jobs since they are synthetic probes
                if (metric.metric.job && metric.metric.job.startsWith('blackbox')) return;
                const instance = metric.metric.instance || 'Unknown';
                const name = getFriendlyName(instance);
                if (seenInfrastructure.has(name)) return;
                seenInfrastructure.add(name);
                const isUp = parseInt(metric.value[1]) === 1;
                services.push({
                    id: instance,
                    name: name,
                    type: 'Infrastructure',
                    status: isUp ? 'operational' : 'outage',
                    lastUpdated: new Date().toISOString(),
                });
            });
        }

        // ── Bug 7 Fix: metrics default to null, not fake values ──
        let uptimeStr = null;
        let latencyStr = null;
        let incidentsStr = null;

        try {
            const uptimeRes = await axios.get(`${PROMETHEUS_URL}/api/v1/query?query=avg(avg_over_time(up[24h]))*100`);
            if (uptimeRes.data?.data?.result?.[0]?.value) {
                const uVal = parseFloat(uptimeRes.data.data.result[0].value[1]);
                uptimeStr = !isNaN(uVal) ? uVal.toFixed(2) + '%' : null;
            }

            const latencyRes = await axios.get(`${PROMETHEUS_URL}/api/v1/query?query=avg(probe_duration_seconds)`);
            if (latencyRes.data?.data?.result?.[0]?.value) {
                const lVal = parseFloat(latencyRes.data.data.result[0].value[1]);
                latencyStr = !isNaN(lVal) ? Math.round(lVal * 1000) + 'ms' : null;
            }

            const alertRes = await axios.get(
                `${PROMETHEUS_URL}/api/v1/query?query=count(ALERTS{alertstate="firing",severity=~"fatal|critical"})`
            );
            if (alertRes.data?.data?.result?.[0]?.value) {
                incidentsStr = alertRes.data.data.result[0].value[1];
            } else {
                incidentsStr = '0';
            }
        } catch (e) {
            console.error('[Status-Page] Metrics sub-query error:', e.message);
            // Leave as null — frontend will show "Unavailable"
        }

        // Determine Global Status
        const totalOutages = services.filter(s => s.status === 'outage').length;
        let globalStatus = 'operational';
        let globalMessage = 'All Systems Operational';

        if (totalOutages > 0 && totalOutages < services.length) {
            globalStatus = 'degraded';
            globalMessage = 'Partial System Outage';
        } else if (totalOutages > 0 && totalOutages === services.length) {
            globalStatus = 'outage';
            globalMessage = 'Major System Outage';
        }

        res.json({
            global: {
                status: globalStatus,
                message: globalMessage,
                lastUpdated: new Date().toISOString(),
            },
            metrics: {
                uptime:    uptimeStr,
                latency:   latencyStr,
                incidents: incidentsStr,
            },
            services,
        });

    } catch (error) {
        console.error('[Status-Page] Error fetching from Prometheus:', error.message);
        res.status(500).json({ error: 'Failed to fetch status data. Prometheus may be unreachable.' });
    }
});

// ── Health endpoint ────────────────────────────────────────────
app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
    console.log(`[Status-Page] Backend running on port ${PORT}`);
});
