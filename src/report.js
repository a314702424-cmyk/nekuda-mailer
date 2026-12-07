// דוח שליחה מלא לגליון: קובץ Excel עם גליון סיכום ופילוחים לפי תגובה, ספק דואר, קישור ויום.
import { buildXlsx } from './xlsx.js';
import { bounceKind } from './bounce.js';

const fmtTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const when = (t) => (t ? fmtTime.format(new Date(t * 1000)) : '');
const day = (t) => when(t).slice(0, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const domainOf = (email) => String(email || '').slice(String(email || '').lastIndexOf('@') + 1).toLowerCase();

const DELIVERY = { pending: 'ממתין בתור', sent: 'נשלח', bounced: 'קפץ', failed: 'נכשל', skipped: 'דולג' };
const SUB = { active: 'פעיל', pending: 'ממתין לאישור', unsubscribed: 'הוסר', bounced: 'קפץ', blocked: 'חסום' };
const KIND = { unknown: 'כתובת לא קיימת', microsoft: 'השרת חסום אצל Microsoft', block: 'נדחה בגלל חסימה או מדיניות של הספק', full: 'תיבה מלאה', other: 'סיבה אחרת' };
const kindLabel = (k) => (k.startsWith('list:') ? `רשימה שחורה: ${k.slice(5)}` : KIND[k] || k);
const isBlock = (k) => k === 'microsoft' || k === 'block' || k.startsWith('list:');
/** קבוצת ספק: מאחדת את הדומיינים הנפוצים של אותו ספק. */
const provider = (d) => (/^(gmail|googlemail)\.com$/.test(d) ? 'Gmail' : /^(hotmail|outlook|live|msn|windowslive)\./.test(d) ? 'Microsoft (Outlook, Hotmail, Live)' : /^(walla\.co\.il|walla\.com)$/.test(d) ? 'Walla' : /^yahoo\./.test(d) ? 'Yahoo' : /bezeqint\.net$/.test(d) ? 'Bezeq' : /^(netvision\.net\.il|012\.net\.il|013\.net|013net\.net|zahav\.net\.il|smile\.net\.il|barak\.net\.il)$/.test(d) ? 'ספקי אינטרנט ישראליים' : /^(icloud|me|mac)\.com$/.test(d) ? 'Apple iCloud' : 'אחר');

const HEAD = ['אימייל', 'שם', 'דומיין', 'ספק דואר', 'מצב המשלוח', 'נשלח בתאריך', 'פתח', 'פתיחה ראשונה', 'מספר פתיחות', 'לחץ', 'לחיצה ראשונה', 'מספר לחיצות', 'הסיר את עצמו', 'מועד ההסרה', 'דיווח כספאם', 'סוג הקפיצה', 'פירוט השגיאה', 'ניסיונות שליחה', 'גרסת נושא', 'מצב נוכחי ברשימה', 'תשובות בסקר'];
const WIDTHS = [32, 20, 22, 24, 14, 17, 7, 17, 12, 7, 17, 12, 12, 17, 12, 30, 60, 12, 10, 16, 50];

/** only: רשימת שמות גליונות להגבלת הדוח (למשל רק תוצאות הסקר). בלי הפרמטר מתקבל הדוח המלא. */
export function campaignReport(db, c, only = null) {
  const complaints = new Set(db.all("SELECT subscriber_id sid FROM bounces WHERE type='complaint' AND (campaign_id=? OR campaign_id IS NULL)", c.id).map((r) => r.sid));
  const raw = db.all(`SELECT s.id sid, s.email, s.name, s.status sub_status, d.status, d.tries, d.error, d.sent_at, d.opened_at, d.opens, d.clicked_at, d.clicks, d.unsubscribed_at, d.variant
    FROM deliveries d JOIN subscribers s ON s.id=d.subscriber_id WHERE d.campaign_id=? ORDER BY s.email`, c.id);
  // סקרים: השאלות והתשובות מתוך עיצוב הגליון, וההצבעות מהמסד
  let pollBlocks = [];
  try { pollBlocks = (JSON.parse(c.design || '{}').blocks || []).filter((b) => b && b.type === 'poll' && b.pid); } catch { pollBlocks = []; }
  const pollOf = new Map(pollBlocks.map((b, i) => [b.pid, { n: i + 1, question: String(b.question || '').trim() || `סקר ${i + 1}`, options: (b.options || []).map((o) => String(o)) }]));
  const votes = db.all('SELECT v.poll, v.subscriber_id sid, v.answer, v.created_at, s.email, s.name FROM poll_votes v JOIN subscribers s ON s.id=v.subscriber_id WHERE v.campaign_id=? ORDER BY v.poll, v.answer, s.email', c.id);
  const answerText = (v) => { const p = pollOf.get(v.poll); return p ? (p.options[v.answer] ?? `תשובה ${Number(v.answer) + 1}`) : `תשובה ${Number(v.answer) + 1}`; };
  const questionText = (v) => pollOf.get(v.poll)?.question || 'סקר שהוסר מהגליון';
  const votesBySub = new Map();
  for (const v of votes) { if (!votesBySub.has(v.sid)) votesBySub.set(v.sid, []); votesBySub.get(v.sid).push(`${questionText(v)}: ${answerText(v)}`); }
  const people = raw.map((r) => {
    const dom = domainOf(r.email); const kind = r.status === 'bounced' ? bounceKind(r.error) : '';
    return { ...r, dom, prov: provider(dom), kind, complained: complaints.has(r.sid) };
  });
  const line = (p) => [p.email, p.name || '', p.dom, p.prov, DELIVERY[p.status] || p.status, when(p.sent_at), p.opened_at ? 'כן' : 'לא', when(p.opened_at), Number(p.opens) || 0,
    p.clicked_at ? 'כן' : 'לא', when(p.clicked_at), Number(p.clicks) || 0, p.unsubscribed_at ? 'כן' : 'לא', when(p.unsubscribed_at), p.complained ? 'כן' : 'לא',
    p.kind ? kindLabel(p.kind) : '', p.error || '', Number(p.tries) || 0, p.variant || '', SUB[p.sub_status] || p.sub_status, (votesBySub.get(p.sid) || []).join(' | ')];
  const sheet = (name, filter) => ({ name, widths: WIDTHS, rows: function* rows() { yield HEAD; for (const p of people) if (filter(p)) yield line(p); } });

  const delivered = (p) => p.status === 'sent';
  const count = (f) => people.reduce((n, p) => n + (f(p) ? 1 : 0), 0);
  const total = people.length; const sent = count((p) => p.sent_at || p.status === 'bounced'); const ok = count(delivered);
  const opened = count((p) => p.opened_at); const clicked = count((p) => p.clicked_at); const unsub = count((p) => p.unsubscribed_at);
  const bounced = count((p) => p.status === 'bounced'); const blocked = count((p) => isBlock(p.kind)); const gone = count((p) => p.kind === 'unknown');

  const summary = [['נתון', 'כמות', 'אחוז'],
    ['נושא הגליון', c.subject || ''], ['מספר הגליון', c.id], ['מצב', c.status], ['תחילת השליחה', when(c.started_at)], ['סיום השליחה', when(c.finished_at)], ['הדוח הופק', when(Math.floor(Date.now() / 1000))], [],
    ['סך הנמענים בגליון', total], ['נשלחו (כולל מה שקפץ)', sent, pct(sent, total)], ['הגיעו ליעד (נשלחו ולא קפצו)', ok, pct(ok, sent)], ['ממתינים בתור', count((p) => p.status === 'pending'), pct(count((p) => p.status === 'pending'), total)], [],
    ['פתחו', opened, pct(opened, ok)], ['לא פתחו (מתוך מה שהגיע)', ok - count((p) => delivered(p) && p.opened_at), pct(ok - count((p) => delivered(p) && p.opened_at), ok)],
    ['לחצו על קישור', clicked, pct(clicked, ok)], ['לחצו מתוך הפותחים', clicked, pct(clicked, opened)], ['פתחו יותר מפעם אחת', count((p) => p.opens > 1), pct(count((p) => p.opens > 1), ok)], [],
    ['ענו על סקר', new Set(votes.map((v) => v.sid)).size, pct(new Set(votes.map((v) => v.sid)).size, ok)], [],
    ['הסירו את עצמם', unsub, pct(unsub, ok)], ['דיווחו כספאם', count((p) => p.complained), pct(count((p) => p.complained), ok)], [],
    ['קפצו בסך הכול', bounced, pct(bounced, sent)], ['מתוכם: כתובת לא קיימת', gone, pct(gone, sent)], ['מתוכם: השרת נחסם אצל הספק', blocked, pct(blocked, sent)],
    ['מתוכם: תיבה מלאה', count((p) => p.kind === 'full'), pct(count((p) => p.kind === 'full'), sent)], ['מתוכם: סיבה אחרת', count((p) => p.kind === 'other'), pct(count((p) => p.kind === 'other'), sent)],
    ['נכשלו בשליחה', count((p) => p.status === 'failed')], ['דולגו (הנמען כבר לא פעיל)', count((p) => p.status === 'skipped')]];

  // לפי ספק דואר ולפי דומיין
  const group = (keyOf) => {
    const m = new Map();
    for (const p of people) {
      const k = keyOf(p); let g = m.get(k); if (!g) { g = { k, total: 0, sent: 0, ok: 0, opened: 0, clicked: 0, unsub: 0, gone: 0, blocked: 0, otherB: 0, pending: 0 }; m.set(k, g); }
      g.total++; if (p.sent_at || p.status === 'bounced') g.sent++; if (delivered(p)) g.ok++; if (p.opened_at) g.opened++; if (p.clicked_at) g.clicked++; if (p.unsubscribed_at) g.unsub++;
      if (p.kind === 'unknown') g.gone++; else if (isBlock(p.kind)) g.blocked++; else if (p.kind) g.otherB++; if (p.status === 'pending') g.pending++;
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  };
  const groupHead = (first) => [first, 'נמענים', 'נשלחו', 'הגיעו', 'פתחו', 'אחוז פתיחה', 'לחצו', 'אחוז לחיצה', 'הסירו', 'כתובת לא קיימת', 'נחסמו אצל הספק', 'קפיצות אחרות', 'אחוז קפיצה', 'ממתינים'];
  const groupRow = (g) => [g.k, g.total, g.sent, g.ok, g.opened, pct(g.opened, g.ok), g.clicked, pct(g.clicked, g.ok), g.unsub, g.gone, g.blocked, g.otherB, pct(g.gone + g.blocked + g.otherB, g.sent), g.pending];
  const gw = [34, 10, 10, 10, 10, 12, 10, 12, 10, 16, 16, 14, 12, 10];

  // לפי יום
  const days = new Map();
  const bump = (t, key) => { if (!t) return; const d = day(t); if (!days.has(d)) days.set(d, { sent: 0, opened: 0, clicked: 0, unsub: 0 }); days.get(d)[key]++; };
  for (const p of people) { bump(p.sent_at, 'sent'); bump(p.opened_at, 'opened'); bump(p.clicked_at, 'clicked'); bump(p.unsubscribed_at, 'unsub'); }
  const dayRows = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, v]) => [d, v.sent, v.opened, v.clicked, v.unsub]);

  // קישורים, ומי לחץ על מה
  const links = db.all('SELECT l.id, l.url, l.clicks, (SELECT COUNT(*) FROM link_clicks lc WHERE lc.link_id=l.id) uniq FROM links l WHERE l.campaign_id=? ORDER BY l.clicks DESC', c.id);
  const clicks = db.all('SELECT s.email, s.name, l.url FROM link_clicks lc JOIN links l ON l.id=lc.link_id JOIN subscribers s ON s.id=lc.subscriber_id WHERE l.campaign_id=? ORDER BY l.id, s.email', c.id);
  // סיבות הקפיצה, מקובצות
  const reasons = new Map();
  for (const p of people) if (p.kind) { const k = kindLabel(p.kind) + ' | ' + p.prov; reasons.set(k, (reasons.get(k) || 0) + 1); }

  // תוצאות הסקר: לכל שאלה, כל התשובות (גם כאלה שאף אחד לא בחר), עם כמות ואחוז מהמצביעים
  const pollRows = [['שאלה', 'תשובה', 'הצבעות', 'אחוז מהמצביעים', 'אחוז ממי שקיבל']];
  for (const [pid, p] of pollOf) {
    const mine = votes.filter((v) => v.poll === pid); const voters = mine.length;
    p.options.forEach((o, i) => { const n = mine.filter((v) => Number(v.answer) === i).length; pollRows.push([p.question, o, n, pct(n, voters), pct(n, ok)]); });
    pollRows.push([p.question, 'סך המצביעים', voters, voters ? 100 : 0, pct(voters, ok)], []);
  }
  const orphan = votes.filter((v) => !pollOf.has(v.poll));
  if (orphan.length) pollRows.push(['סקר שהוסר מהגליון', 'סך המצביעים', orphan.length]);
  const voteRows = [['אימייל', 'שם', 'ספק דואר', 'שאלה', 'התשובה שנבחרה', 'מועד ההצבעה'], ...votes.map((v) => [v.email, v.name || '', provider(domainOf(v.email)), questionText(v), answerText(v), when(v.created_at)])];
  const votedIds = new Set(votes.map((v) => v.sid));

  const sheets = [
    { name: 'סיכום', rows: summary, widths: [38, 40, 10], bold: [0, 8, 13, 21, 24] },
    sheet('כל הנמענים', () => true),
    sheet('פתחו', (p) => p.opened_at),
    sheet('לא פתחו', (p) => delivered(p) && !p.opened_at),
    sheet('לחצו', (p) => p.clicked_at),
    sheet('פתחו ולא לחצו', (p) => p.opened_at && !p.clicked_at),
    sheet('פתחו כמה פעמים', (p) => p.opens > 1),
    sheet('הסירו את עצמם', (p) => p.unsubscribed_at),
    sheet('דיווחו כספאם', (p) => p.complained),
    sheet('קפצו - כתובת לא קיימת', (p) => p.kind === 'unknown'),
    sheet('נחסמו אצל הספק', (p) => isBlock(p.kind)),
    sheet('קפצו - סיבות אחרות', (p) => p.kind && p.kind !== 'unknown' && !isBlock(p.kind)),
    sheet('נכשלו או דולגו', (p) => p.status === 'failed' || p.status === 'skipped'),
    sheet('ממתינים בתור', (p) => p.status === 'pending'),
    { name: 'לפי ספק דואר', widths: gw, rows: [groupHead('ספק דואר'), ...group((p) => p.prov).map(groupRow)] },
    { name: 'לפי דומיין', widths: gw, rows: [groupHead('דומיין'), ...group((p) => p.dom).slice(0, 2000).map(groupRow)] },
    { name: 'סיבות הקפיצה', widths: [44, 34, 10], rows: [['סיבה', 'ספק דואר', 'כמות'], ...[...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => [...k.split(' | '), n])] },
    { name: 'לפי יום', widths: [14, 10, 16, 16, 12], rows: [['תאריך', 'נשלחו', 'פתיחות ראשונות', 'לחיצות ראשונות', 'הסרות'], ...dayRows] },
    { name: 'קישורים', widths: [80, 12, 16], rows: [['קישור', 'לחיצות', 'לוחצים ייחודיים'], ...links.map((l) => [l.url, Number(l.clicks) || 0, Number(l.uniq) || 0])] },
    { name: 'תוצאות הסקר', widths: [50, 40, 12, 18, 18], rows: pollRows },
    { name: 'מי ענה מה בסקר', widths: [32, 20, 24, 50, 40, 18], rows: voteRows },
    sheet('ענו על הסקר', (p) => votedIds.has(p.sid)),
    sheet('פתחו ולא ענו על הסקר', (p) => p.opened_at && !votedIds.has(p.sid)),
    { name: 'מי לחץ על מה', widths: [32, 20, 80], rows: [['אימייל', 'שם', 'קישור'], ...clicks.map((r) => [r.email, r.name || '', r.url])] },
  ];
  return buildXlsx(only ? sheets.filter((sh) => only.includes(sh.name)) : sheets);
}

/** דוח מצומצם: תוצאות הסקר ומי בחר בכל תשובה, בלי שאר נתוני השליחה. */
export const pollReport = (db, c) => campaignReport(db, c, ['תוצאות הסקר', 'מי ענה מה בסקר']);
