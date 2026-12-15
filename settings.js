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
  const defaultNav = ['planner', 'calendar', 'agreements'];
  const layouts = { classic: 'sage', light: 'sage', bureau: 'brass', night: 'cyan', steps: 'blue' };
  const soundDefaults = { completionSound: 'off', reminderSound: 'off', reminderLead: 'off', soundVolume: '65' };
  const defaults = { theme: 'system', ink: 'default', accent: 'auto', scale: 'normal',
    density: 'normal', customInk: '#23334d', layout: 'classic', navigation: defaultNav, ...soundDefaults };
  let preview = null;
  let prefs;
  try { prefs = { ...defaults, ...JSON.parse(window.ReestrStore.getItem(key) || '{}') }; }
  catch { prefs = { ...defaults }; }
  const media = matchMedia('(prefers-color-scheme: dark)');
  const palette = {
    graphite: ['#242735','#edeff4'], navy: ['#1b3962','#c8deff'],
    forest: ['#214b3d','#b9ead2'], plum: ['#59365e','#efd3f2'],
  };
  const tones = {
    soft: [[620, 0, .13]],
    chime: [[523, 0, .13], [784, .12, .21]],
    alert: [[770, 0, .16], [980, .21, .16], [770, .46, .22]],
    bell: [[659, 0, .38], [988, .15, .28]],
  };
  let audio;
  async function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return false;
    try {
      audio ||= new Audio();
      if (audio.state !== 'running') await audio.resume();
      return audio.state === 'running';
    } catch { return false; }
  }
  async function sound(name, previewing = false) {
    const volume = Number(prefs.soundVolume);
    if (!Object.hasOwn(tones, name) || !Number.isFinite(volume) || volume <= 0) return false;
    if (previewing && !await unlock()) return false;
    if (audio?.state !== 'running') return false;
    const now = audio.currentTime + .015;
    for (const [frequency, offset, duration] of tones[name]) {
      const start = now + offset;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(.14 * Math.max(.01, Math.min(1, volume / 100)), start + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + duration);
    }
    return true;
  }
  const soundOn = () => Object.hasOwn(tones, prefs.completionSound) || Object.hasOwn(tones, prefs.reminderSound);
  for (const event of ['pointerdown', 'keydown']) {
    document.addEventListener(event, () => { if (soundOn() && audio?.state !== 'running') void unlock(); }, { capture: true });
  }
  window.ReestrSound = {
    complete: () => sound(prefs.completionSound, true),
    remind: () => sound(prefs.reminderSound),
    lead: () => ['0','5','15','30','60'].includes(prefs.reminderLead) ? Number(prefs.reminderLead) : null,
  };
  const luminance = hex => [1, 3, 5].map((i, n) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return [0.2126, 0.7152, 0.0722][n] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }).reduce((a,b) => a + b, 0);
  function apply() {
    const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && media.matches);
    const root = document.documentElement;
    const layout = preview || (Object.hasOwn(layouts, prefs.layout) ? prefs.layout : 'classic');
    root.dataset.layout = layout;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.accent = ['sage','brass','blue','cyan'].includes(prefs.accent) ? prefs.accent : layouts[layout];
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
    const soundForm = document.getElementById('soundSettings');
    const soundStatus = document.getElementById('soundStatus');
    const designs = [...form.querySelectorAll('[data-design-choice]')];
    const applyDesign = document.getElementById('applyDesign');
    const cancelDesign = document.getElementById('cancelDesign');
    const more = document.getElementById('navMore');
    const sections = more.parentElement;
    const links = [...sections.querySelectorAll(':scope > .sections__link')];
    const nav = new Map(links.map(link => [link.dataset.view, link]));
    const moreLinks = document.getElementById('navMoreLinks');
    const navPinned = document.getElementById('navPinned');
    const navAvailable = document.getElementById('navAvailable');
    const navPin = document.getElementById('navPin');
    const navStatus = document.getElementById('navSettingsStatus');
    const moveButton = (text, label, action, disabled = false) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--ghost';
      b.textContent = text;
      b.setAttribute('aria-label', label);
      b.disabled = disabled;
      b.addEventListener('click', action);
      return b;
    };
    function renderNavigation() {
      const selection = Array.isArray(prefs.navigation) ? [...new Set(prefs.navigation.filter(key => nav.has(key)))].slice(0, 3) : defaultNav;
      for (const id of selection) sections.insertBefore(nav.get(id), more);
      const available = links.filter(link => !selection.includes(link.dataset.view));
      moreLinks.replaceChildren(...available);
      more.hidden = false;
      const initial = navAvailable.value;
      navAvailable.replaceChildren(...available.map(link => new Option(link.textContent, link.dataset.view)));
      if (available.some(link => link.dataset.view === initial)) navAvailable.value = initial;
      navPin.disabled = selection.length >= 3;
      navStatus.textContent = selection.length === 3 ? 'Закреплены три раздела.' : '';
      navPinned.replaceChildren(...selection.map((id, idx) => {
        const li = document.createElement('li');
        const name = nav.get(id).textContent;
        const reorder = offset => {
          const next = [...selection];
          [next[idx], next[idx+offset]] = [next[idx+offset], next[idx]];
          updateNavigation(next);
          navPinned.children[idx+offset]?.querySelector('button:not(:disabled)')?.focus();
        };
        li.append(name, moveButton('↑', `Переместить выше: ${name}`, () => reorder(-1), idx===0),
          moveButton('↓', `Переместить ниже: ${name}`, () => reorder(1), idx===selection.length-1),
          moveButton('Убрать', `Убрать из панели: ${name}`, () => {
            updateNavigation(selection.filter(key => key !== id));
            navAvailable.focus();
          }));
        return li;
      }));
      return selection;
    }
    let activeNav = [];
    function updateNavigation(next) {
      prefs.navigation = next;
      activeNav = renderNavigation();
      try { persist(); }
      catch { navStatus.textContent = 'Не удалось сохранить панель вкладок.'; }
    }
    function renderDesignChoices() {
      const displayed = preview || prefs.layout;
      for (const button of designs) button.setAttribute('aria-pressed', String(button.dataset.designChoice === displayed));
      applyDesign.hidden = cancelDesign.hidden = !preview;
      const heading = document.querySelector('.settings-preview .section-title');
      heading.textContent = designs.find(b => b.dataset.designChoice === displayed)?.querySelector('strong').textContent || 'Рабочая папка';
      apply();
    }
    const fill = () => {
      for (const [name, value] of Object.entries(prefs)) if (form.elements.namedItem(name)) form.elements.namedItem(name).value = value;
      for (const name of Object.keys(soundDefaults)) soundForm.elements.namedItem(name).value = prefs[name];
      renderDesignChoices();
      activeNav = renderNavigation();
    };
    function persist() {
      window.ReestrStore.setItem(key, JSON.stringify(prefs));
      window.dispatchEvent(new Event('memory:changed'));
    }
    function save() {
      renderDesignChoices();
      try { persist(); }
      catch { document.getElementById('appearanceStatus').textContent = 'Не удалось сохранить оформление.'; }
    }
    form.addEventListener('change', () => { prefs = { ...prefs, ...Object.fromEntries(new FormData(form)) }; save(); });
    soundForm.addEventListener('change', () => {
      const previous = prefs;
      prefs = { ...prefs, ...Object.fromEntries(new FormData(soundForm)) };
      try {
        persist();
        soundStatus.hidden = true;
        if (prefs.reminderLead !== previous.reminderLead) window.dispatchEvent(new Event('reminders:changed'));
      } catch {
        prefs = previous;
        fill();
        soundStatus.textContent = 'Не удалось сохранить звуки.';
        soundStatus.hidden = false;
      }
    });
    for (const button of soundForm.querySelectorAll('[data-preview-sound]')) {
      button.addEventListener('click', async () => {
        const choice = soundForm.elements.namedItem(button.dataset.previewSound).value;
        const played = await sound(choice, true);
        soundStatus.textContent = choice === 'off' ? 'Выбран режим без звука.' :
          Number(prefs.soundVolume) === 0 ? 'Громкость установлена на ноль.' : 'Браузер не смог воспроизвести сигнал.';
        soundStatus.hidden = played;
      });
    }
    for (const button of designs) button.addEventListener('click', () => {
      preview = button.dataset.designChoice === prefs.layout ? null : button.dataset.designChoice;
      renderDesignChoices();
    });
    applyDesign.addEventListener('click', () => {
      if (!preview) return;
      prefs.layout = preview;
      preview = null;
      save();
      designs.find(b => b.dataset.designChoice === prefs.layout)?.focus();
    });
    cancelDesign.addEventListener('click', () => { preview = null; renderDesignChoices(); });
    document.getElementById('resetAppearance').addEventListener('click', () => {
      const retainedSound = Object.fromEntries(Object.keys(soundDefaults).map(name => [name, prefs[name]]));
      prefs = { ...defaults, ...retainedSound, navigation: prefs.navigation };
      preview = null;
      fill();
      save();
    });
    navPin.addEventListener('click', () => {
      if (activeNav.length >= 3 || !navAvailable.value || activeNav.includes(navAvailable.value)) return;
      updateNavigation([...activeNav, navAvailable.value]);
      navAvailable.focus();
    });
    document.getElementById('navReset').addEventListener('click', () => updateNavigation(defaultNav));
    window.addEventListener('route', event => {
      more.open = false;
      const nested = moreLinks.querySelector('[aria-current="page"]');
      more.querySelector('summary').classList.toggle('contains-current', !!nested);
      if (event.detail.view !== 'settings' && preview) { preview = null; renderDesignChoices(); }
    });
    document.addEventListener('click', event => { if (!more.contains(event.target)) more.open = false; });
    more.addEventListener('keydown', event => {
      if (event.key === 'Escape' && more.open) { more.open = false; more.querySelector('summary').focus(); }
    });
    window.addEventListener('appearance:reload', () => {
      try { prefs = { ...defaults, ...JSON.parse(window.ReestrStore.getItem(key) || '{}') }; } catch { prefs = { ...defaults }; }
      preview = null;
      fill();
      window.dispatchEvent(new Event('reminders:changed'));
    });
    fill();
    more.querySelector('summary').classList.toggle('contains-current', !!moreLinks.querySelector('[aria-current="page"]'));
  });
})();
