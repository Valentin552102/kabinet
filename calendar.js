/* Календарь занятости: месяц (сетка с задачами по времени) и год (12 месяцев, дни подсвечены по загрузке).
   Задачи берёт из app.js (window.ReestrTasks). Щелчок по дню — открыть его в «Делах на день». */
(() => {
  'use strict';

  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const PRIO = ['urgent', 'secondary', 'later'];
  const MODE_KEY = 'jarvis-cal-mode';

  const pad = n => String(n).padStart(2, '0');
  const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayKey = () => keyOf(new Date());

  const $ = id => document.getElementById(id);
  const el = { title: $('calTitle'), grid: $('calGrid'), month: $('calMonth'), year: $('calYear'), total: $('calTotal'), modes: document.querySelector('.cal-mode') };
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

  const now = new Date();
  let saved = 'month';
  try { saved = window.ReestrStore.getItem(MODE_KEY) || 'month'; } catch (e) { /* без хранилища — месяц */ }
  const cal = { mode: saved === 'year' ? 'year' : 'month', y: now.getFullYear(), m: now.getMonth() };

  const tasks = () => (window.ReestrTasks ? window.ReestrTasks.all() : []);
  function byDate(list) {
    const map = new Map();
    list.forEach(t => { if (!map.has(t.date)) map.set(t.date, []); map.get(t.date).push(t); });
    return map;
  }
  const byTime = (a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || PRIO.indexOf(a.priority) - PRIO.indexOf(b.priority);
  function openDay(k) { window.ReestrTasks.openDay(k); location.hash = '#/'; }

  // ── Месяц ──────────────────────────────────────────
  function renderMonth() {
    const offset = (new Date(cal.y, cal.m, 1).getDay() + 6) % 7;          // с понедельника
    const daysInMonth = new Date(cal.y, cal.m + 1, 0).getDate();
    const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
    const map = byDate(tasks()), today = todayKey();
    let total = 0, done = 0, busy = 0;
    const MAX = 4;
    const nodes = [];
    for (let i = 0; i < cells; i++) {
      const d = new Date(cal.y, cal.m, 1 - offset + i);
      const k = keyOf(d), inMonth = d.getMonth() === cal.m;
      const list = (map.get(k) || []).slice().sort(byTime);
      const nDone = list.filter(t => t.done).length;
      if (inMonth) { total += list.length; done += nDone; if (list.length) busy++; }
      const label = `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}: ${list.length ? `задач ${list.length}` : 'свободно'}`;
      nodes.push(h('button', {
          type: 'button', 'aria-label': label, title: label,
          class: `cal-day${inMonth ? '' : ' is-out'}${k === today ? ' is-today' : ''}${list.length ? ' is-busy' : ''}`,
          onclick: () => openDay(k) },
        h('span', { class: 'cal-day__top' },
          h('span', { class: 'cal-day__num', text: String(d.getDate()) }),
          list.length ? h('span', { class: 'cal-day__cnt', text: `${nDone}/${list.length}` }) : null),
        list.slice(0, MAX).map(t => h('span', {
            class: `cal-ev cal-ev--${t.priority}${t.done ? ' is-done' : ''}`,
            title: [t.time, t.text, t.place, t.hearing, t.agreementNumber && `Соглашение № ${t.agreementNumber}`].filter(Boolean).join(' · ') },
          t.time ? h('b', { text: `${t.time} ` }) : null, t.text, t.hearing ? ` · ${t.hearing}` : null)),
        list.length > MAX ? h('span', { class: 'cal-more', text: `ещё ${list.length - MAX}` }) : null));
    }
    el.grid.replaceChildren(...nodes);
    el.title.textContent = `${MONTHS[cal.m]} ${cal.y}`;
    el.total.textContent = total
      ? `За месяц задач: ${total}, выполнено: ${done}, занятых дней: ${busy}.`
      : 'В этом месяце задач пока нет — нажмите «＋ Новая задача».';
  }

  // ── Год ────────────────────────────────────────────
  function renderYear() {
    const map = byDate(tasks()), today = todayKey();
    let total = 0, busy = 0;
    const blocks = MONTHS.map((name, m) => {
      const offset = (new Date(cal.y, m, 1).getDay() + 6) % 7;
      const dim = new Date(cal.y, m + 1, 0).getDate();
      let mCount = 0;
      const cells = WD.map(w => h('span', { class: 'ym__wd', text: w }));
      for (let i = 0; i < offset; i++) cells.push(h('span'));
      for (let d = 1; d <= dim; d++) {
        const k = keyOf(new Date(cal.y, m, d));
        const n = (map.get(k) || []).length;
        mCount += n; if (n) busy++;
        const lvl = n === 0 ? '' : n <= 2 ? ' l1' : n <= 4 ? ' l2' : ' l3';
        const label = `${d} ${MONTHS_GEN[m]}: ${n ? `задач ${n}` : 'свободно'}`;
        cells.push(h('button', { type: 'button', class: `yd${lvl}${k === today ? ' is-today' : ''}`, title: label, 'aria-label': label,
          onclick: () => openDay(k) }, String(d)));
      }
      total += mCount;
      return h('div', { class: 'ym' },
        h('button', { type: 'button', class: 'ym__title', title: 'Открыть месяц', onclick: () => { cal.m = m; setMode('month'); } },
          name, h('span', { text: mCount ? `задач ${mCount}` : '' })),
        h('div', { class: 'ym__grid' }, cells));
    });
    el.year.replaceChildren(...blocks);
    el.title.textContent = `${cal.y} год`;
    el.total.textContent = total ? `За год задач: ${total}, занятых дней: ${busy}. Светлее — 1–2 задачи, темнее — 3–4, красным — 5 и больше.` : 'В этом году задач пока нет.';
  }

  // ── Режимы и навигация ─────────────────────────────
  function render() {
    el.modes.querySelectorAll('.prio-opt').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === cal.mode)));
    el.month.hidden = cal.mode !== 'month';
    el.year.hidden = cal.mode !== 'year';
    if (cal.mode === 'month') renderMonth(); else renderYear();
  }
  function setMode(mode) {
    cal.mode = mode;
    try { window.ReestrStore.setItem(MODE_KEY, mode); } catch (e) { /* не страшно */ }
    render();
  }
  function shift(dir) {
    if (cal.mode === 'year') cal.y += dir;
    else { cal.m += dir; if (cal.m < 0) { cal.m = 11; cal.y--; } if (cal.m > 11) { cal.m = 0; cal.y++; } }
    render();
  }

  el.modes.addEventListener('click', e => { const b = e.target.closest('.prio-opt'); if (b) setMode(b.dataset.mode); });
  $('calPrev').addEventListener('click', () => shift(-1));
  $('calNext').addEventListener('click', () => shift(1));
  $('calToday').addEventListener('click', () => { const d = new Date(); cal.y = d.getFullYear(); cal.m = d.getMonth(); render(); });
  $('calNewTask').addEventListener('click', () => window.ReestrTasks.openNew(todayKey()));

  window.addEventListener('route', e => { if (e.detail.view === 'calendar') render(); });
  window.addEventListener('tasks:changed', () => { if (document.body.dataset.view === 'calendar') render(); });
})();
