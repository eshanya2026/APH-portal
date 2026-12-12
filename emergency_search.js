// Shared by the static portal fallback and the Node search endpoint.
const EmergencySearch = (() => {
  const codeName = /blue|pink|yellow|violet|rrt|red|orange|green|white|black|brown|grey|gray/;
  const queryPattern = new RegExp(String.raw`\bcode\s*(${codeName.source})\b`);
  const policyFilename = new RegExp(String.raw`^code[ _-]+(${codeName.source})(?:[ _-]+policy)?\.pdf$`, 'i');

  function topic(query) {
    const words = query.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const match = words.match(queryPattern);
    if (!match) return '';
    const rest = words.replace(match[0], '').trim().split(/\s+/).filter(Boolean);
    return rest.every(word => /^(all|any|the|a|an|please|show|give|me|list|find|get|i|need|want|what|which|is|are|there|available|related|to|for|about|and|forms?|documents?|resources?|files?|pdfs?|protocols?|policies|policy|guidelines?)$/.test(word)) ? match[1] : '';
  }

  function documentKey(url, category) {
    const documentUrl = decodeURI(url.split('#')[0]);
    const lastSlash = documentUrl.lastIndexOf('/');
    const directory = documentUrl.slice(0, lastSlash + 1);
    if (category !== 'Manuals & SOPs' && !directory.toLowerCase().endsWith('/nabh/')) return documentUrl;
    const policy = documentUrl.slice(lastSlash + 1).match(policyFilename);
    return policy ? directory + 'code ' + policy[1].toLowerCase() + ' policy.pdf' : documentUrl;
  }

  function search(code, catalog, rules) {
    const terms = ['code ' + code, ...(rules[code] || [])];
    const matches = catalog.filter(item => {
      const title = ' ' + item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
      return terms.some(term => title.includes(' ' + term + ' '));
    });
    const documents = new Map();
    for (const item of matches) {
      const key = documentKey(item.url, item.category);
      if (!documents.has(key)) documents.set(key, item);
    }
    const links = [...documents.values()];
    return {
      answer: links.length ? 'Related forms and documents for **Code ' + code.toUpperCase() + '**.' : 'The catalog has no matching forms or documents for this code.',
      links, suggestions: [], auto_open: false
    };
  }
  return { topic, search, documentKey };
})();
if (typeof module !== 'undefined') module.exports = EmergencySearch;
