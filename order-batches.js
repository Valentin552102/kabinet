(() => {
  'use strict';
  const key = 'jarvis-practice-v1';
  const maxNumber = 999999999;
  const maxPrintCount = 500;
  const host = document.getElementById('orderBatches');
  const read = () => JSON.parse(window.ReestrStore.getItem(key) || '{}');
  const today = () => new Date().toLocaleDateString('sv-SE');
  const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const displayDate = value => value.split('-').reverse().join('.');
  const count = batch => batch.last - batch.first + 1;
  const number = (value, width = 6) => String(value).padStart(width, '0');
  const range = batch => `${number(batch.first, batch.width)}–${number(batch.last, batch.width)}`;
  const overlaps = (a, b) => a.first <= b.last && b.first <= a.last;
  const valid = row => row && typeof row.id === 'string' && typeof row.advocate === 'string' && row.advocate.trim() &&
    Number.isInteger(row.first) && Number.isInteger(row.last) && row.first > 0 && row.last <= maxNumber &&
    count(row) >= 1 && Number.isInteger(row.width) && row.width >= 6 && row.width <= 9 &&
    day(row.issued) && (row.returned === '' || (day(row.returned) && row.returned >= row.issued));
  function restore(existing, incoming) {
    const list = [...existing];
    for (const row of Array.isArray(incoming) ? incoming : []) {
      if (!valid(row)) continue;
      const index = list.findIndex(batch => batch.id === row.id);
      if (index >= 0) {
        const current = list[index];
        if (!current.returned && row.returned && current.issued === row.issued &&
          current.first === row.first && current.last === row.last && current.advocate === row.advocate)
          list[index] = { ...current, returned: row.returned };
      } else if (!list.some(batch => overlaps(row, batch))) list.push(row);
    }
    return list;
  }

  function element(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }
  const field = (label, input) => element('label', { class: 'field' }, label, input);
  const button = (text, type = 'button', primary = false) =>
    element('button', { class: 'btn btn--' + (primary ? 'primary' : 'ghost'), type }, text);
  const input = (type, attributes = {}) => element('input', { type, class: 'field__input', required: '', ...attributes });
  const errorText = (error, fallback) => error instanceof Error ? error.message : fallback;
  function requisitesAdvocate() {
    const requisites = JSON.parse(window.ReestrStore.getItem('jarvis-requisites-v1') || 'null') ||
      window.REESTR_DEFAULTS?.requisites || {};
    return String(requisites.advocate || '').trim();
  }
  function mutate(update) {
    const operation = () => {
      const db = read();
      const orderBatches = update(db.orderBatches || []);
      window.ReestrStore.setItem(key, JSON.stringify({ ...db, orderBatches }));
      window.dispatchEvent(new Event('memory:changed'));
    };
    return navigator.locks ? navigator.locks.request('reestr-order-batches', operation) : Promise.resolve().then(operation);
  }
  function exportOrders(batch) {
    const records = Array.from({ length: count(batch) }, (_, index) => ({
      ORDER_NUMBER: number(batch.first + index, batch.width),
      ISSUE_DATE: displayDate(batch.issued), ADVOCATE: batch.advocate,
    }));
    return window.ReestrForms.exportForm('order', records, 'Ордера ' + range(batch));
  }
  const addTemplateLink = () => element('a', { href: '#/templates' }, 'Загрузить бланк ордера');

  function render(message = '', focusQuantity = false) {
    const rows = [...(read().orderBatches || [])].sort((a, b) => b.last - a.last);
    const latest = rows[0];
    const advocate = requisitesAdvocate();
    const hasTemplate = window.ReestrForms.hasTemplate('order');
    const active = rows.some(batch => !batch.returned);
    const issuedCount = rows.reduce((total, batch) => total + count(batch), 0);
    const currentCount = rows.filter(batch => !batch.returned).reduce((total, batch) => total + count(batch), 0);
    const status = element('p', { class: 'agr-meta', role: 'status' }, message);
    const heading = element('section', { class: 'panel practice-panel' },
      element('h2', { class: 'section-title' }, 'Пачки ордеров'),
      element('p', {}, `Выдано всего — ${issuedCount} · На руках — ${currentCount} · Сдано — ${issuedCount - currentCount}`),
      status);
    const sections = [heading];
    if (!active) {
      const first = input('text', { inputmode: 'numeric', pattern: '[0-9]{1,9}', maxlength: '9',
        value: latest ? number(latest.last + 1, latest.width) : '000001', ...(latest ? { readonly: '' } : {}) });
      const quantity = input('number', { min: '1', max: String(maxNumber), step: '1' });
      const issued = input('date', { value: today(), max: today(), ...(latest?.returned ? { min: latest.returned } : {}) });
      const last = element('output', { class: 'mono', 'aria-live': 'polite' }, '—');
      const refresh = () => {
        const from = Number(first.value), amount = Number(quantity.value), to = from + amount - 1;
        last.textContent = first.validity.valid && quantity.validity.valid && from > 0 && to <= maxNumber ?
          number(to, Math.max(6, first.value.length)) : '—';
      };
      quantity.addEventListener('input', refresh);
      first.addEventListener('input', refresh);
      const submit = button('Выдать ордера', 'submit', true);
      const feedback = element('p', { class: 'form-error', role: 'alert' });
      const form = element('form', { class: 'practice-grid' },
        field('Первый номер', first), field('Количество ордеров', quantity),
        field('Дата выдачи', issued), element('div', { class: 'field' }, 'Последний номер', last),
        element('div', { class: 'field--wide' }, advocate ? 'Адвокат — ' + advocate :
          element('a', { href: '#/requisites' }, 'Укажите ФИО адвоката в реквизитах')),
        element('div', { class: 'agr-card-actions field--wide' }, submit, ...(hasTemplate ? [] : [addTemplateLink()]), feedback));
      submit.disabled = !advocate || (latest?.last === maxNumber);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        submit.disabled = true;
        const value = { id: crypto.randomUUID(), first: Number(first.value),
          last: Number(first.value) + Number(quantity.value) - 1, width: Math.max(6, first.value.length),
          advocate, issued: issued.value, returned: '' };
        try {
          await mutate(current => {
            if (!valid(value) || value.issued > today()) throw new Error('Проверьте номер, количество и дату выдачи.');
            if (current.some(batch => !batch.returned)) throw new Error('Сначала отметьте сдачу ранее выданной пачки.');
            const prior = current.reduce((previous, batch) => !previous || batch.last > previous.last ? batch : previous, null);
            if (prior && (value.first !== prior.last + 1 || value.issued < prior.returned))
              throw new Error('Реестр обновился или дата выдачи раньше даты сдачи. Проверьте данные.');
            return [...current, value];
          });
          render('Выдача зарегистрирована.');
        } catch (error) {
          feedback.textContent = errorText(error, 'Не удалось сохранить выдачу.');
          submit.disabled = false;
          return;
        }
        if (hasTemplate && count(value) <= maxPrintCount) {
          try { await exportOrders(value); }
          catch (error) { render('Выдача сохранена. Word не скачан. ' + errorText(error, 'Попробуйте снова в истории выдачи.')); }
        }
      });
      sections.push(element('section', { class: 'panel practice-panel' },
        element('h2', { class: 'section-title' }, latest ? 'Выдать новые ордера' : 'Зарегистрировать выдачу'), form));
      if (focusQuantity) requestAnimationFrame(() => quantity.focus());
    }

    for (const batch of rows) {
      const download = button('Скачать ордера в Word');
      const feedback = element('p', { class: 'form-error', role: 'alert' });
      const printFrom = count(batch) > maxPrintCount ?
        input('number', { min: String(batch.first), max: String(batch.last), value: String(batch.first), step: '1' }) : null;
      download.addEventListener('click', async () => {
        if (printFrom && !printFrom.reportValidity()) return;
        download.disabled = true;
        feedback.textContent = '';
        try {
          const first = printFrom ? Number(printFrom.value) : batch.first;
          await exportOrders({ ...batch, first, last: Math.min(batch.last, first + maxPrintCount - 1) });
        }
        catch (error) { feedback.textContent = errorText(error, 'Не удалось подготовить Word.'); }
        finally { download.disabled = false; }
      });
      const article = element('article', { class: 'panel practice-panel' },
        element('h3', { class: 'section-title' }, range(batch) + ' · ' + count(batch) + ' шт.'),
        element('p', {}, `Адвокат — ${batch.advocate} · Выданы ${displayDate(batch.issued)} · ${batch.returned ? 'Сданы ' + displayDate(batch.returned) : 'На руках'}`),
        ...(hasTemplate && printFrom ? [
          field('С какого номера печатать (до ' + maxPrintCount + ' ордеров в одном файле)', printFrom),
        ] : []),
        hasTemplate ? download : addTemplateLink(), feedback);
      if (!batch.returned) {
        const returned = input('date', { value: today(), min: batch.issued, max: today() });
        const submit = button('Сдал', 'submit', true);
        const form = element('form', { class: 'practice-grid' }, field('Дата сдачи', returned),
          element('div', { class: 'agr-card-actions' }, submit));
        form.addEventListener('submit', async event => {
          event.preventDefault();
          submit.disabled = true;
          try {
            await mutate(current => {
              const prior = current.find(row => row.id === batch.id);
              if (!prior || prior.returned) throw new Error('Сдача этой пачки уже зарегистрирована.');
              const value = { ...prior, returned: returned.value };
              if (!valid(value) || value.returned > today()) throw new Error('Проверьте дату сдачи.');
              return current.map(row => row.id === value.id ? value : row);
            });
            render('Сдача зарегистрирована.', true);
          } catch (error) {
            feedback.textContent = errorText(error, 'Не удалось сохранить сдачу.');
            submit.disabled = false;
          }
        });
        article.append(form);
      }
      sections.push(article);
    }
    host.replaceChildren(...sections);
  }
  function show() {
    host.hidden = document.body.dataset.view !== 'orders';
    if (host.hidden) return;
    try { render(); }
    catch { host.replaceChildren(element('p', { role: 'alert' }, 'Не удалось прочитать историю пачек ордеров.')); }
  }
  window.ReestrOrderBatches = { restore };
  window.addEventListener('route', show);
  window.addEventListener('practice:reload', show);
})();
