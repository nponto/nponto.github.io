const statusEl = document.getElementById('status');
const eventsEl = document.getElementById('events');

const palette = [
  '#6ea8ff',
  '#9b87f5',
  '#56d4c7',
  '#ffb86b',
  '#ff7eb6',
  '#8be36a',
];

function colorForName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return palette[Math.abs(hash) % palette.length];
}

function formatDayLabel(isoOrText) {
  if (!isoOrText) return 'Unknown date';
  const date = new Date(isoOrText);
  if (Number.isNaN(date.getTime())) return isoOrText;
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTime(isoOrText) {
  if (!isoOrText) return '';
  const date = new Date(isoOrText);
  if (Number.isNaN(date.getTime())) return isoOrText;
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function groupEvents(events) {
  const groups = new Map();

  for (const event of events) {
    const key = event.showtime_iso || event.showtime || 'Unknown';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }

  return [...groups.entries()].sort(([a], [b]) => {
    const da = new Date(a).getTime();
    const db = new Date(b).getTime();
    if (Number.isNaN(da) || Number.isNaN(db)) return String(a).localeCompare(String(b));
    return da - db;
  });
}

function renderEvents(events) {
  if (!events.length) {
    statusEl.textContent = 'No upcoming showtimes yet.';
    eventsEl.innerHTML =
      '<div class="empty">Text a ticket screenshot to the shared inbox to add the first event.</div>';
    return;
  }

  statusEl.textContent = `${events.length} showtime${events.length === 1 ? '' : 's'} on the calendar`;

  eventsEl.innerHTML = groupEvents(events)
    .map(([dayKey, dayEvents]) => {
      const cards = dayEvents
        .map((event) => {
          const color = colorForName(event.user_name || 'Guest');
          const timeLabel = event.showtime_iso
            ? formatTime(event.showtime_iso)
            : event.showtime;

          return `
            <article class="event-card">
              <div class="event-header">
                <h3 class="event-title">${escapeHtml(event.movie)}</h3>
                <span class="badge" style="background:${color}22;color:${color}">${escapeHtml(event.user_name || 'Guest')}</span>
              </div>
              <div class="event-meta">
                <div>${escapeHtml(timeLabel)}</div>
                ${event.theatre ? `<div>${escapeHtml(event.theatre)}</div>` : ''}
                ${event.seat ? `<div>Seat ${escapeHtml(event.seat)}</div>` : ''}
              </div>
            </article>
          `;
        })
        .join('');

      return `
        <section class="day-group">
          <h2>${escapeHtml(formatDayLabel(dayKey))}</h2>
          ${cards}
        </section>
      `;
    })
    .join('');
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function loadEvents() {
  const response = await fetch('/api/events');
  if (response.status === 401) {
    window.location.href = '/login';
    return;
  }

  if (!response.ok) {
    statusEl.textContent = 'Could not load events.';
    return;
  }

  const data = await response.json();
  renderEvents(data.events || []);
}

loadEvents();
setInterval(loadEvents, 30000);
