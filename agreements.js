/* Регистрация соглашений — раздел «Соглашения».
   Данные — в localStorage этого браузера (ключ jarvis-agreements-v1), никуда не отправляются. */
(() => {
  'use strict';

  const STORE_KEY = 'jarvis-agreements-v1';
  const CASE_TYPES = [
    { id: 'criminal', label: 'Уголовное' },
    { id: 'civil',    label: 'Гражданское' },
    { id: 'admin',    label: 'Административное' },
    { id: 'arbitration', label: 'Арбитражное' },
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
      const raw = JSON.parse(window.ReestrStore.getItem(STORE_KEY) || 'null');
      db.items = raw && Array.isArray(raw.items) ? raw.items.filter(a => a && a.id && a.number) : [];
      db.lastAdvocate = (raw && raw.lastAdvocate) || '';
    } catch (e) { db.items = []; }
  }
  function save() {
    try {
      window.ReestrStore.setItem(STORE_KEY, JSON.stringify({ version: 1, items: db.items, lastAdvocate: db.lastAdvocate }));
      window.dispatchEvent(new Event('memory:changed'));
      return true;
    }
    catch (e) { toast('Не удалось сохранить: хранилище браузера недоступно'); return false; }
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
    let requisites = window.REESTR_DEFAULTS?.requisites;
    try { requisites = JSON.parse(window.ReestrStore.getItem('jarvis-requisites-v1') || 'null') || requisites; }
    catch { /* use defaults */ }
    el.advocate.value = requisites?.advocate || db.lastAdvocate;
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
    const feeInput = $('fFee');
    const badFee = feeInput.value.trim() && toKopecks(feeInput.value) === null;
    mark(feeInput, !!badFee);
    const defOk = isSelf() || el.defendant.value.trim();
    mark(el.defendant, !defOk); if (!defOk) errs.push('фамилию подзащитного (или нажмите «В отношении себя»)');
    el.types.closest('.casetype').classList.toggle('is-invalid', !caseType); if (!caseType) errs.push('вид дела');
    const msgs = [];
    if (errs.length) msgs.push('Заполните: ' + errs.join(', ') + '.');
    if (dup) msgs.push(`Соглашение № ${num} уже внесено.`);
    if (badFee) msgs.push('Введите сумму гонорара в рублях, максимум два знака после запятой.');
    el.error.textContent = msgs.join(' ');
    el.error.hidden = msgs.length === 0;
    return msgs.length === 0;
  }

  el.form.addEventListener('submit', e => {
    e.preventDefault();
    load();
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
      assignment: $('fAssignment').value.trim(),
      fee: toKopecks($('fFee').value),
      createdAt: Date.now(),
    };
    db.items.push(a);
    db.lastAdvocate = a.advocate;
    if (!save()) { db.items.pop(); load(); return; }
    location.hash = '#/agreements';
    toast(`Соглашение № ${a.number} внесено`);
    openCard(a.id);
  });
  el.form.addEventListener('keydown', e => { if (e.key === 'Escape') location.hash = '#/agreements'; });

  // ── Список ─────────────────────────────────────────
  function remove(id) {
    const i = db.items.findIndex(a => a.id === id); if (i < 0) return;
    const [gone] = db.items.splice(i, 1);
    if (!save()) { db.items.splice(i, 0, gone); return; }
    renderList();
    toast(`Соглашение № ${gone.number} удалено`, 'Вернуть', () => {
      load();
      if (db.items.some(a => a.id === gone.id || a.number.toLowerCase() === gone.number.toLowerCase())) {
        toast('Номер уже занят. Соглашение не восстановлено.'); return;
      }
      db.items.splice(i, 0, gone);
      if (save()) renderList(); else load();
    });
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
      h('td', { class: 'agr-num', 'data-lbl': '№' }, h('button', {
        type: 'button', class: 'btn btn--ghost', 'aria-label': `Открыть соглашение № ${a.number}`,
        onclick: () => openCard(a.id),
      }, a.number)),
      h('td', { class: 'agr-date', 'data-lbl': 'Дата' }, ruDate(a.date)),
      h('td', { 'data-lbl': 'Доверитель' }, a.client),
      h('td', { 'data-lbl': 'Подзащитный' }, a.self ? h('span', { class: 'agr-self', text: 'в отношении себя' }) : a.defendant),
      h('td', { 'data-lbl': 'Вид дела' }, h('span', { class: `tag type--${a.caseType}`, text: typeLabel(a.caseType) })),
      h('td', { 'data-lbl': 'Адвокат' }, a.advocate),
      h('td', { class: 'agr-row-actions' },
        h('button', { class: 'btn btn--ghost', type: 'button', 'aria-label': `Выполненные работы по соглашению № ${a.number}`,
          onclick: () => openCard(a.id, 'work') }, 'Выполненные работы'),
        h('button', { class: 'icon-btn', type: 'button', title: 'Удалить', 'aria-label': `Удалить соглашение № ${a.number}`,
          onclick: () => remove(a.id) }, '✕'))
    )));
    renderReport();
  }
  const report = {
    form: $('agrReportForm'), mode: $('agrReportMode'), year: $('agrReportYear'),
    from: $('agrReportFrom'), to: $('agrReportTo'), category: $('agrReportCategory'),
    counts: $('agrReportCounts'), error: $('agrReportError'),
  };
  const reportTypes = [...CASE_TYPES, { id: 'unclassified', label: 'Без указанного вида' }];
  const caseOptions = types => types.map(type => h('option', { value: type.id }, type.label));
  report.category.append(...caseOptions(reportTypes));
  report.year.value = todayKey().slice(0, 4);
  report.from.value = report.year.value + '-01-01';
  report.to.value = todayKey();

  function reportData() {
    const annual = report.mode.value === 'year';
    const from = annual ? report.year.value + '-01-01' : report.from.value;
    const to = annual ? report.year.value + '-12-31' : report.to.value;
    if ((annual && !report.year.validity.valid) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return null;
    const groups = reportTypes.filter(type => !report.category.value || type.id === report.category.value)
      .map(type => ({ ...type, items: [] }));
    const byId = new Map(groups.map(group => [group.id, group]));
    const records = db.items.filter(a => a.date >= from && a.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.number).localeCompare(String(b.number), 'ru', { numeric: true }));
    for (const a of records) {
      const id = CASE_TYPES.some(type => type.id === a.caseType) ? a.caseType : 'unclassified';
      byId.get(id)?.items.push(a);
    }
    return { from, to, groups, total: groups.reduce((sum, group) => sum + group.items.length, 0) };
  }

  function renderReport() {
    const annual = report.mode.value === 'year';
    for (const [field, hidden] of [[report.year, !annual], [report.from, annual], [report.to, annual]]) {
      field.closest('label').hidden = hidden;
      field.disabled = hidden;
    }
    const data = reportData();
    report.error.textContent = data ? '' : 'Укажите действительный год или даты начала и окончания в правильном порядке.';
    report.form.querySelector('button').disabled = !data;
    report.counts.replaceChildren(...(data ? [
      h('strong', {}, 'Всего — ' + data.total),
      ...data.groups.map(group => h('span', { class: 'tag type--' + group.id }, group.label,
        h('span', { class: 'n' }, String(group.items.length)))),
    ] : []));
  }
  report.form.addEventListener('input', renderReport);
  report.form.addEventListener('submit', event => {
    event.preventDefault();
    load();
    renderReport();
    const data = reportData();
    if (!data) return;
    const blocks = [
      { kind: 'title', text: 'Статистика по реестру соглашений' },
      { text: `Период с ${ruDate(data.from)} по ${ruDate(data.to)} включительно. Всего соглашений — ${data.total}.` },
      { kind: 'heading', text: 'Количество по видам дел' },
      ...data.groups.map(group => ({ text: group.label + ' — ' + group.items.length })),
      ...data.groups.filter(group => group.items.length).flatMap(group => [
        { kind: 'heading', text: group.label },
        ...group.items.map(a => ({ text: `№ ${a.number} от ${ruDate(a.date)}` })),
      ]),
    ];
    window.ReestrWord.download(window.ReestrWord.create(blocks),
      `Статистика соглашений ${ruDate(data.from)} — ${ruDate(data.to)}.docx`);
  });

  const card = $('agrCard');
  const printArea = $('agrPrint');
  const labels = { work: 'Работа', expense: 'Расход', payment: 'Оплата' };
  const sections = { overview: 'Поручение', work: 'Выполненные работы', payment: 'Оплаты', expense: 'Расходы', documents: 'Документы' };
  const workExamples = ['Участие в судебном заседании', 'Посещение СИЗО', 'Подготовка адвокатского запроса',
    'Подготовка жалобы', 'Ознакомление с материалами дела', 'Консультация', 'Отправка корреспонденции'];
  const expenseExamples = ['Билеты', 'ГСМ', 'Почтовые расходы', 'Копирование документов'];
  const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
  const money = n => currency.format(n / 100);
  function toKopecks(value) {
    const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(value.trim());
    return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null;
  }
  function entriesOf(a) {
    return (Array.isArray(a.entries) ? a.entries : []).filter(e => e && Object.hasOwn(labels, e.kind)
      && typeof e.text === 'string' && typeof e.date === 'string' && Number.isSafeInteger(e.amount) && e.amount >= 0);
  }
  function totals(a) {
    const entries = entriesOf(a);
    const sum = (kind, condition = () => true) =>
      entries.filter(e => e.kind === kind && condition(e)).reduce((acc, e) => acc + e.amount, 0);
    return { paid: sum('payment'), expenses: sum('expense'), reimbursed: sum('expense', e => e.reimbursed) };
  }
  const actTitle = a => `Акт выполненных работ по соглашению № ${a.number} от ${ruDate(a.date)}`;
  const actWork = entries => entries.filter(e => e.kind !== 'payment').map((e, i) =>
    `${i + 1}. ${ruDate(e.date)} — ${e.text}${e.kind === 'expense' ?
      `, расход ${money(e.amount)} (${e.reimbursed ? 'возмещён' : 'к возмещению'})` : ''}`);
  function actBlocks(a, work, t) {
    return [
      { kind: 'title', text: actTitle(a) },
      { text: `Доверитель — ${a.client}` },
      { text: `Адвокат — ${a.advocate}` },
      { text: `Поручение — ${a.assignment || 'не указано'}` },
      { kind: 'heading', text: 'Выполненные работы и расходы' },
      ...work.map(text => ({ text })),
      { text: `Гонорар — ${Number.isSafeInteger(a.fee) ? money(a.fee) : 'не указан'}. Получено в счёт гонорара — ${money(t.paid)}.` },
      { text: `Расходы — ${money(t.expenses)}. Возмещено — ${money(t.reimbursed)}. К возмещению — ${money(t.expenses - t.reimbursed)}.` },
      { kind: 'signatures', text: 'Адвокат ____________________    Доверитель ____________________' }];
  }
  const actNodes = blocks => blocks.map(({ kind, text }) =>
    h(kind === 'title' ? 'h1' : kind === 'heading' ? 'h2' : 'p', { class: kind ? `act-${kind}` : '' }, text));
  function documentFilename(label, a) {
    const number = String(a.number).replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 60);
    return `${label} ${number || 'без номера'} от ${ruDate(a.date)}`;
  }
  function agreementFields(a) {
    return {
      AGREEMENT_NUMBER: a.number, AGREEMENT_DATE: ruDate(a.date), ADVOCATE: a.advocate,
      CLIENT: a.client, DEFENDANT: a.self ? a.client : a.defendant, CASE_TYPE: typeLabel(a.caseType),
      ASSIGNMENT: a.assignment, FEE: Number.isSafeInteger(a.fee) ? money(a.fee) : '',
    };
  }
  function actFields(a, work, t) {
    return { ...agreementFields(a), ACT_TITLE: actTitle(a), WORKS: work.join('\n'),
      PAID: money(t.paid), EXPENSES: money(t.expenses), REIMBURSED: money(t.reimbursed),
      OUTSTANDING: money(t.expenses - t.reimbursed) };
  }
  function templateButton(label, kind, fields, name) {
    return h('button', { type: 'button', class: 'btn btn--primary', onclick: async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await window.ReestrForms.exportForm(kind, [fields], name); }
      catch (error) { toast(error instanceof Error ? error.message : 'Не удалось подготовить документ Word'); }
      finally { button.disabled = false; }
    } }, label);
  }
  async function copyAct(blocks, fallback, message) {
    const text = blocks.map(block => block.text).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      fallback.hidden = true;
      message.textContent = 'Текст акта скопирован.';
    } catch {
      fallback.value = text;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      message.textContent = 'Текст выделен. Нажмите Ctrl+C или выберите «Копировать».';
    }
  }
  async function printDocument(a, nodes, section, { branded = true, title = '' } = {}) {
    const originalTitle = document.title;
    printArea.replaceChildren(...(branded ? [h('img', { class: 'print-brand', src: 'brand-mark.png', alt: 'Кабинет адвоката' })] : []), ...nodes);
    if (title) document.title = title;
    card.close();
    document.body.classList.add('printing-agreement');
    printArea.hidden = false;
    try {
      await Promise.allSettled([...printArea.querySelectorAll('img')].map(image => image.decode()));
      window.print();
    }
    finally {
      document.title = originalTitle;
      printArea.hidden = true;
      printArea.replaceChildren();
      document.body.classList.remove('printing-agreement');
      openCard(a.id, section);
    }
  }
  function paymentNodes(a, amount) {
    let data = window.REESTR_DEFAULTS?.requisites || {};
    try { data = JSON.parse(window.ReestrStore.getItem('jarvis-requisites-v1') || 'null') || data; } catch { /* use defaults */ }
    const details = data.requisites || data;
    const qr = data.bankQr;
    const safeQr = typeof qr === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i.test(qr);
    return [h('h1', {}, `Памятка по оплате · соглашение № ${a.number}`),
      h('p', {}, `Доверитель — ${a.client}. Сумма к оплате — ${money(amount)}.`),
      ...[['Получатель', details.name], ['Счёт', details.acc], ['Банк', details.bank], ['БИК', details.bic]]
        .filter(([, value]) => typeof value === 'string' && value).map(([label, value]) => h('p', {}, `${label} — ${value}`)),
      safeQr ? h('img', { src: qr, class: 'agr-bank-qr', alt: 'Сохранённый банковский QR-код' }) :
        h('p', {}, 'Готовый QR-код можно добавить в разделе «Реквизиты».'),
      h('p', {}, 'Перед оплатой проверьте получателя и сумму в приложении банка. Памятка не подтверждает оплату.')];
  }
  function costDraft(a, court, caseNumber, claimed) {
    return [h('p', {}, `В ${court}`), h('p', {}, `Дело № ${caseNumber} · Заявитель: ${a.client}`),
      h('h1', {}, 'Черновик заявления о взыскании судебных расходов'),
      h('p', {}, `Юридическая помощь оказана по соглашению № ${a.number} от ${ruDate(a.date)}.`),
      h('p', {}, `Прошу взыскать судебные расходы в размере ${money(claimed)}.`),
      h('p', {}, 'Дополнить: данные другой стороны, связь расходов с делом, состав и подтверждение заявленной суммы.'),
      h('p', {}, 'Приложения: соглашение, акт и документы об оплате — сверить и перечислить.'),
      h('p', {}, 'Дата _____________    Подпись _____________')];
  }
  function openCard(id, section = 'overview', entryIndex = -1, draft = {}) {
    const index = db.items.findIndex(a => a.id === id);
    if (index < 0) return;
    const a = db.items[index];
    card.dataset.agreement = a.id;
    const entries = entriesOf(a);
    const body = $('agrCardBody');
    $('agrCardTitle').textContent = `Соглашение № ${a.number}`;
    const editing = entries[entryIndex];
    const kind = section;
    const description = h('input', { class: 'field__input', maxlength: '240', required: '' });
    const date = h('input', { class: 'field__input', type: 'date', required: '' });
    date.value = todayKey();
    const amount = h('input', { class: 'field__input', inputmode: 'decimal', maxlength: '14' });
    const amountLabel = h('label', { class: 'field', hidden: '' }, 'Сумма, ₽', amount);
    if (editing) {
      description.value = editing.text;
      date.value = editing.date;
      amount.value = String(editing.amount / 100);
    } else {
      description.value = draft.text || '';
      date.value = draft.date || todayKey();
    }
    amountLabel.hidden = kind === 'work';
    amount.required = kind !== 'work';
    const error = h('p', { class: 'form-error', role: 'alert', hidden: '' });
    const commit = patch => {
      load();
      const latest = db.items.findIndex(item => item.id === id);
      if (latest < 0 || JSON.stringify(a) !== JSON.stringify(db.items[latest])) {
        error.hidden = false;
        error.textContent = 'Карточка изменилась в другой вкладке. Откройте её заново.';
        return;
      }
      db.items[latest] = { ...a, actPrepared: false, ...patch };
      if (save()) openCard(id, section);
      else { db.items[latest] = a; error.hidden = false; error.textContent = 'Изменение не сохранено.'; }
    };
    const form = h('form', { class: 'agr-entry-form', onsubmit: event => {
      event.preventDefault();
      const text = description.value.trim();
      const value = kind === 'work' ? 0 : toKopecks(amount.value);
      if (!text || value === null || (kind !== 'work' && value === 0)) {
        error.hidden = false;
        error.textContent = 'Укажите описание и, для оплаты или расхода, положительную сумму в рублях.';
        return;
      }
      const row = { ...editing, id: editing?.id || uid(), kind, text, amount: value, date: date.value };
      commit({ entries: editing ? entries.map((e, i) => i === entryIndex ? row : e) : [...entries, row],
        completed: kind === 'work' ? false : a.completed });
    } },
    h('label', { class: 'field' }, 'Дата', date),
    h('label', { class: 'field field--wide' }, {work:'Что выполнено', payment:'Платёж или номер квитанции', expense:'За что расход'}[kind] || 'Описание', description),
    amountLabel, h('div', { class: 'agr-buttons field--wide' },
      h('button', { type: 'submit', class: 'btn btn--primary' },
        editing ? 'Сохранить запись' : {work:'Добавить работу', payment:'Добавить оплату', expense:'Добавить расход'}[kind] || 'Сохранить'),
      editing ? h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => openCard(id, section) }, 'Отмена') : null));
    const t = totals(a);
    const metric = (label, value) => h('div', {}, h('span', {}, label), h('strong', {}, value));
    const hasWork = entries.some(e => e.kind === 'work');
    const assignment = h('input', { class: 'field__input', maxlength: '240', list: 'assignments', value: a.assignment || '' });
    const fee = h('input', { class: 'field__input', inputmode: 'decimal', maxlength: '14',
      value: Number.isSafeInteger(a.fee) ? String(a.fee / 100) : '' });
    const category = h('select', { class: 'field__input', required: '' },
      h('option', { value: '' }, 'Выберите вид дела'), ...caseOptions(CASE_TYPES));
    category.value = CASE_TYPES.some(type => type.id === a.caseType) ? a.caseType : '';
    const terms = h('details', {},
      h('summary', {}, 'Уточнить поручение, гонорар и вид дела'),
      h('form', { class: 'agr-entry-form', onsubmit: event => {
        event.preventDefault();
        const value = toKopecks(fee.value);
        if (fee.value.trim() && value === null) {
          fee.setCustomValidity('Введите сумму с точностью до копеек.');
          fee.reportValidity();
          return;
        }
        const changedTerms = assignment.value.trim() !== (a.assignment || '') || value !== (a.fee ?? null);
        commit({ assignment: assignment.value.trim(), fee: value, caseType: category.value,
          completed: changedTerms ? false : a.completed, actPrepared: changedTerms ? false : a.actPrepared });
      } },
      h('label', { class: 'field field--wide' }, 'Поручение', assignment),
      h('label', { class: 'field' }, 'Гонорар, ₽', fee),
      h('label', { class: 'field' }, 'Вид дела', category),
      h('button', { type: 'submit', class: 'btn btn--ghost' }, 'Сохранить условия')));
    fee.addEventListener('input', () => fee.setCustomValidity(''));
    const tabs = h('nav', { class: 'agr-tabs', 'aria-label': 'Разделы соглашения' },
      ...Object.entries(sections).map(([key, name]) => h('button', { type: 'button', class: 'btn btn--ghost',
        'aria-pressed': String(key === section), onclick: () => openCard(id, key) },
      name)));
    const overview = h('div', {},
      h('p', { class: 'agr-assignment' }, a.assignment || 'Поручение не указано'),
      terms,
      h('div', { class: 'agr-metrics' },
        metric('Гонорар', Number.isSafeInteger(a.fee) ? money(a.fee) : 'Не указан'),
        metric('Получено в счёт гонорара', money(t.paid)),
        metric('Расходы к возмещению', money(t.expenses - t.reimbursed)),
        metric('Возмещённые расходы', money(t.reimbursed))),
      h('button', { type: 'button', class: 'btn btn--primary', onclick: () => openCard(id, 'work') }, 'Добавить выполненную работу'));
    const ledger = entries.map((e, i) => ({ e, i })).filter(({ e }) => e.kind === kind);
    const journal = h('div', {},
      h('h3', {}, sections[section] || ''),
      kind === 'work' || kind === 'expense' ? h('div', { class: 'agr-buttons agr-shortcuts' },
        ...(kind === 'work' ? workExamples : expenseExamples).map(example => h('button', { type: 'button', class: 'btn btn--ghost',
          onclick: () => { description.value = example; description.focus(); } }, example))) : null,
      form, error,
      ledger.length ? h('ul', { class: 'agr-ledger' }, ...ledger.map(({ e, i }) => {
        const toggle = h('input', { type: 'checkbox', onchange: () =>
          commit({ entries: entries.map((item, pos) => pos === i ? { ...item, reimbursed: toggle.checked } : item) }) });
        toggle.checked = !!e.reimbursed;
        return h('li', {},
          h('div', {}, h('small', {}, ruDate(e.date)), h('p', {}, e.text)),
          e.kind !== 'work' ? h('strong', {}, money(e.amount)) : null,
          e.kind === 'expense' ? h('label', {}, toggle, ' Возмещён') : null,
          h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => openCard(id, section, i) }, 'Изменить'),
          h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => {
            if (window.confirm(`Удалить запись «${e.text}»?`)) {
              commit({ entries: entries.filter((_, pos) => pos !== i), completed: kind === 'work' ? false : a.completed });
            }
          } }, 'Удалить'));
      })) : h('p', { class: 'agr-meta' }, 'Записей пока нет.'),
      section === 'work' && hasWork ? h('div', { class: 'agr-card-actions' }, h('button', {
        type: 'button', class: 'btn btn--primary', onclick: () => commit({ completed: !a.completed }),
      }, a.completed ? 'Вернуть в работу' : 'Отметить поручение исполненным'),
      a.completed ? h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => openCard(id, 'documents') }, 'Перейти к акту') : null) : null);
    const receiptAmount = h('input', { class: 'field__input', inputmode: 'decimal', maxlength: '14', required: '' });
    const receipt = h('details', {}, h('summary', {}, 'Подготовить памятку по оплате с QR'),
      h('form', { class: 'agr-entry-form', onsubmit: event => {
        event.preventDefault();
        const value = toKopecks(receiptAmount.value);
        if (value > 0) printDocument(a, paymentNodes(a, value), 'payment');
        else { receiptAmount.setCustomValidity('Укажите положительную сумму в рублях.'); receiptAmount.reportValidity(); }
      } }, h('label', { class: 'field' }, 'Сумма платежа, ₽', receiptAmount),
      h('button', { type: 'submit', class: 'btn btn--primary' }, 'Открыть печать')));
    receiptAmount.addEventListener('input', () => receiptAmount.setCustomValidity(''));
    const court = h('input', { class: 'field__input', required: '', maxlength: '180' });
    const caseNumber = h('input', { class: 'field__input', required: '', maxlength: '60' });
    const claim = h('input', { class: 'field__input', required: '', inputmode: 'decimal', maxlength: '14' });
    claim.addEventListener('input', () => claim.setCustomValidity(''));
    const courtForm = h('details', {}, h('summary', {}, 'Черновик заявления о судебных расходах'),
      h('form', { class: 'agr-entry-form', onsubmit: event => {
        event.preventDefault();
        const value = toKopecks(claim.value);
        if (!court.value.trim() || !caseNumber.value.trim() || !(value > 0)) {
          claim.setCustomValidity('Проверьте суд, номер дела и положительную сумму.'); claim.reportValidity(); return;
        }
        printDocument(a, costDraft(a, court.value.trim(), caseNumber.value.trim(), value), 'documents');
      } }, h('label', { class: 'field' }, 'Наименование суда', court),
      h('label', { class: 'field' }, 'Номер дела', caseNumber),
      h('label', { class: 'field' }, 'Сумма к взысканию, ₽', claim),
      h('button', { type: 'submit', class: 'btn btn--primary' }, 'Печать черновика заявления')));
    [court, caseNumber].forEach(field => field.addEventListener('input', () => claim.setCustomValidity('')));
    const work = actWork(entries);
    const blocks = actBlocks(a, work, t);
    const actName = documentFilename('Акт выполненных работ по соглашению', a);
    const hasActTemplate = window.ReestrForms.hasTemplate('act');
    const copyFallback = h('textarea', { class: 'field__input', 'aria-label': 'Текст акта для копирования', rows: '8', readonly: '', hidden: '' });
    const copyMessage = h('p', { class: 'agr-meta', role: 'status' });
    const documentPane = h('div', {},
      h('h3', {}, 'Соглашение'),
      window.ReestrForms.hasTemplate('agreement') ?
        templateButton('Скачать соглашение в Word', 'agreement', agreementFields(a), documentFilename('Соглашение', a)) :
        h('a', { href: '#/templates', onclick: () => card.close() }, 'Загрузить бланк соглашения'),
      h('h3', {}, 'Акт выполненных работ'),
      !a.completed || !hasWork ? h('p', {}, 'Добавьте работу и отметьте поручение исполненным, чтобы сформировать акт.') :
        !a.actPrepared ? h('button', { class: 'btn btn--primary', type: 'button', onclick: () => commit({ actPrepared: true }) }, 'Сформировать акт выполненных работ') :
          h('div', {},
            h('div', { class: 'agr-buttons act-actions' },
              hasActTemplate ? templateButton('Скачать Word на бланке', 'act', actFields(a, work, t), actName) :
                h('button', { class: 'btn btn--primary', type: 'button',
                  onclick: () => window.ReestrWord.download(window.ReestrWord.create(blocks), actName + '.docx') }, 'Скачать Word'),
              h('button', { class: 'btn btn--ghost', type: 'button',
                onclick: () => printDocument(a, actNodes(blocks), 'documents', { branded: false, title: actName }) },
              hasActTemplate ? 'PDF стандартной формы' : 'Сохранить PDF'),
              h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => copyAct(blocks, copyFallback, copyMessage) }, 'Скопировать текст')),
            hasActTemplate ? h('p', { class: 'agr-meta' }, 'Чтобы получить PDF на Вашем бланке, откройте скачанный файл в Word и сохраните его как PDF.') :
              h('a', { href: '#/templates', onclick: () => card.close() }, 'Загрузить бланк акта'),
            copyMessage, copyFallback,
            h('div', { class: 'agr-document-preview' }, ...actNodes(blocks)),
            courtForm));
    body.replaceChildren(
      h('p', { class: 'agr-meta' }, `${ruDate(a.date)} · ${a.client} · ${typeLabel(a.caseType)} · ${a.completed ? 'Исполнено' : 'В работе'}`),
      h('ol', { class: 'agreement-steps', 'aria-label': 'Этапы соглашения' },
        h('li', { class: 'step-done' }, 'Соглашение'),
        h('li', { class: a.completed ? 'step-done' : 'step-current', ...(a.completed ? {} : { 'aria-current': 'step' }) }, 'Работы'),
        h('li', { class: a.actPrepared ? 'step-done' : a.completed ? 'step-current' : '', ...(a.completed && !a.actPrepared ? { 'aria-current': 'step' } : {}) }, 'Акт'),
        h('li', { class: a.actPrepared ? 'step-current' : '', ...(a.actPrepared ? { 'aria-current': 'step' } : {}) }, 'Заявление')),
      tabs,
      section === 'overview' ? overview : section === 'documents' ? documentPane : journal,
      section === 'payment' ? receipt : null);
    if (!card.open) card.showModal();
    if (draft.text || draft.date) description.focus();
  }

  window.ReestrAgreements = {
    openDraft(draft) {
      load();
      if (!db.items.some(a => a.id === draft.agreement)) return false;
      openCard(draft.agreement, draft.kind, -1, draft);
      return true;
    },
  };

  el.search.addEventListener('input', renderList);

  // После загрузки резервной копии (app.js) — перечитать данные
  window.addEventListener('agreements:reload', () => { load(); renderList(); });

  load();
  window.addEventListener('route', route);
})();
