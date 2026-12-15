/* Create editable Word documents and fill fields in uploaded Word templates. */
(() => {
  'use strict';
  const encoder = new TextEncoder();
  const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const xml = value => String(value)
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);

  function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
  }

  function zip(files) {
    const body = [], directory = [];
    let offset = 0, directoryLength = 0;
    for (const [file, content] of files) {
      const name = encoder.encode(file), bytes = typeof content === 'string' ? encoder.encode(content) : content;
      const crc = crc32(bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x800, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, name.length, true);
      body.push(local.buffer, name, bytes);

      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x800, true);
      entry.setUint16(14, 33, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, bytes.length, true);
      entry.setUint32(24, bytes.length, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      directory.push(entry.buffer, name);
      offset += local.byteLength + name.length + bytes.length;
      directoryLength += entry.byteLength + name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, directory.length / 2, true);
    end.setUint16(10, directory.length / 2, true);
    end.setUint32(12, directoryLength, true);
    end.setUint32(16, offset, true);
    return new Blob([...body, ...directory, end.buffer], { type });
  }

  function create(blocks) {
    const content = blocks.map(({ kind, text }) => {
      const title = kind === 'title', heading = kind === 'heading';
      const next = title || heading ? '<w:keepNext/>' : '';
      const size = title ? 32 : heading ? 26 : 24;
      const align = title ? '<w:jc w:val="center"/>' : '';
      const before = kind === 'signatures' ? 850 : heading ? 200 : 0;
      const bold = title || heading ? '<w:b/>' : '';
      return `<w:p><w:pPr>${next}<w:spacing w:before="${before}" w:after="120" w:line="300" w:lineRule="auto"/>${align}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${bold}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
    }).join('');
    const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
    const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const word = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`;
    return zip([['[Content_Types].xml', types], ['_rels/.rels', rels], ['word/document.xml', word]]);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const wordNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const xmlNS = 'http://www.w3.org/XML/1998/namespace';
  const maxExpanded = 12 * 1024 * 1024;
  const mainPart = 'word/document.xml';
  const templatePart = /^word\/(?:document|header[^/]*|footer[^/]*)\.xml$/;
  const all = (root, tag) => Array.from(root.getElementsByTagNameNS(wordNS, tag));
  const parse = bytes => {
    const text = decoder.decode(bytes);
    if (/<!DOCTYPE/i.test(text)) throw new Error('В бланке есть неподдерживаемый тип XML.');
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('У бланка повреждена разметка Word.');
    return doc;
  };

  async function expand(packed, method, size) {
    if (method === 0 && packed.length === size) return packed;
    if (method !== 8) throw new Error('Этот способ сжатия Word не поддерживается.');
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const result = new Uint8Array(size);
    let offset = 0;
    try {
      for (;;) {
        const { done, value } = await stream.read();
        if (done) break;
        if (offset + value.length > size) throw new Error('Размер содержимого бланка превышен.');
        result.set(value, offset);
        offset += value.length;
      }
    } finally { await stream.cancel().catch(() => {}); }
    if (offset !== size) throw new Error('Бланк Word повреждён.');
    return result;
  }

  async function unzip(buffer) {
    const zip = new DataView(buffer);
    const u16 = at => zip.getUint16(at, true);
    const u32 = at => zip.getUint32(at, true);
    let end = zip.byteLength - 22;
    const min = Math.max(0, end - 65535);
    while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== zip.byteLength)) end--;
    if (end < min || u32(end + 4) || u16(end + 8) !== u16(end + 10)) throw new Error('Нужен обычный файл Word .docx.');
    const count = u16(end + 10);
    let pos = u32(end + 16), expanded = 0;
    if (count > 400 || pos + u32(end + 12) !== end) throw new Error('Бланк Word слишком сложный или повреждён.');
    const entries = new Map();
    for (let index = 0; index < count; index++) {
      if (pos + 46 > end || u32(pos) !== 0x02014b50 || u16(pos + 8) & 1) throw new Error('Бланк Word повреждён или защищён паролем.');
      const method = u16(pos + 10), crc = u32(pos + 16), packedSize = u32(pos + 20), size = u32(pos + 24);
      const nameSize = u16(pos + 28), local = u32(pos + 42);
      if (pos + 46 + nameSize > end || local + 30 > end || u32(local) !== 0x04034b50) throw new Error('Бланк Word повреждён.');
      const name = decoder.decode(new Uint8Array(buffer, pos + 46, nameSize));
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      expanded += size;
      if (expanded > maxExpanded || start + packedSize > end || entries.has(name)) throw new Error('Бланк Word слишком большой или повреждён.');
      const data = await expand(new Uint8Array(buffer, start, packedSize), method, size);
      if (crc32(data) !== crc) throw new Error('Бланк Word повреждён.');
      entries.set(name, data);
      pos += 46 + nameSize + u16(pos + 30) + u16(pos + 32);
    }
    if (!entries.has(mainPart) || !entries.has('[Content_Types].xml') || !entries.has('_rels/.rels') ||
        [...entries.keys()].some(name => /(?:vbaProject|\/activeX\/|\/embeddings\/)/i.test(name))) {
      throw new Error('Загрузите .docx без макросов и встроенных объектов.');
    }
    return entries;
  }

  function paragraphs(root) {
    return all(root, 'p').map(paragraph => all(paragraph, 't').filter(node => {
      let parent = node.parentElement;
      while (parent && !(parent.namespaceURI === wordNS && parent.localName === 'p')) parent = parent.parentElement;
      return parent === paragraph;
    })).filter(nodes => nodes.length);
  }

  const markerPattern = /\{\{([A-Z_]+)\}\}/g;
  const matches = nodes => [...nodes.map(node => node.textContent).join('').matchAll(markerPattern)];

  function fill(root, fields) {
    for (const nodes of paragraphs(root)) {
      const offsets = [];
      let length = 0;
      for (const node of nodes) {
        offsets.push(length);
        length += node.textContent.length;
      }
      for (const match of matches(nodes).reverse()) {
        if (!Object.hasOwn(fields, match[1])) continue;
        const end = match.index + match[0].length;
        const startNode = offsets.findLastIndex(offset => offset <= match.index);
        const endNode = offsets.findLastIndex(offset => offset < end);
        const first = nodes[startNode], last = nodes[endNode];
        const prefix = first.textContent.slice(0, match.index - offsets[startNode]);
        const suffix = last.textContent.slice(end - offsets[endNode]);
        for (let i = startNode + 1; i < endNode; i++) nodes[i].textContent = '';
        const lines = String(fields[match[1]] ?? '').split(/\r?\n/);
        first.setAttributeNS(xmlNS, 'xml:space', 'preserve');
        first.textContent = prefix + lines[0];
        let tail = first;
        for (const line of lines.slice(1)) {
          const br = first.ownerDocument.createElementNS(wordNS, 'w:br');
          const text = first.ownerDocument.createElementNS(wordNS, 'w:t');
          text.setAttributeNS(xmlNS, 'xml:space', 'preserve');
          text.textContent = line;
          tail.after(br, text);
          tail = text;
        }
        if (first === last) tail.textContent += suffix;
        else {
          last.setAttributeNS(xmlNS, 'xml:space', 'preserve');
          last.textContent = suffix;
        }
      }
    }
  }

  function markers(root) {
    return [...new Set(paragraphs(root).flatMap(nodes => matches(nodes).map(match => match[1])))];
  }

  async function readTemplate(buffer) {
    const files = await unzip(buffer);
    const parts = new Map([...files].filter(([name]) => templatePart.test(name)).map(([name, bytes]) => [name, parse(bytes)]));
    const body = all(parts.get(mainPart), 'body')[0];
    if (!body) throw new Error('В Word-бланке отсутствует основной текст.');
    return { files, parts, body };
  }

  async function inspect(buffer) {
    const { parts, body } = await readTemplate(buffer);
    return { fields: [...new Set([...parts.values()].flatMap(markers))], bodyFields: markers(body),
      headerFields: [...parts].filter(([name]) => name !== mainPart).flatMap(([, doc]) => markers(doc)),
      sections: all(body, 'sectPr').length };
  }

  async function fillTemplate(buffer, records) {
    const { files, parts, body } = await readTemplate(buffer);
    if (records.length === 1) {
      for (const doc of parts.values()) fill(doc, records[0]);
    } else {
      const section = body.lastElementChild?.localName === 'sectPr' ? body.lastElementChild : null;
      const original = [...body.children].filter(element => element !== section);
      body.replaceChildren();
      const doc = body.ownerDocument;
      for (const [index, fields] of records.entries()) {
        const page = body.cloneNode(false);
        page.append(...original.map(element => element.cloneNode(true)));
        fill(page, fields);
        // Drawing and bookmark identifiers must be unique within the main part.
        const identifiers = new Map();
        const ids = [...page.getElementsByTagName('*')].filter(element =>
          ['docPr', 'bookmarkStart', 'bookmarkEnd', 'sdtPr'].includes(element.localName));
        for (const element of ids) {
          const bookmark = element.localName.startsWith('bookmark');
          const control = element.localName === 'sdtPr' ? all(element, 'id')[0] : null;
          const key = bookmark ? element.getAttributeNS(wordNS, 'id') : null;
          const next = index * 100000 + identifiers.size + 1;
          const identifier = bookmark ? identifiers.get(key) || next : next;
          identifiers.set(bookmark ? key : element, identifier);
          if (bookmark) {
            element.setAttributeNS(wordNS, 'w:id', String(identifier));
            if (index && element.localName === 'bookmarkStart' && element.hasAttributeNS(wordNS, 'name'))
              element.setAttributeNS(wordNS, 'w:name', element.getAttributeNS(wordNS, 'name') + '_' + index);
          } else if (control) control.setAttributeNS(wordNS, 'w:val', String(identifier));
          else if (element.localName === 'docPr') element.setAttribute('id', String(identifier));
        }
        if (index) {
          const paragraph = doc.createElementNS(wordNS, 'w:p');
          const run = doc.createElementNS(wordNS, 'w:r');
          const br = doc.createElementNS(wordNS, 'w:br');
          br.setAttributeNS(wordNS, 'w:type', 'page');
          run.append(br);
          paragraph.append(run);
          body.append(paragraph);
        }
        body.append(...page.childNodes);
      }
      if (section) body.append(section);
      for (const [name, doc] of parts) if (name !== mainPart) fill(doc, records[0]);
    }
    const serializer = new XMLSerializer();
    for (const [name, doc] of parts) files.set(name, serializer.serializeToString(doc));
    return zip(files);
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.ReestrWord = { create, inspect, fillTemplate, download };
})();
