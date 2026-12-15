/* Separate disk copy. The browser remains the working store. */
(() => {
  'use strict';
  const button = document.getElementById('memoryConnect');
  const status = document.getElementById('memoryStatus');
  if (typeof window.showDirectoryPicker !== 'function' || !crypto.subtle || !window.indexedDB) return;

  const db = new Promise((resolve, reject) => {
    const request = indexedDB.open('reestr-memory-file', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function settings(write) {
    const database = await db;
    return new Promise((resolve, reject) => {
      const tx = database.transaction('settings', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('settings');
      const request = write ? store.put(write, 'archive') : store.get('archive');
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error || request.error);
    });
  }
  const hash = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(text))), n => n.toString(16).padStart(2, '0')).join('');
  const contents = async handle => (await handle.getFile()).text();
  let binding;
  let active = false;
  let pending = false;
  let busy = false;
  const describe = text => { status.textContent = text; };
  const action = (text, disabled = false) => { button.textContent = text; button.disabled = disabled; };

  async function flush() {
    if (!active || busy) return;
    busy = true;
    button.disabled = true;
    try {
      while (pending && active) {
        pending = false;
        const stored = await settings();
        if (stored?.signature !== binding.signature || !await binding.handle.isSameEntry(stored.handle)
          || await hash(await contents(binding.handle)) !== binding.signature) {
          active = false;
          binding = undefined;
          describe('Файл памяти изменился отдельно. Загрузите его для восстановления или создайте новую копию.');
          break;
        }
        const json = JSON.stringify(window.ReestrMemory.snapshot(), null, 2);
        const stream = await binding.handle.createWritable();
        try { await stream.write(json); await stream.close(); }
        catch (error) { await stream.abort().catch(() => {}); throw error; }
        binding.signature = await hash(json);
        await settings(binding);
        describe(`Файл памяти обновлён в ${new Date().toLocaleTimeString('ru-RU')}. ${binding.handle.name}`);
      }
    } catch {
      active = false;
      describe('Запись в файл прервалась. Данные остаются в браузере. Подключите файл снова или скачайте копию.');
    } finally {
      busy = false;
      action(active ? 'Записать файл сейчас' : binding ? 'Возобновить запись файла' : 'Настроить автозапись файла');
    }
  }
  function queue() {
    pending = true;
    if (navigator.locks) {
      navigator.locks.request('reestr-memory-write', flush).catch(() =>
        describe('Не удалось запланировать запись. Скачайте файл памяти.'));
    } else void flush();
  }
  function hasPriorRecords(backup, current) {
    const included = (before, now, key) => {
      const ids = new Set((now || []).map(key));
      return (before || []).every(row => ids.has(key(row)));
    };
    const id = row => row.id;
    if (!included(backup.tasks, current.tasks, id) ||
        !included(backup.agreements?.items, current.agreements?.items, id) ||
        (backup.requisites && !current.requisites)) return false;
    const currentById = new Map((current.agreements?.items || []).map(row => [row.id, row]));
    const entryKey = row => row.id || JSON.stringify(row);
    if (!(backup.agreements?.items || []).every(row =>
      included(row.entries, currentById.get(row.id)?.entries, entryKey))) return false;
    return ['requests','incoming','orders','important','orderBatches'].every(view =>
      included(backup.practice?.[view], current.practice?.[view], id)) &&
      Object.keys(backup.practice?.templates || {}).every(kind => current.practice?.templates?.[kind]);
  }
  async function resume() {
    const text = await contents(binding.handle);
    if (await hash(text) !== binding.signature ||
        (text && !hasPriorRecords(JSON.parse(text), window.ReestrMemory.snapshot()))) {
      describe('В файле памяти есть записи, которых нет в браузере. Сначала восстановите их из файла.');
      binding = undefined;
      action('Настроить новый файл памяти');
      return;
    }
    active = true;
    action('Записать файл сейчас');
    queue();
  }
  button.addEventListener('click', async () => {
    if (busy) return;
    if (active) { queue(); return; }
    button.disabled = true;
    try {
      if (binding) {
        if (await binding.handle.requestPermission({ mode: 'readwrite' }) === 'granted') await resume();
        else describe('Браузер не предоставил доступ к файлу. Можно скачать копию вручную.');
        return;
      }
      const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
      const name = 'reestr-del-memory-' + crypto.randomUUID() + '.json';
      const handle = await dir.getFileHandle(name, { create: true });
      if ((await handle.getFile()).size !== 0) throw new Error('Archive already exists');
      binding = { handle, signature: await hash('') };
      await settings(binding);
      await resume();
    } catch (error) {
      if (error.name !== 'AbortError') describe('Папку не удалось подключить. Можно скачать файл памяти вручную.');
    } finally { if (!busy) button.disabled = false; }
  });
  window.addEventListener('memory:changed', () => { if (active) queue(); });

  void (async () => {
    try {
      binding = await settings();
      button.hidden = false;
      if (!binding) return;
      if (await binding.handle.queryPermission({ mode: 'readwrite' }) === 'granted') await resume();
      else {
        describe('Разрешите запись файла памяти после открытия кабинета.');
        action('Возобновить запись файла');
      }
    } catch { describe('Автозапись недоступна. Можно скачать файл памяти вручную.'); }
  })();
})();
