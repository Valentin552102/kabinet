/* Реквизиты счёта и QR-код для оплаты (ГОСТ Р 56042-2014, формат ST00012 — UTF-8).
   Данные — в localStorage этого браузера (ключ jarvis-requisites-v1). Ничего не отправляется само:
   «Скопировать», «Скачать», «Отправить…» делает Валентин. */
(() => {
  'use strict';

  const KEY = 'jarvis-requisites-v1';
  const $ = id => document.getElementById(id);
  const inp = { name: $('rName'), inn: $('rInn'), kpp: $('rKpp'), acc: $('rAcc'), bank: $('rBank'), bic: $('rBic'), corr: $('rCorr'),
    bankInn: $('rBankInn'), bankKpp: $('rBankKpp'), purpose: $('rPurpose'), advocate: $('rAdvocate') };
  const DIGITS = ['inn', 'kpp', 'acc', 'bic', 'corr', 'bankInn', 'bankKpp'];
  const el = {
    dataView: $('reqDataView'), qrView: $('reqQrView'), checks: $('reqChecks'), preview: $('reqPreview'),
    copy: $('reqCopy'), share: $('reqShare'), download: $('reqDownload'),
    qSum: $('qSum'), qPurpose: $('qPurpose'), qMissing: $('qMissing'), qRaw: $('qRaw'), canvas: $('qrCanvas'), caption: $('qrCaption'),
    qrDownload: $('qrDownload'), qrCopy: $('qrCopy'), qrShare: $('qrShare'), toast: $('toast'),
  };
  let data = {};

  // ── Хранение ───────────────────────────────────────
  function load() {
    let saved = null;
    try { saved = JSON.parse(window.ReestrStore.getItem(KEY) || 'null'); } catch (e) { saved = null; }
    // Пока в браузере ничего не сохранено — берём реквизиты из config.local.js
    const defaults = (window.REESTR_DEFAULTS && window.REESTR_DEFAULTS.requisites) || {};
    data = saved && typeof saved === 'object' ? saved : { ...defaults };
    for (const [k, node] of Object.entries(inp)) node.value = data[k] || '';
  }
  function save() {
    try {
      window.ReestrStore.setItem(KEY, JSON.stringify(data));
      window.dispatchEvent(new Event('memory:changed'));
    } catch (e) { toast('Не удалось сохранить: хранилище браузера недоступно'); }
  }

  let toastTimer = null;
  function toast(msg) {
    clearTimeout(toastTimer);
    el.toast.textContent = msg; el.toast.hidden = false;
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2800);
  }

  // ── Проверки (контрольные суммы — по правилам ФНС и Банка России) ──
  function innOk(s) {
    if (!/^(\d{10}|\d{12})$/.test(s)) return false;
    const d = s.split('').map(Number);
    const c = w => w.reduce((a, k, i) => a + k * d[i], 0) % 11 % 10;
    if (s.length === 10) return c([2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[9];
    return c([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[10] && c([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[11];
  }
  function keyOk(prefix3, acc) {
    const s = prefix3 + acc, w = [7, 1, 3];
    let sum = 0;
    for (let i = 0; i < 23; i++) sum += (Number(s[i]) * w[i % 3]) % 10;
    return sum % 10 === 0;
  }
  function checks() {
    const r = [], d = data;
    const add = (ok, text) => r.push({ ok, text });
    if (!d.name) add(false, 'Не указан получатель');
    if (!d.inn) add(false, 'Не указан ИНН');
    else add(innOk(d.inn), innOk(d.inn) ? 'ИНН: контрольное число верно' : 'ИНН: должно быть 10 или 12 цифр, контрольное число не сходится');
    if (d.kpp && !/^\d{9}$/.test(d.kpp)) add(false, 'КПП — 9 цифр');
    if (!d.bic) add(false, 'Не указан БИК');
    else if (!/^\d{9}$/.test(d.bic)) add(false, 'БИК — 9 цифр');
    if (!d.acc) add(false, 'Не указан расчётный счёт');
    else if (!/^\d{20}$/.test(d.acc)) add(false, 'Расчётный счёт — 20 цифр');
    else if (/^\d{9}$/.test(d.bic)) add(keyOk(d.bic.slice(-3), d.acc), keyOk(d.bic.slice(-3), d.acc) ? 'Расчётный счёт сходится с БИК' : 'Расчётный счёт не сходится с БИК — проверьте цифры');
    if (!d.corr) add(false, 'Не указан корр. счёт');
    else if (!/^\d{20}$/.test(d.corr)) add(false, 'Корр. счёт — 20 цифр');
    else if (/^\d{9}$/.test(d.bic)) add(keyOk('0' + d.bic.slice(4, 6), d.corr), keyOk('0' + d.bic.slice(4, 6), d.corr) ? 'Корр. счёт сходится с БИК' : 'Корр. счёт не сходится с БИК — проверьте цифры');
    if (!d.bank) add(false, 'Не указан банк');
    if (d.bankInn) add(innOk(d.bankInn), innOk(d.bankInn) ? 'ИНН банка: контрольное число верно' : 'ИНН банка: контрольное число не сходится');
    if (d.bankKpp && !/^\d{9}$/.test(d.bankKpp)) add(false, 'КПП банка — 9 цифр');
    return r;
  }

  // ── Текст реквизитов ───────────────────────────────
  function text() {
    const d = data, lines = ['Реквизиты для оплаты'];
    const line = (k, v) => { if (v) lines.push(`${k}: ${v}`); };
    line('Получатель', d.name); line('ИНН', d.inn); line('КПП', d.kpp); line('Расчётный счёт', d.acc);
    line('Банк', d.bank); line('БИК', d.bic); line('Корр. счёт', d.corr);
    line('ИНН банка', d.bankInn); line('КПП банка', d.bankKpp); line('Назначение платежа', d.purpose);
    return lines.join('\n');
  }
  function renderData() {
    el.preview.textContent = text();
    el.checks.replaceChildren(...checks().map(c => { const li = document.createElement('li'); li.className = c.ok ? 'ok' : 'warn'; li.textContent = c.text; return li; }));
  }

  for (const [k, node] of Object.entries(inp)) {
    node.addEventListener('input', () => {
      if (DIGITS.includes(k)) { const v = node.value.replace(/\D/g, ''); if (v !== node.value) node.value = v; }
      data[k] = node.value.trim(); save(); renderData();
    });
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.append(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove(); return ok;
    }
  }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function wrapLine(ctx, text, width) {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (ctx.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > width) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function composeRequisites() {
    const [title, ...details] = text().split('\n');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const width = 1000, pad = 56, lineHeight = 42;
    const font = '29px "Segoe UI", sans-serif';
    ctx.font = font;
    const lines = details.flatMap(detail => wrapLine(ctx, detail, width - 2 * pad));
    canvas.width = width;
    canvas.height = pad * 2 + 72 + lines.length * lineHeight;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#1c2233';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 42px "Segoe UI", sans-serif';
    ctx.fillText(title, pad, pad);
    ctx.font = font;
    lines.forEach((line, index) => ctx.fillText(line, pad, pad + 72 + index * lineHeight));
    return canvas;
  }

  function encodeImage(canvas, type) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image encoding failed')), type, 0.98);
    });
  }

  function imagePdf(canvas, jpeg) {
    const pageWidth = 595, pageHeight = 842, margin = 36;
    const scale = Math.min((pageWidth - margin * 2) / canvas.width, (pageHeight - margin * 2) / canvas.height);
    const width = Math.round(canvas.width * scale * 100) / 100;
    const height = Math.round(canvas.height * scale * 100) / 100;
    const x = (pageWidth - width) / 2;
    const y = pageHeight - margin - height;
    const commands = `q\n${width} 0 0 ${height} ${x} ${y} cm\n/Im0 Do\nQ\n`;

    // Syntax below is ASCII. The JPEG stream is the only binary part.
    const parts = ['%PDF-1.4\n'];
    const offsets = [0];
    let position = parts[0].length;
    function object(...body) {
      const header = `${offsets.length} 0 obj\n`;
      const footer = '\nendobj\n';
      offsets.push(position);
      parts.push(header, ...body, footer);
      position += header.length + footer.length + body.reduce((size, part) => size + (typeof part === 'string' ? part.length : part.size), 0);
    }
    object('<< /Type /Catalog /Pages 2 0 R >>');
    object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`, jpeg, '\nendstream');
    object(`<< /Length ${commands.length} >>\nstream\n${commands}endstream`);
    const entries = offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    parts.push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function downloadImage(getCanvas, name, format) {
    try {
      const canvas = await getCanvas();
      const jpeg = await encodeImage(canvas, 'image/jpeg');
      download(format === 'pdf' ? imagePdf(canvas, jpeg) : jpeg, `${name}.${format}`);
      toast(`Файл ${format.toUpperCase()} подготовлен к скачиванию`);
    } catch (e) {
      toast(`Не удалось скачать ${format.toUpperCase()}`);
    }
  }

  el.copy.addEventListener('click', async () => toast(await copyText(text()) ? 'Реквизиты скопированы — вставьте в сообщение (Ctrl+V)' : 'Не удалось скопировать'));
  $('reqJpg').addEventListener('click', () => downloadImage(composeRequisites, 'Реквизиты для оплаты', 'jpg'));
  $('reqPdf').addEventListener('click', () => downloadImage(composeRequisites, 'Реквизиты для оплаты', 'pdf'));
  el.download.addEventListener('click', () => { download(new Blob(['﻿' + text().replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), 'Реквизиты для оплаты.txt'); toast('Файл сохранён в «Загрузки»'); });
  if (navigator.share) {
    el.share.hidden = false;
    el.share.addEventListener('click', () => navigator.share({ title: 'Реквизиты для оплаты', text: text() }).catch(() => {}));
  }

  // ── QR-код ─────────────────────────────────────────
  const clean = s => String(s || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  function parseSum(s) {
    const v = parseFloat(String(s || '').replace(/[\s ]/g, '').replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0;            // в копейках
  }
  const rub = kop => (kop / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function gost() {
    const d = data, sum = parseSum(el.qSum.value), purpose = clean(el.qPurpose.value);
    const parts = ['ST00012', `Name=${clean(d.name)}`, `PersonalAcc=${d.acc}`, `BankName=${clean(d.bank)}`, `BIC=${d.bic}`, `CorrespAcc=${d.corr}`];
    if (d.inn) parts.push(`PayeeINN=${d.inn}`);
    if (d.kpp) parts.push(`KPP=${d.kpp}`);
    if (purpose) parts.push(`Purpose=${purpose}`);
    if (sum) parts.push(`Sum=${sum}`);
    return { str: parts.join('|'), sum, purpose };
  }

  let lastImage = null;
  function renderQr() {
    const d = data;
    const missing = [!d.name && 'получатель', !(/^\d{20}$/.test(d.acc || '')) && 'расчётный счёт', !d.bank && 'банк',
      !(/^\d{9}$/.test(d.bic || '')) && 'БИК', !(/^\d{20}$/.test(d.corr || '')) && 'корр. счёт'].filter(Boolean);
    const actions = [el.qrDownload, $('qrPdf'), el.qrCopy, el.qrShare];
    actions.forEach(button => { button.disabled = true; });
    lastImage = null;
    el.canvas.width = el.canvas.height = 10;
    el.caption.textContent = '';
    el.qRaw.textContent = '';
    if (missing.length) {
      el.qMissing.hidden = false;
      el.qMissing.textContent = `Для QR-кода не хватает: ${missing.join(', ')}. Заполните во вкладке «Реквизиты».`;
      return;
    }
    el.qMissing.hidden = true;
    const g = gost();
    el.qRaw.textContent = g.str;
    try {
      const qr = window.QR.encode(g.str);
      window.QR.draw(el.canvas, qr, { scale: 8, border: 4 });
      el.caption.textContent = [g.sum ? `Сумма: ${rub(g.sum)} ₽` : 'Сумму доверитель введёт сам', clean(d.name)].join(' · ');
      lastImage = { qr, g };
      actions.forEach(button => { button.disabled = false; });
    } catch (e) {
      el.qMissing.hidden = false; el.qMissing.textContent = 'Слишком длинные данные для QR-кода — сократите назначение платежа.';
    }
  }

  // Картинка для отправки: QR + подпись (получатель, сумма, назначение)
  function composeImage() {
    const { qr, g } = lastImage;
    const scale = 10, border = 4, qrPx = (qr.size + border * 2) * scale;
    const W = Math.max(qrPx, 560), pad = 28;
    const lines = [clean(data.name), g.sum ? `Сумма: ${rub(g.sum)} ₽` : 'Сумма — вводится при оплате', g.purpose ? `Назначение: ${g.purpose}` : '', 'Отсканируйте в приложении банка: «Оплата по QR»'].filter(Boolean);
    const c = document.createElement('canvas');
    const ctx0 = c.getContext('2d'); ctx0.font = '20px "Segoe UI", sans-serif';
    const wrapped = lines.flatMap(line => wrapLine(ctx0, line, W - pad * 2));
    c.width = W; c.height = qrPx + pad + wrapped.length * 30 + pad;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
    const q = document.createElement('canvas'); window.QR.draw(q, qr, { scale, border });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(q, Math.round((W - qrPx) / 2), 0);
    ctx.fillStyle = '#1c2233'; ctx.font = '20px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    wrapped.forEach((s, i) => ctx.fillText(s, W / 2, qrPx + pad + i * 30));
    return c;
  }
  const imageBlob = () => encodeImage(composeImage(), 'image/png');

  function downloadGeneratedQr(format) {
    if (!lastImage) return;
    const sum = lastImage.g.sum;
    return downloadImage(composeImage, `QR для оплаты${sum ? ' ' + rub(sum) : ''}`, format);
  }
  el.qrDownload.addEventListener('click', () => downloadGeneratedQr('jpg'));
  $('qrPdf').addEventListener('click', () => downloadGeneratedQr('pdf'));
  el.qrCopy.addEventListener('click', async () => {
    if (!lastImage) return;
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await imageBlob() })]); toast('QR-код скопирован — вставьте в сообщение (Ctrl+V)'); }
    catch (e) { toast('Браузер не дал скопировать картинку — нажмите «Скачать JPG»'); }
  });
  el.qrShare.addEventListener('click', async () => {
    if (!lastImage) return;
    const file = new File([await imageBlob()], 'QR для оплаты.png', { type: 'image/png' });
    try { await navigator.share({ files: [file], title: 'QR-код для оплаты', text: text() }); } catch (e) { /* отмена */ }
  });
  if (navigator.canShare) {
    try { el.qrShare.hidden = !navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }); } catch (e) { el.qrShare.hidden = true; }
  }

  el.qSum.addEventListener('input', renderQr);
  el.qPurpose.addEventListener('input', renderQr);

  // ── Готовый QR-код из банка (картинка хранится вместе с реквизитами, data.bankQr) ──
  const bq = { img: $('bqImg'), empty: $('bqEmpty'), file: $('bqFile'), download: $('bqDownload'), pdf: $('bqPdf'), copy: $('bqCopy'), share: $('bqShare'), remove: $('bqRemove') };
  function renderBankQr() {
    const has = !!data.bankQr;
    bq.img.hidden = !has; bq.empty.hidden = has; bq.remove.hidden = !has;
    bq.download.disabled = !has; bq.pdf.disabled = !has; bq.copy.disabled = !has;
    if (has) bq.img.src = data.bankQr;
    bq.share.hidden = !has || !(navigator.canShare && (() => { try { return navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }); } catch (e) { return false; } })());
  }
  function setBankQrFromBlob(blob) {
    if (!blob || !/^image\//.test(blob.type)) { toast('Это не картинка'); return; }
    if (blob.size > 3 * 1024 * 1024) { toast('Картинка слишком большая (больше 3 МБ)'); return; }
    const r = new FileReader();
    r.onload = () => { data.bankQr = r.result; save(); renderBankQr(); toast('QR-код из банка сохранён'); };
    r.readAsDataURL(blob);
  }
  function composeBankQr() {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = im.naturalWidth;
        canvas.height = im.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(im, 0, 0);
        resolve(canvas);
      };
      im.onerror = reject;
      im.src = data.bankQr;
    });
  }
  const bankQrPng = async () => encodeImage(await composeBankQr(), 'image/png');
  bq.file.addEventListener('change', e => { const f = e.target.files[0]; if (f) setBankQrFromBlob(f); e.target.value = ''; });
  bq.download.addEventListener('click', () => downloadImage(composeBankQr, 'QR для оплаты (банк)', 'jpg'));
  bq.pdf.addEventListener('click', () => downloadImage(composeBankQr, 'QR для оплаты (банк)', 'pdf'));
  bq.copy.addEventListener('click', async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await bankQrPng() })]); toast('QR-код скопирован — вставьте в сообщение (Ctrl+V)'); }
    catch (e) { toast('Браузер не дал скопировать картинку — нажмите «Скачать JPG»'); }
  });
  bq.share.addEventListener('click', async () => {
    const file = new File([await bankQrPng()], 'QR для оплаты.png', { type: 'image/png' });
    try { await navigator.share({ files: [file], title: 'QR-код для оплаты' }); } catch (e) { /* отмена */ }
  });
  bq.remove.addEventListener('click', () => {
    if (!confirm('Убрать сохранённую картинку QR-кода из банка? Её можно будет загрузить снова.')) return;
    delete data.bankQr; save(); renderBankQr();
  });
  // Вставка картинки из буфера (Ctrl+V), пока открыта вкладка QR
  document.addEventListener('paste', e => {
    if (location.hash !== '#/requisites/qr') return;
    const item = [...(e.clipboardData ? e.clipboardData.items : [])].find(i => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); setBankQrFromBlob(item.getAsFile()); }
  });

  // ── Вкладки «Реквизиты» / «QR-код» ─────────────────
  window.addEventListener('route', e => {
    if (e.detail.view !== 'requisites') return;
    const isQr = e.detail.hash.startsWith('#/requisites/qr');
    el.dataView.hidden = isQr; el.qrView.hidden = !isQr;
    document.querySelectorAll('.subtabs__link').forEach(a => {
      if (a.dataset.sub === (isQr ? 'qr' : 'data')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (isQr) { if (!el.qPurpose.value) el.qPurpose.value = data.purpose || ''; renderQr(); renderBankQr(); } else renderData();
  });
  window.addEventListener('requisites:reload', () => { load(); renderData(); renderQr(); renderBankQr(); });

  load();
  renderData();
})();
