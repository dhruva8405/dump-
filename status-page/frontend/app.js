document.addEventListener('DOMContentLoaded', () => {
    fetchStatus();
    // Request permission for browser desktop notifications
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
    // Poll every 15 seconds
    setInterval(fetchStatus, 15000);
});

async function fetchStatus() {
    try {
        const response = await fetch('/api/status');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();

        updateGlobalBanner(data.global);
        updateMetrics(data.metrics);
        updateServiceLists(data.services);

        const timestamp = new Date(data.global.lastUpdated);
        document.getElementById('last-updated').innerText = `Last Updated: ${timestamp.toLocaleTimeString()}`;

    } catch (error) {
        console.error('Failed to fetch status:', error);
        document.getElementById('global-status-text').innerText = 'Unable to reach Status API';
        document.getElementById('global-banner').className = 'banner banner-outage';
    }
}

function updateGlobalBanner(globalData) {
    const banner = document.getElementById('global-banner');
    const text   = document.getElementById('global-status-text');

    banner.className = `banner banner-${globalData.status}`;
    // Use textContent — never inject untrusted data into innerHTML
    text.textContent = globalData.message;

    const pulse = document.querySelector('.pulse-ring');
    if (pulse) pulse.style.backgroundColor = `var(--color-${globalData.status})`;
}

function updateMetrics(metrics) {
    if (!metrics) return;
    // Bug 7 fix: show "Unavailable" when backend returns null (Prometheus is down)
    document.getElementById('metric-uptime').textContent    = metrics.uptime    ?? 'Unavailable';
    document.getElementById('metric-latency').textContent   = metrics.latency   ?? 'Unavailable';
    document.getElementById('metric-incidents').textContent = metrics.incidents  ?? 'Unavailable';
}

const previousStatuses = {};
let isFirstLoad = true;

function triggerDesktopNotification(service) {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
        const title = `🚨 OUTAGE DETECTED: ${service.name}`;
        const options = {
            body: `Service "${service.name}" (${service.id}) has just gone offline!`,
            tag: service.id, // groups notifications for same service
            requireInteraction: true // requires user interaction to dismiss
        };
        new Notification(title, options);
    }
}

function updateServiceLists(services) {
    const infraList = document.getElementById('infrastructure-list');
    const appList   = document.getElementById('application-list');

    // Clear skeletons
    infraList.innerHTML = '';
    appList.innerHTML = '';

    services.forEach(service => {
        // Trigger notification if status transitions from operational to outage (skip initial load outages)
        const prevStatus = previousStatuses[service.id];
        if (!isFirstLoad && prevStatus && prevStatus === 'operational' && service.status === 'outage') {
            triggerDesktopNotification(service);
        }
        previousStatuses[service.id] = service.status;

        // Bug 4 Fix: build DOM nodes with textContent, never innerHTML with untrusted data
        const item = document.createElement('div');
        item.className = 'service-item';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'service-name';
        nameSpan.textContent = service.name;  // safe — no HTML parsing

        const statusDiv = document.createElement('div');
        statusDiv.className = `status-indicator ${service.status}`;

        const dot = document.createElement('span');
        dot.className = `dot ${service.status}`;

        statusDiv.appendChild(dot);
        statusDiv.appendChild(document.createTextNode(capitalize(service.status)));

        item.appendChild(nameSpan);
        item.appendChild(statusDiv);

        if (service.type === 'Infrastructure') {
            infraList.appendChild(item);
        } else {
            appList.appendChild(item);
        }
    });

    isFirstLoad = false;

    if (!infraList.hasChildNodes()) {
        const el = document.createElement('div');
        el.className = 'service-item';
        const span = document.createElement('span');
        span.className = 'service-name';
        span.style.color = 'var(--text-secondary)';
        span.textContent = 'No infrastructure reported';
        el.appendChild(span);
        infraList.appendChild(el);
    }
    if (!appList.hasChildNodes()) {
        const el = document.createElement('div');
        el.className = 'service-item';
        const span = document.createElement('span');
        span.className = 'service-name';
        span.style.color = 'var(--text-secondary)';
        span.textContent = 'No applications reported';
        el.appendChild(span);
        appList.appendChild(el);
    }
}

function capitalize(str) {
    if (!str) return '';
    return str.charAt(0).toUpperCase() + str.slice(1);
}
