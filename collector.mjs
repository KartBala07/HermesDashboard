// collector.mjs — reads Hermes' local state (sqlite + runtime files) into one JSON snapshot.
// Zero deps; uses node:sqlite (read-only). Never writes to ~/.hermes.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HOME = os.homedir();
const HERMES = path.join(HOME, '.hermes');
const DB_PATH = path.join(HERMES, 'state.db');
const now = () => Math.floor(Date.now() / 1000);

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function pidAlive(pid) {
  try { if (!pid) return false; process.kill(pid, 0); return true; } catch { return false; }
}

function openDb() {
  // read-only; immutable would ignore the WAL and read stale pages
  return new DatabaseSync(DB_PATH, { readOnly: true });
}

function n(v) { return Number(v || 0); }
function tokObj(r) {
  return {
    input: n(r.i), output: n(r.o), cache_read: n(r.c), cache_write: n(r.cw || 0), reasoning: n(r.r),
    total: n(r.i) + n(r.o) + n(r.c) + n(r.cw || 0) + n(r.r),
  };
}

function readPower(t) {
  const out = { sleep_disabled: null, lease_age_s: null, hold_minutes_left: null, reason: '' };
  try {
    const txt = execFileSync('/usr/bin/pmset', ['-g'], { encoding: 'utf8', timeout: 2000 });
    const m = txt.match(/SleepDisabled\s+(\d+)/);
    if (m) out.sleep_disabled = m[1] === '1';
  } catch {}
  const st = path.join(HERMES, 'cache', 'awakeguard');
  try {
    const age = t - Math.floor(fs.statSync(path.join(st, 'lease')).mtimeMs / 1000);
    if (age >= 0) out.lease_age_s = age;
  } catch {}
  try {
    const hold = parseInt(fs.readFileSync(path.join(st, 'hold'), 'utf8').replace(/\D/g, ''), 10);
    if (hold > t) out.hold_minutes_left = Math.ceil((hold - t) / 60);
  } catch {}
  return out;
}

export function collect() {
  const t = now();
  const db = openDb();
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);

  // ---- recent sessions -------------------------------------------------
  const sessionRows = all(`
    SELECT id, title, model, billing_provider AS provider, source, display_name,
           started_at, last_activity_at, ended_at, message_count, tool_call_count,
           input_tokens AS i, output_tokens AS o, cache_read_tokens AS c, cache_write_tokens AS cw,
           reasoning_tokens AS r, estimated_cost_usd AS cost, parent_session_id, hidden
    FROM sessions ORDER BY COALESCE(last_activity_at, started_at) DESC LIMIT 60`);

  // ---- live turns (per-conversation leases refreshed during a turn) ----
  const leaseRows = all(`SELECT conversation_id, holder, acquired_at, expires_at
                         FROM session_turn_leases WHERE expires_at > ? ORDER BY acquired_at`, t);
  const leaseBySession = new Map();
  for (const l of leaseRows) {
    const pid = Number((l.holder.match(/pid=(\d+)/) || [])[1] || 0);
    const platform = (l.holder.match(/platform=([^:]+)/) || [])[1] || '';
    leaseBySession.set(l.conversation_id, { pid, platform, acquired_at: l.acquired_at, expires_at: l.expires_at });
  }

  // ---- background jobs (Hermes process registry checkpoint) -----------
  const procEntries = readJson(path.join(HERMES, 'processes.json'), []);
  const jobs = (Array.isArray(procEntries) ? procEntries : [])
    .filter(e => e && e.pid && pidAlive(e.pid))
    .map(e => ({
      id: e.session_id || e.task_id || String(e.pid),
      command: String(e.command || '').slice(0, 160),
      pid: e.pid,
      started_at: e.started_at || null,
      runtime_s: e.started_at ? Math.max(0, t - Math.floor(e.started_at)) : null,
      notify: !!e.notify_on_complete,
    }));

  // ---- running delegations -------------------------------------------
  let delegations = [];
  try {
    delegations = all(`SELECT delegation_id, origin_session, state, dispatched_at, updated_at
                       FROM async_delegations
                       WHERE completed_at IS NULL AND state NOT IN ('completed','failed','cancelled','error','timed_out')
                       ORDER BY updated_at DESC LIMIT 10`).map(d => ({
      id: d.delegation_id, state: d.state,
      origin: String(d.origin_session || '').replace(/^agent:main:/, '').slice(0, 48),
      started_at: d.dispatched_at,
    }));
  } catch {}

  // ---- sessions list ---------------------------------------------------
  const sessions = sessionRows.map(r => {
    const lease = leaseBySession.get(r.id);
    const last = r.last_activity_at || r.started_at;
    const status = lease ? 'running' : (t - last < 600 ? 'recent' : 'idle');
    return {
      id: r.id,
      id_short: r.id.replace(/^local-/, '').slice(0, 8),
      title: (r.title || (r.display_name || '') || 'Untitled session').slice(0, 90),
      model: r.model || 'unknown',
      provider: r.provider || '',
      source: r.source || '',
      subagent: !!r.parent_session_id,
      status,
      started_at: r.started_at,
      last_activity_at: last,
      ended_at: r.ended_at,
      messages: n(r.message_count),
      tool_calls: n(r.tool_call_count),
      tokens: tokObj(r),
      cost: Number(r.cost || 0),
      _lease: lease || null,
      _platform: lease?.platform || '',
    };
  });
  const sessionById = new Map(sessions.map(s => [s.id, s]));

  if (leaseRows.length) {
    for (const l of leaseRows) {
      if (!sessionById.has(l.conversation_id)) {
        // lease for a session outside the recent window — look it up directly
        try {
          const r = get(`SELECT id, title, model, billing_provider AS provider, source,
                                started_at, last_activity_at, message_count, tool_call_count,
                                input_tokens AS i, output_tokens AS o, cache_read_tokens AS c,
                                cache_write_tokens AS cw, reasoning_tokens AS r, estimated_cost_usd AS cost
                         FROM sessions WHERE id = ?`, l.conversation_id);
          if (r) {
            const lease = leaseBySession.get(r.id);
            sessions.push({
              id: r.id, id_short: r.id.replace(/^local-/, '').slice(0, 8),
              title: (r.title || 'Untitled session').slice(0, 90), model: r.model || 'unknown',
              provider: r.provider || '', source: r.source || '', subagent: false, status: 'running',
              started_at: r.started_at, last_activity_at: r.last_activity_at || r.started_at, ended_at: null,
              messages: n(r.message_count), tool_calls: n(r.tool_call_count), tokens: tokObj(r),
              cost: Number(r.cost || 0), _lease: lease, _platform: lease?.platform || '',
            });
            sessionById.set(r.id, sessions[sessions.length - 1]);
          }
        } catch {}
      }
    }
  }

  // per-session model breakdown for live sessions
  const usageBySession = new Map();
  for (const lr of leaseRows) {
    const rows = all(`SELECT model, billing_provider AS provider, task, api_call_count AS calls,
                             input_tokens AS i, output_tokens AS o, reasoning_tokens AS r,
                             cache_read_tokens AS c
                      FROM session_model_usage WHERE session_id = ?`, lr.conversation_id);
    const byModel = new Map();
    for (const u of rows) {
      const k = u.model + '|' + (u.provider || '');
      const cur = byModel.get(k) || { model: u.model, provider: u.provider || '', calls: 0, i: 0, o: 0, r: 0, c: 0 };
      cur.calls += n(u.calls); cur.i += n(u.i); cur.o += n(u.o); cur.r += n(u.r); cur.c += n(u.c);
      byModel.set(k, cur);
    }
    usageBySession.set(lr.conversation_id, [...byModel.values()].sort((a, b) => (b.i + b.o) - (a.i + a.o)));
  }

  const liveSessions = leaseRows
    .map(l => sessionById.get(l.conversation_id))
    .filter(Boolean)
    .map(s => ({
      id: s.id, id_short: s.id_short, title: s.title, model: s.model, provider: s.provider,
      source: s.source, platform: s._platform || s.source, subagent: s.subagent,
      started_at: s.started_at, last_activity_at: s.last_activity_at,
      turn_started_at: s._lease?.acquired_at || null,
      lease_expires_at: s._lease?.expires_at || null,
      messages: s.messages, tool_calls: s.tool_calls, tokens: s.tokens,
      models: usageBySession.get(s.id) || [],
    }));

  // ---- totals ----------------------------------------------------------
  const sumRow = (where = '', args = []) => {
    const r = get(`SELECT COUNT(*) s, COALESCE(SUM(input_tokens),0) i, COALESCE(SUM(output_tokens),0) o,
                          COALESCE(SUM(cache_read_tokens),0) c, COALESCE(SUM(reasoning_tokens),0) r,
                          COALESCE(SUM(message_count),0) m, COALESCE(SUM(tool_call_count),0) tc
                   FROM sessions ${where}`, ...args);
    return { sessions: n(r.s), ...tokObj(r), messages: n(r.m), tool_calls: n(r.tc) };
  };
  const dayStart = Math.floor(new Date(new Date().setHours(0, 0, 0, 0)).getTime() / 1000);
  const totals = {
    all: sumRow(),
    today: sumRow('WHERE COALESCE(last_activity_at, started_at) >= ?', [dayStart]),
    week: sumRow('WHERE COALESCE(last_activity_at, started_at) >= ?', [dayStart - 6 * 86400]),
  };

  // ---- per-day (last 30 days with activity) ---------------------------
  const byDay = all(`
    SELECT date(COALESCE(last_activity_at, started_at), 'unixepoch', 'localtime') d,
           COUNT(*) s, SUM(input_tokens) i, SUM(output_tokens) o,
           SUM(cache_read_tokens) c, SUM(reasoning_tokens) r
    FROM sessions GROUP BY d ORDER BY d DESC LIMIT 30`)
    .map(r => ({ d: r.d, sessions: n(r.s), ...tokObj(r) })).reverse();

  // ---- by model (one row per model; providers folded together) --------
  const modelSessions = new Map(
    all(`SELECT model, COUNT(*) n FROM sessions GROUP BY model`).map(r => [r.model, n(r.n)])
  );
  const modelAgg = new Map();
  for (const r of all(`
    SELECT model, billing_provider provider, SUM(api_call_count) calls,
           SUM(input_tokens) i, SUM(output_tokens) o, SUM(cache_read_tokens) c,
           SUM(cache_write_tokens) cw, SUM(reasoning_tokens) r
    FROM session_model_usage GROUP BY model, provider`)) {
    let m = modelAgg.get(r.model);
    if (!m) {
      m = { model: r.model, providers: new Set(), sessions: modelSessions.get(r.model) || 0, calls: 0, i: 0, o: 0, c: 0, cw: 0, r: 0 };
      modelAgg.set(r.model, m);
    }
    if (r.provider) m.providers.add(r.provider);
    m.calls += n(r.calls); m.i += n(r.i); m.o += n(r.o); m.c += n(r.c); m.cw += n(r.cw); m.r += n(r.r);
  }
  const byModel = [...modelAgg.values()]
    .map(m => ({
      model: m.model, provider: [...m.providers].join(', ') || 'local', sessions: m.sessions,
      calls: m.calls, ...tokObj({ i: m.i, o: m.o, c: m.c, cw: m.cw, r: m.r }),
    }))
    .sort((a, b) => b.total - a.total);

  // ---- by task ---------------------------------------------------------
  const byTask = all(`
    SELECT CASE WHEN task = '' OR task IS NULL THEN 'chat' ELSE task END task,
           SUM(api_call_count) calls, SUM(input_tokens) i, SUM(output_tokens) o,
           SUM(cache_read_tokens) c, SUM(reasoning_tokens) r
    FROM session_model_usage GROUP BY task`)
    .map(r => ({ task: r.task, calls: n(r.calls), ...tokObj(r) }))
    .sort((a, b) => b.total - a.total);

  // ---- power state (AwakeGuard) ---------------------------------------
  const power = readPower(t);
  power.reason = power.hold_minutes_left ? `hold ${power.hold_minutes_left}m left`
    : (power.lease_age_s != null && power.lease_age_s < 90 ? 'lease fresh'
      : (power.sleep_disabled ? 'lease expired' : 'idle'));

  const host = os.hostname().replace(/\.local$/, '');

  // strip internal fields before returning
  for (const s of sessions) { delete s._lease; delete s._platform; }

  db.close();
  return {
    generated_at: t,
    host,
    live: { count: liveSessions.length, sessions: liveSessions, jobs, delegations },
    power,
    totals,
    by_day: byDay,
    by_model: byModel,
    by_task: byTask,
    sessions,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify(collect(), null, 2));
}
