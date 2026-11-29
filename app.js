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
  const monthKeyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
  const daysInMonth = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const shiftMonth = (key, delta) => { const [y, m] = key.split('-').map(Number); return monthKeyOf(new Date(y, m - 1 + delta, 1)); };

  /* --- Périodes de paie ---------------------------------------------------
     Une « période » va du jour de paie au veille de la paie suivante.
     Clé 'YYYY-MM' = mois où la paie est reçue. Jour de paie 1 = mois civil.
     Ex. paie le 20 : '2026-11' = du 20 novembre au 19 décembre. */
  const payDay = () => clamp(Math.round(Number(state.settings.payDay) || 1), 1, 28);
  const DAY_MS = 864e5;
  /** Clé de la période contenant la date. */
  function keyOfDay(d) {
    const m = d.getDate() < payDay() ? new Date(d.getFullYear(), d.getMonth() - 1, 1) : d;
    return monthKeyOf(m);
  }
  const keyOfDate = (iso) => keyOfDay(parseISO(iso));
  const curKey = () => keyOfDay(new Date());
  const periodStart = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, payDay()); };
  /** Date de la paie suivante (fin exclusive de la période). */
  const periodEnd = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m, payDay()); };
  const periodDays = (key) => Math.round((periodEnd(key) - periodStart(key)) / DAY_MS);
  /** Index du jour dans la période (0 = jour de paie). */
  const dayIndex = (key, d = new Date()) => Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - periodStart(key)) / DAY_MS);
  /** Nombre de jours d'une plage [from, to[ ; weekdays = lundi→vendredi seulement. */
  function countDays(from, to, weekdays, skip) {
    let n = 0;
    for (let d = new Date(from); d < to; d.setDate(d.getDate() + 1)) {
      const w = d.getDay();
      if (weekdays && (w === 0 || w === 6)) continue;
      if (skip && skip.has(isoDate(d))) continue;
      n++;
    }
    return n;
  }

  const fmtMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
  const fmtMonthShort = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
  const fmtMonthOnly = new Intl.DateTimeFormat('fr-FR', { month: 'long' });
  const fmtDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtDayShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
  const fmtTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const fmtFull = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

  /** Libellé d'une période : « novembre 2026 », ou « 20 nov. → 19 déc. » si la paie n'est pas le 1er. */
  function monthLabel(key) {
    if (payDay() === 1) return fmtMonth.format(parseISO(key + '-01'));
    const end = new Date(periodEnd(key) - DAY_MS);
    return `${fmtDayShort.format(periodStart(key))} → ${fmtDayShort.format(end)}`;
  }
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

  /* Catégories proposées dans l'assistant de configuration.
     `suggest` = montant proposé quand on active la catégorie. */
  const CATEGORY_SUGGESTIONS = [
    { id: 'food', name: 'Nourriture (midi)', emoji: '🍛', color: '#30d158', period: 'day', suggest: 1000, quickLabel: 'Midi' },
    { id: 'moto', name: 'Moto (carburant)', emoji: '🛵', color: '#0a84ff', period: 'week', suggest: 2000, quickLabel: 'Essence' },
    { id: 'oil', name: 'Vidange', emoji: '🛢️', color: '#ff9f0a', period: 'month', suggest: 4000, quickLabel: 'Vidange', reminder: true },
    { id: 'perso', name: 'Besoins perso', emoji: '🛍️', color: '#bf5af2', period: 'month', suggest: 10000 },
    { id: 'transport', name: 'Transport', emoji: '🚕', color: '#ffd60a', period: 'month', suggest: 5000 },
    { id: 'rent', name: 'Loyer', emoji: '🏠', color: '#ac8e68', period: 'month', suggest: 25000 },
    { id: 'bills', name: 'Eau & électricité', emoji: '💡', color: '#64d2ff', period: 'month', suggest: 7000 },
    { id: 'phone', name: 'Crédit & internet', emoji: '📱', color: '#5e5ce6', period: 'month', suggest: 3000 },
    { id: 'health', name: 'Santé', emoji: '💊', color: '#ff375f', period: 'month', suggest: 3000 },
    { id: 'fun', name: 'Sorties', emoji: '🎉', color: '#ff9f0a', period: 'month', suggest: 5000 },
    { id: 'misc', name: 'Divers', emoji: '📦', color: '#8e8e93', period: 'none', suggest: 0 },
  ];

  /** Configuration d'exemple (bouton « Utiliser l'exemple » de l'assistant). */
  const EXAMPLE_CATEGORIES = () => [
    { id: 'food', name: 'Nourriture (midi)', emoji: '🍛', color: '#30d158', period: 'day', amount: 1000, quick: { label: 'Midi', amount: 1000 } },
    { id: 'moto', name: 'Moto (carburant)', emoji: '🛵', color: '#0a84ff', period: 'week', amount: 2000, quick: { label: 'Essence', amount: 2000 } },
    { id: 'oil', name: 'Vidange', emoji: '🛢️', color: '#ff9f0a', period: 'month', amount: 4000, quick: { label: 'Vidange', amount: 4000 }, reminder: true },
    { id: 'perso', name: 'Besoins perso', emoji: '🛍️', color: '#bf5af2', period: 'month', amount: 10000 },
    { id: 'misc', name: 'Divers', emoji: '📦', color: '#8e8e93', period: 'none', amount: 0 },
  ];
  const EXAMPLE_ALLOCATIONS = () => [{ id: 'mom', name: 'Maman', emoji: '💝', amount: 50000 }];

  const DEFAULT_STATE = () => ({
    version: 2,
    settings: {
      setupDone: false,       // false → l'assistant de configuration s'ouvre
      payDay: 1,              // jour de paie (1 = mois civil ; 20 = du 20 au 19)
      salary: 0,              // salaire mensuel par défaut
      allocations: [],        // mises de côté fixes : [{ id, name, emoji, amount }] (ex. Maman)
      theme: 'auto',          // auto | dark | light
      liteGlass: false,
      reduceMotion: false,
      haptics: true,
      oilReminder: true,
      backupReminder: true,
    },
    categories: [],
    // Mouvements : dépenses { id, amount, catId, note, date, createdAt }
    // et revenus en plus { id, kind: 'income', amount, note, date, createdAt }
    expenses: [],
    months: {},               // 'YYYY-MM' → instantané de la config du mois (mois passés)
    monthOverrides: {},       // 'YYYY-MM' → { salary, alloc: { id: montant } } (valeurs propres à un mois)
    // Prévision « jusqu'à la paie » : solde compté, jours off, ajustements
    forecast: { balance: null, balanceAt: 0, balanceDate: '', daysOff: [], adj: {}, adjFor: '', include: {} },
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

  /** Ancien format (v1) : un seul champ « mom » → liste de mises de côté. */
  const momToAllocations = (mom) => (mom > 0 ? [{ id: 'mom', name: 'Maman', emoji: '💝', amount: Number(mom) }] : []);

  /** Complète un état partiel (anciennes versions, import) avec les valeurs par défaut. */
  function normalize(data) {
    const d = DEFAULT_STATE();
    const s = data && typeof data === 'object' ? data : {};
    const old = s.settings || {};
    const settings = { ...d.settings, ...old };
    // Une sauvegarde existante = configuration déjà faite
    if (old.setupDone === undefined) settings.setupDone = !!s.settings;
    // v1 → v2 : « mom » devient une mise de côté (50 000 F était la valeur par défaut en v1)
    if (!Array.isArray(old.allocations)) settings.allocations = s.settings ? momToAllocations(old.mom ?? 50000) : [];
    if (old.salary === undefined && s.settings) settings.salary = 150000;
    delete settings.mom;
    const months = s.months && typeof s.months === 'object' ? s.months : {};
    for (const m of Object.values(months)) {
      if (m && !Array.isArray(m.allocations)) { m.allocations = momToAllocations(m.mom); delete m.mom; }
    }
    return {
      version: 2,
      settings,
      categories: Array.isArray(s.categories) ? s.categories : (s.settings ? EXAMPLE_CATEGORIES() : []),
      expenses: Array.isArray(s.expenses) ? s.expenses.filter((e) => e && e.id && e.date && Number(e.amount) > 0) : [],
      months,
      monthOverrides: s.monthOverrides && typeof s.monthOverrides === 'object' ? s.monthOverrides : {},
      forecast: { ...d.forecast, ...(s.forecast && typeof s.forecast === 'object' ? s.forecast : {}) },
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

  /** Nombre de jours budgétés d'une catégorie journalière sur une période
      (tous les jours, ou lundi→vendredi si `days: 'weekdays'`). */
  const dayCount = (cat, key) => (cat.days === 'weekdays'
    ? countDays(periodStart(key), periodEnd(key), true) : periodDays(key));

  /** Budget mensuel d'une catégorie pour un mois donné (0 = « sans budget »). */
  function catBudget(cat, key) {
    const a = Number(cat.amount) || 0;
    if (cat.period === 'none') return 0;
    if (cat.period === 'day') return a * dayCount(cat, key);
    if (cat.period === 'week') return a * WEEKS_PER_MONTH;
    return a;
  }

  /** Construit l'instantané de configuration d'un mois à partir des réglages actuels. */
  function buildMonthConfig(key) {
    return {
      salary: Number(state.settings.salary) || 0,
      allocations: state.settings.allocations.map((a) => ({ ...a, amount: Number(a.amount) || 0 })),
      cats: state.categories.map((c) => ({ ...c, budget: catBudget(c, key) })),
      createdAt: Date.now(),
    };
  }

  const isIncome = (e) => e.kind === 'income';
  const expensesOf = (key) => state.expenses.filter((e) => !isIncome(e) && keyOfDate(e.date) === key);
  const incomesOf = (key) => state.expenses.filter((e) => isIncome(e) && keyOfDate(e.date) === key);
  const sum = (arr) => arr.reduce((s, e) => s + (Number(e.amount) || 0), 0);

  /** Config d'un mois : base (réglages pour le mois courant, instantané pour les
      mois passés) + valeurs propres au mois (salaire, mises de côté) + revenus en plus. */
  function monthConfig(key) {
    const base = key === curKey() ? buildMonthConfig(key) : (state.months[key] || buildMonthConfig(key));
    const ov = state.monthOverrides[key] || {};
    const allocations = (base.allocations || []).map((a) => ({
      ...a, amount: ov.alloc && ov.alloc[a.id] != null ? Number(ov.alloc[a.id]) : a.amount,
    }));
    const salary = ov.salary != null ? Number(ov.salary) : base.salary;
    const extra = sum(incomesOf(key));
    return { ...base, salary, allocations, extra, income: salary + extra, custom: !!(ov.salary != null || ov.alloc) };
  }

  /** Crée automatiquement le mois courant (le 1er) avec la même config. Renvoie true si nouveau. */
  function ensureMonth(key = curKey()) {
    if (state.months[key]) return false;
    state.months[key] = buildMonthConfig(key);
    save();
    return true;
  }

  /** Après une modification des réglages : resynchronise l'instantané du mois courant. */
  function syncCurrentMonth() {
    const key = curKey();
    state.months[key] = buildMonthConfig(key);
  }

  const totalBudget = (conf) => conf.cats.reduce((s, c) => s + c.budget, 0);
  const allocTotal = (conf) => conf.allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0);
  /** Banque prévue = revenus − mises de côté − budgets */
  const bankOf = (conf) => conf.income - allocTotal(conf) - totalBudget(conf);

  function spentByCat(key) {
    const map = {};
    for (const e of expensesOf(key)) map[e.catId] = (map[e.catId] || 0) + Number(e.amount);
    return map;
  }

  /** Dépenses d'un mois réparties : dans un budget / hors budget (catégories libres ou supprimées). */
  function spendSplit(key, conf = monthConfig(key)) {
    const map = spentByCat(key);
    let inBudget = 0, outBudget = 0, over = 0;
    for (const [id, v] of Object.entries(map)) {
      const c = conf.cats.find((x) => x.id === id);
      if (c && c.budget > 0) { inBudget += v; over += Math.max(0, v - c.budget); } else outBudget += v;
    }
    return { map, inBudget, outBudget, over, total: inBudget + outBudget };
  }

  /** Ce qui reste pour la banque : prévu pour le mois en cours (budgets non
      dépensés réservés), réel pour les mois terminés. */
  function bankActual(key, conf = monthConfig(key)) {
    const sp = spendSplit(key, conf);
    if (key === curKey()) return bankOf(conf) - sp.outBudget - sp.over;
    return conf.income - allocTotal(conf) - sp.total;
  }

  /** Retrouve une catégorie : config du mois → réglages → n'importe quel ancien mois. */
  function findCat(id, key) {
    const conf = key ? monthConfig(key) : null;
    let c = conf && conf.cats.find((x) => x.id === id);
    if (!c) c = state.categories.find((x) => x.id === id);
    if (!c) for (const m of Object.values(state.months)) { c = (m.cats || []).find((x) => x.id === id); if (c) break; }
    return c || { id, name: 'Catégorie supprimée', emoji: '❔', color: '#8e8e93', period: 'none', amount: 0 };
  }

  /** Liste des mois connus (du premier mois utilisé au mois courant). */
  function knownMonths() {
    const cur = curKey();
    let first = cur;
    for (const k of Object.keys(state.months)) if (k < first) first = k;
    for (const e of state.expenses) { const k = keyOfDate(e.date); if (k < first) first = k; }
    const out = [];
    for (let k = first; k <= cur; k = shiftMonth(k, 1)) out.push(k);
    return out;
  }

  /** Épargne cumulée : mises de côté + banque, pour tous les mois depuis le début. */
  function savingsTotal() {
    let alloc = 0, bank = 0;
    for (const k of knownMonths()) {
      const conf = monthConfig(k);
      alloc += allocTotal(conf);
      bank += Math.max(0, bankActual(k, conf));
    }
    return { alloc, bank, total: alloc + bank };
  }

  /** Statut d'un ratio dépensé/budget : ok < 80 % ≤ warn ≤ 100 % < over */
  const statusOf = (ratio) => (ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok');

  /** Début de la semaine (lundi) contenant la date, borné au début du mois. */
  function weekRange(d = new Date()) {
    const start = new Date(d);
    const dow = (start.getDay() + 6) % 7; // lundi = 0
    start.setDate(start.getDate() - dow);
    const monthStart = periodStart(keyOfDay(d)); // bornée au début de la période de paie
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
    const key = keyOfDate(e.date);
    const inc = isIncome(e);
    const c = inc ? { name: e.note || 'Revenu en plus', emoji: '💰', color: '#30d158' } : findCat(e.catId, key);
    const note = inc ? 'Revenu en plus' : e.note;
    const sub = showDay
      ? dayLabel(e.date) + (note ? ' · ' + note : '')
      : (note || (e.createdAt ? fmtTime.format(new Date(e.createdAt)) : ''));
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
        <div class="exp-amount num ${inc ? 'pos' : ''}">${inc ? '+' : '−'}${fmt(e.amount)}</div>
      </div>
    </div>`;
  }

  /** Petit compteur − valeur + (data-action="<name>" data-d="±1"). */
  const stepperHTML = (name, value, extra = '') => `<span class="stepper">
      <button class="pressable" data-action="${name}" ${extra} data-d="-1" aria-label="Moins">−</button>
      <b class="num">${value}</b>
      <button class="pressable" data-action="${name}" ${extra} data-d="1" aria-label="Plus">＋</button></span>`;

  const chevron = '<svg class="chev" viewBox="0 0 8 14"><path d="M1 1l6 6-6 6"/></svg>';
  const closeIcon = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /* ======================================================================
     5. ÉCRANS
     ====================================================================== */
  const ui = {
    tab: 'home',
    histMonth: curKey(),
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
    const key = curKey();
    const now = new Date();
    const conf = monthConfig(key);
    const budget = totalBudget(conf);
    const sp = spendSplit(key, conf);
    const spentMap = sp.map;
    const spent = sp.inBudget;            // dépenses comptées dans les budgets
    const left = budget - spent;
    const ratio = budget ? spent / budget : 0;
    const dim = periodDays(key);
    const daysLeft = dim - dayIndex(key);
    const bank = bankActual(key, conf);

    $('#home-date').textContent = fmtDay.format(now) + (payDay() > 1 ? ` · paie le ${fmtDayShort.format(periodEnd(key))}` : '');
    $('#home-title').textContent = cap(fmtMonthOnly.format(periodStart(key)));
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
      ${sp.outBudget > 0 ? `<div class="hero-sub" style="font-size:13px;margin-top:2px">+ <b class="num">${fmt(sp.outBudget)}</b> de dépenses hors budget (pris sur la banque)</div>` : ''}
      <div class="hero-bar ${st === 'ok' ? '' : st}" role="progressbar" aria-valuenow="${Math.round(ratio * 100)}" aria-valuemin="0" aria-valuemax="100"><i style="--p:${clamp(ratio, 0, 1)}"></i></div>
      <div class="stats">
        <div class="stat"><b class="num">${fmt(spent)}</b><span>Dépensé</span></div>
        <div class="stat"><b class="num">${fmt(budget)}</b><span>Budget</span></div>
        <div class="stat"><b class="num">${Math.round(ratio * 100)} %</b><span>Utilisé</span></div>
      </div>
    </section>`;

    /* --- Prévision jusqu'à la paie --- */
    html += forecastCardHTML(R);

    /* --- Bannières --- */
    const banners = [];
    const overCats = conf.cats.filter((c) => c.budget > 0 && (spentMap[c.id] || 0) > c.budget);
    if (overCats.length) {
      const c0 = overCats[0];
      banners.push(`<div class="banner glass danger reveal" ${R()} role="alert">
        <div class="banner-icon">${overCats.length > 1 ? '⚠️' : esc(c0.emoji)}</div>
        <div class="banner-text"><b>${overCats.length > 1 ? `${overCats.length} budgets dépassés` : `${esc(c0.name)} : budget dépassé`}</b>
          <span>${overCats.map((c) => `${esc(overCats.length > 1 ? c.emoji + ' ' : '')}+${fmt(spentMap[c.id] - c.budget)}`).join(' · ')}${overCats.length === 1 ? ` au-delà de ${fmt(c0.budget)}` : ''}</span></div>
      </div>`);
    }
    const oil = reminderCat();
    if (state.settings.oilReminder && oil && dayIndex(key) >= dim - 10 && !(spentMap[oil.id] > 0)) {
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
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const kitty = daily * countDays(periodStart(key), tomorrow, dc.days === 'weekdays') - (spentMap[dc.id] || 0);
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

    /* --- Répartition des revenus (touchez pour modifier les montants du mois) --- */
    const allocSum = allocTotal(conf);
    const leftShown = conf.cats.reduce((t, c) => t + Math.max(0, c.budget - (spentMap[c.id] || 0)), 0);
    const allocLabel = conf.allocations.length === 1 ? conf.allocations[0].name : 'Mises de côté';
    const parts = [
      { label: allocLabel, v: allocSum, c: 'var(--c-mom)' },
      { label: 'Banque', v: Math.max(0, bank), c: 'var(--c-bank)' },
      { label: 'Dépensé', v: sp.total, c: 'var(--c-spent)' },
      { label: 'Restant', v: leftShown, c: 'var(--c-left)' },
    ];
    const totalParts = parts.reduce((t, p) => t + p.v, 0) || 1;
    html += `<section class="card glass reveal pressable" ${R()} data-action="edit-month" data-key="${key}" role="button" aria-label="Modifier les montants de ce mois">
      <div class="row"><div class="card-label">Revenus ${payDay() > 1 ? 'de la paie' : 'de ' + esc(fmtMonthOnly.format(now))}${conf.custom ? ' · modifiés' : ''}</div>
        <div class="card-label num">${fmt(conf.income)} <span class="edit-hint">Modifier</span></div></div>
      ${conf.extra > 0 ? `<div class="hero-sub" style="font-size:12px;margin-top:2px">Salaire ${fmt(conf.salary)} + revenus en plus ${fmt(conf.extra)}</div>` : ''}
      <div class="seg-bar" role="img" aria-label="${parts.map((p) => `${esc(p.label)} ${fmt(p.v)}`).join(', ')}">
        ${parts.filter((p) => p.v > 0).map((p, j) => `<i style="--f:${p.v};background:${p.c};animation-delay:${j * 60}ms"></i>`).join('')}
      </div>
      <div class="legend">
        ${parts.map((p) => `<div class="legend-item"><span class="dot" style="background:${p.c}"></span><div><b class="num">${fmt(p.v)}</b><span>${esc(p.label)} · ${Math.round((p.v / totalParts) * 100)} %</span></div></div>`).join('')}
      </div>
      ${conf.allocations.length > 1 ? `<div class="hero-sub" style="font-size:12px;margin-top:10px">${conf.allocations.map((x) => `${esc(x.emoji)} ${esc(x.name)} <b class="num">${fmt(x.amount)}</b>`).join(' · ')}</div>` : ''}
    </section>`;

    /* --- Catégories --- */
    html += `<h2 class="section-title reveal" ${R()}>Catégories</h2><div class="cat-grid">`;
    const wk = weekRange(now);
    for (const c of conf.cats) {
      const s = spentMap[c.id] || 0;
      const free = !(c.budget > 0);   // catégorie libre, sans budget
      const r = free ? 0 : s / c.budget;
      const cst = statusOf(r);
      const rest = c.budget - s;
      let extra = '';
      if (c.period === 'week') {
        const w = sum(state.expenses.filter((e) => e.catId === c.id && e.date >= wk.from && e.date <= wk.to));
        extra = `<div class="cat-nums">Semaine : <b class="num">${fmtNum(w)}</b> / ${fmt(c.amount)}</div>`;
      } else if (c.period === 'day') {
        extra = `<div class="cat-nums">${fmt(c.amount)} / jour × ${dayCount(c, key)}${c.days === 'weekdays' ? ' (lun–ven)' : ''}</div>`;
      }
      html += `<button class="cat-card glass pressable reveal ${cst === 'over' ? 'is-over' : ''}" ${R()} data-action="quick-cat" data-cat="${esc(c.id)}" aria-label="${esc(c.name)} : ${fmt(s)} sur ${fmt(c.budget)}">
        <div class="cat-card-top">
          <div class="ring-wrap">${ringSVG('cat-' + c.id, r)}<div class="ring-emoji">${esc(c.emoji)}</div></div>
          ${free ? '<span class="cat-pct">Libre</span>' : `<span class="cat-pct num ${cst}">${cst === 'over' ? '⚠︎ ' : ''}${Math.round(r * 100)} %</span>`}
        </div>
        <div>
          <div class="cat-name">${esc(c.name)}</div>
          <div class="cat-nums">${free ? `<b class="num">${fmt(s)}</b> dépensés` : `<b class="num">${fmtNum(s)}</b> / ${fmt(c.budget)}`}</div>
          ${extra}
        </div>
        <div class="cat-left num ${free ? 'muted' : rest < 0 ? 'neg' : 'pos'}">${free ? 'Sans budget' : rest < 0 ? 'Dépassé de ' + fmt(-rest) : 'Reste ' + fmt(rest)}</div>
      </button>`;
    }
    html += `<button class="cat-card cat-add glass pressable reveal" ${R()} data-action="add-cat" aria-label="Ajouter une catégorie">
        <span class="cat-add-plus">＋</span><span class="cat-name">Nouvelle catégorie</span>
        <span class="cat-nums">Loyer, santé, sorties…</span>
      </button>`;
    html += '</div>';

    /* --- Épargne cumulée --- */
    const sv = savingsTotal();
    html += `<section class="card glass reveal" ${R()}>
      <div class="savings">
        <div>
          <div class="card-label">Total épargné (tous les mois)</div>
          <div class="big">${countHTML('home-savings', sv.total)}<small style="font-size:18px;opacity:.7"> F</small></div>
          <div class="hero-sub" style="font-size:13px">${esc(allocLabel)} <b class="num">${fmt(sv.alloc)}</b> · Banque <b class="num">${fmt(sv.bank)}</b></div>
        </div>
        <div class="savings-icon">🏦</div>
      </div>
    </section>`;

    /* --- Dernières dépenses --- */
    const recent = [...state.expenses].sort(byDateDesc).slice(0, 5);
    html += `<div class="section-title reveal" ${R()}><span>Derniers mouvements</span>${recent.length ? '<button class="link" data-action="goto-history">Tout voir</button>' : ''}</div>`;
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
    $('[data-action="hist-next"]').disabled = key >= curKey();

    // Filtres par catégorie (catégories du mois + catégories utilisées)
    const conf = monthConfig(key);
    const usedIds = new Set(expensesOf(key).map((e) => e.catId));
    const cats = [...conf.cats];
    usedIds.forEach((id) => { if (!cats.find((c) => c.id === id)) cats.push(findCat(id, key)); });
    $('#history-filters').innerHTML =
      `<button class="chip ${!ui.histCat ? 'is-on' : ''}" data-action="hist-cat" data-cat="">Toutes</button>` +
      cats.map((c) => `<button class="chip ${ui.histCat === c.id ? 'is-on' : ''}" style="--c:${esc(c.color)}" data-action="hist-cat" data-cat="${esc(c.id)}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('') +
      (incomesOf(key).length ? `<button class="chip ${ui.histCat === '__income' ? 'is-on' : ''}" style="--c:#30d158" data-action="hist-cat" data-cat="__income">💰 Revenus</button>` : '');

    renderHistoryList();
  }

  function renderHistoryList() {
    const key = ui.histMonth;
    const q = ui.histQuery.trim().toLowerCase();
    let list = state.expenses.filter((e) => keyOfDate(e.date) === key);
    if (ui.histCat === '__income') list = list.filter(isIncome);
    else if (ui.histCat) list = list.filter((e) => e.catId === ui.histCat);
    if (q) {
      list = list.filter((e) => {
        const c = isIncome(e) ? { name: 'revenu' } : findCat(e.catId, key);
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
    const outs = list.filter((e) => !isIncome(e)), ins = list.filter(isIncome);
    let html = `<div class="row" style="padding:2px 6px 6px"><span class="muted" style="font-size:13px">${list.length} mouvement${list.length > 1 ? 's' : ''}</span>
      <b class="num" style="font-size:15px">${outs.length ? '−' + fmt(sum(outs)) : ''}${ins.length ? ` <span class="pos">+${fmt(sum(ins))}</span>` : ''}</b></div>`;
    for (const [date, items] of groups) {
      const dayOut = sum(items.filter((e) => !isIncome(e)));
      html += `<div class="day-group">
        <div class="day-head glass"><span>${esc(dayLabel(date))}</span><span class="num">${dayOut ? fmt(dayOut) : ''}</span></div>
        <div class="list glass">${items.map((e) => expenseRow(e)).join('')}</div>
      </div>`;
    }
    root.innerHTML = html;
  }

  /* ------------------------------- MOIS ------------------------------- */
  function renderMonths() {
    const months = knownMonths();
    const cur = curKey();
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
      const saved = allocTotal(conf) + Math.max(0, bankActual(k, conf));
      const isCur = k === cur;
      const unspent = budget - spent;
      const spentMap = spentByCat(k);

      // Sparkline : dépenses cumulées jour par jour
      const dim = periodDays(k);
      const daysShown = isCur ? dayIndex(k) + 1 : dim;
      const perDay = new Array(dim).fill(0);
      exps.forEach((e) => { perDay[clamp(dayIndex(k, parseISO(e.date)), 0, dim - 1)] += Number(e.amount); });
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
            if (!(c.budget > 0)) {
              return s ? `<div class="mini-cat"><span>${esc(c.emoji)}</span><span style="font-size:12px">${esc(c.name)} · sans budget</span><span class="num">${fmtNum(s)}</span></div>` : '';
            }
            const r = s / c.budget;
            return `<div class="mini-cat"><span style="color:inherit">${esc(c.emoji)}</span>
              <div class="mini-track"><i style="--p:${clamp(r, 0, 1)};background:${r > 1 ? 'var(--red)' : esc(c.color)}"></i></div>
              <span class="num">${fmtNum(s)} / ${fmtNum(c.budget)}</span></div>`;
          }).join('')}
        </div>
        ${!isCur ? `<div class="hero-sub" style="font-size:13px">${unspent >= 0 ? `Non dépensé : <b class="num pos">+${fmt(unspent)}</b>` : `Dépassement : <b class="num neg">${fmt(unspent)}</b>`}</div>` : ''}
        <button class="month-edit pressable" data-action="edit-month" data-key="${k}">
          <span>Revenus <b class="num">${fmt(conf.income)}</b> · ${esc(conf.allocations.map((a) => a.name).join(', ') || 'aucune mise de côté')}</span>
          <span class="edit-hint">Modifier</span></button>
      </section>`;
    }
    root.innerHTML = html;
    markRendered(root);
    afterRender(root);
  }

  /* ----------------------------- RÉGLAGES ----------------------------- */
  function renderSettings() {
    const s = state.settings;
    const key = curKey();
    const conf = monthConfig(key);
    const budget = totalBudget(conf);
    const bank = bankOf(conf);
    const periodTxt = { day: '/ jour', week: '/ semaine', month: '/ mois', none: '· sans budget' };
    const themeIdx = { auto: 0, dark: 1, light: 2 }[s.theme] ?? 0;

    const icon = (bg, inner) => `<span class="cell-icon" style="background:${bg}">${inner}</span>`;
    const toggle = (id, label, sub, bg, emoji) => `<label class="cell">
        ${icon(bg, emoji)}
        <span class="cell-text"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</span>
        <input type="checkbox" class="switch" data-setting="${id}" ${s[id] ? 'checked' : ''} aria-label="${label}">
      </label>`;

    const html = `
      <div class="group-title">Ce mois-ci</div>
      <div class="group glass">
        <button class="cell" data-action="edit-month" data-key="${key}">${icon('linear-gradient(145deg,#ff9f0a,#ff6a00)', '🗓️')}
          <span class="cell-text"><b>Montants ${payDay() > 1 ? 'de cette paie' : 'de ' + esc(fmtMonthOnly.format(new Date()))}</b><span>${conf.custom ? 'Personnalisés pour ce mois' : 'Salaire, mises de côté de ce mois'}</span></span>
          <span class="cell-value num">${fmt(conf.income)}</span>${chevron}</button>
        <div class="cell computed">${icon('linear-gradient(145deg,#4f8ef5,#2f5fd6)', '🏦')}
          <span class="cell-text"><b>Banque</b><span>Calcul automatique</span></span><span class="cell-value num ${bank < 0 ? 'neg' : ''}">${fmt(bank)}</span></div>
      </div>
      <div class="group-foot">Banque = revenus − mises de côté − budgets = ${fmt(conf.income)} − ${fmt(allocTotal(conf))} − ${fmt(budget)}${bank < 0 ? ' ⚠️ Les budgets dépassent l’argent disponible.' : ''}</div>

      <div class="group-title">Revenus par défaut</div>
      <div class="group glass">
        <button class="cell" data-action="edit-salary">${icon('linear-gradient(145deg,#30d158,#0a9e3f)', '💰')}
          <span class="cell-text"><b>Salaire mensuel</b><span>Utilisé pour chaque nouveau mois</span></span><span class="cell-value num">${fmt(s.salary)}</span>${chevron}</button>
        <div class="cell">${icon('linear-gradient(145deg,#64d2ff,#0a84ff)', '📅')}
          <span class="cell-text"><b>Jour de paie</b><span>${payDay() === 1 ? 'Mois du 1er au 31' : `Période du ${payDay()} au ${payDay() - 1}`}</span></span>
          ${stepperHTML('payday', payDay())}</div>
      </div>
      <div class="group-foot">Les budgets et l’historique suivent ta paie : chaque période va du jour de paie à la veille de la paie suivante.</div>

      <div class="group-title">Mises de côté chaque mois</div>
      <div class="group glass">
        ${s.allocations.map((a) => `<button class="cell" data-action="edit-alloc" data-id="${esc(a.id)}">
          ${icon('linear-gradient(145deg,#ff6fa8,#e0306f)', esc(a.emoji || '💝'))}
          <span class="cell-text"><b>${esc(a.name)}</b></span><span class="cell-value num">${fmt(a.amount)}</span>${chevron}</button>`).join('')}
        <button class="cell accent" data-action="add-alloc">${icon('var(--accent)', '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>')}
          <span class="cell-text"><b>Ajouter une mise de côté</b><span>Maman, famille, tontine, projet…</span></span></button>
      </div>

      <div class="group-title">Catégories et budgets</div>
      <div class="group glass">
        ${conf.cats.map((c) => `<button class="cell" data-action="edit-cat" data-cat="${esc(c.id)}">
          ${icon(`color-mix(in srgb, ${esc(c.color)} 75%, black)`, esc(c.emoji))}
          <span class="cell-text"><b>${esc(c.name)}</b><span class="num">${c.period === 'none' ? 'Libre, sans budget' : `${fmt(c.amount)} ${periodTxt[c.period] || ''}${c.period !== 'month' ? ' · ' + fmt(c.budget) + ' ce mois' : ''}`}</span></span>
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
        <button class="cell" data-action="setup">${icon('linear-gradient(145deg,#5e5ce6,#bf5af2)', '🪄')}
          <span class="cell-text"><b>Assistant de configuration</b><span>Tout reconfigurer pas à pas (dépenses conservées)</span></span>${chevron}</button>
        <button class="cell" data-action="import">${icon('linear-gradient(145deg,#64d2ff,#0a84ff)', '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>')}
          <span class="cell-text"><b>Importer (JSON)</b></span>${chevron}</button>
      </div>
      <div class="group-foot">${state.meta.lastBackup ? `Dernière sauvegarde : ${fmtFull.format(new Date(state.meta.lastBackup))}.` : 'Aucune sauvegarde pour l’instant.'} Les données sont stockées uniquement sur cet iPhone.</div>

      <div class="group glass" style="margin-top:14px">
        <button class="cell destructive no-icon" data-action="reset"><span class="cell-text" style="text-align:center"><b>Réinitialiser toutes les données</b></span></button>
      </div>
      <div class="group-foot" style="text-align:center;padding-top:18px">Budget FCFA · v3.0<br>${state.expenses.length} dépense${state.expenses.length > 1 ? 's' : ''} enregistrée${state.expenses.length > 1 ? 's' : ''}</div>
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

  /** Sheet d'ajout : mode « Dépense » ou « Revenu en plus ».
      `restore` = brouillon à reprendre (retour après création d'une catégorie). */
  function openExpenseSheet({ catId, amount, editId, income = false, restore } = {}) {
    const existing = editId && state.expenses.find((e) => e.id === editId);
    const cats = state.categories;
    if (restore) draft = restore;
    else if (existing) {
      draft = { amount: String(existing.amount), catId: existing.catId, note: existing.note || '', date: existing.date,
        editingId: existing.id, income: isIncome(existing) };
    } else {
      draft = { amount: amount ? String(amount) : '', catId: catId || (cats[0] && cats[0].id), note: '', date: isoDate(), editingId: null, income };
    }

    const quick = cats.filter((c) => c.quick && c.quick.amount);
    const allCats = [...cats];
    if (draft.catId && !cats.find((c) => c.id === draft.catId)) allCats.push(findCat(draft.catId, keyOfDate(draft.date)));
    const editing = !!draft.editingId;

    const html = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        ${editing ? `<h2>${draft.income ? 'Modifier le revenu' : 'Modifier la dépense'}</h2>` : `
        <div class="segmented mode-switch" id="exp-mode" role="radiogroup" aria-label="Type">
          <span class="seg-thumb" style="width:calc((100% - 4px)/2);transform:translateX(${draft.income ? 100 : 0}%)"></span>
          <button role="radio" data-action="exp-mode" data-v="out" class="${draft.income ? '' : 'is-on'}">Dépense</button>
          <button role="radio" data-action="exp-mode" data-v="in" class="${draft.income ? 'is-on' : ''}">Revenu en plus</button>
        </div>`}
        <span class="spacer"></span>
      </div>
      <div id="exp-form" class="${draft.income ? 'is-income' : ''}">
        <div class="amount-display num" id="amt"></div>
        <div class="amount-hint" id="amt-hint"></div>
        ${quick.length ? `<div class="shortcuts exp-only">${quick.map((c) => `<button class="chip pressable" style="--c:${esc(c.color)}" data-action="shortcut" data-cat="${esc(c.id)}">${esc(c.quick.label || c.name)} <span class="num muted">${fmt(c.quick.amount)}</span></button>`).join('')}</div>` : ''}
        <div class="chips-scroll cat-pills exp-only" id="cat-pills">
          ${allCats.map((c) => `<button class="chip" style="--c:${esc(c.color)}" data-action="pick-cat" data-cat="${esc(c.id)}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('')}
          <button class="chip chip-new" data-action="new-cat-inline">＋ Nouvelle catégorie</button>
        </div>
        <div class="field-row">
          <label class="field note"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>
            <input id="exp-note" type="text" placeholder="${draft.income ? 'Source (prime, cadeau…)' : 'Note (optionnel)'}" maxlength="60" value="${esc(draft.note)}" enterkeyhint="done" autocomplete="off"></label>
          <label class="field date"><input id="exp-date" type="date" value="${esc(draft.date)}" max="${isoDate()}" aria-label="Date"></label>
        </div>
        ${numpadHTML()}
        <button class="btn btn-primary btn-block pressable" data-action="save-exp" id="save-exp">${editing ? 'Enregistrer' : 'Ajouter'}</button>
      </div>
    `;
    Sheet.open(html, { onClose: () => { draft = null; } });
    $('#exp-note').addEventListener('input', (e) => { draft.note = e.target.value; });
    $('#exp-note').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
    $('#exp-date').addEventListener('change', (e) => { draft.date = e.target.value || isoDate(); updateDraftUI(); });
    updateDraftUI();
    const on = $('#cat-pills .is-on');
    if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  /** Bascule Dépense ↔ Revenu en plus dans le sheet d'ajout. */
  function setExpenseMode(income) {
    if (!draft) return;
    draft.income = income;
    const seg = $('#exp-mode');
    $('.seg-thumb', seg).style.transform = `translateX(${income ? 100 : 0}%)`;
    $$('button', seg).forEach((b) => b.classList.toggle('is-on', (b.dataset.v === 'in') === income));
    $('#exp-form').classList.toggle('is-income', income);
    $('#exp-note').placeholder = income ? 'Source (prime, cadeau…)' : 'Note (optionnel)';
    haptic();
    updateDraftUI();
  }

  function updateDraftUI(bump) {
    if (!draft) return;
    const amt = Number(draft.amount) || 0;
    const el = $('#amt');
    el.innerHTML = `${draft.income && amt ? '+' : ''}${fmtNum(amt)}<small>F</small>`;
    el.classList.toggle('is-zero', !amt);
    el.classList.toggle('pos', !!(draft.income && amt));
    if (bump && !reducedMotion()) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    $$('#cat-pills .chip').forEach((c) => c.classList.toggle('is-on', c.dataset.cat === draft.catId));
    const key = keyOfDate(draft.date || isoDate());
    const hint = $('#amt-hint');
    if (draft.income) {
      hint.innerHTML = `S’ajoute aux revenus de ${esc(monthLabel(key))}`;
      $('#save-exp').disabled = !(amt > 0);
      return;
    }
    // Indication du budget restant pour la catégorie choisie
    const conf = monthConfig(key);
    const c = conf.cats.find((x) => x.id === draft.catId);
    if (c && c.budget > 0) {
      let spent = spentByCat(key)[c.id] || 0;
      if (draft.editingId) { const ex = state.expenses.find((e) => e.id === draft.editingId); if (ex && ex.catId === c.id && keyOfDate(ex.date) === key) spent -= ex.amount; }
      const rest = c.budget - spent - amt;
      hint.innerHTML = rest >= 0
        ? `${esc(c.name)} : <b class="num">${fmt(rest)}</b> restant après cette dépense`
        : `<span class="neg">${esc(c.name)} : dépassement de <b class="num">${fmt(-rest)}</b></span>`;
    } else if (c) hint.innerHTML = `${esc(c.name)} : catégorie libre, hors budget`;
    else hint.textContent = state.categories.length ? 'Choisissez une catégorie' : 'Créez une catégorie ci-dessous';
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
    if (draft.amountOnly) draft.refresh(); // sheet « montant » (salaire)
    else updateDraftUI(true);
  }

  function saveExpense() {
    if (!draft) return;
    const amount = Number(draft.amount) || 0;
    const income = !!draft.income;
    if (!(amount > 0) || (!income && !draft.catId)) { $('#amt').classList.add('shake'); return; }
    const date = draft.date || isoDate();
    const key = keyOfDate(date);
    if (key !== curKey()) ensureMonth(key);
    const wasEdit = !!draft.editingId;
    const fields = income
      ? { amount, kind: 'income', catId: null, note: draft.note.trim(), date }
      : { amount, kind: undefined, catId: draft.catId, note: draft.note.trim(), date };
    if (wasEdit) {
      const e = state.expenses.find((x) => x.id === draft.editingId);
      if (e) Object.assign(e, fields);
    } else {
      state.expenses.push({ id: uid(), ...fields, createdAt: Date.now() });
    }
    save();
    haptic();
    const c = !income && monthConfig(key).cats.find((x) => x.id === draft.catId);
    const over = c && c.budget > 0 && (spentByCat(key)[c.id] || 0) > c.budget;
    Sheet.close();
    renderAll();
    if (income) toast(wasEdit ? 'Revenu modifié ✓' : `Revenu ajouté : +${fmt(amount)}`, { icon: '💰' });
    else if (over) toast(`${wasEdit ? 'Modifiée' : 'Dépense ajoutée'} · budget ${c.name} dépassé`, { icon: '⚠️', duration: 3200 });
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
    toast(isIncome(removed) ? 'Revenu supprimé' : 'Dépense supprimée', {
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
  const EMOJIS = ['🍛', '🍔', '🥖', '☕️', '🛵', '⛽️', '🛢️', '🚕', '🚌', '🛍️', '👕', '💊', '📱', '💡', '🏠', '🎓', '🎁', '🎉', '⚽️', '🎬', '✂️', '🧴', '👶', '🙏', '📦', '🧾'];
  const COLORS = ['#30d158', '#0a84ff', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff', '#ffd60a', '#ac8e68'];
  let catDraft = null;

  const PERIOD_IDX = { day: 0, week: 1, month: 2, none: 3 };

  /** `after(cat|null)` : appelé à la fermeture (création depuis le sheet d'ajout). */
  function openCategorySheet(id, { after } = {}) {
    const existing = id && state.categories.find((c) => c.id === id);
    catDraft = existing ? JSON.parse(JSON.stringify(existing)) : { id: null, name: '', emoji: '🧾', color: COLORS[5], period: 'month', amount: 0 };
    if (!catDraft.quick) catDraft.quick = { label: '', amount: 0 };
    catDraft.after = after || null;
    const pIdx = PERIOD_IDX[catDraft.period] ?? 2;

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
          <span class="seg-thumb" style="width:calc((100% - 4px)/4);transform:translateX(${pIdx * 100}%)"></span>
          ${[['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['none', 'Libre']].map(([v, l]) => `<button class="${catDraft.period === v ? 'is-on' : ''}" data-action="cat-period" data-v="${v}">${l}</button>`).join('')}
        </div>
        <div class="segmented ${catDraft.period === 'day' ? '' : 'hidden'}" id="cat-days">
          <span class="seg-thumb" style="width:calc((100% - 4px)/2);transform:translateX(${catDraft.days === 'weekdays' ? 100 : 0}%)"></span>
          <button class="${catDraft.days === 'weekdays' ? '' : 'is-on'}" data-action="cat-days" data-v="all">Tous les jours</button>
          <button class="${catDraft.days === 'weekdays' ? 'is-on' : ''}" data-action="cat-days" data-v="weekdays">Lundi → vendredi</button>
        </div>
        <label class="field ${catDraft.period === 'none' ? 'hidden' : ''}" id="cat-amount-field"><span class="muted" style="font-size:14px">Montant</span>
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
    Sheet.open(html, {
      onClose: () => {
        const cb = catDraft && catDraft.after, saved = catDraft && catDraft.savedCat;
        catDraft = null;
        if (cb) setTimeout(() => cb(saved || null), 320);
      },
    });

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
    const key = curKey();
    const b = catBudget(catDraft, key);
    $('#cat-amount-field').classList.toggle('hidden', catDraft.period === 'none');
    $('#cat-days').classList.toggle('hidden', catDraft.period !== 'day');
    if (catDraft.period === 'none' || !b) {
      $('#cat-calc').innerHTML = 'Sans budget : les dépenses sont suivies « hors budget » et prises sur la banque.';
      return;
    }
    const t = { day: `${fmt(catDraft.amount)} × ${dayCount(catDraft, key)} jours`, week: `${fmt(catDraft.amount)} × ${WEEKS_PER_MONTH} semaines`, month: 'Montant mensuel' }[catDraft.period];
    $('#cat-calc').innerHTML = `${t} = <b class="num" style="color:var(--text)">${fmt(b)}</b> ce mois`;
  }

  function saveCategory() {
    if (!catDraft) return;
    const name = catDraft.name.trim();
    if (!name) { $('#cat-name').focus(); toast('Donnez un nom à la catégorie', { icon: '✏️' }); return; }
    const cat = {
      id: catDraft.id || 'c' + uid(),
      name, emoji: catDraft.emoji || '🧾', color: catDraft.color, period: catDraft.period,
      amount: catDraft.period === 'none' ? 0 : Number(catDraft.amount) || 0,
    };
    if (cat.period === 'day' && catDraft.days === 'weekdays') cat.days = 'weekdays';
    if (catDraft.quick && catDraft.quick.amount > 0) cat.quick = { label: (catDraft.quick.label || name).trim(), amount: catDraft.quick.amount };
    if (catDraft.reminder) cat.reminder = true;
    const idx = state.categories.findIndex((c) => c.id === cat.id);
    if (idx >= 0) state.categories[idx] = cat; else state.categories.push(cat);
    syncCurrentMonth();
    save();
    haptic();
    catDraft.savedCat = cat;
    Sheet.close();
    renderAll();
    toast(idx >= 0 ? 'Catégorie modifiée ✓' : 'Catégorie ajoutée ✓', { icon: cat.emoji });
  }

  async function deleteCategory() {
    if (!catDraft || !catDraft.id) return;
    const id = catDraft.id;
    const n = expensesOf(curKey()).filter((e) => e.catId === id).length;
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

  const digitsOf = (v) => Number(String(v).replace(/\D/g, '')) || 0;
  /** Champ montant (clavier numérique iOS) avec séparateur de milliers. */
  const moneyInput = (attrs, value) =>
    `<input class="amount-input num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="0" value="${value ? fmtNum(value) : ''}" ${attrs}>`;
  /** Reformate « 150000 » → « 150 000 » pendant la saisie et renvoie le nombre. */
  function liveMoney(input) {
    const n = digitsOf(input.value);
    input.value = n ? fmtNum(n) : '';
    return n;
  }

  /* ------------------ Mises de côté (Maman, famille…) ------------------ */
  const ALLOC_EMOJIS = ['💝', '👩‍👧', '👨‍👩‍👧', '🤝', '🎯', '🏦', '🏠', '🙏', '💍', '🎓'];
  const ALLOC_SUGGESTIONS = [['💝', 'Maman'], ['👨‍👩‍👧', 'Famille'], ['🤝', 'Tontine'], ['🎯', 'Projet']];
  let allocDraft = null;

  function openAllocSheet(id) {
    const ex = id && state.settings.allocations.find((a) => a.id === id);
    allocDraft = ex ? { ...ex } : { id: null, name: '', emoji: '💝', amount: 0 };
    const html = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        <h2>${ex ? 'Modifier la mise de côté' : 'Nouvelle mise de côté'}</h2><span class="spacer"></span>
      </div>
      <div class="form-grid">
        ${ex ? '' : `<div class="chips-scroll">${ALLOC_SUGGESTIONS.map(([e, n]) => `<button class="chip" data-action="alloc-suggest" data-e="${e}" data-n="${n}">${e} ${n}</button>`).join('')}</div>`}
        <label class="field"><span id="alloc-preview" style="font-size:22px">${esc(allocDraft.emoji)}</span>
          <input id="alloc-name" type="text" placeholder="Nom (ex. Maman)" maxlength="24" value="${esc(allocDraft.name)}" autocomplete="off"></label>
        <div class="emoji-row">${ALLOC_EMOJIS.map((e) => `<button class="emoji-opt ${e === allocDraft.emoji ? 'is-on' : ''}" data-action="alloc-emoji" data-v="${e}">${e}</button>`).join('')}</div>
        <div class="form-label">Montant chaque mois</div>
        <label class="field"><span class="muted" style="font-size:14px">Montant</span>${moneyInput('id="alloc-amount"', allocDraft.amount)}<span class="muted">F</span></label>
        <div class="form-label">Retiré du salaire avant la banque. Modifiable pour un mois précis depuis l’accueil.</div>
      </div>
      <div class="sheet-actions">
        <button class="btn btn-primary btn-block pressable" data-action="save-alloc">Enregistrer</button>
        ${ex ? '<button class="btn btn-block pressable" style="color:var(--red)" data-action="delete-alloc">Supprimer</button>' : ''}
      </div>`;
    Sheet.open(html, { onClose: () => { allocDraft = null; } });
    $('#alloc-name').addEventListener('input', (e) => { allocDraft.name = e.target.value; });
    $('#alloc-amount').addEventListener('input', (e) => { allocDraft.amount = liveMoney(e.target); });
  }

  function saveAlloc() {
    if (!allocDraft) return;
    const name = allocDraft.name.trim();
    if (!name) { $('#alloc-name').focus(); toast('Donnez un nom', { icon: '✏️' }); return; }
    const a = { id: allocDraft.id || 'a' + uid(), name, emoji: allocDraft.emoji || '💝', amount: Number(allocDraft.amount) || 0 };
    const list = state.settings.allocations;
    const idx = list.findIndex((x) => x.id === a.id);
    if (idx >= 0) list[idx] = a; else list.push(a);
    syncCurrentMonth(); save(); haptic();
    Sheet.close(); renderAll();
    toast(idx >= 0 ? 'Mise de côté modifiée ✓' : 'Mise de côté ajoutée ✓', { icon: a.emoji });
  }

  async function deleteAlloc() {
    if (!allocDraft || !allocDraft.id) return;
    const ok = await showAlert({
      title: `Supprimer « ${allocDraft.name} » ?`,
      message: 'Les mois passés gardent leurs montants.',
      buttons: [{ label: 'Annuler', value: false }, { label: 'Supprimer', value: true, style: 'danger' }],
    });
    if (!ok) return;
    state.settings.allocations = state.settings.allocations.filter((a) => a.id !== allocDraft.id);
    syncCurrentMonth(); save();
    Sheet.close(); renderAll();
    toast('Mise de côté supprimée', { icon: '🗑️' });
  }

  /* ---------- Montants d'un mois précis (salaire, mises de côté) ---------- */
  let monthDraft = null;

  /** Config « de base » d'un mois, sans les valeurs propres au mois. */
  function baseConfig(key) {
    return key === curKey() ? buildMonthConfig(key) : (state.months[key] || buildMonthConfig(key));
  }

  function openMonthSheet(key) {
    const conf = monthConfig(key);
    const isCur = key === curKey();
    monthDraft = { key, salary: conf.salary, alloc: Object.fromEntries(conf.allocations.map((a) => [a.id, a.amount])) };
    const incs = incomesOf(key);
    const html = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        <h2>${esc(cap(monthLabel(key)))}</h2><span class="spacer"></span>
      </div>
      <p class="sheet-intro">Ces montants ne valent que pour <b>${esc(monthLabel(key))}</b>. Tes valeurs par défaut ne changent pas${isCur ? ' (sauf si tu le demandes en bas)' : ''}.</p>
      <div class="group glass">
        <label class="cell">${'<span class="cell-icon" style="background:linear-gradient(145deg,#30d158,#0a9e3f)">💰</span>'}
          <span class="cell-text"><b>Salaire de ce mois</b></span>
          <span class="cell-input">${moneyInput('data-mf="salary"', conf.salary)}<span class="muted">F</span></span></label>
        ${conf.allocations.map((a) => `<label class="cell"><span class="cell-icon" style="background:linear-gradient(145deg,#ff6fa8,#e0306f)">${esc(a.emoji || '💝')}</span>
          <span class="cell-text"><b>${esc(a.name)}</b></span>
          <span class="cell-input">${moneyInput(`data-mf="alloc" data-id="${esc(a.id)}"`, a.amount)}<span class="muted">F</span></span></label>`).join('')}
        <button class="cell accent" data-action="add-income" data-key="${key}"><span class="cell-icon" style="background:var(--green)">＋</span>
          <span class="cell-text"><b>Ajouter un revenu en plus</b><span>${incs.length ? `${incs.length} ce mois · +${fmt(sum(incs))}` : 'Prime, cadeau, travail en plus…'}</span></span></button>
      </div>
      ${conf.allocations.length ? '' : '<div class="group-foot">Aucune mise de côté. Ajoute « Maman » ou autre dans Réglages.</div>'}
      <div class="recap glass" id="month-recap"></div>
      <div class="sheet-actions">
        <button class="btn btn-primary btn-block pressable" data-action="save-month">Enregistrer pour ce mois</button>
        ${isCur ? '<button class="btn btn-block pressable" data-action="save-month-default">Enregistrer aussi pour les mois suivants</button>' : ''}
        ${conf.custom ? '<button class="btn btn-block pressable" style="color:var(--red)" data-action="reset-month">Revenir aux valeurs par défaut</button>' : ''}
      </div>`;
    Sheet.open(html, { onClose: () => { monthDraft = null; } });
    $$('[data-mf]', Sheet.body).forEach((inp) => inp.addEventListener('input', () => {
      const n = liveMoney(inp);
      if (inp.dataset.mf === 'salary') monthDraft.salary = n; else monthDraft.alloc[inp.dataset.id] = n;
      updateMonthRecap();
    }));
    updateMonthRecap();
  }

  function updateMonthRecap() {
    if (!monthDraft) return;
    const conf = monthConfig(monthDraft.key);
    const alloc = Object.values(monthDraft.alloc).reduce((t, v) => t + (Number(v) || 0), 0);
    const budget = totalBudget(conf);
    const bank = monthDraft.salary + conf.extra - alloc - budget;
    $('#month-recap').innerHTML = `
      <div class="row"><span>Revenus</span><b class="num">${fmt(monthDraft.salary + conf.extra)}</b></div>
      <div class="row"><span>Mises de côté</span><b class="num">−${fmt(alloc)}</b></div>
      <div class="row"><span>Budgets</span><b class="num">−${fmt(budget)}</b></div>
      <div class="row total"><span>Banque prévue</span><b class="num ${bank < 0 ? 'neg' : 'pos'}">${fmt(bank)}</b></div>`;
  }

  function saveMonth(asDefault) {
    if (!monthDraft) return;
    const { key, salary, alloc } = monthDraft;
    if (asDefault) {
      state.settings.salary = salary;
      state.settings.allocations.forEach((a) => { if (alloc[a.id] != null) a.amount = alloc[a.id]; });
      delete state.monthOverrides[key];
      syncCurrentMonth();
    } else {
      // On ne garde que ce qui diffère de la base du mois
      const base = baseConfig(key);
      const ov = {};
      if (salary !== base.salary) ov.salary = salary;
      const diff = {};
      (base.allocations || []).forEach((a) => { if (alloc[a.id] != null && alloc[a.id] !== a.amount) diff[a.id] = alloc[a.id]; });
      if (Object.keys(diff).length) ov.alloc = diff;
      if (Object.keys(ov).length) state.monthOverrides[key] = ov; else delete state.monthOverrides[key];
    }
    if (key !== curKey()) ensureMonth(key);
    save(); haptic();
    Sheet.close(); renderAll();
    toast(asDefault ? 'Enregistré pour ce mois et les suivants ✓' : `Montants de ${monthLabel(key)} enregistrés ✓`, { icon: '🗓️' });
  }

  /* ======================================================================
     ASSISTANT DE CONFIGURATION (1er lancement, réinitialisation, Réglages)
     ====================================================================== */
  const WIZ_STEPS = ['welcome', 'salary', 'allocs', 'cats', 'recap'];
  let wiz = null;

  function wizCatsFrom(useCurrent) {
    const cats = CATEGORY_SUGGESTIONS.map((sg) => {
      const ex = useCurrent && state.categories.find((c) => c.id === sg.id);
      if (ex) return { ...JSON.parse(JSON.stringify(ex)), on: true, suggest: sg.suggest, quickLabel: sg.quickLabel };
      const { suggest, ...rest } = sg;
      return { ...rest, suggest, amount: 0, on: !useCurrent && sg.id === 'misc' };
    });
    if (useCurrent) {
      state.categories.forEach((c) => { if (!cats.find((x) => x.id === c.id)) cats.push({ ...JSON.parse(JSON.stringify(c)), on: true }); });
    }
    return cats;
  }

  function openWizard() {
    const s = state.settings;
    const again = !!s.setupDone;
    wiz = {
      step: 0,
      again,
      salary: again && s.salary ? String(s.salary) : '',
      payDay: payDay(),
      allocs: again ? s.allocations.map((a) => ({ ...a })) : [{ id: 'mom', name: 'Maman', emoji: '💝', amount: 0 }],
      cats: wizCatsFrom(again),
    };
    let el = $('#wizard');
    if (!el) {
      el = document.createElement('div');
      el.id = 'wizard';
      el.className = 'wizard';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', 'Configuration');
      document.body.appendChild(el);
      el.addEventListener('input', onWizardInput);
      el.addEventListener('change', onWizardChange);
    }
    Sheet.close();
    document.body.classList.add('is-setup');
    requestAnimationFrame(() => el.classList.add('is-open'));
    renderWizard('fwd');
  }

  function closeWizard() {
    const el = $('#wizard');
    document.body.classList.remove('is-setup');
    if (el) { el.classList.remove('is-open'); setTimeout(() => { if (!document.body.classList.contains('is-setup')) el.innerHTML = ''; }, 400); }
    wiz = null;
  }

  function wizBank() {
    const key = curKey();
    const salary = Number(wiz.salary) || 0;
    const alloc = wiz.allocs.reduce((t, a) => t + (Number(a.amount) || 0), 0);
    const budget = wiz.cats.filter((c) => c.on).reduce((t, c) => t + catBudget(c, key), 0);
    return { salary, alloc, budget, bank: salary - alloc - budget };
  }

  function renderWizard(dir, keepScroll) {
    if (!wiz) return;
    const el = $('#wizard');
    const prevBody = $('.wiz-body', el);
    const scroll = keepScroll && prevBody ? prevBody.scrollTop : 0;
    const step = WIZ_STEPS[wiz.step];
    const key = curKey();
    let body = '';
    let next = 'Continuer';
    let nextDisabled = false;

    if (step === 'welcome') {
      body = `<div class="wiz-hero">
          <img src="icons/icon-180.png" alt="" class="wiz-icon">
          <h1>${wiz.again ? 'Reconfigurer' : 'Bienvenue 👋'}</h1>
          <p>Configure ton budget en une minute : ton <b>salaire</b>, ce que tu <b>mets de côté</b> (maman, famille…) et tes <b>dépenses</b>.</p>
          <p class="muted">Tout reste modifiable ensuite, même mois par mois.${wiz.again ? ' Tes dépenses déjà saisies sont conservées.' : ''}</p>
        </div>`;
      next = 'Commencer';
    } else if (step === 'salary') {
      const a = Number(wiz.salary) || 0;
      body = `<h2 class="wiz-title">Ton salaire du mois</h2>
        <p class="wiz-sub">Le montant que tu reçois chaque mois. Si un mois est différent, tu pourras le changer juste pour ce mois.</p>
        <div class="amount-display num ${a ? '' : 'is-zero'}" id="wiz-amt">${fmtNum(a)}<small>F</small></div>
        <div class="numpad num">
          ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', 'back'].map((k) => `<button class="key ${k === '000' || k === 'back' ? 'alt' : ''}" data-action="wkey" data-k="${k}" aria-label="${k === 'back' ? 'Effacer' : k}">${k === 'back' ? '<svg viewBox="0 0 24 24"><path d="M9 5h10.5A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5H9l-6-7z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>' : k}</button>`).join('')}
        </div>`;
      body += `<div class="wiz-payday glass"><span><b>Jour de paie</b><br><span class="muted">Le jour où tu reçois ton salaire</span></span>${stepperHTML('wiz-payday', wiz.payDay)}</div>`;
      nextDisabled = !(a > 0);
    } else if (step === 'allocs') {
      body = `<h2 class="wiz-title">Ce que tu mets de côté</h2>
        <p class="wiz-sub">L’argent que tu envoies ou mets de côté chaque mois. Le reste ira automatiquement à la <b>banque</b>.</p>
        <div class="wiz-list">
          ${wiz.allocs.map((a, i) => `<div class="wiz-row glass">
            <input class="wiz-emoji" data-wf="alloc-emoji" data-i="${i}" value="${esc(a.emoji)}" maxlength="4" aria-label="Emoji">
            <input class="wiz-name" data-wf="alloc-name" data-i="${i}" value="${esc(a.name)}" placeholder="Nom" maxlength="24" aria-label="Nom">
            <span class="wiz-money">${moneyInput(`data-wf="alloc-amount" data-i="${i}" aria-label="Montant"`, a.amount)}<span class="muted">F</span></span>
            <button class="icon-btn wiz-del" data-action="wiz-del-alloc" data-i="${i}" aria-label="Supprimer">${closeIcon}</button>
          </div>`).join('')}
        </div>
        <div class="chips-scroll">
          ${ALLOC_SUGGESTIONS.filter(([, n]) => !wiz.allocs.find((a) => a.name === n)).map(([e, n]) => `<button class="chip" data-action="wiz-add-alloc" data-e="${e}" data-n="${n}">＋ ${e} ${n}</button>`).join('')}
          <button class="chip chip-new" data-action="wiz-add-alloc" data-e="🎯" data-n="">＋ Autre</button>
        </div>
        ${wiz.allocs.length ? '' : '<p class="wiz-sub" style="margin-top:12px">Rien à mettre de côté ? Continue simplement.</p>'}`;
    } else if (step === 'cats') {
      const periods = [['day', 'Jour'], ['week', 'Sem.'], ['month', 'Mois'], ['none', 'Libre']];
      body = `<h2 class="wiz-title">Tes dépenses</h2>
        <p class="wiz-sub">Active ce qui te concerne et fixe un budget. « Libre » = pas de budget, juste suivi. Tu peux créer tes propres catégories.</p>
        <div class="wiz-list">
          ${wiz.cats.map((c, i) => `<div class="wiz-cat glass ${c.on ? 'is-on' : ''}">
            <label class="wiz-cat-head">
              <span class="wiz-cat-emoji" style="--c:${esc(c.color)}">${esc(c.emoji)}</span>
              <span class="wiz-cat-name">${esc(c.name)}</span>
              <input type="checkbox" class="switch" data-wcat="${i}" ${c.on ? 'checked' : ''} aria-label="${esc(c.name)}">
            </label>
            ${c.on ? `<div class="wiz-cat-body">
              <div class="segmented seg-sm">
                <span class="seg-thumb" style="width:calc((100% - 4px)/4);transform:translateX(${(PERIOD_IDX[c.period] ?? 2) * 100}%)"></span>
                ${periods.map(([v, l]) => `<button class="${c.period === v ? 'is-on' : ''}" data-action="wcat-period" data-i="${i}" data-v="${v}">${l}</button>`).join('')}
              </div>
              ${c.period === 'day' ? `<div class="segmented seg-sm">
                <span class="seg-thumb" style="width:calc((100% - 4px)/2);transform:translateX(${c.days === 'weekdays' ? 100 : 0}%)"></span>
                <button class="${c.days === 'weekdays' ? '' : 'is-on'}" data-action="wcat-days" data-i="${i}" data-v="all">Tous les jours</button>
                <button class="${c.days === 'weekdays' ? 'is-on' : ''}" data-action="wcat-days" data-i="${i}" data-v="weekdays">Lundi → vendredi</button>
              </div>` : ''}
              ${c.period === 'none' ? '<div class="wiz-calc">Sans budget, juste suivi</div>' : `
              <div class="wiz-cat-amount">
                <span class="field">${moneyInput(`data-wf="cat-amount" data-i="${i}" aria-label="Budget ${esc(c.name)}"`, c.amount)}<span class="muted">F</span></span>
                <span class="wiz-calc" data-calc="${i}">${wizCalc(c, key)}</span>
              </div>`}
            </div>` : ''}
          </div>`).join('')}
        </div>
        <div class="field-row" style="margin-top:12px">
          <label class="field" style="flex:1"><input id="wiz-newcat" type="text" placeholder="Autre catégorie (ex. Cotisation)" maxlength="28" autocomplete="off"></label>
          <button class="btn pressable" data-action="wiz-add-cat">Ajouter</button>
        </div>`;
    } else if (step === 'recap') {
      const r = wizBank();
      const on = wiz.cats.filter((c) => c.on);
      body = `<h2 class="wiz-title">Récapitulatif</h2>
        <p class="wiz-sub">Voici ton mois (${esc(monthLabel(curKey()))}). Tu pourras tout ajuster dans Réglages.</p>
        <div class="recap glass">
          <div class="row"><span>💰 Salaire</span><b class="num">${fmt(r.salary)}</b></div>
          ${wiz.allocs.filter((a) => a.name.trim()).map((a) => `<div class="row"><span>${esc(a.emoji)} ${esc(a.name)}</span><b class="num">−${fmt(a.amount)}</b></div>`).join('')}
          ${on.map((c) => `<div class="row sub"><span>${esc(c.emoji)} ${esc(c.name)}</span><span class="num">${c.period === 'none' || !catBudget(c, key) ? 'libre' : '−' + fmt(catBudget(c, key))}</span></div>`).join('')}
          <div class="row"><span>Total des budgets</span><b class="num">−${fmt(r.budget)}</b></div>
          <div class="row total"><span>🏦 Banque</span><b class="num ${r.bank < 0 ? 'neg' : 'pos'}">${fmt(r.bank)}</b></div>
        </div>
        ${r.bank < 0 ? '<p class="wiz-sub neg" style="margin-top:10px">⚠️ Tes budgets et mises de côté dépassent ton salaire. Reviens en arrière pour ajuster, ou continue quand même.</p>' : ''}`;
      next = 'C’est parti ! 🎉';
    }

    const dots = WIZ_STEPS.map((_, i) => `<i class="${i === wiz.step ? 'on' : i < wiz.step ? 'done' : ''}"></i>`).join('');
    el.innerHTML = `
      <div class="wiz-top">
        ${wiz.step > 0 ? `<button class="icon-btn glass pressable" data-action="wiz-back" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>` : '<span class="wiz-spacer"></span>'}
        <div class="wiz-dots">${dots}</div>
        ${wiz.again ? `<button class="icon-btn glass pressable" data-action="wiz-close" aria-label="Fermer">${closeIcon}</button>` : '<span class="wiz-spacer"></span>'}
      </div>
      <div class="wiz-body"><div class="wiz-step ${keepScroll ? '' : 'step-' + dir}">${body}</div></div>
      <div class="wiz-foot">
        <button class="btn btn-primary btn-block pressable" data-action="wiz-next" ${nextDisabled ? 'disabled' : ''}>${next}</button>
        ${step === 'welcome' && !wiz.again ? '<button class="btn btn-block wiz-link pressable" data-action="wiz-example">Utiliser l’exemple (150 000 F, Maman 50 000 F…)</button>' : ''}
        ${step === 'allocs' && !wiz.allocs.length ? '' : ''}
      </div>`;
    if (keepScroll) $('.wiz-body', el).scrollTop = scroll;
  }

  function wizCalc(c, key) {
    const b = catBudget(c, key);
    if (!b) return 'Montant à saisir';
    if (c.period === 'day') return `× ${dayCount(c, key)} jours = ${fmt(b)}`;
    if (c.period === 'week') return `× ${WEEKS_PER_MONTH} sem. = ${fmt(b)}`;
    return 'par mois';
  }

  function onWizardInput(e) {
    const t = e.target;
    if (!wiz || !t.dataset.wf) return;
    const i = Number(t.dataset.i);
    switch (t.dataset.wf) {
      case 'alloc-emoji': wiz.allocs[i].emoji = t.value.trim(); break;
      case 'alloc-name': wiz.allocs[i].name = t.value; break;
      case 'alloc-amount': wiz.allocs[i].amount = liveMoney(t); break;
      case 'cat-amount': {
        wiz.cats[i].amount = liveMoney(t);
        const calc = $(`[data-calc="${i}"]`);
        if (calc) calc.textContent = wizCalc(wiz.cats[i], curKey());
        break;
      }
      default: break;
    }
  }

  function onWizardChange(e) {
    const t = e.target;
    if (!wiz || t.dataset.wcat == null) return;
    const c = wiz.cats[Number(t.dataset.wcat)];
    c.on = t.checked;
    if (c.on && !c.amount && c.suggest) c.amount = c.suggest; // montant proposé, modifiable
    haptic();
    renderWizard('fwd', true);
  }

  function wizardAction(a, el) {
    if (!wiz) return;
    switch (a) {
      case 'wiz-next':
        if (wiz.step === WIZ_STEPS.length - 1) { finishWizard(); return; }
        wiz.step++; haptic(); renderWizard('fwd'); break;
      case 'wiz-back': if (wiz.step > 0) { wiz.step--; renderWizard('back'); } break;
      case 'wiz-close': closeWizard(); break;
      case 'wiz-example': finishWizard(true); break;
      case 'wkey': {
        const k = el.dataset.k;
        let v = wiz.salary;
        if (k === 'back') v = v.slice(0, -1);
        else if (k === '000') v = v ? v + '000' : '';
        else v = v === '0' ? k : v + k;
        if (v.length > 9) return;
        wiz.salary = v.replace(/^0+(?=\d)/, '');
        const n = Number(wiz.salary) || 0;
        const amt = $('#wiz-amt');
        amt.innerHTML = `${fmtNum(n)}<small>F</small>`;
        amt.classList.toggle('is-zero', !n);
        $('[data-action="wiz-next"]').disabled = !(n > 0);
        break;
      }
      case 'wiz-payday':
        wiz.payDay = clamp(wiz.payDay + Number(el.dataset.d), 1, 28);
        $('.wiz-payday .stepper b').textContent = wiz.payDay;
        break;
      case 'wiz-add-alloc':
        wiz.allocs.push({ id: 'a' + uid(), name: el.dataset.n, emoji: el.dataset.e, amount: 0 });
        renderWizard('fwd', true);
        setTimeout(() => {
          const rows = $$('.wiz-row'); const last = rows[rows.length - 1];
          if (last) $(el.dataset.n ? '.amount-input' : '.wiz-name', last).focus();
        }, 50);
        break;
      case 'wiz-del-alloc': wiz.allocs.splice(Number(el.dataset.i), 1); renderWizard('fwd', true); break;
      case 'wcat-days': {
        const c = wiz.cats[Number(el.dataset.i)];
        c.days = el.dataset.v === 'weekdays' ? 'weekdays' : undefined;
        haptic(); renderWizard('fwd', true); break;
      }
      case 'wcat-period': {
        const c = wiz.cats[Number(el.dataset.i)];
        c.period = el.dataset.v;
        haptic(); renderWizard('fwd', true); break;
      }
      case 'wiz-add-cat': {
        const inp = $('#wiz-newcat');
        const name = inp.value.trim();
        if (!name) { inp.focus(); return; }
        wiz.cats.push({ id: 'c' + uid(), name, emoji: '🧾', color: COLORS[wiz.cats.length % COLORS.length], period: 'month', amount: 0, on: true });
        renderWizard('fwd', true);
        const b = $('.wiz-body'); b.scrollTop = b.scrollHeight;
        break;
      }
      default: break;
    }
  }

  function finishWizard(example) {
    const s = state.settings;
    if (example) {
      s.salary = 150000;
      s.allocations = EXAMPLE_ALLOCATIONS();
      state.categories = EXAMPLE_CATEGORIES();
    } else {
      s.salary = Number(wiz.salary) || 0;
      s.payDay = wiz.payDay;
      ui.histMonth = curKey(); currentKey = curKey();
      s.allocations = wiz.allocs
        .filter((a) => a.name.trim())
        .map((a) => ({ id: a.id || 'a' + uid(), name: a.name.trim(), emoji: a.emoji || '💝', amount: Number(a.amount) || 0 }));
      state.categories = wiz.cats.filter((c) => c.on).map((c) => {
        const amount = c.period === 'none' ? 0 : Number(c.amount) || 0;
        const cat = { id: c.id, name: c.name, emoji: c.emoji, color: c.color, period: amount ? c.period : 'none', amount };
        if (cat.period === 'day' && c.days === 'weekdays') cat.days = 'weekdays';
        if (c.quick && c.quick.amount) cat.quick = c.quick;
        else if (c.quickLabel && amount) cat.quick = { label: c.quickLabel, amount };
        if (c.reminder) cat.reminder = true;
        return cat;
      });
    }
    s.setupDone = true;
    delete state.monthOverrides[curKey()];
    syncCurrentMonth();
    save();
    closeWizard();
    Object.keys(ringPrev).forEach((k) => delete ringPrev[k]);
    renderAll();
    toast('Budget configuré ! 🎉', { icon: '✅', duration: 3000 });
  }

  /* ======================================================================
     PRÉVISION « JUSQU'À LA PAIE »
     Tu indiques ce que tu as en poche ; l'app retire ce que tu dépenses
     ensuite, calcule ce qu'il te faut encore (midis, essence, vidange…)
     jusqu'à la prochaine paie, et te dit si tu as de la marge.
     ====================================================================== */
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const startOfToday = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };

  function computeForecast() {
    const f = state.forecast;
    const key = curKey();
    const today = startOfToday();
    const todayIso = isoDate(today);
    const pay = periodEnd(key);
    const payIso = isoDate(pay);
    // Les ajustements manuels (− / +) ne valent que jusqu'à cette paie
    if (f.adjFor !== payIso) { f.adj = {}; f.adjFor = payIso; }
    const daysLeft = Math.round((pay - today) / DAY_MS);
    const off = new Set((f.daysOff || []).filter((d) => d >= todayIso && d < payIso));
    const conf = monthConfig(key);
    const spent = spentByCat(key);
    const catSpent = (id, from, to) => sum(state.expenses.filter((e) => !isIncome(e) && e.catId === id && e.date >= from && e.date <= to));

    const lines = [];
    for (const c of conf.cats) {
      if (c.period === 'none' || !(Number(c.amount) > 0)) continue;
      let auto = 0, unit = Number(c.amount), detail = '';
      if (c.period === 'day') {
        const weekdays = c.days === 'weekdays';
        // Aujourd'hui ne compte plus si la dépense du jour est déjà notée
        const doneToday = catSpent(c.id, todayIso, todayIso) > 0;
        auto = countDays(doneToday ? addDays(today, 1) : today, pay, weekdays, off);
        detail = (n) => `${n} jour${n > 1 ? 's' : ''}${weekdays ? ' (lun–ven)' : ''} × ${fmt(unit)}${off.size ? ` · ${off.size} jour${off.size > 1 ? 's' : ''} off` : ''}`;
      } else if (c.period === 'week') {
        const dow = today.getDay();
        const inWeek = dow >= 1 && dow <= 5;
        let n = inWeek ? 1 : 0;                       // semaine en cours (si on est en semaine)
        for (let d = addDays(today, 1); d < pay; d = addDays(d, 1)) if (d.getDay() === 1) n++;
        // Déjà payé : depuis lundi en semaine ; le week-end, un achat depuis vendredi vaut pour la semaine suivante
        const since = inWeek ? addDays(today, -(dow - 1)) : addDays(today, dow === 6 ? -1 : -2);
        n -= Math.floor(catSpent(c.id, isoDate(since), todayIso) / unit);
        auto = Math.max(0, n);
        detail = (k) => `${k} semaine${k > 1 ? 's' : ''} × ${fmt(unit)}`;
      } else {
        const s = spent[c.id] || 0;
        if (c.reminder || /vidange/i.test(c.name)) {
          auto = s > 0 ? 0 : 1;
          detail = () => (s > 0 ? 'déjà faite ✓' : 'pas encore faite');
        } else {
          unit = Math.max(0, c.budget - s);
          auto = unit > 0 ? 1 : 0;
          detail = () => `reste du budget (${fmt(c.budget)})`;
        }
      }
      const adjustable = c.period === 'day' || c.period === 'week';
      const count = Math.max(0, auto + (adjustable ? (f.adj[c.id] || 0) : 0));
      const defInclude = c.period !== 'month' || !!c.reminder || /vidange/i.test(c.name);
      const include = f.include && f.include[c.id] != null ? !!f.include[c.id] : defInclude;
      lines.push({ c, count, auto, unit, amount: count * unit, include, adjustable, detail: detail(count) });
    }
    const needs = lines.filter((l) => l.include).reduce((t, l) => t + l.amount, 0);

    // Argent disponible : solde compté − dépenses notées depuis + revenus notés depuis
    let available, since = null;
    if (f.balance != null) {
      const after = state.expenses.filter((e) => (e.createdAt || 0) >= (f.balanceAt || 0) && e.date >= (f.balanceDate || ''));
      const out = sum(after.filter((e) => !isIncome(e)));
      const inc = sum(after.filter(isIncome));
      available = f.balance - out + inc;
      since = { out, inc, date: f.balanceDate };
    } else {
      // Sans solde compté : ce qui reste de l'enveloppe des budgets
      available = totalBudget(conf) - sum(expensesOf(key));
    }
    const margin = available - needs;
    return { key, pay, daysLeft, lines, needs, available, since, margin, hasBalance: f.balance != null, off: [...off].sort() };
  }

  /** Carte d'accueil : résumé de la prévision. */
  function forecastCardHTML(R) {
    const fc = computeForecast();
    const ok = fc.margin >= 0;
    const perDay = fc.daysLeft > 0 ? Math.floor(fc.margin / fc.daysLeft) : 0;
    return `<section class="card glass forecast reveal pressable ${ok ? 'is-ok' : 'is-ko'}" ${R()} data-action="forecast" role="button" aria-label="Prévision jusqu'à la paie">
      <div class="row"><div class="card-label">Jusqu’à la paie · ${fc.daysLeft} jour${fc.daysLeft > 1 ? 's' : ''}</div><span class="edit-hint">Détails</span></div>
      <div class="fc-verdict">${ok ? '✅' : '⚠️'} <span>${ok
        ? `Tu tiens, marge de <b class="num pos">${fmt(fc.margin)}</b>`
        : `Il te manque <b class="num neg">${fmt(-fc.margin)}</b>`}</span></div>
      <div class="fc-grid">
        <div><b class="num">${fmt(fc.available)}</b><span>${fc.hasBalance ? 'En poche' : 'Disponible (estimé)'}</span></div>
        <div><b class="num">${fmt(fc.needs)}</b><span>À prévoir</span></div>
        <div><b class="num ${ok ? 'pos' : 'neg'}">${ok ? '+' : '−'}${fmt(Math.abs(fc.margin))}</b><span>Marge</span></div>
      </div>
      ${fc.hasBalance ? (ok && perDay > 0 ? `<div class="hero-sub" style="font-size:13px;margin-top:8px">Soit <b class="num">${fmt(perDay)}</b> par jour en plus si besoin.</div>` : '')
        : '<div class="hero-sub" style="font-size:13px;margin-top:8px">👉 Touche ici et indique combien tu as en poche pour un calcul exact.</div>'}
    </section>`;
  }

  function openForecastSheet() {
    Sheet.open(`<div id="fc"></div>`, { onClose: () => { ui.dirty.home = true; renderTab(ui.tab); } });
    renderForecastSheet(true);
  }

  function renderForecastSheet(first) {
    const root = $('#fc');
    if (!root) return;
    const fc = computeForecast();
    const ok = fc.margin >= 0;
    const f = state.forecast;
    const payTxt = fmtDay.format(fc.pay);
    root.innerHTML = `
      <div class="sheet-head">
        <button class="icon-btn pressable" data-action="sheet-close" aria-label="Fermer">${closeIcon}</button>
        <h2>Jusqu’à la paie</h2><span class="spacer"></span>
      </div>
      <p class="sheet-intro">Paie le <b>${esc(payTxt)}</b> · encore <b>${fc.daysLeft} jour${fc.daysLeft > 1 ? 's' : ''}</b>${payDay() === 1 ? ' (change ton jour de paie dans Réglages)' : ''}.</p>

      <div class="group-title" style="padding-top:0">1. Combien tu as en poche</div>
      <div class="group glass">
        <div class="cell">
          <span class="cell-icon" style="background:linear-gradient(145deg,#30d158,#0a9e3f)">👛</span>
          <span class="cell-text"><b>Argent disponible</b><span>${fc.hasBalance
            ? `Compté le ${esc(fmtDayShort.format(parseISO(fc.since.date)))} : ${fmt(f.balance)}${fc.since.out ? ` · −${fmt(fc.since.out)} dépensé` : ''}${fc.since.inc ? ` · +${fmt(fc.since.inc)}` : ''}`
            : 'Pas encore compté : estimation'}</span></span>
          <b class="cell-value num" style="color:var(--text)">${fmt(fc.available)}</b>
        </div>
        <div class="cell">
          <span class="cell-text"><b style="font-size:15px">${fc.hasBalance ? 'Recompter' : 'J’ai compté'}</b></span>
          <span class="cell-input">${moneyInput('id="fc-balance" enterkeyhint="done"', 0)}<span class="muted">F</span></span>
          <button class="btn btn-sm btn-primary pressable" data-action="fc-set-balance">OK</button>
        </div>
      </div>
      <div class="group-foot">Ensuite, chaque dépense que tu notes est retirée automatiquement.</div>

      <div class="group-title">2. Ce qu’il te faut encore</div>
      <div class="group glass">
        ${fc.lines.length ? fc.lines.map((l) => `<div class="cell fc-line ${l.include ? '' : 'is-off'}">
          <input type="checkbox" class="switch switch-sm" data-fc-include="${esc(l.c.id)}" ${l.include ? 'checked' : ''} aria-label="Compter ${esc(l.c.name)}">
          <span class="cell-text"><b>${esc(l.c.emoji)} ${esc(l.c.name)}</b><span>${esc(l.detail)}</span></span>
          ${l.adjustable && l.include ? stepperHTML('fc-adj', l.count, `data-cat="${esc(l.c.id)}"`) : ''}
          <b class="num fc-amt">${fmt(l.include ? l.amount : 0)}</b>
        </div>`).join('') : '<div class="cell"><span class="cell-text"><span>Aucune catégorie avec budget.</span></span></div>'}
      </div>
      <div class="group-foot">Le compte se fait tout seul (jours restants, semaines, vidange pas encore faite). Corrige avec − / ＋ si besoin, ou décoche ce que tu ne veux pas compter.</div>

      <div class="group-title">Jours sans midi (férié, congé…)</div>
      <div class="group glass">
        ${fc.off.length ? `<div class="cell"><div class="fc-offs">${fc.off.map((d) => `<button class="chip" data-action="fc-del-off" data-v="${d}">${esc(fmtDay.format(parseISO(d)))} ✕</button>`).join('')}</div></div>` : ''}
        <div class="cell">
          <label class="field date" style="flex:1"><input id="fc-off" type="date" min="${isoDate()}" max="${isoDate(addDays(fc.pay, -1))}" aria-label="Jour sans midi"></label>
          <button class="btn btn-sm pressable" data-action="fc-add-off">Ajouter</button>
        </div>
      </div>

      <div class="recap glass fc-result ${ok ? 'is-ok' : 'is-ko'}">
        <div class="row"><span>En poche</span><b class="num">${fmt(fc.available)}</b></div>
        <div class="row"><span>À prévoir</span><b class="num">−${fmt(fc.needs)}</b></div>
        <div class="row total"><span>${ok ? '✅ Marge' : '⚠️ Il manque'}</span><b class="num ${ok ? 'pos' : 'neg'}">${fmt(Math.abs(fc.margin))}</b></div>
        <div class="fc-msg">${ok
          ? (fc.margin > 0 && fc.daysLeft > 0 ? `Tu tiens sans toucher à la banque. Tu peux te permettre environ <b class="num">${fmt(Math.floor(fc.margin / fc.daysLeft))}</b> par jour en plus.` : 'Tu tiens tout juste : aucune dépense en plus.')
          : `Pour ne pas piocher dans la banque, il faut réduire de <b class="num">${fmt(-fc.margin)}</b> (≈ <b class="num">${fmt(Math.ceil(-fc.margin / Math.max(1, fc.daysLeft)))}</b> par jour).`}</div>
      </div>`;
    const inp = $('#fc-balance');
    inp.addEventListener('input', () => liveMoney(inp));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); forecastAction('fc-set-balance'); } });
    if (first && !fc.hasBalance) setTimeout(() => inp.focus(), 450);
  }

  function forecastAction(a, el) {
    const f = state.forecast;
    switch (a) {
      case 'fc-set-balance': {
        const inp = $('#fc-balance');
        const v = digitsOf(inp.value);
        if (!inp.value.trim()) { inp.focus(); return; }
        f.balance = v; f.balanceAt = Date.now(); f.balanceDate = isoDate();
        inp.blur();
        toast(`Solde enregistré : ${fmt(v)}`, { icon: '👛' });
        break;
      }
      case 'fc-adj': {
        const id = el.dataset.cat;
        f.adj[id] = (f.adj[id] || 0) + Number(el.dataset.d);
        break;
      }
      case 'fc-add-off': {
        const v = $('#fc-off').value;
        if (!v) { $('#fc-off').focus(); return; }
        f.daysOff = [...new Set([...(f.daysOff || []), v])];
        break;
      }
      case 'fc-del-off': f.daysOff = (f.daysOff || []).filter((d) => d !== el.dataset.v); break;
      default: return;
    }
    // On oublie les jours off passés
    f.daysOff = (f.daysOff || []).filter((d) => d >= isoDate());
    save(); haptic();
    const body = Sheet.body, top = body.scrollTop;
    renderForecastSheet();
    body.scrollTop = top;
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
      message: 'Toutes les dépenses, catégories et réglages seront effacés (pensez à exporter avant). Vous saisirez ensuite vos propres valeurs.',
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
    openWizard(); // l'utilisateur saisit lui-même salaire, mises de côté, catégories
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
      case 'goto-history': ui.histMonth = curKey(); ui.dirty.history = true; switchTab('history'); break;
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
      case 'exp-mode': setExpenseMode(el.dataset.v === 'in'); break;
      case 'new-cat-inline': {
        // Crée une catégorie sans perdre la dépense en cours, puis y revient
        const saved = { ...draft };
        Sheet.close();
        setTimeout(() => openCategorySheet(null, {
          after: (cat) => { if (cat) saved.catId = cat.id; openExpenseSheet({ restore: saved }); },
        }), 320);
        break;
      }
      case 'add-income': {
        const k = el.dataset.key || curKey();
        const date = k === curKey() ? isoDate() : isoDate(new Date(periodEnd(k) - DAY_MS));
        Sheet.close();
        setTimeout(() => openExpenseSheet({ restore: { amount: '', catId: null, note: '', date, editingId: null, income: true } }), 320);
        break;
      }
      case 'edit-month': openMonthSheet(el.dataset.key || curKey()); break;
      case 'save-month': saveMonth(false); break;
      case 'save-month-default': saveMonth(true); break;
      case 'reset-month':
        if (monthDraft) state.monthOverrides[monthDraft.key] = undefined;
        save(); Sheet.close(); renderAll();
        toast('Valeurs par défaut rétablies', { icon: '↩️' });
        break;
      case 'add-alloc': openAllocSheet(null); break;
      case 'edit-alloc': openAllocSheet(el.dataset.id); break;
      case 'alloc-emoji':
        allocDraft.emoji = el.dataset.v; $('#alloc-preview').textContent = el.dataset.v;
        $$('.emoji-opt').forEach((b) => b.classList.toggle('is-on', b === el));
        break;
      case 'alloc-suggest':
        allocDraft.emoji = el.dataset.e; allocDraft.name = el.dataset.n;
        $('#alloc-preview').textContent = el.dataset.e; $('#alloc-name').value = el.dataset.n;
        $$('.emoji-opt').forEach((b) => b.classList.toggle('is-on', b.dataset.v === el.dataset.e));
        $('#alloc-amount').focus();
        break;
      case 'save-alloc': saveAlloc(); break;
      case 'delete-alloc': deleteAlloc(); break;
      case 'setup': openWizard(); break;
      case 'forecast': openForecastSheet(); break;
      case 'fc-set-balance': case 'fc-adj': case 'fc-add-off': case 'fc-del-off': forecastAction(a, el); break;
      case 'payday': {
        state.settings.payDay = clamp(payDay() + Number(el.dataset.d), 1, 28);
        ensureMonth(curKey()); syncCurrentMonth();
        ui.histMonth = curKey(); currentKey = curKey();
        save(); haptic(); renderAll();
        break;
      }
      case 'wiz-next': case 'wiz-back': case 'wiz-close': case 'wiz-example': case 'wkey':
      case 'wiz-add-alloc': case 'wiz-del-alloc': case 'wcat-period': case 'wiz-add-cat': case 'wiz-payday': case 'wcat-days':
        wizardAction(a, el); break;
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
        const idx = PERIOD_IDX[el.dataset.v];
        $('.seg-thumb', seg).style.transform = `translateX(${idx * 100}%)`;
        $$('button', seg).forEach((b) => b.classList.toggle('is-on', b === el));
        updateCatCalc();
        break;
      }
      case 'cat-days': {
        catDraft.days = el.dataset.v;
        const seg = $('#cat-days');
        $('.seg-thumb', seg).style.transform = `translateX(${el.dataset.v === 'weekdays' ? 100 : 0}%)`;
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
      case 'dismiss-backup': state.meta.backupDismissed = curKey(); save(); ui.dirty.home = true; renderTab('home'); break;
      default: break;
    }
  }

  function onSettingToggle(e) {
    const fcInc = e.target.closest('[data-fc-include]');
    if (fcInc) {
      state.forecast.include = { ...(state.forecast.include || {}), [fcInc.dataset.fcInclude]: fcInc.checked };
      save(); haptic();
      const body = Sheet.body, top = body.scrollTop;
      renderForecastSheet(); body.scrollTop = top;
      return;
    }
    const input = e.target.closest('[data-setting]');
    if (!input) return;
    state.settings[input.dataset.setting] = input.checked;
    save();
    haptic();
    applyTheme();
    ui.dirty.home = true; // les rappels influencent l'accueil
  }

  /** Vérifie le changement de mois (au retour dans l'app, et à minuit). */
  let currentKey = curKey();
  function checkNewMonth() {
    const key = curKey();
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
      if (wiz && !Sheet.isOpen) return;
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
    // Premier lancement (ou après réinitialisation) : assistant de configuration
    if (!state.settings.setupDone) openWizard();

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
