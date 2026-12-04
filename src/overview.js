// "What's on my Apollo?" — the same information as tools/probe.js, inside Companion:
//   - a web page served by Companion at http://<companion>:8000/instance/<connection label>/
//     (refresh button, preset lists, parameters, ids to copy)
//   - a compact text block on the connection's settings page
//   - an action that writes the overview to the connection log

import { shortPluginName } from './util.js'
import { toPercent } from './params.js'

/** Plain data snapshot of devices → channels → slots, used by all three views. */
export function buildOverview(self) {
	const slotsByChannel = new Map()
	for (const slot of self.slots.values()) {
		if (!slotsByChannel.has(slot.channelId)) slotsByChannel.set(slot.channelId, [])
		slotsByChannel.get(slot.channelId).push(slot)
	}
	const channels = [...self.channels.values()].sort(
		(a, b) => a.device - b.device || (a.kind === b.kind ? 0 : a.kind === 'input' ? -1 : 1) || a.index - b.index,
	)
	return {
		connected: !!self.client?.connected,
		generated: new Date().toISOString(),
		focus: self.focusTarget?.() ? self.focus : null,
		focusLocked: !!self.focusLocked,
		devices: [...self.devices.values()]
			.sort((a, b) => a.index - b.index)
			.map((dev) => ({
				index: dev.index,
				name: dev.name,
				online: dev.online,
				channels: channels
					.filter((ch) => ch.device === dev.index)
					.map((ch) => ({
						id: ch.id,
						kind: ch.kind,
						number: ch.index + 1,
						name: ch.kind === 'aux' ? `AUX ${ch.index + 1}: ${ch.name}` : ch.name,
						hidden: ch.hidden,
						slots: (slotsByChannel.get(ch.id) || [])
							.sort((a, b) => a.order - b.order)
							.map((s) => ({
								id: s.id,
								label: s.slotLabel,
								plugin: s.effectName ? shortPluginName(s.effectName) : '',
								pluginFull: s.effectName || '',
								preset: s.preset || '',
								on: !!s.power,
								params: (s.params || []).map((p) => ({
									id: `${s.id}|${p.name}`,
									name: p.name,
									text: p.text,
									percent: toPercent(p.norm),
									steps: p.steps,
								})),
							})),
					})),
			})),
	}
}

/** Compact text, one line per loaded plugin. Used for the log and the settings page. */
export function overviewText(self, { maxLines = 400 } = {}) {
	const ov = buildOverview(self)
	if (!ov.connected) return 'Not connected to the UA Mixer Engine.'
	if (ov.devices.length === 0) return 'Connected, but no Apollo found.'
	const lines = []
	for (const dev of ov.devices) {
		const slots = dev.channels.flatMap((c) => c.slots)
		const loaded = dev.channels.flatMap((c) => c.slots.filter((s) => s.plugin).map((s) => ({ c, s })))
		lines.push(`${dev.name}${dev.online ? '' : ' (offline)'}: ${dev.channels.length} channels, ${slots.length} slots, ${loaded.length} plugins loaded`)
		for (const { c, s } of loaded) {
			lines.push(
				`  ${s.id.padEnd(16)} ${c.name} › ${s.label}: ${s.plugin}` +
					`${s.preset ? ` — "${s.preset}"` : ''} [${s.on ? 'ON' : 'OFF'}]` +
					`${s.params.length ? ` (${s.params.length} parameters)` : ''}`,
			)
		}
	}
	if (lines.length > maxLines) return [...lines.slice(0, maxLines), `… ${lines.length - maxLines} more`].join('\n')
	return lines.join('\n')
}

const esc = (s) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/**
 * Companion calls this for http://<companion>/instance/<label>/<path>.
 * Read-only: the only "write" is re-reading the engine.
 */
export async function handleOverviewRequest(self, request) {
	const path = request.path || '/'
	const json = (body, status = 200) => ({
		status,
		headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
		body: JSON.stringify(body),
	})

	if (path === '/data.json') return json(buildOverview(self))

	if (path === '/refresh' && request.method === 'POST') {
		self.catalog?.reset()
		await self.runDiscovery()
		// give slot subscriptions a moment to deliver plugin names and parameters
		await new Promise((r) => setTimeout(r, 1500))
		return json(buildOverview(self))
	}

	if (path === '/focus' && request.method === 'POST') {
		const id = String(request.query?.param ?? '')
		self.setFocus(id)
		return json({ focus: self.focus, ok: !!id && self.focus === id })
	}

	if (path === '/presets.json') {
		const slot = self.slotById(request.query?.slot)
		if (!slot?.effectName) return json({ error: 'no plugin in that slot' }, 404)
		try {
			const list = await self.catalog.presetsFor(slot.effectName, { fresh: true })
			return json({ plugin: shortPluginName(slot.effectName), current: slot.preset, presets: list || [] })
		} catch (e) {
			return json({ error: e.message }, 500)
		}
	}

	if (path === '/' || path === '' || path === '/index.html') {
		return {
			status: 200,
			headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
			body: overviewPage(request.baseUrl || '', self.label || 'UAD Console'),
		}
	}
	return { status: 404, body: 'Not found' }
}

function overviewPage(baseUrl, label) {
	// Self-contained page: no external files, works offline on the Companion machine.
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(label)} — UAD Console overview</title>
<style>
:root{--bg:#f6f6f4;--fg:#1d1d1b;--mut:#6b6b66;--line:#dcdcd6;--card:#fff;--on:#0a8f4a;--off:#9a9a94;--acc:#c98a00}
@media (prefers-color-scheme:dark){:root{--bg:#161616;--fg:#ececea;--mut:#9a9a94;--line:#2e2e2c;--card:#1f1f1e;--on:#3ccf7f;--off:#6b6b66;--acc:#e8b13a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 16px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}
h1{font-size:16px;margin:0 12px 0 0}button,input,label.tg{font:inherit}
button{border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:6px;padding:5px 12px;cursor:pointer}
button:hover{border-color:var(--mut)}input[type=search]{border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:6px;padding:5px 10px;min-width:200px}
label.tg{color:var(--mut);display:flex;gap:5px;align-items:center}#status{color:var(--mut);margin-left:auto;font-size:12px}
main{padding:8px 16px 40px;max-width:1200px}h2{font-size:15px;margin:22px 0 6px}
.ch{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:8px 0;overflow:hidden}
.ch>.hd{padding:7px 12px;font-weight:600;display:flex;gap:8px;align-items:baseline;border-bottom:1px solid var(--line)}
.ch>.hd small{color:var(--mut);font-weight:400}
table{width:100%;border-collapse:collapse}td{padding:5px 12px;border-top:1px solid var(--line);vertical-align:top}tr:first-child td{border-top:0}
td.sl{width:90px;color:var(--mut)}td.id{width:150px}td.st{width:56px}
code{font:12px ui-monospace,Menlo,monospace;background:transparent;border:1px solid var(--line);border-radius:4px;padding:1px 5px;cursor:copy;white-space:nowrap}
code:hover{border-color:var(--mut)}.empty td{color:var(--off)}.on{color:var(--on);font-weight:600}.off{color:var(--off)}
.pr{color:var(--acc)}details{margin-top:4px}summary{cursor:pointer;color:var(--mut);font-size:12px}
.params{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:2px 16px;margin:6px 0}
.params div{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:2px 0;border-bottom:1px dotted var(--line)}
.params span:last-child{color:var(--mut);white-space:nowrap}ul.ps{margin:6px 0;padding:0;list-style:none;font-size:12px;columns:2}ul.ps li{margin:2px 0}
ul.ps li.cur{color:var(--acc);font-weight:600}button.sel{padding:1px 8px;font-size:12px;border-radius:4px;text-align:left}button.sel.cur{background:var(--acc);border-color:var(--acc);color:#000;font-weight:600}
#focusbar{position:sticky;top:57px;z-index:1;background:var(--card);border-bottom:1px solid var(--line);padding:6px 16px;font-size:13px;display:none}#focusbar.show{display:block}
.toast{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:6px 14px;border-radius:6px;opacity:0;transition:opacity .2s}
.toast.show{opacity:1}.note{color:var(--mut);font-size:12px;margin:12px 0}
@media (max-width:640px){td.id{width:auto}td.sl{width:60px}ul.ps{columns:1}}
</style></head><body>
<header>
<h1>${esc(label)}</h1>
<button id="refresh" title="Re-read devices, channels and slots from the engine">Refresh</button>
<input type="search" id="q" placeholder="Filter: plugin, channel, preset…">
<label class="tg"><input type="checkbox" id="loaded" checked> only loaded</label>
<label class="tg"><input type="checkbox" id="auto"> live (2 s)</label>
<span id="status">loading…</span>
</header>
<div id="focusbar"></div>
<main id="out"></main>
<div class="toast" id="toast"></div>
<script>
const BASE = ${JSON.stringify(baseUrl)};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
let data = null, timer = null, openState = new Set();
function pref(k, d) { try { const v = localStorage.getItem('uad.' + k); return v === null ? d : v === '1' } catch (e) { return d } }
function setPref(k, v) { try { localStorage.setItem('uad.' + k, v ? '1' : '0') } catch (e) {} }
$('loaded').checked = pref('loaded', true); $('auto').checked = pref('auto', false);

async function load(refresh) {
  $('status').textContent = refresh ? 'reading engine…' : 'updating…';
  try {
    const r = await fetch(BASE + (refresh ? '/refresh' : '/data.json'), { method: refresh ? 'POST' : 'GET', cache: 'no-store' });
    data = await r.json();
    render();
    $('status').textContent = (data.connected ? 'connected' : 'NOT connected') + ' · ' + new Date().toLocaleTimeString();
  } catch (e) { $('status').textContent = 'Companion not reachable: ' + e.message }
}

function render() {
  // remember which <details> are open across re-renders
  document.querySelectorAll('details[data-k]').forEach((d) => d.open ? openState.add(d.dataset.k) : openState.delete(d.dataset.k));
  const q = $('q').value.trim().toLowerCase(), onlyLoaded = $('loaded').checked;
  let html = '';
  if (!data.connected) html += '<p class="note">Not connected to the UA Mixer Engine. Is UAD Console running on this Mac?</p>';
  for (const dev of data.devices) {
    let devHtml = '', nLoaded = 0, nSlots = 0;
    for (const ch of dev.channels) {
      let rows = '';
      for (const s of ch.slots) {
        nSlots++; if (s.plugin) nLoaded++;
        if (onlyLoaded && !s.plugin) continue;
        const hay = (dev.name + ' ' + ch.name + ' ' + s.label + ' ' + s.pluginFull + ' ' + s.preset + ' ' + s.id + ' ' + s.params.map((p) => p.name).join(' ')).toLowerCase();
        if (q && !hay.includes(q)) continue;
        rows += row(s);
      }
      if (rows) devHtml += '<div class="ch"><div class="hd">' + esc(ch.name) + ' <small>' + (ch.kind === 'aux' ? 'aux ' : 'input ') + ch.number + (ch.hidden ? ' · hidden' : '') + '</small></div><table>' + rows + '</table></div>';
    }
    html += '<h2>' + esc(dev.name) + (dev.online ? '' : ' (offline)') + ' <small style="color:var(--mut);font-weight:400">' + nLoaded + ' of ' + nSlots + ' slots in use</small></h2>' + (devHtml || '<p class="note">Nothing matches.</p>');
  }
  html += '<p class="note">Tap a parameter name to control it with the touch & turn encoder. Click any <code>id</code> to copy it. Slot ids go into the "slot" option or local variable of a button, parameter ids (<code>slot|Name</code>) into "param". Ids follow the engine and count from 0: <code>d0</code> = first unit, <code>in3</code> = 4th input, <code>s1</code> = insert slot 1.</p>';
  const fb = $('focusbar');
  if (data.focus) {
    let f = null;
    for (const d of data.devices) for (const c of d.channels) for (const s of c.slots) for (const p of s.params) if (p.id === data.focus) f = { c, s, p };
    fb.innerHTML = f ? 'Encoder controls: <b>' + esc(f.p.name) + '</b> = ' + esc(f.p.text) + ' · ' + esc(f.s.plugin) + ' · ' + esc(f.c.name) + ' › ' + esc(f.s.label) + (data.focusLocked ? ' · <b>locked</b>' : '') : '';
    fb.classList.toggle('show', !!f);
  } else fb.classList.remove('show');
  $('out').innerHTML = html;
  document.querySelectorAll('details[data-slot][open]').forEach(loadPresets);
}

function row(s) {
  if (!s.plugin) return '<tr class="empty"><td class="sl">' + esc(s.label) + '</td><td class="id"><code>' + esc(s.id) + '</code></td><td colspan="2">— empty —</td></tr>';
  let extra = '';
  if (s.params.length) {
    extra += '<details data-k="p:' + esc(s.id) + '"' + (openState.has('p:' + s.id) ? ' open' : '') + '><summary>' + s.params.length + ' parameters</summary><div class="params">' +
      s.params.map((p) => '<div><button class="sel' + (data.focus === p.id ? ' cur' : '') + '" data-focus="' + esc(p.id) + '" title="Tap: turn this with the touch & turn encoder">' + esc(p.name) + '</button><span>' + esc(p.text) + ' · ' + p.percent + '% <code data-copy="' + esc(p.id) + '" title="copy id">id</code></span></div>').join('') + '</div></details>';
  }
  extra += '<details data-k="s:' + esc(s.id) + '" data-slot="' + esc(s.id) + '"' + (openState.has('s:' + s.id) ? ' open' : '') + '><summary>presets</summary><div class="plist">…</div></details>';
  return '<tr><td class="sl">' + esc(s.label) + '</td><td class="id"><code>' + esc(s.id) + '</code></td><td class="st ' + (s.on ? 'on">ON' : 'off">OFF') + '</td><td><b>' + esc(s.plugin) + '</b>' +
    (s.preset ? ' <span class="pr">“' + esc(s.preset) + '”</span>' : '') + extra + '</td></tr>';
}

async function loadPresets(det) {
  const box = det.querySelector('.plist');
  try {
    const r = await fetch(BASE + '/presets.json?slot=' + encodeURIComponent(det.dataset.slot), { cache: 'no-store' });
    const d = await r.json();
    if (d.error) { box.textContent = d.error; return }
    if (!d.presets.length) { box.textContent = 'The engine lists no presets for this plugin.'; return }
    box.innerHTML = '<ul class="ps">' + d.presets.map((p) => '<li' + ((p.path === d.current || p.name === d.current) ? ' class="cur"' : '') + '><code data-copy="' + esc(p.path) + '">' + esc(p.path) + '</code></li>').join('') + '</ul>';
  } catch (e) { box.textContent = e.message }
}

document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset && d.dataset.slot && d.open) loadPresets(d) }, true);
document.addEventListener('click', async (e) => {
  const sel = e.target.closest('button[data-focus]');
  if (sel) {
    const r = await fetch(BASE + '/focus?param=' + encodeURIComponent(sel.dataset.focus), { method: 'POST' });
    const d = await r.json();
    toast(d.ok ? 'Encoder now controls ' + sel.textContent : 'Could not select');
    load(false);
    return;
  }
  const c = e.target.closest('code'); if (!c) return;
  const text = c.dataset.copy || c.textContent;
  try { await navigator.clipboard.writeText(text); toast('Copied ' + text) } catch (err) {
    const r = document.createRange(); r.selectNodeContents(c); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Selected — press ⌘C');
  }
});
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 1400) }
$('refresh').onclick = () => load(true);
$('q').oninput = () => data && render();
$('loaded').onchange = () => { setPref('loaded', $('loaded').checked); data && render() };
$('auto').onchange = () => { setPref('auto', $('auto').checked); schedule() };
function schedule() { clearInterval(timer); if ($('auto').checked) timer = setInterval(() => { if (!document.querySelector('details[data-slot][open]')) load(false) }, 2000) }
load(false); schedule();
</script></body></html>`
}
