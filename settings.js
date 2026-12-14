(() => {
  'use strict';
  const session = JSON.parse(document.getElementById('accountContext').textContent);
  const account = session ? Object.freeze(session.account) : null;
  const keys = new Set(['jarvis-todo-v1', 'jarvis-agreements-v1', 'jarvis-requisites-v1',
    'jarvis-practice-v1', 'jarvis-cabinet-appearance', 'jarvis-cal-mode']);
  const local = session ? new Map(Object.entries(session.data)) : null;
  let revision = session?.revision;
  let pending = false;
  let saving = false;
  let conflicted = false;
  const report = (message, retry = false) => window.dispatchEvent(new CustomEvent('account:save', { detail: { message, retry } }));
  async function flush() {
    if (!session || conflicted || saving) return;
    saving = true;
    try {
      while (pending) {
        pending = false;
        const response = await fetch('/api/data', {
          method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf },
          body: JSON.stringify({ revision, data: Object.fromEntries(local) }),
        });
        if (response.status === 409) {
          conflicted = true;
          pending = true;
          report('На другом устройстве есть новая версия. Скачайте файл памяти с текущими правками и обновите страницу.');
          return;
        }
        if (!response.ok) throw new Error('Save failed');
        revision = (await response.json()).revision;
      }
      report('Данные сохранены на сервере.');
    } catch {
      pending = true;
      report('Сервер не подтвердил сохранение. Повторите запись или скачайте файл памяти.', true);
    } finally { saving = false; }
  }
  window.ReestrStore = session ? {
    getItem: key => local.get(key) ?? null,
    setItem(key, value) {
      if (!keys.has(key)) throw new Error('Unknown setting');
      if (conflicted) throw new Error('Concurrent update');
      if (local.get(key) === String(value)) return;
      local.set(key, String(value));
      pending = true;
      report('Сохраняю на сервере…');
      void flush();
    },
    removeItem(key) {
      if (!keys.has(key) || conflicted) throw new Error('Unavailable');
      if (local.delete(key)) { pending = true; void flush(); }
    },
  } : window.localStorage;
  window.ReestrAccount = account ? { account, csrf: session.csrf, flush, hasPending: () => pending || saving } : null;
  window.addEventListener('beforeunload', event => {
    if (!session || !(pending || saving)) return;
    event.preventDefault();
    event.returnValue = '';
  });

  const key = 'jarvis-cabinet-appearance';
  const defaults = { theme: 'system', ink: 'default', accent: 'sage', scale: 'normal', density: 'normal', customInk: '#23334d' };
  let prefs;
  try { prefs = { ...defaults, ...JSON.parse(window.ReestrStore.getItem(key) || '{}') }; }
  catch { prefs = { ...defaults }; }
  const media = matchMedia('(prefers-color-scheme: dark)');
  const palette = {
    graphite: ['#242735','#edeff4'], navy: ['#1b3962','#c8deff'],
    forest: ['#214b3d','#b9ead2'], plum: ['#59365e','#efd3f2'],
  };
  const luminance = hex => [1, 3, 5].map((i, n) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return [0.2126, 0.7152, 0.0722][n] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }).reduce((a,b) => a + b, 0);
  function apply() {
    const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && media.matches);
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.accent = ['sage','brass','blue'].includes(prefs.accent) ? prefs.accent : 'sage';
    root.dataset.scale = prefs.scale;
    root.dataset.density = prefs.density;
    const ink = prefs.ink === 'custom' ? prefs.customInk : Object.hasOwn(palette, prefs.ink) && palette[prefs.ink][Number(dark)];
    let contrastOk = false;
    if (ink && /^#[0-9a-f]{6}$/i.test(ink)) {
      const levels = [luminance(ink), luminance(dark ? '#161f2a' : '#f5f6f1')].sort((a,b) => b-a);
      contrastOk = (levels[0] + .05) / (levels[1] + .05) >= 4.5;
    }
    if (contrastOk) root.style.setProperty('--chosen-ink', ink);
    else root.style.removeProperty('--chosen-ink');
    const opt = document.getElementById('customInkField');
    if (opt) opt.hidden = prefs.ink !== 'custom';
    const status = document.getElementById('appearanceStatus');
    if (status) status.textContent = prefs.ink === 'custom' && !contrastOk
      ? 'Для этой темы цвет слишком бледный. Используется стандартный текст.' : '';
  }
  apply();
  media.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('appearance');
    const fill = () => {
      for (const [name, value] of Object.entries(prefs)) if (form.elements.namedItem(name)) form.elements.namedItem(name).value = value;
      apply();
    };
    function save() {
      apply();
      try { window.ReestrStore.setItem(key, JSON.stringify(prefs)); window.dispatchEvent(new Event('memory:changed')); }
      catch { document.getElementById('appearanceStatus').textContent = 'Не удалось сохранить оформление.'; }
    }
    form.addEventListener('change', () => { prefs = { ...defaults, ...Object.fromEntries(new FormData(form)) }; save(); });
    document.getElementById('resetAppearance').addEventListener('click', () => { prefs = { ...defaults }; fill(); save(); });
    window.addEventListener('appearance:reload', () => {
      try { prefs = { ...defaults, ...JSON.parse(window.ReestrStore.getItem(key) || '{}') }; } catch { prefs = { ...defaults }; }
      fill();
    });
    fill();
  });
})();
