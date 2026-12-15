(() => {
  'use strict';
  const key = 'jarvis-practice-v1';
  const views = {
    requests: { title: 'Адвокатские запросы', subject: 'Тема запроса', contact: 'Кому направлен', states: ['Черновик', 'Направлен', 'Получен ответ'] },
    incoming: { title: 'Входящая корреспонденция', subject: 'Тема письма', contact: 'Отправитель', states: ['Получено', 'В работе', 'Обработано'] },
    orders: { title: 'Реестр ордеров', subject: 'Поручение', contact: 'Учреждение или суд', states: ['Черновик', 'Зарегистрирован'] },
    important: { title: 'Важное', subject: 'Название ссылки', contact: 'Адрес ссылки' },
  };
  const body = document.getElementById('practiceBody');
  const title = document.getElementById('practiceTitle');
  let view, editing;

  function node(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k,v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k === 'click') el.addEventListener('click', v);
      else el.setAttribute(k, v);
    }
    el.append(...children);
    return el;
  }
  const button = (text, click, primary = false) => node('button', {
    class: 'btn btn--' + (primary ? 'primary' : 'ghost'), type: 'button', click,
  }, text);
  const read = () => JSON.parse(window.ReestrStore.getItem(key) || '{}');
  const field = (label, input) => node('label', { class: 'field' }, label, input);
  const date = () => new Date().toLocaleDateString('sv-SE');
  const agreements = () => JSON.parse(window.ReestrStore.getItem('jarvis-agreements-v1') || '{"items":[]}').items;
  function httpUrl(value) {
    try { const url = new URL(value); return /^(https?):$/.test(url.protocol) && !url.username && !url.password ? url.href : null; }
    catch { return null; }
  }

  function printOrder(item) {
    const print = document.getElementById('agrPrint');
    print.replaceChildren(node('img', { class: 'print-brand', src: 'brand-mark.png', alt: 'Кабинет адвоката' }),
      node('h1', {}, 'Карточка ордера · черновик'),
      node('p', {}, `Внутренний № ${item.number} · ${item.date}`),
      node('p', {}, `Соглашение ${item.agreementNumber || 'не указано'}`),
      node('p', {}, item.subject), node('p', {}, item.contact),
      node('p', {}, 'Для регистрации и проверки. Карточка не заменяет ордер установленной формы.'));
    document.body.classList.add('printing-agreement');
    print.hidden = false;
    try { window.print(); }
    finally { print.hidden = true; print.replaceChildren(); document.body.classList.remove('printing-agreement'); }
  }

  function render() {
    const config = views[view];
    title.textContent = config.title;
    const list = read()[view] || [];
    const item = list.find(r => r.id === editing);
    const link = view === 'important';
    const input = (required, max, value = '', type = 'text') => node('input', {
      type, class: 'field__input', maxlength: String(max), value, ...(required ? { required: '' } : {}),
    });
    const subject = input(true, 180, item?.subject);
    const contact = input(link, 500, item?.contact, link ? 'url' : 'text');
    const when = input(true, 10, item?.date || date(), 'date');
    const agreement = node('select', { class: 'field__input' }, node('option', { value: '' }, 'Без соглашения'));
    if (!link) {
      for (const a of agreements()) if (a?.id && a.number)
        agreement.append(node('option', { value: a.id }, `№ ${a.number} · ${a.client || ''}`));
      if (item?.agreement && ![...agreement.options].some(o => o.value === item.agreement))
        agreement.append(node('option', { value: item.agreement }, `№ ${item.agreementNumber} · архив`));
      agreement.value = item?.agreement || '';
    }
    const states = node('select', { class: 'field__input' }, ...(config.states || []).map(s => node('option', { value: s }, s)));
    if (item?.status) states.value = item.status;
    const notes = node('textarea', { class: 'field__input', maxlength: '1000', rows: '2' }, item?.notes || '');
    const error = node('p', { class: 'form-error', role: 'alert' });
    const submit = node('button', { type: 'submit', class: 'btn btn--primary' }, 'Сохранить');
    const form = node('form', { class: 'practice-grid' },
      field(config.subject, subject), field(config.contact, contact),
      ...link ? [] : [field('Дата', when), field('Соглашение', agreement), field('Статус', states)],
      field('Примечание', notes), node('div', { class: 'agr-card-actions field--wide' },
        submit, ...(item ? [button('Отмена', () => { editing = null; render(); })] : []), error));
    if (view === 'orders') subject.setAttribute('list', 'assignments');
    form.addEventListener('submit', event => {
      event.preventDefault();
      const target = link ? httpUrl(contact.value.trim()) : contact.value.trim();
      if (!subject.value.trim() || (link && !target)) { error.textContent = 'Проверьте название и адрес HTTP или HTTPS.'; return; }
      try {
        const db = read();
        const records = db[view] || [];
        const current = item && records.find(r => r.id === item.id);
        if (item && !current) throw new Error('Запись изменилась');
        const counters = db.counters ||= {};
        const next = Math.max(counters[view] || 0, ...records.map(r => Number(r.number) || 0)) + 1;
        const value = { id: current?.id || crypto.randomUUID(), number: current?.number || next,
          subject: subject.value.trim(), contact: target, notes: notes.value.trim() };
        if (!link) Object.assign(value, { date: when.value, status: states.value, agreement: agreement.value,
          agreementNumber: agreements().find(a => a.id === agreement.value)?.number ||
            (agreement.value && agreement.value === current?.agreement ? current.agreementNumber : '') });
        db[view] = current ? records.map(r => r.id === current.id ? value : r) : [...records, value];
        if (!current) counters[view] = next;
        window.ReestrStore.setItem(key, JSON.stringify(db));
        window.dispatchEvent(new Event('memory:changed'));
      } catch { error.textContent = 'Не удалось сохранить. Проверьте хранилище браузера и обновите страницу.'; return; }
      editing = null;
      render();
    });
    const search = input(false, 120, '', 'search');
    const results = node('div', { class: 'practice-records' });
    function showResults() {
      const q = search.value.trim().toLowerCase();
      const matching = [...list].reverse().filter(r => [r.number,r.subject,r.contact,r.status,r.date,r.agreementNumber,r.notes]
        .some(value => String(value ?? '').toLowerCase().includes(q)));
      results.replaceChildren(...matching.map(r => {
        const href = link && httpUrl(r.contact);
        const headline = href ? node('a', { href, target: '_blank', rel: 'noopener noreferrer' }, r.subject) :
          node('strong', {}, link ? r.subject : `№ ${r.number} · ${r.subject}`);
        return node('article', { class: 'panel practice-panel practice-record' },
          node('div', {}, headline,
            node('p', {}, (link ? [r.contact] : [r.date, r.status, r.contact,
              r.agreementNumber ? `Соглашение № ${r.agreementNumber}` : '']).filter(Boolean).join(' · ')),
            ...(r.notes ? [node('p', {}, r.notes)] : [])),
          node('div', { class: 'practice-actions' }, button('Изменить', () => { editing = r.id; render(); body.querySelector('input').focus(); }),
            ...(view === 'orders' ? [button('Печать карточки', () => printOrder(r))] : [])));
      }));
      if (!matching.length) results.append(node('p', { class: 'empty' }, q ? 'Ничего не найдено.' : 'Записей пока нет.'));
    }
    search.addEventListener('input', showResults);
    body.replaceChildren(node('div', { class: 'panel practice-panel' },
      node('h2', { class: 'section-title' }, item ? 'Редактирование' : link ? 'Добавить ссылку' : view === 'orders' ? 'Карточки ордеров по поручениям' : 'Новая запись'),
      ...(view === 'orders' ? [node('p', {}, 'Локальная нумерация карточек. Печать доступна для внутреннего черновика.')] : []), form),
    field('Поиск по записям', search), results);
    showResults();
  }

  function show() {
    try { render(); }
    catch { body.replaceChildren(node('p', { role: 'alert' }, 'Не удалось прочитать реестр. Проверьте резервную копию.')); }
  }
  window.addEventListener('route', event => {
    view = event.detail.view;
    editing = null;
    if (Object.hasOwn(views, view)) show();
  });
  window.addEventListener('practice:reload', () => {
    if (Object.hasOwn(views, view)) { editing = null; show(); }
  });
})();
