/* Hermes Dashboard client — vanilla JS, no deps, works as a static file. */
(() => {
  const D = window.__dash = {
    data: null, fetchedAt: 0, errors: [], metric: 'total', showAll: false,
    open: new Set(), selDay: -1, loading: false,
  };
  window.addEventListener('error', e => D.errors.push(String((e && e.message) || e)));
  window.addEventListener('unhandledrejection', e => D.errors.push(String(e && e.reason)));

  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NF = new Intl.NumberFormat('en-US');

  function fmtTok(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e8) return (n / 1e6).toFixed(0) + 'M';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'K';
    return String(n);
  }
  function ago(ts) {
    if (!ts) return '—';
    const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  function dur(sec) {
    sec = Math.max(0, Math.floor(sec));
    if (sec < 60) return sec + 's';
    if (sec < 3600) return Math.floor(sec / 60) + 'm ' + String(sec % 60).padStart(2, '0') + 's';
    return Math.floor(sec / 3600) + 'h ' + String(Math.floor((sec % 3600) / 60)).padStart(2, '0') + 'm';
  }
  function clock(ts) {
    if (!ts) return '—';
    const d = new Date(ts * 1000);
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  function dayLabel(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const now = new Date();
    if (dt.toDateString() === now.toDateString()) return 'Today';
    if (Math.abs(now - dt) < 86400e3 * 2) return 'Yesterday';
    return dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function dayShort(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function pctStr(v) {
    if (v >= 10) return Math.round(v) + '%';
    if (v >= 1) return v.toFixed(1) + '%';
    if (v >= 0.01) return v.toFixed(2) + '%';
    return '<0.01%';
  }
  const METRICS = [
    ['total', 'Total'], ['input', 'Input'], ['output', 'Output'], ['cache_read', 'Cached'],
  ];
  const metricVal = (d, k) => k === 'total' ? (d.input + d.output + d.cache_read + d.reasoning) : d[k];

  /* ------------------------------ render ------------------------------ */
  function render() {
    const d = D.data;
    if (!d) return;
    const live = d.live || { count: 0, sessions: [], jobs: [], delegations: [] };
    const t = d.totals || {};
    const today = t.today || {};
    const all = t.all || {};

    // hero
    const models = [...new Set(live.sessions.map(s => s.model))];
    const hero = `
      <section class="hero">
        <div class="card hero-main">
          <div class="hero-label">${live.count ? '<span class="pulse"></span> Running now' : '<span class="dot"></span> Nothing running'}</div>
          <div class="big${live.count ? '' : ' idle'}" id="runCount">${live.count}</div>
          <div class="hero-sub">${live.count
            ? `${live.count} active session${live.count > 1 ? 's' : ''} · ${esc(models.join(', ') || '—')}`
            : 'Idle — nothing to keep the Mac up for.'}</div>
          <div class="hero-sub power-line" title="${esc((d.power && d.power.reason) || '')}">${d.power && d.power.sleep_disabled
            ? 'Mac stays awake while the lid is closed'
            : 'Mac can sleep when the lid closes'}</div>
        </div>
        <div class="hero-stats">
          <div class="card stat">
            <span class="stat-label">Tokens today</span>
            <span class="stat-val" id="statToday">${fmtTok(today.total)}</span>
            <span class="stat-sub"><span>${fmtTok(today.input)} in</span> · <span>${fmtTok(today.output)} out</span> · <span>${fmtTok(today.cache_read)} cached</span></span>
          </div>
          <div class="card stat">
            <span class="stat-label">Cached today</span>
            <span class="stat-val" id="statCached">${fmtTok(today.cache_read)}</span>
            <span class="stat-sub"><span>${today.total ? Math.round(today.cache_read / today.total * 100) + '% of tokens' : 'prompt cache'}</span> <span>read from prompt cache</span></span>
          </div>
          <div class="card stat">
            <span class="stat-label">Sessions today</span>
            <span class="stat-val" id="statSessions">${NF.format(today.sessions || 0)}</span>
            <span class="stat-sub"><span>${NF.format(all.sessions || 0)} all time</span> · <span>${fmtTok(all.total)} tokens</span></span>
          </div>
        </div>
      </section>`;

    // live cards
    let liveHtml = '';
    if (live.sessions.length) {
      liveHtml = `<section>
        <h2>Live sessions</h2>
        <div class="live-list">${live.sessions.map(s => {
          const tok = s.tokens || {};
          const extraModels = (s.models || []).filter(m => m.model !== s.model);
          return `<article class="card live-card" data-turn="${esc(s.turn_started_at || '')}">
            <div class="lc-head">
              <span class="pulse"></span>
              <h3 class="lc-title" title="${esc(s.title)}">${esc(s.title)}</h3>
              <span class="lc-time" data-elapsed>0s</span>
            </div>
            <div class="chips">
              <span class="chip model">${esc(s.model)}</span>
              ${s.provider ? `<span class="chip">${esc(s.provider)}</span>` : ''}
              ${s.platform ? `<span class="chip">${esc(s.platform)}</span>` : ''}
              ${extraModels.map(m => `<span class="chip model">+ ${esc(m.model)}</span>`).join('')}
              ${s.subagent ? '<span class="chip">subagent</span>' : ''}
            </div>
            <div class="lc-metrics">
              <div class="m"><b>${fmtTok(tok.input)}</b><span>input</span></div>
              <div class="m"><b>${fmtTok(tok.output)}</b><span>output</span></div>
              <div class="m"><b>${fmtTok(tok.cache_read)}</b><span>cached</span></div>
              <div class="m"><b>${fmtTok(tok.reasoning)}</b><span>reasoning</span></div>
            </div>
            <div class="lc-foot">
              <span>${NF.format(s.messages || 0)} messages · ${NF.format(s.tool_calls || 0)} tool calls</span>
              <span>session started ${ago(s.started_at)}</span>
              <span>last active ${ago(s.last_activity_at)}</span>
            </div>
          </article>`;
        }).join('')}</div>
      </section>`;
    }

    // background jobs + delegations
    let workHtml = '';
    if (live.jobs.length || live.delegations.length) {
      workHtml = `<section>
        <h2>Background work</h2>
        <div class="card row-list">
          ${live.jobs.map(j => `<div class="job-row">
            <span class="pulse"></span>
            <span class="job-cmd" title="${esc(j.command)}">${esc(j.command)}</span>
            <span class="job-time" data-started="${esc(j.started_at || '')}">${dur(Date.now() / 1000 - (j.started_at || Date.now() / 1000))}</span>
          </div>`).join('')}
          ${live.delegations.map(x => `<div class="job-row">
            <span class="pulse"></span>
            <span class="job-cmd">delegation ${esc(x.id)} <span class="muted">· ${esc(x.state)}</span></span>
            <span class="job-time" data-started="${esc(x.started_at || '')}">${dur(Date.now() / 1000 - (x.started_at || Date.now() / 1000))}</span>
          </div>`).join('')}
        </div>
      </section>`;
    }

    // chart — a true last-14-calendar-days timeline (days without activity are zero bars)
    const map = new Map((d.by_day || []).map(x => [x.d, x]));
    const days = [];
    {
      const now = new Date();
      for (let i = 13; i >= 0; i--) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const iso = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
        days.push(map.get(iso) || { d: iso, sessions: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0 });
      }
    }
    const vals = days.map(x => metricVal(x, D.metric));
    const max = Math.max(1, ...vals);
    let sel = D.selDay >= 0 && D.selDay < days.length ? D.selDay : days.length - 1;
    const selDay = days[sel];
    const chartHtml = `<section>
      <div class="chart-head">
        <h2 style="margin:0">Token usage · last 14 days</h2>
        <div class="seg" id="metricSeg">${METRICS.map(([k, l]) => `<button data-metric="${k}" class="${k === D.metric ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div class="card chart">
        <div class="chart-readout" id="chartReadout"><span class="readout-main">${selDay ? `<b>${dayLabel(selDay.d)}</b> · ${fmtTok(metricVal(selDay, D.metric))} tokens · ${selDay.sessions} session${selDay.sessions === 1 ? '' : 's'}` : ''}</span><span class="scale-note">bars scaled to ${fmtTok(max)} · amber = selected</span></div>
        <div class="plot">
          <div class="grid-lines"><i></i><i></i><i></i></div>
          ${days.map((x, i) => {
            const v = metricVal(x, D.metric);
            const h = v ? Math.max(3, Math.round(v / max * 100)) : 0;
            return `<button class="bar-col${i === sel ? ' sel' : ''}${i === days.length - 1 ? ' today' : ''}" data-day="${i}" aria-label="${dayShort(x.d)} ${fmtTok(v)}" style="--h:${h}%"><span class="bar-fill"></span></button>`;
          }).join('')}
        </div>
        <div class="bar-x">${days.map((x, i) => `<span>${(days.length - 1 - i) % 4 === 0 ? dayShort(x.d) : ''}</span>`).join('')}</div>
      </div>
    </section>`;

    // models + tasks
    const modelSum = (d.by_model || []).reduce((a, m) => a + m.total, 0) || 1;
    const modelMax = Math.max(1, ...(d.by_model || []).map(m => m.total));
    const modelsHtml = `<section>
      <h2>Models <span class="h-note">bars scaled to the largest</span></h2>
      <div class="card row-list">
        ${(d.by_model || []).map(m => `<div class="mrow">
          <div class="mrow-top"><span class="mname">${esc(m.model)}</span><span class="mval">${fmtTok(m.total)}<small>${pctStr(m.total / modelSum * 100)}</small></span></div>
          <div class="msub">${esc(m.provider || 'local')} · ${fmtTok(m.input)} in · ${fmtTok(m.output)} out · ${m.sessions} session${m.sessions === 1 ? '' : 's'} · ${NF.format(m.calls)} calls</div>
          <div class="share"><i style="width:${Math.max(2, Math.round(m.total / modelMax * 100))}%"></i></div>
        </div>`).join('') || '<div class="empty">No model usage yet.</div>'}
      </div>
    </section>`;

    const taskMax = Math.max(1, ...(d.by_task || []).map(x => x.total));
    const tasksHtml = `<section>
      <h2>Where tokens go <span class="h-note">bars scaled to the largest</span></h2>
      <div class="card row-list">
        ${(d.by_task || []).map(x => `<div class="trow">
          <div class="trow-top"><span class="tname">${esc(x.task)}<small>${NF.format(x.calls)} calls</small></span><span class="tval">${fmtTok(x.total)}</span></div>
          <div class="share sm"><i style="width:${Math.max(2, Math.round(x.total / taskMax * 100))}%"></i></div>
        </div>`).join('') || '<div class="empty">No usage yet.</div>'}
      </div>
    </section>`;

    // sessions
    const sess = d.sessions || [];
    const shown = D.showAll ? sess : sess.slice(0, 12);
    const sessHtml = `<section>
      <h2>Recent sessions</h2>
      <div class="card">
        <div class="sess-list">
          ${shown.map(s => {
            const isOpen = D.open.has(s.id);
            const st = s.status || 'idle';
            return `<button class="srow" data-sess="${esc(s.id)}" aria-expanded="${isOpen}">
                <span class="sdot ${esc(st)}"></span>
                <span style="min-width:0">
                  <div class="s-title" title="${esc(s.title)}">${esc(s.title)}${s.subagent ? ' <span class="muted" style="font-size:12px">· subagent</span>' : ''}</div>
                  <div class="s-meta">${esc(s.model)}${s.provider ? ' · ' + esc(s.provider) : ''} · ${s.source || '—'} · ${s.status === 'running' ? 'running now' : (ago(s.started_at) + ' start')} · ${NF.format(s.messages)} msgs</div>
                </span>
                <span class="s-tok">${fmtTok(s.tokens.total)}<small>${s.status === 'running' ? 'live' : ago(s.last_activity_at)}</small></span>
              </button>
              ${isOpen ? `<div class="sdetail">
                <dl>
                  <div><dt>Input</dt><dd>${NF.format(s.tokens.input)}</dd></div>
                  <div><dt>Output</dt><dd>${NF.format(s.tokens.output)}</dd></div>
                  <div><dt>Cached read</dt><dd>${NF.format(s.tokens.cache_read)}</dd></div>
                  <div><dt>Reasoning</dt><dd>${NF.format(s.tokens.reasoning)}</dd></div>
                  <div><dt>Messages</dt><dd>${NF.format(s.messages)}</dd></div>
                  <div><dt>Tool calls</dt><dd>${NF.format(s.tool_calls)}</dd></div>
                  <div><dt>Started</dt><dd>${clock(s.started_at)} · ${dayLabel(new Date(s.started_at * 1000).toISOString().slice(0, 10))}</dd></div>
                  <div><dt>Last activity</dt><dd>${clock(s.last_activity_at)} · ${ago(s.last_activity_at)}</dd></div>
                </dl>
                <div class="idline">${esc(s.id)}</div>
              </div>` : ''}`;
          }).join('')}
        </div>
        ${sess.length > 12 ? `<button class="more-btn" id="moreSess">${D.showAll ? 'Show fewer' : `Show all ${sess.length} sessions`}</button>` : ''}
      </div>
    </section>`;

    $('app').innerHTML = hero + liveHtml + workHtml + chartHtml + `<div class="grid-2">${modelsHtml}${tasksHtml}</div>` + sessHtml;
    $('footHost').textContent = `${d.host || 'this Mac'} · snapshot ${ago(d.generated_at)}`;
    const pc = $('powerChip');
    const awake = !!(d.power && d.power.sleep_disabled);
    pc.textContent = awake ? 'Mac awake' : 'Mac can sleep';
    pc.title = (d.power && d.power.reason) || '';
    pc.classList.toggle('on', awake);
    updateTickers();
    wire();
  }

  /* ------------------------------ events ------------------------------ */
  function wire() {
    const app = $('app');
    app.onclick = ev => {
      const segBtn = ev.target.closest('#metricSeg button');
      if (segBtn) { D.metric = segBtn.dataset.metric; render(); return; }
      const bar = ev.target.closest('.bar-col');
      if (bar) { D.selDay = Number(bar.dataset.day); render(); return; }
      const row = ev.target.closest('.srow');
      if (row) {
        const id = row.dataset.sess;
        if (D.open.has(id)) D.open.delete(id); else D.open.add(id);
        render(); return;
      }
      if (ev.target.closest('#moreSess')) { D.showAll = !D.showAll; render(); }
    };
  }

  /* ------------------------------ tickers ----------------------------- */
  function updateTickers() {
    const d = D.data;
    if (!d) return;
    const now = Date.now() / 1000;
    document.querySelectorAll('.live-card').forEach(el => {
      const ts = Number(el.dataset.turn);
      const out = el.querySelector('[data-elapsed]');
      if (ts && out) out.textContent = 'turn ' + dur(now - ts);
    });
    document.querySelectorAll('.job-time[data-started]').forEach(el => {
      const ts = Number(el.dataset.started);
      if (ts) el.textContent = dur(now - ts);
    });
    const upd = $('updated');
    if (upd) upd.textContent = 'snapshot ' + ago(d.generated_at);
    const fh = $('footHost');
    if (fh) fh.textContent = `${d.host || 'this Mac'} · snapshot ${ago(d.generated_at)}`;
  }

  function setStatus(ok) {
    const c = $('conn');
    const live = D.data && D.data.live && D.data.live.count > 0;
    c.classList.toggle('live', !!ok && !!live);
    $('connText').textContent = !ok ? 'offline' : (live ? 'live' : 'idle');
  }

  /* ------------------------------ loading ----------------------------- */
  // On GitHub Pages the live snapshot is read from two places and the newer one wins:
  //  1. GitHub REST contents API on the `live` branch — fresh (~60s CDN), but unauthenticated limit is
  //     60 req/hour per IP, so it is throttled to one call per ~65s here in the page.
  //  2. raw.githubusercontent.com on the same branch — no rate limit, but CDN-cached up to 5 minutes.
  // A data-only branch push does not consume GitHub Pages' ~10 builds/hour quota. Locally server.mjs
  // serves the same-origin data.json live. The committed data.json is the last-resort fallback.
  const RAW_DATA = 'https://raw.githubusercontent.com/KartBala07/HermesDashboard/live/data.json';
  const API_DATA = 'https://api.github.com/repos/KartBala07/HermesDashboard/contents/data.json?ref=live';
  const REMOTE = location.hostname === 'kartbala07.github.io';
  let lastApiAt = 0, apiBackoffUntil = 0;
  const decodeApi = async res => {
    if (res.status === 403 || res.status === 429) { apiBackoffUntil = Date.now() + 900000; throw new Error('api ' + res.status); }
    if (!res.ok) throw new Error('api ' + res.status);
    const j = await res.json();
    const bin = atob((j.content || '').replace(/\s/g, ''));
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  };
  async function fetchData() {
    if (!REMOTE) {
      const res = await fetch('data.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      D.source = 'local';
      return res.json();
    }
    const rawP = fetch(RAW_DATA + '?t=' + Date.now(), { cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject(new Error('raw ' + r.status)))
      .catch(e => { D.rawErr = String(e.message || e); return null; });
    let apiP = Promise.resolve(null);
    if (Date.now() > Math.max(lastApiAt + 65000, apiBackoffUntil)) {
      lastApiAt = Date.now();
      apiP = fetch(API_DATA + '&t=' + Date.now(), { cache: 'no-store' })
        .then(decodeApi)
        .catch(e => { D.apiErr = String(e.message || e); return null; });
    }
    const [raw, api] = await Promise.all([rawP, apiP]);
    if (api && (!raw || api.generated_at >= raw.generated_at)) { D.source = 'api'; return api; }
    if (raw) { D.source = 'raw'; return raw; }
    const res = await fetch('data.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    D.source = 'fallback';
    return res.json();
  }

  async function load(manual) {
    if (D.loading) return;
    D.loading = true;
    try {
      const data = await fetchData();
      if (!data || !data.totals) throw new Error('malformed snapshot');
      const prev = D.data && D.data.generated_at;
      D.data = data;
      D.fetchedAt = Date.now();
      if (prev !== data.generated_at || !prev || manual) render();
      setStatus(true);
    } catch (e) {
      D.errors.push('load: ' + ((e && e.message) || e));
      setStatus(false);
      if (!D.data) $('app').innerHTML = `<div class="card err">Couldn't load data.json — ${esc((e && e.message) || e)}. The snapshot is published from this Mac; check that the publisher is running.</div>`;
    } finally {
      D.loading = false;
    }
  }

  $('refresh').addEventListener('click', () => {
    const b = $('refresh');
    b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin');
    load(true);
  });

  // expose for verification
  D.reload = () => load(true);

  load(true);
  setInterval(() => load(false), 20000);
  setInterval(updateTickers, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(false); });
})();
