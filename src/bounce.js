import { now } from './db.js';
import { readToken } from './track.js';

const SOFT_LIMIT = 3;

/** דחייה שנובעת מחסימת השרת השולח (רשימה שחורה, מוניטין, מדיניות), ולא מכתובת שגויה. הנמען עצמו תקין. */
export const BLOCK_RE = /\b5\.7\.\d{1,3}\b|banned sender|blocked using|block ?list|black ?list|spamhaus|spamrats|spamcop|barracuda|sorbs|reputation|access denied|not authorized|policy|spam/i;
/** תיבה מלאה: זמני, גם כשהשרת מחזיר קוד קבוע. */
const FULL_RE = /\b5\.2\.2\b|out of storage|mailbox (is )?full|over ?quota|quota exceeded/i;

/** מסווג טקסט שגיאה לקבוצה קריאה, לצורך סיכום במסך הנתונים. */
export function bounceKind(detail) {
  const t = String(detail || '');
  if (/outlook\.com|microsoft|protection\.outlook|5\.7\.511|5\.7\.6\d\d/i.test(t) && BLOCK_RE.test(t)) return 'microsoft';
  const list = /blocked using ([\w.-]+)/i.exec(t);
  if (list) return 'list:' + list[1].toLowerCase();
  if (FULL_RE.test(t)) return 'full';
  if (BLOCK_RE.test(t)) return 'block';
  if (/user unknown|no such user|mailbox not found|does not exist|unknown user|recipient address rejected|5\.1\.[1-3]\b|invalid recipient|unknown recipient/i.test(t)) return 'unknown';
  return 'other';
}

/**
 * תיקון חד-פעמי שרץ בכל הפעלה: נמענים שסומנו "קפצו" רק בגלל חסימת השרת או תיבה מלאה חוזרים להיות פעילים.
 * מחזיר כמה נמענים שוחזרו.
 */
export function repairBlocked(db) {
  const rows = db.all("SELECT b.id, b.subscriber_id sid, b.detail FROM bounces b JOIN subscribers s ON s.id=b.subscriber_id WHERE b.type='hard' AND s.status='bounced'");
  const bySub = new Map();
  for (const r of rows) { if (!bySub.has(r.sid)) bySub.set(r.sid, []); bySub.get(r.sid).push(r); }
  let restored = 0;
  db.tx(() => {
    for (const [sid, list] of bySub) {
      const kinds = list.map((r) => (FULL_RE.test(r.detail || '') ? 'soft' : BLOCK_RE.test(r.detail || '') ? 'block' : 'hard'));
      kinds.forEach((k, i) => { if (k !== 'hard') db.run('UPDATE bounces SET type=? WHERE id=?', k, list[i].id); });
      if (kinds.includes('hard')) continue;
      db.run("UPDATE subscribers SET status='active' WHERE id=? AND status='bounced'", sid);
      restored++;
    }
  });
  return restored;
}

/** מנתח הודעת קפיצה או תלונה גולמית. מחזיר { token, email, type, detail } או null. */
export function parseBounce(raw) {
  const text = String(raw || '');
  const headEnd = text.search(/\r?\n\r?\n/);
  const head = headEnd > 0 ? text.slice(0, headEnd) : text;
  const token = (/bounce\+([0-9a-z]+\.[0-9a-z]+\.[\w-]{14})@/i.exec(head) || /\/u\/([0-9a-z]+\.[0-9a-z]+\.[\w-]{14})/.exec(text) || [])[1] || null;
  const isComplaint = /report-type\s*=\s*"?feedback-report/i.test(text) || /^Feedback-Type:\s*abuse/im.test(text);
  const status = (/^Status:\s*([245])\.(\d+)\.(\d+)/im.exec(text) || [])[1];
  const diag = (/^Diagnostic-Code:\s*([^\r\n]+(?:\r?\n[ \t]+[^\r\n]+)*)/im.exec(text) || [])[1] || '';
  const rcpt = (/^(?:Final|Original)-Recipient:\s*rfc822;\s*<?([^\s>]+)>?/im.exec(text) || [])[1] || null;
  let type = null;
  if (isComplaint) type = 'complaint';
  else if (status === '5') type = 'hard';
  else if (status === '4') type = 'soft';
  else if (/\b5\d\d[ -]\d\.\d\.\d\b|user unknown|no such user|mailbox not found|does not exist/i.test(text)) type = 'hard';
  else if (/mailbox full|over quota|quota exceeded|temporar/i.test(text)) type = 'soft';
  // חסימת השרת השולח אינה אשמת הנמען, ותיבה מלאה היא מצב זמני: לא חוסמים בגללן את הכתובת
  if (type === 'hard' && FULL_RE.test(diag)) type = 'soft';
  else if (type === 'hard' && BLOCK_RE.test(diag)) type = 'block';
  if (!type || (!token && !rcpt)) return null;
  return { token, email: rcpt, type, detail: diag.replace(/\s+/g, ' ').slice(0, 500) };
}

/** מיישם תוצאת קפיצה על מסד הנתונים. מחזיר תיאור קצר של מה שנעשה. */
export function applyBounce(db, parsed) {
  if (!parsed) return 'לא זוהתה קפיצה';
  const ids = parsed.token ? readToken(db.setting('secret'), parsed.token) : null;
  let subscriberId = ids?.subscriberId ?? null;
  const campaignId = ids?.campaignId ?? null;
  if (!subscriberId && parsed.email) {
    subscriberId = db.get('SELECT id FROM subscribers WHERE email=?', parsed.email)?.id ?? null;
  }
  if (!subscriberId) return 'הנמען לא נמצא';
  db.tx(() => {
    db.run('INSERT INTO bounces(subscriber_id, campaign_id, type, detail, created_at) VALUES(?,?,?,?,?)',
      subscriberId, campaignId, parsed.type, parsed.detail, now());
    if (parsed.type === 'complaint') {
      db.run("UPDATE subscribers SET status='unsubscribed', unsubscribed_at=? WHERE id=?", now(), subscriberId);
    } else if (parsed.type === 'block') {
      // הנמען נשאר פעיל. ההודעה הזאת לא הגיעה, ואפשר להחזיר אותה לתור אחרי הסרת החסימה
    } else if (parsed.type === 'hard') {
      db.run("UPDATE subscribers SET status='bounced' WHERE id=? AND status='active'", subscriberId);
    } else {
      db.run('UPDATE subscribers SET soft_bounces=soft_bounces+1 WHERE id=?', subscriberId);
      db.run("UPDATE subscribers SET status='bounced' WHERE id=? AND status='active' AND soft_bounces>=?", subscriberId, SOFT_LIMIT);
    }
    if (campaignId && parsed.type !== 'complaint') {
      db.run("UPDATE deliveries SET status='bounced', error=? WHERE campaign_id=? AND subscriber_id=? AND status='sent'",
        parsed.detail || parsed.type, campaignId, subscriberId);
    }
  });
  return `${parsed.type} לנמען ${subscriberId}`;
}
