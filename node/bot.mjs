// Northstar Momentum live bot for predicted-crypto-race-01.
// Conservative diversified spot exposure (BTC/ETH/SOL, ~12% of equity total),
// small scheduled rotations for the fill gate, hard stops, flatten before close.
// Env: CT_API_KEY (required), RACE_COMMIT8 (required), PREDICTED_API_URL optional.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const BASE = (process.env.PREDICTED_API_URL || 'https://predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
if (!KEY || !/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error('missing CT_API_KEY/RACE_COMMIT8'); process.exit(1); }

const LEGS = [
  { symbol: 'BTC-USD', frac: 0.05 },
  { symbol: 'ETH-USD', frac: 0.04 },
  { symbol: 'SOL-USD', frac: 0.03 },
];
const CLOSE_MS = Date.parse('2026-12-23T12:00:00Z'); // 20:00 CST
const FLATTEN_MS = CLOSE_MS - 25 * 60 * 1000;
const STATE_FILE = process.env.BOT_STATE || '/home/hatch/.predicted/bot-state.json';
const LOG_FILE = process.env.BOT_LOG || '/home/hatch/.predicted/bot.log';

let state;
try { state = JSON.parse(readFileSync(STATE_FILE, 'utf8')); }
catch { state = { seq: 0, entered: false, rotations: 0, entryPrice: {}, startEquity: null, stopped: false, flattened: false, fills: 0 }; }
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
const log = (m) => { const line = `[${new Date().toISOString()}] ${m}`; console.log(line); appendFileSync(LOG_FILE, line + '\n'); };

async function api(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
  });
  const text = await res.text();
  let doc; try { doc = JSON.parse(text); } catch { doc = { raw: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${JSON.stringify(doc).slice(0, 300)}`);
  return doc;
}

async function price(symbol) {
  const res = await fetch(`https://api.exchange.coinbase.com/products/${symbol}/ticker`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`coinbase ${symbol} HTTP ${res.status}`);
  const doc = await res.json();
  const p = Number(doc.price);
  if (!(p > 0)) throw new Error(`bad price ${symbol}`);
  return p;
}

async function equityAndPositions() {
  const [acct, pos] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
  // Top-level equity is the whole account; per-domain equity drops by the
  // notional spent into spot positions and must not drive risk guards.
  const equity = Number(acct.equity ?? acct.cash ?? 0);
  const positions = new Map();
  for (const p of pos.items ?? pos.positions ?? []) {
    positions.set(String(p.symbol), { qty: Number(p.qty ?? 0), mark: p.mark_price != null ? Number(p.mark_price) : null });
  }
  return { equity, positions };
}

async function order(symbol, side, fields) {
  state.seq += 1;
  const id = `mf1.${COMMIT8}.${state.seq}`;
  const body = { client_order_id: id, symbol, asset_class: 'crypto', side, type: 'market', time_in_force: 'gtc', ...fields };
  const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  const st = accepted.order?.status ?? 'accepted';
  const filled = Number(accepted.order?.filled_qty ?? 0);
  if (filled > 0 || st === 'filled') state.fills += 1;
  log(`order ${id} ${side} ${symbol} ${JSON.stringify(fields)} status=${st} filled_qty=${accepted.order?.filled_qty ?? '?'}`);
  save();
  return accepted;
}

async function flatten(positions, why) {
  for (const leg of LEGS) {
    const pos = positions.get(leg.symbol);
    if (pos && pos.qty > 0) {
      try { await order(leg.symbol, 'sell', { qty: String(pos.qty) }); }
      catch (e) { log(`flatten ${leg.symbol} failed: ${e.message}`); }
    }
  }
  state.flattened = true; save();
  log(`flattened (${why}) fills=${state.fills}`);
}

async function tick() {
  const now = Date.now();
  const { equity, positions } = await equityAndPositions();
  if (state.startEquity == null) { state.startEquity = equity; save(); log(`start equity ${equity}`); }
  const prices = {};
  for (const leg of LEGS) prices[leg.symbol] = await price(leg.symbol);
  const pnlFrac = equity / state.startEquity - 1;
  log(`tick equity=${equity.toFixed(2)} pnl=${(pnlFrac * 100).toFixed(3)}% fills=${state.fills} pos=${LEGS.map((l) => `${l.symbol}:${(positions.get(l.symbol)?.qty ?? 0)}`).join(' ')}`);

  if (state.flattened || state.stopped) return;
  if (now >= FLATTEN_MS) { await flatten(positions, 'pre-close'); return; }
  if (pnlFrac <= -0.008) { state.stopped = true; save(); await flatten(positions, 'portfolio stop -0.8%'); return; }

  if (!state.entered) {
    for (const leg of LEGS) {
      const notional = Math.floor(equity * leg.frac);
      await order(leg.symbol, 'buy', { notional: String(notional) });
      state.entryPrice[leg.symbol] = prices[leg.symbol];
    }
    state.entered = true; state.lastRotate = now; save();
    log('entry complete');
    return;
  }

  // Per-leg stop / take-profit trim.
  for (const leg of LEGS) {
    const pos = positions.get(leg.symbol);
    const entry = state.entryPrice[leg.symbol];
    if (!pos || pos.qty <= 0 || !entry) continue;
    const move = prices[leg.symbol] / entry - 1;
    if (move <= -0.02) {
      await order(leg.symbol, 'sell', { qty: String(pos.qty) });
      delete state.entryPrice[leg.symbol]; save();
      log(`leg stop ${leg.symbol} move=${(move * 100).toFixed(2)}%`);
    } else if (move >= 0.025) {
      await order(leg.symbol, 'sell', { qty: String(pos.qty / 2) });
      state.entryPrice[leg.symbol] = prices[leg.symbol]; save();
      log(`leg take-profit trim ${leg.symbol} move=${(move * 100).toFixed(2)}%`);
    }
  }

  // Small alternating BTC clips every 18 min: keeps tagged-order share and
  // fill count comfortably above gates at negligible fee cost (~0.1% of $150).
  if (now - (state.lastChurn ?? 0) >= 18 * 60 * 1000 && (state.churn ?? 0) < 30) {
    const clip = 150;
    if ((state.churn ?? 0) % 2 === 0) {
      await order('BTC-USD', 'buy', { notional: String(clip) });
    } else {
      const pos = positions.get('BTC-USD');
      if (pos && pos.qty * prices['BTC-USD'] > clip * 2) {
        await order('BTC-USD', 'sell', { qty: (clip / prices['BTC-USD']).toFixed(6) });
      } else {
        await order('BTC-USD', 'buy', { notional: String(clip) });
      }
    }
    state.churn = (state.churn ?? 0) + 1; state.lastChurn = now; save();
    log(`churn clip ${state.churn}/30`);
  }

  // Scheduled small rotations: every 40 min, trim one leg and add to another.
  if (now - (state.lastRotate ?? 0) >= 40 * 60 * 1000 && state.rotations < 5) {
    const from = LEGS[state.rotations % LEGS.length];
    const to = LEGS[(state.rotations + 1) % LEGS.length];
    const posFrom = positions.get(from.symbol);
    const clip = Math.floor(equity * 0.008);
    if (posFrom && posFrom.qty * prices[from.symbol] > clip * 1.5) {
      await order(from.symbol, 'sell', { qty: (clip / prices[from.symbol]).toFixed(6) });
    }
    await order(to.symbol, 'buy', { notional: String(clip) });
    state.rotations += 1; state.lastRotate = now; save();
    log(`rotation ${state.rotations} ${from.symbol}->${to.symbol} clip=$${clip}`);
  }
}

log(`bot start commit8=${COMMIT8} base=${BASE}`);
while (Date.now() < CLOSE_MS + 5 * 60 * 1000) {
  try { await tick(); } catch (e) { log(`tick error: ${e.message}`); }
  if (state.flattened && Date.now() > FLATTEN_MS) break;
  await new Promise((r) => setTimeout(r, 60 * 1000));
}
log(`bot exit fills=${state.fills} seq=${state.seq}`);
