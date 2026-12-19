// Presentation tools, after Anthropic's commerce-agents blueprint (github.com/anthropics/commerce-agents,
// plugins/commerce-builder/skills/commerce-ui-tools): a card is a tool call. The model chooses which
// courses and says why in one clause; every fact on the card is joined here from the page's own course
// records, so the visitor never sees a model-written duration, certificate or fee. Follow-up chips are
// a tool too, sent in the same reply as the answer.

export const MAX_PICKS = 3;
export const MAX_REASON_CHARS = 140;
export const MAX_SUGGESTIONS = 4;
export const MAX_SUGGESTION_CHARS = 80;

/** @param {string[]} courseIds @returns {{ name: string, description: string, parameters: object }[]} */
export function presentationTools(courseIds) {
  return [
    {
      name: 'present_courses',
      description:
        'Show courses as cards. The website fills in the title, format and facts from the course pages, so do not ' +
        'repeat them in your text. Recommended course first. Each reason is one clause tying the course to what the ' +
        'visitor said.',
      parameters: {
        type: 'object',
        properties: {
          picks: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_PICKS,
            items: {
              type: 'object',
              properties: {
                course_id: { type: 'string', enum: courseIds },
                reason: { type: 'string', maxLength: MAX_REASON_CHARS },
              },
              required: ['course_id', 'reason'],
              additionalProperties: false,
            },
          },
        },
        required: ['picks'],
        additionalProperties: false,
      },
    },
    {
      name: 'present_suggestions',
      description: 'Give this reply its follow-up chips: what the visitor would most likely tap next, worded as they would type it.',
      parameters: {
        type: 'object',
        properties: {
          suggestions: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_SUGGESTIONS,
            items: { type: 'string', maxLength: MAX_SUGGESTION_CHARS },
          },
        },
        required: ['suggestions'],
        additionalProperties: false,
      },
    },
  ];
}

// Invisible, control and bidirectional-override characters out; whitespace collapsed.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g;
export const cleanText = (value, maxChars) =>
  typeof value === 'string' ? value.normalize('NFKC').replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, maxChars) : '';

const parseArgs = (raw) => {
  if (raw && typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/**
 * @param {unknown} rawArgs the model's arguments, as a JSON string or an object
 * @param {Map<string, import('./courses.js').Course>} coursesById
 * @returns {{ items: object[], picks: { course_id: string, reason: string }[], dropped: string[] }}
 */
export function enrichCourses(rawArgs, coursesById) {
  const picks = Array.isArray(parseArgs(rawArgs)?.picks) ? parseArgs(rawArgs).picks : [];
  const seen = new Set();
  const dropped = [];
  const kept = [];
  for (const pick of picks) {
    const id = typeof pick?.course_id === 'string' ? pick.course_id : '';
    if (!coursesById.has(id)) {
      dropped.push(id || '(none)');
      continue;
    }
    if (seen.has(id) || kept.length >= MAX_PICKS) continue;
    seen.add(id);
    kept.push({ course_id: id, reason: cleanText(pick.reason, MAX_REASON_CHARS) });
  }
  const items = kept.map(({ course_id, reason }) => {
    const course = coursesById.get(course_id);
    return {
      id: course.id,
      title: course.title,
      badge: course.badge,
      facts: course.facts.slice(0, 3),
      enquireAs: course.enquireAs,
      reason,
    };
  });
  return { items, picks: kept, dropped };
}

/** @param {unknown} rawArgs @returns {string[]} */
export function sanitizeSuggestions(rawArgs) {
  const list = parseArgs(rawArgs)?.suggestions;
  if (!Array.isArray(list)) return [];
  const chips = list.map((s) => cleanText(s, MAX_SUGGESTION_CHARS)).filter(Boolean);
  return [...new Set(chips)].slice(0, MAX_SUGGESTIONS);
}
