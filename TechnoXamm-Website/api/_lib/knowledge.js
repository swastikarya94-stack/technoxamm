// Turns the site's own page into plain text for the assistant, so the bot answers from what the
// page says today and nothing else. Section ids stay as [#id] markers and course detail templates
// as [course:id] markers, so the assistant can point visitors to the right place.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', rarr: '→', copy: '©', times: '×' };

export const decodeEntities = (text) =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, code) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? match;
    const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : match;
  });

export function pageToKnowledge(html) {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|noscript|select)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<template\b[^>]*\bid="t-([\w-]+)"[^>]*>/gi, '\n\n[course:$1]\n')
    .replace(/<(section|header|footer|div|article|main|nav)\b[^>]*\bid="([\w-]+)"[^>]*>/gi, '\n\n[#$2]\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n## ')
    .replace(/<(br|li|p|tr|dt|dd|\/p|\/li|\/h[1-6]|\/div|\/tr|\/dd|\/dt|\/section|\/template)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeEntities(text)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line, i, lines) => line && !(line.startsWith('## ') === false && line === lines[i - 1]))
    .join('\n');
}

// The places the assistant may link to: each [#id] or [course:id] marker that has a heading
// right after it, with that heading as its label. Anything else on the page has no anchor.
export function linkTargets(knowledge) {
  const lines = knowledge.split('\n');
  return lines.flatMap((line, i) => {
    const marker = line.match(/^\[(#[\w-]+|course:[\w-]+)\]$/);
    if (!marker) return [];
    const heading = lines.slice(i + 1, i + 4).find((l) => l.startsWith('## '));
    if (!heading) return [];
    const href = marker[1].startsWith('#') ? marker[1] : `#${marker[1]}`;
    return [{ href, label: heading.slice(3) }];
  });
}
