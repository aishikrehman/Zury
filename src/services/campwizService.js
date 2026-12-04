// A CampWiz campaign (Wiki Loves Folklore and others) as Zury keeps it: the campaign's id and its
// Commons category. Its numbers (files, uploaders) are read in the browser from Commons (track.js).
// CampWiz can't be read from a browser (no CORS), so its public campaign list is passed along here:
// only a campaign's name and dates, kept 30 minutes.
function campaignId(url) {
  const s = String(url || '').trim();
  const m = s.match(/campaign\/([A-Za-z0-9_-]+)/) || s.match(/^([A-Za-z0-9_-]{2,40})$/);
  return m ? m[1] : '';
}
const categoryName = (c) => String(c || '').trim().replace(/^https?:\/\/[^/]+\/wiki\//, '').replace(/^(Category|বিষয়শ্রেণী|বিষয়শ্রেণি):/i, '').replace(/_/g, ' ').trim();

let list = null;
async function campaign(id) {
  if (!id) return null;
  if (!list || Date.now() - list.at > 1800000) {
    const r = await fetch('https://campwiz.toolforge.org/api/v2/campaign/?limit=1000', { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    const j = r && r.ok ? await r.json().catch(() => null) : null;
    list = { at: Date.now(), data: (j && j.data) || (list && list.data) || [] };
  }
  const c = list.data.find((x) => x.campaignId === id);
  return c ? { name: (c.name || '').trim(), start: c.startDate, end: c.endDate } : null;
}

module.exports = { campaignId, categoryName, campaign };
