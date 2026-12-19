// TechnoXamm assistant: a chat panel that answers from this page (server side: api/chat.js), and an
// "Ask about this course" block inside the page's course popups. One file, no dependencies. Both sit
// in shadow roots, so the page's styles and the assistant's never clash, and both use the page's own
// colour variables, so light and dark themes follow by themselves.
(() => {
  const SCRIPT_URL = document.currentScript?.src ?? location.href;
  const CHAT_URL = new URL('api/chat', SCRIPT_URL).href;
  const EVENT_URL = new URL('api/event', SCRIPT_URL).href;
  const QUESTIONS_URL = new URL('assistant-questions.json', SCRIPT_URL).href;
  const STORE_KEY = 'technoxamm-assistant';
  const MAX_HISTORY = 16; // messages sent with each question; the server keeps the same number
  const MAX_STORED = 40; // messages kept for this browser tab
  const MAX_CHARS = 1200;
  const MAX_VIEWED = 6;
  // Measured on deepseek-flash: the first words arrive 0.4–0.55 s after asking. The status line only
  // shows when an answer is well behind that.
  const STATUS_DELAY_MS = 1500;
  const PHONE_QUERY = '(max-width: 640px)';
  const GREETING =
    'Hi! Ask me about our courses, the Bath Spa University certificates or studying in the UK. I can also take you to the right part of this page.';
  const STARTERS = ['Which course suits me?', 'Tell me about the Bath Spa certificate', 'How can I study in the UK?', 'How do I get fees and batch dates?'];
  const COURSE_STARTERS = ['Who is this course for?', 'Is it live or recorded?', 'How do I get the fees and start date?'];
  const FEEDBACK_REASONS = [
    ['not_answered', 'Didn’t answer my question'],
    ['wrong', 'Wrong information'],
    ['inappropriate', 'Inappropriate'],
    ['other', 'Something else'],
  ];
  const DISCLAIMER = 'AI assistant. It can make mistakes, so please confirm fees and dates with our team.';
  const FALLBACK_ERROR = 'Sorry, I can’t answer right now. Please use the [enquiry form](#enquire) and our team will reply.';

  const svg = (path, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${path}</svg>`;
  const stroke = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  const ICONS = {
    chat: svg(`<path d="M4 5h16v11H9l-5 4z" ${stroke}/>`),
    close: svg(`<path d="M6 6l12 12M18 6L6 18" ${stroke}/>`, 22),
    send: svg(`<path d="M5 12h13M13 6l6 6-6 6" ${stroke}/>`),
    up: svg(`<path d="M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.3 20H7" ${stroke}/>`, 18),
    down: svg(`<path d="M7 13V4H4v9zM7 13l4 8c1.5 0 2.5-1 2.5-2.5V15h5a2 2 0 0 0 2-2.3l-1.2-7A2 2 0 0 0 17.3 4H7" ${stroke}/>`, 18),
  };

  // ---------- Styles ----------
  // Shared by the panel and the course popup block: messages, course cards, chips and feedback.
  const COMMON_STYLES = `
    * { box-sizing: border-box; }
    button { font: inherit; cursor: pointer; touch-action: manipulation; }
    .msg { max-width: 92%; padding: 10px 14px; border-radius: 14px; overflow-wrap: anywhere; }
    .msg p { margin: 0; }
    .msg p + p, .msg ul + p, .msg p + ul { margin-top: 8px; }
    .msg ul { margin: 0; padding-left: 20px; }
    .msg li + li { margin-top: 4px; }
    .bot { align-self: flex-start; background: var(--soft, #f2f7f8); border-bottom-left-radius: 4px; }
    .user { align-self: flex-end; background: var(--navy, #0d2750); color: var(--bg, #fff); border-bottom-right-radius: 4px; white-space: pre-wrap; }
    .bot a { color: var(--teal-d, #0a766c); font-weight: 600; text-underline-offset: 3px; }
    .error { border: 1px solid var(--line, #dde6ea); }
    .typing:empty::before { content: '•••'; letter-spacing: 3px; color: var(--mut, #55657d); animation: pulse 1s ease-in-out infinite; }
    .status { color: var(--mut, #55657d); font-size: 14px; }
    @keyframes pulse { 50% { opacity: 0.35; } }

    .reply { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
    .cards { display: grid; gap: 8px; width: 100%; }
    .card {
      padding: 14px 16px; border: 1px solid var(--line, #dde6ea); border-radius: 12px;
      background: var(--card, #fff); color: var(--ink, #14243d);
    }
    .badge { margin: 0 0 4px; font-size: 11px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; color: var(--teal-d, #0a766c); }
    .card h3 { margin: 0; font-size: 16px; line-height: 1.3; font-weight: 700; color: var(--navy, #0d2750); }
    .reason { margin: 6px 0 0; font-size: 14px; }
    .facts { margin: 6px 0 0; font-size: 13px; color: var(--mut, #55657d); }
    .card-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .primary, .secondary {
      min-height: 44px; padding: 0 16px; border-radius: 8px; font-size: 14px; font-weight: 700;
      transition: transform 160ms var(--ease-out);
    }
    .primary { border: 2px solid var(--teal-d, #0a766c); background: var(--teal-d, #0a766c); color: var(--bg, #fff); }
    .secondary { border: 1px solid var(--line, #dde6ea); background: transparent; color: var(--ink, #14243d); }
    .primary:active, .secondary:active, .chip:active, .rate:active { transform: scale(0.97); }

    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip {
      min-height: 40px; padding: 8px 14px; border: 1px solid var(--line, #dde6ea); border-radius: 99px;
      background: var(--card, #fff); color: var(--ink, #14243d); font-size: 14px; text-align: left;
      transition: transform 160ms var(--ease-out), border-color 150ms ease;
    }

    .feedback { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--mut, #55657d); font-size: 13px; }
    .feedback p { margin: 0 4px 0 0; }
    .rate {
      display: grid; place-items: center; width: 44px; height: 44px; border: 0; border-radius: 10px;
      background: transparent; color: var(--mut, #55657d); transition: transform 160ms var(--ease-out);
    }

    :focus-visible { outline: 3px solid var(--teal, #0e8f83); outline-offset: 2px; }
    .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (hover: hover) and (pointer: fine) {
      .chip:hover { border-color: var(--teal, #0e8f83); }
      .secondary:hover { border-color: var(--teal, #0e8f83); }
      .rate:hover { color: var(--ink, #14243d); }
    }
    @media (prefers-reduced-motion: reduce) { .typing:empty::before { animation: none; } }
  `;

  const SEND_STYLES = `
    .send {
      display: grid; place-items: center; width: 48px; height: 48px; flex: none; border: 0; border-radius: 10px;
      background: var(--teal-d, #0a766c); color: var(--bg, #fff);
      transition: transform 160ms var(--ease-out), opacity 150ms ease;
    }
    .send:active { transform: scale(0.97); }
    .send:disabled { opacity: 0.45; cursor: default; }
  `;

  const PANEL_STYLES = `
    :host { all: initial; }
    .root {
      --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
      --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
      font: 400 16px/1.5 Manrope, system-ui, sans-serif;
      color: var(--ink, #14243d);
      -webkit-tap-highlight-color: transparent;
    }
    .launcher {
      position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); z-index: 1000;
      display: inline-flex; align-items: center; gap: 8px; min-height: 48px; padding: 0 20px;
      border: 0; border-radius: 99px; background: var(--teal-d, #0a766c); color: var(--bg, #fff);
      font-weight: 700; box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
      transition: transform 160ms var(--ease-out), opacity 200ms ease;
    }
    .launcher:active { transform: scale(0.97); }
    .open-state .launcher { opacity: 0; pointer-events: none; }
    .panel {
      position: fixed; top: 0; right: 0; bottom: 0; z-index: 1001; width: min(400px, 100vw);
      display: grid; grid-template-rows: auto minmax(0, 1fr) auto auto;
      background: var(--bg, #fff); border-left: 1px solid var(--line, #dde6ea);
      box-shadow: -8px 0 32px rgb(0 0 0 / 0.12);
      transform: translateX(100%); visibility: hidden;
      transition: transform 200ms var(--ease-out), visibility 0s linear 200ms;
    }
    .open-state .panel { transform: none; visibility: visible; transition: transform 300ms var(--ease-drawer), visibility 0s; }
    @media ${PHONE_QUERY} {
      .panel { width: 100vw; height: 100dvh; top: auto; border-left: 0; transform: translateY(100%); }
    }
    @media (prefers-reduced-motion: reduce) {
      .panel, .open-state .panel { transform: none; opacity: 0; transition: opacity 200ms ease, visibility 0s linear 200ms; }
      .open-state .panel { opacity: 1; transition: opacity 200ms ease, visibility 0s; }
    }
    .head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: calc(12px + env(safe-area-inset-top, 0px)) 12px 12px 20px; border-bottom: 1px solid var(--line, #dde6ea);
    }
    .head h2 { margin: 0; font: 700 1.125rem/1.25 Fraunces, Georgia, serif; color: var(--navy, #0d2750); }
    .icon-btn {
      display: grid; place-items: center; width: 44px; height: 44px; flex: none;
      border: 0; border-radius: 10px; background: transparent; color: var(--mut, #55657d);
      transition: transform 160ms var(--ease-out);
    }
    .icon-btn:active { transform: scale(0.97); }
    .log { display: flex; flex-direction: column; gap: 12px; padding: 20px; overflow-y: auto; overscroll-behavior: contain; }
    .composer { display: flex; align-items: flex-end; gap: 8px; padding: 12px 12px 8px; border-top: 1px solid var(--line, #dde6ea); }
    textarea {
      flex: 1; min-width: 0; max-height: 132px; padding: 11px 14px; resize: none;
      border: 1px solid var(--mut, #55657d); border-radius: 10px;
      background: var(--card, #fff); color: var(--ink, #14243d); font: inherit; font-size: 16px;
    }
    textarea:focus-visible { outline-offset: 0; }
    .disclaimer { margin: 0; padding: 0 16px calc(12px + env(safe-area-inset-bottom, 0px)); font-size: 12px; line-height: 1.4; color: var(--mut, #55657d); text-align: center; }
    .panel:focus-visible { outline: none; }
    @media (hover: hover) and (pointer: fine) { .icon-btn:hover { color: var(--ink, #14243d); } }
  `;

  // The block inside a course popup inherits the popup's font, so it reads as part of the page.
  const COURSE_BLOCK_STYLES = `
    :host { display: block; margin-top: 28px; --ease-out: cubic-bezier(0.23, 1, 0.32, 1); }
    .ask { padding: 20px; border: 1px solid var(--line, #dde6ea); border-radius: 14px; background: var(--soft, #f2f7f8); }
    .ask h3 { margin: 0; font-size: 1.125rem; line-height: 1.3; color: var(--navy, #0d2750); }
    .ask h3 + .log { margin-top: 0; }
    .ask > .chips, .ask h3 { margin-bottom: 14px; }
    .ask .disclaimer { margin: 12px 0 0; font-size: 12px; line-height: 1.4; color: var(--mut, #55657d); }
    .ask .bot { background: var(--card, #fff); }
    .log { display: flex; flex-direction: column; gap: 12px; }
    .log:not(:empty) { margin-top: 16px; }
    .composer { display: flex; gap: 8px; margin-top: 16px; }
    input {
      flex: 1; min-width: 0; min-height: 48px; padding: 0 14px; border: 1px solid var(--mut, #55657d); border-radius: 10px;
      background: var(--card, #fff); color: var(--ink, #14243d); font: inherit; font-size: 16px;
    }
    input:focus-visible { outline-offset: 0; }
    .continue {
      min-height: 44px; margin-top: 8px; padding: 0; border: 0; background: none;
      color: var(--teal-d, #0a766c); font-weight: 700; text-decoration: underline; text-underline-offset: 3px;
    }
  `;

  // ---------- State for this browser tab ----------
  const randomId = () =>
    (globalThis.crypto?.randomUUID?.() ?? `${Math.random()}${Math.random()}`).replace(/[^a-z0-9]/gi, '').slice(0, 16).toLowerCase();

  function readStore() {
    try {
      return JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '{}') ?? {};
    } catch {
      return {}; // storage blocked or unreadable: start a fresh conversation
    }
  }
  const saved = readStore();
  const sid = typeof saved.sid === 'string' && /^[a-z0-9]{8,32}$/.test(saved.sid) ? saved.sid : randomId();
  let history = Array.isArray(saved.history) ? saved.history : [];
  let viewed = Array.isArray(saved.viewed) ? saved.viewed : [];
  let openCourse = null; // the course whose popup is open
  let busy = false;
  let panelStale = true; // the panel redraws from history when it next opens

  function persist() {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify({ sid, history: history.slice(-MAX_STORED), viewed }));
    } catch {
      // Storage full or blocked: the conversation still works until the page is closed.
    }
  }

  // Anonymous usage events (api/event.js). Best effort: a lost event must never break the chat.
  function track(type, data = {}) {
    // text/plain lets the event go to the API on another origin without a CORS preflight.
    const body = new Blob([JSON.stringify({ type, sid, ...data })], { type: 'text/plain' });
    try {
      if (navigator.sendBeacon?.(EVENT_URL, body)) return;
    } catch {
      // fall through to fetch
    }
    fetch(EVENT_URL, { method: 'POST', body, keepalive: true }).catch(() => {});
  }

  // What the visitor is looking at, sent with each question (validated by api/_lib/context.js).
  function pageContext() {
    const line = window.innerHeight * 0.35;
    const section = [...document.querySelectorAll('section[id], header[id]')].find((node) => {
      const box = node.getBoundingClientRect();
      return box.top <= line && box.bottom > line;
    });
    return { section: section?.id, course: openCourse ?? undefined, viewed };
  }

  // ---------- Rendering: a small, safe Markdown subset (paragraphs, lists, bold, page links) ----------
  const INLINE = /\*\*(.+?)\*\*|\[([^\]\n]+)\]\(<?([^)\s<>]+)>?\)/g; // links may come as (<#id>)
  const SAFE_HREF = /^(#[\w:-]+|tel:\+?[\d\s-]+|mailto:[^\s]+)$/;
  // Phone numbers and email addresses written as plain text become tap-to-call and mail links.
  const CONTACT = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(\+\d{1,3}[\d\s-]{7,14}\d)/g;

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function makeButton(className, label, onClick) {
    const button = make('button', className, label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  function appendText(parent, text) {
    let last = 0;
    for (const match of text.matchAll(CONTACT)) {
      parent.append(text.slice(last, match.index));
      const link = make('a', '', match[0]);
      link.href = match[1] ? `mailto:${match[1]}` : `tel:${match[2].replace(/[\s-]/g, '')}`;
      parent.append(link);
      last = match.index + match[0].length;
    }
    parent.append(text.slice(last));
  }

  function renderInline(parent, text) {
    let last = 0;
    for (const match of text.matchAll(INLINE)) {
      appendText(parent, text.slice(last, match.index));
      if (match[1] !== undefined) parent.append(make('strong', '', match[1]));
      else if (SAFE_HREF.test(match[3])) {
        const link = make('a', '', match[2]);
        link.href = match[3];
        parent.append(link);
      } else parent.append(match[2]);
      last = match.index + match[0].length;
    }
    appendText(parent, text.slice(last));
  }

  function renderMarkdown(container, markdown) {
    container.replaceChildren();
    let list = null;
    for (const raw of markdown.split('\n')) {
      const line = raw.trim();
      const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
      if (item) {
        if (!list) container.append((list = make('ul')));
        const li = make('li');
        renderInline(li, item[1]);
        list.append(li);
        continue;
      }
      list = null;
      if (!line) continue;
      const p = make('p');
      renderInline(p, line.replace(/^#+\s*/, ''));
      container.append(p);
    }
  }

  function courseCard(item, thread) {
    const card = make('article', 'card');
    if (item.badge) card.append(make('p', 'badge', item.badge));
    card.append(make('h3', '', item.title));
    if (item.reason) card.append(make('p', 'reason', item.reason));
    if (item.facts?.length) card.append(make('p', 'facts', item.facts.join(' · ')));
    const actions = make('div', 'card-actions');
    actions.append(
      makeButton('primary', 'Enquire', () => {
        track('card_enquire', { course: item.id, place: thread.place });
        goToEnquiry(item.enquireAs);
      }),
    );
    if (!(thread.place === 'popup' && item.id === openCourse)) {
      actions.append(
        makeButton('secondary', 'Course details', () => {
          track('card_details', { course: item.id, place: thread.place });
          openCourseDetails(item.id);
        }),
      );
    }
    card.append(actions);
    return card;
  }

  function chipRow(items, onPick, className = 'chips') {
    const row = make('div', className);
    for (const text of items) row.append(makeButton('chip', text, () => onPick(text)));
    return row;
  }

  function feedbackRow(turn, question) {
    const row = make('div', 'feedback');
    const thank = () => row.replaceChildren(make('p', '', 'Thanks for the feedback.'));
    if (turn.rating) {
      thank();
      return row;
    }
    const rate = (rating, reason) => {
      history = history.map((t) => (t.id === turn.id ? { ...t, rating } : t));
      persist();
      track('feedback', { rating, reason, question, answer: turn.content });
      thank();
    };
    const up = makeButton('rate', '', () => rate('up'));
    const down = makeButton('rate', '', () => {
      row.replaceChildren(make('p', '', 'What went wrong?'), chipRow(FEEDBACK_REASONS.map(([, label]) => label), (label) => rate('down', FEEDBACK_REASONS.find(([, l]) => l === label)[0])));
    });
    up.innerHTML = ICONS.up;
    down.innerHTML = ICONS.down;
    up.setAttribute('aria-label', 'Helpful');
    down.setAttribute('aria-label', 'Not helpful');
    row.append(up, down);
    return row;
  }

  // A thread is where messages go: the panel's log or a popup block's log.
  function addUserMessage(thread, text) {
    const bubble = make('div', 'msg user', text);
    thread.log.append(bubble);
    thread.reveal(bubble);
  }

  function addBotMessage(thread, markdown) {
    const bubble = make('div', 'msg bot');
    renderMarkdown(bubble, markdown);
    thread.log.append(bubble);
    return bubble;
  }

  function addNextChips(thread, items, how) {
    if (items.length) thread.log.append(chipRow(items, (text) => ask(text, thread, how), 'chips next'));
  }

  // One answer as it arrives: text, course cards (before or after the text, in the order the model
  // sends them), then feedback and follow-up chips once it is complete.
  function startReply(thread) {
    const wrap = make('div', 'reply');
    const bubble = make('div', 'msg bot typing');
    wrap.setAttribute('aria-busy', 'true');
    wrap.append(bubble);
    thread.log.append(wrap);
    thread.reveal(wrap);
    let frame = 0;
    let text = '';
    return {
      status(label) {
        if (!text && !bubble.childElementCount) bubble.append(make('span', 'status', label));
      },
      text(markdown) {
        text = markdown;
        const follow = thread.following();
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          bubble.classList.remove('typing');
          renderMarkdown(bubble, text);
          if (follow) thread.reveal(wrap);
        });
      },
      cards(items) {
        const list = make('div', 'cards');
        for (const item of items) list.append(courseCard(item, thread));
        if (text) wrap.append(list);
        else bubble.before(list);
        thread.reveal(list);
      },
      finish(turn, question) {
        cancelAnimationFrame(frame);
        wrap.removeAttribute('aria-busy');
        if (turn.content) {
          bubble.classList.remove('typing');
          renderMarkdown(bubble, turn.content);
        } else bubble.remove();
        wrap.append(feedbackRow(turn, question));
      },
      fail(message) {
        cancelAnimationFrame(frame);
        wrap.removeAttribute('aria-busy');
        bubble.classList.remove('typing');
        bubble.classList.add('error');
        renderMarkdown(bubble, text ? `${text}\n\n${message}` : message);
      },
    };
  }

  function renderSavedReply(thread, turn, question) {
    const reply = startReply(thread);
    if (turn.cardsFirst && turn.cards?.length) reply.cards(turn.cards);
    if (turn.content) reply.text(turn.content);
    if (!turn.cardsFirst && turn.cards?.length) reply.cards(turn.cards);
    reply.finish(turn, question);
  }

  // ---------- Talking to the server ----------
  class AssistantError extends Error {}

  async function errorMessage(res) {
    const body = await res.json().catch(() => null);
    return body?.error ? `${body.error} You can also use the [enquiry form](#enquire).` : FALLBACK_ERROR;
  }

  async function* readEvents(body) {
    const reader = body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) yield JSON.parse(line);
    }
    if (buffer.trim()) yield JSON.parse(buffer);
  }

  const forServer = (messages) =>
    messages
      .slice(-MAX_HISTORY)
      .map((m) => (m.role === 'user' ? { role: 'user', content: m.content } : { role: 'assistant', content: m.content, picks: m.picks, suggestions: m.suggestions }));

  const sendButtons = new Set();
  function setBusy(value) {
    busy = value;
    for (const button of sendButtons) button.disabled = value;
  }

  async function ask(question, thread, how) {
    const text = question.trim().slice(0, MAX_CHARS);
    if (!text || busy) return;
    setBusy(true);
    thread.log.querySelectorAll('.next').forEach((row) => row.remove());
    addUserMessage(thread, text);
    const reply = startReply(thread);
    const turn = { id: randomId(), role: 'assistant', content: '', picks: [], suggestions: [], cards: [], cardsFirst: false };
    const sent = [...history, { role: 'user', content: text }];
    track('ask', { origin: how });
    const timer = setTimeout(() => reply.status('Checking the course pages…'), STATUS_DELAY_MS);
    try {
      const res = await fetch(CHAT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: forServer(sent), context: pageContext() }),
      });
      if (!res.ok || !res.body) throw new AssistantError(await errorMessage(res));
      let complete = false;
      for await (const event of readEvents(res.body)) {
        clearTimeout(timer);
        if (event.t === 'text') {
          turn.content += event.v;
          reply.text(turn.content);
        } else if (event.t === 'courses' && Array.isArray(event.items)) {
          turn.cards = event.items;
          turn.picks = event.items.map((item) => ({ course_id: item.id, reason: item.reason }));
          turn.cardsFirst = !turn.content;
          reply.cards(event.items);
        } else if (event.t === 'chips' && Array.isArray(event.items)) turn.suggestions = event.items.map(String);
        else if (event.t === 'error') throw new AssistantError(FALLBACK_ERROR);
        else if (event.t === 'done') complete = true;
      }
      if (!complete) throw new AssistantError(FALLBACK_ERROR);
      history = [...sent, turn].slice(-MAX_STORED);
      persist();
      reply.finish(turn, text);
      addNextChips(thread, turn.suggestions, thread.place === 'popup' ? 'popup_chip' : 'chip');
      thread.answered?.();
      if (thread !== panelThread) panelStale = true;
    } catch (err) {
      console.error('TechnoXamm assistant:', err);
      reply.fail(err instanceof AssistantError ? err.message : FALLBACK_ERROR);
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  }

  // ---------- Moving around the page ----------
  const phone = window.matchMedia(PHONE_QUERY);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const courseDialog = document.getElementById('cd');

  const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
  const closeCourseDialog = () => courseDialog?.open && courseDialog.close();

  // Opens a course's details the way the page's own "View program" buttons do.
  function openCourseDetails(id) {
    if (phone.matches) closePanel();
    document.querySelector(`[data-m="${CSS.escape(id)}"]`)?.click();
  }

  // Takes the visitor to the enquiry form with the course chosen, as the page's own enquire buttons do.
  function goToEnquiry(option) {
    closeCourseDialog();
    closePanel();
    const select = document.getElementById('c');
    const index = option && select ? [...select.options].findIndex((o) => o.text === option) : -1;
    if (index >= 0) {
      select.selectedIndex = index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    scrollToId('enquire');
    if (!phone.matches) document.querySelector('#f input, #f select')?.focus({ preventScroll: true });
  }

  function followLink(href) {
    track('link', { target: href });
    const course = href.match(/^#course:([\w-]+)$/);
    if (course) return openCourseDetails(course[1]);
    if (href === '#enquire') return goToEnquiry(null);
    closeCourseDialog();
    if (phone.matches) closePanel();
    scrollToId(href.slice(1));
  }

  function handleLinks(container) {
    container.addEventListener('click', (event) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      const href = link?.getAttribute('href') ?? '';
      if (!href.startsWith('#')) return;
      event.preventDefault();
      followLink(href);
    });
  }

  // ---------- The chat panel ----------
  const host = make('div');
  host.id = 'technoxamm-assistant';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>${COMMON_STYLES}${SEND_STYLES}${PANEL_STYLES}</style>
    <div class="root">
      <button class="launcher" type="button" aria-expanded="false" aria-controls="tx-panel">${ICONS.chat}Ask TechnoXamm</button>
      <section class="panel" id="tx-panel" role="dialog" aria-labelledby="tx-title" tabindex="-1">
        <div class="head">
          <h2 id="tx-title">TechnoXamm Assistant</h2>
          <button class="icon-btn close" type="button" aria-label="Close assistant">${ICONS.close}</button>
        </div>
        <div class="log" role="log" aria-live="polite"></div>
        <form class="composer">
          <label class="vh" for="tx-input">Your question</label>
          <textarea id="tx-input" rows="1" maxlength="${MAX_CHARS}" placeholder="Ask a question…" enterkeyhint="send"></textarea>
          <button class="send" type="submit" aria-label="Send">${ICONS.send}</button>
        </form>
        <p class="disclaimer">${DISCLAIMER}</p>
      </section>
    </div>`;

  const $ = (selector) => shadow.querySelector(selector);
  const root = $('.root');
  const panel = $('.panel');
  const launcher = $('.launcher');
  const panelLog = $('.log');
  const panelForm = $('.composer');
  const panelInput = $('textarea');
  sendButtons.add($('.send'));

  const panelThread = {
    place: 'panel',
    log: panelLog,
    following: () => panelLog.scrollHeight - panelLog.scrollTop - panelLog.clientHeight < 80,
    reveal: () => panelLog.scrollTo({ top: panelLog.scrollHeight }),
  };

  function renderPanel() {
    panelLog.replaceChildren();
    addBotMessage(panelThread, GREETING);
    history.forEach((turn, i) => {
      if (turn.role === 'user') addUserMessage(panelThread, turn.content);
      else renderSavedReply(panelThread, turn, history[i - 1]?.content ?? '');
    });
    const last = history.at(-1);
    if (!last) addNextChips(panelThread, STARTERS, 'starter');
    else if (last.role === 'assistant') addNextChips(panelThread, last.suggestions ?? [], 'chip');
    panelStale = false;
    panelThread.reveal();
  }

  const isPanelOpen = () => root.classList.contains('open-state');

  function openPanel(origin) {
    if (panelStale) renderPanel();
    root.classList.add('open-state');
    launcher.setAttribute('aria-expanded', 'true');
    panel.setAttribute('aria-modal', String(phone.matches));
    track('open', { origin });
    // Wait for visibility to switch on before moving focus into the panel. On phones focus the panel
    // itself: focusing the input would raise the keyboard over the suggested questions.
    requestAnimationFrame(() => (phone.matches ? panel : panelInput).focus({ preventScroll: true }));
  }

  function closePanel() {
    if (!isPanelOpen()) return;
    root.classList.remove('open-state');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.focus({ preventScroll: true });
  }

  launcher.addEventListener('click', () => openPanel('launcher'));
  $('.close').addEventListener('click', closePanel);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePanel();
  });
  handleLinks(panelLog);

  panelForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const text = panelInput.value;
    panelInput.value = '';
    panelInput.style.height = '';
    ask(text, panelThread, 'typed');
  });
  panelInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      panelForm.requestSubmit();
    }
  });
  panelInput.addEventListener('input', () => {
    panelInput.style.height = 'auto';
    panelInput.style.height = `${panelInput.scrollHeight}px`;
  });

  // ---------- "Ask about this course", inside the page's course popup ----------
  // The popup is a modal dialog, so the rest of the page (the chat panel included) cannot be used
  // while it is open: questions about the course are answered right here, in the popup.
  let courseQuestions = null;
  const loadCourseQuestions = () =>
    (courseQuestions ??= fetch(QUESTIONS_URL)
      .then((res) => (res.ok ? res.json() : {}))
      .then((data) => data?.courses ?? {})
      .catch((err) => {
        console.error('TechnoXamm assistant: no course questions', err);
        return {};
      }));

  function mountCourseBlock(courseId) {
    const body = document.getElementById('cdb');
    if (!body || body.querySelector('.tx-ask-host')) return;
    const blockHost = make('div', 'tx-ask-host');
    const blockRoot = blockHost.attachShadow({ mode: 'open' });
    blockRoot.innerHTML = `
      <style>${COMMON_STYLES}${SEND_STYLES}${COURSE_BLOCK_STYLES}</style>
      <section class="ask" aria-labelledby="tx-ask-title">
        <h3 id="tx-ask-title">Ask about this course</h3>
        <div class="log" aria-live="polite"></div>
        <form class="composer">
          <label class="vh" for="tx-ask-input">Your question about this course</label>
          <input id="tx-ask-input" maxlength="${MAX_CHARS}" placeholder="Type your question" enterkeyhint="send" autocomplete="off">
          <button class="send" type="submit" aria-label="Send">${ICONS.send}</button>
        </form>
        <button class="continue" type="button" hidden>Continue in chat</button>
        <p class="disclaimer">${DISCLAIMER}</p>
      </section>`;
    const log = blockRoot.querySelector('.log');
    const input = blockRoot.querySelector('input');
    const send = blockRoot.querySelector('.send');
    const continueButton = blockRoot.querySelector('.continue');
    sendButtons.add(send);
    send.disabled = busy;

    const thread = {
      place: 'popup',
      log,
      following: () => true,
      reveal: (node) => node?.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' }),
      answered: () => (continueButton.hidden = false),
    };
    handleLinks(log);
    loadCourseQuestions().then((all) => {
      if (log.childElementCount) return;
      const list = Array.isArray(all[courseId]) && all[courseId].length ? all[courseId] : COURSE_STARTERS;
      addNextChips(thread, list.slice(0, 3), 'popup_question');
    });
    blockRoot.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (busy) return;
      const text = input.value;
      input.value = '';
      ask(text, thread, 'popup_typed');
    });
    continueButton.addEventListener('click', () => {
      closeCourseDialog();
      openPanel('popup');
    });

    const header = body.querySelector('.cdh');
    if (header) header.after(blockHost);
    else body.prepend(blockHost);
  }

  if (courseDialog) {
    const body = document.getElementById('cdb');
    // The page fills the popup when a "View program" button is clicked; add the block once it has.
    if (body) new MutationObserver(() => openCourse && mountCourseBlock(openCourse)).observe(body, { childList: true });
    courseDialog.addEventListener('close', () => {
      openCourse = null;
      for (const button of sendButtons) if (!button.isConnected) sendButtons.delete(button);
      if (panelStale && isPanelOpen()) renderPanel();
    });
  }

  // Capture phase, so the course is known before the page's own handler fills the popup.
  document.addEventListener(
    'click',
    (event) => {
      const trigger = event.target instanceof Element ? event.target.closest('[data-m]') : null;
      if (!trigger) return;
      openCourse = trigger.getAttribute('data-m');
      viewed = [...viewed.filter((id) => id !== openCourse), openCourse].slice(-MAX_VIEWED);
      persist();
      loadCourseQuestions();
    },
    true,
  );

  // The end of the funnel: an enquiry sent, and whether the visitor had used the assistant.
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.id !== 'f') return;
      track('enquiry_submit', { chat_used: history.length > 0, program: String(new FormData(form).get('c') ?? '') });
    },
    true,
  );

  document.body.append(host);
})();
