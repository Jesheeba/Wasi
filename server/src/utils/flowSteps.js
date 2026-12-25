// Config checks for the MC-3 flow steps (build-docs/features/mc-3-flow-steps.md).
// Each check returns plain-language problems ([] = fine). Used by
// flowValidation (blocks activation) and by flowEngine at run time.
// Limits are Meta's: list message (body 1024, button 20, 10 rows, row title 24,
// description 72), media caption 1024.
const crypto = require('crypto');

const MEDIA_TYPES = ['image', 'video', 'document'];

const len = (v) => String(v ?? '').trim().length;

function checkMediaConfig(c = {}) {
  const problems = [];
  if (len(c.caption) > 1024) problems.push('The caption is longer than 1024 characters.');
  if (len(c.filename) > 240) problems.push('The file name is longer than 240 characters.');
  if (c.file_id) return problems; // an uploaded file: flowFiles.fileProblem / igAutomationChecks
  if (!MEDIA_TYPES.includes(c.media_type)) problems.push('Choose image, video or document.');
  let url = null;
  try { url = new URL(String(c.media_url || '').trim()); } catch { /* reported below */ }
  if (url?.protocol !== 'https:') problems.push('Upload a file, or enter a file link starting with https://');
  return problems;
}

function checkListConfig(c = {}) {
  const problems = [];
  if (!len(c.body)) problems.push('No message text set for this list.');
  if (len(c.body) > 1024) problems.push('The message is longer than 1024 characters.');
  if (!len(c.button) || len(c.button) > 20) problems.push('The list button text must be 1 to 20 characters.');
  if (len(c.section_title) > 24) problems.push('The section title is longer than 24 characters.');
  const rows = Array.isArray(c.rows) ? c.rows : [];
  if (rows.length < 1 || rows.length > 10) problems.push('A list needs 1 to 10 options.');
  const ids = new Set();
  for (const r of rows) {
    if (!len(r.title) || len(r.title) > 24) problems.push(`Option "${r.title || ''}" must be 1 to 24 characters.`);
    if (len(r.description) > 72) problems.push(`Option "${r.title}": the description is longer than 72 characters.`);
    if (!len(r.id) || ids.has(r.id)) problems.push(`Option "${r.title || ''}" needs its own id.`);
    ids.add(r.id);
  }
  return problems;
}

// The one section a list step sends (a title is only required by Meta with
// two or more sections).
function listSections(c) {
  const rows = (c.rows || []).map((r) => ({
    id: String(r.id), title: String(r.title).trim(),
    ...(len(r.description) ? { description: String(r.description).trim() } : {}),
  }));
  return [{ ...(len(c.section_title) ? { title: String(c.section_title).trim() } : {}), rows }];
}

function checkRandomizerConfig(c = {}) {
  const paths = Array.isArray(c.paths) ? c.paths : [];
  if (paths.length < 2 || paths.length > 5) return ['A randomizer needs 2 to 5 paths.'];
  const problems = [];
  const ids = new Set();
  let total = 0;
  for (const p of paths) {
    if (!len(p.id) || ids.has(p.id)) problems.push(`Path "${p.label || ''}" needs its own id.`);
    ids.add(p.id);
    if (!len(p.label)) problems.push('Every path needs a name.');
    if (!Number.isInteger(p.weight) || p.weight < 0 || p.weight > 100) problems.push(`Path "${p.label || ''}": the share must be a whole number from 0 to 100.`);
    else total += p.weight;
  }
  if (!problems.length && total !== 100) problems.push(`The path shares add up to ${total}%, not 100%.`);
  return problems;
}

// Weighted pick. `rand(n)` returns an integer in [0, n); injectable so a test
// can check the distribution with a seeded generator.
function pickPath(paths, rand = crypto.randomInt) {
  const r = rand(100);
  let upTo = 0;
  for (const p of paths) {
    upTo += p.weight;
    if (r < upTo) return p;
  }
  return paths[paths.length - 1];
}

function checkNotifyConfig(c = {}) {
  if (!len(c.message)) return ['No message set for your team.'];
  if (len(c.message) > 1000) return ['The message for your team is longer than 1000 characters.'];
  return [];
}

module.exports = {
  MEDIA_TYPES, checkMediaConfig, checkListConfig, listSections, checkRandomizerConfig, pickPath, checkNotifyConfig,
};
