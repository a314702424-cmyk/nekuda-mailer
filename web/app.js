import { defaultDesign, htmlToText } from './shared/render.js';
import { mountBuilder, h, colorCode } from './builder.js';
import { PERM_GROUPS } from './shared/perms.js';

const app = document.getElementById('app');
const state = { meta: null, lists: [] };

const SUB_STATUS = { active: ['פעיל', 'good'], pending: ['ממתין לאישור', 'warn'], unsubscribed: ['הוסר', 'warn'], bounced: ['קפיצה', 'bad'], blocked: ['חסום', 'bad'] };
const CAMP_STATUS = { draft: ['טיוטה', ''], scheduled: ['מתוזמן', 'warn'], sending: ['בשליחה', 'warn'], paused: ['מושהה', 'bad'], sent: ['נשלח', 'good'] };
const fmt = (n) => Number(n || 0).toLocaleString('he-IL');
const date = (ts) => (ts ? new Date(ts * 1000).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '');
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
const can = (perm) => !!state.meta?.user?.perms?.includes(perm);
const tag = (map, key) => h('span', { class: 'tag ' + (map[key]?.[1] || '') }, map[key]?.[0] || key);

export function toast(msg, bad = false) {
  const el = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}

let loadedVersion = '';
function offerReload(v) {
  if (document.getElementById('nm-newver')) return;
  document.body.append(h('div', { id: 'nm-newver', class: 'newver' }, `המערכת עודכנה לגרסה ${v}. הדף הזה עדיין מציג את הגרסה הקודמת.`,
    h('button', { class: 'primary small', onclick: () => location.reload() }, 'רענון הדף')));
}
async function api(method, url, body, opts = {}) {
  const headers = { 'X-Requested-With': 'nm', ...(opts.headers || {}) };
  if (body !== undefined && !opts.raw) headers['Content-Type'] = 'application/json';
  const res = await fetch('/api' + url, { method, headers, body: body === undefined ? undefined : (opts.raw ? body : JSON.stringify(body)) });
  // השרת עודכן בזמן שהדף פתוח: מציעים רענון, כי הדף עדיין מריץ את הקוד הישן
  const live = res.headers.get('x-nm-version');
  if (live) { if (!loadedVersion) loadedVersion = live; else if (live !== loadedVersion) offerReload(live); }
  if (res.status === 401 && state.meta?.user) { state.meta.user = null; route(); throw new Error('נדרשת התחברות מחדש'); }
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data?.error || 'הפעולה נכשלה');
  return data;
}
/** מריץ פעולה ומציג שגיאה כהודעה במקום לקרוס. */
const safe = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); return undefined; } };

const isAdmin = () => state.meta?.user?.role === 'admin';
const CONFIRM_DELETE = 'מאושר למחיקה';
/**
 * הגנה כפולה על מחיקה: חלון שבו צריך להקליד את משפט האישור. מחזיר את הכותרת שנשלחת לשרת, או null אם בוטל.
 * גם השרת בודק את המשפט ואת היות המשתמש מנהל, כך שאי אפשר לעקוף את החלון.
 */
function confirmDelete(what) {
  return new Promise((resolve) => {
    const box = h('input', { type: 'text', autocomplete: 'off', placeholder: CONFIRM_DELETE });
    const go = h('button', { class: 'danger', disabled: true, onclick: () => { done = { 'X-Confirm-Delete': encodeURIComponent(box.value.trim()) }; d.close(); } }, 'מחיקה לצמיתות');
    let done = null;
    box.oninput = () => { go.disabled = box.value.trim() !== CONFIRM_DELETE; };
    box.onkeydown = (e) => { if (e.key === 'Enter' && !go.disabled) go.click(); };
    const d = dialog('אישור מחיקה', h('div', {}, h('p', {}, what), h('p', { class: 'notice bad' }, 'המחיקה לצמיתות ואי אפשר לבטל אותה.'),
      field(`כדי לאשר, יש להקליד: ${CONFIRM_DELETE}`, box)), (close) => [h('button', { onclick: close }, 'ביטול'), go]);
    d.addEventListener('close', () => resolve(done));
    box.focus();
  });
}

const field = (label, control) => h('div', {}, h('label', {}, label), control);
const text = (value = '', attrs = {}) => h('input', { type: 'text', value, ...attrs });

function listChecks(selected = []) {
  const box = h('div', { class: 'checks' }, state.lists.map((l) => h('label', {},
    h('input', { type: 'checkbox', value: l.id, checked: selected.includes(l.id) }), `${l.name} (${fmt(l.active)})`)));
  if (!state.lists.length) box.append(h('span', { class: 'muted' }, 'עדיין אין רשימות תפוצה.'));
  box.values = () => [...box.querySelectorAll('input:checked')].map((i) => Number(i.value));
  return box;
}
const loadLists = async () => { state.lists = await api('GET', '/lists'); };

function dialog(title, body, actions) {
  const d = h('dialog', {}, h('h2', {}, title), body, h('div', { class: 'row end', style: 'margin-top:16px' }, actions(() => d.close())));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

// ---------- מסגרת וניווט ----------
const NAV = [['#/', 'לוח בקרה', null], ['#/campaigns', 'גליונות', 'campaigns.view'], ['#/queue', 'תור שליחה', 'campaigns.view'], ['#/automations', 'אוטומציות', 'campaigns.view'], ['#/subscribers', 'נמענים', 'subscribers.view'], ['#/bulk', 'פעולות מרוכזות', 'subscribers.view'],
  ['#/lists', 'רשימות תפוצה', 'lists.view'], ['#/compare', 'השוואת גליונות', 'stats.view'], ['#/import', 'ייבוא', 'subscribers.import'], ['#/settings', 'הגדרות', 'settings.manage'], ['#/users', 'משתמשים', 'users.manage']];

function shell(content) {
  const here = location.hash || '#/';
  const on = (href) => (href === '#/' ? here === '#/' : here.startsWith(href) || (href === '#/campaigns' && /^#\/(campaign|stats)\//.test(here)));
  app.replaceChildren(h('div', { class: 'shell' },
    h('nav', { class: 'nav' }, h('div', { class: 'brand' }, 'מערכת הדיוור'),
      NAV.filter(([, , perm]) => !perm || can(perm)).map(([href, label]) => h('a', { href, class: on(href) ? 'on' : '' }, label)),
      h('div', { class: 'foot' }, `${state.meta.user.name} · גרסה ${state.meta.version}`, h('br'),
        h('button', { onclick: safe(async () => { await api('POST', '/logout', {}); state.meta.user = null; route(); }) }, 'התנתקות'))),
    h('main', { class: 'main' }, content)));
}

function authPage() {
  const setup = state.meta.needsSetup;
  const user = text('', { autocomplete: 'username' });
  const pass = h('input', { type: 'password', autocomplete: setup ? 'new-password' : 'current-password' });
  const form = h('form', { class: 'card', onsubmit: safe(async (e) => {
    e.preventDefault();
    await api('POST', setup ? '/setup' : '/login', { username: user.value, password: pass.value });
    state.meta = await api('GET', '/meta');
    route();
  }) },
  h('h1', {}, setup ? 'הקמת המערכת' : 'כניסה למערכת הדיוור'),
  setup ? h('p', { class: 'muted' }, 'זו ההפעלה הראשונה. בחר שם משתמש וסיסמה למנהל (10 תווים לפחות).') : null,
  field('שם משתמש', user), field('סיסמה', pass),
  h('div', { style: 'margin-top:16px' }, h('button', { class: 'primary', type: 'submit' }, setup ? 'יצירת מנהל' : 'כניסה')),
  !setup && state.meta.google ? h('a', { class: 'btn google-btn', href: '/auth/google' }, 'כניסה עם חשבון Google') : null);
  app.replaceChildren(h('div', { class: 'auth' }, form));
}

// ---------- לוח בקרה ----------
function campaignTable(rows) {
  if (!rows.length) return h('p', { class: 'muted' }, 'עדיין אין גליונות.');
  return h('div', { class: 'scroll' }, h('table', { class: 'data' },
    h('tr', {}, ['נושא', 'מצב', 'נשלחו', 'פתיחות', 'קליקים', 'תאריך', ''].map((t) => h('th', {}, t))),
    rows.map((c) => {
      const editable = ['draft', 'scheduled', 'paused'].includes(c.status);
      return h('tr', {},
        h('td', {}, h('a', { href: editable && can('campaigns.edit') ? `#/campaign/${c.id}` : `#/stats/${c.id}` }, c.subject || '(ללא נושא)'), c.auto ? h('span', { class: 'tag', style: 'margin-inline-start:6px' }, 'אוטומציה') : null, c.imported ? h('span', { class: 'tag', style: 'margin-inline-start:6px' }, 'יובא מהמערכת הישנה') : null),
        h('td', {}, tag(CAMP_STATUS, c.status)),
        h('td', { class: 'num' }, `${fmt(c.stats.sent)} / ${fmt(c.stats.total)}`),
        h('td', { class: 'num' }, pct(c.stats.opened, c.stats.sent)),
        h('td', { class: 'num' }, pct(c.stats.clicked, c.stats.sent)),
        h('td', { class: 'num' }, date(c.startedAt || c.scheduledAt || c.updatedAt)),
        h('td', {}, h('div', { class: 'row' },
          h('a', { class: 'btn small', href: `#/stats/${c.id}` }, 'נתונים'),
          can('campaigns.edit') ? h('button', { class: 'small', onclick: safe(async () => { const r = await api('POST', `/campaigns/${c.id}/duplicate`, {}); location.hash = `#/campaign/${r.id}`; }) }, 'שכפול') : null,
          !isAdmin() ? null : h('button', { class: 'small danger', onclick: safe(async () => {
            const headers = await confirmDelete(`למחוק את הגליון "${c.subject || '(ללא נושא)'}"? גם הנתונים הסטטיסטיים שלו יימחקו.`);
            if (!headers) return;
            await api('DELETE', `/campaigns/${c.id}`, undefined, { headers }); route();
          }) }, 'מחיקה'))));
    })));
}

async function dashboardPage() {
  const d = await api('GET', '/dashboard');
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, label));
  shell([
    h('h1', {}, 'לוח בקרה'),
    d.worker?.lastError ? h('div', { class: 'notice bad' }, 'בעיה בשליחה: ' + d.worker.lastError) : null,
    d.pause?.paused ? h('div', { class: 'notice' }, '⏸ ' + d.pause.reason + '. הגליונות נשארים בתור ושום הודעה לא יוצאת עד אז.') : null,
    h('div', { class: 'cards' },
      stat(fmt(d.subscribers.active), 'נמענים פעילים'),
      stat(fmt((d.subscribers.unsubscribed || 0) + (d.subscribers.bounced || 0) + (d.subscribers.blocked || 0)), 'הוסרו או נחסמו'),
      stat(fmt(d.lists), 'רשימות תפוצה'),
      stat(d.dailyLimit ? `${fmt(d.sentToday)} / ${fmt(d.dailyLimit)}` : fmt(d.sentToday), 'נשלחו היום'),
      stat(fmt(d.queue), 'ממתינים בתור')),
    h('div', { class: 'bar' }, h('h2', { style: 'flex:1;margin:0' }, 'גליונות אחרונים'), h('a', { class: 'btn', href: '#/campaigns' }, 'לכל הגליונות')),
    campaignTable(d.recent),
  ]);
}

// ---------- גליונות ----------
async function campaignsPage() {
  const [rows, templates] = await Promise.all([api('GET', '/campaigns'), api('GET', '/templates').catch(() => [])]);
  const create = (mode, template, templateId) => safe(async () => {
    const r = await api('POST', '/campaigns', { mode, template, templateId });
    if (r.template) toast(`הגליון נפתח מהתבנית "${r.template}"`);
    location.hash = `#/campaign/${r.id}`;
  });
  const def = templates.find((t) => t.isDefault);
  const pick = templates.length ? h('select', { title: 'פתיחת גליון חדש מתבנית שמורה', style: 'width:auto', onchange: (e) => { const v = Number(e.target.value); e.target.value = ''; if (v) create('blocks', undefined, v)(); } },
    h('option', { value: '' }, 'גליון מתבנית שמורה…'), templates.map((t) => h('option', { value: t.id }, t.name + (t.isDefault ? ' (ברירת מחדל)' : '')))) : null;
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'גליונות'),
      isAdmin() ? h('button', { onclick: legacyImport }, 'ייבוא מהמערכת הישנה') : null,
      can('campaigns.edit') ? [h('button', { onclick: () => templatesDialog() }, 'ניהול תבניות'),
        h('button', { onclick: create('html') }, 'גליון מ-HTML מוכן'), h('button', { title: 'טקסט פשוט בלי עיצוב כבד', onclick: create('blocks', 'letter') }, 'מכתב אישי'),
        h('button', { title: 'כותרת, דבר המערכת, מדורים וקריאה לפעולה', onclick: create('blocks', 'newsletter') }, 'תבנית גליון מלא'),
        pick,
        def ? h('button', { title: 'גליון ריק, בלי המבנה הקבוע', onclick: create('blocks', 'blank') }, 'גליון ריק') : null,
        h('button', { class: 'primary', title: def ? `נפתח עם המבנה הקבוע "${def.name}"` : 'גליון ריק. אפשר לקבוע מבנה קבוע ב"ניהול תבניות"', onclick: create('blocks') }, 'גליון חדש')] : null),
    def ? h('p', { class: 'muted small-note' }, `גליון חדש נפתח עם המבנה הקבוע "${def.name}". לשינוי: "ניהול תבניות".`) : null,
    campaignTable(rows),
  ]);
}

// ---------- תבניות גליון (מבנה קבוע) ----------
async function templatesDialog() {
  const box = h('div', { style: 'min-width:min(560px,88vw)' });
  const draw = async () => {
    const list = await api('GET', '/templates');
    const act = (label, fn, cls = 'small') => h('button', { class: cls, onclick: safe(async () => { await fn(); await draw(); }) }, label);
    box.replaceChildren(
      h('p', { class: 'muted' }, 'תבנית היא מבנה קבוע של גליון: כותרת עליונה, תחתית וכל מה שלא מתחלף. יוצרים אותה מתוך גליון: מסמנים "קבוע" בבלוקים הרלוונטיים ולוחצים "שמירה כתבנית" בראש מסך העריכה.'),
      list.length ? h('div', {}, list.map((t) => h('div', { class: 'tpl-row' },
        h('b', { class: 'grow' }, t.name, t.isDefault ? h('span', { class: 'tag', style: 'margin-inline-start:8px' }, 'כך נפתח כל גליון חדש') : null,
          h('span', { class: 'muted small-note', style: 'font-weight:normal;margin-inline-start:8px' }, `${fmt(t.blocks)} בלוקים · עודכנה ${date(t.updatedAt)}`)),
        h('button', { class: 'small primary', onclick: safe(async () => { const r = await api('POST', '/campaigns', { mode: 'blocks', templateId: t.id }); box.closest('dialog').close(); location.hash = `#/campaign/${r.id}`; }) }, 'גליון חדש מהתבנית'),
        t.isDefault ? act('ביטול ברירת המחדל', () => api('PUT', `/templates/${t.id}`, { isDefault: false })) : act('קבע כברירת מחדל', () => api('PUT', `/templates/${t.id}`, { isDefault: true })),
        act('שינוי שם', async () => { const n = window.prompt('שם התבנית:', t.name); if (n && n.trim()) await api('PUT', `/templates/${t.id}`, { name: n.trim() }); }),
        act('מחיקה', async () => { if (window.confirm(`למחוק את התבנית "${t.name}"? גליונות שכבר נפתחו ממנה לא ישתנו.`)) await api('DELETE', `/templates/${t.id}`); }, 'small danger'))))
        : h('p', { class: 'notice' }, 'עדיין אין תבניות שמורות.'));
  };
  await draw();
  dialog('ניהול תבניות', box, (close) => [h('button', { onclick: () => { close(); if (location.hash === '#/campaigns') route(); } }, 'סגירה')]);
}

// ---------- תרגום הגליון לאידיש ולאנגלית ----------
const TR_STATUS = { none: 'לא תורגם', draft: 'ממתין להגהה ואישור', approved: 'מאושר' };
async function translationsDialog(id, problems = null) {
  const box = h('div', { style: 'min-width:min(620px,88vw)' });
  let busy = false;
  const status = h('div', { class: 'muted', style: 'min-height:20px;margin:0 0 8px' });
  /** מתרגם שפה אחת עד שלא נשאר קטע חסר. כל קריאה לשרת מתרגמת חלק ושומרת. מחזיר כמה נשארו. */
  const runLang = async (t, all, show) => {
    let first = all; let left = Infinity;
    for (let i = 0; i < 60; i++) {
      show(left === Infinity ? `${t.name}: מתרגם…` : `${t.name}: נשארו ${fmt(left)} קטעים`);
      const r = await api('POST', `/campaigns/${id}/translations/${t.lang}/auto`, { all: first });
      first = false;
      if (!r.missing || (!r.done && r.missing >= left)) { left = r.missing; break; }
      left = r.missing;
    }
    show(left ? `${t.name}: נשארו ${fmt(left)} קטעים` : `${t.name}: מוכן`);
    return left;
  };
  const draw = async () => {
    const d = await api('GET', `/campaigns/${id}/translations`);
    // שתי השפות במקביל: חצי מהזמן לעומת תרגום שפה אחרי שפה
    const both = safe(async () => {
      if (busy) return;
      const todo = d.langs.filter((t) => !t.exists || t.missing);
      if (!todo.length) { toast('שתי השפות כבר מתורגמות במלואן'); return; }
      busy = true; const lines = {}; const started = Date.now();
      const show = (lang) => (txt) => { lines[lang] = txt; status.textContent = Object.values(lines).join(' · '); };
      try {
        const left = await Promise.all(todo.map((t) => runLang(t, !t.exists, show(t.lang))));
        const sum = left.reduce((a, n) => a + n, 0);
        toast(sum ? `התרגום נעצר, נשארו ${fmt(sum)} קטעים. אפשר ללחוץ שוב או להשלים ביד בהגהה` : `התרגום מוכן להגהה (${Math.max(1, Math.round((Date.now() - started) / 1000))} שניות)`, !!sum);
      } finally { busy = false; status.textContent = ''; await draw(); }
    });
    const card = (t) => {
      const progress = h('span', { class: 'muted small-note' });
      const auto = (all) => safe(async () => {
        if (busy) return;
        if (all && t.exists && !window.confirm(`לתרגם מחדש את כל הגליון ל${t.name}? תיקוני הגהה שנעשו בתרגום הזה יימחקו.`)) return;
        busy = true; const started = Date.now();
        try {
          const left = await runLang(t, all, (txt) => { progress.textContent = txt; });
          toast(left ? `התרגום נעצר, נשארו ${fmt(left)} קטעים. אפשר ללחוץ שוב או להשלים ביד בהגהה` : `התרגום ל${t.name} מוכן להגהה (${Math.max(1, Math.round((Date.now() - started) / 1000))} שניות)`, !!left);
        } finally { busy = false; await draw(); }
      });
      return h('div', { class: 'card', style: 'margin:0 0 10px' },
        h('div', { class: 'row', style: 'align-items:center;gap:8px;flex-wrap:wrap' },
          h('b', { style: 'font-size:16px' }, t.name), h('span', { class: 'tag' + (t.status === 'approved' && !t.missing ? ' ok' : '') }, TR_STATUS[t.status]),
          h('span', { class: 'muted small-note grow' }, t.exists ? `${fmt(t.total - t.missing)} מתוך ${fmt(t.total)} קטעים מתורגמים` + (t.missing ? '. הגליון השתנה או שהתרגום לא הושלם' : '') : `${fmt(t.total)} קטעים לתרגום`), progress),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:10px' },
          !t.exists ? h('button', { class: 'small primary', onclick: auto(true) }, 'תרגום אוטומטי') : null,
          t.exists && t.missing ? h('button', { class: 'small primary', onclick: auto(false) }, `תרגום ${fmt(t.missing)} הקטעים החסרים`) : null,
          h('button', { class: 'small' + (t.exists && !t.missing && t.status !== 'approved' ? ' primary' : ''), onclick: safe(async () => { await proofreadDialog(id, t.lang, draw); }) }, t.exists ? 'הגהה' : 'תרגום ידני'),
          t.exists ? h('button', { class: 'small', onclick: safe(async () => { const r = await api('GET', `/campaigns/${id}/translations/${t.lang}/preview`); const w = window.open('', '_blank'); if (w) { w.document.open(); w.document.write(r.html); w.document.close(); } }) }, 'תצוגה מקדימה') : null,
          t.exists && t.status !== 'approved' ? h('button', { class: 'small', disabled: !!t.missing, title: t.missing ? 'קודם משלימים את הקטעים החסרים' : '', onclick: safe(async () => { await api('PUT', `/campaigns/${id}/translations/${t.lang}`, { approve: true }); toast(`התרגום ל${t.name} אושר`); await draw(); }) }, 'אישור התרגום') : null,
          t.status === 'approved' ? h('button', { class: 'small', onclick: safe(async () => { await api('PUT', `/campaigns/${id}/translations/${t.lang}`, { unapprove: true }); await draw(); }) }, 'ביטול האישור') : null,
          t.exists ? h('button', { class: 'small', onclick: auto(true) }, 'תרגום מחדש של הכל') : null,
          t.exists ? h('button', { class: 'small danger', onclick: safe(async () => { if (!window.confirm(`למחוק את התרגום ל${t.name}?`)) return; await api('DELETE', `/campaigns/${id}/translations/${t.lang}`); await draw(); }) }, 'מחיקה') : null),
        t.url ? h('p', { class: 'small-note', style: 'margin:8px 0 0' }, 'כתובת הדף המתורגם: ', h('a', { href: t.url, target: '_blank', class: 'ltr' }, t.url)) : null);
    };
    box.replaceChildren(...[
      problems && problems.length ? h('div', { class: 'notice bad' }, 'אי אפשר לשלוח עדיין: ', problems.join('; '), '.') : null,
      h('p', { class: 'muted' }, 'הגליון מתורגם קטע אחרי קטע. אחרי התרגום האוטומטי עוברים על התרגום בהגהה, מתקנים ומאשרים. רק תרגום מאושר מוצג לנמענים.'),
      d.hasButtons.length ? null : h('div', { class: 'notice' }, 'בגליון אין עדיין בלוק "כפתורי שפה". כדי שהנמענים יגיעו לתרגום, מוסיפים בעורך את הבלוק "+ כפתורי שפה" (הוא נכנס לראש הגליון).'),
      d.ai ? null : h('div', { class: 'notice' }, 'לא הוגדר מפתח AI, ולכן אין תרגום אוטומטי. אפשר לתרגם ביד, או להוסיף מפתח במסך ההגדרות.'),
      d.ai && d.langs.some((t) => !t.exists || t.missing) ? h('div', { class: 'row', style: 'margin:0 0 10px' }, h('button', { class: 'primary', onclick: both }, 'תרגום אוטומטי לשתי השפות')) : null,
      status,
      d.langs.map(card)].flat().filter(Boolean));
  };
  await draw();
  dialog('תרגום הגליון', box, (close) => [h('button', { onclick: close }, 'סגירה')]);
}

/** הגהה: המקור מול התרגום, קטע אחרי קטע. */
async function proofreadDialog(id, lang, done) {
  const t = await api('GET', `/campaigns/${id}/translations/${lang}`);
  const subject = h('input', { type: 'text', dir: t.dir, value: t.subject, placeholder: 'נושא הגליון בשפת התרגום (כותרת הדף)' });
  const rows = t.segs.map((sg) => {
    const edit = sg.kind === 'html'
      ? h('div', { class: 'tr-edit', contentEditable: 'true', dir: t.dir, lang })
      : h('input', { type: 'text', dir: t.dir, value: sg.text });
    if (sg.kind === 'html') edit.innerHTML = sg.text;
    const src = h('div', { class: 'tr-src', dir: 'rtl' });
    if (sg.kind === 'html') src.innerHTML = sg.src; else src.textContent = sg.src;
    src.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    const value = () => (sg.kind === 'html' ? (edit.textContent.trim() || edit.querySelector('img') ? edit.innerHTML : '') : edit.value);
    const row = h('div', { class: 'tr-row' + (sg.text.trim() ? '' : ' missing') }, h('div', {}, h('span', { class: 'tr-where' }, sg.where), src), h('div', {}, h('span', { class: 'tr-where' }, sg.text.trim() ? t.name : `${t.name} · חסר`), edit));
    return { k: sg.k, value, row };
  });
  const collect = () => Object.fromEntries(rows.map((r) => [r.k, r.value()]));
  const save = (approve) => safe(async () => {
    const r = await api('PUT', `/campaigns/${id}/translations/${lang}`, { subject: subject.value, segs: collect(), approve });
    toast(approve ? `התרגום ל${t.name} נשמר ואושר` : r.missing ? `נשמר. חסרים עוד ${fmt(r.missing)} קטעים` : 'התרגום נשמר');
    d.close(); if (done) await done();
  });
  const d = dialog(`הגהה: ${t.name}`, h('div', { class: 'tr-box' },
    h('p', { class: 'muted small-note' }, `מימין המקור, משמאל התרגום. מתקנים ישירות בתוך התרגום. ${t.missing ? `קטעים שחסר להם תרגום מסומנים בצהוב (${fmt(t.missing)}).` : ''}`),
    field('נושא הגליון בתרגום', subject),
    h('div', { class: 'tr-list' }, rows.map((r) => r.row))), (close) => [
    h('button', { onclick: close }, 'ביטול'),
    h('button', { onclick: save(false) }, 'שמירה'),
    h('button', { class: 'primary', onclick: save(true) }, 'שמירה ואישור התרגום')]);
  d.classList.add('wide');
}

/** שמירת הגליון הפתוח כתבנית: רק הבלוקים שסומנו "קבוע", או הגליון כולו. */
async function saveTemplateDialog(design) {
  const list = await api('GET', '/templates');
  const fixedCount = design.blocks.filter((b) => b.fixed).length;
  const name = h('input', { type: 'text', placeholder: 'למשל: גליון שבועי', value: '' });
  const target = h('select', {}, h('option', { value: '' }, 'תבנית חדשה'), list.map((t) => h('option', { value: t.id }, `עדכון התבנית "${t.name}"`)));
  target.onchange = () => { const t = list.find((x) => String(x.id) === target.value); name.value = t ? t.name : ''; isDef.checked = t ? t.isDefault : !list.some((x) => x.isDefault); };
  const onlyFixed = h('input', { type: 'radio', name: 'tplwhat', checked: fixedCount > 0, disabled: !fixedCount });
  const whole = h('input', { type: 'radio', name: 'tplwhat', checked: !fixedCount });
  const isDef = h('input', { type: 'checkbox', checked: !list.some((x) => x.isDefault) });
  dialog('שמירה כתבנית', h('div', { style: 'min-width:min(480px,86vw)' },
    list.length ? field('לאן לשמור', target) : null,
    field('שם התבנית', name),
    h('div', { style: 'margin:12px 0;display:grid;gap:8px' },
      h('label', { class: 'pickline' }, onlyFixed, h('span', {}, fixedCount ? `רק הבלוקים שסומנו "קבוע" (${fixedCount}). במקום שאר התוכן יישאר בלוק טקסט ריק לכתיבה` : 'רק הבלוקים שסומנו "קבוע" (לא סומן אף בלוק)')),
      h('label', { class: 'pickline' }, whole, h('span', {}, `כל הגליון כמו שהוא (${design.blocks.length} בלוקים)`)),
      h('label', { class: 'pickline', style: 'margin-top:6px' }, isDef, h('span', {}, 'כך ייפתח כל גליון חדש (ברירת מחדל)'))),
    h('p', { class: 'muted small-note' }, 'העיצוב הכללי (רוחב, צבעים, גופן) נשמר יחד עם התבנית. שינוי בתבנית לא משנה גליונות שכבר נפתחו ממנה.')), (close) => [
    h('button', { onclick: close }, 'ביטול'),
    h('button', { class: 'primary', onclick: safe(async () => {
      if (!name.value.trim()) { toast('צריך לתת שם לתבנית', true); return; }
      const copy = JSON.parse(JSON.stringify(design));
      if (onlyFixed.checked) {
        const out = []; let gap = -1;
        for (const b of copy.blocks) { if (b.fixed) out.push(b); else if (gap < 0) gap = out.length; }
        if (gap >= 0) out.splice(gap, 0, { type: 'text', html: '<p>כאן כותבים את תוכן הגליון</p>' });
        copy.blocks = out;
      }
      if (copy.settings) delete copy.settings.utm;
      const bodyOut = { name: name.value.trim(), design: copy, isDefault: isDef.checked };
      if (target.value) await api('PUT', `/templates/${target.value}`, bodyOut); else await api('POST', '/templates', bodyOut);
      close(); toast(isDef.checked ? 'התבנית נשמרה. מעכשיו כל גליון חדש נפתח איתה' : 'התבנית נשמרה');
    }) }, 'שמירה')]);
}

function issueList(result) {
  const order = { error: 0, warn: 1, info: 2 };
  const items = [...result.issues].sort((x, y) => order[x.level] - order[y.level]);
  const kb = Math.round(result.stats.bytes / 1024);
  return h('div', {},
    h('p', { class: 'muted' }, `משקל: ${kb}KB · קישורים: ${result.stats.links} · תמונות: ${result.stats.images}`),
    items.length ? h('ul', { class: 'issues' }, items.map((i) => h('li', { class: i.level }, (i.level === 'error' ? 'לתקן: ' : i.level === 'warn' ? 'לשים לב: ' : '') + i.text)))
      : h('ul', { class: 'issues' }, h('li', { class: 'ok' }, 'לא נמצאו בעיות.')));
}

async function campaignPage(id) {
  const [c] = await Promise.all([api('GET', `/campaigns/${id}`), loadLists()]);
  const sentMode = c.status === 'sent' && !c.auto; // עריכת הגרסה שמוצגת בארכיון הציבורי
  if (!['draft', 'scheduled', 'paused'].includes(c.status) && !sentMode) { location.hash = `#/stats/${id}`; return; }
  const design = c.design || defaultDesign();
  const subject = text(c.subject);
  const preheader = text(c.preheader, { placeholder: 'השורה שמופיעה אחרי הנושא בתיבת הדואר' });
  const subjectB = text(c.subjectB, { placeholder: 'ריק = בלי בדיקה. חצי מהנמענים יקבלו את הנושא הזה' });
  const attBox = h('div');
  const drawAtt = (list) => attBox.replaceChildren(
    ...list.map((a) => h('div', { class: 'row', style: 'margin-bottom:4px' }, h('span', { class: 'grow' }, `📎 ${a.name} (${fmt(Math.ceil(a.size / 1024))}KB)`),
      h('button', { class: 'small danger', onclick: safe(async () => { drawAtt((await api('DELETE', `/campaigns/${id}/attachments/${a.id}`)).attachments); }) }, 'הסרה'))),
    h('input', { type: 'file', accept: '.pdf,.doc,.docx,.xls,.xlsx,.txt,.ics,.png,.jpg,.jpeg', onchange: safe(async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const r = await api('POST', `/campaigns/${id}/attachments`, file, { raw: true, headers: { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' } });
      drawAtt(r.attachments); toast('הקובץ צורף');
    }) }),
    h('p', { class: 'muted small-note' }, 'קובץ מצורף נשלח במלואו לכל נמען, מאט את השליחה ומעלה את הסיכוי לסינון כספאם. לקובץ גדול או לרשימה גדולה עדיף כפתור עם קישור להורדה.'));
  drawAtt(c.attachments || []);
  const fromName = text(c.fromName);
  const fromEmail = h('input', { type: 'email', value: c.fromEmail, class: 'ltr' });
  const replyTo = h('input', { type: 'email', value: c.replyTo, class: 'ltr' });
  const utm = text(design.settings.utm || '', { class: 'ltr', placeholder: 'למשל issue-80. ריק = בלי UTM' });
  const lists = listChecks(c.listIds);
  const htmlArea = h('textarea', { class: 'code', value: c.html, placeholder: 'הדבק כאן את ה-HTML המלא של הגליון' });
  const saveState = h('span', { class: 'savestate' });
  let mode = c.mode;
  let builder = null;
  let dirty = false;
  let saving = false;
  const body = h('div');
  const here = location.hash;
  const touch = () => { dirty = true; saveState.textContent = 'יש שינויים שלא נשמרו'; };

  const payload = () => {
    design.settings.utm = utm.value.trim();
    return { subject: subject.value, subjectB: subjectB.value, preheader: preheader.value, fromName: fromName.value, fromEmail: fromEmail.value,
      replyTo: replyTo.value, listIds: lists.values(), mode, design, html: htmlArea.value };
  };
  const save = async (quiet, snapshot = false) => {
    if (saving) return;
    saving = true;
    try {
      await api('PUT', `/campaigns/${id}`, { ...payload(), snapshot });
      dirty = false;
      saveState.textContent = `נשמר ב-${new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`;
      if (!quiet) toast('הגליון נשמר');
    } finally { saving = false; }
  };
  // שמירה אוטומטית כל 20 שניות, כל עוד נמצאים במסך הזה
  const auto = setInterval(() => {
    if (sentMode) return; // גרסה ציבורית נשמרת רק בלחיצה מפורשת, כדי ששינוי באמצע עריכה לא יתפרסם
    if (location.hash !== here || !document.body.contains(body)) { clearInterval(auto); return; }
    if (dirty && !saving) save(true).catch(() => { saveState.textContent = 'השמירה האוטומטית נכשלה'; });
  }, 20000);

  const upload = safe(async (file) => (await api('POST', '/upload', file, { raw: true, headers: { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' } })).url);
  const store = {
    list: () => api('GET', '/blocks'),
    save: safe((name, block, synced) => api('POST', '/blocks', { name, block, synced })),
    update: safe((bid, block) => api('PUT', `/blocks/${bid}`, { block })),
    remove: safe((bid) => api('DELETE', `/blocks/${bid}`)),
  };

  async function drawBody() {
    if (mode === 'blocks') {
      builder = await mountBuilder(body, design, {
        upload, blocks: store, notify: toast, onChange: touch, lists: state.lists,
        ai: state.meta.ai ? safe((req) => api('POST', '/ai', req)) : null,
        meta: () => ({ subject: subject.value, preheader: preheader.value }),
        saveBrand: safe((settings) => api('PUT', '/brand', settings)),
      });
    } else {
      const frame = h('iframe', { title: 'תצוגה מקדימה', sandbox: '' });
      const wrap = h('div', { class: 'preview-frame' }, frame);
      const show = () => { frame.srcdoc = htmlArea.value.replace(/\{\{(name|first_name)\}\}/g, 'ישראל ישראלי').replace(/\{\{\w+\}\}/g, '#'); };
      htmlArea.oninput = () => { touch(); clearTimeout(show.t); show.t = setTimeout(show, 300); };
      body.replaceChildren(h('div', { class: 'builder' },
        h('div', {}, h('p', { class: 'muted' }, 'תגים זמינים: {{name}}, {{first_name}}, {{email}}, {{unsubscribe_url}}, {{webview_url}}, {{preferences_url}} (דף עדכון ההרשמה של הנמען), ושדות מותאמים שהוגדרו בהגדרות. אם אין קישור הסרה, המערכת מוסיפה אחד אוטומטית.'), htmlArea),
        h('div', { class: 'preview-wrap' }, h('div', { class: 'row', style: 'margin-bottom:8px' }, h('b', { class: 'grow' }, 'תצוגה מקדימה'),
          h('button', { class: 'small', onclick: () => wrap.classList.remove('mobile') }, 'מחשב'), h('button', { class: 'small', onclick: () => wrap.classList.add('mobile') }, 'נייד'),
          h('button', { class: 'small', onclick: () => wrap.classList.toggle('dark') }, 'מצב כהה')), wrap)));
      show();
    }
  }
  [subject, preheader].forEach((el) => el.addEventListener('input', () => { touch(); builder?.refresh(); }));
  [fromName, fromEmail, replyTo, utm, subjectB].forEach((el) => el.addEventListener('input', touch));

  const sendTest = safe(async () => {
    const fixed = state.meta.testRecipients || [];
    const free = isAdmin() || can('campaigns.send'); // כתובת חופשית רק למי שמורשה לשלוח
    let last = [];
    try { last = JSON.parse(localStorage.getItem('nm-test-to') || '[]'); } catch { last = []; }
    const boxes = fixed.map((e) => ({ email: e, el: h('input', { type: 'checkbox', checked: last.includes(e) }) }));
    const emails = text('', { class: 'ltr', placeholder: 'name@example.com' });
    dialog('שליחת בדיקה', h('div', {},
      fixed.length ? [h('label', {}, 'לאילו כתובות לשלוח את הבדיקה'), h('div', { class: 'checks' }, boxes.map((b) => h('label', { class: 'ltr' }, b.el, b.email))),
        h('div', { class: 'row', style: 'margin:6px 0 10px' }, h('button', { type: 'button', class: 'small', onclick: () => boxes.forEach((b) => { b.el.checked = true; }) }, 'סימון הכול'),
          h('button', { type: 'button', class: 'small', onclick: () => boxes.forEach((b) => { b.el.checked = false; }) }, 'ניקוי'))]
        : h('p', { class: free ? 'muted' : 'notice' }, free ? 'לא הוגדרו כתובות קבועות לבדיקה. אפשר להגדיר עד עשר במסך ההגדרות, ואז לבחור אותן כאן בתיבת סימון.' : 'המנהל עדיין לא הגדיר כתובות לשליחת בדיקה. יש לפנות אליו.'),
      free ? field(fixed.length ? 'כתובות נוספות (לא חובה, מופרדות בפסיק)' : 'כתובות לבדיקה (מופרדות בפסיק)', emails) : null), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', disabled: !fixed.length && !free, onclick: safe(async () => {
        const picked = boxes.filter((b) => b.el.checked).map((b) => b.email);
        const all = [...new Set([...picked, ...emails.value.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)])];
        if (!all.length) { toast('לא נבחרה כתובת', true); return; }
        if (all.length > 10) { toast('אפשר לשלוח בדיקה לעשר כתובות לכל היותר', true); return; }
        try { localStorage.setItem('nm-test-to', JSON.stringify(picked)); } catch { /* בלי אחסון מקומי: פשוט לא זוכרים את הבחירה */ }
        await save(true);
        const r = await api('POST', `/campaigns/${id}/test`, { emails: all });
        const failed = r.results.filter((x) => !x.ok);
        toast(failed.length ? `נכשל: ${failed.map((x) => `${x.email} (${x.error})`).join(', ')}` : `הבדיקה נשלחה ל-${all.length} כתובות`, !!failed.length);
        close();
      }) }, 'שלח בדיקה')]);
  });

  const fullPreview = safe(async () => {
    await save(true);
    const as = text('', { class: 'ltr', placeholder: 'ריק = נמען לדוגמה' });
    dialog('תצוגה מלאה', field('להציג כפי שיראה נמען מסוים (כתובת מייל מהרשימה)', as), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', onclick: () => { window.open(`/api/campaigns/${id}/preview${as.value.trim() ? '?as=' + encodeURIComponent(as.value.trim()) : ''}`, '_blank'); close(); } }, 'פתח בלשונית חדשה')]);
  });

  const downloadPdf = safe(async () => {
    await save(true);
    if (state.meta.pdf) { window.location = `/api/campaigns/${id}/pdf`; return; }
    toast('בשרת לא מותקן Chrome. נפתחת תצוגה מלאה, ומשם אפשר להדפיס ולבחור "שמירה כ-PDF".');
    window.open(`/api/campaigns/${id}/preview`, '_blank');
  });

  const aiDialog = () => {
    if (!state.meta.ai) { toast('עוזר ה-AI עדיין לא מופעל. מנהל צריך להזין מפתח של Google AI Studio במסך ההגדרות.', true); return; }
    const ctx = () => (mode === 'blocks' && builder ? builder.text() : htmlToText(htmlArea.value)).slice(0, 7000);
    const out = h('div');
    const prompt = h('textarea', { style: 'min-height:80px', placeholder: 'למשל: גליון לקראת חנוכה, עם הזמנה לערב עיון ביום שלישי ותזכורת על שעות הפעילות' });
    const busy = async (btn, fn) => { const old = btn.textContent; btn.disabled = true; btn.textContent = 'חושב…'; try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.textContent = old; } };
    const used = (r) => h('p', { class: 'muted small-note' }, 'המנוע: ' + r.model);
    dialog('✨ עוזר AI', h('div', {},
      field('הנחיה או שאלה (לא חובה להצעות נושא, לביקורת עיצוב ולעיצוב הגליון)', prompt),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { onclick: (e) => busy(e.target, async () => {
          const r = await api('POST', '/ai', { action: 'subjects', context: ctx(), prompt: prompt.value });
          out.replaceChildren(h('p', { class: 'muted' }, 'לחיצה על הצעה ממלאת את הנושא ואת התקציר:'),
            ...r.subjects.map((x) => h('button', { class: 'ai-opt', onclick: () => { subject.value = x.subject; if (x.preheader) preheader.value = x.preheader; touch(); builder?.refresh(); toast('הנושא והתקציר עודכנו'); } }, x.subject, h('small', {}, x.preheader))), used(r));
        }) }, 'הצעות לנושא ולתקציר'),
        mode === 'blocks' ? h('button', { onclick: (e) => busy(e.target, async () => {
          const r = await api('POST', '/ai', { action: 'draft', prompt: prompt.value });
          const add = (replace) => {
            const footers = design.blocks.filter((b) => b.type === 'footer');
            const rest = replace ? [] : design.blocks.filter((b) => b.type !== 'footer');
            design.blocks.splice(0, design.blocks.length, ...rest, ...r.blocks, ...footers);
            if (replace && r.subject) { subject.value = r.subject; preheader.value = r.preheader || ''; }
            builder.reload(); touch(); toast('הטיוטה נכנסה לגליון. אפשר לבטל בכפתור "בטל"'); document.querySelector('dialog')?.close();
          };
          out.replaceChildren(h('p', {}, h('b', {}, r.subject || 'טיוטה'), ` · ${r.blocks.length} בלוקים`),
            h('div', { class: 'ai-answer' }, r.blocks.map((b) => (b.type === 'heading' ? `# ${b.text}` : b.type === 'button' ? `[כפתור: ${b.text}]` : b.type === 'divider' ? '———' : htmlToText(b.html))).join('\n\n')),
            h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'primary', onclick: () => add(false) }, 'הוספה לסוף הגליון'),
              h('button', { onclick: () => { if (window.confirm('להחליף את כל תוכן הגליון בטיוטה? התחתית תישאר.')) add(true); } }, 'החלפת התוכן הקיים')), used(r));
        }) }, 'טיוטת גליון מההנחיה') : null,
        mode === 'blocks' ? h('button', { title: 'ביקורת על העיצוב: היררכיה, יישור, ריווח, צבעים וקריאות', onclick: (e) => busy(e.target, async () => {
          const r = await api('POST', '/ai/design', { mode: 'review', prompt: prompt.value, design });
          const v = r.review; const SEV = { high: ['חשוב', 'bad'], medium: ['כדאי', ''], low: ['קל', ''] };
          const goto = (i) => { document.querySelector('dialog')?.close(); const el = document.querySelectorAll('section.block')[i]; if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1800); } };
          out.replaceChildren(h('h3', { style: 'margin:14px 0 6px' }, 'ביקורת עיצוב', v.score ? ` · ציון ${v.score} מתוך 10` : ''), v.summary ? h('p', {}, v.summary) : null,
            v.issues.length ? h('div', {}, v.issues.map((x) => h('div', { class: 'ai-issue' },
              h('div', {}, h('span', { class: 'tag ' + SEV[x.severity][1] }, SEV[x.severity][0]), ' ', h('b', {}, x.problem),
                x.block !== null ? h('button', { class: 'small', style: 'margin-inline-start:8px', onclick: () => goto(x.block) }, `לבלוק ${x.block + 1}`) : null),
              x.fix ? h('div', { class: 'muted' }, 'מה לעשות: ' + x.fix) : null))) : h('p', { class: 'notice' }, 'העוזר לא מצא בעיות עיצוב.'),
            h('p', { class: 'muted small-note' }, 'כדי שהעוזר יתקן בעצמו, לוחצים "עיצוב הגליון". אפשר לכתוב בתיבת ההנחיה מה בדיוק לתקן.'), used(r));
        }) }, 'ביקורת עיצוב') : null,
        mode === 'blocks' ? h('button', { title: 'העוזר מציע שינויי עיצוב לכל הגליון: צבעים, גדלים, יישור, הזחות וריווח. התוכן לא משתנה', onclick: (e) => busy(e.target, async () => {
          const r = await api('POST', '/ai/design', { mode: 'style', prompt: prompt.value, design });
          const ch = r.changes; const nSet = Object.keys(ch.settings).length; const nBlocks = ch.blocks.length;
          if (!nSet && !nBlocks) { out.replaceChildren(h('p', { class: 'notice' }, 'העוזר לא הציע שינויים. אפשר לכתוב בתיבת ההנחיה מה לשנות, למשל: "הזח את הציטוטים ומרכז את כותרות המדורים".'), used(r)); return; }
          const apply = () => {
            Object.assign(design.settings, ch.settings);
            for (const c of ch.blocks) { const b = design.blocks[c.i]; if (!b || b.type !== c.type) continue; for (const [k, val] of Object.entries(c.set)) { if (val === '') delete b[k]; else b[k] = val; } if (c.html) b.html = c.html; }
            builder.reload(); touch(); document.querySelector('dialog')?.close();
            toast('העיצוב עודכן. אם לא מתאים, לוחצים "↶ בטל" בעיצוב הכללי');
          };
          out.replaceChildren(h('h3', { style: 'margin:14px 0 6px' }, 'הצעת עיצוב'),
            h('p', {}, [nSet ? `${nSet} שינויים בעיצוב הכללי` : '', nBlocks ? `שינויים ב-${nBlocks} בלוקים` : '', ch.blocks.some((c) => c.html) ? 'כולל יישור והזחות בתוך הטקסט' : ''].filter(Boolean).join(' · ') + '. התוכן עצמו לא משתנה.'),
            ch.explain.length ? h('ul', { class: 'ai-explain' }, ch.explain.map((x) => h('li', {}, x))) : null,
            ch.rejected ? h('p', { class: 'muted small-note' }, `${ch.rejected} הצעות של העוזר נדחו אוטומטית, כי הן נגעו בתוכן או חרגו ממה שמותר לשנות.`) : null,
            h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'primary', onclick: apply }, 'החלת העיצוב על הגליון')),
            h('p', { class: 'muted small-note' }, 'השינוי נכנס לעורך ולא נשמר עד שלוחצים "שמירה". אפשר לבטל אותו בכפתור "↶ בטל".'), used(r));
        }) }, 'עיצוב הגליון') : null,
        h('button', { onclick: (e) => busy(e.target, async () => {
          const r = await api('POST', '/ai', { action: 'chat', prompt: prompt.value, context: ctx() });
          out.replaceChildren(h('div', { class: 'ai-answer' }, r.answer), used(r));
        }) }, 'שאלה על הגליון')),
      h('p', { class: 'muted small-note' }, 'לעזרה בבלוק טקסט מסוים (ניסוח, קיצור, הגהה) יש תפריט "✨ עוזר AI" בסרגל של כל בלוק טקסט. כדאי לקרוא כל טקסט שהעוזר כתב לפני שליחה: הוא עלול לטעות בעובדות.'),
      out), (close) => [h('button', { onclick: close }, 'סגירה')]);
  };

  const runCheck = safe(async () => {
    await save(true);
    const box = h('div', {}, h('p', { class: 'muted' }, 'בודק, כולל פתיחה של כל קישור…'));
    dialog('בדיקה לפני שליחה', box, (close) => [h('button', { class: 'primary', onclick: close }, 'סגירה')]);
    const r = await api('POST', `/campaigns/${id}/check`, { links: true });
    box.replaceChildren(issueList(r));
  });

  const versions = safe(async () => {
    const rows = await api('GET', `/campaigns/${id}/versions`);
    dialog('גרסאות קודמות', rows.length ? h('table', { class: 'data' }, rows.map((v) => h('tr', {},
      h('td', { class: 'num' }, date(v.savedAt)), h('td', {}, v.subject || '(ללא נושא)'),
      h('td', {}, h('button', { class: 'small', onclick: safe(async () => {
        if (!window.confirm('לשחזר את הגרסה הזו? התוכן הנוכחי יוחלף (הוא נשמר כגרסה לפני כן).')) return;
        await save(true, true);
        await api('POST', `/campaigns/${id}/versions/${v.id}/restore`, {});
        document.querySelector('dialog')?.close();
        clearInterval(auto);
        route();
      }) }, 'שחזור'))))) : h('p', { class: 'muted' }, 'עדיין אין גרסאות שמורות. גרסה נשמרת בכל לחיצה על "שמירה", ובשמירה אוטומטית אחת לעשר דקות.'),
    (close) => [h('button', { onclick: close }, 'סגירה')]);
  });

  const sendDialog = safe(async () => {
    await save(true, true);
    const [rc, chk, trs] = await Promise.all([api('GET', `/campaigns/${id}/recipients`), api('POST', `/campaigns/${id}/check`, { links: true }), api('GET', `/campaigns/${id}/translations`).catch(() => ({ problems: [] }))]);
    if (trs.problems.length) { toast('התרגום עדיין לא מוכן לשליחה', true); await translationsDialog(id, trs.problems); return; }
    const errors = chk.issues.filter((i) => i.level === 'error').length;
    const when = h('input', { type: 'datetime-local' });
    const force = h('input', { type: 'checkbox' });
    const pub = h('input', { type: 'checkbox', checked: !!c.public });
    const go = h('button', { class: 'primary', disabled: !rc.fresh || errors > 0, onclick: safe(async () => {
      const at = when.value ? Math.floor(new Date(when.value).getTime() / 1000) : 0;
      const r = await api('POST', `/campaigns/${id}/send`, { scheduledAt: at, public: pub.checked });
      toast(r.scheduled ? `הגליון תוזמן ל-${date(r.scheduled)}` : `${fmt(r.queued)} הודעות נכנסו לתור`);
      document.querySelector('dialog')?.close();
      clearInterval(auto);
      location.hash = `#/stats/${id}`;
    }) }, 'אישור שליחה');
    force.onchange = () => { go.disabled = !rc.fresh || (errors > 0 && !force.checked); };
    dialog('שליחת הגליון', h('div', {},
      h('p', {}, `הגליון יישלח ל-${fmt(rc.fresh)} נמענים פעילים.`, rc.already ? ` (${fmt(rc.already)} כבר קיבלו או נמצאים בתור ולא יקבלו שוב.)` : ''),
      issueList(chk),
      errors ? h('label', { class: 'inline-check', style: 'margin-top:8px' }, force, 'לשלוח למרות הבעיות שסומנו "לתקן"') : null,
      field('תזמון (להשאיר ריק לשליחה מיידית)', when),
      h('label', { class: 'inline-check', style: 'margin-top:12px' }, pub, 'להעלות את הגליון לעמוד הציבורי (', h('a', { href: '/archive', target: '_blank' }, '/archive'), ') אחרי השליחה'),
      h('p', { class: 'muted small-note' }, 'בעמוד הציבורי אפשר לקרוא את הגליון ולהוריד אותו כ-PDF. אפשר להסיר אותו משם או לערוך אותו בכל רגע, במסך הנתונים של הגליון.')), (close) => [h('button', { onclick: close }, 'ביטול'), go]);
  });

  const modeBtn = h('button', { onclick: async () => {
    if (mode === 'blocks' && !window.confirm('לעבור לעריכת HTML? העיצוב בבלוקים יישמר, אבל הגליון יישלח לפי ה-HTML.')) return;
    mode = mode === 'blocks' ? 'html' : 'blocks'; touch(); builder = null;
    modeBtn.textContent = mode === 'blocks' ? 'מעבר ל-HTML מוכן' : 'מעבר לבונה הבלוקים';
    await drawBody();
  } }, mode === 'blocks' ? 'מעבר ל-HTML מוכן' : 'מעבר לבונה הבלוקים');

  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'עריכת גליון'), saveState, tag(CAMP_STATUS, c.status), modeBtn,
      h('button', { onclick: versions }, 'גרסאות'), mode === 'blocks' && !c.auto ? h('button', { title: 'תרגום הגליון לאידיש ולאנגלית, הגהה ואישור', onclick: safe(async () => { if (mode !== 'blocks') { toast('תרגום זמין רק בבונה הבלוקים', true); return; } await save(true); await translationsDialog(id); }) }, 'תרגום') : null, mode === 'blocks' && !sentMode ? h('button', { title: 'שמירת המבנה הקבוע (הבלוקים שסומנו "קבוע") כתבנית לגליונות הבאים', onclick: safe(async () => { if (mode !== 'blocks') { toast('תבנית נשמרת מתוך בונה הבלוקים', true); return; } await saveTemplateDialog(design); }) }, 'שמירה כתבנית') : null, h('button', { onclick: aiDialog }, '✨ עוזר AI'), h('button', { onclick: fullPreview }, 'תצוגה מלאה'), h('button', { onclick: downloadPdf }, 'הורד כ-PDF'), h('button', { onclick: runCheck }, 'בדיקה'),
      sentMode ? null : h('button', { onclick: sendTest }, 'שליחת בדיקה'), h('button', { class: sentMode ? 'primary' : '', onclick: safe(() => save(false, true)) }, sentMode ? 'שמירת הגרסה לארכיון' : 'שמירה'),
      sentMode ? h('a', { class: 'btn', href: `#/stats/${id}` }, 'חזרה לנתונים')
      : c.auto ? h('a', { class: 'btn primary', href: '#/automations' }, 'לאוטומציות')
      : c.status === 'scheduled'
        ? h('button', { class: 'danger', onclick: safe(async () => { await api('POST', `/campaigns/${id}/unschedule`, {}); route(); }) }, 'ביטול תזמון')
        : c.status === 'paused'
          ? h('button', { class: 'primary', onclick: safe(async () => { await save(true); await api('POST', `/campaigns/${id}/resume`, {}); location.hash = `#/stats/${id}`; }) }, 'המשך שליחה')
          : h('button', { class: 'primary', onclick: sendDialog }, 'שליחה…')),
    sentMode ? h('div', { class: 'notice' }, 'הגליון הזה כבר נשלח. כאן עורכים רק את הגרסה שמוצגת בארכיון הציבורי ובהורדת ה-PDF שלו. מה שהנמענים קיבלו, הקישורים שבמייל והנתונים לא משתנים.') : null,
    c.status === 'scheduled' ? h('div', { class: 'notice' }, `הגליון מתוזמן ל-${date(c.scheduledAt)}. שינויים שתשמור עד אז ייכנסו לשליחה.`) : null,
    c.auto ? h('div', { class: 'notice' }, 'הגליון הזה משמש אוטומציה: הוא נשלח לבד למי שמצטרף לרשימה. אחרי עריכה יש להפעיל את האוטומציה מחדש במסך "אוטומציות".') : null,
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('נושא', subject)), h('div', { class: 'grow' }, field('תקציר', preheader))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('שם השולח', fromName)), h('div', { class: 'grow' }, field('כתובת השולח', fromEmail)), h('div', { class: 'grow' }, field('כתובת לתשובה', replyTo)),
        h('div', { class: 'grow' }, field('שם קמפיין ל-UTM', utm))),
      c.auto || sentMode ? null : h('div', { class: 'row' }, h('div', { class: 'grow' }, field('נושא חלופי לבדיקת A/B', subjectB))),
      c.auto || sentMode ? null : [h('label', {}, 'רשימות תפוצה'), lists],
      sentMode ? null : [h('label', { style: 'margin-top:10px' }, 'קבצים מצורפים'), attBox]),
    body,
  ]);
  lists.addEventListener('change', touch);
  await drawBody();
}

async function statsPage(id) {
  const d = await api('GET', `/campaigns/${id}/stats`);
  const c = d.campaign;
  const s = c.stats;
  const stat = (n, label, sub) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, label), sub ? h('div', { class: 'muted num' }, sub) : null);
  const act = (label, path, cls = '') => h('button', { class: cls, onclick: safe(async () => { await api('POST', `/campaigns/${id}/${path}`, {}); route(); }) }, label);
  const addLists = safe(async () => {
    const all = await api('GET', '/lists');
    const have = new Set(c.listIds || []);
    const boxes = all.filter((l) => !have.has(l.id)).map((l) => ({ id: l.id, el: h('input', { type: 'checkbox' }), label: `${l.name} (${fmt(l.active)} פעילים)` }));
    dialog('שליחת הגליון לרשימה נוספת', h('div', {},
      h('p', { class: 'muted' }, 'הגליון יישלח גם לרשימות שתסמן. מי שכבר קיבל את הגליון, או כבר ממתין לו בתור, לא יקבל פעמיים. הנתונים של כל הרשימות נשארים יחד באותו גליון.'),
      (c.listIds || []).length ? h('p', { class: 'small-note muted' }, 'רשימות שכבר בגליון: ' + all.filter((l) => have.has(l.id)).map((l) => l.name).join(', ')) : null,
      boxes.length ? h('div', { class: 'checks' }, boxes.map((b) => h('label', {}, b.el, b.label))) : h('p', { class: 'notice' }, 'כל הרשימות הקיימות כבר משויכות לגליון הזה.')), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', disabled: !boxes.length, onclick: safe(async () => {
        const ids = boxes.filter((b) => b.el.checked).map((b) => b.id);
        if (!ids.length) { toast('צריך לסמן לפחות רשימה אחת', true); return; }
        const r = await api('POST', `/campaigns/${id}/add-lists`, { listIds: ids });
        close(); toast(r.added ? `נוספו ${fmt(r.added)} נמענים חדשים לתור` + (r.paused ? '. הגליון מושהה: לוחצים "המשך שליחה"' : '') : 'לא נוספו נמענים: כולם כבר קיבלו את הגליון או ממתינים לו'); route();
      }) }, 'הוספה ושליחה')]);
  });
  const segment = (kind, label) => h('button', { class: 'small', onclick: safe(async () => {
    const name = window.prompt('שם הרשימה החדשה:', `${label} · ${c.subject}`.slice(0, 80));
    if (!name) return;
    const r = await api('POST', '/lists/segment', { name, campaignId: c.id, kind });
    toast(`נוצרה רשימה עם ${fmt(r.added)} נמענים`);
  }) }, `רשימה חדשה: ${label}`);
  shell([
    h('div', { class: 'bar' }, h('h1', {}, c.subject || '(ללא נושא)'), tag(CAMP_STATUS, c.status),
      c.status === 'sending' ? act('השהיית השליחה', 'pause', 'danger') : null,
      c.status === 'paused' ? act('המשך שליחה', 'resume', 'primary') : null,
      ['draft', 'scheduled', 'paused'].includes(c.status) ? h('a', { class: 'btn', href: `#/campaign/${id}` }, 'עריכה') : null,
      ['sending', 'paused', 'sent'].includes(c.status) && !c.auto && !c.imported && can('campaigns.send') ? h('button', { onclick: addLists }, 'שליחה לרשימה נוספת') : null,
      state.meta.pdf && can('campaigns.view') ? h('a', { class: 'btn', href: `/api/campaigns/${id}/pdf` }, 'הורד כ-PDF') : null,
      (d.polls || []).length ? h('a', { class: 'btn', href: `/api/campaigns/${id}/polls.xlsx`, title: 'קובץ Excel עם תוצאות הסקר ומי בחר בכל תשובה' }, 'ייצוא תוצאות הסקר') : null,
      !can('stats.export') ? null : h('a', { class: 'btn primary', href: `/api/campaigns/${id}/report.xlsx`, title: 'קובץ Excel עם כל הפילוחים: פתחו, לא פתחו, לחצו, הסירו, קפצו, נחסמו, לפי ספק דואר, לפי יום, קישורים ועוד' }, 'ייצוא דוח שליחה (Excel)'),
      h('button', { onclick: () => route() }, 'רענון')),
    h('p', { class: 'muted' }, [c.startedAt ? `התחיל: ${date(c.startedAt)}` : '', c.finishedAt ? `הסתיים: ${date(c.finishedAt)}` : '', c.scheduledAt ? `מתוזמן ל-${date(c.scheduledAt)}` : ''].filter(Boolean).join(' · ')),
    c.status === 'sent' && can('campaigns.edit') ? h('label', { class: 'inline-check', style: 'margin-bottom:12px' }, h('input', { type: 'checkbox', checked: c.public, onchange: safe(async (e) => {
      await api('POST', `/campaigns/${id}/public`, { public: e.target.checked });
      toast(e.target.checked ? 'הגליון יוצג בארכיון הציבורי' : 'הגליון הוסר מהארכיון הציבורי');
    }) }), 'להציג בעמוד הציבורי (', h('a', { href: '/archive', target: '_blank' }, '/archive'), ')',
      h('a', { class: 'btn small', style: 'margin-inline-start:10px', href: `#/campaign/${id}` }, 'עריכת הגרסה הציבורית'),
      h('a', { class: 'btn small', href: `/archive/${id}`, target: '_blank' }, 'צפייה')) : null,
    h('div', { class: 'cards' },
      stat(fmt(s.sent), 'נשלחו', `מתוך ${fmt(s.total)}`), stat(fmt(s.pending), 'ממתינים בתור'),
      stat(fmt(s.opened), 'פתחו', pct(s.opened, s.sent)), stat(fmt(s.clicked), 'לחצו', pct(s.clicked, s.sent)),
      stat(fmt(s.unsubscribed), 'הסירו את עצמם', pct(s.unsubscribed, s.sent)), stat(fmt(s.bounced), 'קפיצות', pct(s.bounced, s.sent)),
      stat(fmt(s.failed), 'נכשלו')),
    h('div', { class: 'card' }, h('h2', {}, 'פילוח לפי תגובה'), h('div', { class: 'row' }, segment('opened', 'פתחו'), segment('not_opened', 'לא פתחו'), segment('clicked', 'לחצו'))),
    h('div', { class: 'card' }, h('h2', {}, 'קישורים'), d.links.length ? h('div', { class: 'scroll' }, h('table', { class: 'data' },
      h('tr', {}, ['קישור', 'לחיצות', 'לוחצים ייחודיים'].map((t) => h('th', {}, t))),
      d.links.map((l) => h('tr', {}, h('td', { class: 'ltr', style: 'word-break:break-all' }, l.url), h('td', { class: 'num' }, fmt(l.clicks)), h('td', { class: 'num' }, fmt(l.uniq)))))) : h('p', { class: 'muted' }, 'אין קישורים במעקב.')),
    (() => {
      const kinds = d.bounceKinds || []; if (!kinds.length) return null;
      const label = (k) => (k === 'microsoft' ? 'השרת חסום אצל Microsoft (Outlook, Hotmail, Live וארגונים על Microsoft 365)' : k.startsWith('list:') ? `השרת מופיע ברשימה שחורה: ${k.slice(5)}` : k === 'block' ? 'נדחה בגלל חסימה או מדיניות של הספק' : k === 'full' ? 'תיבה מלאה' : k === 'unknown' ? 'כתובת לא קיימת' : 'סיבה אחרת');
      const blocked = kinds.filter((k) => k.kind === 'microsoft' || k.kind === 'block' || k.kind.startsWith('list:')).reduce((n, k) => n + k.n, 0);
      return h('div', { class: 'card' }, h('h2', {}, 'סיבות הקפיצה'),
        h('table', { class: 'data' }, kinds.map((k) => h('tr', {}, h('td', {}, label(k.kind)), h('td', { class: 'num' }, fmt(k.n))))),
        blocked ? h('div', { class: 'notice' }, `${fmt(blocked)} הודעות נדחו כי כתובת השרת חסומה אצל הספק, לא כי הכתובת של הנמען שגויה. הנמענים האלה נשארים פעילים ברשימה. אחרי שהחסימה מוסרת אפשר לשלוח להם שוב.`) : null,
        blocked && can('campaigns.send') ? h('button', { class: 'small', onclick: safe(async () => {
          if (!window.confirm('להחזיר לתור את מי שנדחה בגלל חסימת השרת? כדאי לעשות זאת רק אחרי שהחסימה הוסרה, אחרת ההודעות יידחו שוב.')) return;
          const r = await api('POST', `/campaigns/${id}/requeue-blocked`, {}); toast(`${fmt(r.queued)} נמענים הוחזרו לתור`); route();
        }) }, 'החזרה לתור של מי שנחסם') : null);
    })(),
    d.errors.length ? h('div', { class: 'card' }, h('h2', {}, 'שגיאות שליחה נפוצות'), h('table', { class: 'data' },
      d.errors.map((e) => h('tr', {}, h('td', { class: 'ltr' }, e.error), h('td', { class: 'num' }, fmt(e.n)))))) : null,
    d.ab ? h('div', { class: 'card' }, h('h2', {}, 'בדיקת A/B לשורת הנושא'), h('table', { class: 'data' },
      h('tr', {}, ['גרסה', 'נושא', 'נשלחו', 'פתחו', 'לחצו'].map((t) => h('th', {}, t))),
      d.ab.map((v) => h('tr', {}, h('td', {}, v.variant === 'a' ? 'א' : 'ב'), h('td', {}, v.subject), h('td', { class: 'num' }, fmt(v.sent)),
        h('td', { class: 'num' }, `${fmt(v.opened)} (${pct(v.opened, v.sent)})`), h('td', { class: 'num' }, `${fmt(v.clicked)} (${pct(v.clicked, v.sent)})`)))),
      h('p', { class: 'muted' }, 'הנמענים חולקו לשתי קבוצות שוות. הפרש קטן בין הגרסאות יכול להיות מקרי, במיוחד ברשימה קטנה.')) : null,
    d.polls?.length ? h('div', { class: 'card' }, h('h2', {}, 'תוצאות סקר'), d.polls.map((pl) => {
      const total = pl.options.reduce((n, o) => n + o.votes, 0);
      return h('div', { style: 'margin-bottom:12px' }, h('b', {}, pl.question), h('table', { class: 'data' },
        pl.options.map((o) => h('tr', {}, h('td', {}, o.text), h('td', { class: 'num' }, `${fmt(o.votes)} (${pct(o.votes, total)})`)))));
    }), h('p', { class: 'muted' }, 'כל נמען נספר פעם אחת, לפי הלחיצה האחרונה שלו. סורקי קישורים של תוכנות דואר עלולים להוסיף מעט הצבעות שגויות.')) : null,
    timelineCard(d.timeline),
    peopleCard(id),
  ]);
}

/** תרשים עמודות: פתיחות ולחיצות ראשונות בכל שעה, ב-72 השעות שאחרי תחילת השליחה. */
function timelineCard(t) {
  if (!t || (!t.opens.length && !t.clicks.length)) return null;
  const last = Math.min(71, Math.max(11, ...t.opens.map((x) => x.h), ...t.clicks.map((x) => x.h)));
  const at = (arr, hh) => arr.find((x) => x.h === hh)?.n || 0;
  const max = Math.max(1, ...t.opens.map((x) => x.n));
  const W = 720; const H = 170; const bw = W / (last + 1);
  const bars = [];
  for (let i = 0; i <= last; i++) {
    const o = at(t.opens, i); const c = at(t.clicks, i);
    bars.push(`<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - 20 - (o / max) * (H - 30)).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${((o / max) * (H - 30)).toFixed(1)}" fill="#1b4fd8"><title>שעה ${i + 1}: ${o} פתיחות, ${c} לחיצות</title></rect>`);
    if (c) bars.push(`<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - 20 - (c / max) * (H - 30)).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${((c / max) * (H - 30)).toFixed(1)}" fill="#f59e0b"></rect>`);
    if (i % 6 === 0) bars.push(`<text x="${(i * bw + bw / 2).toFixed(1)}" y="${H - 5}" font-size="10" text-anchor="middle" fill="#6b7280">${i}</text>`);
  }
  return h('div', { class: 'card' }, h('h2', {}, 'פתיחות ולחיצות לפי שעות מתחילת השליחה'),
    h('div', { class: 'ltr', html: `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="פתיחות ולחיצות לפי שעה">${bars.join('')}</svg>` }),
    h('p', { class: 'muted' }, 'כחול: פתיחות ראשונות. כתום: לחיצות ראשונות. הציר: שעות מתחילת השליחה. השיא: ', fmt(max), ' פתיחות בשעה.'));
}

function peopleCard(id) {
  const KINDS = [['opened', 'פתחו'], ['clicked', 'לחצו'], ['opened_not_clicked', 'פתחו ולא לחצו'], ['opened_many', 'פתחו כמה פעמים'], ['not_opened', 'לא פתחו'], ['unsubscribed', 'הסירו את עצמם'], ['bounced', 'קפיצות'], ['failed', 'נכשלו'], ['pending', 'ממתינים'], ['sent', 'כל מי שקיבל']];
  let kind = 'opened';
  let page = 1;
  const tabs = h('div', { class: 'tabs' });
  const out = h('div');
  const load = safe(async () => {
    tabs.replaceChildren(...KINDS.map(([k, label]) => h('button', { class: 'small' + (k === kind ? ' on' : ''), onclick: () => { kind = k; page = 1; load(); } }, label)));
    const d = await api('GET', `/campaigns/${id}/people?kind=${kind}&page=${page}`);
    const pages = Math.max(1, Math.ceil(d.total / d.size));
    out.replaceChildren(
      h('div', { class: 'row', style: 'margin-bottom:8px' }, h('span', { class: 'muted grow' }, `${fmt(d.total)} נמענים`),
        d.total && can('subscribers.edit') ? h('button', { class: 'small primary', onclick: () => groupAction(d.total) }, `פעולה על כל ה-${fmt(d.total)}…`) : null,
        d.total && can('stats.export') ? h('a', { class: 'btn small', href: `/api/campaigns/${id}/people.csv?kind=${kind}` }, 'ייצוא הרשימה ל-CSV') : null),
      d.rows.length ? h('div', { class: 'scroll' }, h('table', { class: 'data' },
        h('tr', {}, ['כתובת מייל', 'שם', 'נשלח', 'נפתח', 'פתיחות', 'לחיצות', 'שגיאה'].map((t) => h('th', {}, t))),
        d.rows.map((r) => h('tr', {}, h('td', { class: 'ltr' }, r.email), h('td', {}, r.name), h('td', { class: 'num' }, date(r.sent_at)), h('td', { class: 'num' }, date(r.opened_at)),
          h('td', { class: 'num' }, fmt(r.opens)), h('td', { class: 'num' }, fmt(r.clicks)), h('td', { class: 'ltr muted' }, r.error || ''))))) : h('p', { class: 'muted' }, 'אין נמענים בקבוצה הזו.'),
      pages > 1 ? h('div', { class: 'pager' }, h('button', { disabled: page <= 1, onclick: () => { page--; load(); } }, 'הקודם'), `עמוד ${page} מתוך ${fmt(pages)}`,
        h('button', { disabled: page >= pages, onclick: () => { page++; load(); } }, 'הבא')) : null);
  });
  // פעולה מרוכזת על כל הקבוצה שמוצגת (לא רק על העמוד): הוספה לרשימה קיימת או חדשה, או הסרה מרשימה
  const groupAction = safe(async (total) => {
    await loadLists();
    const label = KINDS.find(([k]) => k === kind)[1];
    const action = h('select', {}, h('option', { value: 'add' }, 'הוספה לרשימת תפוצה קיימת'), h('option', { value: 'new' }, 'יצירת רשימה חדשה מהקבוצה'), h('option', { value: 'remove' }, 'הסרה מרשימת תפוצה'));
    const target = h('select', {}, state.lists.map((l) => h('option', { value: l.id }, `${l.name} (${fmt(l.total || 0)})`)));
    const name = h('input', { type: 'text', placeholder: `למשל: ${label} - גליון ${id}` });
    const fTarget = field('רשימה', target); const fName = field('שם הרשימה החדשה', name);
    const sync = () => { fTarget.style.display = action.value === 'new' ? 'none' : ''; fName.style.display = action.value === 'new' ? '' : 'none'; };
    action.onchange = sync; sync();
    if (!state.lists.length) { action.value = 'new'; sync(); }
    dialog(`פעולה על הקבוצה "${label}"`, h('div', { style: 'min-width:min(460px,86vw)' },
      h('p', {}, `הפעולה תחול על כל ${fmt(total)} הנמענים בקבוצה, לא רק על מי שמוצג בעמוד.`),
      field('מה לעשות', action), fTarget, fName,
      h('p', { class: 'muted small-note' }, 'הוספה לרשימה לא יוצרת כפילות: מי שכבר ברשימה נשאר בה פעם אחת. המצב של הנמענים (פעיל, הוסר, קפץ) לא משתנה.')), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', onclick: safe(async () => {
        const r = await api('POST', `/campaigns/${id}/people/list`, { kind, action: action.value, listId: Number(target.value), name: name.value });
        close(); await loadLists();
        toast(action.value === 'remove' ? `${fmt(r.changed)} נמענים הוסרו מהרשימה "${r.name}"` : `${fmt(r.changed)} נמענים נוספו לרשימה "${r.name}"${r.changed < r.count ? ` (${fmt(r.count - r.changed)} כבר היו בה)` : ''}. ברשימה עכשיו ${fmt(r.inList)}`);
      }) }, 'ביצוע')]);
  });
  load();
  return h('div', { class: 'card' }, h('h2', {}, 'נמענים לפי תגובה'), tabs, out);
}

// ---------- פעולות מרוכזות: סינון חופשי של נמענים ופעולה על כל מי שנמצא ----------
async function bulkPage() {
  const [opt, saved] = await Promise.all([api('GET', '/bulk/options'), api('GET', '/bulk/filters')]);
  const sel = (items, value) => h('select', {}, items.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
  const listSel = (v) => sel(opt.lists.length ? opt.lists.map((l) => [l.id, `${l.name} (${fmt(l.n)})`]) : [['', 'אין רשימות']], v);
  const campSel = (v) => sel(opt.campaigns.length ? opt.campaigns.map((c) => [c.id, `${c.subject || '(ללא נושא)'} · ${date(c.started_at).split(',')[0]}`]) : [['', 'אין גליונות שנשלחו']], v);
  const num = (v, w = 80) => h('input', { type: 'number', min: 1, value: v || '', style: `width:${w}px` });
  // כל סוג תנאי: התווית שלו, ואיך בונים את השדות שלו. build מחזיר [אלמנטים, פונקציה שמחזירה את התנאי]
  const TYPES = {
    list: ['שייכות לרשימת תפוצה', (c) => { const op = sel([['in', 'נמצא ברשימה'], ['notin', 'לא נמצא ברשימה']], c.op); const l = listSel(c.listId); return [[op, l], () => ({ t: 'list', op: op.value, listId: Number(l.value) })]; }],
    nolist: ['לא שייך לאף רשימה', () => [[], () => ({ t: 'nolist' })]],
    status: ['מצב הנמען', (c) => { const op = sel([['is', 'הוא'], ['not', 'אינו']], c.op); const v = sel(Object.entries(SUB_STATUS).map(([k, x]) => [k, x[0]]), c.value); return [[op, v], () => ({ t: 'status', op: op.value, value: v.value })]; }],
    campaign: ['תגובה לגליון', (c) => {
      const op = sel([['opened', 'פתח'], ['nopened', 'קיבל ולא פתח'], ['clicked', 'לחץ על קישור'], ['nclicked', 'קיבל ולא לחץ'], ['openednoclick', 'פתח ולא לחץ'], ['received', 'קיבל'], ['nreceived', 'לא קיבל'], ['bounced', 'קפץ'], ['failed', 'נכשל'], ['pending', 'ממתין בתור'], ['unsubscribed', 'הסיר את עצמו דרכו']], c.op);
      const cs = campSel(c.campaignId); return [[op, h('span', { class: 'muted' }, 'את הגליון'), cs], () => ({ t: 'campaign', op: op.value, campaignId: Number(cs.value) })];
    }],
    link: ['לחיצה על קישור מסוים', (c) => {
      const op = sel([['clicked', 'לחץ על'], ['nclicked', 'קיבל ולא לחץ על']], c.op); const cs = campSel(c.campaignId); const ls = h('select', { style: 'max-width:320px' });
      const fill = safe(async () => { if (!cs.value) return; const r = await api('GET', `/bulk/options?links=${cs.value}`); ls.replaceChildren(...(r.links.length ? r.links.map((l) => h('option', { value: l.id, selected: l.id === c.linkId }, `${l.url.replace(/^https?:\/\//, '').slice(0, 60)} (${fmt(l.clicks)})`)) : [h('option', { value: '' }, 'אין קישורים בגליון הזה')])); });
      cs.onchange = fill; fill();
      return [[op, h('span', { class: 'muted' }, 'קישור בגליון'), cs, ls], () => ({ t: 'link', op: op.value, campaignId: Number(cs.value), linkId: Number(ls.value) })];
    }],
    activity: ['פעילות בגליונות האחרונים', (c) => {
      const op = sel([['openedatleast', 'פתח לפחות'], ['clickedatleast', 'לחץ לפחות ב-'], ['receivedatleast', 'קיבל לפחות'], ['openednone', 'קיבל ולא פתח אף אחד'], ['receivednone', 'לא קיבל אף אחד']], c.op);
      const n = num(c.n || 1, 64); const last = num(c.last || 5, 64); const nWrap = h('span', {}, n, ' ');
      const sync = () => { nWrap.style.display = /atleast/.test(op.value) ? '' : 'none'; }; op.onchange = sync; sync();
      return [[op, nWrap, h('span', { class: 'muted' }, 'מתוך'), last, h('span', { class: 'muted' }, 'הגליונות האחרונים')], () => ({ t: 'activity', op: op.value, n: Number(n.value), last: Number(last.value) })];
    }],
    date: ['תאריך', (c) => {
      const f = sel([['created_at', 'תאריך ההצטרפות'], ['last_open_at', 'פתיחה אחרונה'], ['last_click_at', 'לחיצה אחרונה'], ['unsubscribed_at', 'תאריך ההסרה']], c.field);
      const op = sel([['lastdays', 'ב-X הימים האחרונים'], ['olderdays', 'לפני יותר מ-X ימים, או אף פעם'], ['before', 'לפני התאריך'], ['after', 'אחרי התאריך'], ['never', 'אף פעם'], ['ever', 'קיים (אי פעם)']], c.op);
      const days = num((/days/.test(c.op || '') && c.value) || 30); const d = h('input', { type: 'date', value: /before|after/.test(c.op || '') ? c.value : '' });
      const sync = () => { days.style.display = /days/.test(op.value) ? '' : 'none'; d.style.display = /before|after/.test(op.value) ? '' : 'none'; }; op.onchange = sync; sync();
      return [[f, op, days, d], () => ({ t: 'date', field: f.value, op: op.value, value: /days/.test(op.value) ? Number(days.value) : d.value })];
    }],
    field: ['שדה של הנמען', (c) => {
      const f = sel([['email', 'כתובת מייל'], ['name', 'שם'], ['source', 'מקור']], c.field);
      const op = sel([['contains', 'מכיל'], ['ncontains', 'לא מכיל'], ['eq', 'שווה ל'], ['neq', 'שונה מ'], ['starts', 'מתחיל ב'], ['ends', 'מסתיים ב'], ['empty', 'ריק'], ['nempty', 'לא ריק']], c.op);
      const v = h('input', { type: 'text', value: c.value || '', placeholder: 'למשל: @gmail.com', style: 'width:200px' });
      const sync = () => { v.style.display = /empty/.test(op.value) ? 'none' : ''; }; op.onchange = sync; sync();
      return [[f, op, v], () => ({ t: 'field', field: f.value, op: op.value, value: v.value })];
    }],
  };
  let groups = [[]]; let random = 0;
  const groupsBox = h('div'); const result = h('div'); const randomBox = num(0, 100);
  const rows = []; // לכל קבוצה: רשימת פונקציות שמחזירות את התנאי
  const collect = () => ({ groups: rows.map((g) => g.map((get) => get())).filter((g) => g.length), random: Number(randomBox.value) || 0 });
  const draw = () => {
    rows.length = 0;
    groupsBox.replaceChildren(...groups.flatMap((g, gi) => {
      const getters = []; rows.push(getters);
      const add = sel([['', '+ הוספת תנאי…'], ...Object.entries(TYPES).map(([k, v]) => [k, v[0]])], '');
      add.onchange = () => { if (!add.value) return; groups = collect().groups; while (groups.length <= gi) groups.push([]); groups[gi].push({ t: add.value }); draw(); };
      const card = h('div', { class: 'card seg-group' },
        g.length ? g.map((c, ci) => {
          const [els, get] = TYPES[c.t][1](c); getters.push(get);
          return h('div', { class: 'seg-row' }, h('b', { class: 'seg-and' }, ci ? 'וגם' : 'נמענים ש'), h('span', { class: 'seg-type' }, TYPES[c.t][0] + ':'), ...els,
            h('button', { class: 'small', title: 'הסרת התנאי', onclick: () => { const cur = collect().groups; cur[gi].splice(ci, 1); groups = cur.filter((x, i) => x.length || i === 0); if (!groups.length) groups = [[]]; draw(); } }, '✕'));
        }) : h('p', { class: 'muted', style: 'margin:0 0 8px' }, gi ? 'קבוצה ריקה. מוסיפים תנאי, או מתעלמים ממנה.' : 'בלי תנאים הסינון כולל את כל הנמענים.'),
        h('div', { class: 'row', style: 'margin-top:6px' }, add));
      return gi < groups.length - 1 ? [card, h('div', { class: 'seg-or' }, 'או')] : [card];
    }));
  };
  const count = safe(async () => {
    const filter = collect();
    const r = await api('POST', '/bulk/count', { filter });
    result.replaceChildren(h('div', { class: 'card' },
      h('div', { class: 'row', style: 'align-items:center;gap:10px;flex-wrap:wrap' }, h('h2', { style: 'margin:0' }, `${fmt(r.count)} נמענים מתאימים`),
        Object.entries(r.byStatus).map(([k, n]) => h('span', { class: 'tag ' + (SUB_STATUS[k]?.[1] || '') }, `${SUB_STATUS[k]?.[0] || k}: ${fmt(n)}`)),
        r.all ? h('span', { class: 'tag warn' }, 'אין תנאים: כל הנמענים') : null),
      r.sample.length ? h('div', { class: 'scroll', style: 'margin-top:10px;max-height:260px;overflow:auto' }, h('table', { class: 'data' },
        h('tr', {}, ['כתובת מייל', 'שם', 'מצב', 'נוסף', 'פתיחה אחרונה'].map((t) => h('th', {}, t))),
        r.sample.map((x) => h('tr', {}, h('td', { class: 'ltr' }, x.email), h('td', {}, x.name), h('td', {}, tag(SUB_STATUS, x.status)), h('td', { class: 'num' }, date(x.created_at)), h('td', { class: 'num' }, date(x.last_open_at)))))) : null,
      r.count > r.sample.length ? h('p', { class: 'muted small-note' }, `מוצגים ${r.sample.length} לדוגמה. הפעולה חלה על כל ${fmt(r.count)}.`) : null,
      r.count ? actionsCard(filter, r) : null));
    result.scrollIntoView({ block: 'nearest' });
  });
  const actionsCard = (filter, r) => {
    const ACTIONS = [['addToList', 'הוספה לרשימת תפוצה'], ['newList', 'יצירת רשימה חדשה מהנמענים'], ['removeFromList', 'הסרה מרשימת תפוצה'], ['removeFromAll', 'הסרה מכל הרשימות'],
      ['unsubscribe', 'סימון כ"הוסר" (לא יקבלו יותר)'], ['activate', 'החזרה למצב "פעיל"'], ['block', 'חסימה'],
      ...(can('campaigns.send') ? [['queueAdd', 'הוספה לתור של גליון (שליחה אליהם)'], ['queueRemove', 'הוצאה מהתור של גליון']] : []),
      ...(isAdmin() ? [['delete', 'מחיקה לצמיתות']] : [])];
    const action = sel(ACTIONS, 'addToList'); const l = listSel(); const cs = campSel(); const name = h('input', { type: 'text', placeholder: 'שם הרשימה החדשה', style: 'width:220px' });
    const sync = () => { l.style.display = /^(addToList|removeFromList)$/.test(action.value) ? '' : 'none'; cs.style.display = /^queue/.test(action.value) ? '' : 'none'; name.style.display = action.value === 'newList' ? '' : 'none'; };
    action.onchange = sync; sync();
    const run = safe(async () => {
      const label = ACTIONS.find(([k]) => k === action.value)[1];
      let headers;
      if (action.value === 'delete') { headers = await confirmDelete(`למחוק לצמיתות ${fmt(r.count)} נמענים?`); if (!headers) return; }
      else if (!window.confirm(`${label}\n\nהפעולה תחול על ${fmt(r.count)} נמענים. להמשיך?`)) return;
      const out = await api('POST', '/bulk/run', { filter, all: r.all, action: action.value, listId: Number(l.value), campaignId: Number(cs.value), name: name.value }, { headers });
      const MSG = { addToList: `${fmt(out.changed)} נמענים נוספו לרשימה "${out.name}"`, newList: `נוצרה הרשימה "${out.name}" עם ${fmt(out.changed)} נמענים`, removeFromList: `${fmt(out.changed)} נמענים הוסרו מהרשימה "${out.name}"`,
        removeFromAll: `הוסרו ${fmt(out.changed)} שיוכים לרשימות`, unsubscribe: `${fmt(out.changed)} נמענים סומנו "הוסר"`, activate: `${fmt(out.changed)} נמענים חזרו למצב פעיל`, block: `${fmt(out.changed)} נמענים נחסמו`,
        delete: `${fmt(out.changed)} נמענים נמחקו`, queueAdd: `${fmt(out.changed)} נמענים נכנסו לתור של "${out.name}"${out.paused ? '. הגליון מושהה: כדי לשלוח לוחצים "המשך שליחה" בתור' : ''}`, queueRemove: `${fmt(out.changed)} נמענים הוצאו מהתור של "${out.name}"` };
      toast(MSG[out.action] + (out.changed < out.count && !/^(delete)$/.test(out.action) ? ` (מתוך ${fmt(out.count)}; אצל השאר לא היה מה לשנות)` : ''));
      const fresh = await api('GET', '/bulk/options'); Object.assign(opt, fresh); count();
    });
    const exportCsv = safe(async () => {
      const res = await fetch('/api/bulk/export', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'nm' }, body: JSON.stringify({ filter }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'הייצוא נכשל');
      const a = h('a', { href: URL.createObjectURL(await res.blob()), download: 'segment.csv' }); document.body.append(a); a.click(); a.remove();
    });
    return h('div', { class: 'seg-actions' }, h('h3', { style: 'margin:14px 0 8px' }, 'מה לעשות עם הנמענים האלה'),
      can('subscribers.edit') ? h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' }, action, l, cs, name, h('button', { class: 'primary', onclick: run }, 'ביצוע')) : h('p', { class: 'muted' }, 'אין לך הרשאה לשנות נמענים.'),
      can('subscribers.export') ? h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { onclick: exportCsv }, 'ייצוא הנמענים ל-CSV')) : null,
      h('p', { class: 'muted small-note' }, 'הוספה לרשימה לא יוצרת כפילות. הוספה לתור של גליון שולחת רק לפעילים, ומי שכבר קיבל את הגליון לא יקבל שוב.'));
  };
  const savedSel = h('select', { style: 'width:auto' }, h('option', { value: '' }, 'סינון שמור…'), saved.map((f) => h('option', { value: f.id }, f.name)));
  savedSel.onchange = () => { const f = saved.find((x) => String(x.id) === savedSel.value); if (!f) return; groups = (f.filter.groups || []).length ? f.filter.groups : [[]]; randomBox.value = f.filter.random || ''; draw(); count(); };
  const saveFilter = safe(async () => {
    const cur = saved.find((x) => String(x.id) === savedSel.value);
    const n = window.prompt('שם לסינון (שם קיים יעדכן את הסינון השמור):', cur ? cur.name : ''); if (!n || !n.trim()) return;
    await api('POST', '/bulk/filters', { name: n.trim(), filter: collect() }); toast('הסינון נשמר'); route();
  });
  const delFilter = safe(async () => { const cur = saved.find((x) => String(x.id) === savedSel.value); if (!cur) { toast('קודם בוחרים סינון שמור', true); return; } if (!window.confirm(`למחוק את הסינון השמור "${cur.name}"?`)) return; await api('DELETE', `/bulk/filters/${cur.id}`); route(); });
  draw();
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'פעולות מרוכזות'), saved.length ? savedSel : null, saved.length && can('subscribers.edit') ? h('button', { onclick: delFilter }, 'מחיקת הסינון השמור') : null,
      can('subscribers.edit') ? h('button', { onclick: saveFilter }, 'שמירת הסינון') : null),
    h('p', { class: 'muted' }, `בונים סינון, בודקים כמה נמענים מתאימים, ואז בוחרים פעולה שתחול על כולם. במערכת ${fmt(opt.total)} נמענים. בתוך קבוצה כל התנאים חייבים להתקיים ("וגם"). בין קבוצות מספיק שאחת מתקיימת ("או").`),
    groupsBox,
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center;margin:12px 0' },
      h('button', { onclick: () => { groups = collect().groups; if (!groups.length) groups = [[]]; groups.push([]); draw(); } }, '+ קבוצת "או"'),
      h('label', { class: 'inline-check', style: 'margin:0' }, 'לבחור באקראי רק', randomBox, 'נמענים מתוך המתאימים (ריק = כולם)'),
      h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: count }, 'ספירה והצגה')),
    result,
  ]);
}

// ---------- השוואת גליונות ----------
async function comparePage() {
  const d = await api('GET', '/stats/overview');
  let sort = 'started_at'; let dir = -1; const picked = new Set();
  const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + '%' : '–');
  const val = (r, k) => (k === 'openRate' ? (r.sent ? r.opened / r.sent : -1) : k === 'clickRate' ? (r.sent ? r.clicked / r.sent : -1) : k === 'bounceRate' ? (r.sent + r.bounced ? r.bounced / (r.sent + r.bounced) : -1) : r[k]);
  const COLS = [['subject', 'נושא'], ['started_at', 'תאריך'], ['sent', 'נשלחו'], ['opened', 'נפתחו'], ['openRate', '% פתיחה'], ['clicked', 'לחצו'], ['clickRate', '% לחיצה'], ['unsubscribed', 'הסירו'], ['bounced', 'קפצו'], ['bounceRate', '% קפיצה'], ['failed', 'נכשלו'], ['pending', 'ממתינים']];
  const box = h('div');
  const draw = () => {
    const rows = [...d.rows].filter((r) => !onlyPicked.checked || picked.has(r.id)).sort((a, b) => { const x = val(a, sort); const y = val(b, sort); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
    const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
    const best = (k) => Math.max(...rows.map((r) => val(r, k)));
    const bar = (v, max) => h('div', { class: 'cmp-bar' }, h('i', { style: `width:${max > 0 && v > 0 ? Math.max(2, Math.round(v / max * 100)) : 0}%` }));
    box.replaceChildren(rows.length ? h('div', { class: 'scroll' }, h('table', { class: 'data cmp' },
      h('tr', {}, h('th', {}, ''), COLS.map(([k, t]) => h('th', { class: 'click', title: 'מיון לפי העמודה', onclick: () => { if (sort === k) dir = -dir; else { sort = k; dir = -1; } draw(); } }, t + (sort === k ? (dir < 0 ? ' ▼' : ' ▲') : '')))),
      rows.map((r) => h('tr', {},
        h('td', {}, h('input', { type: 'checkbox', checked: picked.has(r.id), onchange: (e) => { if (e.target.checked) picked.add(r.id); else picked.delete(r.id); if (onlyPicked.checked) draw(); } })),
        h('td', {}, h('a', { href: `#/stats/${r.id}` }, r.subject || '(ללא נושא)')), h('td', { class: 'num' }, date(r.started_at).split(',')[0]), h('td', { class: 'num' }, fmt(r.sent)),
        h('td', { class: 'num' }, fmt(r.opened)), h('td', { class: 'num' }, h('b', {}, pct(r.opened, r.sent)), bar(val(r, 'openRate'), best('openRate'))),
        h('td', { class: 'num' }, fmt(r.clicked)), h('td', { class: 'num' }, h('b', {}, pct(r.clicked, r.sent)), bar(val(r, 'clickRate'), best('clickRate'))),
        h('td', { class: 'num' }, fmt(r.unsubscribed)), h('td', { class: 'num' }, fmt(r.bounced)), h('td', { class: 'num' }, pct(r.bounced, r.sent + r.bounced)), h('td', { class: 'num' }, fmt(r.failed)), h('td', { class: 'num' }, fmt(r.pending)))),
      h('tr', { class: 'cmp-total' }, h('td', {}, ''), h('td', {}, `סה"כ ${fmt(rows.length)} גליונות`), h('td', {}, ''), h('td', { class: 'num' }, fmt(sum('sent'))), h('td', { class: 'num' }, fmt(sum('opened'))), h('td', { class: 'num' }, pct(sum('opened'), sum('sent'))),
        h('td', { class: 'num' }, fmt(sum('clicked'))), h('td', { class: 'num' }, pct(sum('clicked'), sum('sent'))), h('td', { class: 'num' }, fmt(sum('unsubscribed'))), h('td', { class: 'num' }, fmt(sum('bounced'))), h('td', { class: 'num' }, pct(sum('bounced'), sum('sent') + sum('bounced'))), h('td', { class: 'num' }, fmt(sum('failed'))), h('td', { class: 'num' }, fmt(sum('pending')))))) : h('p', { class: 'muted' }, onlyPicked.checked ? 'לא סומנו גליונות להשוואה.' : 'עדיין לא נשלחו גליונות.'));
  };
  const onlyPicked = h('input', { type: 'checkbox', onchange: () => draw() });
  draw();
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'השוואת גליונות'), can('stats.export') ? h('a', { class: 'btn', href: '/api/stats/overview?format=csv' }, 'ייצוא ל-CSV') : null),
    h('p', { class: 'muted' }, 'כל הגליונות שנשלחו בטבלה אחת. לחיצה על כותרת עמודה ממיינת לפיה. כדי להשוות כמה גליונות זה מול זה, מסמנים אותם ובוחרים "רק המסומנים".'),
    h('label', { class: 'inline-check', style: 'margin:0 0 10px' }, onlyPicked, 'להציג רק את הגליונות המסומנים'),
    box,
  ]);
}

// ---------- תור שליחה ----------
async function queuePage() {
  const d = await api('GET', '/queue');
  const act = (cid, path, label, cls = 'small') => (can('campaigns.send') ? h('button', { class: cls, onclick: safe(async () => { await api('POST', `/campaigns/${cid}/${path}`, {}); route(); }) }, label) : null);
  // כמה גליונות נשלחים עכשיו במקביל. סינון ספקים ומנות שליחה חלים על כולם יחד
  const together = d.campaigns.filter((c) => c.status === 'sending' && c.pending > 0);
  const names = together.map((c) => `"${c.subject || '(ללא נושא)'}" (${fmt(c.pending)} ממתינים)`);
  const several = (what) => together.length < 2 || window.confirm(`שימו לב: ${together.length} גליונות נמצאים בשליחה במקביל:\n\n${names.join('\n')}\n\n${what} חל על כולם, ונמען שממתין לכמה מהם יקבל את כולם ברצף.\nכדי לשלוח רק גליון אחד, מבטלים כאן ולוחצים "השהיה" על האחרים.\n\nלהמשיך בכל זאת?`);
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'תור שליחה'), h('button', { onclick: () => route() }, 'רענון')),
    together.length > 1 ? h('div', { class: 'notice bad', id: 'nm-several' }, h('b', {}, `${together.length} גליונות נשלחים במקביל: `), names.join(', ') + '. '
      + (d.pendingInSeveral ? `${fmt(d.pendingInSeveral)} נמענים ממתינים ליותר מגליון אחד ויקבלו את כולם ברצף. ` : '')
      + 'סינון הספקים ומנות השליחה חלים על כל הגליונות יחד. כדי לשלוח רק אחד, לוחצים "השהיה" על האחרים.') : null,
    d.worker?.lastError ? h('div', { class: 'notice bad' }, 'בעיה בשליחה: ' + d.worker.lastError) : null,
    h('div', { class: 'cards' },
      h('div', { class: 'stat' }, h('b', {}, d.dailyLimit ? `${fmt(d.sentToday)} / ${fmt(d.dailyLimit)}` : fmt(d.sentToday)), h('span', {}, 'נשלחו היום' + (d.dailyLimit ? ' מתוך התקרה היומית' : ''))),
      h('div', { class: 'stat' }, h('b', {}, `${d.sendPerSecond}`), h('span', {}, 'הודעות בשנייה')),
      h('div', { class: 'stat' }, h('b', {}, fmt(d.campaigns.reduce((n, c) => n + c.pending, 0))), h('span', {}, 'ממתינים בסך הכול'))),
    d.dailyLimit && d.sentToday >= d.dailyLimit ? h('div', { class: 'notice' }, 'התקרה היומית מולאה. השליחה תמשיך מחר, או היום אם מוסיפים מנת שליחה.') : null,
    (d.why || []).length ? h('div', { class: 'notice' }, h('b', {}, 'למה השליחה לא מתקדמת כרגע: '), h('ul', { style: 'margin:6px 0 0 0;padding-inline-start:20px' }, d.why.map((w) => h('li', {}, w)))) : null,
    (d.pendingProviders || []).length ? h('div', { class: 'card' }, h('b', {}, 'הממתינים לפי דומיין (12 הגדולים)'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:8px' }, d.pendingProviders.map((p) => h('span', { class: 'pill ltr' }, `${p.domain}: ${fmt(p.n)}`)))) : null,
    can('campaigns.send') ? (() => {
      const only = (d.onlyDomains || []).length > 0; const noMs = !!d.skipMicrosoft; const active = only || noMs;
      const box = h('input', { type: 'text', class: 'ltr', style: 'max-width:340px', placeholder: 'gmail.com, googlemail.com', value: (d.onlyDomains || []).join(', ') });
      const save = (v) => safe(async () => {
        if (!several(v === '' ? 'ביטול הסינון' : 'שינוי הסינון')) return;
        const r = await api('POST', '/queue/domains', v === 'no-ms' ? { skipMicrosoft: true } : { domains: v === undefined ? box.value : v });
        toast(r.skipMicrosoft ? 'השליחה ממשיכה לכולם חוץ מכתובות של מיקרוסופט' : r.domains.length ? `השליחה מוגבלת ל: ${r.domains.join(', ')}` : 'הסינון בוטל. השליחה ממשיכה לכל הנמענים'); route();
      });
      const waitingOut = Math.max(0, (d.pendingTotal || 0) - (d.pendingMatching || 0));
      return h('div', { class: 'card' },
        h('div', { class: 'row', style: 'align-items:center;gap:10px;flex-wrap:wrap' },
          h('b', {}, 'שליחה רק לספקי דואר מסוימים'), box,
          h('button', { class: 'small', onclick: save('gmail.com, googlemail.com') }, 'Gmail בלבד'),
          h('button', { class: 'small', title: 'שולח לכל הנמענים, חוץ מכתובות hotmail, outlook, live, msn ו-windowslive', onclick: save('no-ms') }, 'הכל חוץ ממיקרוסופט'),
          h('button', { class: 'small primary', onclick: save() }, 'שמירה'),
          active ? h('button', { class: 'small', onclick: save('') }, 'ביטול הסינון (שליחה לכולם)') : null),
        noMs ? h('div', { class: 'notice' }, `הסינון פעיל: נשלח לכולם חוץ מכתובות של מיקרוסופט (hotmail, outlook, live, msn, windowslive). ממתינים שיישלחו: ${fmt(d.pendingMatching || 0)}. ממתינים של מיקרוסופט שנשארים בתור: ${fmt(waitingOut)}. הם יקבלו אחרי ביטול הסינון.`)
          : only ? h('div', { class: 'notice' }, `הסינון פעיל: נשלח רק לכתובות ${d.onlyDomains.join(', ')}. ממתינים שמתאימים לסינון: ${fmt(d.pendingMatching || 0)}. שאר הנמענים נשארים בתור ויקבלו אחרי ביטול הסינון.`)
          : h('p', { class: 'muted small-note' }, 'שימושי כשספק מסוים חוסם את השרת: ממשיכים לשלוח לשאר, והנמענים של הספק החסום מחכים בתור.'));
    })() : null,
    d.dailyBase && can('campaigns.send') ? h('div', { class: 'card' },
      h('div', { class: 'row', style: 'align-items:center;gap:10px;flex-wrap:wrap' },
        h('b', {}, 'מנות שליחה להיום'),
        h('span', { class: 'muted' }, `תקרה קבועה ${fmt(d.dailyBase)}` + (d.dailyExtra ? ` + תוספת להיום ${fmt(d.dailyExtra)} = ${fmt(d.dailyLimit)}` : '')),
        h('button', { class: 'primary small', onclick: safe(async () => {
          const v = window.prompt('כמה הודעות להוסיף לשליחה של היום?', String(d.dailyBase));
          if (v === null) return;
          if (!several('מנת השליחה')) return;
          const n = Math.floor(Number(String(v).replace(/[,\s]/g, '')));
          if (!(n >= 1)) { toast('צריך להקליד מספר חיובי', true); return; }
          await api('POST', '/queue/extra', { count: n }); toast(`נוספו ${fmt(n)} הודעות לשליחה של היום`); route();
        }) }, '+ הוספת מנת שליחה'),
        d.dailyExtra ? h('button', { class: 'small', onclick: safe(async () => { await api('POST', '/queue/extra', { reset: true }); toast('התוספת בוטלה'); route(); }) }, 'ביטול התוספת') : null),
      h('p', { class: 'muted small-note' }, 'התוספת תקפה להיום בלבד. מחר חוזרים לתקרה הקבועה שבהגדרות. השליחה ממשיכה רק למי שעוד לא קיבל.')) : null,
    d.campaigns.length ? h('div', { class: 'scroll' }, h('table', { class: 'data' },
      h('tr', {}, ['גליון', 'מצב', 'נשלחו', 'ממתינים', 'בניסיון חוזר', 'הניסיון הבא', ''].map((t) => h('th', {}, t))),
      d.campaigns.map((c) => h('tr', {}, h('td', {}, h('a', { href: `#/stats/${c.id}` }, c.subject || '(ללא נושא)')), h('td', {}, tag(CAMP_STATUS, c.status)),
        h('td', { class: 'num' }, fmt(c.sent)), h('td', { class: 'num' }, fmt(c.pending)), h('td', { class: 'num' }, fmt(c.retrying)),
        h('td', { class: 'num' }, c.status === 'scheduled' ? `מתוזמן ל-${date(c.scheduled_at)}` : date(c.next_retry)),
        h('td', {}, c.status === 'sending' ? act(c.id, 'pause', 'השהיה', 'small danger') : c.status === 'paused' ? act(c.id, 'resume', 'המשך שליחה (רק למי שלא קיבל)') : act(c.id, 'unschedule', 'ביטול תזמון')))))) : h('p', { class: 'muted' }, 'התור ריק. אין גליונות בשליחה או בתזמון.'),
  ]);
}

// ---------- ייבוא גליונות מהמערכת הישנה ----------
function legacyImport() {
  const url = h('input', { type: 'url', class: 'ltr', value: 'https://newsletter.nekuda.org.il/index.php?option=com_acymailing&ctrl=archive' });
  const pub = h('input', { type: 'checkbox', checked: true });
  const out = h('div');
  let items = [];
  const scan = h('button', { onclick: async () => {
    scan.disabled = true; out.replaceChildren(h('p', { class: 'muted' }, 'סורק את הארכיון של המערכת הישנה…'));
    try {
      items = (await api('POST', '/legacy/scan', { url: url.value })).items;
      const fresh = items.filter((i) => !i.exists);
      const boxes = new Map();
      const table = h('div', { class: 'scroll', style: 'max-height:320px;overflow:auto' }, h('table', { class: 'data' },
        h('tr', {}, ['', 'נושא', 'נשלח', ''].map((t) => h('th', {}, t))),
        items.map((i) => { const cb = h('input', { type: 'checkbox', checked: !i.exists, disabled: i.exists }); boxes.set(i.id, cb);
          return h('tr', {}, h('td', {}, cb), h('td', {}, i.subject), h('td', { class: 'num' }, i.at ? new Date(i.at * 1000).toLocaleDateString('he-IL') : ''), h('td', { class: 'muted' }, i.exists ? 'כבר יובא' : '')); })));
      const status = h('p', { class: 'muted' });
      const go = h('button', { class: 'primary', disabled: !fresh.length, onclick: async () => {
        const chosen = items.filter((i) => boxes.get(i.id).checked && !i.exists);
        if (!chosen.length) { toast('לא נבחרו גליונות', true); return; }
        go.disabled = true; scan.disabled = true;
        let done = 0; let failed = 0; let noImages = 0;
        // חמישה בכל בקשה, כדי שייבוא ארוך לא ייקטע באמצע
        for (let k = 0; k < chosen.length; k += 5) {
          status.textContent = `מייבא ${Math.min(k + 5, chosen.length)} מתוך ${chosen.length}…`;
          try {
            const r = await api('POST', '/legacy/import', { items: chosen.slice(k, k + 5), public: pub.checked });
            for (const x of r.results) { if (x.ok) { done++; if (x.missing) noImages++; const row = boxes.get(x.id); row.checked = false; row.disabled = true; } else failed++; }
          } catch (e) { failed += Math.min(5, chosen.length - k); status.textContent = e.message; }
        }
        status.textContent = `יובאו ${done} גליונות.${failed ? ` ${failed} נכשלו, ואפשר לנסות אותם שוב.` : ''}${noImages ? ` ב-${noImages} מהם חלק מהתמונות נשארו באתר הישן.` : ''}`;
        go.disabled = false; scan.disabled = false;
        toast(`יובאו ${done} גליונות`);
      } }, 'ייבוא הגליונות המסומנים');
      out.replaceChildren(h('p', {}, `נמצאו ${items.length} גליונות, מהם ${fresh.length} שעוד לא יובאו.`), table,
        h('label', { class: 'inline-check', style: 'margin-top:10px' }, pub, 'להעלות את הגליונות המיובאים לעמוד הציבורי (/archive)'),
        h('div', { class: 'row', style: 'margin-top:10px' }, go), status);
    } catch (e) { out.replaceChildren(h('p', { class: 'notice bad' }, e.message)); } finally { scan.disabled = false; }
  } }, 'סריקת הארכיון');
  dialog('ייבוא גליונות מהמערכת הישנה', h('div', { style: 'min-width:min(760px,90vw)' },
    h('p', { class: 'muted' }, 'הייבוא קורא את דף הארכיון הציבורי של המערכת הישנה, בלי סיסמאות ובלי לשנות שם דבר. כל גליון נשמר כאן כגליון שנשלח, עם התאריך המקורי שלו, והתמונות שלו מועתקות לשרת הזה. נמענים ונתוני פתיחות לא מיובאים.'),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, field('כתובת דף הארכיון במערכת הישנה', url)), h('div', {}, field('\u00a0', scan))), out),
  (close) => [h('button', { onclick: () => { close(); route(); } }, 'סגירה')]);
}

// ---------- אוטומציות ----------
async function automationsPage() {
  const [rows, camps] = await Promise.all([api('GET', '/automations'), api('GET', '/campaigns'), loadLists()]);
  const drafts = camps.filter((c) => c.status === 'draft' && !c.auto);
  const listName = (lid) => state.lists.find((l) => l.id === lid)?.name || '(רשימה שנמחקה)';
  const delayText = (hrs) => (!hrs ? 'מיד' : hrs % 24 === 0 ? `אחרי ${hrs / 24} ימים` : `אחרי ${hrs} שעות`);
  const create = () => {
    const name = text('', { placeholder: 'למשל: מייל ברוך הבא' });
    const list = h('select', {}, state.lists.map((l) => h('option', { value: l.id }, l.name)));
    const camp = h('select', {}, drafts.map((c) => h('option', { value: c.id }, c.subject || '(ללא נושא)')));
    const amount = h('input', { type: 'number', min: 0, value: 0, style: 'width:90px' });
    const unit = h('select', {}, h('option', { value: 1 }, 'שעות'), h('option', { value: 24 }, 'ימים'));
    dialog('אוטומציה חדשה', h('div', {},
      h('p', { class: 'muted' }, 'המייל יישלח לבד לכל מי שמצטרף לרשימה מעכשיו והלאה. מי שכבר ברשימה לא יקבל אותו. לסדרת מיילים יוצרים כמה אוטומציות לאותה רשימה, עם השהיות שונות.'),
      field('שם', name), field('כשמצטרפים לרשימה', list),
      field('לשלוח את הגליון (מתוך הטיוטות)', drafts.length ? camp : h('p', { class: 'notice' }, 'אין גליון במצב טיוטה. קודם יוצרים גליון במסך "גליונות" ושומרים אותו.')),
      field('השהיה מרגע ההצטרפות (0 = מיד)', h('div', { class: 'row' }, amount, unit))), (close) => [h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', disabled: !drafts.length || !state.lists.length, onclick: safe(async () => {
        await api('POST', '/automations', { name: name.value, listId: Number(list.value), campaignId: Number(camp.value), delayHours: Number(amount.value) * Number(unit.value) });
        close(); toast('האוטומציה נוצרה. היא כבויה עד שתפעיל אותה.'); route();
      }) }, 'יצירה')]);
  };
  const manage = can('campaigns.send');
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'אוטומציות'), manage ? h('button', { class: 'primary', onclick: create }, 'אוטומציה חדשה') : null),
    h('p', { class: 'muted' }, 'מיילים שנשלחים לבד: ברוך הבא למצטרף חדש, או סדרת מיילים במרווחי זמן. ההודעות נספרות בתקרה היומית כמו כל שליחה.'),
    rows.length ? h('div', { class: 'scroll' }, h('table', { class: 'data' },
      h('tr', {}, ['שם', 'רשימה', 'גליון', 'מתי', 'נשלחו', 'ממתינים', 'מצב', ''].map((t) => h('th', {}, t))),
      rows.map((a) => h('tr', {}, h('td', {}, h('b', {}, a.name)), h('td', {}, listName(a.listId)),
        h('td', {}, h('a', { href: a.active ? `#/stats/${a.campaignId}` : `#/campaign/${a.campaignId}` }, a.subject || '(ללא נושא)')),
        h('td', {}, delayText(a.delayHours)), h('td', { class: 'num' }, fmt(a.sent)), h('td', { class: 'num' }, fmt(a.pending)),
        h('td', {}, h('span', { class: 'tag ' + (a.active ? 'good' : 'warn') }, a.active ? 'פעילה' : 'כבויה')),
        h('td', {}, manage ? [h('button', { class: 'small', onclick: safe(async () => { await api('POST', `/automations/${a.id}/toggle`, { active: !a.active }); route(); }) }, a.active ? 'כיבוי (לעריכה)' : 'הפעלה'),
          h('button', { class: 'small danger', onclick: safe(async () => { if (!window.confirm(`למחוק את האוטומציה "${a.name}"? הגליון עצמו יישאר.`)) return; await api('DELETE', `/automations/${a.id}`); route(); }) }, 'מחיקה')] : null))))) : h('p', { class: 'muted' }, 'עדיין אין אוטומציות.'),
  ]);
}

// ---------- משתמשים והרשאות ----------
async function usersPage() {
  const rows = await api('GET', '/users');
  const edit = (u) => {
    const username = text(u?.username || '');
    const email = h('input', { type: 'email', value: u?.email || '', class: 'ltr', placeholder: 'name@gmail.com' });
    const password = h('input', { type: 'password', autocomplete: 'new-password', placeholder: u?.hasPassword ? 'להשאיר ריק כדי לא לשנות' : 'לא חובה אם נכנסים עם Google' });
    const role = h('select', {}, h('option', { value: 'user', selected: u?.role !== 'admin' }, 'משתמש עם הרשאות נבחרות'), h('option', { value: 'admin', selected: u?.role === 'admin' }, 'מנהל (כל ההרשאות)'));
    const active = h('input', { type: 'checkbox', checked: u ? u.active : true });
    const boxes = h('div', {}, PERM_GROUPS.map(([group, items]) => h('div', { class: 'perm-group' }, h('b', {}, group), h('div', { class: 'checks' },
      items.map(([key, label]) => h('label', {}, h('input', { type: 'checkbox', value: key, checked: !!u?.perms.includes(key) }), label))))));
    const syncRole = () => { boxes.style.display = role.value === 'admin' ? 'none' : ''; };
    role.onchange = syncRole; syncRole();
    dialog(u ? 'עריכת משתמש' : 'משתמש חדש', h('div', {},
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('שם משתמש', username)), h('div', { class: 'grow' }, field('כתובת Google (לכניסה עם חשבון Google)', email))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('סיסמה (10 תווים לפחות)', password)), h('div', { class: 'grow' }, field('סוג', role))),
      h('label', { class: 'inline-check', style: 'margin-top:10px' }, active, 'חשבון פעיל'), boxes), (close) => [
      u && isAdmin() ? h('button', { class: 'danger', onclick: safe(async () => { const headers = await confirmDelete(`למחוק את המשתמש "${u.username}"?`); if (!headers) return; await api('DELETE', `/users/${u.id}`, undefined, { headers }); close(); route(); }) }, 'מחיקה') : null,
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', onclick: safe(async () => {
        const body = { username: username.value, email: email.value, password: password.value, role: role.value, active: active.checked,
          perms: [...boxes.querySelectorAll('input:checked')].map((i) => i.value) };
        await api(u ? 'PUT' : 'POST', u ? `/users/${u.id}` : '/users', body);
        close(); route();
      }) }, 'שמירה')]);
  };
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'משתמשים והרשאות'), h('button', { class: 'primary', onclick: () => edit(null) }, 'משתמש חדש')),
    state.meta.google ? null : h('div', { class: 'notice' }, 'כניסה עם Google עדיין לא מופעלת. כדי להפעיל אותה צריך למלא Client ID ו-Client Secret במסך ההגדרות.'),
    h('div', { class: 'scroll' }, h('table', { class: 'data' },
      h('tr', {}, ['שם משתמש', 'כתובת Google', 'סוג', 'הרשאות', 'מצב'].map((t) => h('th', {}, t))),
      rows.map((u) => h('tr', { class: 'click', onclick: () => edit(u) }, h('td', {}, h('b', {}, u.username)), h('td', { class: 'ltr' }, u.email),
        h('td', {}, u.role === 'admin' ? 'מנהל' : 'משתמש'), h('td', { class: 'num' }, u.role === 'admin' ? 'הכול' : `${u.perms.length}`),
        h('td', {}, h('span', { class: 'tag ' + (u.active ? 'good' : 'bad') }, u.active ? 'פעיל' : 'מושבת')))))),
  ]);
}

// ---------- נמענים ----------
async function subscribersPage() {
  await loadLists();
  const q = h('input', { type: 'search', placeholder: 'חיפוש לפי מייל או שם' });
  const status = h('select', {}, h('option', { value: '' }, 'כל המצבים'), Object.entries(SUB_STATUS).map(([k, v]) => h('option', { value: k }, v[0])));
  const list = h('select', {}, h('option', { value: '' }, 'כל הרשימות'), state.lists.map((l) => h('option', { value: l.id }, l.name)));
  const table = h('div');
  let page = 1;
  const names = (ids) => ids.map((i) => state.lists.find((l) => l.id === i)?.name).filter(Boolean).join(', ');

  const edit = (row) => {
    const email = h('input', { type: 'email', value: row?.email || '', class: 'ltr' });
    const name = text(row?.name || '');
    const st = h('select', {}, Object.entries(SUB_STATUS).map(([k, v]) => h('option', { value: k, selected: (row?.status || 'active') === k }, v[0])));
    const lists = listChecks(row?.lists || []);
    const custom = (state.meta.fields || []).map((f) => ({ key: f.key, el: text(row?.fields?.[f.key] || '') , label: f.label }));
    const hist = h('div', { style: 'margin-top:14px' });
    if (row) {
      hist.append(h('button', { class: 'small', onclick: safe(async () => {
        const d = await api('GET', `/subscribers/${row.id}/history`);
        const s = d.subscriber;
        hist.replaceChildren(h('h3', {}, 'היסטוריה'),
          h('p', { class: 'muted' }, [`נוסף: ${date(s.created_at)}`, s.source ? `מקור: ${s.source}` : '', s.unsubscribed_at ? `הוסר: ${date(s.unsubscribed_at)}` : '',
            s.last_open_at ? `פתיחה אחרונה: ${date(s.last_open_at)}` : '', s.last_click_at ? `לחיצה אחרונה: ${date(s.last_click_at)}` : ''].filter(Boolean).join(' · ')),
          s.consent_note ? h('p', { class: 'muted' }, 'תיעוד הסכמה: ' + s.consent_note) : null,
          d.deliveries.length ? h('div', { class: 'scroll', style: 'max-height:240px;overflow:auto' }, h('table', { class: 'data' },
            h('tr', {}, ['גליון', 'נשלח', 'נפתח', 'לחיצות', 'הערה'].map((t) => h('th', {}, t))),
            d.deliveries.map((x) => h('tr', {}, h('td', {}, x.subject || '(ללא נושא)'), h('td', { class: 'num' }, date(x.sent_at) || (x.status === 'pending' ? 'בתור' : '')),
              h('td', { class: 'num' }, date(x.opened_at)), h('td', { class: 'num' }, fmt(x.clicks)),
              h('td', { class: 'muted' }, x.unsubscribed_at ? 'הסיר את עצמו' : x.status === 'bounced' ? 'קפיצה' : x.status === 'failed' ? (x.error || 'נכשל') : ''))))) : h('p', { class: 'muted' }, 'עדיין לא נשלחו אליו גליונות.'),
          d.bounces.length ? h('p', { class: 'muted' }, 'קפיצות: ' + d.bounces.map((b) => `${date(b.created_at)} (${b.type})`).join(', ')) : null);
      }) }, 'הצגת היסטוריה'));
    }
    dialog(row ? 'עריכת נמען' : 'נמען חדש', h('div', {}, field('כתובת מייל', email), field('שם', name), field('מצב', st), custom.map((f) => field(f.label, f.el)), h('label', {}, 'רשימות'), lists, hist), (close) => [
      row ? quickStatus(row, close) : null,
      row && isAdmin() ? h('button', { class: 'danger', onclick: safe(async () => { const headers = await confirmDelete(`למחוק את הנמען ${row.email}?`); if (!headers) return; await api('DELETE', `/subscribers/${row.id}`, undefined, { headers }); close(); load(); }) }, 'מחיקה') : null,
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', onclick: safe(async () => {
        await api(row ? 'PUT' : 'POST', row ? `/subscribers/${row.id}` : '/subscribers', { email: email.value, name: name.value, status: st.value, listIds: lists.values(), fields: Object.fromEntries(custom.map((f) => [f.key, f.el.value])) });
        close(); load();
      }) }, 'שמירה')]);
  };

  // הסרה בלחיצה אחת, בלי לפתוח את כרטיס הנמען. מי שהוסר לא מקבל יותר, גם לא גליון שכבר בתור
  const setStatus = (r, to, after) => safe(async () => {
    await api('POST', `/subscribers/${r.id}/status`, { status: to });
    toast(to === 'unsubscribed' ? `${r.email} הוסר ולא יקבל יותר גליונות` : `${r.email} חזר להיות פעיל`);
    if (after) after(); load();
  });
  const quickStatus = (r, after) => (!can('subscribers.edit') ? null
    : r.status === 'unsubscribed' ? h('button', { class: 'small', title: 'החזרה לרשימת התפוצה', onclick: setStatus(r, 'active', after) }, 'החזרה לפעיל')
      : h('button', { class: 'small danger', title: 'הנמען יסומן "הוסר" ולא יקבל יותר גליונות', onclick: setStatus(r, 'unsubscribed', after) }, 'הסרה'));

  const load = safe(async () => {
    const p = new URLSearchParams({ q: q.value, status: status.value, list: list.value, page });
    const d = await api('GET', '/subscribers?' + p);
    const pages = Math.max(1, Math.ceil(d.total / d.size));
    table.replaceChildren(
      h('p', { class: 'muted' }, `${fmt(d.total)} נמענים`),
      h('div', { class: 'scroll' }, h('table', { class: 'data' },
        h('tr', {}, ['כתובת מייל', 'שם', 'מצב', 'רשימות', 'נוסף', ''].map((t) => h('th', {}, t))),
        d.rows.map((r) => h('tr', { class: 'click', onclick: () => edit(r) },
          h('td', { class: 'ltr' }, r.email), h('td', {}, r.name), h('td', {}, tag(SUB_STATUS, r.status)), h('td', {}, names(r.lists)), h('td', { class: 'num' }, date(r.created_at)),
          h('td', { onclick: (e) => e.stopPropagation() }, quickStatus(r)))))),
      h('div', { class: 'pager' },
        h('button', { disabled: page <= 1, onclick: () => { page--; load(); } }, 'הקודם'), `עמוד ${page} מתוך ${fmt(pages)}`,
        h('button', { disabled: page >= pages, onclick: () => { page++; load(); } }, 'הבא')));
  });
  // תיקון שגיאות הקלדה בדומיינים: מציג מה נמצא, והמנהל מאשר מה לתקן
  const domainFixes = safe(async () => {
    const d = await api('GET', '/subscribers/domain-fixes');
    const rows = d.fixes.map((f) => ({ ...f, check: h('input', { type: 'checkbox', checked: f.sure }), target: h('input', { type: 'text', class: 'ltr', value: f.to, style: 'width:170px' }) }));
    const from = h('input', { type: 'text', class: 'ltr', placeholder: 'gmaii.com', style: 'width:170px' }); const to = h('input', { type: 'text', class: 'ltr', placeholder: 'gmail.com', style: 'width:170px' });
    dialog('תיקון דומיינים שגויים', h('div', { style: 'min-width:min(680px,90vw)' },
      h('p', { class: 'muted' }, 'המערכת מצאה כתובות שהדומיין שלהן נראה כשגיאת הקלדה. מסמנים מה לתקן. כתובת שהתיקון שלה כבר קיימת במערכת תתמזג עם הקיימת, בלי כפילות. מי שסומן "קפץ" בגלל הדומיין השגוי יחזור להיות פעיל, ובגליון שנמצא בשליחה הוא יחזור לתור.'),
      rows.length ? h('div', { class: 'scroll', style: 'max-height:320px;overflow:auto' }, h('table', { class: 'data' },
        h('tr', {}, ['לתקן', 'הדומיין השגוי', 'נמענים', 'יתוקן ל', ''].map((t) => h('th', {}, t))),
        rows.map((r) => h('tr', {}, h('td', {}, r.check), h('td', { class: 'ltr' }, r.from), h('td', { class: 'num' }, fmt(r.count)), h('td', {}, r.target), h('td', { class: 'muted' }, r.sure ? '' : 'חשד בלבד, כדאי לבדוק'))))) : h('p', { class: 'notice' }, 'לא נמצאו דומיינים חשודים.'),
      rows.length ? h('div', { class: 'row', style: 'margin-top:8px;gap:8px' }, h('button', { type: 'button', class: 'small', onclick: () => rows.forEach((r) => { r.check.checked = true; }) }, 'סימון הכול (כולל החשודים)'), h('button', { type: 'button', class: 'small', onclick: () => rows.forEach((r) => { r.check.checked = r.sure; }) }, 'רק הוודאיים'), h('button', { type: 'button', class: 'small', onclick: () => rows.forEach((r) => { r.check.checked = false; }) }, 'ניקוי')) : null,
      h('div', { class: 'row', style: 'margin-top:12px;align-items:center;gap:8px;flex-wrap:wrap' }, h('b', {}, 'תיקון ידני:'), from, h('span', {}, '←'), to)), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', onclick: safe(async () => {
        const fixes = rows.filter((r) => r.check.checked).map((r) => ({ from: r.from, to: r.target.value.trim() }));
        if (from.value.trim() && to.value.trim()) fixes.push({ from: from.value.trim(), to: to.value.trim() });
        if (!fixes.length) { toast('לא סומן דומיין לתיקון', true); return; }
        const total = rows.filter((r) => r.check.checked).reduce((n, r) => n + r.count, 0);
        if (!window.confirm(`לתקן ${fixes.length} דומיינים${total ? ` (${fmt(total)} כתובות)` : ''}? מומלץ להוריד גיבוי לפני כן (הגדרות ← גיבויים).`)) return;
        const r = await api('POST', '/subscribers/domain-fixes', { fixes });
        close(); toast(`תוקנו ${fmt(r.changed)} כתובות, ${fmt(r.merged)} מוזגו עם כתובת קיימת, ${fmt(r.reactivated)} חזרו להיות פעילים, ${fmt(r.requeued)} חזרו לתור`); load();
      }) }, 'תיקון המסומנים')]);
  });
  // ניקוי כתובות פגומות: בדיקה ברקע בשרת, סיכום, ואז חסימה או מחיקה של מה שנבחר
  const cleanup = safe(async () => {
    const body = h('div', { style: 'min-width:min(640px,88vw)' });
    let timer = null; let closed = false;
    const boxes = {};
    const action = h('select', {}, h('option', { value: 'block' }, 'לסמן כחסומים (נשארים במערכת, לא מקבלים דואר)'), h('option', { value: 'delete' }, 'למחוק לגמרי מהמערכת'));
    const LABEL = { invalid: 'מבנה הכתובת שגוי', nodomain: 'הדומיין לא קיים', nomail: 'הדומיין קיים אבל לא מקבל דואר' };
    const draw = (d) => {
      if (!d.exists) { body.replaceChildren(h('p', { class: 'muted' }, 'הבדיקה עוברת על כל הנמענים ומאתרת כתובות שאי אפשר לשלוח אליהן: כתובות שהמבנה שלהן שגוי, ודומיינים שלא קיימים או שלא מקבלים דואר. כדאי להריץ אותה אחרי "תיקון דומיינים שגויים". שום דבר לא משתנה עד שמאשרים.')); return; }
      if (d.running) { body.replaceChildren(h('p', {}, `בודק דומיינים: ${fmt(d.done)} מתוך ${fmt(d.total)}`), h('progress', { max: d.total || 1, value: d.done, style: 'width:100%' })); return; }
      const total = d.counts.invalid + d.counts.nodomain + d.counts.nomail;
      body.replaceChildren(
        h('p', {}, total ? `נמצאו ${fmt(total)} כתובות פגומות. מסמנים במה לטפל:` : 'לא נמצאו כתובות פגומות.'),
        total ? h('table', { class: 'data' }, h('tr', {}, ['לטפל', 'סוג הבעיה', 'כתובות', 'מתוכן פעילות'].map((t) => h('th', {}, t))),
          Object.keys(LABEL).map((k) => { boxes[k] = boxes[k] || h('input', { type: 'checkbox', checked: true }); boxes[k].disabled = !d.counts[k];
            return h('tr', {}, h('td', {}, boxes[k]), h('td', {}, LABEL[k]), h('td', { class: 'num' }, fmt(d.counts[k])), h('td', { class: 'num' }, fmt(d.active[k]))); })) : null,
        d.topDomains.length ? h('p', { class: 'muted small-note ltr', style: 'margin-top:8px' }, d.topDomains.map((t) => `${t.domain} (${t.n})`).join(' · ')) : null,
        d.sample.length ? h('p', { class: 'muted small-note ltr' }, d.sample.join(' · ')) : null,
        d.unknown ? h('p', { class: 'muted small-note' }, `${fmt(d.unknown)} כתובות לא נבדקו כי שרת ה-DNS של הדומיין שלהן לא ענה. הן לא יושפעו.`) : null,
        total ? h('div', { class: 'row', style: 'margin-top:10px;gap:10px;align-items:center;flex-wrap:wrap' }, h('a', { class: 'btn small', href: '/api/subscribers/cleanup/export.csv' }, 'הורדת הרשימה המלאה (CSV)'), h('b', {}, 'מה לעשות איתן:'), action) : null);
    };
    const poll = async () => { if (closed) return; const d = await api('GET', '/subscribers/cleanup'); draw(d); if (d.running) timer = setTimeout(() => poll().catch(() => {}), 1500); };
    const dlg = dialog('ניקוי כתובות פגומות', body, (close) => [
      h('button', { onclick: close }, 'סגירה'),
      h('button', { onclick: safe(async () => { draw(await api('POST', '/subscribers/cleanup/scan', {})); clearTimeout(timer); timer = setTimeout(() => poll().catch(() => {}), 1200); }) }, 'התחלת בדיקה'),
      h('button', { class: 'danger', onclick: safe(async () => {
        const kinds = Object.keys(boxes).filter((k) => boxes[k].checked && !boxes[k].disabled);
        if (!kinds.length) { toast('קודם מריצים בדיקה ומסמנים במה לטפל', true); return; }
        let headers = {};
        if (action.value === 'delete') { headers = await confirmDelete('את כל הכתובות הפגומות שסומנו'); if (!headers) return; }
        else if (!window.confirm('לסמן את הכתובות הפגומות שסומנו כחסומות?')) return;
        const r = await api('POST', '/subscribers/cleanup/apply', { kinds, action: action.value }, { headers });
        close(); toast(r.action === 'delete' ? `נמחקו ${fmt(r.affected)} כתובות פגומות` : `${fmt(r.affected)} כתובות פגומות סומנו כחסומות`); load();
      }) }, 'ביצוע')]);
    dlg.addEventListener('close', () => { closed = true; clearTimeout(timer); });
    await poll();
  });
  const bulk = safe(async () => {
    const filter = { q: q.value, status: status.value, list: list.value };
    const filtered = !!(q.value.trim() || status.value || list.value);
    const { count } = await api('POST', '/subscribers/bulk', { filter, all: true, dryRun: true });
    const action = h('select', {}, [['addToList', 'הוספה לרשימה'], ['removeFromList', 'הסרה מרשימה'], ['setStatus', 'שינוי מצב'], ...(isAdmin() ? [['delete', 'מחיקה לצמיתות']] : [])].map(([v, tx]) => h('option', { value: v }, tx)));
    const target = h('select', {}, state.lists.map((l) => h('option', { value: l.id }, l.name)));
    const st = h('select', {}, Object.entries(SUB_STATUS).map(([k, v]) => h('option', { value: k }, v[0])));
    const targetRow = field('רשימה', target);
    const stRow = field('מצב חדש', st);
    const sync = () => { targetRow.style.display = ['addToList', 'removeFromList'].includes(action.value) ? '' : 'none'; stRow.style.display = action.value === 'setStatus' ? '' : 'none'; };
    action.onchange = sync; sync();
    dialog('פעולה מרוכזת', h('div', {},
      h('p', {}, `הפעולה תחול על ${fmt(count)} נמענים`, filtered ? ' שמתאימים לסינון הנוכחי.' : '. לא נבחר סינון, כלומר על כל הנמענים במערכת.'),
      field('פעולה', action), targetRow, stRow), (close) => [h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', disabled: !count, onclick: safe(async () => {
        let confirm = '';
        if (action.value === 'delete') {
          const headers = await confirmDelete(`למחוק ${fmt(count)} נמענים?`);
          if (!headers) return;
          confirm = CONFIRM_DELETE;
        } else if (!window.confirm(`לבצע את הפעולה על ${fmt(count)} נמענים?`)) return;
        const r = await api('POST', '/subscribers/bulk', { filter, all: !filtered, action: action.value, listId: Number(target.value), status: st.value, confirm });
        toast(`הפעולה בוצעה על ${fmt(r.count)} נמענים`);
        close(); await loadLists(); load();
      }) }, 'ביצוע')]);
  });
  const reset = () => { page = 1; load(); };
  let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(reset, 300); };
  status.onchange = reset; list.onchange = reset;
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'נמענים'),
      can('subscribers.edit') ? h('button', { onclick: bulk }, 'פעולה על כל התוצאות') : null,
      isAdmin() ? h('button', { onclick: domainFixes }, 'תיקון דומיינים שגויים') : null,
      isAdmin() ? h('button', { onclick: cleanup }, 'ניקוי כתובות פגומות') : null,
      can('subscribers.export') ? h('button', { onclick: () => { window.location = '/api/export?' + new URLSearchParams({ status: status.value, list: list.value }); } }, 'ייצוא ל-CSV') : null,
      can('subscribers.edit') ? h('button', { class: 'primary', onclick: () => edit(null) }, 'נמען חדש') : null),
    h('div', { class: 'row', style: 'margin-bottom:12px' }, h('div', { class: 'grow' }, q), h('div', {}, status), h('div', {}, list)),
    table,
  ]);
  load();
}

// ---------- רשימות ----------
async function listsPage() {
  await loadLists();
  const edit = (l) => {
    const name = text(l?.name || '');
    const desc = text(l?.description || '');
    dialog(l ? 'עריכת רשימה' : 'רשימה חדשה', h('div', {}, field('שם הרשימה', name), field('תיאור', desc)), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', onclick: safe(async () => {
        await api(l ? 'PUT' : 'POST', l ? `/lists/${l.id}` : '/lists', { name: name.value, description: desc.value, color: l?.color });
        close(); route();
      }) }, 'שמירה')]);
  };
  shell([
    h('div', { class: 'bar' }, h('h1', {}, 'רשימות תפוצה'), h('button', { class: 'primary', onclick: () => edit(null) }, 'רשימה חדשה')),
    state.lists.length ? h('div', { class: 'scroll' }, h('table', { class: 'data' },
      h('tr', {}, ['שם', 'תיאור', 'פעילים', 'סך הכול', ''].map((t) => h('th', {}, t))),
      state.lists.map((l) => h('tr', {},
        h('td', {}, h('b', {}, l.name)), h('td', { class: 'muted' }, l.description), h('td', { class: 'num' }, fmt(l.active)), h('td', { class: 'num' }, fmt(l.total)),
        h('td', {}, h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => edit(l) }, 'עריכה'),
          isAdmin() ? h('button', { class: 'small danger', onclick: safe(async () => {
            const headers = await confirmDelete(`למחוק את הרשימה "${l.name}"? הנמענים עצמם לא יימחקו.`);
            if (!headers) return;
            await api('DELETE', `/lists/${l.id}`, undefined, { headers }); route();
          }) }, 'מחיקה') : null)))))) : h('p', { class: 'muted' }, 'עדיין אין רשימות. צור רשימה ואז ייבא אליה נמענים.'),
  ]);
}

// ---------- ייבוא ----------
async function importPage() {
  await loadLists();
  const area = h('textarea', { class: 'ltr', placeholder: 'email,name\nname@example.com,ישראל ישראלי' });
  let fileText = null;
  const fileInfo = h('span', { class: 'muted' });
  const file = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain', onchange: async () => {
    const f = file.files[0];
    if (!f) return;
    fileText = await f.text();
    fileInfo.textContent = `${f.name}, ${fmt(fileText.split('\n').length)} שורות`;
  } });
  const lists = listChecks();
  const status = h('select', {}, h('option', { value: 'active' }, 'נמענים פעילים'), h('option', { value: 'unsubscribed' }, 'רשימת הסרה (לא יקבלו מיילים לעולם)'));
  const source = text('', { placeholder: 'למשל: ייצוא מהמערכת הישנה, נובמבר 2026' });
  const result = h('div');
  const go = h('button', { class: 'primary', onclick: safe(async () => {
    go.disabled = true;
    try {
      const r = await api('POST', '/import', { text: fileText ?? area.value, listIds: lists.values(), status: status.value, source: source.value });
      result.replaceChildren(h('div', { class: 'notice good' }, `נוספו ${fmt(r.added)} נמענים חדשים. ${fmt(r.existing)} כבר היו במערכת. ${fmt(r.invalid)} שורות לא תקינות דולגו.`));
      await loadLists();
    } finally { go.disabled = false; }
  }) }, 'ייבוא');
  // ייבוא כתובות להסרה
  const rmArea = h('textarea', { class: 'ltr', placeholder: 'name@example.com\nother@example.com' });
  let rmText = null; const rmInfo = h('span', { class: 'muted' });
  const rmFile = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain', onchange: async () => { const f = rmFile.files[0]; if (!f) return; rmText = await f.text(); rmInfo.textContent = `${f.name}, ${fmt(rmText.split('\n').length)} שורות`; } });
  const rmMode = h('select', {}, h('option', { value: 'deactivate' }, 'להפוך ללא פעילים בכל המערכת (לא יקבלו שום גליון)'), h('option', { value: 'lists' }, 'להוציא רק מהרשימות שאסמן (נשארים פעילים בשאר)'));
  const rmLists = listChecks(); const rmListsBox = h('div', { style: 'display:none' }, h('label', {}, 'להוציא מהרשימות'), rmLists);
  const rmMissing = h('input', { type: 'checkbox' }); const rmMissingBox = h('label', { class: 'check' }, rmMissing, 'כתובות שלא קיימות במערכת: לשמור אותן כחסומות מראש, כך שגם ייבוא עתידי לא יפעיל אותן');
  rmMode.onchange = () => { const lists = rmMode.value === 'lists'; rmListsBox.style.display = lists ? '' : 'none'; rmMissingBox.style.display = lists ? 'none' : ''; };
  const rmResult = h('div');
  const rmGo = h('button', { class: 'danger', onclick: safe(async () => {
    const textIn = rmText ?? rmArea.value;
    if (!String(textIn).trim()) { toast('קודם מעלים קובץ או מדביקים כתובות', true); return; }
    if (!window.confirm(rmMode.value === 'lists' ? 'להוציא את הכתובות מהרשימות שסומנו?' : 'להפוך את הכתובות שבקובץ ללא פעילות? הן לא יקבלו יותר גליונות. אפשר להחזיר נמען לפעיל ידנית במסך הנמענים.')) return;
    rmGo.disabled = true;
    try {
      const r = await api('POST', '/import/remove', { text: textIn, mode: rmMode.value, listIds: rmLists.values(), addMissing: rmMissing.checked });
      const lines = r.mode === 'lists'
        ? [`${fmt(r.found)} כתובות נמצאו במערכת, והוסרו ${fmt(r.fromLists)} שיוכים לרשימות.`]
        : [`${fmt(r.changed)} נמענים הפכו ללא פעילים.`, `${fmt(r.already)} כבר היו לא פעילים (הוסרו, קפצו או חסומים).`];
      lines.push(`${fmt(r.notFound)} כתובות לא נמצאו במערכת` + (r.added ? `, ו-${fmt(r.added)} מהן נשמרו כחסומות מראש.` : '.'), `${fmt(r.invalid)} שורות לא תקינות דולגו.`);
      rmResult.replaceChildren(h('div', { class: 'notice good' }, lines.map((l) => h('div', {}, l))),
        r.missing.length ? h('p', { class: 'muted small-note ltr' }, 'לא נמצאו: ' + r.missing.join(' · ') + (r.notFound > r.missing.length ? ' …' : '')) : null);
      await loadLists();
    } finally { rmGo.disabled = false; }
  }) }, 'ביצוע ההסרה');
  // ביטול הסרה לפי קובץ: קודם תצוגה מקדימה של פעולות ההסרה המרוכזות, ואז ביטול של מה שסומן
  const rmUndo = h('button', { onclick: safe(async () => {
    const textIn = rmText ?? rmArea.value;
    if (!String(textIn).trim()) { toast('קודם מעלים את הקובץ או מדביקים את הכתובות שרוצים להחזיר לפעילים', true); return; }
    const d = await api('POST', '/import/restore', { text: textIn });
    const weekAgo = Date.now() / 1000 - 7 * 86400;
    const rows = d.batches.map((b) => ({ ...b, check: h('input', { type: 'checkbox', checked: b.at >= weekAgo }) }));
    dialog('ביטול הסרה לפי קובץ', h('div', { style: 'min-width:min(600px,88vw)' },
      h('p', { class: 'muted' }, `בקובץ ${fmt(d.total)} כתובות, ו-${fmt(d.removed)} מהן במצב "הוסר". כאן מופיעות פעולות ההסרה המרוכזות שסימנו אותן. מסמנים איזו פעולה לבטל, והנמענים שלה חוזרים להיות פעילים.`),
      rows.length ? h('table', { class: 'data' }, h('tr', {}, ['לבטל', 'מועד פעולת ההסרה', 'נמענים'].map((t) => h('th', {}, t))),
        rows.map((r) => h('tr', {}, h('td', {}, r.check), h('td', {}, r.at ? date(r.at) : 'ללא תאריך'), h('td', { class: 'num' }, fmt(r.n))))) : h('p', { class: 'notice' }, 'לא נמצאה פעולת הסרה מרוכזת לכתובות שבקובץ.'),
      d.self ? h('p', { class: 'muted small-note' }, `${fmt(d.self)} נמענים הסירו את עצמם דרך קישור ההסרה בגליון. הם לא יוחזרו.`) : null,
      d.single ? h('p', { class: 'muted small-note' }, `${fmt(d.single)} נמענים הוסרו אחד-אחד ולא בפעולה מרוכזת. גם הם לא יוחזרו.`) : null), (close) => [
      h('button', { onclick: close }, 'ביטול'),
      h('button', { class: 'primary', disabled: !rows.length, onclick: safe(async () => {
        const stamps = rows.filter((r) => r.check.checked).map((r) => r.at);
        if (!stamps.length) { toast('לא סומנה פעולה לביטול', true); return; }
        const n = rows.filter((r) => r.check.checked).reduce((s, r) => s + r.n, 0);
        if (!window.confirm(`להחזיר ${fmt(n)} נמענים למצב פעיל? הם יחזרו לקבל גליונות.`)) return;
        const r = await api('POST', '/import/restore', { text: textIn, stamps });
        close(); rmResult.replaceChildren(h('div', { class: 'notice good' }, `${fmt(r.restored)} נמענים חזרו להיות פעילים.` + (r.requeued ? ` ${fmt(r.requeued)} מהם חזרו לתור של הגליון שבשליחה.` : '')));
        await loadLists();
      }) }, 'החזרה לפעילים')]);
  }) }, 'ביטול הסרה לפי קובץ');
  shell([
    h('h1', {}, 'ייבוא נמענים'),
    h('div', { class: 'card' },
      h('p', { class: 'muted' }, 'אפשר להעלות קובץ CSV (עם עמודות email ו-name, מופרדות בפסיק או בנקודה-פסיק) או להדביק רשימת כתובות, אחת בכל שורה. נמען שהוסר או נחסם בעבר לא יחזור להיות פעיל בייבוא.'),
      field('קובץ', h('div', { class: 'row' }, file, fileInfo)), field('או הדבקה ישירה', area),
      field('לייבא בתור', status), field('מקור הרשימה (נשמר כתיעוד להסכמה)', source),
      h('label', {}, 'לצרף לרשימות'), lists,
      h('div', { style: 'margin-top:16px' }, go)),
    result,
    can('subscribers.edit') ? h('div', { class: 'card' }, h('h2', {}, 'ייבוא כתובות להסרה'),
      h('p', { class: 'muted' }, 'מעלים קובץ או מדביקים רשימת כתובות, אחת בכל שורה. הנמענים האלה יהפכו ללא פעילים ולא יקבלו עוד גליונות. הם לא נמחקים: ההיסטוריה שלהם נשמרת, ואפשר להחזיר נמען לפעיל במסך הנמענים.'),
      field('קובץ', h('div', { class: 'row' }, rmFile, rmInfo)), field('או הדבקה ישירה', rmArea),
      field('מה לעשות עם הכתובות', rmMode), rmListsBox, rmMissingBox,
      h('div', { class: 'row', style: 'margin-top:16px;gap:10px;flex-wrap:wrap' }, rmGo, rmUndo),
      h('p', { class: 'muted small-note' }, 'הסרת בטעות? מעלים שוב את אותו קובץ ולוחצים "ביטול הסרה לפי קובץ". מי שהסיר את עצמו דרך קישור ההסרה לא יוחזר.')) : null,
    rmResult,
  ]);
}

// ---------- הגדרות ----------
async function settingsPage() {
  const [s] = await Promise.all([api('GET', '/settings'), loadLists()]);
  const f = {};
  const inp = (key, attrs = {}) => { f[key] = h('input', { type: 'text', value: s[key] ?? '', ...attrs }); return f[key]; };
  f.smtpSecure = h('select', {}, [['none', 'ללא הצפנה (שרת מקומי)'], ['starttls', 'STARTTLS (פורט 587)'], ['tls', 'TLS (פורט 465)']].map(([v, t]) => h('option', { value: v, selected: s.smtpSecure === v }, t)));
  f.formListId = h('select', {}, h('option', { value: '' }, 'ללא'), state.lists.map((l) => h('option', { value: l.id, selected: String(s.formListId) === String(l.id) }, l.name)));
  const cur = h('input', { type: 'password', autocomplete: 'current-password' });
  const next = h('input', { type: 'password', autocomplete: 'new-password' });
  shell([
    h('h1', {}, 'הגדרות'),
    h('div', { class: 'card' }, h('h2', {}, 'האתר והשולח'),
      field('כתובת האתר הציבורית (משמשת לקישורי מעקב, הסרה ותמונות)', inp('baseUrl', { class: 'ltr', placeholder: 'https://diur.example.org' })),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('שם השולח', inp('fromName'))), h('div', { class: 'grow' }, field('כתובת השולח', inp('fromEmail', { class: 'ltr' }))), h('div', { class: 'grow' }, field('כתובת לתשובה', inp('replyTo', { class: 'ltr' })))),
      field('כתובת לקפיצות (Return-Path). המערכת מוסיפה לה מזהה נמען אחרי סימן +', inp('bounceAddress', { class: 'ltr', placeholder: 'bounce@example.org' })),
      field('כתובת פיזית של העסק (מופיעה בתחתית אוטומטית)', inp('companyAddress')),
      ),
    h('div', { class: 'card' }, h('h2', {}, 'כתובות לשליחת בדיקה'),
      h('p', { class: 'muted' }, 'עד עשר כתובות קבועות, שורה לכל כתובת. בחלון "שליחת בדיקה" הן מופיעות עם תיבות סימון. משתמש שמורשה לערוך גליונות אבל לא לשלוח יכול לשלוח בדיקה רק לכתובות האלה.'),
      (f.testRecipients = h('textarea', { class: 'ltr', value: s.testRecipients || '', style: 'min-height:90px', placeholder: 'office@nekuda.org.il\nname@gmail.com' }))),
    (() => {
      let ranges = [];
      try { ranges = JSON.parse(s.pauseRanges || '[]'); } catch { ranges = []; }
      f.pauseRanges = { get value() { return ranges.filter((r) => r.from && r.to); } };
      const shabbat = h('input', { type: 'checkbox', checked: s.pauseShabbat === '1' });
      f.pauseShabbat = { get value() { return shabbat.checked ? '1' : '0'; } };
      const listBox = h('div');
      const draw = () => listBox.replaceChildren(...[...ranges.map((r, i) => h('div', { class: 'row', style: 'margin-bottom:6px' },
        h('div', {}, field('מתאריך ושעה', h('input', { type: 'datetime-local', value: r.from || '', onchange: (e) => { r.from = e.target.value; } }))),
        h('div', {}, field('עד תאריך ושעה', h('input', { type: 'datetime-local', value: r.to || '', onchange: (e) => { r.to = e.target.value; } }))),
        h('div', { class: 'grow' }, field('הערה (לא חובה)', h('input', { type: 'text', value: r.note || '', placeholder: 'למשל: חג הפסח', oninput: (e) => { r.note = e.target.value; } }))),
        h('div', {}, field('\u00a0', h('button', { type: 'button', class: 'small danger', onclick: () => { ranges.splice(i, 1); draw(); } }, 'הסרה'))))),
      ranges.length ? null : h('p', { class: 'muted' }, 'לא הוגדרו הפסקות נוספות.')].filter(Boolean));
      draw();
      return h('div', { class: 'card' }, h('h2', {}, 'הפסקות שליחה'),
        h('p', { class: 'muted' }, 'בזמן הפסקה הגליונות נשארים בתור ושום הודעה לא יוצאת. בסיום ההפסקה השליחה ממשיכה לבד, לפי התקרה היומית. כל השעות לפי שעון ישראל.'),
        h('label', { class: 'inline-check' }, shabbat, h('b', {}, 'הפסקת שבת:'), '\u00a0מיום שישי ב-12:00 עד מוצאי שבת בחצות'),
        h('h3', { style: 'margin-top:14px' }, 'הפסקות נוספות לפי תאריכים'), listBox,
        h('button', { type: 'button', class: 'small', onclick: () => { ranges.push({ from: '', to: '', note: '' }); draw(); } }, '+ הוספת הפסקה'),
        h('p', { class: 'muted small-note' }, 'ההפסקות נשמרות בלחיצה על "שמירת הגדרות". הפסקה שהתאריכים שלה לא מלאים, או שסופה לפני תחילתה, לא נשמרת.'));
    })(),
    isAdmin() ? (() => {
      const box = h('div', {}, 'בודק אם יש גרסה חדשה…');
      const load = safe(async () => {
        const u = await api('GET', '/system/update');
        if (!u.supported) { box.replaceChildren(h('p', { class: 'muted' }, u.reason)); return; }
        const typed = h('input', { type: 'text', autocomplete: 'off', placeholder: 'מאושר לעדכון', style: 'max-width:200px' });
        const go = h('button', { type: 'button', class: 'primary', disabled: true, onclick: async () => {
          go.disabled = true; go.textContent = 'מעדכן…';
          try {
            const r = await api('POST', '/system/update', {}, { headers: { 'X-Confirm-Update': encodeURIComponent(typed.value.trim()) } });
            if (!r.restarting) { toast('המערכת כבר מעודכנת'); load(); return; }
            box.replaceChildren(h('p', { class: 'notice' }, `הגרסה עודכנה מ-${r.from} ל-${r.to}. המערכת מופעלת מחדש, והדף ייטען לבד בעוד רגע.`));
            // מחכים שהשרת יעלה בגרסה החדשה, ואז טוענים את הדף מחדש
            for (let i = 0; i < 40; i++) {
              await new Promise((ok) => setTimeout(ok, 1500));
              try { const m = await fetch('/api/meta', { cache: 'no-store' }).then((x) => x.json()); if (m.version === r.to) { location.reload(); return; } } catch { /* השרת עוד לא עלה */ }
            }
            box.append(h('p', { class: 'notice bad' }, 'השרת לא חזר בזמן הצפוי. כדאי לרענן את הדף בעוד דקה, ואם האתר לא עולה, לבדוק את השירות בשרת.'));
          } catch (e) { toast(e.message, true); go.disabled = false; go.textContent = 'עדכון עכשיו'; }
        } }, 'עדכון עכשיו');
        typed.oninput = () => { go.disabled = typed.value.trim() !== 'מאושר לעדכון'; };
        box.replaceChildren(
          h('p', {}, `הגרסה המותקנת: ${u.current}. `, u.error ? u.error : u.behind ? h('b', {}, `במאגר מחכה גרסה ${u.available || 'חדשה'} (${u.behind} עדכונים).`) : 'זו הגרסה העדכנית שבמאגר.'),
          u.dirty ? h('p', { class: 'notice' }, 'יש בשרת קבצים ששונו ידנית. אם העדכון יתנגש בהם, הוא ייעצר בלי לשנות דבר.') : null,
          u.behind ? h('div', { class: 'row' }, h('div', {}, field('כדי לאשר, יש להקליד: מאושר לעדכון', typed)), h('div', {}, field('\u00a0', go))) : h('button', { type: 'button', class: 'small', onclick: load }, 'בדיקה שוב'));
      });
      load();
      return h('div', { class: 'card' }, h('h2', {}, 'עדכון המערכת'),
        h('p', { class: 'muted' }, 'מושך את הגרסה החדשה מהמאגר בגיטהאב ומפעיל את המערכת מחדש. ההפעלה לוקחת כמה שניות. גליון שבאמצע שליחה ממשיך מאותה נקודה, והנתונים לא נפגעים. לפני עדכון כדאי ליצור גיבוי.'),
        box);
    })() : null,
    isAdmin() ? (() => {
      const box = h('div', {}, 'טוען…');
      const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.ceil(n / 1024) + 'KB');
      const load = safe(async () => {
        const rows = await api('GET', '/backups');
        box.replaceChildren(rows.length ? h('table', { class: 'data' }, h('tr', {}, ['גיבוי', 'נוצר', 'גודל', ''].map((t) => h('th', {}, t))),
          rows.map((b) => h('tr', {}, h('td', { class: 'ltr' }, b.name), h('td', { class: 'num' }, date(b.at)), h('td', { class: 'num' }, size(b.size)),
            h('td', {}, h('a', { class: 'btn small', href: `/api/backups/${b.name}` }, 'הורדה למחשב'))))) : h('p', { class: 'muted' }, 'עדיין אין גיבויים. הגיבוי היומי הראשון ייווצר הלילה, ואפשר ליצור אחד עכשיו.'));
      });
      load();
      return h('div', { class: 'card' }, h('h2', {}, 'גיבויים'),
        h('p', { class: 'muted' }, 'פעם ביממה, אחרי 02:00, נוצר גיבוי מלא: כל הנמענים, הרשימות, הגליונות, הנתונים, ההגדרות, התמונות והקבצים המצורפים. נשמרים שבעת הגיבויים האחרונים. הגיבויים שמורים על אותו שרת, ולכן כדאי להוריד עותק למחשב מדי פעם.'),
        box,
        h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { type: 'button', onclick: async (e) => { e.target.disabled = true; try { await api('POST', '/backups', {}); toast('הגיבוי נוצר'); await load(); } catch (err) { toast(err.message, true); } finally { e.target.disabled = false; } } }, 'יצירת גיבוי עכשיו')),
        h('p', { class: 'muted small-note' }, 'קובץ הגיבוי כולל את כל פרטי הנמענים וגם את המפתחות והסיסמאות המוצפנות של המערכת. יש לשמור אותו במקום בטוח ולא לשלוח אותו במייל.'));
    })() : null,
    (() => {
      const key = h('input', { type: 'password', autocomplete: 'new-password', class: 'ltr', placeholder: s.hasAiKey ? 'מפתח שמור. להשאיר ריק כדי לא לשנות' : 'מפתח מ-Google AI Studio' });
      // שדה חופשי עם הצעות: אפשר לבחור מנוע מהרשימה שחזרה מ-Google, או להקליד שם מנוע ידנית
      const options = h('datalist', { id: 'ai-models' });
      const model = h('input', { type: 'text', class: 'ltr', value: s.aiModel || '', placeholder: 'ריק = בחירה אוטומטית (מומלץ)', autocomplete: 'off' });
      model.setAttribute('list', 'ai-models');
      f.aiKey = key; f.aiModel = model;
      const status = h('div', { class: 'ai-status' }, s.hasAiKey ? 'יש מפתח שמור. לחיצה על "בדיקת המפתח" בודקת שהוא עובד.' : 'עדיין לא הוזן מפתח.');
      const test = h('button', { type: 'button', onclick: async () => {
        test.disabled = true; status.className = 'ai-status'; status.textContent = 'בודק את המפתח מול Google…';
        try {
          const r = await api('POST', '/ai/test', { key: key.value, model: model.value });
          options.replaceChildren(...r.models.map((m) => h('option', { value: m.id }, m.name === m.id ? '' : m.name)));
          model.placeholder = r.auto ? `ריק = בחירה אוטומטית (כרגע: ${r.auto})` : 'ריק = בחירה אוטומטית (מומלץ)';
          status.className = 'ai-status ' + (r.ok ? 'good' : 'bad');
          status.replaceChildren(...[h('b', {}, r.ok ? '✔ המפתח תקין והעוזר עובד' : r.models.length ? '✖ המפתח מזוהה, אבל בקשת הניסיון נכשלה' : '✖ המפתח לא עובד'), h('br'),
            r.vertex ? 'זוהה מפתח של Vertex AI (Agent Platform). המערכת פונה איתו לכתובת של Vertex במקום לזו של AI Studio. '
              : r.models.length && !r.listError ? `נמצאו ${r.models.length} מנועים זמינים למפתח (${r.models.filter((m) => m.family === 'gemini').length} Gemini, ${r.models.filter((m) => m.family === 'gemma').length} Gemma). ` : '',
            r.ok ? `המנוע שנבדק: ${r.used}. התשובה חזרה תוך ${(r.ms / 1000).toFixed(1)} שניות.` : (r.error || ''),
            r.format ? h('div', { class: 'muted' }, r.format + (r.cleaned ? '. הוסרו מהמפתח רווחים או תווים נסתרים שנדבקו בהעתקה.' : '')) : null,
            r.vertex ? h('div', { class: 'muted' }, 'במפתח מסוג זה Google לא מחזיר רשימת מנועים. המערכת מצאה לבד מנוע שעובד, ואפשר גם להקליד שם מנוע אחר בשדה "מנוע".') : null,
            r.listError ? h('div', { class: 'muted' }, 'המפתח נדחה גם בכתובת של AI Studio וגם בכתובת של Vertex AI.') : null,
            !r.ok && r.vertexError ? h('div', { class: 'ltr muted', style: 'font-size:12px' }, 'התשובה מ-Vertex AI: ' + r.vertexError) : null,
            !r.ok && (r.detail || r.listError) ? h('div', { class: 'ltr muted', style: 'margin-top:6px;font-size:12px' }, 'התשובה מ-Google: ' + (r.detail || r.listError)) : null,
            r.ok && key.value ? h('div', {}, 'לא לשכוח ללחוץ "שמירת הגדרות" כדי לשמור את המפתח.') : null].filter(Boolean));
        } catch (e) { status.className = 'ai-status bad'; status.textContent = '✖ ' + e.message; } finally { test.disabled = false; }
      } }, 'בדיקת המפתח');
      return h('div', { class: 'card' }, h('h2', {}, 'עוזר AI (Google AI Studio)'),
        h('p', { class: 'muted' }, 'המפתח נוצר בחינם ב-aistudio.google.com, בלחיצה על "Get API key". מתקבלים מפתחות בפורמט הישן (AIza) ובפורמט החדש (AQ.), וגם מפתחות של Vertex AI (Agent Platform) מ-Google Cloud. המערכת מזהה לבד את סוג המפתח ואילו מנועים הוא מאפשר (Gemini לכל סוגיו וגם Gemma), ובוחרת את המתאים. אפשר גם לבחור מנוע מסוים אחרי בדיקת המפתח. השימוש מחויב לפי התנאים של Google לחשבון שלך.'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, field('מפתח API', key)), h('div', { class: 'grow' }, field('מנוע (אפשר לבחור מהרשימה או להקליד שם)', model)), h('div', {}, field('\u00a0', test))), options,
        status);
    })(),
    h('div', { class: 'card' }, h('h2', {}, 'שדות מותאמים לנמען'),
      h('p', { class: 'muted' }, 'שורה לכל שדה, בצורה מפתח:כותרת. המפתח באנגלית קטנה בלי רווחים. למשל city:עיר. בגליון כותבים {{city}} והמערכת מחליפה אותו בערך של כל נמען. את הערכים ממלאים בחלון עריכת הנמען. השינוי ייראה במסכים אחרי רענון הדף.'),
      (f.customFields = h('textarea', { class: 'ltr-mixed', value: s.customFields || '', style: 'min-height:70px', placeholder: 'city:עיר\ncompany:חברה' }))),
    h('div', { class: 'card' }, h('h2', {}, 'דף ההרשמה הציבורי'),
      h('p', { class: 'muted' }, 'הדף נמצא בכתובת ', h('a', { href: '/subscribe', target: '_blank' }, '/subscribe'), '. אחרי שמירה אפשר לפתוח אותו ולראות את השינוי.'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('כותרת', inp('formTitle'))), h('div', { class: 'grow' }, field('טקסט הכפתור', inp('formButton'))),
        h('div', {}, field('צבע הכפתור', colorCode(inp('formColor', { type: 'color' }))))),
      field('טקסט פתיחה (לא חובה)', (f.formIntro = h('textarea', { value: s.formIntro || '', style: 'min-height:70px' }))),
      field('הודעה אחרי הרשמה', inp('formSuccess')),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('כתובת תמונת לוגו (לא חובה)', inp('formLogo', { class: 'ltr', placeholder: 'https://…' }))),
        h('div', {}, field('העלאת לוגו', h('input', { type: 'file', accept: 'image/*', onchange: safe(async (e) => {
          const file = e.target.files[0]; if (!file) return;
          const r = await api('POST', '/upload', file, { raw: true, headers: { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' } });
          f.formLogo.value = r.url; toast('הלוגו הועלה. יש לשמור את ההגדרות.');
        }) })))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('הנרשמים מצורפים לרשימה', f.formListId)),
        h('div', { class: 'grow' }, field('שדה שם', (f.formAskName = h('select', {}, h('option', { value: '1', selected: s.formAskName !== '0' }, 'לבקש שם'), h('option', { value: '0', selected: s.formAskName === '0' }, 'מייל בלבד')))))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('אישור הרשמה במייל (double opt-in)', (f.formDoubleOptIn = h('select', {}, h('option', { value: '0', selected: s.formDoubleOptIn !== '1' }, 'כבוי: הנרשם פעיל מיד'), h('option', { value: '1', selected: s.formDoubleOptIn === '1' }, 'פעיל: הנרשם מקבל מייל ומאשר בלחיצה'))))),
        h('div', { class: 'grow' }, field('נושא מייל האישור', inp('confirmSubject')))),
      field('טקסט מייל האישור', (f.confirmText = h('textarea', { value: s.confirmText || '', style: 'min-height:70px' }))),
      field('הודעה באתר אחרי שליחת מייל האישור', inp('formPending')),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('ארכיון גליונות ציבורי (/archive)', (f.archiveEnabled = h('select', {}, h('option', { value: '0', selected: s.archiveEnabled !== '1' }, 'כבוי'), h('option', { value: '1', selected: s.archiveEnabled === '1' }, 'פעיל: מוצגים גליונות שסומנו במסך הנתונים'))))),
        h('div', { class: 'grow' }, field('כותרת הארכיון', inp('archiveTitle')))),
      field('מדיניות פרטיות (מוצגת בכתובת /privacy). ריק = הנוסח המובנה. שורה ריקה מפרידה בין פסקאות, ושורה ראשונה בפסקה היא כותרת', (f.privacyText = h('textarea', { value: s.privacyText || '', style: 'min-height:90px' }))),
      h('p', { class: 'muted small-note' }, h('a', { href: '/privacy', target: '_blank' }, 'צפייה בדף מדיניות הפרטיות')),
      h('label', {}, 'קוד להטמעת הטופס באתר אחר'),
      h('pre', { class: 'code' }, `<form action="${s.baseUrl}/subscribe" method="post">\n  <input name="name" placeholder="שם">\n  <input name="email" type="email" placeholder="כתובת מייל" required>\n  <input name="website" style="display:none" tabindex="-1" autocomplete="off">\n  <button type="submit">הרשמה</button>\n</form>`)),
    h('div', { class: 'card' }, h('h2', {}, 'כניסה עם Google'),
      h('p', { class: 'muted' }, 'יוצרים ב-Google Cloud Console מזהה מסוג "OAuth client ID" לאפליקציית רשת, ומוסיפים בו את כתובת ההפניה: ', h('span', { class: 'ltr' }, `${s.baseUrl}/auth/google/callback`),
        '. רק משתמשים שהוגדרו במסך "משתמשים" עם כתובת ה-Google שלהם יוכלו להיכנס.'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Client ID', inp('googleClientId', { class: 'ltr', autocomplete: 'off' }))),
        h('div', { class: 'grow' }, field(s.hasGoogleSecret ? 'Client Secret (שמור. להשאיר ריק כדי לא לשנות)' : 'Client Secret', inp('googleClientSecret', { type: 'password', autocomplete: 'new-password' }))))),
    h('div', { class: 'card' }, h('h2', {}, 'שרת הדואר'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('שרת SMTP', inp('smtpHost', { class: 'ltr' }))), h('div', {}, field('פורט', inp('smtpPort', { class: 'ltr', style: 'width:90px' }))), h('div', { class: 'grow' }, field('הצפנה', f.smtpSecure))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('משתמש (ריק לשרת מקומי)', inp('smtpUser', { class: 'ltr', autocomplete: 'off' }))),
        h('div', { class: 'grow' }, field(s.hasSmtpPass ? 'סיסמה (שמורה. להשאיר ריק כדי לא לשנות)' : 'סיסמה', inp('smtpPass', { type: 'password', autocomplete: 'new-password' }))),
        h('div', { class: 'grow' }, field('שם המארח ב-EHLO', inp('ehloName', { class: 'ltr' })))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('קצב שליחה (הודעות בשנייה)', inp('sendPerSecond', { class: 'ltr' }))),
        h('div', { class: 'grow' }, field('תקרה יומית (0 = ללא). שימושי לחימום כתובת IP חדשה', inp('dailyLimit', { class: 'ltr' }))))),
    h('button', { class: 'primary', onclick: safe(async () => {
      const body = {};
      for (const [k, el] of Object.entries(f)) body[k] = el.value;
      await api('PUT', '/settings', body);
      state.meta = await api('GET', '/meta');
      toast('ההגדרות נשמרו');
    }) }, 'שמירת הגדרות'),
    h('div', { class: 'card', style: 'margin-top:20px' }, h('h2', {}, 'החלפת סיסמה'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, field('סיסמה נוכחית', cur)), h('div', { class: 'grow' }, field('סיסמה חדשה (10 תווים לפחות)', next))),
      h('div', { style: 'margin-top:12px' }, h('button', { onclick: safe(async () => { await api('POST', '/password', { current: cur.value, password: next.value }); cur.value = next.value = ''; toast('הסיסמה הוחלפה'); }) }, 'החלפה'))),
  ]);
}

// ---------- ניתוב ----------
async function route() {
  try {
    if (!state.meta) state.meta = await api('GET', '/meta');
    if (!state.meta.user) return authPage();
    const hash = location.hash || '#/';
    const m = /^#\/(campaign|stats)\/(\d+)$/.exec(hash);
    if (m) return await (m[1] === 'campaign' ? campaignPage(m[2]) : statsPage(m[2]));
    const pages = { '#/': dashboardPage, '#/campaigns': campaignsPage, '#/queue': queuePage, '#/automations': automationsPage, '#/subscribers': subscribersPage, '#/bulk': bulkPage, '#/compare': comparePage, '#/lists': listsPage, '#/import': importPage, '#/settings': settingsPage, '#/users': usersPage };
    return await (pages[hash] || dashboardPage)();
  } catch (e) {
    toast(e.message, true);
    if (state.meta?.user && !app.querySelector('.shell')) shell(h('div', { class: 'notice bad' }, e.message));
  }
}
window.addEventListener('hashchange', route);
route();
