// Minimal RFC4180-ish CSV parsing for contact-list import
// (routes/contactLists.js). No CSV library exists anywhere in this
// codebase (confirmed via grep during Phase 3 planning) - this is a small,
// bounded parser for exactly the 2-column shape a contact export needs
// (name, phone), not a general-purpose CSV engine, so hand-rolling it with
// real test coverage is more controllable than adding a new dependency for
// one narrow use case.
//
// Supports: comma-delimited, an optional header row (name/phone in either
// order, case-insensitive), double-quoted fields containing commas, and
// "" as an escaped quote inside a quoted field (the one RFC4180 escaping
// rule contact exports actually use in practice), and line breaks inside a
// quoted field (an Excel cell with several lines stays one row). Does NOT
// support custom delimiters.

// Splits the file into records on line breaks outside quotes, so a quoted
// multi-line cell (a message pasted into Excel) is not read as extra rows.
function splitCsvRecords(text) {
  const records = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      records.push(text.slice(start, i));
      if (ch === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
    }
  }
  records.push(text.slice(start));
  return records;
}

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields.map((f) => f.trim());
}

// Digits-only, matching how phone numbers are actually stored throughout
// this codebase (e.g. "919876543210", never "+91 98765 43210" - that
// formatting only ever appears in display-only seed/mock data). Accepts an
// optional leading '+' and strips spaces/hyphens/parens before validating,
// so a human-formatted export ("+91 98765-43210") still normalizes cleanly.
// 10-15 digits covers real-world national numbers through E.164's max
// length without hand-coding country-specific rules this app has no other
// precedent for anywhere else in its validation.
//
// Also strips invisible Unicode format characters (\p{Cf}: left-to-right
// marks, zero-width spaces, BOMs) that come along when a number is copied
// from a spreadsheet or a phone's contact card - found in production
// (2026-11-25) as a trailing U+202C on a real contact, which Meta would
// reject on every send. Shared with the Hub API (routes/apiV1Messages.js,
// apiV1Contacts.js) so both paths store numbers the same way.
const { isUserId } = require('./waAddress');

function normalizePhone(raw) {
  // A hidden number's WhatsApp user ID ("IN.1349...") is an address too: keep its dot.
  if (isUserId(String(raw ?? '').trim())) return String(raw).trim();
  const stripped = String(raw ?? '').replace(/\p{Cf}/gu, '').replace(/[\s\-().]/g, '').replace(/^\+/, '');
  return stripped;
}

// A number someone typed in India (CSV import, Add Contact): add the 91 that
// WhatsApp always sends, so the same person isn't saved twice
// (build-docs/features/phone-duplicates.md). "+..." or "00..." means the
// country code is already there and is kept as typed. Not used for the Hub
// API, whose callers send full numbers.
function withIndiaCode(raw) {
  const typed = String(raw ?? '').replace(/\p{Cf}/gu, '').trim();
  const digits = normalizePhone(typed);
  if (/^(\+|00)/.test(typed)) return digits.replace(/^00/, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
  return digits;
}

function isValidPhone(normalized) {
  return /^[0-9]{10,15}$/.test(normalized);
}

// Hub API error text for a value that isn't a phone number. Quotes what was
// received, since the usual cause is an automation tool (n8n, Zapier) sending
// a field that doesn't exist, which arrives as "undefined" or empty.
function invalidPhoneMessage(field, raw) {
  const shown = String(raw ?? '').slice(0, 40);
  return `${field} must be a phone number with country code, digits only (10-15 digits, e.g. 919876543210). Received "${shown}".`
    + (/^(undefined|null|)$/i.test(shown.trim()) ? ' This usually means the field your automation reads does not exist - check its name.' : '');
}

// Only name/phone are ever read by default - a column like "tags" is not
// silently dropped: see the unrecognized-column check below. `tags` becomes
// a third known/read column, but ONLY for a caller that opts in via
// `{ includeTags: true }` (routes/contacts.js, since item 8's contact_tags
// table gives it somewhere real to go) - routes/contactLists.js's campaign-
// audience import calls this with no options and still gets an honest
// "ignored" notice for a tags column, since that path genuinely doesn't
// wire tags through.
//
// `opt_in` (consent hardening Phase 3) follows the exact same opt-in-
// parameter shape as `includeTags`: only read when the caller passes
// `{ includeOptIn: true }` (routes/contacts.js's /import, and ONLY when
// that route's own explicit confirmation/method fields are present - see
// its own comment for why a bare column value is never enough on its own
// to record real consent).
const KNOWN_COLUMNS = new Set(['name', 'phone']);
const TAGS_COLUMN = 'tags';
const OPT_IN_COLUMN = 'opt_in';
const TRUTHY_OPT_IN_VALUES = new Set(['yes', 'y', 'true', '1']);

// A cell like "VIP;Repeat Customer" - semicolon-separated since comma is
// this parser's field delimiter. Free-text names, no format validation
// (unlike contact_attribute_values): tagsRepo.findOrCreateByName makes any
// non-empty name usable.
function parseTagNames(raw) {
  return (raw || '')
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean);
}

// A cell like "yes"/"y"/"true"/"1" (case-insensitive) means opted in;
// anything else (empty, "no", "0", unrecognized text) means not opted in -
// never a hard parse error, since a missing/blank cell is a completely
// ordinary "this row isn't opted in," not a malformed row.
function parseOptInValue(raw) {
  return TRUTHY_OPT_IN_VALUES.has((raw || '').trim().toLowerCase());
}

// Returns { validRows: [{name, phone, tags?}], errors: [{row, reason}] } -
// every row is accounted for in exactly one of the two arrays, never
// silently dropped. `row` in an error is the 1-indexed row number as it
// appears in the uploaded file (including the header line, matching what a
// person looking at the file in a spreadsheet app would call "row N"), so a
// client can find and fix the actual bad line. `tags` is present on each
// row only when `includeTags` is true; omitted entirely otherwise, so a
// caller that doesn't want it never sees the field at all.
//
// `mapping` (the Contacts import window, build-docs/features/csv-import-mapping.md):
// the person chose which column is what - { phone, name, tags, optIn: column
// index or null, fields: [{ col, ... }] }. Column names no longer matter,
// skipped columns get no notes (they were skipped on purpose), and each row
// carries its file row number and the mapped field values.
// A file saved without UTF-8 (e.g. Excel's plain "CSV") turns every Tamil or
// emoji character into "?", so a name arrives as "???? ?????". Runs of 2+ "?"
// are dropped; if no letter is left the name is unreadable ('') and the
// contact keeps its existing name, or its number when it is new.
function readableName(name) {
  if (!/\?{2,}/.test(name)) return name;
  const rest = name.replace(/\?{2,}/g, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}/u.test(rest) ? rest.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.)]+$/gu, '') : '';
}

function parseContactsCsv(text, { includeTags = false, includeOptIn = false, mapping = null } = {}) {
  const lines = splitCsvRecords(text || '').filter((line, i, arr) => !(i === arr.length - 1 && line === ''));
  if (lines.length === 0) {
    return { validRows: [], errors: [{ row: 1, reason: 'File is empty.' }] };
  }

  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const col = (i) => (Number.isInteger(i) && i >= 0 && i < header.length ? i : -1);
  const nameIdx = mapping ? col(mapping.name) : header.indexOf('name');
  const phoneIdx = mapping ? col(mapping.phone) : header.indexOf('phone');
  const tagsIdx = !includeTags ? -1 : mapping ? col(mapping.tags) : header.indexOf(TAGS_COLUMN);
  const optInIdx = !includeOptIn ? -1 : mapping ? col(mapping.optIn) : header.indexOf(OPT_IN_COLUMN);
  const fieldCols = mapping ? (mapping.fields || []).filter((fc) => col(fc.col) !== -1) : [];
  if (phoneIdx === -1) {
    return {
      validRows: [],
      errors: [{ row: 1, reason: mapping
        ? 'Choose which column has the phone number.'
        : 'No "phone" column found in the header row. Expected columns: name, phone (in either order).' }],
    };
  }

  const validRows = [];
  const errors = [];
  const seenInFile = new Set();
  let codeAdded = 0;
  const knownColumns = new Set([
    ...KNOWN_COLUMNS,
    ...(includeTags ? [TAGS_COLUMN] : []),
    ...(includeOptIn ? [OPT_IN_COLUMN] : []),
  ]);

  // Report, never silently ignore, any column this parser doesn't read.
  // This is a header-level (not per-row) problem, reported once at row 1
  // alongside the "no phone column" case above, and does NOT block the
  // import - name/phone (and tags/opt_in, when included) still proceed.
  // Tagged with type: 'unrecognized_column' (unlike every other entry this
  // function pushes) so callers can keep it out of their numeric
  // failed/rejected row counts while still surfacing it in the errors array
  // itself; it does not correspond to any one failed data row.
  if (!mapping && header.some((h) => h === OPT_IN_COLUMN) && !includeOptIn) {
    // Distinct, more specific wording than the generic unrecognized-column
    // message below - a bare "not imported yet" would be actively
    // misleading here: this column IS read elsewhere, just not without the
    // caller's explicit confirmation (see routes/contacts.js) - silence
    // about consent is worse than silence about an unsupported column.
    errors.push({
      row: 1,
      reason: 'An "opt_in" column was found but ignored - marking contacts opted in from a CSV needs an explicit consent confirmation (method + confirmed), not just this column. No contact\'s consent status was changed by this import.',
      type: 'unrecognized_column',
    });
  }
  for (const col of mapping ? [] : new Set(header.filter((h) => h && !knownColumns.has(h) && h !== OPT_IN_COLUMN))) {
    errors.push({
      row: 1,
      reason: `Column "${col}" is not imported yet - only "name"${includeTags ? ', "phone", and "tags"' : ' and "phone"'} are read. Contacts were still imported from those columns; "${col}" was ignored for every row.`,
      type: 'unrecognized_column',
      column: col,
    });
  }

  for (let i = 1; i < lines.length; i++) {
    const rowNum = i + 1; // 1-indexed, header is row 1
    const raw = lines[i];
    if (raw.trim() === '') continue; // a genuinely blank line is not a data-loss risk, silently skipping it isn't "dropping a bad row"

    const fields = parseCsvLine(raw);
    const phoneRaw = fields[phoneIdx];
    const name = nameIdx !== -1 ? (fields[nameIdx] || '') : '';
    const phone = withIndiaCode(phoneRaw);
    // Name the person in every rejection, so the list says who was left out.
    const who = name.trim() ? ` (${name.trim()})` : '';

    if (!phoneRaw) {
      errors.push({ row: rowNum, reason: `Missing phone number${who}.` });
      continue;
    }
    if (!isValidPhone(phone)) {
      errors.push({ row: rowNum, reason: `"${phoneRaw}"${who} is not a valid phone number (expected 10-15 digits, optionally with +/spaces/hyphens).` });
      continue;
    }
    if (seenInFile.has(phone)) {
      errors.push({ row: rowNum, reason: `Duplicate: "${phoneRaw}"${who} is already on an earlier row of this file, so this row was skipped.` });
      continue;
    }
    seenInFile.add(phone);
    if (phone !== normalizePhone(phoneRaw)) codeAdded += 1;
    const readable = readableName(name.trim());
    if (readable !== name.trim()) {
      errors.push({
        row: rowNum, type: 'unreadable_name',
        reason: readable
          ? `Part of the name "${name.trim()}" (${phoneRaw}) could not be read, so it was saved as "${readable}". The file was not saved as UTF-8, which turns Tamil letters into "?".`
          : `The name "${name.trim()}" (${phoneRaw}) could not be read, so the contact keeps its existing name, or its number if new. The file was not saved as UTF-8, which turns Tamil letters into "?".`,
      });
    }
    const row = { name: readable || phone, phone };
    if (includeTags) row.tags = tagsIdx !== -1 ? parseTagNames(fields[tagsIdx]) : [];
    if (includeOptIn) row.optIn = optInIdx !== -1 ? parseOptInValue(fields[optInIdx]) : false;
    if (mapping) {
      row.row = rowNum;
      row.fields = fieldCols.map((fc) => ({ ...fc, value: (fields[fc.col] || '').trim() })).filter((fc) => fc.value);
    }
    validRows.push(row);
  }

  return { validRows, errors, codeAdded };
}

// For the import window: every column with up to 3 example values and a
// guess of what it is. Name/phone/tags/opt-in are guessed once (first
// match); links, long messages and serial numbers are skipped; common
// contact details (email, city, course...) become a new field named after
// the column; anything else is skipped until the person picks otherwise.
const GUESSES = [
  ['phone', /^(phone|mobile|number|(phone|mobile|contact|whatsapp|wa)[ _-]?(no\.?|number))$/],
  ['name', /^(?!(company|business|brand|shop|course|product|plan|college|school|institute|father|mother|parent|guardian|last|user|file)[ _-]?name$)(.*[ _-])?name$/],
  ['tags', /^tags?$/],
  ['opt_in', /^opt[ _-]?in$/],
  ['skip', /^(s|sr|sl|serial)?[ .]*(no\.?|number)?$|^(#|id|serial)$/],
  ['new', /email|city|course|company|product|plan|address|state|pin ?code|gender|birthday|dob|occupation|qualification/],
];
function fieldNameFor(headerText) {
  return headerText.toLowerCase().replace(/\(.*?\)/g, '').trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
}
function previewCsv(text) {
  const records = splitCsvRecords(text || '').filter((r) => r.trim() !== '');
  const header = records.length ? parseCsvLine(records[0]).map((h) => h.replace(/^\uFEFF/, '').trim()) : [];
  const body = records.slice(1).map(parseCsvLine);
  const taken = new Set();
  const columns = header.map((h, index) => {
    const values = body.map((r) => (r[index] || '').trim()).filter(Boolean);
    const samples = values.slice(0, 3).map((v) => v.replace(/\s+/g, ' ')).map((v) => (v.length > 60 ? v.slice(0, 57) + '...' : v));
    const key = h.toLowerCase().replace(/\s+/g, ' ');
    let guess = (GUESSES.find(([, re]) => re.test(key)) || ['skip'])[0];
    if (values.some((v) => /^https?:\/\//i.test(v) || v.length > 60)) guess = 'skip';
    if (['phone', 'name', 'tags', 'opt_in'].includes(guess)) {
      if (taken.has(guess)) guess = 'skip'; else taken.add(guess);
    }
    return { index, header: h || `Column ${index + 1}`, samples, guess, fieldName: fieldNameFor(h || `column_${index + 1}`) };
  });
  if (!taken.has('phone')) {
    const byDigits = columns.find((c) => c.guess === 'skip' && c.samples.length
      && c.samples.every((v) => isValidPhone(withIndiaCode(v))));
    if (byDigits) byDigits.guess = 'phone';
  }
  return { rowCount: body.length, columns };
}

module.exports = { parseCsvLine, normalizePhone, withIndiaCode, isValidPhone, invalidPhoneMessage, parseContactsCsv, previewCsv };
