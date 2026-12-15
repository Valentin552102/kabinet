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
    state.tasks = [];
    try {
      const raw = JSON.parse(window.ReestrStore.getItem(STORE_KEY) || 'null');
      if (raw && Array.isArray(raw.tasks)) {
        state.tasks = raw.tasks.filter(t => t && t.id && t.text && t.date);
        if (PRIO_IDS.includes(raw.newPrio)) state.newPrio = raw.newPrio;
      }
    } catch (e) { /* повреждённые данные — начинаем с пустого реестра */ }
  }
  function save() {
    try {
      window.ReestrStore.setItem(STORE_KEY, JSON.stringify({ version: 1, tasks: state.tasks, newPrio: state.newPrio }));
      window.dispatchEvent(new Event('memory:changed'));
    }
    catch (e) { toast('Не удалось сохранить: хранилище браузера недоступно'); return false; }
    window.dispatchEvent(new Event('tasks:changed'));   // календарь перерисуется
    return true;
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

  function openTaskDialog(taskId, dateKey, presetText, draft = {}) {
    const t = taskId ? find(taskId) : null;
    dlgTaskId = t ? t.id : null;
    dlg.title.textContent = t ? 'Изменить задачу' : 'Новая задача';
    dlg.text.value = t ? t.text : (presetText || '');
    dlg.date.value = t ? t.date : (dateKey || todayKey());
    dlg.time.value = t?.time || draft.time || '';
    dlg.place.value = t && t.place ? t.place : '';
    hearing.value = t?.deadline || draft.kind === 'deadline' ? 'deadline' : t?.hearing || (draft.kind === 'hearing' ? 'Назначено' : '');
    const records = readAgreements()?.items;
    taskAgreement.replaceChildren(h('option', { value: '' }, 'Без соглашения'),
      ...(Array.isArray(records) ? records : []).filter(a => a?.id && a.number)
        .map(a => h('option', { value: a.id, 'data-number': a.number }, `№ ${a.number} · ${a.client || ''}`)));
    if (t?.agreement && ![...taskAgreement.options].some(o => o.value === t.agreement)) {
      taskAgreement.append(h('option', { value: t.agreement, 'data-number': t.agreementNumber || '' },
        `№ ${t.agreementNumber || '—'} · архив`));
    }
    taskAgreement.value = t?.agreement || draft.agreement || '';
    setDlgPrio(t ? t.priority : draft.kind === 'deadline' ? 'urgent' : state.newPrio);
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
    const deadline = hearing.value === 'deadline';
    const fields = { text, date, time: dlg.time.value || null, place: dlg.place.value.trim(), priority: dlgPrio,
      deadline, hearing: deadline ? '' : hearing.value, agreement: taskAgreement.value,
      agreementNumber: taskAgreement.selectedOptions[0]?.dataset.number || '' };
    if (dlgTaskId) {
      const t = find(dlgTaskId); if (!t) return closeTaskDialog();
      const moved = t.date !== date;
      const before = { ...t };
      Object.assign(t, fields);
      if (t.hearing) { t.done = t.hearing === 'Состоялось'; t.doneAt = t.done ? t.doneAt || Date.now() : null; }
      if (!save()) { Object.assign(t, before); return; }
      if (!before.done && t.done) void window.ReestrSound.complete();
      closeTaskDialog();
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
    openDraft: draft => openTaskDialog(null, draft.date, draft.text, draft),
    openDay: k => { state.view = k; render(); },
  };
  const find = id => state.tasks.find(t => t.id === id);
  function toggle(id) {
    const t = find(id); if (!t) return;
    const before = { done: t.done, doneAt: t.doneAt, hearing: t.hearing };
    t.done = !t.done; t.doneAt = t.done ? Date.now() : null;
    if (t.hearing) t.hearing = t.done ? 'Состоялось' : 'Назначено';
    if (!save()) { Object.assign(t, before); return; }
    render();
    if (t.done) {
      void window.ReestrSound.complete();
      const s = dayStats(t.date);
      if (s.total && s.done === s.total) toast('День закрыт — все задачи выполнены');
    }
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
    const remaining = t.deadline ? Math.round((Date.parse(t.date) - Date.parse(todayKey())) / 86400000) : 0;
    const countdown = remaining < 0 ? `Просрочено на ${-remaining} дн.` : remaining === 0 ? 'Срок сегодня' : `До срока ${remaining} дн.`;
    const meta = (t.time || t.place || t.hearing || t.agreementNumber || t.deadline) ? h('div', { class: 'task__meta' },
      t.time ? h('span', { class: 'task__time', text: t.time }) : null,
      t.place ? h('span', { class: 'task__place', text: t.place }) : null,
      t.hearing ? h('span', {}, t.hearing) : null,
      t.deadline ? h('span', { class: 'deadline-chip' }, t.done ? 'Срок закрыт' : countdown) : null,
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
  const readKey = k => { try { return JSON.parse(window.ReestrStore.getItem(k) || 'null'); } catch (e) { return null; } };
  const readAgreements = () => readKey(AGR_KEY);
  const snapshot = () => {
    // Read the latest saved state, including changes made in another tab.
    const read = key => JSON.parse(window.ReestrStore.getItem(key) || 'null');
    const taskDb = read(STORE_KEY);
    return { version: 3, exportedAt: new Date().toISOString(), tasks: taskDb?.tasks || [],
      newPrio: taskDb?.newPrio, agreements: read(AGR_KEY), requisites: read(REQ_KEY), practice: read(PRACTICE_KEY),
      appearance: read('jarvis-cabinet-appearance') };
  };
  window.ReestrMemory = { snapshot };
  function exportData() {
    let payload;
    try { payload = snapshot(); }
    catch { toast('Не удалось прочитать данные для файла памяти'); return; }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `reestr-del-memory-${todayKey()}.json` });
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
        const req = data?.requisites && typeof data.requisites === 'object' && !Array.isArray(data.requisites) ? data.requisites : null;
        const practice = data?.practice;
        const views = ['requests', 'incoming', 'orders', 'important'];
        const hasPractice = practice && typeof practice === 'object' && !Array.isArray(practice)
          && views.every(v => practice[v] === undefined || (Array.isArray(practice[v])
            && practice[v].every(r => r && typeof r.id === 'string' && typeof r.subject === 'string'
              && typeof r.contact === 'string' && typeof r.notes === 'string' && Number.isSafeInteger(r.number))))
          && (practice.counters === undefined || (practice.counters && typeof practice.counters === 'object'
            && views.every(v => practice.counters[v] === undefined || Number.isSafeInteger(practice.counters[v]))));
        const appearance = data?.appearance && typeof data.appearance === 'object' && !Array.isArray(data.appearance);
        if (!tasks.length && !agrCount && !req && !hasPractice && !appearance) { toast('В файле нет данных для восстановления'); return; }
        const merge = (existing, incoming, key = r => r.id) => {
          const have = new Set(existing.map(key));
          const result = [...existing];
          for (const record of incoming) {
            const id = key(record);
            if (id && !have.has(id)) { have.add(id); result.push(record); }
          }
          return result;
        };
        const current = snapshot();
        const writes = new Map();
        if (tasks.length) writes.set(STORE_KEY, {
          version: 1, tasks: merge(current.tasks, tasks), newPrio: current.newPrio || data.newPrio || state.newPrio,
        });
        if (agrCount) {
          const old = current.agreements || { version: 1, items: [], lastAdvocate: '' };
          const imported = agr.items.filter(a => a && typeof a.id === 'string' && typeof a.number === 'string');
          const restored = merge(old.items, imported);
          const importedById = new Map(imported.map(a => [a.id, a]));
          const entryId = e => e.id || JSON.stringify([e.kind, e.date, e.text, e.amount]);
          const existing = old.items.map(a => {
            const candidate = importedById.get(a.id);
            if (!candidate || candidate.number.toLowerCase() !== a.number.toLowerCase() || !Array.isArray(candidate.entries)) return a;
            const prior = Array.isArray(a.entries) ? a.entries : [];
            const entries = merge(prior, candidate.entries.filter(e => e && typeof e.kind === 'string'
              && typeof e.date === 'string' && typeof e.text === 'string' && Number.isSafeInteger(e.amount)), entryId);
            return entries.length > prior.length ? { ...a, entries, actPrepared: false, completed: false } : a;
          });
          const numbers = new Set(old.items.map(a => a.number.toLowerCase()));
          const extra = restored.slice(old.items.length).filter(a => {
            const n = a.number.toLowerCase();
            if (numbers.has(n)) return false;
            numbers.add(n); return true;
          });
          writes.set(AGR_KEY, { ...old, items: [...existing, ...extra], lastAdvocate: old.lastAdvocate || agr.lastAdvocate || '' });
        }
        if (req) writes.set(REQ_KEY, { ...req, ...current.requisites });
        if (!current.appearance && appearance) writes.set('jarvis-cabinet-appearance', data.appearance);
        if (hasPractice) {
          const old = current.practice || {};
          const result = { ...old, counters: { ...old.counters } };
          for (const v of views) {
            const existing = old[v] || [];
            const numbers = new Set(existing.map(r => r.number));
            const restored = merge(existing, practice[v] || []);
            result[v] = [...existing, ...restored.slice(existing.length).filter(r => {
              if (numbers.has(r.number)) return false;
              numbers.add(r.number); return true;
            })];
            result.counters[v] = Math.max(old.counters?.[v] || 0, practice.counters?.[v] || 0);
          }
          if (Array.isArray(practice.orderBatches)) {
            result.orderBatches = window.ReestrOrderBatches.restore(old.orderBatches || [], practice.orderBatches);
          }
          if (practice.templates && typeof practice.templates === 'object') {
            const templates = { ...old.templates };
            for (const kind of window.ReestrForms.kinds) {
              const candidate = practice.templates[kind];
              if (!templates[kind] && window.ReestrForms.validTemplate(candidate)) templates[kind] = candidate;
            }
            result.templates = templates;
          }
          writes.set(PRACTICE_KEY, result);
        }
        if (!confirm('Добавить отсутствующие записи, пачки ордеров и бланки из файла памяти? Текущие данные сохранятся.')) return;
        const originals = new Map();
        try {
          for (const [key, value] of writes) {
            originals.set(key, window.ReestrStore.getItem(key));
            window.ReestrStore.setItem(key, JSON.stringify(value));
          }
        } catch (error) {
          for (const [key, value] of originals) {
            if (value === null) window.ReestrStore.removeItem(key);
            else window.ReestrStore.setItem(key, value);
          }
          throw error;
        }
        reloadMemory();
        window.dispatchEvent(new Event('memory:changed'));
        toast('Файл памяти обработан. Существующие записи сохранены.');
      } catch (e) { toast('Не удалось восстановить данные из файла памяти'); }
    };
    reader.readAsText(file, 'utf-8');
  }

  function reloadMemory() {
    load();
    render();
    for (const event of ['tasks:changed','agreements:reload','requisites:reload','practice:reload','appearance:reload']) {
      window.dispatchEvent(new Event(event));
    }
  }
  window.addEventListener('storage', event => {
    if (event.key === null || [STORE_KEY, AGR_KEY, REQ_KEY, PRACTICE_KEY, 'jarvis-cabinet-appearance'].includes(event.key)) {
      reloadMemory();
    }
  });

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

  const quick = $('quickDialog'), quickForm = $('quickForm'), quickError = $('quickError');
  const agreementCard = $('agrCard');
  function openQuick(preselected = '') {
    quickForm.reset();
    quickError.hidden = true;
    const records = readAgreements()?.items;
    const options = (Array.isArray(records) ? records : []).filter(a => a?.id && a.number)
      .map(a => new Option(`№ ${a.number} · ${a.client || ''}`, a.id));
    const select = quickForm.elements.agreement;
    select.replaceChildren(new Option('Без соглашения', ''), ...options);
    if (options.some(option => option.value === preselected)) {
      select.value = preselected;
      quickForm.elements.kind.value = 'work';
    }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'местное время';
    $('quickHint').textContent = `Проверьте распознанную дату и время перед сохранением. Часовой пояс — ${zone}.`;
    quick.showModal();
  }
  function parseDraftDate(text) {
    const today = new Date();
    const days = { 'воскресенье':0, 'понедельник':1, 'вторник':2, 'среду':3,
      'четверг':4, 'пятницу':5, 'субботу':6 };
    const mentions = [...text.toLowerCase().matchAll(/(?:^|\s)(сегодня|завтра|послезавтра|в\s+(?:воскресенье|понедельник|вторник|среду|четверг|пятницу|субботу))(?=$|[\s,.!?])/g)];
    let date = '';
    if (mentions.length === 1) {
      const token = mentions[0][1];
      const offset = token === 'сегодня' ? 0 : token === 'завтра' ? 1 : token === 'послезавтра' ? 2 :
        (days[token.replace(/^в\s+/, '')] - today.getDay() + 7) % 7 || 7;
      date = addDays(keyOf(today), offset);
    }
    const times = [...text.matchAll(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?=$|[\s,.!?])/g)];
    return { date, time: times.length === 1 ? `${times[0][1].padStart(2, '0')}:${times[0][2]}` : '' };
  }
  $('quickOpen').addEventListener('click', () => openQuick());
  $('agrQuickOpen').addEventListener('click', () => openQuick(agreementCard.dataset.agreement));
  $('quickClose').addEventListener('click', () => quick.close());
  quickForm.addEventListener('submit', event => {
    event.preventDefault();
    const { kind, agreement, description } = Object.fromEntries(new FormData(quickForm));
    const linked = kind === 'work' || kind === 'expense';
    if (linked && !agreement) {
      quickError.textContent = 'Для работы или расхода выберите соглашение.';
      quickError.hidden = false;
      quickForm.elements.agreement.focus();
      return;
    }
    const draft = { kind, agreement, text: description.trim(), ...parseDraftDate(description) };
    if (linked) {
      if (!window.ReestrAgreements.openDraft(draft)) {
        quickError.textContent = 'Соглашение недоступно. Откройте список заново.';
        quickError.hidden = false;
        return;
      }
      quick.close();
      agreementCard.querySelector('.agr-entry-form input[required]:not([type=date])')?.focus();
    } else {
      quick.close();
      if (agreementCard.open) agreementCard.close();
      window.ReestrTasks.openDraft(draft);
    }
  });

  function renderOverview() {
    const today = todayKey();
    const hearings = state.tasks.filter(t => t.hearing && !t.done && t.date >= today);
    const overdue = state.tasks.filter(t => !t.done && t.date < today);
    const rows = readAgreements()?.items;
    const acts = (Array.isArray(rows) ? rows : []).filter(a => a?.completed && !a.actPrepared);
    $('todayOverview').replaceChildren(
      h('a', { href: '#/calendar' }, h('strong', {}, String(hearings.length)), h('span', {}, 'Ближайшие заседания')),
      h('a', { href: '#/', onclick: event => { event.preventDefault(); window.ReestrTasks.openDay(today); $('carry').scrollIntoView(); } },
        h('strong', {}, String(overdue.length)), h('span', {}, 'Просроченные задачи')),
      h('a', { href: '#/agreements' }, h('strong', {}, String(acts.length)), h('span', {}, 'Акты к подготовке')));
  }
  window.addEventListener('memory:changed', renderOverview);
  window.addEventListener('route', event => { if (event.detail.view === 'planner') renderOverview(); });
  window.addEventListener('storage', renderOverview);

  const reminderBanner = $('reminderBanner');
  const reminderKey = 'jarvis-reminders-seen:' + (window.ReestrAccount?.account.id || 'desktop');
  const seenReminders = new Map();
  let reminderDate = '';
  let scannedAt = Date.now() - 15_000;
  $('reminderDismiss').addEventListener('click', () => { reminderBanner.hidden = true; });
  $('reminderOpen').addEventListener('click', () => {
    window.ReestrTasks.openDay(reminderDate);
    location.hash = '#/';
    reminderBanner.hidden = true;
  });
  function checkReminders() {
    const now = Date.now();
    const previous = Math.max(now - 5 * 60_000, Math.min(scannedAt, now - 1));
    scannedAt = now;
    const lead = window.ReestrSound.lead();
    if (lead === null) return;
    try {
      for (const [id, at] of JSON.parse(localStorage.getItem(reminderKey) || '[]')) {
        if (typeof id === 'string' && Number.isFinite(at)) seenReminders.set(id, at);
      }
    } catch { /* use the current tab's deduplication */ }
    for (const [id, at] of seenReminders) {
      if (at < now - 7 * 86400_000) seenReminders.delete(id);
    }
    const due = [];
    for (const task of state.tasks) {
      if (task.done || !/^\d{4}-\d{2}-\d{2}$/.test(task.date) || !/^\d{2}:\d{2}$/.test(task.time || '')) continue;
      const scheduled = Date.parse(`${task.date}T${task.time}`);
      const at = scheduled - lead * 60_000;
      const key = `${task.id}|${task.date}|${task.time}|${lead}`;
      if (at > previous && at <= now && !seenReminders.has(key)) {
        due.push(task);
        seenReminders.set(key, now);
      }
    }
    if (!due.length) return;
    try { localStorage.setItem(reminderKey, JSON.stringify([...seenReminders].slice(-2048))); } catch { /* tab state still works */ }
    due.sort((a,b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    reminderDate = due[0].date;
    $('reminderText').textContent = due.length === 1 ? `${due[0].time} · ${due[0].text}` :
      `${due.length} событий. Ближайшее в ${due[0].time} · ${due[0].text}`;
    reminderBanner.hidden = false;
    void window.ReestrSound.remind();
  }
  setInterval(checkReminders, 8_000);
  window.addEventListener('focus', checkReminders);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });
  window.addEventListener('reminders:changed', () => {
    scannedAt = Date.now() - 1_000;
    if (window.ReestrSound.lead() === null) reminderBanner.hidden = true;
    else checkReminders();
  });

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
