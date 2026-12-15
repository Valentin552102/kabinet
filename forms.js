(() => {
  'use strict';
  const key = 'jarvis-practice-v1';
  const maxBytes = 512 * 1024;
  const agreement = {
    AGREEMENT_NUMBER: 'Номер соглашения', AGREEMENT_DATE: 'Дата соглашения',
    ADVOCATE: 'ФИО адвоката', CLIENT: 'ФИО доверителя', DEFENDANT: 'ФИО подзащитного',
    CASE_TYPE: 'Вид дела', ASSIGNMENT: 'Поручение', FEE: 'Гонорар',
  };
  const definitions = {
    agreement: { title: 'Соглашение', required: 'AGREEMENT_NUMBER', fields: agreement },
    act: { title: 'Акт выполненных работ', required: 'WORKS', fields: {
      ...agreement, ACT_TITLE: 'Название акта', WORKS: 'Перечень работ и расходов',
      PAID: 'Получено в счёт гонорара', EXPENSES: 'Расходы',
      REIMBURSED: 'Возмещено', OUTSTANDING: 'К возмещению',
    } },
    order: { title: 'Ордер', required: 'ORDER_NUMBER',
      fields: { ORDER_NUMBER: 'Номер ордера', ISSUE_DATE: 'Дата выдачи', ADVOCATE: 'ФИО адвоката' } },
  };
  const db = () => JSON.parse(window.ReestrStore.getItem(key) || '{}');
  const template = kind => db().templates?.[kind];
  const word = () => window.ReestrWord;
  const status = document.getElementById('formStatus');
  function node(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.append(...children);
    return element;
  }
  function save(kind, value) {
    const data = db();
    const templates = { ...data.templates };
    if (value) templates[kind] = value;
    else delete templates[kind];
    window.ReestrStore.setItem(key, JSON.stringify({ ...data, templates }));
    window.dispatchEvent(new Event('memory:changed'));
  }
  function validTemplate(value) {
    return value && typeof value.name === 'string' && value.name.length <= 240 &&
      typeof value.base64 === 'string' && value.base64.length <= 4 * Math.ceil(maxBytes / 3) &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(value.base64) && value.base64.length % 4 === 0;
  }
  function asBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
  async function check(kind, buffer) {
    const config = definitions[kind];
    const info = await word().inspect(buffer);
    const unknown = info.fields.filter(name => !Object.hasOwn(config.fields, name));
    if (unknown.length) throw new Error('Неизвестные метки ' + unknown.map(name => '{{' + name + '}}').join(', ') + '.');
    if (!info.bodyFields.includes(config.required))
      throw new Error('Добавьте в основной текст бланка метку {{' + config.required + '}}.');
    if (kind === 'order' && (info.sections > 1 || info.headerFields.includes('ORDER_NUMBER')))
      throw new Error('Для пачки ордеров нужен бланк с одним разделом Word. Номер ордера укажите в основном тексте.');
  }
  async function exportForm(kind, records, name) {
    const value = template(kind);
    if (!validTemplate(value)) throw new Error('Сначала загрузите бланк в разделе «Бланки документов».');
    const buffer = Uint8Array.from(atob(value.base64), char => char.charCodeAt(0)).buffer;
    word().download(await word().fillTemplate(buffer, records), name + '.docx');
  }
  function render() {
    const panels = Object.entries(definitions).map(([kind, config]) => {
      const saved = template(kind);
      const file = node('input', { type: 'file', accept: '.docx', class: 'field__input', 'aria-label': 'Загрузить бланк «' + config.title + '»' });
      file.addEventListener('change', async () => {
        const selected = file.files[0];
        file.value = '';
        if (!selected) return;
        file.disabled = true;
        status.textContent = 'Проверяем бланк…';
        try {
          if (!/\.docx$/i.test(selected.name) || selected.size > maxBytes)
            throw new Error('Выберите файл .docx размером до 512 КБ.');
          await check(kind, await selected.arrayBuffer());
          save(kind, { name: selected.name.slice(0, 240), base64: await asBase64(selected) });
          render();
          status.textContent = 'Бланк «' + config.title + '» сохранён.';
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Не удалось сохранить бланк.';
        } finally { file.disabled = false; }
      });
      const example = node('button', { type: 'button', class: 'btn btn--ghost' }, 'Скачать пример Word');
      example.addEventListener('click', () => word().download(word().create([
        { kind: 'title', text: config.title },
        ...Object.entries(config.fields).map(([name, label]) => ({ text: label + ' — {{' + name + '}}' })),
      ]), 'Пример бланка — ' + config.title + '.docx'));
      const remove = node('button', { type: 'button', class: 'btn btn--ghost' }, 'Убрать бланк');
      remove.addEventListener('click', () => {
        if (!confirm('Убрать бланк «' + config.title + '» из кабинета?')) return;
        try {
          save(kind, null);
          render();
          status.textContent = 'Бланк убран.';
        } catch { status.textContent = 'Не удалось убрать бланк.'; }
      });
      return node('article', { class: 'panel practice-panel' },
        node('h2', { class: 'section-title' }, config.title),
        node('p', { class: 'agr-meta' }, saved ? 'Загружен ' + saved.name : 'Бланк ещё не загружен.'),
        node('label', { class: 'field' }, saved ? 'Заменить бланк (.docx до 512 КБ)' : 'Загрузить бланк (.docx до 512 КБ)', file),
        node('div', { class: 'agr-buttons' }, example, ...(saved ? [remove] : [])),
        node('details', {}, node('summary', {}, 'Метки для подстановки'),
          node('ul', {}, ...Object.entries(config.fields).map(([name, label]) => node('li', {},
            node('code', {}, '{{' + name + '}}'), ' — ' + label + (name === config.required ? ' (обязательная)' : ''))))));
    });
    document.getElementById('formTemplates').replaceChildren(...panels);
  }
  window.ReestrForms = { hasTemplate: kind => !!template(kind), validTemplate, kinds: Object.keys(definitions), exportForm };
  window.addEventListener('route', event => { if (event.detail.view === 'templates') render(); });
  window.addEventListener('practice:reload', () => { if (document.body.dataset.view === 'templates') render(); });
})();
