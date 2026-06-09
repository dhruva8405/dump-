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

## 📊 Dashboard Suite & Operational Intelligence

This section provides a detailed breakdown of the six core monitoring dashboards provisioned in Grafana. Each dashboard is designed for specific operational roles, ranging from high-level executive SLA tracking to deep-dive system engineering and automated log analysis.

---

### 1. Executive Overview Dashboard
*   **File Configuration:** [01-executive-overview.json](production_dashboards/01-executive-overview.json)
*   **Target Audience:** CTOs, IT Directors, and Operations Managers.
*   **Purpose:** Offers a high-level operational pulse of the entire infrastructure. It aggregates critical service status indicators and converts technical telemetry into operational health scores.
*   **Visual Preview:**
    ![Executive Overview Dashboard](images/Executive-Dashboard.png)
*   **Core Metrics & Panels:**
    - **Global SLA Uptime Gauge:** Displays the overall percentage of target endpoints passing health checks over the past 24 hours, calculated using `avg_over_time(probe_success[24h]) * 100`.
    - **Active Alert Counter:** A prominent stat panel displaying the count of current Alertmanager alerts grouped by severity level (Critical, Warning, Info).
    - **Uptime History Status:** A visual matrix panel plotting availability targets over time, allowing managers to quickly spot patterns of recurring transient downtime.
    - **Average Response Latency Trend:** A historical time-series chart mapping system latency across public web endpoints.

---

### 2. Service Health Deep Dive Dashboard
*   **File Configuration:** [02-service-health-deep-dive.json](production_dashboards/02-service-health-deep-dive.json)
*   **Target Audience:** Infrastructure Engineers, DevOps Team, and Systems Administrators.
*   **Purpose:** Monitors hardware utilization metrics across the bare-metal and virtual server fleet, enabling rapid troubleshooting of resource exhaustion.
*   **Visual Preview:**
    ![Service Health Deep Dive Dashboard](images/Service%20Health%20Deep%20Dashbaord.png)
*   **Core Metrics & Panels:**
    - **CPU Core Utilization:** Graph panels plotting `node_cpu_seconds_total` (excluding idle modes) to track CPU spikes and identify thread bottlenecks.
    - **Memory Allocation & Swap Space:** Area graphs displaying active RAM consumption vs available swap space. This panel helps detect memory leaks before they lead to Out-Of-Memory (OOM) killer events.
    - **Disk Read/Write Latency & IOPS:** Time-series charts representing disk I/O load, tracking read/write operations per second to diagnose slow storage response times.
    - **Network Interface Throughput:** Visualizes incoming/outgoing network packets (bytes received/transmitted) to identify bandwidth saturation.

---

### 3. Log Intelligence Dashboard
*   **File Configuration:** [03-log-intelligence.json](production_dashboards/03-log-intelligence.json)
*   **Target Audience:** Application Developers and Incident Responders.
*   **Purpose:** Indexes and parses application log messages gathered by Promtail from system directories and PM2 runtime processes, presenting structured analytics on log anomalies.
*   **Visual Preview:**
    ![Log Intelligence Dashboard](images/log%20dashbaord.png)
*   **Core Metrics & Panels:**
    - **Log Volume Rate:** A bar chart showing the frequency of logs ingested per second, allowing engineers to spot application loops or debug output spikes.
    - **Error-to-Info Log Ratio:** A gauge visualizing log severity distribution (e.g. tracking `log_type="error"` vs `log_type="info"`).
    - **Console Log Stream:** A real-time, searchable tabular panel showing log lines from target processes. Errors and stack traces are highlighted in red to enable immediate context discovery.

---

### 4. SSL Domain Tracking Dashboard
*   **File Configuration:** [06-ssl-domain-tracking.json](production_dashboards/06-ssl-domain-tracking.json)
*   **Target Audience:** Security Operations (SecOps) and Platform Engineers.
*   **Purpose:** Ensures secure transport connectivity by auditing and tracking SSL certificate expiration schedules across all public-facing target domains.
*   **Visual Preview:**
    ![SSL Domain Tracking Dashboard](images/SSL%20tracker.png)
*   **Core Metrics & Panels:**
    - **Certificate Expiry Countdowns:** Stat panels displaying the number of days remaining before SSL certificates expire. Alerts are configured to flag items with `< 30` days remaining.
    - **SSL Handshake Latency:** Maps the duration of SSL negotiation checks, helping detect CDN routing slowdowns or certificate handshake issues.
    - **Unsecured Endpoint Alerts:** Flags any tracked HTTP endpoints that lack SSL encryption, encouraging teams to maintain transport layer security across all environments.

---

### 5. PM2 Application Performance Dashboard
*   **File Configuration:** [node-app.json](production_dashboards/node-app.json)
*   **Target Audience:** Node.js Application Developers and Platform Admins.
*   **Purpose:** Monitors the execution state, request throughput, and performance of Node.js services running under PM2 process managers.
*   **Visual Preview:**
    ![PM2 Application Performance Dashboard](images/PM2%20dashbaord.png)
*   **Core Metrics & Panels:**
    - **Process Execution State:** Real-time indicator showing whether applications are `online`, `stopping`, or `errored`.
    - **Event Loop Delay:** Tracks runtime delays in the Node.js event loop to highlight CPU-bound synchronous code blocks.
    - **Garbage Collection Frequency:** Displays memory heap usage fluctuations to identify memory consumption anomalies and GC cycle bottlenecks.
    - **HTTP Request Rate & Response Times:** Monitors request rates and average processing times per transaction.

---

### 6. Ping Health & Network Latency Dashboard
*   **File Configuration:** [ping-health.json](production_dashboards/ping-health.json)
*   **Target Audience:** Network Operations Center (NOC) Engineers.
*   **Purpose:** Tracks network-level reachability, packet loss, and round-trip latency to ensure network availability across private and public targets.
*   **Visual Preview:**
    ![Ping Health & Network Latency Dashboard](images/Pinging%20Dashboard.png)
*   **Core Metrics & Panels:**
    - **ICMP Reachability Grid:** A visual status grid showing active ping tests. Fails are highlighted in red.
    - **Round-Trip Latency (RTT):** Tracks response latency trends, allowing teams to differentiate between local network issues and general internet routing delays.
    - **Packet Loss Ratios:** Monitors packet drop percentages, raising alerts if packet loss exceeds `5%` over a 5-minute evaluation window.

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
Create `/etc/promtail/promtail-config.yml` on the target server. Replace `<BRAIN_SERVER_IP>` with your central server's IP and `<SERVER_NAME>` with your server's Prometheus instance label (e.g. `new-test-server`):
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
          host: <SERVER_NAME>
          __path__: /root/.pm2/logs/*.log

    pipeline_stages:
      # Automatically extract app_name, env, log_type, and pm2_id from the PM2 log file path.
      - regex:
          source: filename
          expression: '^.*/root/\.pm2/logs/(?P<app_name>[a-zA-Z0-9_-]+)-(?P<env>[a-zA-Z0-9]+)-(?P<log_type>error|err|out)-(?P<pm2_id>\d+)\.log$'

      # Map 'err' to 'error' to align with Grafana and Loki rules
      - template:
          source: log_type
          template: '{{ if eq .Value "err" }}error{{ else }}{{ .Value }}{{ end }}'

      # Expose these extracted fields as Loki labels
      - labels:
          app_name:
          env:
          log_type:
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
