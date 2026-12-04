// Word counts: the rule ztools (ztools.toolforge.org, by RIFAT712) uses, written again here step
// by step so both tools give the same numbers: clean the wikitext, then count the tokens with a
// letter of the wiki's own script (Bengali on Bengali wikis, Devanagari on Hindi ones…) and, for
// non-Latin scripts, no Latin letter. On Bengali wikis this is exactly ztools' count.
const { scriptFor, countZtools } = require('../../public/js/wikitext');

function countPlain(text) {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const METHODS = ['auto', 'ztools', 'plain'];

// Every wiki, every event: the ztools rule.
function methodFor() {
  return 'ztools';
}

module.exports = { scriptFor, countZtools, countPlain, methodFor, METHODS };
