/* ==========================================================================
   Budget FCFA — logique de l'application (vanilla JS, aucune dépendance)
   --------------------------------------------------------------------------
   1. Utilitaires (formatage, dates)
   2. Données (localStorage, config par défaut, mois)
   3. Calculs (budgets, dépenses, épargne)
   4. Composants UI (anneaux, compteurs, toasts, alertes, sheet, swipe)
   5. Écrans (Accueil, Historique, Mois, Réglages)
   6. Formulaires (dépense, montant, catégorie)
   7. Export / import / réinitialisation
   8. Navigation, gestes, démarrage
   ========================================================================== */
(() => {
  'use strict';

  /* ======================================================================
     1. UTILITAIRES
     ====================================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const NBSP = ' ';
  const WEEKS_PER_MONTH = 4; // budget hebdo × 4 semaines (2 000 × 4 = 8 000 F)

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** 150000 → "150 000" */
  const fmtNum = (n) => {
    const v = Math.round(Math.abs(Number(n) || 0));
    return (n < 0 ? '−' : '') + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  };
  /** 150000 → "150 000 F" */
  const fmt = (n) => fmtNum(n) + NBSP + 'F';

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // Dates en heure locale (jamais toISOString qui passe en UTC)
  const pad = (n) => String(n).padStart(2, '0');
  const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const monthKeyOf = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
  const daysInMonth = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const shiftMonth = (key, delta) => { const [y, m] = key.split('-').map(Number); return monthKeyOf(new Date(y, m - 1 + delta, 1)); };

  const fmtMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
  const fmtMonthShort = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
  const fmtMonthOnly = new Intl.DateTimeFormat('fr-FR', { month: 'long' });
  const fmtDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtDayShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
  const fmtTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const fmtFull = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

  const monthLabel = (key) => fmtMonth.format(parseISO(key + '-01'));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  function dayLabel(iso) {
    const today = isoDate();
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (iso === today) return "Aujourd'hui";
    if (iso === isoDate(y)) return 'Hier';
    return fmtDay.format(parseISO(iso));
  }

  const reducedMotion = () => document.documentElement.classList.contains('reduce-motion') ||
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Retour haptique : navigator.vibrate (Android) ou astuce iOS 18+
     (cliquer le <label> d'un <input switch> déclenche un « tick » Taptic). */
  let hapticLabel = null;
  function haptic() {
    if (!state.settings.haptics) return;
    try {
      if (navigator.vibrate) { navigator.vibrate(8); return; }
      if (!hapticLabel) {
        hapticLabel = document.createElement('label');
        hapticLabel.setAttribute('aria-hidden', 'true');
        hapticLabel.style.cssText = 'position:absolute;opacity:0;pointer-events:none;width:1px;height:1px;overflow:hidden';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('switch', '');
        hapticLabel.appendChild(input);
        document.body.appendChild(hapticLabel);
      }
      hapticLabel.click();
    } catch (e) { /* silencieux */ }
  }

  /* ======================================================================
     2. DONNÉES
     ====================================================================== */
  const STORAGE_KEY = 'budget.v1';

  const DEFAULT_CATEGORIES = () => [
    { id: 'food', name: 'Nourriture (midi)', emoji: '🍛', color: '#30d158', period: 'day', amount: 1000, quick: { label: 'Midi', amount: 1000 } },
    { id: 'moto', name: 'Moto (carburant)', emoji: '🛵', color: '#0a84ff', period: 'week', amount: 2000, quick: { label: 'Essence', amount: 2000 } },
    { id: 'oil', name: 'Vidange', emoji: '🛢️', color: '#ff9f0a', period: 'month', amount: 4000, quick: { label: 'Vidange', amount: 4000 }, reminder: true },
    { id: 'perso', name: 'Besoins perso', emoji: '🛍️', color: '#bf5af2', period: 'month', amount: 10000 },
  ];

  const DEFAULT_STATE = () => ({
    version: 1,
    settings: {
      salary: 150000,
      mom: 50000,
      theme: 'auto',          // auto | dark | light
      liteGlass: false,
      reduceMotion: false,
      haptics: true,
      oilReminder: true,
      backupReminder: true,
    },
    categories: DEFAULT_CATEGORIES(),
    expenses: [],             // { id, amount, catId, note, date: 'YYYY-MM-DD', createdAt }
    months: {},               // 'YYYY-MM' → instantané de la config du mois
    meta: { lastBackup: 0, backupDismissed: '', createdAt: Date.now() },
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_STATE();
      return normalize(JSON.parse(raw));
    } catch (e) {
      console.warn('Lecture impossible, données par défaut', e);
      return DEFAULT_STATE();
    }
  }

  /** Complète un état partiel (anciennes versions, import) avec les valeurs par défaut. */
  function normalize(data) {
    const d = DEFAULT_STATE();
    const s = data && typeof data === 'object' ? data : {};
    return {
      version: 1,
      settings: { ...d.settings, ...(s.settings || {}) },
      categories: Array.isArray(s.categories) ? s.categories : d.categories,
      expenses: Array.isArray(s.expenses) ? s.expenses.filter((e) => e && e.id && e.date && Number(e.amount) > 0) : [],
      months: s.months && typeof s.months === 'object' ? s.months : {},
      meta: { ...d.meta, ...(s.meta || {}) },
    };
  }

  let saveFailed = false;
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      saveFailed = false;
    } catch (e) {
      if (!saveFailed) toast('Stockage plein ou indisponible — exportez vos données', { icon: '⚠️', duration: 5000 });
      saveFailed = true;
    }
  }

  let state = loadState();

  /* ======================================================================
     3. CALCULS
     ====================================================================== */

  /** Budget mensuel d'une catégorie pour un mois donné. */
  function catBudget(cat, key) {
    const a = Number(cat.amount) || 0;
    if (cat.period === 'day') return a * daysInMonth(key);
    if (cat.period === 'week') return a * WEEKS_PER_MONTH;
    return a;
  }

  /** Construit l'instantané de configuration d'un mois à partir des réglages actuels. */
  function buildMonthConfig(key) {
    return {
      salary: Number(state.settings.salary) || 0,
      mom: Number(state.settings.mom) || 0,
      cats: state.categories.map((c) => ({ ...c, budget: catBudget(c, key) })),
      createdAt: Date.now(),
    };
  }

  /** Config d'un mois : le mois courant suit toujours les réglages, les mois passés gardent leur instantané. */
  function monthConfig(key) {
    if (key === monthKeyOf()) return buildMonthConfig(key);
    return state.months[key] || buildMonthConfig(key);
  }

  /** Crée automatiquement le mois courant (le 1er) avec la même config. Renvoie true si nouveau. */
  function ensureMonth(key = monthKeyOf()) {
    if (state.months[key]) return false;
    state.months[key] = buildMonthConfig(key);
    save();
    return true;
  }

  /** Après une modification des réglages : resynchronise l'instantané du mois courant. */
  function syncCurrentMonth() {
    const key = monthKeyOf();
    state.months[key] = buildMonthConfig(key);
  }

  const totalBudget = (conf) => conf.cats.reduce((s, c) => s + c.budget, 0);
  const bankOf = (conf) => conf.salary - conf.mom - totalBudget(conf);
  const expensesOf = (key) => state.expenses.filter((e) => e.date.startsWith(key));
  const sum = (arr) => arr.reduce((s, e) => s + (Number(e.amount) || 0), 0);

  function spentByCat(key) {
    const map = {};
    for (const e of expensesOf(key)) map[e.catId] = (map[e.catId] || 0) + Number(e.amount);
    return map;
  }

  /** Retrouve une catégorie : config du mois → réglages → n'importe quel ancien mois. */
  function findCat(id, key) {
    const conf = key ? monthConfig(key) : null;
    let c = conf && conf.cats.find((x) => x.id === id);
    if (!c) c = state.categories.find((x) => x.id === id);
    if (!c) for (const m of Object.values(state.months)) { c = (m.cats || []).find((x) => x.id === id); if (c) break; }
    return c || { id, name: 'Catégorie supprimée', emoji: '❔', color: '#8e8e93', period: 'month', amount: 0 };
  }

  /** Liste des mois connus (du premier mois utilisé au mois courant). */
  function knownMonths() {
    const cur = monthKeyOf();
    let first = cur;
    for (const k of Object.keys(state.months)) if (k < first) first = k;
    for (const e of state.expenses) { const k = e.date.slice(0, 7); if (k < first) first = k; }
    const out = [];
    for (let k = first; k <= cur; k = shiftMonth(k, 1)) out.push(k);
    return out;
  }

  /** Épargne cumulée : maman + banque, pour tous les mois depuis le début. */
  function savingsTotal() {
    let mom = 0, bank = 0;
    for (const k of knownMonths()) {
      const conf = monthConfig(k);
      mom += conf.mom;
      bank += Math.max(0, bankOf(conf));
    }
    return { mom, bank, total: mom + bank };
  }

  /** Statut d'un ratio dépensé/budget : ok < 80 % ≤ warn ≤ 100 % < over */
  const statusOf = (ratio) => (ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok');

  /** Début de la semaine (lundi) contenant la date, borné au début du mois. */
  function weekRange(d = new Date()) {
    const start = new Date(d);
    const dow = (start.getDay() + 6) % 7; // lundi = 0
    start.setDate(start.getDate() - dow);
    const monthStart = new Date(d.getFullYear(), d.getMonth(), 1);
    const s = start < monthStart ? monthStart : start;
    return { from: isoDate(s), to: isoDate(d) };
  }

  const reminderCat = () => state.categories.find((c) => c.reminder) ||
    state.categories.find((c) => /vidange/i.test(c.name));
  const dailyCat = () => state.categories.find((c) => c.period === 'day');

  /* ======================================================================
     4. COMPOSANTS UI
     ====================================================================== */

  // Dégradés SVG partagés (anneaux + sparkline)
  function injectDefs() {
    const svg = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
      <linearGradient id="g-ok" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2fd876"/><stop offset="1" stop-color="#9cf06a"/></linearGradient>
      <linearGradient id="g-warn" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a00"/><stop offset="1" stop-color="#ffd60a"/></linearGradient>
      <linearGradient id="g-over" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff2d55"/><stop offset="1" stop-color="#ff6b3a"/></linearGradient>
      <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f8ef5" stop-opacity=".35"/><stop offset="1" stop-color="#4f8ef5" stop-opacity="0"/></linearGradient>
    </defs></svg>`;
    document.body.insertAdjacentHTML('afterbegin', svg);
  }

  /* --- Anneau de progression façon Apple Fitness --- */
  const ringPrev = {}; // mémorise l'ancien remplissage → l'anneau s'anime depuis sa valeur précédente
  function ringSVG(key, ratio, size = 64, stroke = 8) {
    const r = (size - stroke) / 2;
    const C = 2 * Math.PI * r;
    const st = statusOf(ratio);
    const target = C * (1 - clamp(ratio, 0, 1));
    const from = ringPrev[key] ?? C;
    ringPrev[key] = target;
    return `<svg class="ring" viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle class="track" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
      <circle class="prog ${st === 'over' ? 'over-glow' : ''}" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"
        stroke="url(#g-${st})" stroke-dasharray="${C}" style="stroke-dashoffset:${from}" data-to="${target}"/>
    </svg>`;
  }
  function animateRings(root) {
    const rings = $$('.ring .prog[data-to]', root);
    if (!rings.length) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      rings.forEach((c) => { c.style.strokeDashoffset = c.dataset.to; c.removeAttribute('data-to'); });
    }));
  }

  /* --- Compteurs animés --- */
  const countPrev = {};
  const countHTML = (key, value) => `<span class="num" data-count="${value}" data-key="${key}">${fmtNum(countPrev[key] ?? 0)}</span>`;
  function animateCounters(root) {
    $$('[data-count]', root).forEach((el) => {
      const to = Number(el.dataset.count);
      const key = el.dataset.key;
      const from = countPrev[key] ?? 0;
      countPrev[key] = to;
      el.removeAttribute('data-count');
      if (from === to || reducedMotion()) { el.textContent = fmtNum(to); return; }
      const dur = 900;
      const t0 = performance.now();
      const step = (t) => {
        const p = clamp((t - t0) / dur, 0, 1);
        const e = 1 - Math.pow(1 - p, 4); // easeOutQuart
        el.textContent = fmtNum(Math.round(from + (to - from) * e));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  /** L'apparition échelonnée ne joue qu'au premier affichage (pas à chaque ajout). */
  function markRendered(root) {
    if (root.dataset.rendered) root.classList.add('no-reveal');
    root.dataset.rendered = '1';
  }

  function afterRender(root) { animateRings(root); animateCounters(root); }

  /* --- Toasts --- */
  function toast(message, { icon = '✓', action = null, duration = 2600 } = {}) {
    const host = $('#toast-host');
    const el = document.createElement('div');
    el.className = 'toast glass';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="toast-icon">${icon}</span><span>${esc(message)}</span>` +
      (action ? `<button class="btn pressable">${esc(action.label)}</button>` : '');
    host.appendChild(el);
    // Un seul toast à la fois
    while (host.children.length > 2) host.firstElementChild.remove();
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
    const close = () => { el.classList.remove('is-in'); setTimeout(() => el.remove(), 450); };
    if (action) $('button', el).addEventListener('click', () => { action.fn(); close(); });
    setTimeout(close, duration);
  }

  /* --- Alerte iOS (promesse résolue avec la valeur du bouton) --- */
  function showAlert({ title, message = '', buttons = [{ label: 'OK', value: true, style: 'primary' }] }) {
    return new Promise((resolve) => {
      const host = $('#alert-host');
      host.innerHTML = `<div class="alert glass" role="alertdialog" aria-modal="true">
        <div class="alert-body"><h3>${esc(title)}</h3>${message ? `<p>${esc(message)}</p>` : ''}</div>
        <div class="alert-btns">${buttons.map((b, i) => `<button class="btn pressable ${b.style === 'primary' ? 'btn-primary' : b.style === 'danger' ? 'btn-danger' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>
      </div>`;
      requestAnimationFrame(() => host.classList.add('is-open'));
      const done = (v) => {
        host.classList.remove('is-open');
        host.onclick = null;
        setTimeout(() => { if (!host.classList.contains('is-open')) host.innerHTML = ''; }, 300);
        resolve(v);
      };
      host.onclick = (e) => {
        const b = e.target.closest('[data-i]');
        if (b) done(buttons[Number(b.dataset.i)].value);
      };
    });
  }

  /* --- Bottom sheet (glisse depuis le bas, fermeture par swipe ou tap dehors) --- */
  const Sheet = {
    el: null, body: null, backdrop: null, onClose: null, isOpen: false,

    init() {
      this.el = $('#sheet');
      this.body = $('#sheet-body');
      this.backdrop = $('#sheet-backdrop');
      this.backdrop.addEventListener('click', () => this.close());
      this.bindDrag();
      // Le clavier iOS réduit le visualViewport : on remonte le sheet au-dessus
      if (window.visualViewport) {
        const vv = window.visualViewport;
        const fit = () => {
          const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
          this.el.style.bottom = kb > 80 ? `${kb + 8}px` : '';
        };
        vv.addEventListener('resize', fit);
        vv.addEventListener('scroll', fit);
      }
    },

    open(html, { onClose } = {}) {
      this.body.innerHTML = html;
      this.body.scrollTop = 0;
      this.onClose = onClose || null;
      this.el.classList.remove('is-closing');
      this.el.style.transform = '';
      this.el.setAttribute('aria-hidden', 'false');
      this.backdrop.classList.add('is-open');
      // double rAF : garantit la transition depuis l'état fermé
      requestAnimationFrame(() => requestAnimationFrame(() => this.el.classList.add('is-open')));
      this.isOpen = true;
      afterRender(this.body);
    },

    close() {
      if (!this.isOpen) return;
      this.isOpen = false;
      document.activeElement && document.activeElement.blur && document.activeElement.blur();
      this.el.classList.add('is-closing');
      this.el.classList.remove('is-open');
      this.el.style.transform = '';
      this.el.setAttribute('aria-hidden', 'true');
      this.backdrop.classList.remove('is-open');
      this.backdrop.style.opacity = '';
      const cb = this.onClose; this.onClose = null;
      setTimeout(() => { if (!this.isOpen) { this.el.classList.remove('is-closing'); this.body.innerHTML = ''; } }, 520);
      if (cb) cb();
    },

    /** Glisser vers le bas depuis la poignée, l'en-tête ou le montant pour fermer. */
    bindDrag() {
      let startY = 0, dy = 0, lastY = 0, lastT = 0, vel = 0, dragging = false, pid = null;
      const canStart = (t) => t.closest('#sheet-grabber, .sheet-head, .amount-display') && !t.closest('button, input');
      this.el.addEventListener('pointerdown', (e) => {
        if (!canStart(e.target)) return;
        dragging = true; pid = e.pointerId;
        startY = lastY = e.clientY; lastT = performance.now(); dy = 0; vel = 0;
        this.el.classList.add('is-dragging');
        this.el.setPointerCapture(pid);
      });
      this.el.addEventListener('pointermove', (e) => {
        if (!dragging || e.pointerId !== pid) return;
        const raw = e.clientY - startY;
        dy = raw > 0 ? raw : raw * 0.15; // résistance élastique vers le haut
        const now = performance.now();
        vel = (e.clientY - lastY) / Math.max(1, now - lastT);
        lastY = e.clientY; lastT = now;
        this.el.style.transform = `translate3d(0, ${dy}px, 0)`;
        this.backdrop.style.opacity = String(clamp(1 - dy / 500, 0, 1));
      });
      const end = (e) => {
        if (!dragging || e.pointerId !== pid) return;
        dragging = false;
        this.el.classList.remove('is-dragging');
        if (dy > 130 || vel > 0.6) { haptic(); this.close(); }
        else { this.el.style.transform = ''; this.backdrop.style.opacity = ''; }
      };
      this.el.addEventListener('pointerup', end);
      this.el.addEventListener('pointercancel', end);
    },
  };

  /* --- Swipe gauche sur une dépense (Modifier / Supprimer), comme Mail --- */
  const Swipe = {
    open: null,          // élément .exp actuellement ouvert
    suppressClick: false,
    ACTIONS_W: 160,

    set(row, x, animate) {
      const main = $('.exp-main', row), acts = $('.exp-actions', row);
      main.classList.toggle('anim', !!animate);
      acts.classList.toggle('anim', !!animate);
      main.style.transform = x ? `translate3d(${x}px,0,0)` : '';
      // Les actions restent collées au bord droit de la ligne
      const w = Math.max(this.ACTIONS_W, -x);
      acts.style.width = w + 'px';
      acts.style.transform = `translate3d(${w + x}px,0,0)`;
    },

    closeOpen(except) {
      if (this.open && this.open !== except) { this.set(this.open, 0, true); this.open.classList.remove('is-open'); this.open = null; }
    },

    init() {
      let row = null, sx = 0, sy = 0, base = 0, x = 0, dir = null, pid = null, width = 0, armed = false;

      document.addEventListener('pointerdown', (e) => {
        const main = e.target.closest('.exp-main');
        this.closeOpen(main && main.parentElement);
        if (!main || e.button > 0) return;
        row = main.parentElement; pid = e.pointerId;
        sx = e.clientX; sy = e.clientY; dir = null; armed = false;
        base = row.classList.contains('is-open') ? -this.ACTIONS_W : 0;
        x = base; width = row.offsetWidth;
      });

      document.addEventListener('pointermove', (e) => {
        if (!row || e.pointerId !== pid) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!dir) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          dir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
          if (dir === 'v') { row = null; return; }
          try { e.target.setPointerCapture(pid); } catch (err) {}
        }
        x = base + dx;
        if (x > 0) x = x * 0.2; // pas de swipe à droite : légère résistance
        this.set(row, x, false);
        // Swipe complet = suppression (retour haptique au passage du seuil)
        const full = x < -width * 0.6;
        if (full !== armed) { armed = full; haptic(); }
      });

      const end = (e) => {
        if (!row || e.pointerId !== pid) return;
        const r = row; row = null;
        if (dir !== 'h') return;
        this.suppressClick = true;
        setTimeout(() => { this.suppressClick = false; }, 50);
        if (x < -width * 0.6) { this.set(r, -width, true); deleteExpense(r.dataset.id, r); return; }
        if (x < -this.ACTIONS_W / 2) { this.set(r, -this.ACTIONS_W, true); r.classList.add('is-open'); this.open = r; }
        else { this.set(r, 0, true); r.classList.remove('is-open'); if (this.open === r) this.open = null; }
      };
      document.addEventListener('pointerup', end);
      document.addEventListener('pointercancel', (e) => { if (row && e.pointerId === pid && dir === 'h') end(e); else row = null; });
    },
  };

  function expenseRow(e, { showDay = false } = {}) {
    const key = e.date.slice(0, 7);
    const c = findCat(e.catId, key);
    const sub = showDay
      ? dayLabel(e.date) + (e.note ? ' · ' + e.note : '')
      : (e.note || (e.createdAt ? fmtTime.format(new Date(e.createdAt)) : ''));
    return `<div class="exp" data-id="${esc(e.id)}">
      <div class="exp-actions">
        <button class="edit" data-action="edit-exp" data-id="${esc(e.id)}" aria-label="Modifier">
          <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>Modifier</button>
        <button class="del" data-action="del-exp" data-id="${esc(e.id)}" aria-label="Supprimer">
          <svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/></svg>Supprimer</button>
      </div>
      <div class="exp-main" data-action="open-exp" data-id="${esc(e.id)}">
        <div class="exp-emoji" style="--c:${esc(c.color)}">${esc(c.emoji)}</div>
        <div class="exp-text"><b>${esc(c.name)}</b><span>${esc(sub)}</span></div>
        <div class="exp-amount num">−${fmt(e.amount)}</div>
      </div>
    </div>`;
  }

  const chevron = '<svg class="chev" viewBox="0 0 8 14"><path d="M1 1l6 6-6 6"/></svg>';
  const closeIcon = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /* ======================================================================
     5. ÉCRANS
     ====================================================================== */
  const ui = {
    tab: 'home',
    histMonth: monthKeyOf(),
    histQuery: '',
    histCat: null,
    dirty: { home: true, history: true, months: true, settings: true },
  };

  function renderAll() {
    ui.dirty = { home: true, history: true, months: true, settings: true };
    renderTab(ui.tab);
  }
  function renderTab(tab) {
    if (!ui.dirty[tab]) return;
    ui.dirty[tab] = false;
    ({ home: renderHome, history: renderHistory, months: renderMonths, settings: renderSettings })[tab]();
  }

  /* ----------------------------- ACCUEIL ------------------------------ */
  function renderHome() {
    const key = monthKeyOf();
    const now = new Date();
    const conf = monthConfig(key);
    const budget = totalBudget(conf);
    const spentMap = spentByCat(key);
    const spent = sum(expensesOf(key));
    const left = budget - spent;
    const ratio = budget ? spent / budget : 0;
    const dim = daysInMonth(key);
    const daysLeft = dim - now.getDate() + 1;
    const bank = bankOf(conf);

    $('#home-date').textContent = fmtDay.format(now);
    $('#home-title').textContent = cap(fmtMonthOnly.format(now));
    $('#page-home .nav-title').textContent = cap(monthLabel(key));

    let i = 0;
    const R = () => `style="--i:${i++}"`;
    let html = '';

    /* --- Carte « Reste ce mois » --- */
    const st = statusOf(ratio);
    const perDay = daysLeft > 0 ? Math.max(0, left) / daysLeft : 0;
    html += `<section class="card hero glass reveal ${left < 0 ? 'is-over' : ''}" ${R()}>
      <div class="card-label">Reste ce mois</div>
      <div class="hero-amount ${left < 0 ? 'neg' : ''}">${left < 0 ? '−' : ''}${countHTML('home-left', Math.abs(left))}<small>F</small></div>
      <div class="hero-sub">${left >= 0
        ? `soit <b class="num">${fmt(Math.floor(perDay))}</b> par jour pendant ${daysLeft} jour${daysLeft > 1 ? 's' : ''}`
        : `Budget dépassé de <b class="num">${fmt(-left)}</b>`}</div>
      <div class="hero-bar ${st === 'ok' ? '' : st}" role="progressbar" aria-valuenow="${Math.round(ratio * 100)}" aria-valuemin="0" aria-valuemax="100"><i style="--p:${clamp(ratio, 0, 1)}"></i></div>
      <div class="stats">
        <div class="stat"><b class="num">${fmt(spent)}</b><span>Dépensé</span></div>
        <div class="stat"><b class="num">${fmt(budget)}</b><span>Budget</span></div>
        <div class="stat"><b class="num">${Math.round(ratio * 100)} %</b><span>Utilisé</span></div>
      </div>
    </section>`;

    /* --- Bannières --- */
    const banners = [];
    const overCats = conf.cats.filter((c) => (spentMap[c.id] || 0) > c.budget && (spentMap[c.id] || 0) > 0);
    if (overCats.length) {
      const c0 = overCats[0];
      banners.push(`<div class="banner glass danger reveal" ${R()} role="alert">
        <div class="banner-icon">${overCats.length > 1 ? '⚠️' : esc(c0.emoji)}</div>
        <div class="banner-text"><b>${overCats.length > 1 ? `${overCats.length} budgets dépassés` : `${esc(c0.name)} : budget dépassé`}</b>
          <span>${overCats.map((c) => `${esc(overCats.length > 1 ? c.emoji + ' ' : '')}+${fmt(spentMap[c.id] - c.budget)}`).join(' · ')}${overCats.length === 1 ? ` au-delà de ${fmt(c0.budget)}` : ''}</span></div>
      </div>`);
    }
    const oil = reminderCat();
    if (state.settings.oilReminder && oil && now.getDate() > 20 && !(spentMap[oil.id] > 0)) {
      banners.push(`<div class="banner glass warn reveal" ${R()}>
        <div class="banner-icon">${esc(oil.emoji)}</div>
        <div class="banner-text"><b>Vidange pas encore faite</b><span>Aucune dépense « ${esc(oil.name)} » ce mois-ci</span></div>
        <button class="btn btn-sm pressable" data-action="quick-cat" data-cat="${esc(oil.id)}">Ajouter</button>
      </div>`);
    }
    const lastBackupKey = state.meta.lastBackup ? monthKeyOf(new Date(state.meta.lastBackup)) : '';
    if (state.settings.backupReminder && state.expenses.length && lastBackupKey !== key && state.meta.backupDismissed !== key) {
      banners.push(`<div class="banner glass reveal" ${R()}>
        <div class="banner-icon">💾</div>
        <div class="banner-text"><b>Sauvegarde du mois</b><span>iOS peut effacer les données : exportez-les</span></div>
        <button class="btn btn-sm btn-primary pressable" data-action="export">Exporter</button>
        <button class="icon-btn pressable" data-action="dismiss-backup" aria-label="Plus tard" style="width:32px;height:44px">${closeIcon}</button>
      </div>`);
    }
    html += banners.join('');

    /* --- Budget midi aujourd'hui --- */
    const dc = dailyCat();
    if (dc) {
      const today = isoDate();
      const todaySpent = sum(state.expenses.filter((e) => e.date === today && e.catId === dc.id));
      const daily = Number(dc.amount) || 0;
      const leftToday = daily - todaySpent;
      const kitty = daily * now.getDate() - (spentMap[dc.id] || 0);
      html += `<section class="card glass reveal pressable" ${R()} data-action="quick-cat" data-cat="${esc(dc.id)}" role="button" aria-label="Ajouter une dépense ${esc(dc.name)}">
        <div class="today">
          <div class="today-ring ring-wrap" style="width:72px;height:72px">${ringSVG('today', daily ? todaySpent / daily : 0, 72, 9)}<div class="ring-emoji">${esc(dc.emoji)}</div></div>
          <div class="today-text">
            <div class="card-label">Budget midi aujourd'hui</div>
            <div class="big num ${leftToday < 0 ? 'neg' : ''}">${leftToday >= 0 ? fmt(leftToday) : '−' + fmt(-leftToday)}</div>
            <div class="small">${leftToday >= 0 ? 'restant' : 'de dépassement'} sur ${fmt(daily)} · cagnotte <b class="num ${kitty >= 0 ? 'pos' : 'neg'}">${kitty >= 0 ? '+' : ''}${fmt(kitty)}</b></div>
          </div>
        </div>
      </section>`;
    }

    /* --- Répartition du salaire --- */
    const spentShown = Math.min(spent, budget);
    const leftShown = Math.max(0, budget - spent);
    const parts = [
      { label: 'Maman', v: conf.mom, c: 'var(--c-mom)' },
      { label: 'Banque', v: Math.max(0, bank), c: 'var(--c-bank)' },
      { label: 'Dépensé', v: spentShown, c: 'var(--c-spent)' },
      { label: 'Restant', v: leftShown, c: 'var(--c-left)' },
    ];
    const totalParts = parts.reduce((s, p) => s + p.v, 0) || 1;
    html += `<section class="card glass reveal" ${R()}>
      <div class="row"><div class="card-label">Répartition du salaire</div><div class="card-label num">${fmt(conf.salary)}</div></div>
      <div class="seg-bar" role="img" aria-label="${parts.map((p) => `${p.label} ${fmt(p.v)}`).join(', ')}">
        ${parts.filter((p) => p.v > 0).map((p, j) => `<i style="--f:${p.v};background:${p.c};animation-delay:${j * 60}ms"></i>`).join('')}
      </div>
      <div class="legend">
        ${parts.map((p) => `<div class="legend-item"><span class="dot" style="background:${p.c}"></span><div><b class="num">${fmt(p.v)}</b><span>${p.label} · ${Math.round((p.v / totalParts) * 100)} %</span></div></div>`).join('')}
      </div>
    </section>`;

    /* --- Catégories --- */
    html += `<h2 class="section-title reveal" ${R()}>Catégories</h2><div class="cat-grid">`;
    const wk = weekRange(now);
    for (const c of conf.cats) {
      const s = spentMap[c.id] || 0;
      const r = c.budget ? s / c.budget : (s > 0 ? 2 : 0);
      const cst = statusOf(r);
      const rest = c.budget - s;
      let extra = '';
      if (c.period === 'week') {
        const w = sum(state.expenses.filter((e) => e.catId === c.id && e.date >= wk.from && e.date <= wk.to));
        extra = `<div class="cat-nums">Semaine : <b class="num">${fmtNum(w)}</b> / ${fmt(c.amount)}</div>`;
      } else if (c.period === 'day') {
        extra = `<div class="cat-nums">${fmt(c.amount)} / jour × ${dim}</div>`;
      }
      html += `<button class="cat-card glass pressable reveal ${cst === 'over' ? 'is-over' : ''}" ${R()} data-action="quick-cat" data-cat="${esc(c.id)}" aria-label="${esc(c.name)} : ${fmt(s)} sur ${fmt(c.budget)}">
        <div class="cat-card-top">
          <div class="ring-wrap">${ringSVG('cat-' + c.id, r)}<div class="ring-emoji">${esc(c.emoji)}</div></div>
          <span class="cat-pct num ${cst}">${cst === 'over' ? '⚠︎ ' : ''}${Math.round(r * 100)} %</span>
        </div>
        <div>
          <div class="cat-name">${esc(c.name)}</div>
          <div class="cat-nums"><b class="num">${fmtNum(s)}</b> / ${fmt(c.budget)}</div>
          ${extra}
        </div>
        <div class="cat-left num ${rest < 0 ? 'neg' : 'pos'}">${rest < 0 ? 'Dépassé de ' + fmt(-rest) : 'Reste ' + fmt(rest)}</div>
      </button>`;
    }
    html += '</div>';

    /* --- Épargne cumulée --- */
    const sv = savingsTotal();
    html += `<section class="card glass reveal" ${R()}>
      <div class="savings">
        <div>
          <div class="card-label">Total épargné (tous les mois)</div>
          <div class="big">${countHTML('home-savings', sv.total)}<small style="font-size:18px;opacity:.7"> F</small></div>
          <div class="hero-sub" style="font-size:13px">Maman <b class="num">${fmt(sv.mom)}</b> · Banque <b class="num">${fmt(sv.bank)}</b></div>
        </div>
        <div class="savings-icon">🏦</div>
      </div>
    </section>`;

    /* --- Dernières dépenses --- */
    const recent = [...state.expenses].sort(byDateDesc).slice(0, 5);
    html += `<div class="section-title reveal" ${R()}><span>Dernières dépenses</span>${recent.length ? '<button class="link" data-action="goto-history">Tout voir</button>' : ''}</div>`;
    html += recent.length
      ? `<div class="list glass reveal" ${R()}>${recent.map((e) => expenseRow(e, { showDay: true })).join('')}</div>`
      : `<div class="card glass empty reveal" ${R()}><div class="empty-emoji">🪙</div><b>Aucune dépense</b>Touchez <b style="display:inline">+</b> pour ajouter votre première dépense.</div>`;

    const root = $('#home-content');
    root.innerHTML = html;
    markRendered(root);
    afterRender(root);
  }

  const byDateDesc = (a, b) => (b.date === a.date ? (b.createdAt || 0) - (a.createdAt || 0) : b.date < a.date ? -1 : 1);

  /* ---------------------------- HISTORIQUE ---------------------------- */
  function renderHistory() {
    const key = ui.histMonth;
    const months = knownMonths();
    $('#history-month-label').textContent = monthLabel(key);
    $('[data-action="hist-prev"]').disabled = key <= months[0];
    $('[data-action="hist-next"]').disabled = key >= monthKeyOf();

    // Filtres par catégorie (catégories du mois + catégories utilisées)
    const conf = monthConfig(key);
    const usedIds = new Set(expensesOf(key).map((e) => e.catId));
    const cats = [...conf.cats];
    usedIds.forEach((id) => { if (!cats.find((c) => c.id === id)) cats.push(findCat(id, key)); });
    $('#history-filters').innerHTML =
      `<button class="chip ${!ui.histCat ? 'is-on' : ''}" data-action="hist-cat" data-cat="">Toutes</button>` +
      cats.map((c) => `<button class="chip ${ui.histCat === c.id ? 'is-on' : ''}" style="--c:${esc(c.color)}" data-action="hist-cat" data-cat="${esc(c.id)}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('');

    renderHistoryList();
  }

  function renderHistoryList() {
    const key = ui.histMonth;
    const q = ui.histQuery.trim().toLowerCase();
    let list = expensesOf(key);
    if (ui.histCat) list = list.filter((e) => e.catId === ui.histCat);
    if (q) {
      list = list.filter((e) => {
        const c = findCat(e.catId, key);
        return (e.note || '').toLowerCase().includes(q) || c.name.toLowerCase().includes(q) ||
          String(e.amount).includes(q.replace(/\s/g, ''));
      });
    }
    list.sort(byDateDesc);

    const root = $('#history-list');
    if (!list.length) {
      root.innerHTML = `<div class="card glass empty"><div class="empty-emoji">${q || ui.histCat ? '🔍' : '🧾'}</div>
        <b>${q || ui.histCat ? 'Aucun résultat' : 'Aucune dépense ce mois'}</b>${q || ui.histCat ? 'Essayez une autre recherche.' : 'Les dépenses ajoutées apparaîtront ici.'}</div>`;
      return;
    }
    const groups = new Map();
    for (const e of list) { if (!groups.has(e.date)) groups.set(e.date, []); groups.get(e.date).push(e); }
    let html = `<div class="row" style="padding:2px 6px 6px"><span class="muted" style="font-size:13px">${list.length} dépense${list.length > 1 ? 's' : ''}</span><b class="num" style="font-size:15px">${fmt(sum(list))}</b></div>`;
    for (const [date, items] of groups) {
      html += `<div class="day-group">
        <div class="day-head glass"><span>${esc(dayLabel(date))}</span><span class="num">${fmt(sum(items))}</span></div>
        <div class="list glass">${items.map((e) => expenseRow(e)).join('')}</div>
      </div>`;
    }
    root.innerHTML = html;
  }

  /* ------------------------------- MOIS ------------------------------- */
  function renderMonths() {
    const months = knownMonths();
    const cur = monthKeyOf();
    const root = $('#months-content');
    let i = 0;
    const R = () => `style="--i:${i++}"`;

    // Graphique : 6 derniers mois, dépensé vs budget
    const last = months.slice(-6);
    const data = last.map((k) => {
      const conf = monthConfig(k);
      return { k, budget: totalBudget(conf), spent: sum(expensesOf(k)) };
    });
    const max = Math.max(1, ...data.map((d) => Math.max(d.budget, d.spent)));
    let html = `<section class="card glass chart-card reveal" ${R()}>
      <div class="card-label">Dépensé vs budget</div>
      <div class="chart">
        <div class="bars" role="img" aria-label="${data.map((d) => `${monthLabel(d.k)} : ${fmt(d.spent)} sur ${fmt(d.budget)}`).join(' ; ')}">
          ${data.map((d, j) => `<button class="bar-col" data-action="bar-tip" aria-label="${esc(monthLabel(d.k))}">
              <div class="bar-stack">
                <div class="bar-budget" style="height:${(d.budget / max) * 100}%"></div>
                <div class="bar-spent ${d.spent > d.budget ? 'over' : ''}" style="height:${Math.max(2, (d.spent / max) * 100)}%;animation-delay:${j * 70}ms"></div>
              </div>
              <label>${esc(fmtMonthShort.format(parseISO(d.k + '-01')).replace('.', ''))}</label>
              <div class="tip hidden"><b>${esc(cap(monthLabel(d.k)))}</b><br><span class="num">${fmt(d.spent)}</span> / <span class="num">${fmt(d.budget)}</span></div>
            </button>`).join('')}
        </div>
      </div>
      <div class="chart-legend"><span><i style="background:var(--c-spent)"></i>Dépensé</span><span><i class="dash"></i>Budget</span><span><i style="background:var(--red)"></i>Dépassé</span></div>
    </section>`;

    // Une carte par mois (du plus récent au plus ancien)
    for (const k of [...months].reverse()) {
      const conf = monthConfig(k);
      const budget = totalBudget(conf);
      const exps = expensesOf(k);
      const spent = sum(exps);
      const ratio = budget ? spent / budget : 0;
      const saved = conf.mom + Math.max(0, bankOf(conf));
      const isCur = k === cur;
      const unspent = budget - spent;
      const spentMap = spentByCat(k);

      // Sparkline : dépenses cumulées jour par jour
      const dim = daysInMonth(k);
      const daysShown = isCur ? new Date().getDate() : dim;
      const perDay = new Array(dim).fill(0);
      exps.forEach((e) => { perDay[Number(e.date.slice(8, 10)) - 1] += Number(e.amount); });
      let acc = 0;
      const cum = perDay.slice(0, daysShown).map((v) => (acc += v));
      const top = Math.max(budget, acc, 1);
      const W = 300, H = 44;
      const pts = cum.map((v, d) => [(d / (dim - 1)) * W, H - (v / top) * H]);
      const line = pts.length ? 'M' + pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' L') : '';
      const area = pts.length ? `${line} L${pts[pts.length - 1][0].toFixed(1)},${H} L0,${H} Z` : '';
      const budgetY = H - (budget / top) * H;

      html += `<section class="card glass month-card reveal" ${R()}>
        <div class="month-head">
          <h3>${esc(monthLabel(k))}</h3>
          <span class="badge ${isCur ? '' : ratio > 1 ? 'over' : 'ok'}">${isCur ? 'En cours' : ratio > 1 ? 'Dépassé' : 'Dans le budget ✓'}</span>
        </div>
        <div class="month-meter ${ratio > 1 ? 'over' : ''}"><i style="--p:${clamp(ratio, 0, 1)}"></i></div>
        <div class="month-grid">
          <div><b class="num">${fmt(spent)}</b><span>Dépensé</span></div>
          <div><b class="num">${fmt(budget)}</b><span>Budget</span></div>
          <div><b class="num pos">${fmt(saved)}</b><span>Épargné</span></div>
        </div>
        ${exps.length ? `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Dépenses cumulées">
          <line x1="0" x2="${W}" y1="${budgetY}" y2="${budgetY}" stroke="currentColor" stroke-opacity=".3" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
          <path class="area" d="${area}"/><path class="line" d="${line}" vector-effect="non-scaling-stroke"/>
        </svg>` : ''}
        <div class="mini-cats">
          ${conf.cats.map((c) => {
            const s = spentMap[c.id] || 0;
            const r = c.budget ? s / c.budget : 0;
            return `<div class="mini-cat"><span style="color:inherit">${esc(c.emoji)}</span>
              <div class="mini-track"><i style="--p:${clamp(r, 0, 1)};background:${r > 1 ? 'var(--red)' : esc(c.color)}"></i></div>
              <span class="num">${fmtNum(s)} / ${fmtNum(c.budget)}</span></div>`;
          }).join('')}
        </div>
        ${!isCur ? `<div class="hero-sub" style="font-size:13px">${unspent >= 0 ? `Non dépensé : <b class="num pos">+${fmt(unspent)}</b>` : `Dépassement : <b class="num neg">${fmt(unspent)}</b>`}</div>` : ''}
      </section>`;
    }
    root.innerHTML = html;
    markRendered(root);
    afterRender(root);
  }

  /* ----------------------------- RÉGLAGES ----------------------------- */
  function renderSettings() {
    const s = state.settings;
    const key = monthKeyOf();
    const conf = monthConfig(key);
    const budget = totalBudget(conf);
    const bank = bankOf(conf);
    const periodTxt = { day: '/ jour', week: '/ semaine', month: '/ mois' };
    const themeIdx = { auto: 0, dark: 1, light: 2 }[s.theme] ?? 0;

    const icon = (bg, inner) => `<span class="cell-icon" style="background:${bg}">${inner}</span>`;
    const toggle = (id, label, sub, bg, emoji) => `<label class="cell">
        ${icon(bg, emoji)}
        <span class="cell-text"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</span>
        <input type="checkbox" class="switch" data-setting="${id}" ${s[id] ? 'checked' : ''} aria-label="${label}">
      </label>`;

    const html = `
      <div class="group-title">Revenus</div>
      <div class="group glass">
        <button class="cell" data-action="edit-salary">${icon('linear-gradient(145deg,#30d158,#0a9e3f)', '💰')}
          <span class="cell-text"><b>Salaire mensuel</b></span><span class="cell-value num">${fmt(s.salary)}</span>${chevron}</button>
        <button class="cell" data-action="edit-mom">${icon('linear-gradient(145deg,#ff6fa8,#e0306f)', '💝')}
          <span class="cell-text"><b>Épargne maman</b></span><span class="cell-value num">${fmt(s.mom)}</span>${chevron}</button>
        <div class="cell computed">${icon('linear-gradient(145deg,#4f8ef5,#2f5fd6)', '🏦')}
          <span class="cell-text"><b>Banque</b><span>Calcul automatique</span></span><span class="cell-value num ${bank < 0 ? 'neg' : ''}">${fmt(bank)}</span></div>
      </div>
      <div class="group-foot">Banque = salaire − maman − budgets = ${fmt(s.salary)} − ${fmt(s.mom)} − ${fmt(budget)}${bank < 0 ? ' ⚠️ Les budgets dépassent le salaire disponible.' : ''}</div>

      <div class="group-title">Budgets mensuels</div>
      <div class="group glass">
        ${conf.cats.map((c) => `<button class="cell" data-action="edit-cat" data-cat="${esc(c.id)}">
          ${icon(`color-mix(in srgb, ${esc(c.color)} 75%, black)`, esc(c.emoji))}
          <span class="cell-text"><b>${esc(c.name)}</b><span class="num">${fmt(c.amount)} ${periodTxt[c.period] || ''}${c.period !== 'month' ? ' · ' + fmt(c.budget) + ' ce mois' : ''}</span></span>
          ${chevron}</button>`).join('')}
        <button class="cell accent" data-action="add-cat">${icon('var(--accent)', '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>')}
          <span class="cell-text"><b>Ajouter une catégorie</b></span></button>
      </div>
      <div class="group-foot">Total des budgets ce mois : <b class="num">${fmt(budget)}</b>. Hebdomadaire = montant × ${WEEKS_PER_MONTH} semaines ; journalier = montant × jours du mois.</div>

      <div class="group-title">Apparence</div>
      <div class="group glass">
        <div class="cell">${icon('linear-gradient(145deg,#5e5ce6,#3634a3)', '🌗')}
          <span class="cell-text"><b>Thème</b></span>
          <div class="segmented" role="radiogroup" aria-label="Thème">
            <span class="seg-thumb" style="width:calc((100% - 4px)/3);transform:translateX(${themeIdx * 100}%)"></span>
            ${[['auto', 'Auto'], ['dark', 'Sombre'], ['light', 'Clair']].map(([v, l]) => `<button role="radio" aria-checked="${s.theme === v}" class="${s.theme === v ? 'is-on' : ''}" data-action="set-theme" data-v="${v}">${l}</button>`).join('')}
          </div>
        </div>
        ${toggle('liteGlass', 'Verre allégé', 'Moins de flou, plus d’autonomie', 'linear-gradient(145deg,#64d2ff,#0a84ff)', '🫧')}
        ${toggle('reduceMotion', 'Réduire les animations', '', 'linear-gradient(145deg,#ff9f0a,#ff6a00)', '🌀')}
        ${toggle('haptics', 'Retour haptique', '', 'linear-gradient(145deg,#bf5af2,#8e3fd1)', '📳')}
      </div>

      <div class="group-title">Rappels</div>
      <div class="group glass">
        ${toggle('oilReminder', 'Rappel vidange', 'Après le 20 si aucune vidange', 'linear-gradient(145deg,#ff9f0a,#c76b00)', '🛢️')}
        ${toggle('backupReminder', 'Rappel de sauvegarde', 'Une fois par mois', 'linear-gradient(145deg,#30d158,#0a9e3f)', '💾')}
      </div>

      <div class="group-title">Données</div>
      <div class="group glass">
        <button class="cell" data-action="export">${icon('linear-gradient(145deg,#0a84ff,#0060df)', '<svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>')}
          <span class="cell-text"><b>Exporter (JSON)</b></span>${chevron}</button>
        <button class="cell" data-action="import">${icon('linear-gradient(145deg,#64d2ff,#0a84ff)', '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>')}
          <span class="cell-text"><b>Importer (JSON)</b></span>${chevron}</button>
      </div>
      <div class="group-foot">${state.meta.lastBackup ? `Dernière sauvegarde : ${fmtFull.format(new Date(state.meta.lastBackup))}.` : 'Aucune sauvegarde pour l’instant.'} Les données sont stockées uniquement sur cet iPhone.</div>

      <div class="group glass" style="margin-top:14px">
        <button class="cell destructive no-icon" data-action="reset"><span class="cell-text" style="text-align:center"><b>Réinitialiser toutes les données</b></span></button>
      </div>
      <div class="group-foot" style="text-align:center;padding-top:18px">Budget FCFA · v1.0<br>${state.expenses.length} dépense${state.expenses.length > 1 ? 's' : ''} enregistrée${state.expenses.length > 1 ? 's' : ''}</div>
    `;
    const root = $('#settings-content');
    root.innerHTML = html;
  }

  /* ======================================================================
     6. FORMULAIRES
     ====================================================================== */

  /* ------------------------- Ajout de dépense ------------------------- */
  let draft = null; // { amount: '1000', catId, note, date, editingId }

  function numpadHTML() {
    const k = (v, label = v, cls = '') => `<button class="key ${cls}" data-action="key" data-k="${v}" aria-label="${v === 'back' ? 'Effacer' : v}">${label}</button>`;
    return `<div class="numpad num">
      ${['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => k(n)).join('')}
      ${k('000', '000', 'alt')}${k('0')}${k('back', '<svg viewBox="0 0 24 24"><path d="M9 5h10.5A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5H9l-6-7z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>', 'alt')}
    </div>`;
  }

  function openExpenseSheet({ catId, amount, editId } = {}) {
    const existing = editId && state.expenses.find((e) => e.id === editId);
    const cats = state.categories;
    draft = existing
      ? { amount: String(existing.amount), catId: existing.catId, note: existing.note || '', date: existing.date, editingId: existing.id }
      : { amount: amount ? String(amount) : '', catId: catId || (cats[0] && cats[0].id), note: '', date: isoDate(), editingId: null };

    const quick = cats.filter((c) => c.quick && c.quick.amount);
    const allCats = [...cats];
    if (existing && !cats.find((c) => c.id === existing.catId)) allCats.push(findCat(existing.catId, existing.date.slice(0, 7)));

    const html = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        <h2>${existing ? 'Modifier la dépense' : 'Nouvelle dépense'}</h2>
        <span class="spacer"></span>
      </div>
      <div class="amount-display num" id="amt"></div>
      <div class="amount-hint" id="amt-hint"></div>
      ${quick.length ? `<div class="shortcuts">${quick.map((c) => `<button class="chip pressable" style="--c:${esc(c.color)}" data-action="shortcut" data-cat="${esc(c.id)}">${esc(c.quick.label || c.name)} <span class="num muted">${fmt(c.quick.amount)}</span></button>`).join('')}</div>` : ''}
      <div class="chips-scroll cat-pills" id="cat-pills">
        ${allCats.map((c) => `<button class="chip" style="--c:${esc(c.color)}" data-action="pick-cat" data-cat="${esc(c.id)}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('')}
      </div>
      <div class="field-row">
        <label class="field note"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>
          <input id="exp-note" type="text" placeholder="Note (optionnel)" maxlength="60" value="${esc(draft.note)}" enterkeyhint="done" autocomplete="off"></label>
        <label class="field date"><input id="exp-date" type="date" value="${esc(draft.date)}" max="${isoDate()}" aria-label="Date"></label>
      </div>
      ${numpadHTML()}
      <button class="btn btn-primary btn-block pressable" data-action="save-exp" id="save-exp">${existing ? 'Enregistrer' : 'Ajouter'}</button>
    `;
    Sheet.open(html, { onClose: () => { draft = null; } });
    $('#exp-note').addEventListener('input', (e) => { draft.note = e.target.value; });
    $('#exp-note').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
    $('#exp-date').addEventListener('change', (e) => { draft.date = e.target.value || isoDate(); updateDraftUI(); });
    updateDraftUI();
    const on = $('#cat-pills .is-on');
    if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function updateDraftUI(bump) {
    if (!draft) return;
    const amt = Number(draft.amount) || 0;
    const el = $('#amt');
    el.innerHTML = `${fmtNum(amt)}<small>F</small>`;
    el.classList.toggle('is-zero', !amt);
    if (bump && !reducedMotion()) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    $$('#cat-pills .chip').forEach((c) => c.classList.toggle('is-on', c.dataset.cat === draft.catId));
    // Indication du budget restant pour la catégorie choisie
    const key = (draft.date || isoDate()).slice(0, 7);
    const conf = monthConfig(key);
    const c = conf.cats.find((x) => x.id === draft.catId);
    const hint = $('#amt-hint');
    if (c) {
      let spent = spentByCat(key)[c.id] || 0;
      if (draft.editingId) { const ex = state.expenses.find((e) => e.id === draft.editingId); if (ex && ex.catId === c.id && ex.date.startsWith(key)) spent -= ex.amount; }
      const rest = c.budget - spent - amt;
      hint.innerHTML = rest >= 0
        ? `${esc(c.name)} : <b class="num">${fmt(rest)}</b> restant après cette dépense`
        : `<span class="neg">${esc(c.name)} : dépassement de <b class="num">${fmt(-rest)}</b></span>`;
    } else hint.textContent = '';
    $('#save-exp').disabled = !(amt > 0 && draft.catId);
  }

  function pressKey(k) {
    if (!draft) return;
    let a = draft.amount;
    if (k === 'back') a = a.slice(0, -1);
    else if (k === '000') a = a ? a + '000' : '';
    else a = a === '0' ? k : a + k;
    if (a.length > 9) { const el = $('#amt'); el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); haptic(); return; }
    draft.amount = a.replace(/^0+(?=\d)/, '');
    if (draft.amountOnly) draft.refresh(); // sheet « montant » (salaire, maman)
    else updateDraftUI(true);
  }

  function saveExpense() {
    if (!draft) return;
    const amount = Number(draft.amount) || 0;
    if (!(amount > 0) || !draft.catId) { $('#amt').classList.add('shake'); return; }
    const date = draft.date || isoDate();
    const key = date.slice(0, 7);
    if (key !== monthKeyOf()) ensureMonth(key);
    const wasEdit = !!draft.editingId;
    if (wasEdit) {
      const e = state.expenses.find((x) => x.id === draft.editingId);
      if (e) Object.assign(e, { amount, catId: draft.catId, note: draft.note.trim(), date });
    } else {
      state.expenses.push({ id: uid(), amount, catId: draft.catId, note: draft.note.trim(), date, createdAt: Date.now() });
    }
    save();
    haptic();
    const c = monthConfig(key).cats.find((x) => x.id === draft.catId);
    const over = c && (spentByCat(key)[c.id] || 0) > c.budget;
    Sheet.close();
    renderAll();
    if (over) toast(`${wasEdit ? 'Modifiée' : 'Dépense ajoutée'} · budget ${c.name} dépassé`, { icon: '⚠️', duration: 3200 });
    else toast(wasEdit ? 'Dépense modifiée ✓' : 'Dépense ajoutée ✓', { icon: '💸' });
  }

  function deleteExpense(id, rowEl) {
    const idx = state.expenses.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const [removed] = state.expenses.splice(idx, 1);
    save();
    haptic();
    Swipe.open = null;
    const finish = () => renderAll();
    if (rowEl && !reducedMotion()) {
      // Repli de la ligne avant le re-rendu
      rowEl.style.height = rowEl.offsetHeight + 'px';
      rowEl.style.transition = 'height .3s cubic-bezier(.22,1,.36,1), opacity .25s';
      requestAnimationFrame(() => { rowEl.style.height = '0px'; rowEl.style.opacity = '0'; });
      setTimeout(finish, 300);
    } else finish();
    toast('Dépense supprimée', {
      icon: '🗑️', duration: 4000,
      action: { label: 'Annuler', fn: () => { state.expenses.push(removed); save(); renderAll(); toast('Dépense restaurée ✓', { icon: '↩️' }); } },
    });
  }

  /* ---------------- Montant (salaire, épargne maman) ---------------- */
  function openAmountSheet({ title, value, onSave, hint = '' }) {
    draft = { amount: String(value || ''), catId: null, amountOnly: true };
    const html = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        <h2>${esc(title)}</h2><span class="spacer"></span>
      </div>
      <div class="amount-display num" id="amt"></div>
      <div class="amount-hint" id="amt-hint">${esc(hint)}</div>
      ${numpadHTML()}
      <button class="btn btn-primary btn-block pressable" data-action="save-amount" id="save-exp">Enregistrer</button>`;
    Sheet.open(html, { onClose: () => { draft = null; } });
    draft.onSave = onSave;
    const el = $('#amt');
    const upd = () => { const a = Number(draft.amount) || 0; el.innerHTML = `${fmtNum(a)}<small>F</small>`; el.classList.toggle('is-zero', !a); };
    draft.refresh = upd;
    upd();
  }

  /* --------------------------- Catégorie --------------------------- */
  const EMOJIS = ['🍛', '🍔', '🥖', '☕️', '🛵', '⛽️', '🛢️', '🚕', '🛍️', '👕', '💊', '📱', '💡', '🏠', '🎓', '🎁', '⚽️', '🎬', '✂️', '🧴'];
  const COLORS = ['#30d158', '#0a84ff', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff', '#ffd60a', '#ac8e68'];
  let catDraft = null;

  function openCategorySheet(id) {
    const existing = id && state.categories.find((c) => c.id === id);
    catDraft = existing ? JSON.parse(JSON.stringify(existing)) : { id: null, name: '', emoji: '🧾', color: COLORS[5], period: 'month', amount: 0 };
    if (!catDraft.quick) catDraft.quick = { label: '', amount: 0 };
    const pIdx = { day: 0, week: 1, month: 2 }[catDraft.period];

    const html = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        <h2>${existing ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2><span class="spacer"></span>
      </div>
      <div class="form-grid">
        <label class="field"><span id="cat-preview" style="font-size:22px">${esc(catDraft.emoji)}</span>
          <input id="cat-name" type="text" placeholder="Nom de la catégorie" maxlength="28" value="${esc(catDraft.name)}" autocomplete="off"></label>

        <div class="form-label">Icône</div>
        <div class="emoji-row">${EMOJIS.map((e) => `<button class="emoji-opt ${e === catDraft.emoji ? 'is-on' : ''}" data-action="cat-emoji" data-v="${e}">${e}</button>`).join('')}</div>
        <label class="field"><span class="muted" style="font-size:14px">Autre emoji</span><input id="cat-emoji" type="text" maxlength="4" placeholder="ex. 🍕" style="text-align:right"></label>

        <div class="form-label">Couleur</div>
        <div class="color-row">${COLORS.map((c) => `<button class="color-opt ${c === catDraft.color ? 'is-on' : ''}" style="--c:${c}" data-action="cat-color" data-v="${c}" aria-label="Couleur ${c}"></button>`).join('')}</div>

        <div class="form-label">Budget</div>
        <div class="segmented" id="cat-period">
          <span class="seg-thumb" style="width:calc((100% - 4px)/3);transform:translateX(${pIdx * 100}%)"></span>
          ${[['day', 'Par jour'], ['week', 'Par semaine'], ['month', 'Par mois']].map(([v, l]) => `<button class="${catDraft.period === v ? 'is-on' : ''}" data-action="cat-period" data-v="${v}">${l}</button>`).join('')}
        </div>
        <label class="field"><span class="muted" style="font-size:14px">Montant</span>
          <input id="cat-amount" class="amount-input num" type="text" inputmode="numeric" pattern="[0-9]*" value="${catDraft.amount || ''}" placeholder="0"><span class="muted">F</span></label>
        <div class="form-label" id="cat-calc"></div>

        <div class="form-label">Raccourci « ajout rapide » (optionnel)</div>
        <div class="field-row" style="margin:0">
          <label class="field" style="flex:1.2"><input id="cat-qlabel" type="text" maxlength="14" placeholder="Libellé" value="${esc(catDraft.quick.label)}"></label>
          <label class="field" style="flex:1"><input id="cat-qamount" class="amount-input num" type="text" inputmode="numeric" pattern="[0-9]*" placeholder="Montant" value="${catDraft.quick.amount || ''}"><span class="muted">F</span></label>
        </div>
        <div class="group glass" style="margin-top:4px">
          <label class="cell no-icon"><span class="cell-text"><b>Rappel après le 20</b><span>Si aucune dépense ce mois</span></span>
            <input type="checkbox" class="switch" id="cat-reminder" ${catDraft.reminder ? 'checked' : ''}></label>
        </div>
      </div>
      <div class="sheet-actions">
        <button class="btn btn-primary btn-block pressable" data-action="save-cat">Enregistrer</button>
        ${existing ? '<button class="btn btn-block pressable" style="color:var(--red)" data-action="delete-cat">Supprimer la catégorie</button>' : ''}
      </div>`;
    Sheet.open(html, { onClose: () => { catDraft = null; } });

    const digits = (v) => Number(String(v).replace(/\D/g, '')) || 0;
    $('#cat-name').addEventListener('input', (e) => { catDraft.name = e.target.value; });
    $('#cat-emoji').addEventListener('input', (e) => {
      const v = e.target.value.trim();
      if (v) { catDraft.emoji = Array.from(v)[0] + (Array.from(v)[1] === '️' ? '️' : ''); $('#cat-preview').textContent = catDraft.emoji; $$('.emoji-opt').forEach((b) => b.classList.remove('is-on')); }
    });
    $('#cat-amount').addEventListener('input', (e) => { catDraft.amount = digits(e.target.value); e.target.value = catDraft.amount ? fmtNum(catDraft.amount) : ''; updateCatCalc(); });
    $('#cat-qlabel').addEventListener('input', (e) => { catDraft.quick.label = e.target.value; });
    $('#cat-qamount').addEventListener('input', (e) => { catDraft.quick.amount = digits(e.target.value); e.target.value = catDraft.quick.amount ? fmtNum(catDraft.quick.amount) : ''; });
    $('#cat-reminder').addEventListener('change', (e) => { catDraft.reminder = e.target.checked; haptic(); });
    if (catDraft.amount) $('#cat-amount').value = fmtNum(catDraft.amount);
    if (catDraft.quick.amount) $('#cat-qamount').value = fmtNum(catDraft.quick.amount);
    updateCatCalc();
  }

  function updateCatCalc() {
    if (!catDraft) return;
    const key = monthKeyOf();
    const b = catBudget(catDraft, key);
    const t = { day: `${fmt(catDraft.amount)} × ${daysInMonth(key)} jours`, week: `${fmt(catDraft.amount)} × ${WEEKS_PER_MONTH} semaines`, month: 'Montant mensuel' }[catDraft.period];
    $('#cat-calc').innerHTML = `${t} = <b class="num" style="color:var(--text)">${fmt(b)}</b> ce mois`;
  }

  function saveCategory() {
    if (!catDraft) return;
    const name = catDraft.name.trim();
    if (!name) { $('#cat-name').focus(); toast('Donnez un nom à la catégorie', { icon: '✏️' }); return; }
    const cat = {
      id: catDraft.id || 'c' + uid(),
      name, emoji: catDraft.emoji || '🧾', color: catDraft.color, period: catDraft.period,
      amount: Number(catDraft.amount) || 0,
    };
    if (catDraft.quick && catDraft.quick.amount > 0) cat.quick = { label: (catDraft.quick.label || name).trim(), amount: catDraft.quick.amount };
    if (catDraft.reminder) cat.reminder = true;
    const idx = state.categories.findIndex((c) => c.id === cat.id);
    if (idx >= 0) state.categories[idx] = cat; else state.categories.push(cat);
    syncCurrentMonth();
    save();
    haptic();
    Sheet.close();
    renderAll();
    toast(idx >= 0 ? 'Catégorie modifiée ✓' : 'Catégorie ajoutée ✓', { icon: cat.emoji });
  }

  async function deleteCategory() {
    if (!catDraft || !catDraft.id) return;
    const id = catDraft.id;
    const n = expensesOf(monthKeyOf()).filter((e) => e.catId === id).length;
    const ok = await showAlert({
      title: `Supprimer « ${catDraft.name} » ?`,
      message: n ? `${n} dépense${n > 1 ? 's' : ''} de ce mois resteront dans l’historique.` : 'Cette action est définitive.',
      buttons: [{ label: 'Annuler', value: false }, { label: 'Supprimer', value: true, style: 'danger' }],
    });
    if (!ok) return;
    state.categories = state.categories.filter((c) => c.id !== id);
    syncCurrentMonth();
    save();
    Sheet.close();
    renderAll();
    toast('Catégorie supprimée', { icon: '🗑️' });
  }

  /* ======================================================================
     7. EXPORT / IMPORT / RÉINITIALISATION
     ====================================================================== */
  async function exportData() {
    const payload = JSON.stringify({ app: 'budget-fcfa', version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2);
    const name = `budget-${isoDate()}.json`;
    const markDone = () => {
      state.meta.lastBackup = Date.now();
      save();
      renderAll();
      toast('Sauvegarde exportée ✓', { icon: '💾' });
    };
    try {
      const file = new File([payload], name, { type: 'application/json' });
      // iOS : la feuille de partage permet « Enregistrer dans Fichiers »
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Sauvegarde Budget' });
        markDone();
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return; // l'utilisateur a annulé
    }
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    markDone();
  }

  async function importData(file) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const data = json && json.data ? json.data : json;
      if (!data || !Array.isArray(data.categories) || !Array.isArray(data.expenses)) throw new Error('format');
      const ok = await showAlert({
        title: 'Importer la sauvegarde ?',
        message: `${data.expenses.length} dépense(s) et ${data.categories.length} catégorie(s). Les données actuelles seront remplacées.`,
        buttons: [{ label: 'Annuler', value: false }, { label: 'Importer', value: true, style: 'primary' }],
      });
      if (!ok) return;
      state = normalize(data);
      ensureMonth();
      save();
      applyTheme();
      renderAll();
      toast('Données importées ✓', { icon: '📥' });
    } catch (e) {
      showAlert({ title: 'Fichier invalide', message: 'Ce fichier ne ressemble pas à une sauvegarde Budget (JSON).' });
    }
  }

  async function resetData() {
    const ok = await showAlert({
      title: 'Tout réinitialiser ?',
      message: 'Toutes les dépenses, catégories et réglages seront effacés. Pensez à exporter avant.',
      buttons: [{ label: 'Annuler', value: false }, { label: 'Effacer', value: true, style: 'danger' }],
    });
    if (!ok) return;
    const sure = await showAlert({
      title: 'Confirmer la suppression',
      message: 'Cette action est irréversible.',
      buttons: [{ label: 'Annuler', value: false }, { label: 'Tout effacer', value: true, style: 'danger' }],
    });
    if (!sure) return;
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    state = DEFAULT_STATE();
    ensureMonth();
    save();
    applyTheme();
    Object.keys(ringPrev).forEach((k) => delete ringPrev[k]);
    renderAll();
    toast('Données réinitialisées', { icon: '🧹' });
  }

  /* ======================================================================
     8. NAVIGATION, GESTES, DÉMARRAGE
     ====================================================================== */
  const TABS = ['home', 'history', 'months', 'settings'];

  function switchTab(tab) {
    if (!TABS.includes(tab)) return;
    Swipe.closeOpen();
    const same = tab === ui.tab;
    ui.tab = tab;
    $('#tabbar').style.setProperty('--tab-index', TABS.indexOf(tab));
    $$('.tab').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on)); });
    $$('.page').forEach((p) => p.classList.toggle('is-active', p.dataset.page === tab));
    const scroller = $(`#page-${tab} .scroller`);
    // Re-toucher l'onglet actif = remonter en haut (comme iOS)
    if (same) scroller.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    renderTab(tab);
    haptic();
  }

  /** Large Title : se réduit dans la barre de verre au scroll, grossit en tirant vers le bas. */
  function bindLargeTitles() {
    $$('.page').forEach((page) => {
      const scroller = $('.scroller', page);
      const wrap = $('.large-title-wrap', page);
      let ticking = false;
      const update = () => {
        ticking = false;
        const y = scroller.scrollTop;
        page.classList.toggle('is-scrolled', y > 46);
        if (y < 0) {
          wrap.style.transform = `scale(${1 + Math.min(-y / 700, 0.1)})`;
          wrap.style.opacity = '';
        } else {
          const p = clamp(y / 60, 0, 1);
          wrap.style.transform = `translate3d(0, ${y * 0.25}px, 0) scale(${1 - p * 0.06})`;
          wrap.style.opacity = String(1 - p);
        }
      };
      scroller.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    });
  }

  function applyTheme() {
    let t = state.settings.theme;
    if (t === 'auto') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    const root = document.documentElement;
    root.dataset.theme = t;
    root.classList.toggle('lite-glass', !!state.settings.liteGlass);
    root.classList.toggle('reduce-motion', !!state.settings.reduceMotion);
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = t === 'light' ? '#e8ecff' : '#0a0b24';
  }

  /** Gestion centralisée des taps (délégation). */
  function onClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (Swipe.suppressClick) { e.preventDefault(); return; }
    const a = el.dataset.action;
    switch (a) {
      case 'add': haptic(); openExpenseSheet(); break;
      case 'quick-cat': {
        const c = state.categories.find((x) => x.id === el.dataset.cat);
        openExpenseSheet({ catId: el.dataset.cat, amount: c && c.quick ? c.quick.amount : undefined });
        break;
      }
      case 'goto-history': ui.histMonth = monthKeyOf(); ui.dirty.history = true; switchTab('history'); break;
      case 'sheet-close': Sheet.close(); break;
      case 'key': pressKey(el.dataset.k); break;
      case 'pick-cat': draft.catId = el.dataset.cat; updateDraftUI(); break;
      case 'shortcut': {
        const c = state.categories.find((x) => x.id === el.dataset.cat);
        if (c) { draft.catId = c.id; draft.amount = String(c.quick.amount); haptic(); updateDraftUI(true); }
        break;
      }
      case 'save-exp': saveExpense(); break;
      case 'open-exp': {
        const row = el.closest('.exp');
        if (row.classList.contains('is-open')) { Swipe.closeOpen(); break; }
        openExpenseSheet({ editId: el.dataset.id });
        break;
      }
      case 'edit-exp': Swipe.closeOpen(); openExpenseSheet({ editId: el.dataset.id }); break;
      case 'del-exp': deleteExpense(el.dataset.id, el.closest('.exp')); break;
      case 'hist-prev': ui.histMonth = shiftMonth(ui.histMonth, -1); ui.histCat = null; renderHistory(); break;
      case 'hist-next': ui.histMonth = shiftMonth(ui.histMonth, 1); ui.histCat = null; renderHistory(); break;
      case 'hist-cat': ui.histCat = el.dataset.cat || null; renderHistory(); break;
      case 'bar-tip': {
        const tip = $('.tip', el);
        const wasHidden = tip.classList.contains('hidden');
        $$('.bar-col .tip').forEach((t) => t.classList.add('hidden'));
        if (wasHidden) tip.classList.remove('hidden');
        break;
      }
      case 'edit-salary':
        openAmountSheet({ title: 'Salaire mensuel', value: state.settings.salary, hint: 'Montant net perçu chaque mois',
          onSave: (v) => { state.settings.salary = v; } });
        break;
      case 'edit-mom':
        openAmountSheet({ title: 'Épargne maman', value: state.settings.mom, hint: 'Envoyé à maman chaque mois',
          onSave: (v) => { state.settings.mom = v; } });
        break;
      case 'save-amount': {
        if (!draft || !draft.onSave) break;
        draft.onSave(Number(draft.amount) || 0);
        syncCurrentMonth(); save(); haptic();
        Sheet.close(); renderAll();
        toast('Réglage enregistré ✓', { icon: '⚙️' });
        break;
      }
      case 'add-cat': openCategorySheet(null); break;
      case 'edit-cat': openCategorySheet(el.dataset.cat); break;
      case 'cat-emoji':
        catDraft.emoji = el.dataset.v; $('#cat-preview').textContent = el.dataset.v;
        $$('.emoji-opt').forEach((b) => b.classList.toggle('is-on', b === el));
        break;
      case 'cat-color':
        catDraft.color = el.dataset.v;
        $$('.color-opt').forEach((b) => b.classList.toggle('is-on', b === el));
        break;
      case 'cat-period': {
        catDraft.period = el.dataset.v;
        const seg = $('#cat-period');
        const idx = { day: 0, week: 1, month: 2 }[el.dataset.v];
        $('.seg-thumb', seg).style.transform = `translateX(${idx * 100}%)`;
        $$('button', seg).forEach((b) => b.classList.toggle('is-on', b === el));
        updateCatCalc();
        break;
      }
      case 'save-cat': saveCategory(); break;
      case 'delete-cat': deleteCategory(); break;
      case 'set-theme': {
        state.settings.theme = el.dataset.v; save(); applyTheme(); haptic();
        const seg = el.closest('.segmented');
        const idx = { auto: 0, dark: 1, light: 2 }[el.dataset.v];
        $('.seg-thumb', seg).style.transform = `translateX(${idx * 100}%)`;
        $$('button', seg).forEach((b) => { b.classList.toggle('is-on', b === el); b.setAttribute('aria-checked', String(b === el)); });
        break;
      }
      case 'export': exportData(); break;
      case 'import': $('#import-input').click(); break;
      case 'reset': resetData(); break;
      case 'dismiss-backup': state.meta.backupDismissed = monthKeyOf(); save(); ui.dirty.home = true; renderTab('home'); break;
      default: break;
    }
  }

  function onSettingToggle(e) {
    const input = e.target.closest('[data-setting]');
    if (!input) return;
    state.settings[input.dataset.setting] = input.checked;
    save();
    haptic();
    applyTheme();
    ui.dirty.home = true; // les rappels influencent l'accueil
  }

  /** Vérifie le changement de mois (au retour dans l'app, et à minuit). */
  let currentKey = monthKeyOf();
  function checkNewMonth() {
    const key = monthKeyOf();
    const created = ensureMonth(key);
    if (key !== currentKey) {
      if (ui.histMonth === currentKey) ui.histMonth = key;
      currentKey = key;
      renderAll();
      if (created) toast(`Nouveau mois : ${cap(monthLabel(key))} 🎉`, { icon: '📅', duration: 3500 });
    } else if (created) renderAll();
  }
  function scheduleMidnight() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    setTimeout(() => { checkNewMonth(); ui.dirty.home = true; renderTab(ui.tab); scheduleMidnight(); }, next - now);
  }

  function init() {
    injectDefs();
    applyTheme();
    ensureMonth();
    Sheet.init();
    Swipe.init();
    bindLargeTitles();

    document.addEventListener('click', onClick);
    document.addEventListener('change', onSettingToggle);
    $$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

    // Recherche de l'historique (rendu de la liste seulement → le clavier reste ouvert)
    $('#history-search').addEventListener('input', (e) => { ui.histQuery = e.target.value; renderHistoryList(); });

    $('#import-input').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importData(f);
      e.target.value = '';
    });

    // Raccourcis clavier (test sur ordinateur)
    document.addEventListener('keydown', (e) => {
      if (Sheet.isOpen && e.key === 'Escape') Sheet.close();
      if (!draft || !Sheet.isOpen || e.target.matches('input')) return;
      if (/^\d$/.test(e.key)) pressKey(e.key);
      else if (e.key === 'Backspace') pressKey('back');
      else if (e.key === 'Enter') (draft.amountOnly ? $('[data-action="save-amount"]') : $('#save-exp')).click();
    });

    // Rend :active fonctionnel sur iOS + bloque le pinch-zoom
    document.addEventListener('touchstart', () => {}, { passive: true });
    document.addEventListener('gesturestart', (e) => e.preventDefault());

    // Thème auto qui suit le système
    matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (state.settings.theme === 'auto') applyTheme(); });

    document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkNewMonth(); ui.dirty.home = true; renderTab(ui.tab); } });
    scheduleMidnight();

    renderTab('home');

    // Demande un stockage persistant (réduit le risque d'effacement par iOS)
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

    // Service worker (hors ligne)
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW', err));
      });
    }
  }

  init();
})();
