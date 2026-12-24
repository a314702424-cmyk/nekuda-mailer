// פעולות מרוכזות: הופך סינון שהמשתמש בנה (קבוצות של תנאים) לשאילתה על טבלת הנמענים.
// בתוך קבוצה כל התנאים חייבים להתקיים ("וגם"). בין הקבוצות מספיק שאחת מתקיימת ("או").
// כל ערך שמגיע מהמשתמש נכנס לשאילתה כפרמטר, ושמות שדות נלקחים רק מרשימות סגורות.

const DAY = 86400;
const STATUSES = ['active', 'pending', 'unsubscribed', 'bounced', 'blocked'];
const TEXT_FIELDS = { email: 's.email', name: 's.name', source: 's.source' };
const DATE_FIELDS = { created_at: 's.created_at', last_open_at: 's.last_open_at', last_click_at: 's.last_click_at', unsubscribed_at: 's.unsubscribed_at' };
const like = (v) => String(v).replace(/[\\%_]/g, (c) => '\\' + c);
const posInt = (v, max = 1e9) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 && n <= max ? n : 0; };

export class SegmentError extends Error {}
const bad = (msg) => { throw new SegmentError(msg); };

/** תנאי אחד -> { sql, params }. now בשניות. */
function condSql(c, now) {
  if (!c || typeof c !== 'object') bad('תנאי לא תקין');
  switch (c.t) {
    case 'status': {
      if (!STATUSES.includes(c.value)) bad('מצב נמען לא מוכר');
      return { sql: c.op === 'not' ? 's.status<>?' : 's.status=?', params: [c.value] };
    }
    case 'list': {
      const id = posInt(c.listId); if (!id) bad('לא נבחרה רשימת תפוצה בתנאי');
      const ex = 'EXISTS (SELECT 1 FROM subscriptions sp WHERE sp.subscriber_id=s.id AND sp.list_id=?)';
      return { sql: c.op === 'notin' ? `NOT ${ex}` : ex, params: [id] };
    }
    case 'nolist': return { sql: 'NOT EXISTS (SELECT 1 FROM subscriptions sp WHERE sp.subscriber_id=s.id)', params: [] };
    case 'field': {
      const col = TEXT_FIELDS[c.field]; if (!col) bad('שדה לא מוכר');
      const v = String(c.value ?? '').trim().slice(0, 200);
      if (c.op === 'empty') return { sql: `COALESCE(${col},'')=''`, params: [] };
      if (c.op === 'nempty') return { sql: `COALESCE(${col},'')<>''`, params: [] };
      if (!v) bad('חסר ערך בתנאי על שדה');
      const map = { eq: [`lower(${col})=lower(?)`, v], neq: [`lower(COALESCE(${col},''))<>lower(?)`, v],
        contains: [`${col} LIKE ? ESCAPE '\\'`, `%${like(v)}%`], ncontains: [`COALESCE(${col},'') NOT LIKE ? ESCAPE '\\'`, `%${like(v)}%`],
        starts: [`${col} LIKE ? ESCAPE '\\'`, `${like(v)}%`], ends: [`${col} LIKE ? ESCAPE '\\'`, `%${like(v)}`] };
      const m = map[c.op]; if (!m) bad('סוג השוואה לא מוכר');
      return { sql: m[0], params: [m[1]] };
    }
    case 'date': {
      const col = DATE_FIELDS[c.field]; if (!col) bad('שדה תאריך לא מוכר');
      if (c.op === 'never') return { sql: `${col} IS NULL`, params: [] };
      if (c.op === 'ever') return { sql: `${col} IS NOT NULL`, params: [] };
      if (c.op === 'lastdays' || c.op === 'olderdays') {
        const d = posInt(c.value, 36500); if (!d) bad('חסר מספר ימים בתנאי');
        // "לפני יותר מ-X ימים" כולל גם מי שמעולם לא (למשל לא פתח אף פעם), כי זו הכוונה כשמחפשים לא פעילים
        return c.op === 'lastdays' ? { sql: `${col}>=?`, params: [now - d * DAY] } : { sql: `(${col} IS NULL OR ${col}<?)`, params: [now - d * DAY] };
      }
      const ts = Math.floor(Date.parse(`${String(c.value || '').slice(0, 10)}T00:00:00Z`) / 1000);
      if (!Number.isFinite(ts)) bad('תאריך לא תקין בתנאי');
      if (c.op === 'before') return { sql: `${col}<?`, params: [ts] };
      if (c.op === 'after') return { sql: `${col}>=?`, params: [ts + DAY] };
      return bad('סוג השוואת תאריך לא מוכר');
    }
    case 'campaign': {
      const id = posInt(c.campaignId); if (!id) bad('לא נבחר גליון בתנאי');
      const ex = (extra) => `EXISTS (SELECT 1 FROM deliveries d WHERE d.campaign_id=? AND d.subscriber_id=s.id AND ${extra})`;
      const map = { received: ex('d.sent_at IS NOT NULL'), nreceived: `NOT ${ex('d.sent_at IS NOT NULL')}`, opened: ex('d.opened_at IS NOT NULL'), nopened: ex('d.sent_at IS NOT NULL AND d.opened_at IS NULL'),
        clicked: ex('d.clicked_at IS NOT NULL'), nclicked: ex('d.sent_at IS NOT NULL AND d.clicked_at IS NULL'), openednoclick: ex('d.opened_at IS NOT NULL AND d.clicked_at IS NULL'),
        bounced: ex("d.status='bounced'"), failed: ex("d.status='failed'"), pending: ex("d.status='pending'"), unsubscribed: ex('d.unsubscribed_at IS NOT NULL') };
      if (!map[c.op]) bad('סוג תגובה לא מוכר');
      return { sql: map[c.op], params: [id] };
    }
    case 'link': {
      const id = posInt(c.linkId); if (!id) bad('לא נבחר קישור בתנאי');
      const ex = 'EXISTS (SELECT 1 FROM link_clicks lc WHERE lc.link_id=? AND lc.subscriber_id=s.id)';
      // "לא לחץ" = קיבל את הגליון של הקישור ולא לחץ על הקישור הזה
      return c.op === 'nclicked'
        ? { sql: `(NOT ${ex} AND EXISTS (SELECT 1 FROM deliveries d JOIN links l ON l.campaign_id=d.campaign_id WHERE l.id=? AND d.subscriber_id=s.id AND d.sent_at IS NOT NULL))`, params: [id, id] }
        : { sql: ex, params: [id] };
    }
    case 'activity': {
      // פעילות לאורך כמה גליונות: מתוך M הגליונות האחרונים שנשלחו
      const last = posInt(c.last, 200); if (!last) bad('חסר מספר הגליונות האחרונים בתנאי');
      const recent = "SELECT id FROM campaigns WHERE started_at IS NOT NULL AND COALESCE(auto,0)=0 ORDER BY started_at DESC, id DESC LIMIT ?";
      const cnt = (extra) => `(SELECT COUNT(*) FROM deliveries d WHERE d.subscriber_id=s.id AND d.campaign_id IN (${recent}) AND ${extra})`;
      if (c.op === 'openednone') return { sql: `(${cnt('d.sent_at IS NOT NULL')}>0 AND ${cnt('d.opened_at IS NOT NULL')}=0)`, params: [last, last] };
      if (c.op === 'receivednone') return { sql: `${cnt('d.sent_at IS NOT NULL')}=0`, params: [last] };
      const n = posInt(c.n, 200); if (!n) bad('חסר מספר מינימלי בתנאי');
      if (c.op === 'openedatleast') return { sql: `${cnt('d.opened_at IS NOT NULL')}>=?`, params: [last, n] };
      if (c.op === 'clickedatleast') return { sql: `${cnt('d.clicked_at IS NOT NULL')}>=?`, params: [last, n] };
      if (c.op === 'receivedatleast') return { sql: `${cnt('d.sent_at IS NOT NULL')}>=?`, params: [last, n] };
      return bad('סוג פעילות לא מוכר');
    }
    default: return bad('סוג תנאי לא מוכר');
  }
}

/**
 * הסינון כולו -> { where, params, random }.
 * filter: { groups: [[תנאי, תנאי], [תנאי]], random: מספר (לא חובה) }. סינון בלי תנאים = כל הנמענים.
 */
export function segmentSql(filter, now = Math.floor(Date.now() / 1000)) {
  const groups = (filter && Array.isArray(filter.groups) ? filter.groups : []).filter((g) => Array.isArray(g) && g.length).slice(0, 10);
  const params = []; const ors = [];
  for (const g of groups) {
    if (g.length > 20) bad('יותר מדי תנאים בקבוצה אחת');
    const ands = g.map((c) => { const r = condSql(c, now); params.push(...r.params); return r.sql; });
    ors.push(`(${ands.join(' AND ')})`);
  }
  return { where: ors.length ? `WHERE (${ors.join(' OR ')})` : '', params, random: posInt(filter && filter.random, 1e7), empty: !ors.length };
}

/** שאילתת מזהי הנמענים של הסינון. עם "בחירה אקראית" מחזירה בכל הרצה קבוצה אחרת, ולכן פעולה שומרת אותה פעם אחת בטבלה זמנית. */
export function segmentIds(filter, now) {
  const s = segmentSql(filter, now);
  return { sql: `SELECT s.id FROM subscribers s ${s.where}${s.random ? ' ORDER BY random() LIMIT ?' : ''}`, params: s.random ? [...s.params, s.random] : s.params, random: s.random, empty: s.empty };
}
