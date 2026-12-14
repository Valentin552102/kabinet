(() => {
  'use strict';
  const session = window.ReestrAccount;
  const $ = id => document.getElementById(id);
  const info = $('accountInfo'), status = $('accountMessage'), retry = $('serverSaveRetry');
  if (!session) {
    info.textContent = 'Открыта локальная копия. Вход и выдача доступов доступны в серверном кабинете.';
    return;
  }
  const { account, csrf } = session;
  $('memoryStatus').textContent = 'Можно сохранить отдельный файл памяти.';
  const localDate = seconds => seconds ? new Date(seconds * 1000).toLocaleString('ru-RU') : '—';
  info.textContent = `${account.name} · ${account.login} · ${account.admin ? 'Администратор' : 'Адвокат'}`
    + (account.expires_at ? ` · доступ до ${localDate(account.expires_at)}` : '');
  $('logoutForm').hidden = false;
  $('logoutForm').elements.csrf.value = csrf;
  $('logoutForm').addEventListener('submit', event => {
    if (session.hasPending()) { event.preventDefault(); status.textContent = 'Сохраните текущие изменения перед выходом.'; }
  });
  window.addEventListener('account:save', event => {
    $('serverSaveStatus').textContent = event.detail.message;
    retry.hidden = !event.detail.retry;
  });
  retry.addEventListener('click', session.flush);
  $('passwordChange').hidden = false;
  $('passwordForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      await request('/api/password', Object.fromEntries(new FormData(form)));
      $('passwordChange').open = false;
      status.textContent = 'Пароль обновлён. Другие сеансы завершены.';
    } catch (error) { status.textContent = error.message; }
    finally { form.reset(); submit.disabled = false; }
  });
  const list = $('accessList');
  const form = $('accessForm');
  function node(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }
  async function request(path, payload) {
    const response = await fetch(path, payload ? {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(payload),
    } : {});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Операция недоступна');
    return result;
  }
  if (!account.admin) return;
  $('accessAdmin').hidden = false;
  async function loadAccess() {
    try {
      const records = await request('/api/access');
      list.replaceChildren(...records.map(record => {
        const row = node('article', '');
        row.className = 'practice-record panel practice-panel';
        const summary = node('div', '');
        summary.append(node('strong', `${record.name} · ${record.login}`),
          node('p', record.admin ? 'Администратор' : record.active ? 'Доступ активен' : 'Доступ закрыт или истёк'),
          node('p', `До ${localDate(record.expires_at)} · последний вход ${localDate(record.last_login)}`));
        row.append(summary);
        if (!record.admin) {
          const actions = node('div', '');
          actions.className = 'practice-actions';
          for (const [label, days] of [['7 дней', 7], ['30 дней', 30], ['365 дней', 365], ['Отозвать', 0]]) {
            const button = node('button', label);
            button.className = 'btn btn--ghost';
            button.addEventListener('click', async () => {
              if (!confirm(days ? `Продлить доступ ${record.login} на ${days} дней?` : `Отозвать доступ ${record.login} и завершить все его сеансы?`)) return;
              for (const b of actions.querySelectorAll('button')) b.disabled = true;
              try { await request('/api/access/change', { id: record.id, days }); await loadAccess(); }
              catch (error) { status.textContent = error.message; }
              finally { for (const b of actions.querySelectorAll('button')) b.disabled = false; }
            });
            actions.append(button);
          }
          row.append(actions);
        }
        return row;
      }));
    } catch (error) { status.textContent = error.message; }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('button');
    submit.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      await request('/api/access', { ...data, days: Number(data.days) });
      form.reset();
      status.textContent = 'Доступ выдан. Передайте данные владельцу через согласованный канал.';
      await loadAccess();
    } catch (error) { status.textContent = error.message; }
    finally { form.elements.password.value = ''; submit.disabled = false; }
  });
  window.addEventListener('route', event => { if (event.detail.view === 'security') void loadAccess(); });
})();
