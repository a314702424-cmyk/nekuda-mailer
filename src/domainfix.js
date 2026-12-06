// איתור ותיקון של שגיאות הקלדה בדומיין של כתובות מייל (למשל gmaii.com או gmai1.com במקום gmail.com).
const TARGETS = ['gmail.com', 'hotmail.com', 'yahoo.com', 'outlook.com', 'walla.co.il', 'walla.com'];
/** דומיינים אמיתיים שדומים ליעד ואסור "לתקן" אותם. */
const REAL = new Set([...TARGETS, 'googlemail.com', 'mail.com', 'email.com', 'ymail.com', 'gmx.com', 'gmx.net', 'live.com', 'msn.com', 'me.com', 'mac.com', 'icloud.com', 'aol.com',
  'hotmail.co.il', 'hotmail.co.uk', 'hotmail.fr', 'hotmail.de', 'hotmail.it', 'hotmail.es', 'yahoo.co.uk', 'yahoo.fr', 'yahoo.de', 'yahoo.ca', 'yahoo.co.il', 'yahoo.es', 'yahoo.it',
  'outlook.co.il', 'outlook.fr', 'outlook.de', 'rocketmail.com', 'fastmail.com', 'zmail.com', 'smail.com', 'qmail.com', 'hmail.com', 'mail.co.il']);
/** שגיאות נפוצות שאין ספק לגביהן. */
const SURE = {
  'gmail.com': ['gmaii.com', 'gmai1.com', 'gmial.com', 'gmal.com', 'gmai.com', 'gmil.com', 'gnail.com', 'gmaill.com', 'gmali.com', 'gamil.com', 'gmeil.com', 'gimail.com', 'gmaiil.com', 'gmaul.com', 'gmsil.com', 'gmail.co',
    'gmail.con', 'gmail.cm', 'gmail.om', 'gmail.comm', 'gmail.cim', 'gmail.vom', 'gmail.xom', 'gmail.coml', 'gmail.co.il', 'gmail.cpm', 'gmail.ocm', 'gmail.cmo', 'gmail.c0m', 'gmaii.co.il', 'gmai1.co.il', 'g-mail.com', 'gmail.comn', 'gmail.col', 'gmail.clm', 'gmail.coom', 'gmaik.com', 'gmaio.com', 'gmaip.com', 'gma1l.com', 'gmail.com.com', 'gmail.net'],
  'hotmail.com': ['hotmial.com', 'hotmai.com', 'hotmil.com', 'hotmal.com', 'hotnail.com', 'homail.com', 'hotmail.con', 'hotmaii.com', 'hotmai1.com', 'hotmaill.com', 'hotmail.cm', 'hotmail.comm', 'hormail.com', 'hotmali.com', 'htomail.com'],
  'yahoo.com': ['yaho.com', 'yahooo.com', 'yhoo.com', 'yahoo.con', 'yahoo.cm', 'yaoo.com', 'yahho.com', 'yahoo.comm'],
  'outlook.com': ['outlok.com', 'outloo.com', 'outlook.con', 'outllok.com', 'outlook.cm', 'oulook.com', 'outlouk.com'],
  'walla.co.il': ['wala.co.il', 'walla.co.i', 'walla.co', 'wallla.co.il', 'walla.coil', 'walla.co.ill', 'wall.co.il', 'waila.co.il', 'wa11a.co.il', 'walla.c.il', 'walla.co.li'],
};
const SURE_MAP = new Map(Object.entries(SURE).flatMap(([to, list]) => list.map((from) => [from, to])));

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
export const cleanDomain = (d) => { const t = String(d || '').trim().toLowerCase().replace(/^@/, ''); return DOMAIN_RE.test(t) && t.length <= 100 ? t : ''; };

function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

const DOMAIN_SQL = "lower(substr(email, instr(email,'@')+1))";

/** מחזיר את הדומיינים החשודים במסד: { from, to, count, sure }. sure=false פירושו חשד בלבד, שדורש בדיקה בעין. */
export function findDomainFixes(db) {
  const rows = db.all(`SELECT ${DOMAIN_SQL} dom, COUNT(*) n FROM subscribers GROUP BY dom`);
  const out = [];
  for (const r of rows) {
    const dom = r.dom; if (!dom || REAL.has(dom)) continue;
    if (SURE_MAP.has(dom)) { out.push({ from: dom, to: SURE_MAP.get(dom), count: Number(r.n), sure: true }); continue; }
    let best = null;
    for (const t of TARGETS) { const d = distance(dom, t); if (d > 0 && d <= 2 && (!best || d < best.d)) best = { t, d }; }
    // מרחק של אות אחת, או החלפת l ב-1 או ב-i: כמעט ודאי. מרחק של שתי אותיות: חשד בלבד
    if (best) out.push({ from: dom, to: best.t, count: Number(r.n), sure: best.d === 1 && Number(r.n) < 5000 });
  }
  return out.sort((a, b) => b.count - a.count);
}

/**
 * מחליף דומיין שגוי בנכון לכל הנמענים. כתובת שהתיקון שלה כבר קיימת במערכת מתמזגת לתוך הנמען הקיים (הרשימות עוברות אליו).
 * נמען שסומן "קפץ" בגלל הדומיין השגוי חוזר להיות פעיל, והודעות שלא הגיעו אליו בגליון פעיל חוזרות לתור.
 */
export function applyDomainFixes(db, fixes, nowSec) {
  const result = { changed: 0, merged: 0, reactivated: 0, requeued: 0 };
  db.tx(() => {
    for (const f of fixes) {
      const from = cleanDomain(f.from); const to = cleanDomain(f.to);
      if (!from || !to || from === to) continue;
      const subs = db.all(`SELECT id, email, status FROM subscribers WHERE ${DOMAIN_SQL}=?`, from);
      for (const s of subs) {
        const email = s.email.slice(0, s.email.lastIndexOf('@') + 1) + to;
        const other = db.get('SELECT id FROM subscribers WHERE email=? AND id<>?', email, s.id);
        if (other) {
          // הכתובת הנכונה כבר קיימת: מעבירים אליה את הרשימות ומוחקים את הכפילות השגויה
          db.run('INSERT OR IGNORE INTO subscriptions(subscriber_id, list_id, created_at) SELECT ?, list_id, created_at FROM subscriptions WHERE subscriber_id=?', other.id, s.id);
          db.run('DELETE FROM subscriptions WHERE subscriber_id=?', s.id);
          db.run("DELETE FROM deliveries WHERE subscriber_id=? AND status='pending'", s.id);
          db.run('DELETE FROM subscribers WHERE id=?', s.id);
          result.merged++; continue;
        }
        const revive = s.status === 'bounced';
        db.run('UPDATE subscribers SET email=?, status=?, soft_bounces=0 WHERE id=?', email, revive ? 'active' : s.status, s.id);
        result.changed++;
        if (revive) result.reactivated++;
        if (revive || s.status === 'active') {
          const r = db.run(`UPDATE deliveries SET status='pending', tries=0, next_try=0, error=NULL, sent_at=NULL
            WHERE subscriber_id=? AND status IN ('bounced','failed','skipped') AND campaign_id IN (SELECT id FROM campaigns WHERE status IN ('sending','paused'))`, s.id);
          result.requeued += Number(r.changes) || 0;
        }
      }
    }
  });
  return result;
}
