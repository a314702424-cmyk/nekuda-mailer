// ניקוי רשימה: איתור כתובות פגומות, כלומר כתובות שהמבנה שלהן שגוי או שהדומיין שלהן לא קיים או לא מקבל דואר.
import dnsDefault from 'node:dns/promises';

const LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}$/i;

export const KINDS = { invalid: 'מבנה הכתובת שגוי', nodomain: 'הדומיין לא קיים', nomail: 'הדומיין לא מקבל דואר' };

/** בודק את מבנה הכתובת. מחזיר הסבר אם היא פגומה, או מחרוזת ריקה אם תקינה. */
export function syntaxProblem(email) {
  const e = String(email || '').trim(); const at = e.lastIndexOf('@');
  if (at < 1 || at === e.length - 1) return 'חסר @ או חסר חלק בכתובת';
  const local = e.slice(0, at); const dom = e.slice(at + 1);
  if (local.length > 64 || e.length > 254) return 'הכתובת ארוכה מדי';
  if (!LOCAL_RE.test(local)) return 'תווים לא חוקיים או נקודה במקום שגוי לפני ה-@';
  if (!DOMAIN_RE.test(dom)) return 'הדומיין שאחרי ה-@ אינו תקין';
  return '';
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);
const GONE = new Set(['ENOTFOUND', 'NXDOMAIN']);
const EMPTY = new Set(['ENODATA', 'NODATA']);

/** בודק אם דומיין יכול לקבל דואר. מחזיר ok, nodomain, nomail, או unknown כשהבדיקה עצמה נכשלה (ואז לא נוגעים בכתובת). */
export async function checkDomain(domain, dns = dnsDefault, ms = 8000) {
  const tryOne = async (fn) => { try { const r = await withTimeout(fn(), ms); return { ok: Array.isArray(r) && r.length > 0, list: r }; } catch (e) { return { code: e.code || 'ERR' }; } };
  const mx = await tryOne(() => dns.resolveMx(domain));
  if (mx.ok) return mx.list.every((m) => !m.exchange || m.exchange === '.') ? 'nomail' : 'ok';
  if (GONE.has(mx.code)) return 'nodomain';
  if (mx.code && !EMPTY.has(mx.code)) return 'unknown';
  // אין רשומת MX: לפי התקן הדואר נמסר לכתובת של הדומיין עצמו, אם יש לו כזאת
  const a = await tryOne(() => dns.resolve4(domain));
  if (a.ok) return 'ok';
  if (GONE.has(a.code)) return 'nodomain';
  const a6 = await tryOne(() => dns.resolve6(domain));
  if (a6.ok) return 'ok';
  if ((a.code && !EMPTY.has(a.code)) || (a6.code && !EMPTY.has(a6.code) && !GONE.has(a6.code))) return 'unknown';
  return 'nomail';
}

/** מתחיל סריקה ברקע ומחזיר אובייקט מצב שמתעדכן תוך כדי. */
export function startScan(db, { dns = dnsDefault, concurrency = 20, log = console } = {}) {
  const job = { running: true, startedAt: Date.now(), finishedAt: 0, total: 0, done: 0, unknown: 0, found: [], error: '' };
  const subs = db.all('SELECT id, email, status FROM subscribers');
  const byDomain = new Map();
  for (const s of subs) {
    const why = syntaxProblem(s.email);
    if (why) { job.found.push({ id: s.id, email: s.email, status: s.status, kind: 'invalid', reason: why }); continue; }
    const dom = s.email.slice(s.email.lastIndexOf('@') + 1).toLowerCase();
    if (!byDomain.has(dom)) byDomain.set(dom, []);
    byDomain.get(dom).push(s);
  }
  const domains = [...byDomain.keys()]; job.total = domains.length;
  let next = 0;
  const worker = async () => {
    while (next < domains.length) {
      const dom = domains[next++];
      let res = 'unknown';
      try { res = await checkDomain(dom, dns); if (res === 'unknown') res = await checkDomain(dom, dns); } catch { res = 'unknown'; }
      if (res === 'unknown') job.unknown += byDomain.get(dom).length;
      else if (res !== 'ok') for (const s of byDomain.get(dom)) job.found.push({ id: s.id, email: s.email, status: s.status, kind: res, reason: `${KINDS[res]}: ${dom}` });
      job.done++;
    }
  };
  job.promise = Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, domains.length || 1)) }, worker))
    .catch((e) => { job.error = e.message; log.error('[cleanup]', e.message); })
    .finally(() => { job.running = false; job.finishedAt = Date.now(); });
  return job;
}

export function scanSummary(job) {
  if (!job) return { exists: false };
  const counts = { invalid: 0, nodomain: 0, nomail: 0 }; const active = { invalid: 0, nodomain: 0, nomail: 0 };
  for (const f of job.found) { counts[f.kind]++; if (f.status === 'active') active[f.kind]++; }
  const domains = new Map();
  for (const f of job.found) if (f.kind !== 'invalid') { const d = f.email.slice(f.email.lastIndexOf('@') + 1).toLowerCase(); domains.set(d, (domains.get(d) || 0) + 1); }
  return { exists: true, running: job.running, total: job.total, done: job.done, unknown: job.unknown, error: job.error, finishedAt: job.finishedAt ? Math.floor(job.finishedAt / 1000) : 0, counts, active,
    topDomains: [...domains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([domain, n]) => ({ domain, n })),
    sample: job.found.filter((f) => f.kind === 'invalid').slice(0, 12).map((f) => f.email) };
}

/** מיישם את תוצאות הסריקה: מחיקה, או סימון כחסום. נוגע רק בנמען שהכתובת שלו לא השתנתה מאז הסריקה. */
export function applyScan(db, job, kinds, action) {
  const want = new Set(kinds); let n = 0;
  db.tx(() => {
    for (const f of job.found) {
      if (!want.has(f.kind)) continue;
      const cur = db.get('SELECT email FROM subscribers WHERE id=?', f.id);
      if (!cur || cur.email !== f.email) continue;
      if (action === 'delete') {
        db.run('DELETE FROM subscriptions WHERE subscriber_id=?', f.id);
        db.run("DELETE FROM deliveries WHERE subscriber_id=? AND status='pending'", f.id);
        db.run('DELETE FROM subscribers WHERE id=?', f.id);
      } else {
        db.run("UPDATE subscribers SET status='blocked' WHERE id=?", f.id);
        db.run("UPDATE deliveries SET status='skipped' WHERE subscriber_id=? AND status='pending'", f.id);
      }
      n++;
    }
  });
  job.found = job.found.filter((f) => !want.has(f.kind));
  return n;
}
