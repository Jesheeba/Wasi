// Turns an uploaded contact file into CSV text, so every import keeps one
// parser (csvContacts.js). A CSV passes through; an Excel .xlsx is read here
// (build-docs/features/excel-import.md): a zip of XML files, read with node's
// own zlib rather than a new dependency. Reads the first visible sheet's
// values only - no formulas, styles or macros are evaluated.
//
// The file comes from a user, so every size is capped before it is used and
// the XML is walked once with a linear tokenizer (no backtracking regex over
// the whole file).
const zlib = require('zlib');

class UploadFileError extends Error {}

const MAX_PART_BYTES = 40 * 1024 * 1024; // one unzipped XML file
const MAX_ROWS = 100000;
const MAX_COLUMNS = 200;
const UNREADABLE = 'This Excel file could not be read. Open it in Excel, choose Save As > Excel Workbook (.xlsx) or CSV, and try again.';

function unzip(buffer) {
  // The end-of-directory record sits in the last 64 KB (it may be followed by a comment).
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd === -1) throw new UploadFileError(UNREADABLE);
  const count = buffer.readUInt16LE(eocd + 10);
  let at = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new UploadFileError(UNREADABLE);
    const nameLength = buffer.readUInt16LE(at + 28);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength).replace(/^\//, '');
    entries.set(name.toLowerCase(), {
      method: buffer.readUInt16LE(at + 10), size: buffer.readUInt32LE(at + 20), offset: buffer.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return (name) => {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return null;
    const start = entry.offset + 30 + buffer.readUInt16LE(entry.offset + 26) + buffer.readUInt16LE(entry.offset + 28);
    const data = buffer.subarray(start, start + entry.size);
    if (entry.method === 0) return data.toString('utf8');
    try {
      return zlib.inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES }).toString('utf8');
    } catch (err) {
      if (err.code === 'ERR_BUFFER_TOO_LARGE') throw new UploadFileError('This Excel file is too large. Split it into smaller files and import them one by one.');
      throw err;
    }
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w{2,4});/gi, (all, code) => {
    if (code[0] !== '#') return ENTITIES[code] ?? all;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }).replace(/_x000D_/g, '');
}

// Calls visit({ close, selfClosing, name, attrs }, textAfter) for each tag, in order.
function walk(xml, visit) {
  const re = /<(\/?)([\w.:-]+)([^<>]*)>([^<]*)/g;
  let m;
  while ((m = re.exec(xml))) {
    visit({ close: m[1] === '/', selfClosing: m[3].endsWith('/'), name: m[2].replace(/^.*:/, ''), attrs: m[3] }, m[4]);
  }
}
const attr = (attrs, name) => {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`));
  return m ? decode(m[1] ?? m[2]) : null;
};

function firstSheetPath(read) {
  const sheets = [];
  let date1904 = false;
  walk(read('xl/workbook.xml') || '', (tag) => {
    if (tag.close) return;
    if (tag.name === 'sheet') sheets.push({ id: attr(tag.attrs, '[\\w]+:id'), state: attr(tag.attrs, 'state') });
    if (tag.name === 'workbookPr') date1904 = /^(1|true)$/.test(attr(tag.attrs, 'date1904') || '');
  });
  const sheet = sheets.find((s) => !s.state || s.state === 'visible') || sheets[0];
  if (!sheet) throw new UploadFileError(UNREADABLE);
  let target = null;
  walk(read('xl/_rels/workbook.xml.rels') || '', (tag) => {
    if (tag.name === 'Relationship' && attr(tag.attrs, 'Id') === sheet.id) target = attr(tag.attrs, 'Target');
  });
  if (!target) throw new UploadFileError(UNREADABLE);
  return { path: target.startsWith('/') ? target.slice(1) : `xl/${target}`, date1904 };
}

function sharedStrings(xml) {
  const strings = [];
  let current = null;
  let phonetic = false; // <rPh> is a pronunciation guide, not part of the text
  walk(xml || '', (tag, text) => {
    if (tag.name === 'si') {
      if (tag.close || tag.selfClosing) { strings.push(current || ''); current = null; } else current = '';
    } else if (tag.name === 'rPh') phonetic = !tag.close;
    else if (tag.name === 't' && !tag.close && !phonetic && current !== null) current += decode(text);
  });
  return strings;
}

// Which cell styles show a number as a date (Excel stores dates as day counts).
function dateStyles(xml) {
  const custom = new Map();
  const styles = [];
  let inCellXfs = false;
  walk(xml || '', (tag) => {
    if (tag.name === 'numFmt') custom.set(attr(tag.attrs, 'numFmtId'), attr(tag.attrs, 'formatCode') || '');
    else if (tag.name === 'cellXfs') inCellXfs = !tag.close;
    else if (tag.name === 'xf' && inCellXfs && !tag.close) {
      const id = attr(tag.attrs, 'numFmtId');
      const code = custom.get(id);
      styles.push(code !== undefined
        ? /[dmy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))
        : (id >= 14 && id <= 17) || Number(id) === 22);
    }
  });
  return styles;
}

function dateText(serial, date1904) {
  const ms = Math.round((serial + (date1904 ? 1462 : 0)) * 86400) * 1000 + Date.UTC(1899, 11, 30);
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(serial);
  const iso = date.toISOString();
  return serial % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

function columnIndex(ref) {
  const letters = (ref || '').match(/^[A-Z]{1,3}/);
  return letters ? [...letters[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : -1;
}

function sheetRows(xml, strings, isDate, date1904) {
  const rows = [];
  let row = null;
  let cell = null;
  let inValue = false;
  const finishCell = () => {
    const { type, style, col } = cell;
    let value = cell.text;
    if (type === 's') value = strings[Number(value)] ?? '';
    else if (type === 'e') value = '';
    else if (type === 'b') value = value === '1' ? 'yes' : 'no';
    else if (type === 'n' && value !== '' && Number.isFinite(Number(value))) {
      // A long phone number is stored as 9.19876543210E11.
      value = isDate[style] ? dateText(Number(value), date1904) : String(Number(value));
    }
    if (col >= 0 && col < MAX_COLUMNS) row[col] = value;
    cell = null;
  };
  walk(xml, (tag, text) => {
    if (tag.name === 'row' && !tag.close) {
      const number = Number(attr(tag.attrs, 'r')) || rows.length + 1;
      if (Math.max(number, rows.length + 1) > MAX_ROWS) throw new UploadFileError(`This Excel file has more than ${MAX_ROWS.toLocaleString('en-IN')} rows. Split it into smaller files.`);
      // Empty rows are left out of the file; keep them so "row 12" in an
      // import report is row 12 in Excel.
      while (rows.length < number - 1) rows.push([]);
      row = [];
      row.next = 0;
      rows.push(row);
    } else if (tag.name === 'c' && row) {
      if (tag.close) { if (cell) finishCell(); return; }
      const ref = columnIndex(attr(tag.attrs, 'r'));
      const col = ref === -1 ? row.next : ref;
      row.next = col + 1;
      cell = { col, type: attr(tag.attrs, 't') || 'n', style: Number(attr(tag.attrs, 's')) || 0, text: '' };
      if (tag.selfClosing) cell = null;
    } else if (cell && (tag.name === 'v' || tag.name === 't')) {
      inValue = !tag.close && !tag.selfClosing;
      if (inValue) cell.text += decode(text);
    }
  });
  return rows;
}

function xlsxToCsv(buffer) {
  try {
    const read = unzip(buffer);
    const { path, date1904 } = firstSheetPath(read);
    const sheet = read(path);
    if (sheet === null) throw new UploadFileError(UNREADABLE);
    const rows = sheetRows(sheet, sharedStrings(read('xl/sharedStrings.xml')), dateStyles(read('xl/styles.xml')), date1904);
    const lines = rows.map((r) => {
      const cells = Array.from(r, (v) => v ?? '');
      return cells.some((v) => v.trim()) ? cells.map((v) => `"${v.replace(/"/g, '""')}"`).join(',') : '';
    });
    // The first filled row is the header.
    const header = lines.findIndex(Boolean);
    return header === -1 ? '' : lines.slice(header).join('\n');
  } catch (err) {
    if (err instanceof UploadFileError) throw err;
    throw new UploadFileError(UNREADABLE); // a damaged zip or offset, never a server fault
  }
}

function uploadToCsvText(buffer) {
  const start = buffer.subarray(0, 4).toString('latin1');
  if (start === 'PK\x03\x04') return xlsxToCsv(buffer);
  if (start === '\xD0\xCF\x11\xE0') throw new UploadFileError('This is an older Excel file (.xls) or has a password. In Excel, choose Save As > Excel Workbook (.xlsx) without a password, and try again.');
  if (start === '%PDF') throw new UploadFileError('PDF files cannot be imported. Use an Excel (.xlsx) or CSV file.');
  return buffer.toString('utf8');
}

module.exports = { uploadToCsvText, UploadFileError };
