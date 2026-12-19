// The usage events the assistant widget may report, and the values each field may take. Anything
// else is dropped, so the log only ever holds these fields. They measure the path from opening the
// chat to sending an enquiry, and what visitors think of the answers.

const TEXT_CHARS = 400;
const SESSION_ID = /^[a-z0-9]{8,32}$/;
const COURSE_ID = /^[\w-]{1,24}$/;
const LINK = /^#[\w:-]{1,40}$/;
const PLACES = ['panel', 'popup'];

const FIELDS = {
  open: { origin: ['launcher', 'popup'] },
  ask: { origin: ['typed', 'chip', 'starter', 'popup_question', 'popup_typed', 'popup_chip'] },
  card_details: { course: COURSE_ID, place: PLACES },
  card_enquire: { course: COURSE_ID, place: PLACES },
  link: { target: LINK },
  feedback: { rating: ['up', 'down'], reason: ['not_answered', 'wrong', 'inappropriate', 'other'], question: 'text', answer: 'text' },
  enquiry_submit: { chat_used: 'boolean', program: 'text' },
};

function cleanValue(rule, value) {
  if (Array.isArray(rule)) return rule.includes(value) ? value : undefined;
  if (rule instanceof RegExp) return typeof value === 'string' && rule.test(value) ? value : undefined;
  if (rule === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (rule === 'text' && typeof value === 'string') {
    const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TEXT_CHARS);
    return text || undefined;
  }
  return undefined;
}

/** @param {unknown} input @returns {object | null} the event with only its allowed fields, or null */
export function cleanEvent(input) {
  if (typeof input?.type !== 'string' || typeof input.sid !== 'string') return null;
  if (!Object.hasOwn(FIELDS, input.type) || !SESSION_ID.test(input.sid)) return null;
  const fields = FIELDS[input.type];
  const event = { type: input.type, sid: input.sid };
  for (const [name, rule] of Object.entries(fields)) {
    const value = cleanValue(rule, input[name]);
    if (value !== undefined) event[name] = value;
  }
  return event;
}
