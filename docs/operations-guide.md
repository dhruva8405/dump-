# Fortress Observability Stack — Operations Guide

> A practical guide for making changes to your monitoring infrastructure.  
> **Server:** `YOUR_BRAIN_SERVER_IP` (Brain/UAT Server)  
> **Stack:** Prometheus + Grafana + Loki + Promtail + Blackbox + Alertmanager

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Adding a New Server to Monitor](#adding-a-new-server-to-monitor)
3. [Adding a New Website to Ping Monitoring](#adding-a-new-website-to-ping-monitoring)
4. [Adding a New Website to SSL Tracking](#adding-a-new-website-to-ssl-tracking)
5. [Why Sites Show Double (Duplicate Fix)](#why-sites-show-double)
6. [Configuring Database Monitoring](#configuring-database-monitoring)
7. [Prometheus Configuration](#prometheus-configuration)
8. [Promtail Configuration](#promtail-configuration)
9. [Loki Configuration](#loki-configuration)
10. [Grafana Configuration](#grafana-configuration)
11. [Dashboard Management](#dashboard-management)
12. [Common Troubleshooting](#common-troubleshooting)
13. [Deployment Cheatsheet](#deployment-cheatsheet)

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────┐
│                    Brain Server (YOUR_BRAIN_SERVER_IP)             │
│                                                          │
│  ┌────────────┐  ┌──────────┐  ┌─────────┐  ┌────────┐  │
│  │ Prometheus │  │  Grafana │  │   Loki  │  │ Alert- │  │
│  │   :9090    │  │  :3000   │  │  :3100  │  │manager │  │
│  └─────┬──────┘  └────┬─────┘  └────┬────┘  └────────┘  │
│        │              │             │                    │
│  ┌─────┴──────┐       │        ┌────┴────┐               │
│  │  Blackbox  │       │        │Promtail │               │
│  │   :9115    │       │        │ (agent) │               │
│  └────────────┘       │        └─────────┘               │
│                       │                                  │
│  ┌────────────────────┴──────────────────────────┐       │
│  │          Grafana Provisioning                 │       │
│  │  /grafana/provisioning/dashboards/json/*.json │       │
│  └───────────────────────────────────────────────┘       │
└──────────────────────────────────────────────────────────┘
         │                              │
    Scrapes metrics              Collects logs
         │                              │
    ┌────┴───────┐                ┌─────┴──────┐
    │ App Server │                │ App Server │
    │ (Organs)   │                │ (Organs)   │
    │ :9100 node │                │ Promtail   │
    │ :9209 pm2  │                │ agent      │
    └────────────┘                └────────────┘
```

### Key Files on the Server

| File | Purpose |
|------|---------|
| `/home/dev/observability-stack/docker-compose.yml` | Main container definitions |
| `/home/dev/observability-stack/docker-compose.local.yml` | Local overrides (ports, volumes) |
| `/home/dev/observability-stack/.env` | Environment variables (passwords, tokens) |
| `/home/dev/observability-stack/prometheus/prometheus.yml` | Prometheus scrape targets |
| `/home/dev/observability-stack/prometheus/prometheus.local.yml` | Local Prometheus config |
| `/etc/promtail/promtail-config.yml` | Promtail log collection config |
| `/home/dev/observability-stack/grafana/provisioning/dashboards/json/` | Dashboard JSON files |

### Key Files on Your Local Machine

| File | Purpose |
|------|---------|
| `production_dashboards/*.json` | **Source of truth** for dashboard JSONs |
| `grafana/provisioning/dashboards/json/` | Copy of dashboards (auto-synced from production_dashboards) |
| `prometheus/prometheus.yml` | Production Prometheus config |
| `prometheus/prometheus.local.yml` | Local dev/testing Prometheus config |
| `sync_to_github.ps1` | Syncs everything to the GitHub template folder |

> [!IMPORTANT]
> Always edit dashboards in `production_dashboards/` first, then run `sync_to_github.ps1` which auto-copies them to `grafana/provisioning/dashboards/json/`. Never edit the provisioning folder directly — it gets overwritten.

---

## Adding a New Server to Monitor

When you add a new organ/app server, you need to configure **3 things**: node_exporter (OS metrics), PM2 exporter (app metrics), and Promtail (logs).

### Step 1: Install Exporters on the New Server

```bash
# SSH into the new server
ssh dev@NEW_SERVER_IP

# Install node_exporter (OS metrics — CPU, RAM, Disk)
wget https://github.com/prometheus/node_exporter/releases/download/v1.7.0/node_exporter-1.7.0.linux-amd64.tar.gz
tar xzf node_exporter-1.7.0.linux-amd64.tar.gz
sudo cp node_exporter-1.7.0.linux-amd64/node_exporter /usr/local/bin/
sudo useradd --no-create-home --shell /bin/false node_exporter

# Create systemd service
sudo tee /etc/systemd/system/node_exporter.service > /dev/null <<EOF
[Unit]
Description=Node Exporter
After=network.target

[Service]
User=node_exporter
ExecStart=/usr/local/bin/node_exporter
Restart=always

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now node_exporter

# Verify: should return metrics
curl http://localhost:9100/metrics | head
```

### Step 2: Install PM2 Prometheus Exporter

```bash
# On the new server (must have PM2 already)
pm2 install pm2-prometheus-exporter

# Verify: should return pm2 metrics
curl http://localhost:9209/metrics | head
```

### Step 3: Install Promtail (Log Agent)

```bash
# Download promtail
wget https://github.com/grafana/loki/releases/download/v2.9.4/promtail-linux-amd64.zip
unzip promtail-linux-amd64.zip
sudo cp promtail-linux-amd64 /usr/local/bin/promtail

# Create config (replace NEW_SERVER_IP)
sudo mkdir -p /etc/promtail
sudo tee /etc/promtail/promtail-config.yml > /dev/null <<EOF
server:
  http_listen_port: 9080

positions:
  filename: /tmp/positions.yaml

clients:
  - url: http://YOUR_BRAIN_SERVER_IP:3100/loki/api/v1/push

scrape_configs:
  - job_name: pm2_logs
    static_configs:
      - targets: [localhost]
        labels:
          host: "NEW_SERVER_IP"
          __path__: /root/.pm2/logs/*.log
    pipeline_stages:
      - regex:
          expression: '^(?P<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}).*'
      - labels:
          timestamp:
      - match:
          selector: '{host="NEW_SERVER_IP"}'
          stages:
            - regex:
                expression: '(?P<app_name>[^/]+)-(?P<log_type>error|out)-\d+\.log$'
                source: filename
            - labels:
                app_name:
                log_type:
EOF

# Create systemd service
sudo tee /etc/systemd/system/promtail.service > /dev/null <<EOF
[Unit]
Description=Promtail
After=network.target

[Service]
ExecStart=/usr/local/bin/promtail -config.file=/etc/promtail/promtail-config.yml
Restart=always

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now promtail
```

### Step 4: Add the Server to Prometheus Config

Edit `prometheus/prometheus.yml` on your local machine:

```yaml
# Under the "node" job → static_configs → targets, add:
  - job_name: "node"
    static_configs:
      - targets:
          - "NEW_SERVER_IP:9100"    # ← Add this
        labels:
          instance: "NEW_SERVER_IP"

# Under the "pm2" job → static_configs → targets, add:
  - job_name: "pm2"
    static_configs:
      - targets:
          - "NEW_SERVER_IP:9209"    # ← Add this
        labels:
          instance: "NEW_SERVER_IP"
```

> [!TIP]
> If using `file_sd_configs` (production config), add the target to the JSON file in `/etc/prometheus/file_sd/` instead. No Prometheus restart needed — it auto-discovers within 5 minutes.

### Step 5: Deploy and Restart

```bash
# Copy updated prometheus config to server
scp prometheus/prometheus.yml dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/prometheus/prometheus.yml

# Restart Prometheus on the server
ssh dev@YOUR_BRAIN_SERVER_IP
sudo -i
docker restart local-prometheus
```

### Step 6: Verify

Open Grafana → Service Health Deep Dive → select your new server from the **Server** dropdown. You should see CPU, Memory, Disk, and PM2 data.

---

## Adding a New Website to Ping Monitoring

### Step 1: Add the URL to Prometheus Config

Edit `prometheus/prometheus.yml`, find the `blackbox_ping` job, and add your URL:

```yaml
  - job_name: "blackbox_ping"
    static_configs:
      - targets:
        # ... existing URLs ...
        - https://your-new-site.com/    # ← Add here
```

### Step 2: Deploy

```bash
scp prometheus/prometheus.yml dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/prometheus/prometheus.yml
ssh dev@YOUR_BRAIN_SERVER_IP "sudo docker restart local-prometheus"
```

### Step 3: Verify

Open Grafana → **Ping Health & Active Alerts** dashboard. Your new URL should appear within 1-2 minutes.

> [!WARNING]
> **Common mistakes that cause "DOWN" for a working site:**
> - The URL path returns a non-200 status (e.g., `/login` redirects). Use the root path `/` or a health-check endpoint
> - DNS not resolvable from the brain server — test with `curl` from the server first
> - The blackbox exporter container can't reach internal domains
> - Trailing slash matters! `https://site.com` and `https://site.com/` can behave differently

### How to Test Before Deploying

SSH into the brain server and manually probe:
```bash
curl -s "http://localhost:9115/probe?target=https://your-new-site.com/&module=http_2xx" | grep probe_success
# Should return: probe_success 1
```

---

## Adding a New Website to SSL Tracking

### Step 1: Add the URL to the SSL Job

Edit `prometheus/prometheus.yml`, find the `blackbox_ssl` job:

```yaml
  - job_name: "blackbox_ssl"
    static_configs:
      - targets:
        # ... existing URLs ...
        - https://your-new-site.com/    # ← Add here (HTTPS only!)
```

> [!IMPORTANT]
> **SSL tracking rules:**
> - Only add **HTTPS** URLs (HTTP sites have no SSL cert)
> - Only add **one URL per domain** — subpages share the same cert, so adding `/login`, `/about`, etc. is redundant
> - The SSL dashboard (`06-ssl-domain-tracking.json`) queries `probe_ssl_earliest_cert_expiry{job="blackbox_ssl"}`

### Step 2: Deploy (same as ping)

```bash
scp prometheus/prometheus.yml dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/prometheus/prometheus.yml
ssh dev@YOUR_BRAIN_SERVER_IP "sudo docker restart local-prometheus"
```

---

## Why Sites Show Double

This is the **#1 most common issue**. Here's why it happens and how to prevent it:

### Root Cause

Both `blackbox_ping` and `blackbox_ssl` jobs scrape the same HTTPS URLs. Each job produces its own `probe_success` metric with a different `job` label:

```
probe_success{job="blackbox_ping", instance="https://vims.ac.in/"} = 1
probe_success{job="blackbox_ssl",  instance="https://vims.ac.in/"} = 1
```

If a dashboard query uses `probe_success` **without filtering by job**, it picks up BOTH entries → **duplicate!**

### The Fix

Always filter by job in dashboard queries:

```promql
# ✅ CORRECT — only shows ping results
probe_success{job="blackbox_ping"}

# ❌ WRONG — shows both ping AND ssl results (duplicates!)
probe_success
```

### Other Causes of Duplicates

| Cause | How to Check | Fix |
|-------|-------------|-----|
| Same URL listed twice in same job | `grep -c "URL" prometheus.yml` | Remove the duplicate line |
| URL with and without trailing slash | `https://site.com` vs `https://site.com/` | Standardize to one format |
| URL in both `blackbox_ping` and `blackbox_ssl` | This is expected! | Use `{job="blackbox_ping"}` filter |
| Old Prometheus data with old labels | Dropdowns show old server names | Add `regex: "/^[0-9]+\\./"` to template variable |

---

## Configuring Database Monitoring

### MySQL Monitoring

MySQL monitoring uses `mysqld_exporter` running as a Docker container. It scrapes MySQL metrics from the database server.

#### Key Config in docker-compose.yml

```yaml
mysql-exporter:
  image: prom/mysqld-exporter:v0.15.0
  command:
    - "--mysqld.address=MYSQL_HOST:3306"
    - "--mysqld.username=${MYSQL_USER}"
    - "--collect.info_schema.tables"       # ← Required for DB size metrics
    - "--collect.global_status"
    - "--collect.global_variables"
  environment:
    MYSQLD_EXPORTER_PASSWORD: ${MYSQL_PASSWORD}
```

#### Adding a New MySQL Instance

1. Add the target to `prometheus.yml`:
```yaml
  - job_name: "mysql"
    static_configs:
      - targets: ["mysql-exporter:9104"]
        labels:
          instance: "YOUR_DB_IP"
```

2. Set credentials in `.env`:
```
MYSQL_USER=exporter_user
MYSQL_PASSWORD=your_password
MYSQL_HOST=YOUR_DB_IP
```

3. Grant MySQL permissions:
```sql
CREATE USER 'exporter_user'@'%' IDENTIFIED BY 'your_password';
GRANT PROCESS, REPLICATION CLIENT, SELECT ON *.* TO 'exporter_user'@'%';
GRANT SELECT ON information_schema.* TO 'exporter_user'@'%';
FLUSH PRIVILEGES;
```

#### If DB Size Metric is Missing

The `mysql_info_schema_table_size` metric requires:
- `--collect.info_schema.tables` flag on the exporter (check docker-compose.yml)
- `SELECT` privilege on `information_schema` for the exporter user
- Test: `curl http://localhost:9104/metrics | grep table_size`

### MSSQL Monitoring

```yaml
  - job_name: "mssql"
    static_configs:
      - targets: ["mssql-exporter:4000"]
        labels:
          instance: "local-db"
```

Configure in `.env`:
```
MSSQL_SERVER=YOUR_MSSQL_HOST
MSSQL_USER=sa
MSSQL_PASSWORD=your_password
```

---

## Prometheus Configuration

### File Structure

```
prometheus/
├── prometheus.yml          # Production config (deployed to server)
├── prometheus.local.yml    # Local dev/testing config
├── file_sd/                # File-based service discovery (production)
│   ├── node_exporter.json
│   ├── pm2_exporter.json
│   └── promtail.json
└── rules/
    └── *.yml               # Alert rules
```

### Key Concepts

| Concept | Description |
|---------|-------------|
| `scrape_interval` | How often Prometheus polls targets (default: 15s) |
| `scrape_timeout` | Max time to wait for response (must be < scrape_interval) |
| `job_name` | Groups targets — appears as `job` label in metrics |
| `static_configs` | Hardcoded target list |
| `file_sd_configs` | Targets loaded from JSON file (auto-reloads, no restart needed) |
| `relabel_configs` | Transform labels before storing (e.g., set `instance` label) |

### How to Reload Prometheus Without Restart

```bash
# Option 1: Send SIGHUP signal
docker kill -s SIGHUP local-prometheus

# Option 2: Use API (if --web.enable-lifecycle is set)
curl -X POST http://localhost:9090/-/reload

# Option 3: Full restart
docker restart local-prometheus
```

---

## Promtail Configuration

Promtail runs on **each app server** as a systemd service. It tails PM2 log files and pushes them to Loki.

### Config Location
- **On each app server:** `/etc/promtail/promtail-config.yml`
- **On brain server (for local logs):** Also `/etc/promtail/promtail-config.yml`

### Key Settings

```yaml
clients:
  - url: http://YOUR_BRAIN_SERVER_IP:3100/loki/api/v1/push  # Loki endpoint

scrape_configs:
  - job_name: pm2_logs
    static_configs:
      - targets: [localhost]
        labels:
          host: "SERVER_IP"              # ← Label to identify which server
          __path__: /root/.pm2/logs/*.log  # ← Path to log files
    pipeline_stages:
      - regex:                           # Extract app_name and log_type from filename
          expression: '(?P<app_name>[^/]+)-(?P<log_type>error|out)-\d+\.log$'
          source: filename
      - labels:
          app_name:
          log_type:
```

### Adding a New Log Path

To monitor additional log files, add a new scrape config:

```yaml
  - job_name: nginx_logs
    static_configs:
      - targets: [localhost]
        labels:
          host: "SERVER_IP"
          job: "nginx"
          __path__: /var/log/nginx/*.log
```

### Restart Promtail

```bash
sudo systemctl restart promtail
sudo journalctl -u promtail -f   # Check for errors
```

---

## Loki Configuration

Loki stores and indexes logs. It runs as a Docker container on the brain server.

### Config Location
`loki/loki-config.yml`

### Key Settings

```yaml
limits_config:
  retention_period: 720h          # 30 days log retention
  max_query_length: 721h
  ingestion_rate_mb: 10
  ingestion_burst_size_mb: 20

storage_config:
  boltdb_shipper:
    active_index_directory: /loki/index
    cache_location: /loki/cache
  filesystem:
    directory: /loki/chunks        # Where log data is stored
```

### Restart Loki

```bash
docker restart local-loki
```

### Verify Loki is Receiving Logs

```bash
# Check Loki readiness
curl http://localhost:3100/ready

# Query recent logs
curl -G "http://localhost:3100/loki/api/v1/query_range" \
  --data-urlencode 'query={host="YOUR_BRAIN_SERVER_IP"}' \
  --data-urlencode 'limit=5'
```

---

## Grafana Configuration

### Grafana Provisioning

Grafana auto-loads dashboards from JSON files every 30 seconds (configured in `dashboards.yaml`):

```yaml
providers:
  - name: "Fortress Dashboards"
    type: file
    updateIntervalSeconds: 30      # Polls for changes every 30s
    allowUiUpdates: false          # Can't edit provisioned dashboards in UI
    options:
      path: /etc/grafana/provisioning/dashboards/json
```

### Datasource Configuration

Datasources are provisioned via `grafana/provisioning/datasources/datasources.yaml`:

```yaml
datasources:
  - name: Fortress Prometheus
    uid: fortress-prometheus
    type: prometheus
    url: http://prometheus:9090

  - name: Fortress Loki
    uid: fortress-loki
    type: loki
    url: http://loki:3100
```

### Restart Grafana

```bash
docker restart local-grafana
```

> [!TIP]
> Grafana auto-reloads dashboards every 30 seconds. You usually only need to restart for datasource or plugin changes.

---

## Dashboard Management

### The Golden Rule

```
production_dashboards/  →  Source of truth (edit here)
        ↓ (auto-copied by sync_to_github.ps1)
grafana/provisioning/dashboards/json/  →  What Grafana loads
        ↓ (SCP to server)
/home/dev/observability-stack/grafana/provisioning/dashboards/json/  →  Live on server
```

### How to Edit a Dashboard

1. **Edit the JSON** in `production_dashboards/` on your local machine
2. **Sync locally:** Run `powershell -ExecutionPolicy Bypass -File sync_to_github.ps1`
3. **Deploy to server:**
   ```bash
   scp grafana/provisioning/dashboards/json/DASHBOARD.json \
     dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/grafana/provisioning/dashboards/json/
   ```
4. **Grafana auto-reloads** within 30 seconds (or `docker restart local-grafana`)

### Dashboard List

| File | Dashboard | UID |
|------|-----------|-----|
| `00-immediate-response-dashboard.json` | Immediate Response | `fortress-immediate` |
| `01-executive-overview.json` | Executive Overview | `fortress-executive` |
| `02-service-health-deep-dive.json` | Service Health Deep Dive | `fortress-service-health` |
| `03-log-intelligence.json` | Log Intelligence | `fortress-log-intelligence` |
| `04-nodejs-custom.json` | PM2 Process Metrics | (custom) |
| `06-ssl-domain-tracking.json` | SSL & Domain Tracker | `fortress-ssl-tracker` |
| `07-database-metrics.json` | Database & Cache Metrics | `database-cache-metrics` |
| `ping-health.json` | Ping Health & Active Alerts | `ping-health-v1` |
| `node-app.json` | Node.js Application | (custom) |

### Template Variables (Dropdowns)

If old server names appear in dropdowns, add a regex filter to the variable:

```json
{
  "name": "instance",
  "query": "label_values(up{job=\"node\"}, instance)",
  "regex": "/^[0-9]+\\./"
}
```

This regex only shows values starting with digits (IP addresses), filtering out old names.

---

## Common Troubleshooting

### Website Shows "DOWN" But Is Actually Up

1. **Test from the server:**
   ```bash
   curl -s "http://localhost:9115/probe?target=https://SITE_URL/&module=http_2xx" | grep probe_success
   ```
2. If `probe_success 1` → Prometheus config not reloaded. Run: `docker restart local-prometheus`
3. If `probe_success 0` → Check the full probe output for the error:
   ```bash
   curl -s "http://localhost:9115/probe?target=https://SITE_URL/&module=http_2xx"
   ```

### Duplicate Entries in Ping Dashboard

- Add `{job="blackbox_ping"}` to all `probe_success` queries in the dashboard
- Check for duplicate URLs: `grep -c "SITE_URL" prometheus.yml`

### Dashboard Not Updating After File Change

1. Verify the file was copied to the correct path on the server
2. Check Grafana can read it: `docker exec local-grafana ls /etc/grafana/provisioning/dashboards/json/`
3. Force reload: `docker restart local-grafana`

### Metrics Missing for a Server

1. Check if the exporter is running: `curl http://SERVER_IP:9100/metrics`
2. Check Prometheus targets: Open `http://YOUR_BRAIN_SERVER_IP:9090/targets`
3. Check if the server is in `prometheus.yml` under the correct job

### Promtail Not Sending Logs

1. Check Promtail status: `sudo systemctl status promtail`
2. Check Promtail logs: `sudo journalctl -u promtail -f`
3. Verify Loki is reachable: `curl http://YOUR_BRAIN_SERVER_IP:3100/ready`

### Prometheus Config Syntax & Crash Loops

If the `local-prometheus` container is constantly restarting:
1. Run `docker logs local-prometheus` to inspect startup logs.
2. Look for `yaml: unmarshal errors` like:
   `field targets not found in type relabel.plain`
   This happens if `targets:` or `labels:` were accidentally put inside a `relabel_configs:` block. They must reside under a `static_configs:` block.
3. Validate config formatting using the built-in validator tool before restarting:
   ```bash
   docker exec -it local-prometheus promtool check config /etc/prometheus/prometheus.yml
   ```

### Prometheus API Connection Refused / Expecting value error

If running query tests via `curl` yields `Expecting value: line 1 column 1 (char 0)`:
1. The container might still be loading its database files. Check `docker ps -f name=local-prometheus` and wait until status becomes `healthy` instead of `health: starting`.
2. Do not use manual URL-encoded strings in queries where possible, as terminal paste formatting may mangle characters. Use `curl`'s parameter flag instead:
   ```bash
   curl -s -G "http://localhost:9090/api/v1/query" --data-urlencode 'query=probe_success' | python3 -m json.tool
   ```

---

## Deployment Cheatsheet

### Quick Deploy Commands

```powershell
# ── From your local Windows machine ──

# Deploy ALL dashboards
scp grafana/provisioning/dashboards/json/*.json dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/grafana/provisioning/dashboards/json/

# Deploy Prometheus config
scp prometheus/prometheus.yml dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/prometheus/prometheus.yml

# Deploy a specific dashboard
scp grafana/provisioning/dashboards/json/ping-health.json dev@YOUR_BRAIN_SERVER_IP:/home/dev/observability-stack/grafana/provisioning/dashboards/json/
```

### Quick Restart Commands (on server)

```bash
# Restart everything
cd /home/dev/observability-stack
docker compose -f docker-compose.yml -f docker-compose.local.yml restart

# Restart individual services
docker restart local-prometheus     # After changing prometheus.yml
docker restart local-grafana        # After changing dashboard JSONs
docker restart local-loki           # After changing loki config
sudo systemctl restart promtail     # After changing promtail config

# Check all containers are running
docker ps --format "table {{.Names}}\t{{.Status}}"
```

### Full Sync Script (local)

```powershell
# Syncs production_dashboards → provisioning folder → github template
powershell -ExecutionPolicy Bypass -File sync_to_github.ps1
```

> [!CAUTION]
> **Never edit `grafana/provisioning/dashboards/json/` directly.** Always edit `production_dashboards/` and run the sync script. The provisioning folder gets overwritten during sync.
