// An event kept linked to Feather or Fountain (kept in step, or tracked): which one, and its page there.
// The same test as the bold source mark beside an event's name.
const on = (w, k) => w && w[k + 'Code'] && (w[k + 'Auto'] || w[k + 'TrackOnly']);
function linkedFrom(wikis) {
  const ws = (wikis || []).filter((w) => w.status !== 'pending');
  return ws.some((w) => on(w, 'feather')) ? 'feather' : ws.some((w) => on(w, 'fountain')) ? 'fountain' : null;
}
// The address of the event on its source (the first wiki linked to it).
function sourceUrl(wikis, from) {
  const w = (wikis || []).find((x) => x[from + 'Code'] && (x[from + 'Auto'] || x[from + 'TrackOnly'])) || (wikis || []).find((x) => x[from + 'Code']);
  if (!w) return null;
  return from === 'feather' ? `https://feather.toolforge.org/contests/${encodeURIComponent(w.featherCode)}` : `https://fountain.toolforge.org/editathons/${encodeURIComponent(w.fountainCode)}`;
}
const LINK_FIELDS = { status: true, featherCode: true, featherAuto: true, featherTrackOnly: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true };
module.exports = { linkedFrom, sourceUrl, LINK_FIELDS };
