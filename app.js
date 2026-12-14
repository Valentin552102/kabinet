/* Реестр дел — логика. Без сборки и без интернета; данные — в localStorage этого браузера. */
(() => {
  'use strict';

  // ── Константы ──────────────────────────────────────
  const STORE_KEY = 'jarvis-todo-v1';
  const PRIORITIES = [
    { id: 'urgent',    label: 'Срочно' },
    { id: 'secondary', label: 'Второстепенно' },
    { id: 'later',     label: 'Можно потом' },
  ];
  const PRIO_IDS = PRIORITIES.map(p => p.id);
  const prioLabel = id => (PRIORITIES.find(p => p.id === id) || PRIORITIES[1]).label;

  // ── Даты (локальное время, ключ ГГГГ-ММ-ДД) ────────
  const pad = n => String(n).padStart(2, '0');
  const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayKey = () => keyOf(new Date());
  const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const longDate = k => cap(parseKey(k).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }));

  // ── Состояние и хранение ───────────────────────────
  const state = { tasks: [], view: todayKey(), newPrio: 'secondary' };

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (raw && Array.isArray(raw.tasks)) {
        state.tasks = raw.tasks.filter(t => t && t.id && t.text && t.date);
        if (PRIO_IDS.includes(raw.newPrio)) state.newPrio = raw.newPrio;
      }
    } catch (e) { /* повреждённые данные — начинаем с пустого реестра */ }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, tasks: state.tasks, newPrio: state.newPrio })); }
    catch (e) { toast('Не удалось сохранить: хранилище браузера недоступно'); }
    window.dispatchEvent(new Event('tasks:changed'));   // календарь перерисуется
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const tasksOn = k => state.tasks.filter(t => t.date === k);
  const dayStats = k => {
    const list = tasksOn(k);
    const by = {};
    PRIO_IDS.forEach(p => {
      const l = list.filter(t => t.priority === p);
      by[p] = { total: l.length, done: l.filter(t => t.done).length };
    });
    return { total: list.length, done: list.filter(t => t.done).length, by };
  };

  // ── Элементы ───────────────────────────────────────
  const $ = id => document.getElementById(id);
  const el = {
    dayTitle: $('dayTitle'), dayKicker: $('dayKicker'), datePicker: $('datePicker'),
    composer: $('composer'), input: $('taskInput'), prioSwitch: $('prioSwitch'),
    list: $('taskList'), carry: $('carry'), rings: $('rings'), legend: $('legend'),
    strip: $('strip'), stats: $('stats'), toast: $('toast'),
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

  // ── Действия с задачами ────────────────────────────
  function addTask(text) {
    const t = text.trim();
    if (!t) return;
    state.tasks.push({ id: uid(), text: t, priority: state.newPrio, date: state.view, time: null, place: '', done: false, createdAt: Date.now(), doneAt: null });
    save(); render();
  }

  // ── Окно задачи: «Новая задача» и «Изменить» (дата, время, место, приоритет) ──
  const dlg = {
    box: $('taskDialog'), form: $('tdForm'), title: $('tdTitle'), text: $('tdText'), date: $('tdDate'), time: $('tdTime'),
    place: $('tdPlace'), prio: $('tdPrio'), error: $('tdError'), del: $('tdDelete'), cancel: $('tdCancel'), clearTime: $('tdClearTime'),
  };
  let dlgTaskId = null, dlgPrio = 'secondary';
  const setDlgPrio = p => { dlgPrio = p; dlg.prio.querySelectorAll('.prio-opt').forEach(b => b.setAttribute('aria-checked', String(b.dataset.prio === p))); };
  const hearing = $('tdHearing');
  const taskAgreement = $('tdAgreement');

  function openTaskDialog(taskId, dateKey, presetText) {
    const t = taskId ? find(taskId) : null;
    dlgTaskId = t ? t.id : null;
    dlg.title.textContent = t ? 'Изменить задачу' : 'Новая задача';
    dlg.text.value = t ? t.text : (presetText || '');
    dlg.date.value = t ? t.date : (dateKey || todayKey());
    dlg.time.value = t && t.time ? t.time : '';
    dlg.place.value = t && t.place ? t.place : '';
    hearing.value = t?.hearing || '';
    const records = readAgreements()?.items;
    taskAgreement.replaceChildren(h('option', { value: '' }, 'Без соглашения'),
      ...(Array.isArray(records) ? records : []).filter(a => a?.id && a.number)
        .map(a => h('option', { value: a.id, 'data-number': a.number }, `№ ${a.number} · ${a.client || ''}`)));
    if (t?.agreement && ![...taskAgreement.options].some(o => o.value === t.agreement)) {
      taskAgreement.append(h('option', { value: t.agreement, 'data-number': t.agreementNumber || '' },
        `№ ${t.agreementNumber || '—'} · архив`));
    }
    taskAgreement.value = t?.agreement || '';
    setDlgPrio(t ? t.priority : state.newPrio);
    dlg.del.hidden = !t;
    dlg.error.hidden = true;
    dlg.text.classList.remove('is-invalid'); dlg.date.classList.remove('is-invalid');
    if (typeof dlg.box.showModal === 'function') dlg.box.showModal(); else dlg.box.setAttribute('open', '');
    setTimeout(() => (dlg.text.value ? dlg.date : dlg.text).focus(), 0);
  }
  function closeTaskDialog() { if (dlg.box.open) dlg.box.close(); }

  function saveTaskDialog() {
    const text = dlg.text.value.trim(), date = dlg.date.value;
    dlg.text.classList.toggle('is-invalid', !text); dlg.date.classList.toggle('is-invalid', !date);
    if (!text || !date) {
      dlg.error.textContent = 'Заполните: ' + [!text && 'текст задачи', !date && 'дату'].filter(Boolean).join(', ') + '.';
      dlg.error.hidden = false; return;
    }
    const fields = { text, date, time: dlg.time.value || null, place: dlg.place.value.trim(), priority: dlgPrio,
      hearing: hearing.value, agreement: taskAgreement.value, agreementNumber: taskAgreement.selectedOptions[0]?.dataset.number || '' };
    if (dlgTaskId) {
      const t = find(dlgTaskId); if (!t) return closeTaskDialog();
      const moved = t.date !== date;
      Object.assign(t, fields);
      if (t.hearing) { t.done = t.hearing === 'Состоялось'; t.doneAt = t.done ? t.doneAt || Date.now() : null; }
      save(); closeTaskDialog();
      if (moved && document.body.dataset.view === 'planner') state.view = date;
      render(); toast(moved ? `Задача перенесена на ${parseKey(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Задача изменена');
    } else {
      const done = fields.hearing === 'Состоялось';
      state.tasks.push({ id: uid(), ...fields, done, createdAt: Date.now(), doneAt: done ? Date.now() : null });
      save(); closeTaskDialog();
      if (document.body.dataset.view === 'planner') state.view = date;
      render(); toast(`Задача добавлена на ${parseKey(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}${fields.time ? ', ' + fields.time : ''}`);
    }
  }

  dlg.form.addEventListener('submit', e => { e.preventDefault(); saveTaskDialog(); });
  dlg.text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveTaskDialog(); } });
  dlg.cancel.addEventListener('click', closeTaskDialog);
  dlg.clearTime.addEventListener('click', () => { dlg.time.value = ''; dlg.time.focus(); });
  dlg.prio.addEventListener('click', e => { const b = e.target.closest('.prio-opt'); if (b) setDlgPrio(b.dataset.prio); });
  dlg.del.addEventListener('click', () => { const id = dlgTaskId; closeTaskDialog(); if (id) remove(id); });
  dlg.box.addEventListener('click', e => { if (e.target === dlg.box) closeTaskDialog(); });   // щелчок по затемнению — закрыть

  // Доступ для календаря и других разделов
  window.ReestrTasks = {
    all: () => state.tasks.slice(),
    openNew: dateKey => openTaskDialog(null, dateKey),
    openEdit: id => openTaskDialog(id),
    openDay: k => { state.view = k; render(); },
  };
  const find = id => state.tasks.find(t => t.id === id);
  function toggle(id) {
    const t = find(id); if (!t) return;
    t.done = !t.done; t.doneAt = t.done ? Date.now() : null;
    if (t.hearing) t.hearing = t.done ? 'Состоялось' : 'Назначено';
    save(); render();
    if (t.done) { const s = dayStats(t.date); if (s.total && s.done === s.total) toast('День закрыт — все задачи выполнены'); }
  }
  function cyclePriority(id) {
    const t = find(id); if (!t) return;
    t.priority = PRIO_IDS[(PRIO_IDS.indexOf(t.priority) + 1) % PRIO_IDS.length];
    save(); render();
  }
  function moveTo(id, k) {
    const t = find(id); if (!t) return;
    t.date = k; if (t.hearing && !t.done) t.hearing = 'Перенесено'; save(); render();
    toast(`Перенесено на ${parseKey(k).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`);
  }
  let lastDeleted = null;
  function remove(id) {
    const i = state.tasks.findIndex(t => t.id === id); if (i < 0) return;
    lastDeleted = { task: state.tasks[i], index: i };
    state.tasks.splice(i, 1); save(); render();
    toast('Задача удалена', 'Вернуть', () => {
      if (!lastDeleted) return;
      state.tasks.splice(lastDeleted.index, 0, lastDeleted.task); lastDeleted = null; save(); render();
    });
  }
  function startEdit(id, textNode) {
    const t = find(id); if (!t) return;
    const inp = h('input', { class: 'task__edit', type: 'text', maxlength: '300' });
    inp.value = t.text;
    let finished = false;
    const finish = commit => {
      if (finished) return; finished = true;
      if (commit && inp.value.trim()) { t.text = inp.value.trim(); save(); }
      render();
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    inp.addEventListener('blur', () => finish(true));
    textNode.replaceWith(inp); inp.focus(); inp.select();
  }

  // ── Отрисовка: шапка дня ───────────────────────────
  function renderHeader() {
    const k = state.view, today = todayKey();
    el.dayTitle.textContent = longDate(k);
    el.dayKicker.textContent =
      k === today ? 'Сегодня' : k === addDays(today, -1) ? 'Вчера' : k === addDays(today, 1) ? 'Завтра'
      : k < today ? 'Прошедший день' : 'Запланировано';
    el.datePicker.value = k;
    el.prioSwitch.querySelectorAll('.prio-opt').forEach(b => b.setAttribute('aria-checked', String(b.dataset.prio === state.newPrio)));
  }

  // ── Отрисовка: невыполненное с прошлых дней ────────
  function renderCarry() {
    const today = todayKey();
    const overdue = state.tasks.filter(t => !t.done && t.date < today);
    if (state.view !== today || overdue.length === 0) { el.carry.hidden = true; el.carry.replaceChildren(); return; }
    el.carry.hidden = false;
    el.carry.replaceChildren(
      h('span', { text: `С прошлых дней не выполнено: ${overdue.length}` }),
      h('button', { class: 'btn btn--ghost', type: 'button', text: 'Перенести на сегодня', onclick: () => {
        overdue.forEach(t => { t.date = today; }); save(); render(); toast(`Перенесено на сегодня: ${overdue.length}`);
      } })
    );
  }

  // ── Отрисовка: список ──────────────────────────────
  function taskRow(t) {
    const text = h('span', { class: 'task__text', title: 'Двойной щелчок — изменить текст', text: t.text });
    text.addEventListener('dblclick', () => startEdit(t.id, text));
    const isPast = state.view < todayKey();
    const meta = (t.time || t.place || t.hearing || t.agreementNumber) ? h('div', { class: 'task__meta' },
      t.time ? h('span', { class: 'task__time', text: t.time }) : null,
      t.place ? h('span', { class: 'task__place', text: t.place }) : null,
      t.hearing ? h('span', {}, t.hearing) : null,
      t.agreementNumber ? h('span', {}, `Соглашение № ${t.agreementNumber}`) : null) : null;
    return h('div', { class: `task task--${t.priority}${t.done ? ' is-done' : ''}` },
      h('button', { class: 'seal', type: 'button', 'aria-pressed': String(t.done),
        'aria-label': t.done ? 'Снять отметку' : 'Отметить выполненной', onclick: () => toggle(t.id) }, t.done ? '✓' : ''),
      h('div', { class: 'task__body' }, text, meta),
      h('div', { class: 'task__tools' },
        h('button', { class: 'chip', type: 'button', title: 'Сменить приоритет', onclick: () => cyclePriority(t.id) }, prioLabel(t.priority)),
        h('button', { class: 'icon-btn', type: 'button', title: 'Изменить: дата, время, место', 'aria-label': 'Изменить задачу', onclick: () => openTaskDialog(t.id) }, '✎'),
        !t.done ? h('button', { class: 'icon-btn', type: 'button', title: isPast ? 'Перенести на сегодня' : 'Перенести на следующий день',
          onclick: () => moveTo(t.id, isPast ? todayKey() : addDays(state.view, 1)) }, isPast ? '→ сегодня' : '→ завтра') : null,
        h('button', { class: 'icon-btn', type: 'button', title: 'Удалить', 'aria-label': 'Удалить задачу', onclick: () => remove(t.id) }, '✕')
      )
    );
  }
  function renderList() {
    const list = tasksOn(state.view);
    if (list.length === 0) {
      el.list.replaceChildren(h('p', { class: 'empty', text: 'На этот день задач нет. Добавьте первую в поле выше.' }));
      return;
    }
    const groups = PRIORITIES.map(p => {
      // невыполненные выше; внутри — по времени (задачи со временем раньше задач без времени)
      const items = list.filter(t => t.priority === p.id)
        .sort((a, b) => (a.done - b.done) || (a.time || '99:99').localeCompare(b.time || '99:99') || (a.createdAt - b.createdAt));
      if (!items.length) return null;
      const done = items.filter(t => t.done).length;
      return h('section', { class: `group group--${p.id}` },
        h('h3', { class: 'group__title' }, p.label, h('span', { class: 'n', text: `${done} из ${items.length}` })),
        items.map(taskRow));
    });
    el.list.replaceChildren(...groups.filter(Boolean));
  }

  // ── Кольца выполнения за день ──────────────────────
  // Снаружи — «Срочно», в середине — «Второстепенно», внутри — «Можно потом».
  // SVG строится один раз, дальше меняется только заполнение — так кольца плавно «дорастают».
  const SVGNS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}) => { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const RING = { size: 270, stroke: 18, radii: { urgent: 124, secondary: 100, later: 76 } };
  let ringRefs = null;

  function buildRings() {
    const c = RING.size / 2;
    const svg = s('svg', { viewBox: `0 0 ${RING.size} ${RING.size}`, role: 'img', 'aria-label': 'Кольца выполнения задач за день' });
    const bars = {};
    PRIO_IDS.forEach(p => {
      const r = RING.radii[p], len = 2 * Math.PI * r;
      svg.append(s('circle', { class: 'ring-track', cx: c, cy: c, r, 'stroke-width': RING.stroke }));
      const bar = s('circle', { class: `ring-bar ring-bar--${p}`, cx: c, cy: c, r, 'stroke-width': RING.stroke,
        'stroke-dasharray': len, 'stroke-dashoffset': len, transform: `rotate(-90 ${c} ${c})` });
      svg.append(bar);
      bars[p] = { el: bar, len };
    });
    const num = s('text', { class: 'ring-center-num', x: c, y: c + 4, 'text-anchor': 'middle' });
    const capt = s('text', { class: 'ring-center-cap', x: c, y: c + 26, 'text-anchor': 'middle' });
    svg.append(num, capt);
    el.rings.replaceChildren(svg);
    return { bars, num, capt };
  }

  function renderRings() {
    if (!ringRefs) ringRefs = buildRings();
    const st = dayStats(state.view);
    PRIO_IDS.forEach(p => {
      const { el: bar, len } = ringRefs.bars[p];
      const b = st.by[p];
      const ratio = b.total ? b.done / b.total : 0;
      // ещё не начатое, но существующее кольцо — тонкая «точка старта», чтобы было видно, что задачи есть
      const shown = b.total && ratio === 0 ? 0.004 : ratio;
      bar.setAttribute('stroke-dashoffset', String(len * (1 - shown)));
      bar.style.opacity = b.total ? '1' : '0';
    });
    const closed = st.total > 0 && st.done === st.total;
    ringRefs.num.textContent = st.total ? `${Math.round(100 * st.done / st.total)}%` : '—';
    ringRefs.capt.textContent = !st.total ? 'задач нет' : closed ? 'день закрыт' : `${st.done} из ${st.total} выполнено`;
    ringRefs.capt.setAttribute('class', closed ? 'ring-center-done' : 'ring-center-cap');

    el.legend.replaceChildren(...PRIORITIES.map(p => {
      const b = st.by[p.id];
      return h('li', {},
        h('span', { class: 'dot', style: `background: var(--${p.id})` }),
        h('span', { text: p.label }),
        h('span', { class: 'count', text: b.total ? `${b.done} из ${b.total}` : '—' }));
    }));
  }

  // ── Прогресс по дням ───────────────────────────────
  const isClosed = st => st.total > 0 && st.done === st.total;

  function miniRing(st) {
    const svg = s('svg', { viewBox: '0 0 40 40', 'aria-hidden': 'true' });
    if (!st.total) { svg.append(s('circle', { class: 'mini-empty', cx: 20, cy: 20, r: 15 })); return svg; }
    const len = 2 * Math.PI * 15, ratio = st.done / st.total;
    svg.append(
      s('circle', { class: 'mini-track', cx: 20, cy: 20, r: 15 }),
      s('circle', { class: `mini-bar${ratio === 1 ? ' full' : ''}`, cx: 20, cy: 20, r: 15,
        'stroke-dasharray': len, 'stroke-dashoffset': len * (1 - Math.max(ratio, 0.004)), transform: 'rotate(-90 20 20)' }));
    const t = s('text', { class: 'mini-pct', x: 20, y: 24, 'text-anchor': 'middle' });
    t.textContent = ratio === 1 ? '✓' : String(Math.round(ratio * 100));
    svg.append(t);
    return svg;
  }

  function streak() {
    // Подряд закрытые дни (все задачи выполнены). Дни без задач серию не прерывают и не засчитываются.
    const today = todayKey();
    let k = isClosed(dayStats(today)) ? today : addDays(today, -1), n = 0;
    for (let i = 0; i < 366; i++, k = addDays(k, -1)) {
      const st = dayStats(k);
      if (!st.total) continue;
      if (st.done === st.total) n++; else break;
    }
    return n;
  }

  const plural = (n, one, few, many) => {
    const a = n % 100, b = n % 10;
    if (a >= 11 && a <= 19) return many;
    return b === 1 ? one : b >= 2 && b <= 4 ? few : many;
  };

  function renderProgress() {
    const today = todayKey();
    const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
    el.strip.replaceChildren(...days.map(k => {
      const st = dayStats(k), d = parseKey(k);
      const label = `${longDate(k)}: ${st.total ? `выполнено ${st.done} из ${st.total}` : 'задач нет'}`;
      return h('button', { type: 'button', title: label, 'aria-label': label,
          class: `day${k === state.view ? ' is-selected' : ''}${k === today ? ' is-today' : ''}`,
          onclick: () => { state.view = k; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
        h('span', { class: 'day__wd', text: d.toLocaleDateString('ru-RU', { weekday: 'short' }) }),
        miniRing(st),
        h('span', { class: 'day__num', text: String(d.getDate()) }));
    }));

    const week = Array.from({ length: 7 }, (_, i) => dayStats(addDays(today, -i)));
    const wDone = week.reduce((a, st) => a + st.done, 0), wTotal = week.reduce((a, st) => a + st.total, 0);
    const uDone = week.reduce((a, st) => a + st.by.urgent.done, 0), uTotal = week.reduce((a, st) => a + st.by.urgent.total, 0);
    const allDone = state.tasks.filter(t => t.done).length;
    const sr = streak();
    const stat = (val, small, lbl) => h('div', { class: 'stat' },
      h('div', { class: 'stat__val' }, String(val), small ? h('small', { text: ` ${small}` }) : null),
      h('div', { class: 'stat__lbl', text: lbl }));
    el.stats.replaceChildren(
      stat(sr, plural(sr, 'день', 'дня', 'дней'), 'серия закрытых дней подряд'),
      stat(wTotal ? `${Math.round(100 * wDone / wTotal)}%` : '—', wTotal ? `${wDone} из ${wTotal}` : '', 'выполнено за 7 дней'),
      stat(uTotal ? `${uDone}/${uTotal}` : '—', '', 'срочных закрыто за 7 дней'),
      stat(allDone, plural(allDone, 'задача', 'задачи', 'задач'), 'выполнено за всё время'));
  }

  // ── Резервная копия ────────────────────────────────
  // В копию попадают и задачи, и соглашения (раздел «Соглашения», ключ jarvis-agreements-v1)
  const AGR_KEY = 'jarvis-agreements-v1';
  const REQ_KEY = 'jarvis-requisites-v1';
  const PRACTICE_KEY = 'jarvis-practice-v1';
  const readKey = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const readAgreements = () => readKey(AGR_KEY);
  function exportData() {
    const payload = { version: 3, exportedAt: new Date().toISOString(), tasks: state.tasks,
      agreements: readAgreements(), requisites: readKey(REQ_KEY), practice: readKey(PRACTICE_KEY) };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `reestr-del-${todayKey()}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Копия сохранена в папку «Загрузки»');
  }
  function importData(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const tasks = (data && Array.isArray(data.tasks) ? data.tasks : []).filter(t => t && t.id && t.text && t.date && PRIO_IDS.includes(t.priority));
        const agr = data && data.agreements && Array.isArray(data.agreements.items) ? data.agreements : null;
        const agrCount = agr ? agr.items.length : 0;
        const curAgr = (readAgreements() || { items: [] }).items.length;
        const req = data && data.requisites && typeof data.requisites === 'object' ? data.requisites : null;
        const practice = data?.practice;
        const views = ['requests', 'incoming', 'orders', 'important'];
        const hasPractice = practice && typeof practice === 'object' && !Array.isArray(practice)
          && views.every(v => practice[v] === undefined || (Array.isArray(practice[v])
            && practice[v].every(r => r && typeof r.id === 'string' && typeof r.subject === 'string'
              && typeof r.contact === 'string' && typeof r.notes === 'string' && Number.isSafeInteger(r.number))))
          && (practice.counters === undefined || (practice.counters && typeof practice.counters === 'object'
            && views.every(v => practice.counters[v] === undefined || Number.isSafeInteger(practice.counters[v]))));
        if (!tasks.length && !agrCount && !req && !hasPractice) { toast('В файле нет данных для восстановления'); return; }
        const parts = [];
        if (tasks.length) parts.push(`задачи (${state.tasks.length} → ${tasks.length})`);
        if (agrCount) parts.push(`соглашения (${curAgr} → ${agrCount})`);
        if (req) parts.push('реквизиты');
        if (hasPractice) parts.push('реестры запросов, входящих, ордеров и личные ссылки');
        if (!confirm(`Заменить данными из копии: ${parts.join(', ')}?`)) return;
        if (tasks.length) { state.tasks = tasks; save(); render(); }
        if (agrCount) { localStorage.setItem(AGR_KEY, JSON.stringify(agr)); window.dispatchEvent(new Event('agreements:reload')); }
        if (req) { localStorage.setItem(REQ_KEY, JSON.stringify(req)); window.dispatchEvent(new Event('requisites:reload')); }
        if (hasPractice) { localStorage.setItem(PRACTICE_KEY, JSON.stringify(practice)); window.dispatchEvent(new Event('practice:reload')); }
        toast(`Загружено: ${parts.join(', ')}`);
      } catch (e) { toast('Не удалось прочитать файл копии'); }
    };
    reader.readAsText(file, 'utf-8');
  }

  function render() {
    renderHeader(); renderCarry(); renderList(); renderRings(); renderProgress();
  }

  // ── Уведомление ────────────────────────────────────
  let toastTimer = null;
  function toast(msg, actionLabel, action) {
    clearTimeout(toastTimer);
    el.toast.replaceChildren(h('span', { text: msg }));
    if (actionLabel) el.toast.append(h('button', { type: 'button', text: actionLabel, onclick: () => { action(); el.toast.hidden = true; } }));
    el.toast.hidden = false;
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, actionLabel ? 6000 : 2800);
  }

  // ── События ────────────────────────────────────────
  el.composer.addEventListener('submit', e => { e.preventDefault(); addTask(el.input.value); el.input.value = ''; el.input.focus(); });
  el.prioSwitch.addEventListener('click', e => {
    const b = e.target.closest('.prio-opt'); if (!b) return;
    state.newPrio = b.dataset.prio; save(); renderHeader(); el.input.focus();
  });
  $('prevDay').addEventListener('click', () => { state.view = addDays(state.view, -1); render(); });
  $('nextDay').addEventListener('click', () => { state.view = addDays(state.view, 1); render(); });
  $('todayBtn').addEventListener('click', () => { state.view = todayKey(); render(); });
  el.datePicker.addEventListener('change', () => { if (el.datePicker.value) { state.view = el.datePicker.value; render(); } });
  $('newTaskBtn').addEventListener('click', () => { openTaskDialog(null, state.view, el.input.value.trim()); el.input.value = ''; });
  $('exportBtn').addEventListener('click', exportData);
  $('importFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) importData(f); e.target.value = ''; });

  // Если страница открыта с вечера — после полуночи «Сегодня» сдвинется само
  let lastToday = todayKey();
  setInterval(() => {
    const t = todayKey();
    if (t !== lastToday) { if (state.view === lastToday) state.view = t; lastToday = t; render(); }
  }, 60 * 1000);

  load();
  render();
  el.input.focus();
})();
