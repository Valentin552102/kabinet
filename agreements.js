/* Регистрация соглашений — раздел «Соглашения».
   Данные — в localStorage этого браузера (ключ jarvis-agreements-v1), никуда не отправляются. */
(() => {
  'use strict';

  const STORE_KEY = 'jarvis-agreements-v1';
  const CASE_TYPES = [
    { id: 'criminal', label: 'Уголовное' },
    { id: 'civil',    label: 'Гражданское' },
    { id: 'admin',    label: 'Административное' },
    { id: 'single',   label: 'Разовый выход' },
    { id: 'sizo',     label: 'Посещение СИЗО' },
    { id: 'court',    label: 'Участие в суде' },
  ];
  const typeLabel = id => (CASE_TYPES.find(t => t.id === id) || { label: '—' }).label;

  // ── Даты ───────────────────────────────────────────
  const pad = n => String(n).padStart(2, '0');
  const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const ruDate = k => { if (!k) return '—'; const [y, m, d] = k.split('-'); return `${d}.${m}.${y}`; };

  // ── Хранение ───────────────────────────────────────
  const db = { items: [], lastAdvocate: '' };
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      db.items = raw && Array.isArray(raw.items) ? raw.items.filter(a => a && a.id && a.number) : [];
      db.lastAdvocate = (raw && raw.lastAdvocate) || '';
    } catch (e) { db.items = []; }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, items: db.items, lastAdvocate: db.lastAdvocate })); }
    catch (e) { toast('Не удалось сохранить: хранилище браузера недоступно'); }
  }
  const uid = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ── Элементы ───────────────────────────────────────
  const $ = id => document.getElementById(id);
  const el = {
    planner: $('plannerView'), view: $('agreementsView'), listView: $('agrListView'), formView: $('agrFormView'),
    rows: $('agrRows'), empty: $('agrEmpty'), search: $('agrSearch'), count: $('agrCount'), summary: $('agrSummary'),
    form: $('agrForm'), number: $('fNumber'), date: $('fDate'), advocate: $('fAdvocate'), client: $('fClient'),
    defendant: $('fDefendant'), self: $('fSelf'), types: $('fCaseType'), error: $('agrError'), toast: $('toast'),
  };
  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    kids.flat().forEach(c => c != null && n.append(c));
    return n;
  };

  let toastTimer = null;
  function toast(msg, actionLabel, action) {
    clearTimeout(toastTimer);
    el.toast.replaceChildren(h('span', { text: msg }));
    if (actionLabel) el.toast.append(h('button', { type: 'button', text: actionLabel, onclick: () => { action(); el.toast.hidden = true; } }));
    el.toast.hidden = false;
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, actionLabel ? 6000 : 2800);
  }

  // ── Показ раздела (#/agreements — список, #/agreements/new — форма); переключает router.js ──
  function route(e) {
    const { view, hash } = e.detail;
    if (view !== 'agreements') return;
    const isForm = hash === '#/agreements/new';
    el.listView.hidden = isForm;
    el.formView.hidden = !isForm;
    if (isForm) openForm(); else renderList();
  }

  // ── Форма ──────────────────────────────────────────
  let caseType = null;
  CASE_TYPES.forEach(t => el.types.append(
    h('button', { type: 'button', class: `case-opt type--${t.id}`, role: 'radio', 'aria-checked': 'false', 'data-type': t.id,
      onclick: () => setType(t.id) }, t.label)));
  function setType(id) {
    caseType = id;
    el.types.querySelectorAll('.case-opt').forEach(b => b.setAttribute('aria-checked', String(b.dataset.type === id)));
    el.types.closest('.casetype').classList.remove('is-invalid');
  }

  const isSelf = () => el.self.getAttribute('aria-pressed') === 'true';
  function setSelf(on) {
    el.self.setAttribute('aria-pressed', String(on));
    el.defendant.disabled = on;
    el.defendant.value = on ? el.client.value.trim() : '';
    el.defendant.placeholder = on ? 'в отношении себя' : '';
    el.defendant.classList.remove('is-invalid');
  }
  el.self.addEventListener('click', () => { setSelf(!isSelf()); if (!isSelf()) el.defendant.focus(); });
  el.client.addEventListener('input', () => { if (isSelf()) el.defendant.value = el.client.value.trim(); });

  function suggestNumber() {
    // Подсказка следующего номера по последнему внесённому: «12/2026» → «13/2026», «7» → «8»
    const last = [...db.items].sort((a, b) => b.createdAt - a.createdAt)[0];
    const m = last && String(last.number).match(/^(\D*)(\d+)(.*)$/);
    return m ? `${m[1]}${Number(m[2]) + 1}${m[3]}` : '';
  }

  function openForm() {
    el.form.reset();
    caseType = null; setType(null);
    setSelf(false);
    el.error.hidden = true;
    el.form.querySelectorAll('.is-invalid').forEach(n => n.classList.remove('is-invalid'));
    const next = suggestNumber();
    el.number.placeholder = next ? `например, ${next}` : 'например, 1/2026';
    el.number.value = next;
    el.date.value = todayKey();
    el.advocate.value = db.lastAdvocate;
    setTimeout(() => el.number.focus(), 0);
  }

  function validate() {
    const errs = [];
    const mark = (input, bad) => input.classList.toggle('is-invalid', bad);
    const num = el.number.value.trim();
    mark(el.number, !num); if (!num) errs.push('номер соглашения');
    const dup = num && db.items.some(a => String(a.number).toLowerCase() === num.toLowerCase());
    if (dup) { mark(el.number, true); }
    mark(el.advocate, !el.advocate.value.trim()); if (!el.advocate.value.trim()) errs.push('фамилию адвоката');
    mark(el.client, !el.client.value.trim()); if (!el.client.value.trim()) errs.push('фамилию доверителя');
    const defOk = isSelf() || el.defendant.value.trim();
    mark(el.defendant, !defOk); if (!defOk) errs.push('фамилию подзащитного (или нажмите «В отношении себя»)');
    el.types.closest('.casetype').classList.toggle('is-invalid', !caseType); if (!caseType) errs.push('вид дела');
    const msgs = [];
    if (errs.length) msgs.push('Заполните: ' + errs.join(', ') + '.');
    if (dup) msgs.push(`Соглашение № ${num} уже внесено.`);
    el.error.textContent = msgs.join(' ');
    el.error.hidden = msgs.length === 0;
    return msgs.length === 0;
  }

  el.form.addEventListener('submit', e => {
    e.preventDefault();
    if (!validate()) { (el.form.querySelector('.is-invalid') || el.number).focus(); return; }
    const a = {
      id: uid(),
      number: el.number.value.trim(),
      date: el.date.value || todayKey(),
      advocate: el.advocate.value.trim(),
      client: el.client.value.trim(),
      self: isSelf(),
      defendant: isSelf() ? el.client.value.trim() : el.defendant.value.trim(),
      caseType,
      createdAt: Date.now(),
    };
    db.items.push(a);
    db.lastAdvocate = a.advocate;
    save();
    location.hash = '#/agreements';
    toast(`Соглашение № ${a.number} внесено`);
  });
  el.form.addEventListener('keydown', e => { if (e.key === 'Escape') location.hash = '#/agreements'; });

  // ── Список ─────────────────────────────────────────
  function remove(id) {
    const i = db.items.findIndex(a => a.id === id); if (i < 0) return;
    const [gone] = db.items.splice(i, 1); save(); renderList();
    toast(`Соглашение № ${gone.number} удалено`, 'Вернуть', () => { db.items.splice(i, 0, gone); save(); renderList(); });
  }

  function renderList() {
    const q = el.search.value.trim().toLowerCase();
    const all = [...db.items].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
    const list = q ? all.filter(a => [a.number, a.client, a.defendant, a.advocate, typeLabel(a.caseType), ruDate(a.date)]
      .some(v => String(v || '').toLowerCase().includes(q))) : all;

    el.count.textContent = all.length ? (q ? `найдено ${list.length} из ${all.length}` : `всего ${all.length}`) : '';
    el.summary.replaceChildren(...CASE_TYPES.map(t => {
      const n = all.filter(a => a.caseType === t.id).length;
      return n ? h('span', { class: `tag type--${t.id}` }, t.label, h('span', { class: 'n', text: String(n) })) : null;
    }).filter(Boolean));

    el.empty.hidden = list.length > 0;
    el.empty.textContent = all.length ? 'Ничего не найдено.' : 'Соглашений пока нет. Нажмите «Внести соглашение».';
    el.rows.replaceChildren(...list.map(a => h('tr', {},
      h('td', { class: 'agr-num', 'data-lbl': '№' }, a.number),
      h('td', { class: 'agr-date', 'data-lbl': 'Дата' }, ruDate(a.date)),
      h('td', { 'data-lbl': 'Доверитель' }, a.client),
      h('td', { 'data-lbl': 'Подзащитный' }, a.self ? h('span', { class: 'agr-self', text: 'в отношении себя' }) : a.defendant),
      h('td', { 'data-lbl': 'Вид дела' }, h('span', { class: `tag type--${a.caseType}`, text: typeLabel(a.caseType) })),
      h('td', { 'data-lbl': 'Адвокат' }, a.advocate),
      h('td', {}, h('button', { class: 'icon-btn', type: 'button', title: 'Удалить', 'aria-label': `Удалить соглашение № ${a.number}`,
        onclick: () => remove(a.id) }, '✕'))
    )));
  }
  el.search.addEventListener('input', renderList);

  // После загрузки резервной копии (app.js) — перечитать данные
  window.addEventListener('agreements:reload', () => { load(); renderList(); });

  load();
  window.addEventListener('route', route);
})();
