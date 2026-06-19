# Disaster Recovery: Rebuilding the Brain Server from Scratch

This guide details the step-by-step process of setting up the central **Brain Server** (`YOUR_BRAIN_SERVER_IP`) from scratch if the server goes down, loses its storage, or needs to be migrated to a new machine.

---

## 📋 Table of Contents

1. [System Prerequisites](#1-system-prerequisites)
2. [Cloning the Codebase](#2-cloning-the-codebase)
3. [Creating the Production `.env` Configuration](#3-creating-the-production-env-configuration)
4. [Setting up SSH Keys for the Auto-Healer](#4-setting-up-ssh-keys-for-the-auto-healer)
5. [Starting the Stack with Docker Compose](#5-starting-the-stack-with-docker-compose)
6. [Verifying Container Health & Logs](#6-verifying-container-health--logs)
7. [Post-Deployment UI Checklist](#7-post-deployment-ui-checklist)
8. [Firewall & Network Configuration](#8-firewall--network-configuration)

---

## 1. System Prerequisites

The new server should be running **Ubuntu 22.04 LTS** (or comparable Linux distribution). Ensure the following system utilities are installed:

```bash
# Update package list and install general utilities
sudo apt update && sudo apt install -y git curl wget unzip build-essential

# Install Docker
sudo apt install -y docker.io

# Install Docker Compose (v2)
sudo mkdir -p /usr/local/lib/docker/cli-plugins/
sudo curl -SL https://github.com/docker/compose/releases/download/v2.24.1/docker-compose-linux-x86_64 -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# Verify installations
docker --version
docker compose version
```

---

## 2. Cloning the Codebase

Clone the canonical `site-monitoring` repository into the recommended `/home/dev/observability-stack` folder:

```bash
# Create directory structure
sudo mkdir -p /home/dev/
sudo chown -R $USER:$USER /home/dev/
cd /home/dev/

# Clone the repository (using the same API credentials provided)
git clone https://samuelp4@bitbucket.org/Dalvkotit21/site-monitoring.git observability-stack
cd /home/dev/observability-stack
```

---

## 3. Creating the Production `.env` Configuration

Since the `.env` (or `.env.local`) files contain security credentials, they are excluded from Git tracking. You must manually recreate the `.env` file at the root of the project directory.

Create the file:
```bash
nano /home/dev/observability-stack/.env
```

Paste and customize the following environment variables (fill in actual passwords and endpoints):

```env
# ==============================================================
# File: .env
# PRODUCTION ENVIRONMENT CONFIGURATION
# Location: /home/dev/observability-stack/.env
# ==============================================================

# --- Grafana Core Credentials ---
GF_SECURITY_ADMIN_USER=admin
GF_SECURITY_ADMIN_PASSWORD=YOUR_SECURE_ADMIN_PASSWORD
GF_SECURITY_SECRET_KEY=A_RANDOM_LONG_SECRET_HEX_STRING
GF_AUTH_LDAP_BIND_PASSWORD=not-used-locally
GF_SERVER_DOMAIN=YOUR_BRAIN_SERVER_IP
GF_SMTP_ENABLED=false

# --- Custom Node.js Email Relay (msg91-relay container) ---
# Nodemailer SMTP Configuration to send emails through SendGrid
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASS=SG.xxxxxxxxxxxxxxxxxxxxxxxxxxxx  # Your SendGrid API Key
EMAIL_FROM="Intriguing Monitoring System <alerts@yourdomain.com>"
EMAIL_TO=ranjith@dalvkot.com, samuel.p@dalvkot.com
EMAIL_CC=

# --- Alertmanager Webhook Routing ---
# Dynamic values forwarded from host into Alertmanager config
ALERTMANAGER_SMTP_SMARTHOST=smtp.sendgrid.net:587
ALERTMANAGER_SMTP_AUTH_USERNAME=apikey
ALERTMANAGER_SMTP_AUTH_PASSWORD=SG.xxxxxxxxxxxxxxxxxxxxxxxxxxxx
ALERTMANAGER_SMTP_FROM=alerts@yourdomain.com
ALERTMANAGER_SMTP_TO=ranjith@dalvkot.com, samuel.p@dalvkot.com
ALERTMANAGER_WEBHOOK_TOKEN=your-optional-webhook-token

# --- Database Exporter Connections (Metrics) ---
# Targets the MySQL instance on YOUR_DATABASE_HOST_IP
MYSQL_DSN=exporter_user:YOUR_MYSQL_PASSWORD@(YOUR_DATABASE_HOST_IP:3306)/information_schema
MYSQL_USER=exporter_user
MYSQL_PASSWORD=YOUR_MYSQL_PASSWORD
MYSQL_HOST=YOUR_DATABASE_HOST_IP
MYSQL_PORT=3306

# Targets the MS SQL Server on YOUR_DATABASE_HOST_IP
MSSQL_SERVER=YOUR_DATABASE_HOST_IP
MSSQL_PORT=1433
MSSQL_USER=sa
MSSQL_PASSWORD=YOUR_MSSQL_PASSWORD
MSSQL_DATABASE=master
```

Save the file by pressing `Ctrl+O` then `Enter`, and exit with `Ctrl+X`.

---

## 4. Setting up SSH Keys for the Auto-Healer

The **Auto-Healer** container (`auto-healer/server.js`) logs into the app/organ servers remotely to execute service recovery actions (e.g. `pm2 restart`).

*   **Production (Active Mode):** Place the target servers' private SSH key at `/home/dev/observability-stack/auto-healer/id_rsa`. Ensure it has appropriate permissions:
    ```bash
    chmod 600 /home/dev/observability-stack/auto-healer/id_rsa
    ```
*   **Simulation Mode:** If no private SSH key is placed in that directory, the Auto-Healer server will safely log a warning at startup and start in **Simulation Mode**. It will simulate service healing without throwing crashes.

---

## 5. Starting the Stack with Docker Compose

To start the central monitoring stack, launch Docker Compose referencing both the core file and the local override configs:

```bash
# Ensure you are in the stack directory
cd /home/dev/observability-stack

# Launch all containers in detached mode
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --remove-orphans
```

---

## 6. Verifying Container Health & Logs

Check if all core monitoring containers are healthy and running:

```bash
docker ps
```

You should see the following container list operating:
*   `local-grafana` (Port `3000`)
*   `local-prometheus` (Port `9090`)
*   `local-loki` (Port `3100`)
*   `local-alertmanager` (Port `9093`)
*   `local-blackbox` (Port `9115`)
*   `local-mysql-exporter` (Port `9104`)
*   `local-mssql-exporter` (Port `4000`)
*   `local-msg91-relay` (Port `8080`)
*   `local-auto-healer` (Port `8081`)

### 🔍 Troubleshooting Container Crashes

If a container is in a crash loop, view its output logs immediately:

```bash
# View mysql-exporter logs
docker logs local-mysql-exporter

# View email-relay logs
docker logs local-msg91-relay

# View Prometheus logs
docker logs local-prometheus
```

#### ⚠️ Common Startup & Configuration Pitfalls

1. **Prometheus YAML Syntax Errors (`unmarshal errors`)**
   - **Symptom:** `local-prometheus` container enters a crash/restart loop. Logs show errors like:
     `err="parsing YAML file /etc/prometheus/prometheus.yml: yaml: unmarshal errors: line X: field targets not found in type relabel.plain"`
   - **Cause:** Placing `targets:` or `labels:` keys under a `relabel_configs:` block. In Prometheus configuration, `targets:` and `labels:` belong strictly under `static_configs:`.
   - **Fix:** Move target definitions to the `static_configs:` block. Compare with the clean version in your local repository.

2. **Querying Prometheus Returns "Connection Refused" or Empty Output**
   - **Symptom:** Running `curl` queries to Prometheus API returns empty results or fails with `Expecting value: line 1 column 1 (char 0)` in JSON parsers.
   - **Cause:** Prometheus takes 10–15 seconds to load its database and scrape targets upon startup. During this time, it shows `STATUS: Up X seconds (health: starting)` in `docker ps` and will reject API connections.
   - **Fix:** Wait for `docker ps` to display `(healthy)` (about 15-30 seconds), then check `docker logs --tail 20 local-prometheus` to confirm `Server is ready to receive web requests` before running API queries.

3. **Mangled Queries / Paste Formatting Issues**
   - **Symptom:** Complex PromQL queries pasted directly into the UAT terminal get split or mangled due to terminal line-wrapping.
   - **Fix:** Avoid manual URL encoding. Use `curl`'s built-in URL-encoding flags:
     ```bash
     curl -s -G "http://localhost:9090/api/v1/query" --data-urlencode 'query=probe_success' | python3 -m json.tool
     ```

4. **Running Server Commands on Local Windows Host**
   - **Symptom:** `docker restart` or `docker compose` commands fail with connection errors on your local machine:
     `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`
   - **Cause:** Docker is not running locally on Windows. The monitoring stack runs on the remote UAT server.
   - **Fix:** SSH into the UAT server (`ssh dev@YOUR_BRAIN_SERVER_IP`) before executing container administration or restart commands.

---

## 7. Post-Deployment UI Checklist

Once the containers are up, perform the following verifications in your web browser:

### 1. Grafana Dashboard Control Center (`http://YOUR_BRAIN_SERVER_IP:3000`)
*   Log in using the `admin` username and the password set in your `.env`.
*   Navigate to **Dashboards**. The entire suite of dashboards (including PM2 Performance, SSL tracking, Database metrics, and Ping Health) is auto-provisioned from `/home/dev/observability-stack/grafana/provisioning/`.
*   Verify data is rendering by switching between targets in the dropdown selectors.

### 2. Prometheus Target Matrix (`http://YOUR_BRAIN_SERVER_IP:9090/targets`)
*   Open the targets page in Prometheus.
*   Ensure the status of the `node`, `pm2`, `mysql`, `mssql`, and `blackbox` exporters is `UP` (green).

### 3. Blackbox Probe Exporter (`http://YOUR_BRAIN_SERVER_IP:9115`)
*   Verify that the prober is responding. You can run a manual target probe test command from the server:
    ```bash
    curl -s "http://localhost:9115/probe?target=https://vahs.vykocms.com/auth/signin&module=http_2xx" | grep probe_success
    ```
    It should return `probe_success 1`.

### 4. Alertmanager (`http://YOUR_BRAIN_SERVER_IP:9093`)
*   Ensure Alertmanager loads and shows the active alerting rules inherited from `/home/dev/observability-stack/prometheus/rules/`.

---

## 8. Firewall & Network Configuration

Ensure the Brain Server firewall allows inbound traffic on the following crucial ports:

| Port | Protocol | Purpose | Access Level |
|------|----------|---------|--------------|
| `3000` | TCP | Grafana Web UI | Internal Dev Ops Team |
| `3100` | TCP | Loki Log Ingest API | Open to all App/Organ Node IPs |
| `9090` | TCP | Prometheus Engine UI | Internal Dev Ops Team |
| `9115` | TCP | Blackbox Exporter UI/Probes | Local container loop |
| `9093` | TCP | Alertmanager UI | Internal Dev Ops Team |
| `8080` | TCP | Msg91 Email Relay | Local container loop |
| `8081` | TCP | Auto-Healer Hook Endpoint | Internal Loki/Webhook access |
