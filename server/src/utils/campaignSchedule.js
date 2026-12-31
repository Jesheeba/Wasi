// When a campaign may be scheduled (build-docs/features/campaign-scheduling.md).
const MIN_AHEAD_MS = 5 * 60 * 1000;
const MAX_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;

// A plain-language problem with the chosen time, or null.
function scheduleProblem(scheduledAt, now = Date.now()) {
  const ahead = new Date(scheduledAt).getTime() - now;
  if (!(ahead >= MIN_AHEAD_MS)) return 'Choose a time at least 5 minutes from now.';
  if (ahead > MAX_AHEAD_MS) return 'Choose a time within the next 30 days.';
  return null;
}

module.exports = { scheduleProblem, MIN_AHEAD_MS, MAX_AHEAD_MS };
