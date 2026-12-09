(() => {
  const page = document.body.dataset.page;
  const severityRank = { Critical: 0, High: 1, Moderate: 2, Low: 3 };
  const map = L.map('map', { scrollWheelZoom: true }).setView([22.9734, 78.6569], 5);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);

  let incidents = [];
  let selectedIncident = null;
  let activeFilter = 'All';
  let locationMarker = null;
  const markerEntries = [];
  const elements = (id) => document.getElementById(id);

  function safe(value, fallback = '—') {
    if (value === null || value === undefined || value === '') return fallback;
    return String(value);
  }

  function severityIcon(severity) {
    const color = { Critical: '#d87b79', High: '#d7a36c', Moderate: '#c4b36e', Low: '#7fa9c6' }[severity] || '#929ba1';
    return L.divIcon({ className: '', html: `<span class="incident-marker" style="--marker-color:${color}"></span>`, iconSize: [28, 28], iconAnchor: [14, 14] });
  }

  function popupContent(incident) {
    const wrapper = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = safe(incident.incident, 'Incident');
    const location = document.createElement('div');
    location.textContent = safe(incident.location);
    const severity = document.createElement('div');
    severity.textContent = `Severity: ${safe(incident.severity, 'Unclassified')}`;
    wrapper.append(title, location, severity);
    return wrapper;
  }

  function visibleForFilter(incident) {
    return activeFilter === 'All' || incident.severity === activeFilter;
  }

  function applyFilter() {
    markerEntries.forEach(({ marker, incident }) => {
      if (visibleForFilter(incident)) marker.addTo(map);
      else map.removeLayer(marker);
    });
    document.querySelectorAll('.filter-chip').forEach((chip) => {
      const selected = chip.dataset.filter === activeFilter;
      chip.classList.toggle('active', selected);
      chip.setAttribute('aria-pressed', String(selected));
    });
    renderIncidentList();
  }

  function renderIncidentList() {
    const list = elements('incident-list');
    if (!list) return;
    list.replaceChildren();
    const visible = incidents.filter(visibleForFilter);
    elements('incident-count').textContent = String(visible.length);
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'No incidents match this severity.';
      list.append(empty);
      return;
    }
    visible.forEach((incident) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `incident-row${selectedIncident === incident ? ' selected' : ''}`;
      row.setAttribute('aria-pressed', String(selectedIncident === incident));
      const top = document.createElement('div');
      top.className = 'incident-row-top';
      const title = document.createElement('span');
      title.className = 'incident-row-title';
      title.textContent = safe(incident.incident, 'Incident');
      const badge = document.createElement('span');
      badge.className = `severity-badge ${(incident.severity || '').toLowerCase() || 'neutral'}`;
      badge.textContent = safe(incident.severity, 'Unclassified');
      top.append(title, badge);
      const location = document.createElement('div');
      location.className = 'incident-row-location';
      location.textContent = safe(incident.location);
      const reason = document.createElement('p');
      reason.className = 'incident-row-reason';
      reason.textContent = safe(incident.severity_reason, 'No assessment details provided.');
      row.append(top, location, reason);
      row.addEventListener('click', () => selectIncident(incident, true));
      list.append(row);
    });
  }

  function displayIncident(incident) {
    const severity = incident.severity || '';
    if (elements('ai-disaster')) elements('ai-disaster').textContent = safe(incident.incident, 'Incident');
    if (elements('ai-location')) elements('ai-location').textContent = safe(incident.location);
    if (elements('ai-reasoning')) elements('ai-reasoning').textContent = safe(incident.severity_reason, 'No assessment details provided.');
    if (elements('ai-recommendation')) elements('ai-recommendation').textContent = (incident.priority_tasks || []).join(', ') || 'No priority tasks provided.';
    if (elements('ai-confidence')) elements('ai-confidence').textContent = safe(incident.confidence, 'Not provided');
    if (elements('ai-severity')) {
      elements('ai-severity').textContent = safe(severity, 'Unclassified');
      elements('ai-severity').className = `severity-badge ${(severity || '').toLowerCase() || 'neutral'}`;
    }
    if (elements('ai-status-chip')) elements('ai-status-chip').textContent = safe(incident.status, 'Status unknown');
    const summary = elements('allocator-summary');
    if (summary) {
      summary.replaceChildren();
      const mark = document.createElement('span'); mark.className = 'empty-mark'; mark.textContent = '•';
      const text = document.createElement('span');
      text.textContent = (incident.priority_tasks || []).length ? `Suggested priorities: ${incident.priority_tasks.join(', ')}. These are planning prompts only; resource availability is not connected.` : 'No suggested tasks are available for this record.';
      summary.append(mark, text);
      elements('prepare-allocation').disabled = false;
    }
    if (elements('ops-selected')) elements('ops-selected').textContent = `${safe(incident.incident, 'Incident')} · ${safe(incident.location)}`;
    if (page === 'operations') loadOpsDetails(incident);
    renderIncidentList();
  }

  async function selectIncident(incident, zoom) {
    selectedIncident = incident;
    displayIncident(incident);
    const matching = markerEntries.find((entry) => entry.incident === incident);
    if (matching && !visibleForFilter(incident)) {
      activeFilter = 'All';
      applyFilter();
    }
    if (matching && zoom) {
      map.flyTo([incident.lat, incident.lng], Math.max(map.getZoom(), 7), { duration: 0.5 });
      matching.marker.openPopup();
    }
  }

  async function loadOpsDetails(incident) {
    try {
      const response = await fetch('/evacuation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ incident })
      });
      const data = await response.json();
      elements('zoneA').textContent = data.zoneA || 'Not verified';
      elements('capacity').textContent = data.capacity || 'Not connected';
      elements('route').textContent = data.route || 'No verified evacuation route available.';
      elements('route-status').textContent = data.verified ? 'Verified' : 'Unverified';
    } catch (error) {
      elements('route').textContent = 'Route service unavailable.';
    }
    try {
      const response = await fetch('/resources', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ incident })
      });
      const data = await response.json();
      elements('hospital-status').textContent = data.hospital?.available || 'Availability unknown';
      elements('ambulance-status').textContent = data.ambulance?.available || 'Availability unknown';
      elements('fire-status').textContent = data.fire?.available || 'Availability unknown';
      elements('police-status').textContent = data.police?.available || 'Availability unknown';
      elements('resource-ai').textContent = data.recommendation || 'Confirm capacity directly with local agencies.';
    } catch (error) {
      elements('resource-ai').textContent = 'Resource information is unavailable.';
    }
  }

  function addIncident(incident) {
    const marker = L.marker([incident.lat, incident.lng], { icon: severityIcon(incident.severity) }).addTo(map);
    marker.bindPopup(popupContent(incident));
    marker.on('click', () => selectIncident(incident, false));
    markerEntries.push({ marker, incident });
  }

  async function loadIncidents(refresh = false) {
    const status = document.querySelector('.data-status');
    const refreshButton = elements('refresh-incidents');
    if (refreshButton) { refreshButton.disabled = true; refreshButton.textContent = refresh ? 'Refreshing' : 'Refresh news'; }
    try {
      const response = await fetch(refresh ? '/incidents?refresh=1' : '/incidents');
      if (!response.ok) throw new Error('Incident request failed');
      const payload = await response.json();
      // The endpoint retains its original array response contract.
      markerEntries.forEach(({ marker }) => map.removeLayer(marker));
      markerEntries.length = 0;
      selectedIncident = null;
      incidents = (Array.isArray(payload) ? payload : payload.incidents || [])
        .filter((item) => Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng)) && item.location && item.incident)
        .sort((a, b) => (severityRank[a.severity] ?? 4) - (severityRank[b.severity] ?? 4));
      incidents.forEach(addIncident);
      if (status) {
        const source = response.headers.get('X-Data-Source') || 'demo';
        status.classList.add(source === 'live_news_ai_classification' ? 'live' : 'demo');
        elements('data-status').textContent = source === 'live_news_ai_classification' ? 'AI classified news · verify' : (refresh ? (response.headers.get('X-Data-Notice') || 'Demonstration incident data') : 'Demonstration incident data');
      }
      applyFilter();
      if (incidents.length) map.fitBounds(L.featureGroup(markerEntries.map((entry) => entry.marker)).getBounds().pad(0.12), { maxZoom: 6 });
    } catch (error) {
      if (status) {
        status.classList.add('demo');
        elements('data-status').textContent = 'Incident data unavailable';
      }
      const list = elements('incident-list');
      if (list) list.innerHTML = '<p class="empty-state">Unable to load incident records. Check the Flask server and try again.</p>';
    } finally {
      if (refreshButton) { refreshButton.disabled = false; refreshButton.textContent = 'Refresh news'; }
    }
  }

  document.querySelectorAll('.filter-chip').forEach((chip) => chip.addEventListener('click', () => {
    activeFilter = chip.dataset.filter;
    applyFilter();
  }));

  elements('fit-map')?.addEventListener('click', () => {
    const visible = markerEntries.filter(({ incident }) => visibleForFilter(incident)).map(({ marker }) => marker);
    if (visible.length) map.fitBounds(L.featureGroup(visible).getBounds().pad(0.12), { maxZoom: 7 });
  });
  elements('refresh-incidents')?.addEventListener('click', () => loadIncidents(true));

  elements('search-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = elements('searchx').value.trim();
    if (!query) return;
    const button = elements('srchbtn');
    button.disabled = true;
    button.textContent = 'Searching';
    try {
      const response = await fetch('/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query })
      });
      const place = await response.json();
      if (!response.ok) throw new Error(place.error || 'Location search failed.');
      map.flyTo([place.lat, place.lng], 9);
      if (locationMarker) map.removeLayer(locationMarker);
      locationMarker = L.marker([place.lat, place.lng]).addTo(map).bindPopup(place.location).openPopup();
      elements('map-caption').textContent = `Location search only: ${place.location}. No incident has been verified here.`;
    } catch (error) {
      elements('map-caption').textContent = error.message || 'Location search is temporarily unavailable.';
    } finally {
      button.disabled = false;
      button.textContent = 'Search';
    }
  });

  elements('prepare-allocation')?.addEventListener('click', () => {
    if (!selectedIncident) return;
    elements('allocation-feedback').textContent = 'Demo planning note prepared locally. Confirm actual inventory and coordinate dispatch through official agency channels.';
  });

  elements('chat-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = elements('user-message');
    const question = input.value.trim();
    if (!question) return;
    if (!selectedIncident) {
      elements('chat-area').textContent = 'Select an incident marker before asking a question.';
      return;
    }
    const area = elements('chat-area');
    const user = document.createElement('p'); user.className = 'chat-bubble user'; user.textContent = question;
    const reply = document.createElement('p'); reply.className = 'chat-bubble'; reply.textContent = 'Checking assistant availability…';
    area.append(user, reply); input.value = ''; area.scrollTop = area.scrollHeight;
    try {
      const response = await fetch('/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, incident: selectedIncident }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'AI assistant request failed.');
      reply.textContent = data.reply;
    } catch (error) {
      reply.textContent = error.message || 'Unable to contact the AI assistant.';
    }
    area.scrollTop = area.scrollHeight;
  });

  loadIncidents();
  // Leaflet needs a size refresh after responsive layout changes.
  window.addEventListener('resize', () => map.invalidateSize());
  window.setTimeout(() => map.invalidateSize(), 100);
})();
