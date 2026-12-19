// The course records behind the assistant's course cards, read from the page's own course detail
// templates (<template id="t-…">). Cards show these facts, never text the model wrote, so a card
// can only say what the page says.
import { decodeEntities } from './knowledge.js';

const text = (html) => decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const first = (html, pattern) => {
  const match = html.match(pattern);
  return match ? text(match[1]) : null;
};

/**
 * @typedef {{ id: string, title: string, badge: string | null, summary: string | null,
 *   facts: string[], enquiryNote: string | null, enquireAs: string | null, questions: string[] }} Course
 */

/** @param {string} html the whole page @returns {Course[]} */
export function extractCourses(html) {
  const courses = [];
  for (const [, id, body] of html.matchAll(/<template\b[^>]*\bid="t-([\w-]+)"[^>]*>([\s\S]*?)<\/template>/gi)) {
    const title = first(body, /<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    if (!title) continue;
    const leads = [...body.matchAll(/<p\b[^>]*class="lead"[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => text(m[1]));
    const tags = body.match(/<div\b[^>]*class="tags"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
    courses.push({
      id,
      title,
      badge: first(body, /class="tg2"[^>]*>([\s\S]*?)<\//i),
      summary: leads[0] ?? null,
      facts: [...tags.matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => text(m[1])).filter(Boolean),
      enquiryNote: leads.find((lead) => /enquir/i.test(lead)) ?? null,
      enquireAs: body.match(/\bdata-o="([^"]+)"/i) ? decodeEntities(body.match(/\bdata-o="([^"]+)"/i)[1]) : null,
      questions: [...body.matchAll(/<summary\b[^>]*>([^<]*\?)\s*<\/summary>/gi)].map((m) => text(m[1])),
    });
  }
  return courses;
}
