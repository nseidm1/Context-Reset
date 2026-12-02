// Draws the README's charts from data/savings.json, as SVG files in assets/. Run: node tools/charts.mjs
// Plain SVG with no dependencies. The colours read on GitHub's light and dark pages alike, on a transparent background.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(join(ROOT, 'data/savings.json'), 'utf8'));
const OUT = join(ROOT, 'assets');
mkdirSync(OUT, { recursive: true });

const INK = '#8b949e'; // secondary text and axes: legible on white and on GitHub's dark background
const ACCENT = '#2f81f7';
const MUTED = '#d29922';
const FONT = 'font-family="-apple-system, Segoe UI, Helvetica, Arial, sans-serif"';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const billions = (n) => (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + 'B';
const thousands = (n) => Math.round(n / 1000) + 'k';

function svg(width, height, body, title) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">\n` +
    `<title>${esc(title)}</title>\n${body}\n</svg>\n`
  );
}

// Net tokens saved each day, with the running total.
function netByDay() {
  const days = data.byDay;
  const W = 860;
  const H = 320;
  const L = 64;
  const R = 70;
  const T = 44;
  const B = 46;
  const plotW = W - L - R;
  const plotH = H - T - B;
  const maxDay = Math.max(...days.map((d) => d.netSavedTokens));
  const top = Math.ceil(maxDay / 1e9) * 1e9;
  const total = days.reduce((a, d) => a + d.netSavedTokens, 0);
  const slot = plotW / days.length;
  const bar = Math.max(4, slot * 0.7);
  const parts = [];
  parts.push(
    `<text x="${L}" y="22" ${FONT} font-size="15" font-weight="600" fill="${INK}">Net tokens saved per day, and the running total</text>`,
  );
  for (let i = 0; i <= 4; i++) {
    const v = (top / 4) * i;
    const y = T + plotH - (v / top) * plotH;
    parts.push(`<line x1="${L}" x2="${L + plotW}" y1="${y}" y2="${y}" stroke="${INK}" stroke-opacity="0.25"/>`);
    parts.push(
      `<text x="${L - 8}" y="${y + 4}" ${FONT} font-size="11" fill="${INK}" text-anchor="end">${billions(v)}</text>`,
    );
  }
  let run = 0;
  const line = [];
  days.forEach((d, i) => {
    const h = (d.netSavedTokens / top) * plotH;
    const x = L + i * slot + (slot - bar) / 2;
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${(T + plotH - h).toFixed(1)}" width="${bar.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${ACCENT}"><title>${d.day}: ${billions(d.netSavedTokens)} tokens, ${d.resets} resets</title></rect>`,
    );
    run += d.netSavedTokens;
    line.push([L + i * slot + slot / 2, T + plotH - (run / total) * plotH]);
    if (i % 6 === 0 || i === days.length - 1) {
      parts.push(
        `<text x="${(L + i * slot + slot / 2).toFixed(1)}" y="${T + plotH + 18}" ${FONT} font-size="11" fill="${INK}" text-anchor="middle">${d.day.slice(5)}</text>`,
      );
    }
  });
  parts.push(
    `<polyline points="${line.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ')}" fill="none" stroke="${MUTED}" stroke-width="2.5"/>`,
  );
  parts.push(
    `<text x="${L + plotW + 6}" y="${T + 4}" ${FONT} font-size="11" fill="${MUTED}">${billions(total)}</text>`,
    `<text x="${L + plotW + 6}" y="${T + 18}" ${FONT} font-size="11" fill="${MUTED}">in total</text>`,
    `<rect x="${L}" y="${H - 16}" width="10" height="10" rx="2" fill="${ACCENT}"/>`,
    `<text x="${L + 16}" y="${H - 7}" ${FONT} font-size="11" fill="${INK}">net tokens saved that day (left axis)</text>`,
    `<line x1="${L + 250}" x2="${L + 266}" y1="${H - 11}" y2="${H - 11}" stroke="${MUTED}" stroke-width="2.5"/>`,
    `<text x="${L + 272}" y="${H - 7}" ${FONT} font-size="11" fill="${INK}">running total, as a share of ${billions(total)}</text>`,
  );
  return svg(
    W,
    H,
    parts.join('\n'),
    `Net tokens saved per day by context resets, ${days[0].day} to ${days[days.length - 1].day}`,
  );
}

// What every later turn re-reads: the whole context before a reset, the handoff after it.
function beforeAfter() {
  const c = data.contextAtReset;
  const rows = [
    ['Context at reset, 90th percentile', c.p90, MUTED],
    ['Context at reset, median', c.p50, MUTED],
    ['Handoff read back after the reset, median', data.handoffTokensMedian, ACCENT],
  ];
  const W = 860;
  const H = 210;
  const L = 280;
  const R = 90;
  const plotW = W - L - R;
  const max = c.p90;
  const parts = [
    `<text x="20" y="24" ${FONT} font-size="15" font-weight="600" fill="${INK}">What the next turn reads, in tokens</text>`,
  ];
  rows.forEach(([label, value, colour], i) => {
    const y = 50 + i * 46;
    const w = Math.max(3, (value / max) * plotW);
    parts.push(
      `<text x="${L - 12}" y="${y + 19}" ${FONT} font-size="13" fill="${INK}" text-anchor="end">${esc(label)}</text>`,
      `<rect x="${L}" y="${y}" width="${w.toFixed(1)}" height="28" rx="3" fill="${colour}"/>`,
      `<text x="${(L + w + 8).toFixed(1)}" y="${y + 19}" ${FONT} font-size="13" font-weight="600" fill="${INK}">${thousands(value)}</text>`,
    );
  });
  const cut = Math.round((1 - data.handoffTokensMedian / c.p50) * 100);
  parts.push(
    `<text x="20" y="${H - 12}" ${FONT} font-size="12" fill="${INK}">The median handoff is ${cut}% smaller than the median context it replaces (${c.resets} resets, ${c.from} to ${c.to}).</text>`,
  );
  return svg(W, H, parts.join('\n'), 'Context read per turn before and after a reset');
}

writeFileSync(join(OUT, 'net-saved-by-day.svg'), netByDay());
writeFileSync(join(OUT, 'before-after.svg'), beforeAfter());
console.log('wrote assets/net-saved-by-day.svg and assets/before-after.svg');
