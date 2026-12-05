// Photo events speak of photos, not articles: the shared pages' wording, swapped for these events
// only (the middleware wraps t() with it). English key → the photo event's English key; both are
// translated as usual. Writing events never see this.
const SWAP = {
  Articles: 'Photos',
  articles: 'photos',
  Article: 'Photo',
  '{n} article': '{n} photo',
  '{n} articles': '{n} photos',
  'New article': 'New photo',
  'Accepted articles': 'Accepted photos',
  'Count of accepted articles': 'Count of accepted photos',
  'articles accepted': 'photos accepted',
  'No accepted articles yet.': 'No accepted photos yet.',
  'Results count accepted articles': 'Results count accepted photos',
  'Articles still standing': 'Photos still standing',
  'Accepted articles still standing': 'Accepted photos still standing',
  '{n} of {m} accepted articles still stand': '{n} of {m} accepted photos still stand',
  '{n}% of accepted articles still stand': '{n}% of accepted photos still stand',
  'Check all articles now': 'Check all photos now',
  'Checking the articles against the wikis; reload in a minute.': 'Checking the photos on Commons; reload in a minute.',
  'No entered article was deleted, redirected, moved or cut down.': 'No entered photo was deleted, redirected or renamed.',
  'Articles to look at': 'Photos to look at',
  'Anyone may submit an article for its author': 'Anyone may submit a photo for its photographer',
  'Only you can submit your articles': 'Only you can submit your photos',
  'My articles from the event': 'My photos from the event',
  'Find their articles': 'Find their photos',
  'Looking for your articles…': 'Looking for your photos…',
  'Pick articles or write titles, then check them.': 'Pick photos or write file names, then check them.',
  'Article title': 'File name',
  'Articles, one per line': 'Files, one per line',
  'Articles, by hand': 'Files, by hand',
  'Give the articles, one per line.': 'Give the files, one per line.',
  'Words, then articles': 'Photos',
};

const swapFor = (type) => (['photo', 'photowalk'].includes(type) ? SWAP : null);

// Wraps a translator: a photo event's key first, then the usual translation.
function wrap(t, type) {
  const map = swapFor(type);
  if (!map || t.photoWords) return t;
  const w = (key, values) => t(Object.prototype.hasOwnProperty.call(map, key) ? map[key] : key, values);
  w.photoWords = true;
  return w;
}

module.exports = { SWAP, wrap };
