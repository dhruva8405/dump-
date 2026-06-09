# Fortress Observability Stack

> **A robust observability and automated remediation platform designed for enterprise environment monitoring. Features automated SSH-based self-healing, custom SMTP alert translation, and an automated multi-node Ansible deployment pipeline.**

![Master Dashboard Preview](assets/dashboard_preview.png)

> [!IMPORTANT]
> **HIPAA & Compliance Notice:** This repository outlines a **HIPAA-ready architecture** utilizing secrets sanitization, local metric containment, and log retention policies. However, achieving full compliance is an organization-wide effort that requires configuring end-to-end transport layer encryption (TLS/HTTPS), establishing access controls/audit trails, secure secrets manager integration (e.g., HashiCorp Vault), and receiving official legal review.

## Prerequisites

Before deploying the stack, ensure your environment meets the following specifications:
- **Docker**: v20.10.0+
- **Docker Compose**: v2.0.0+
- **Ansible**: v2.9+ (required for automated client fleet deployment)
- **Node.js**: v18.0.0+ (required for running custom agents locally)

---

## Architecture Blueprint — The "Brain & Organs" Loop

```mermaid
%%{init: {'theme': 'dark', 'themeVariables': {'fontSize': '16px'}}}%%
graph LR
    ORG["The Organs\n(Ansible Fleet)"] -->|Streams Metrics + Logs| PROM["Prometheus & Loki\n(Central Database)"]
    PROM -->|Evaluates PromQL/LogQL| ALERT["Alertmanager\n(Routing Engine)"]
    ALERT -->|Webhooks JSON| HEALER["Auto-Healer\n(Node.js Remediation)"]
    ALERT -->|Webhooks JSON| EMAIL["Email Relay\n(SMTP Notification)"]
    ALERT -.->|Optional| SMS["SMS / Slack Integration"]
    HEALER -->|Executes SSH Scripts| ORG
    PROM -->|Visualizes Data| GRAF["Grafana\n(Master Dashboard)"]
```

### 6-Pillar Infrastructure Dashboard

| Component | What It Does |
|---|---|
|**The Brain** | Centralized Docker cluster running Prometheus, Grafana, Loki, MinIO, and Tempo. |
|**The Organs** | Multi-node server fleet monitored via Ansible-deployed Exporters & Promtail agents. |
|**Auto-Healer** | Asynchronous Node.js agent executing recovery scripts instantly when `severity="fatal"` fires. |
|**Email Relay** | Intercepts raw JSON webhooks and translates them into styled HTML alerts via SMTP. |
|**Synthetics** | Robotic Ping/SSL checkers ensuring uptime of public-facing endpoints. |
|**Status Page** | Public dashboard UI showcasing SLA metrics directly fed from the Prometheus database. |

---

## Security & Architecture Details

Instead of relying on third-party cloud integrations, Fortress uses local, isolated network components:
- **Local Credentials Mount**: SSH private keys are bind-mounted directly into the Auto-Healer container. (For production deployment, we recommend integration with **HashiCorp Vault** or **AWS Secrets Manager**).
- **Environment Isolation**: Production secrets are loaded locally using a non-committed `.env` file, with sanitized `.env.example` templates provided for repository separation.
- **Local Scrape Containment**: Scrape targets run on private subnets, keeping internal system metrics isolated from the public internet.

---

## 🛠️ Prominent Code Highlights

### 1. Auto-Healer Agent (`/auto-healer`)
The **Auto-Healer** is a Node.js daemon that listens to Alertmanager webhooks. When a `fatal` alert fires, it extracts the host IP, establishes an SSH connection, and runs recovery commands. It includes an in-memory rate-limiter with exponential backoff to prevent infinite restart loops:

```javascript
// From auto-healer/server.js
function isRateLimited(ip) {
    const now = Date.now();
    const attempts = (healAttempts.get(ip) || []).filter(ts => now - ts < RATE_WINDOW_MS);
    healAttempts.set(ip, attempts);
    if (attempts.length >= MAX_HEALS_PER_WINDOW) {
        return true;
    }
    attempts.push(now);
    return false;
}

function executeOverSSH(host, command, attempt = 1) {
    return new Promise((resolve, reject) => {
        const conn = new Client();
        conn.on('ready', () => {
            conn.exec(command, (err, stream) => { ... });
        });
    });
}
```

### 2. Custom SMTP Email Relay (`/msg91-relay`)
Alertmanager's raw webhook payload contains JSON data. This microservice formats the JSON into a beautiful, human-readable HTML template and dispatches it via Nodemailer:

```javascript
// From msg91-relay/relay.js
const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    auth: { user: SMTP_USER, pass: SMTP_PASS }
});

app.post('/webhook', async (req, res) => {
    const firingAlerts = req.body.alerts.filter(a => a.status === 'firing');
    const mailOptions = {
        from: EMAIL_FROM,
        to: EMAIL_TO,
        subject: `[FORTRESS] ${alertNames}`,
        html: buildHtml(firingAlerts)
    };
    await transporter.sendMail(mailOptions);
});
```

### 3. Live SLA Status Page (`/status-page`)
An Express/Vanilla JS dashboard that reads raw time-series metrics from Prometheus, friendly-masks the internal server IPs/hostnames, and reports live operational states to the public:

```javascript
// From status-page/backend/server.js
const friendlyNames = {
    '127.0.0.1': 'Core Network Router',
    'localhost:9090': 'Observability Engine',
    'loki:3100': 'Log Aggregation Engine',
};

app.get('/api/status', async (req, res) => {
    const [probeRes, upRes] = await Promise.all([
        axios.get(`${PROMETHEUS_URL}/api/v1/query?query=probe_success`),
        axios.get(`${PROMETHEUS_URL}/api/v1/query?query=up`),
    ]);
    // Maps active targets to friendly names and checks status state
});
```

---

## Repository Structure

```
Observational-Dashboard/
├── alertmanager/          # Alertmanager configurations and templates
├── auto-healer/           # Custom Node.js automated SSH recovery service
├── blackbox/              # Blackbox prober config (HTTP & SSL checks)
├── grafana/               # Grafana dashboard definitions and LDAP configurations
├── loki/                  # Loki configuration and log alert rules
├── msg91-relay/           # Custom Node.js SMTP email notifier
├── production_dashboards/ # Production Grafana JSON master dashboards
├── prometheus/            # Scrape jobs, target generators & recording rules
├── status-page/           # Custom React/Express public SLA dashboard
└── tempo/                 # Tempo distributed tracing configuration
```

---

## Comprehensive Deployment Guide

### Scale Verification
This stack is **deployed and verified on a 50+ node Ansible fleet in a UAT environment**. The deployment pipeline is built dynamically to scale seamlessly to **100+ servers** by simply adding target nodes to the hosts inventory.

### Phase 1: Configuring The Brain (Central Server)

The "Brain" is the central command server that runs the entire monitoring stack via Docker Compose.

**1. Clone the Repository:**
```bash
git clone https://github.com/YourRepo/Observational-Dashboard /opt/fortress
cd /opt/fortress
```

**2. Generate and Configure the `.env` File:**
The `.env` file holds all your secure passwords and configuration variables. **Never commit this file to GitHub.**
```bash
cp .env.example .env
chmod 600 .env
```
Open the `.env` file and replace the following values with your real details:
*   `GF_SECURITY_ADMIN_PASSWORD`: Your master Grafana administrative password.
*   `SMTP_HOST` & `SMTP_PORT`: The address and port of your SMTP relay server.
*   `SMTP_USER` & `SMTP_PASS`: Credentials for SMTP authentication.
*   `EMAIL_TO`: The destination address for system administrator alerts (e.g. `devops@example.com`).

**3. Launch the Stack:**
```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

### Phase 2: Deploying the Organs (Ansible Fleet Setup)

Use Ansible to automatically deploy the tracking agents (Node Exporter, PM2 Exporter, Promtail) to all target servers simultaneously.

**1. Configure your Target IPs:**
Open the Ansible inventory file:
```bash
nano fortress-ansible/inventory/hosts.ini
```
Replace the dummy configurations with the IP addresses of your target servers:
```ini
[appservers]
database-server ansible_host=192.168.10.50
web-portal ansible_host=192.168.10.51
```

**2. Configure Passwordless SSH:**
Generate an SSH key pair on the Brain server and distribute the public key to all targets:
```bash
ssh-keygen -t rsa -b 4096 -f ~/.ssh/fortress_deploy
ssh-copy-id -i ~/.ssh/fortress_deploy deploy@192.168.10.50
```

**3. Run the Playbook:**
```bash
cd fortress-ansible
ansible-playbook -i inventory/hosts.ini site.yml
```

### Phase 2b: Manual Target Setup (Alternative to Ansible)

If you do not have Ansible or prefer to configure a target server manually:

#### 1. Setup Node Exporter (OS Metrics)
```bash
wget https://github.com/prometheus/node_exporter/releases/download/v1.7.0/node_exporter-1.7.0.linux-amd64.tar.gz
tar -xzf node_exporter-1.7.0.linux-amd64.tar.gz
sudo mv node_exporter-1.7.0.linux-amd64/node_exporter /usr/local/bin/

sudo tee /etc/systemd/system/node_exporter.service <<EOF
[Unit]
Description=Node Exporter
After=network.target

[Service]
User=nobody
ExecStart=/usr/local/bin/node_exporter
Restart=always

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl start node_exporter
sudo systemctl enable node_exporter
```

#### 2. Setup PM2 Exporter
```bash
sudo npm install -g pm2-prometheus-exporter
```

#### 3. Setup Promtail (Log Shipper)
Create `/etc/promtail/promtail-config.yml` on the target server. Replace `<BRAIN_SERVER_IP>` with your central server's IP and `<SERVER_NAME>` with the target hostname:
```yaml
server:
  http_listen_port: 9080
  grpc_listen_port: 0

positions:
  filename: /var/lib/promtail/positions.yaml

clients:
  - url: http://<BRAIN_SERVER_IP>:3100/loki/api/v1/push
    tenant_id: default

scrape_configs:
  - job_name: app_logs
    static_configs:
      - targets: [localhost]
        labels:
          job: app_logs
          env: uat
          app_name: app-service
          host: <SERVER_NAME>
          __path__: /root/.pm2/logs/app-service-*.log
```
Start the Promtail service:
```bash
sudo tee /etc/systemd/system/promtail.service <<EOF
[Unit]
Description=Promtail Log Shipper
After=network.target

[Service]
ExecStart=/usr/local/bin/promtail -config.file=/etc/promtail/promtail-config.yml
Restart=always

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl start promtail
sudo systemctl enable promtail
```

#### 4. Reload Prometheus
Add the target server IP to `prometheus/ips.txt` on the central server and reload configurations:
```bash
curl -X POST http://localhost:9090/-/reload
```

---

## Verification & Troubleshooting

### 1. Node Exporter (`:9100`)
- **Expected Behavior**: Metric endpoint returns HTTP 200. Running `curl -I http://localhost:9100/metrics` succeeds.
- **Troubleshooting**: Check service state using `sudo systemctl status node_exporter`. Verify ports and firewall permissions.

### 2. PM2 Exporter (`:9209`)
- **Expected Behavior**: Exposes PM2 application statistics.
- **Troubleshooting**: Ensure PM2 is running under the same user space.

### 3. Promtail Log Shipper (`:9080`)
- **Expected Behavior**: Target ready-check succeeds. `curl http://localhost:9080/ready` returns `ready`.
- **Troubleshooting**: Check systemd logs using `sudo journalctl -u promtail -f`.

---

## Adding Custom Alert Channels (Slack, PagerDuty, Webhooks)

Alertmanager is highly extensible and can route alerts to PagerDuty, SMS endpoints, or Slack:

### Slack Integration
Add a new receiver to your `alertmanager/alertmanager.yml`:
```yaml
receivers:
  - name: 'slack-devops'
    slack_configs:
      - api_url: 'https://hooks.slack.com/services/YOUR/WEBHOOK/URL'
        channel: '#ops-alerts'
```
Apply Alertmanager changes:
```bash
curl -X POST http://localhost:9093/-/reload
```
