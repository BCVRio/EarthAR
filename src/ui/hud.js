// DOM heads-up display (phones, tablets, desktop). On headsets the same view
// model is drawn by ui/spatialPanel.js instead.
import { LAYERS } from '../data/layers.js';
import { STORIES } from '../content/stories.js';
import { eventStyle } from '../data/live.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const storyThumb = (id) => `assets/thumbs/${id}.webp`;

export class Hud {
  constructor(actions) {
    this.a = actions;
    this.el = { panel: $('#panel'), vitals: $('#vitals'), legend: $('#legend'), toast: $('#toast'), clock: $('#clock') };
    $('#layer-row').innerHTML = LAYERS.map((l) => `<button class="chip" data-layer="${l.id}" aria-pressed="false">${esc(l.name)}</button>`).join('');
    $('#story-row').innerHTML = STORIES.map((s) => `<button class="card" data-story="${s.id}" style="--c:${s.color}"><img src="${storyThumb(s.id)}" alt="" width="368" height="230" loading="lazy" draggable="false"><span>${esc(s.title)}</span></button>`).join('');
    this._bindDock();
    $('#layer-row').addEventListener('click', (e) => { const b = e.target.closest('[data-layer]'); if (b) this.a.layer(b.dataset.layer); });
    $('#story-row').addEventListener('click', (e) => { const b = e.target.closest('[data-story]'); if (b) this.a.story(b.dataset.story); });
    $('#btn-ar').onclick = () => this.a.start('ar');
    $('#btn-3d').onclick = () => this.a.start('viewer');
    $('#btn-place').onclick = () => this.a.place();
    $('#btn-begin').onclick = () => this.a.begin();
    // tap: re-pin the globe in front of you; press and hold: place it somewhere new
    { const b = $('#btn-reset'); let hold = 0, held = false;
      b.addEventListener('pointerdown', () => { held = false; clearTimeout(hold); hold = setTimeout(() => { held = true; this.a.reset(); }, 550); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearTimeout(hold));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      b.onclick = () => { if (!held) this.a.repin(); held = false; }; }
    $('#zoom-in').onclick = () => this.a.zoom(1);
    $('#zoom-out').onclick = () => this.a.zoom(-1);
    $('#btn-globe').onclick = () => this.a.globe();
    $('#btn-sats').onclick = () => this.a.sats();
    $('#btn-starlink').onclick = () => this.a.starlink();
    $('#btn-planets').onclick = () => this.a.planets();
    $('#btn-exit').onclick = () => this.a.exit();
    $('#btn-sound').onclick = (e) => {
      const b = e.currentTarget; const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Sound on' : 'Sound off'); this.a.sound(on);
    };
    const scale = $('#scale');
    $('#btn-scale').onclick = (e) => { const open = scale.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(open)); };
    $('#scale-range').addEventListener('input', (e) => this.a.scale(sliderToDiameter(+e.target.value)));
    scale.querySelector('.presets').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) this.a.scale(+b.dataset.d, true); });
    this.el.panel.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      if (b.dataset.act === 'toggle') { if (!this._swiped) this.setMinimised(!this.minimised); return; }
      this.a.panel(b.dataset.act);
    });
    this._bindPanelSwipe();
    setInterval(() => this.tick(), 1000); this.tick();
  }

  /** The dock shows one thing at a time: story cards, data layers, or what is up in space. */
  _bindDock() {
    const dock = $('#dock'); const tabs = [...dock.querySelectorAll('[role="tab"]')];
    const show = (tab, focus) => {
      dock.dataset.tab = tab.dataset.tab;
      for (const t of tabs) {
        const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
        $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
      }
      if (focus) tab.focus();
    };
    show(tabs[0]);
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => show(t));
      t.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) show(tabs[(i + d + tabs.length) % tabs.length], true); });
    });
    // with a mouse the cards move by wheel or by the arrows at either end; touch simply swipes
    const row = $('#story-row'); const nudges = [...dock.querySelectorAll('[data-nudge]')];
    const ends = () => { nudges[0].disabled = row.scrollLeft < 4; nudges[1].disabled = row.scrollLeft > row.scrollWidth - row.clientWidth - 4; };
    row.addEventListener('scroll', ends, { passive: true });
    new ResizeObserver(ends).observe(row);
    row.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); row.scrollLeft += e.deltaY; } }, { passive: false });
    for (const b of nudges) b.addEventListener('click', () => row.scrollBy({ left: +b.dataset.nudge * row.clientWidth * 0.8, behavior: 'smooth' }));
  }

  /** Tuck the panel down to a slim title bar so the globe is in full view; the story keeps playing. */
  setMinimised(min) {
    this.minimised = !!min;
    this.el.panel.classList.toggle('min', this.minimised);
    if (this.minimised) document.body.dataset.panelMin = '1'; else delete document.body.dataset.panelMin;
    const t = this.el.panel.querySelector('[data-act="toggle"]');
    if (t) { t.setAttribute('aria-expanded', String(!this.minimised)); t.setAttribute('aria-label', this.minimised ? 'Show details' : 'Hide details'); }
    this.a.minimised?.(this.minimised);
  }
  _bindPanelSwipe() {
    // Swipe down on the header to minimise, up to restore. Only the header takes the
    // gesture, so scrolling the text inside the panel is never hijacked.
    const p = this.el.panel; let y0 = null, id = null;
    p.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.p-head') || e.target.closest('[data-act="close"]')) return;
      y0 = e.clientY; id = e.pointerId; this._swiped = false;
    });
    p.addEventListener('pointermove', (e) => {
      if (y0 === null || e.pointerId !== id) return;
      const dy = e.clientY - y0;
      if (Math.abs(dy) > 36) { this._swiped = true; this.setMinimised(dy > 0); y0 = null; }
    });
    const end = () => { y0 = null; setTimeout(() => { this._swiped = false; }, 0); };
    // on window: once minimised, the panel may no longer be under the finger when it lifts
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }

  tick() { this.el.clock.textContent = `${new Date().toISOString().slice(11, 19)} UTC`; }
  setState(s) { document.body.dataset.state = s; if (s !== 'explore') { $('#scale').classList.remove('open'); $('#btn-scale').setAttribute('aria-expanded', 'false'); } }
  setZoom(z, enabled) { $('#zoom-out').disabled = !enabled && z <= 0.001; $('#zoom-in').disabled = z >= 0.999; $('#zoom-out').disabled = z <= 0.001 && document.body.dataset.surface !== '1'; }
  /** Brief full-screen flash; `mid` runs at its peak, when the scene behind is hidden. */
  flash(mid) {
    const el = $('#flash'); el.classList.add('on');
    setTimeout(() => { mid(); requestAnimationFrame(() => el.classList.remove('on')); }, 260);
  }
  setDetail(t) { const el = $('#detail'); el.textContent = t; el.hidden = !t; }
  setProfileNote(html) { const el = $('#profile-note'); el.innerHTML = html; el.hidden = !html; }
  setStarlink(on, note = '') { const b = $('#btn-starlink'); b.setAttribute('aria-pressed', String(on)); b.querySelector('small').textContent = note; }
  setPlanets(on) { $('#btn-planets').setAttribute('aria-pressed', String(on)); }
  setSats(on) { $('#btn-sats').setAttribute('aria-pressed', String(on)); }
  setSatCount(n) { const b = $('#btn-sats'); b.hidden = n === 0; b.querySelector('small').textContent = n ? String(n) : ''; }
  setPlaceReady(ok) { $('#btn-place').disabled = !ok; }
  setPrompt(t) { $('#prompt-text').textContent = t || ''; }
  setBoot(p, text) { $('#boot-bar').style.width = `${Math.round(p * 100)}%`; if (text) $('#boot-text').textContent = text; }
  setModeNote(html, arLabel) { $('#mode-note').innerHTML = html; if (arLabel) $('#btn-ar').textContent = arLabel; }
  hideArButton() { $('#btn-ar').style.display = 'none'; $('#btn-3d').className = 'primary'; }

  toast(msg, ms = 3800) {
    const t = this.el.toast; t.textContent = msg; t.classList.add('show');
    clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.remove('show'), ms);
  }

  setScale(d, ratio) {
    $('#scale-d').textContent = d < 10 ? `${d.toFixed(d < 1 ? 2 : 1)} m` : `${Math.round(d)} m`;
    $('#scale-r').textContent = `1 : ${ratio.toLocaleString('en-US')}`;
    $('#scale-range').value = String(diameterToSlider(d));
  }

  setLayer(id, loading) {
    for (const b of document.querySelectorAll('[data-layer]')) {
      b.setAttribute('aria-pressed', String(b.dataset.layer === id));
      b.classList.toggle('loading', loading && b.dataset.layer === id);
    }
    const l = LAYERS.find((x) => x.id === id);
    const ramp = l.ramp ? `<span class="rng">${esc(l.range[0])}</span><span class="ramp" style="background:linear-gradient(90deg,${l.ramp.join(',')})"></span><span class="rng">${esc(l.range[1])}</span>` : '';
    this.el.legend.innerHTML = `${ramp}<p>${esc(l.blurb)}</p>`;
  }

  setVitals(counts, sun, vitals) {
    const parts = [];
    if (vitals?.co2) parts.push(`<span title="Mauna Loa, ${esc(vitals.co2.date)}">CO₂ <b>${vitals.co2.ppm.toFixed(1)} ppm</b></span>`);
    if (vitals?.temp) parts.push(`<span title="NASA GISTEMP, ${vitals.temp.year}, vs 1951–1980">global temp <b>+${vitals.temp.anomaly.toFixed(2)} °C</b></span>`);
    for (const cat of ['wildfires', 'severeStorms', 'volcanoes', 'seaLakeIce', 'earthquakes']) {
      if (!counts[cat]) continue;
      const s = eventStyle(cat);
      parts.push(`<span><i style="color:${s.color}"></i><b>${counts[cat]}</b> ${esc(s.label.toLowerCase())}${cat === 'earthquakes' ? ' M4.5+ · 24 h' : ''}</span>`);
    }
    if (sun) parts.push(`<span>sun overhead <b>${Math.abs(sun.lat).toFixed(1)}°${sun.lat >= 0 ? 'N' : 'S'} ${Math.abs(sun.lon).toFixed(0)}°${sun.lon >= 0 ? 'E' : 'W'}</b></span>`);
    this.el.vitals.innerHTML = parts.join('');
  }

  /** view: { kicker, title, color, tiles, loading, meta, footnote, text, links, nav: { at, of, prev, next } } */
  renderPanel(v) {
    const tiles = v.loading
      ? Array.from({ length: 3 }, () => '<div class="tile skel"><p class="l">Live reading</p><p class="v">···</p><p class="n">contacting sensors</p></div>').join('')
      : (v.tiles || []).map((t) => `<div class="tile ${t.tone || ''}"><p class="l">${esc(t.label)}</p><p class="v">${esc(t.value)}<small>${esc(t.unit || '')}</small></p><p class="n">${esc(t.note || '')}</p></div>`).join('');
    const links = v.links?.length ? `<div class="links">${v.links.map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</div>` : '';
    this.el.panel.style.setProperty('--pc', v.color || 'var(--accent)');
    this.el.panel.innerHTML = `
      <button class="p-grab" data-act="toggle" aria-label="${this.minimised ? 'Show details' : 'Hide details'}" aria-expanded="${!this.minimised}"><i></i></button>
      <div class="p-head"><div class="t"><p class="p-kicker">${esc(v.kicker || '')}</p><h2 class="p-title">${esc(v.title)}</h2></div>
        <button class="icon" data-act="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="p-body">
        <div class="tiles">${tiles}</div>
        ${v.meta ? `<p class="meta">${v.meta}</p>` : ''}
        ${v.text ? `<p class="story-text">${esc(v.text)}</p>` : ''}${links}
      </div>
      ${v.nav ? `<div class="p-foot"><button class="pill" data-act="prev" aria-label="Previous story: ${esc(v.nav.prev)}">‹</button><span class="pg">${v.nav.at} / ${v.nav.of}</span><button class="pill next" data-act="next" aria-label="Next story: ${esc(v.nav.next)}"><span>${esc(v.nav.next)}</span> ›</button></div>` : ''}`;
    // re-rendering (live readings arriving) must not throw the reader back to the top of the same story
    const body = this.el.panel.querySelector('.p-body');
    if (this._panelKey === v.title) body.scrollTop = this._panelScroll ?? 0; else { this._panelKey = v.title; this._panelScroll = 0; }
    body.addEventListener('scroll', () => { this._panelScroll = body.scrollTop; }, { passive: true });
  }
}

// log slider: 0.25 m … 40 m diameter
const D_MIN = 0.25, D_MAX = 40;
export const sliderToDiameter = (v) => D_MIN * Math.pow(D_MAX / D_MIN, v / 1000);
export const diameterToSlider = (d) => Math.round(1000 * Math.log(d / D_MIN) / Math.log(D_MAX / D_MIN));
export const clampDiameter = (d) => Math.min(D_MAX, Math.max(D_MIN, d));
