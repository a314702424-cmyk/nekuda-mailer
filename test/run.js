// בדיקה מקצה לקצה: מפעיל את השרת מול שרת SMTP מדומה ובודק את כל המסלול.
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { parseBounce, applyBounce } from '../src/bounce.js';
import { parseContacts } from '../src/csv.js';
import { renderDesign, defaultDesign, htmlToText } from '../web/shared/render.js';
import { SmtpConnection, buildMessage } from '../src/mailer.js';

const received = [];
const authSeen = [];
const smtp = net.createServer((sock) => {
  let buf = '';
  let data = null;
  let cur = {};
  sock.setEncoding('utf8');
  sock.write('220 fake ESMTP\r\n');
  sock.on('data', (d) => {
    buf += d;
    for (;;) {
      if (data !== null) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        cur.data = data + buf.slice(0, end);
        buf = buf.slice(end + 5);
        data = null;
        received.push(cur);
        cur = {};
        sock.write('250 queued\r\n');
        continue;
      }
      const i = buf.indexOf('\r\n');
      if (i < 0) return;
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250 8BITMIME\r\n');
      else if (/^AUTH PLAIN /i.test(line)) { authSeen.push(Buffer.from(line.slice(11), 'base64').toString('utf8')); sock.write('235 ok\r\n'); }
      else if (/^MAIL FROM/i.test(line)) { cur.from = line; sock.write('250 ok\r\n'); }
      else if (/^RCPT TO/i.test(line)) {
        if (line.includes('dead@')) sock.write('550 5.1.1 user unknown\r\n');
        else if (line.includes('later@')) sock.write('451 4.3.0 try later\r\n');
        else { cur.to = line; sock.write('250 ok\r\n'); }
      } else if (/^DATA/i.test(line)) { data = ''; sock.write('354 go\r\n'); }
      else if (/^RSET/i.test(line)) { cur = {}; sock.write('250 ok\r\n'); }
      else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('500 unknown\r\n');
    }
  });
});

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const decodeParts = (raw) => [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)]
  .map((m) => Buffer.from(m[1].replace(/\s+/g, ''), 'base64').toString('utf8'));

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-test-'));
const quiet = { info() {}, error: console.error };
// DNS מדומה לבדיקות ניקוי הרשימה: בלי גישה לרשת
const dnsErr = (code) => Object.assign(new Error(code), { code });
const fakeDns = {
  resolveMx: async (d) => { if (d.endsWith('.dead')) throw dnsErr('ENOTFOUND'); if (d === 'nomx.test' || d === 'aonly.test') throw dnsErr('ENODATA'); if (d === 'flaky.test') throw dnsErr('ESERVFAIL'); if (d === 'nullmx.test') return [{ exchange: '.', priority: 0 }]; return [{ exchange: 'mx.' + d, priority: 10 }]; },
  resolve4: async (d) => { if (d === 'aonly.test') return ['192.0.2.1']; throw dnsErr('ENODATA'); },
  resolve6: async () => { throw dnsErr('ENODATA'); },
};
const app = createApp({ dataDir, startWorker: false, log: quiet, dns: fakeDns });
const smtpPort = await listen(smtp);
const port = await listen(app.server);
const base = `http://127.0.0.1:${port}`;
let cookie = '';

async function call(method, url, body, extra = {}) {
  const res = await fetch(base + url, {
    method, redirect: 'manual',
    headers: { 'X-Requested-With': 'nm', ...(method === 'DELETE' && !extra.noConfirm ? { 'X-Confirm-Delete': encodeURIComponent('מאושר למחיקה') } : {}), ...(body !== undefined && !extra.rawBody ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(extra.headers || {}) },
    body: body === undefined ? undefined : (extra.rawBody ? body : JSON.stringify(body)),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* לא JSON */ }
  return { status: res.status, data, headers: res.headers };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

let passed = 0;
const step = (name) => { passed++; console.log(`  ok  ${name}`); };

try {
  // --- יחידות ---
  const d = defaultDesign();
  d.blocks.push({ type: 'columns', cols: [{ src: 'https://x/a.png', alt: '', html: '<p>א</p>' }, { src: '', alt: '', html: '<p>ב</p>' }] });
  const rendered = renderDesign(d, { subject: 'נושא', preheader: 'תקציר' });
  assert.match(rendered, /@media only screen/);
  assert.match(rendered, /class="col txt"/);
  assert.match(rendered, /dir="rtl"/);
  assert.match(htmlToText(rendered), /כותרת הגליון/);
  step('בונה הגליון מפיק HTML רספונסיבי בעברית');

  const parsed = parseContacts('email;name\r\nA@x.co.il;אבי\r\nbad-address;x\r\na@x.co.il;כפול\r\n"Dan" <dan@y.com>');
  assert.deepEqual([parsed.rows.length, parsed.invalid, parsed.rows[0].email, parsed.rows[0].name], [1, 2, "a@x.co.il", "אבי"]);
  assert.deepEqual(parseContacts('a@x.com\nb@y.com\nnot an email').rows.map((r) => r.email), ['a@x.com', 'b@y.com']);
  assert.deepEqual(parseContacts('שם,כתובת מייל\nמשה,m@z.org').rows, [{ email: 'm@z.org', name: 'משה' }]);
  assert.deepEqual(parseContacts('"Dan K" <dan@y.com>').rows, [{ email: 'dan@y.com', name: 'Dan K' }]);
  step('ניתוח קובצי ייבוא');

  const direct = new SmtpConnection({ host: '127.0.0.1', port: smtpPort, secure: 'none', user: 'relay-user', pass: 'relay-pass', ehloName: 'test.local' });
  await direct.connect();
  await direct.send('from@x.test', 'to@y.test', buildMessage({ from: { name: 'א', email: 'from@x.test' }, to: { name: '', email: 'to@y.test' }, subject: 'בדיקה', html: '<p>.שורה שמתחילה בנקודה</p>', text: '.נקודה', domain: 'x.test' }));
  await assert.rejects(direct.send('from@x.test', 'dead@y.test', 'x'), (e) => e.permanent && e.stage === 'rcpt');
  await direct.send('from@x.test', 'again@y.test', 'Subject: x\r\n\r\n.leading dot\r\n');
  await direct.quit();
  assert.deepEqual(authSeen, ['\0relay-user\0relay-pass']);
  assert.equal(received.length, 2);
  assert.match(received[1].data, /\r\n\.\.leading dot/);
  received.length = 0;
  step('לקוח SMTP: הזדהות, שגיאת נמען והמשך באותו חיבור');

  // --- הקמה והתחברות ---
  assert.equal((await call('GET', '/api/lists')).status, 401);
  assert.equal((await ok('GET', '/api/meta')).needsSetup, true);
  assert.equal((await call('POST', '/api/setup', { username: 'admin', password: 'short' })).status, 400);
  await ok('POST', '/api/setup', { username: 'admin', password: 'correct-horse-battery' });
  assert.equal((await call('POST', '/api/setup', { username: 'x2x', password: 'correct-horse-battery' })).status, 409);
  cookie = '';
  assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'wrong-password-1' })).status, 401);
  await ok('POST', '/api/login', { username: 'admin', password: 'correct-horse-battery' });
  assert.equal((await ok('GET', '/api/meta')).user.name, 'admin');
  const noCsrf = await fetch(base + '/api/lists', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
  assert.equal(noCsrf.status, 403);
  step('הקמה, התחברות והגנות גישה');

  // --- הגדרות, רשימות, ייבוא ---
  await ok('PUT', '/api/settings', { baseUrl: base + '/', fromEmail: 'office@nekuda.test', fromName: 'נקודה הוצאה לאור',
    bounceAddress: 'bounce@nekuda.test', smtpHost: '127.0.0.1', smtpPort: String(smtpPort), sendPerSecond: '200', smtpPass: 'secret-pass' });
  const settings = await ok('GET', '/api/settings');
  assert.equal(settings.baseUrl, base);
  assert.equal(settings.smtpPass, '');
  assert.equal(settings.hasSmtpPass, true);
  assert.equal(settings.secret, undefined);
  const listId = (await ok('POST', '/api/lists', { name: 'ראשית' })).id;
  const imp = await ok('POST', '/api/import', { listIds: [listId], text: 'email,name\nrina@a.test,רינה כהן\ndavid@b.test,דוד\ndead@c.test,מת\nlater@d.test,אחר כך\nquit@e.test,עוזב\nnot-an-email,x' });
  assert.deepEqual([imp.added, imp.invalid], [5, 1]);
  await ok('POST', '/api/import', { text: 'gone@f.test', status: 'unsubscribed', listIds: [listId] });
  assert.equal((await ok('POST', '/api/import', { text: 'gone@f.test', listIds: [listId] })).existing, 1);
  const subs = await ok('GET', '/api/subscribers?list=' + listId);
  assert.equal(subs.total, 6);
  assert.equal(subs.rows.find((r) => r.email === 'gone@f.test').status, 'unsubscribed');
  assert.equal((await ok('GET', '/api/lists'))[0].active, 5);
  const csv = await ok('GET', '/api/export?list=' + listId);
  assert.match(csv, /rina@a\.test,רינה כהן,active/);
  step('הגדרות, רשימות, ייבוא וייצוא');

  // --- גליון ---
  const cid = (await ok('POST', '/api/campaigns', { subject: 'טיוטה' })).id;
  const design = defaultDesign();
  design.blocks[2].href = 'https://nekuda.org.il/book?a=1&b=2';
  await ok('PUT', `/api/campaigns/${cid}`, { subject: 'שלום {{first_name}}, גליון 80', preheader: 'תקציר', fromName: 'נקודה הוצאה לאור',
    fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design, html: '', listIds: [listId] });
  const rc = await ok('GET', `/api/campaigns/${cid}/recipients`);
  assert.equal(rc.total, 5);
  assert.match(await ok('GET', `/api/campaigns/${cid}/preview`), /להסרה מרשימת התפוצה/);
  const test = await ok('POST', `/api/campaigns/${cid}/test`, { emails: 'me@test.test' });
  assert.equal(test.results[0].ok, true);
  assert.equal(received.length, 1);
  assert.match(received[0].data, /Subject: =\?UTF-8\?B\?/);
  received.length = 0;
  step('יצירת גליון, תצוגה מקדימה ושליחת בדיקה');

  // --- שליחה ---
  assert.equal((await ok('POST', `/api/campaigns/${cid}/send`, {})).queued, 5);
  assert.equal((await call('PUT', `/api/campaigns/${cid}`, { subject: 'x' })).status, 409);
  app.worker.running = true;
  await app.worker.tick();
  assert.equal(received.length, 3, 'שלוש הודעות צריכות להגיע לשרת הדואר');
  const msg = received.find((m) => m.to.includes('rina@a.test'));
  assert.match(msg.from, /bounce\+[0-9a-z]+\.[0-9a-z]+\.[\w-]{14}@nekuda\.test/);
  assert.match(msg.data, /List-Unsubscribe: <http:\/\/127\.0\.0\.1:\d+\/u\//);
  assert.match(msg.data, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  const subjWords = [...msg.data.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8')).join('');
  assert.match(subjWords, /שלום רינה, גליון 80/);
  const [textPart, htmlPart] = decodeParts(msg.data);
  assert.match(htmlPart, /שלום רינה כהן,/);
  assert.match(textPart, /שלום רינה כהן,/);
  assert.ok(!htmlPart.includes('{{'), 'לא נשארו תגים לא מוחלפים');
  const token = /\/u\/([0-9a-z]+\.[0-9a-z]+\.[\w-]{14})/.exec(htmlPart)[1];
  const clickUrl = new RegExp(`${base}/c/${token.replace(/\./g, '\\.')}/(\\d+)`).exec(htmlPart);
  assert.ok(clickUrl, 'הקישור הוחלף בקישור מעקב');
  assert.match(htmlPart, new RegExp(`/o/${token.replace(/\./g, '\\.')}\\.gif`));
  let st = (await ok('GET', `/api/campaigns/${cid}/stats`)).campaign.stats;
  assert.deepEqual([st.sent, st.bounced, st.pending], [3, 1, 1]);
  assert.equal((await ok('GET', '/api/subscribers?q=dead@')).rows[0].status, 'bounced');
  step('שליחה, כותרות הסרה, התאמה אישית וקפיצה קשה מיידית');

  // --- מעקב ---
  const gif = await fetch(`${base}/o/${token}.gif`);
  assert.equal(gif.headers.get('content-type'), 'image/gif');
  await fetch(`${base}/o/${token}.gif`);
  const click = await call('GET', `/c/${token}/${clickUrl[1]}`);
  assert.equal(click.status, 302);
  assert.equal(click.headers.get('location'), 'https://nekuda.org.il/book?a=1&b=2');
  assert.equal((await call('GET', `/c/${token}/999999`)).headers.get('location'), base);
  assert.equal((await call('GET', '/o/bad.token.gif')).status, 200);
  assert.match((await call('GET', `/v/${token}`)).data, /שלום רינה כהן/);
  const stats = await ok('GET', `/api/campaigns/${cid}/stats`);
  assert.deepEqual([stats.campaign.stats.opened, stats.campaign.stats.clicked], [1, 1]);
  assert.deepEqual([stats.links[0].clicks, stats.links[0].uniq], [1, 1]);
  step('מעקב פתיחות וקליקים, צפייה בדפדפן');

  // --- הסרה ---
  const quitMsg = received.find((m) => m.to.includes('quit@e.test'));
  const quitToken = /bounce\+([^@]+)@/.exec(quitMsg.from)[1];
  assert.match((await call('GET', `/u/${quitToken}`)).data, /להסיר אותך/);
  assert.equal((await ok('GET', '/api/subscribers?q=quit@')).rows[0].status, 'active', 'GET לא מסיר לבד');
  const oneClick = await fetch(`${base}/u/${quitToken}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(oneClick.status, 200);
  assert.equal((await ok('GET', '/api/subscribers?q=quit@')).rows[0].status, 'unsubscribed');
  assert.equal((await call('POST', '/u/aa.bb.cccccccccccccc', undefined)).status, 400);
  assert.equal((await ok('GET', `/api/campaigns/${cid}/stats`)).campaign.stats.unsubscribed, 1);
  step('הסרה בלחיצה אחת');

  // --- קפיצות מאוחרות ---
  const davidMsg = received.find((m) => m.to.includes('david@b.test'));
  const davidToken = /bounce\+([^@]+)@/.exec(davidMsg.from)[1];
  const dsn = `Return-Path: <>\r\nTo: bounce+${davidToken}@nekuda.test\r\nContent-Type: multipart/report; report-type=delivery-status\r\n\r\nFinal-Recipient: rfc822; david@b.test\r\nAction: failed\r\nStatus: 5.1.1\r\nDiagnostic-Code: smtp; 550 5.1.1 The email account does not exist\r\n`;
  assert.equal(parseBounce(dsn).type, 'hard');
  applyBounce(app.db, parseBounce(dsn));
  assert.equal((await ok('GET', '/api/subscribers?q=david@')).rows[0].status, 'bounced');
  assert.equal(parseBounce('Subject: hello\r\n\r\njust a reply'), null);
  const soft = `To: bounce@nekuda.test\r\n\r\nFinal-Recipient: rfc822; rina@a.test\r\nStatus: 4.2.2\r\nDiagnostic-Code: smtp; 452 mailbox full\r\n`;
  applyBounce(app.db, parseBounce(soft));
  assert.equal((await ok('GET', '/api/subscribers?q=rina@')).rows[0].status, 'active', 'קפיצה רכה אחת לא חוסמת');
  applyBounce(app.db, parseBounce(soft)); applyBounce(app.db, parseBounce(soft));
  assert.equal((await ok('GET', '/api/subscribers?q=rina@')).rows[0].status, 'bounced', 'שלוש קפיצות רכות חוסמות');
  step('עיבוד הודעות קפיצה');

  // --- ניסיון חוזר, סיום, פילוח ---
  for (let i = 0; i < 4; i++) {
    app.db.run('UPDATE deliveries SET next_try=0 WHERE campaign_id=?', cid);
    await app.worker.tick();
  }
  await app.worker.tick();
  const done = (await ok('GET', `/api/campaigns/${cid}`));
  assert.equal(done.status, 'sent');
  assert.equal(done.stats.failed, 1);
  const seg = await ok('POST', '/api/lists/segment', { name: 'פותחים', campaignId: cid, kind: 'opened' });
  assert.equal(seg.added, 1);
  assert.equal((await ok('POST', '/api/lists/segment', { name: 'לא פתחו', campaignId: cid, kind: 'not_opened' })).added, 2);
  step('ניסיונות חוזרים, סיום גליון ופילוח לפי פתיחות');

  // --- שליחה חוזרת לא מכפילה, תזמון, טופס הרשמה, העלאה ---
  const before = received.length;
  await ok('POST', '/api/import', { text: 'new@g.test', listIds: [listId] });
  assert.equal((await ok('POST', `/api/campaigns/${cid}/send`, {})).queued, 1);
  await app.worker.tick(); await app.worker.tick();
  assert.equal(received.length, before + 1, 'רק הנמען החדש מקבל');

  const dup = (await ok('POST', `/api/campaigns/${cid}/duplicate`)).id;
  const at = Math.floor(Date.now() / 1000) + 3600;
  assert.equal((await ok('POST', `/api/campaigns/${dup}/send`, { scheduledAt: at })).scheduled, at);
  await app.worker.tick();
  assert.equal((await ok('GET', `/api/campaigns/${dup}`)).status, 'scheduled');
  await ok('POST', `/api/campaigns/${dup}/unschedule`);
  await ok('DELETE', `/api/campaigns/${dup}`);

  await ok('PUT', '/api/settings', { formListId: String(listId) });
  const form = await fetch(`${base}/subscribe`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=%D7%99%D7%A2%D7%9C&email=yael@h.test&website=' });
  assert.match(await form.text(), /תודה, נרשמת/);
  const yael = (await ok('GET', '/api/subscribers?q=yael@')).rows[0];
  assert.deepEqual([yael.name, yael.source, yael.lists], ['יעל', 'form', [listId]]);
  await fetch(`${base}/subscribe`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=bot@h.test&website=spam' });
  assert.equal((await ok('GET', '/api/subscribers?q=bot@')).total, 0, 'מלכודת הבוטים עובדת');

  const up = await ok('POST', '/api/upload', GIF_BYTES(), { rawBody: true, headers: { 'X-Filename': 'logo.gif', 'Content-Type': 'application/octet-stream' } });
  assert.equal((await fetch(up.url)).headers.get('content-type'), 'image/gif');
  assert.equal((await call('POST', '/api/upload', 'x', { rawBody: true, headers: { 'X-Filename': 'evil.html' } })).status, 400);
  assert.equal((await call('GET', '/media/..%2Fmailer.db')).status, 404);
  assert.equal((await call('GET', '/')).status, 200);
  const dash = await ok('GET', '/api/dashboard');
  assert.ok(dash.sentToday >= 4);
  step('שליחה חוזרת בלי כפילויות, תזמון, טופס הרשמה והעלאת תמונות');

  // --- גרסה 0.2.0: בדיקה לפני שליחה, מותג, בלוקים מסונכרנים, גרסאות, UTM ---
  const { checkEmail } = await import('../web/shared/check.js');
  const { withUtm } = await import('../src/track.js');
  const bad = checkEmail({ subject: '', preheader: '', html: '<a href="https://">x</a><a href="http://a.test/">y</a><img src="https://a.test/i.png"><p>{{nmae}}</p>', hasLists: false, fromEmail: '' });
  const texts = bad.issues.map((i) => i.text).join('|');
  for (const frag of ['חסרה שורת נושא', 'קישורים ריקים', 'בלי הצפנה', 'טקסט חלופי', 'תגים לא מוכרים', 'לא נבחרה רשימת', 'חסרה כתובת שולח', 'יתווסף', 'תוסיף אחד אוטומטית']) {
    if (frag === 'יתווסף') continue;
    assert.ok(texts.includes(frag), 'חסרה אזהרה: ' + frag);
  }
  assert.ok(checkEmail({ subject: 'x', preheader: 'y', html: 'a'.repeat(110 * 1024) }).issues.some((i) => i.level === 'error' && i.text.includes('102KB')));
  assert.equal(withUtm('https://a.test/p?x=1#top', 'issue 80', base), 'https://a.test/p?x=1&utm_source=newsletter&utm_medium=email&utm_campaign=issue%2080#top');
  assert.equal(withUtm('https://a.test/?utm_source=z', 'k', base), 'https://a.test/?utm_source=z');
  assert.equal(withUtm(base + '/subscribe', 'k', base), base + '/subscribe');

  await ok('PUT', '/api/brand', { bg: '#101010', btnBg: '#aa0000', font: 'Tahoma, Geneva, sans-serif', evil: 'x' });
  assert.deepEqual(Object.keys(await ok('GET', '/api/brand')).sort(), ['bg', 'btnBg', 'font']);
  const c2 = (await ok('POST', '/api/campaigns', { subject: 'גליון 81' })).id;
  const full = await ok('GET', `/api/campaigns/${c2}`);
  assert.equal(full.design.settings.bg, '#101010');
  const letter = await ok('GET', `/api/campaigns/${(await ok('POST', '/api/campaigns', { template: 'letter' })).id}`);
  assert.deepEqual(letter.design.blocks.map((b) => b.type), ['text', 'footer']);

  const blockId = (await ok('POST', '/api/blocks', { name: 'כותרת עליונה', synced: true, block: { type: 'heading', text: 'כותרת מסונכרנת', level: 2 } })).id;
  assert.equal((await call('POST', '/api/blocks', { name: 'x', block: { type: 'synced', ref: 1 } })).status, 400);
  const d2 = full.design;
  d2.settings.utm = 'issue-81';
  d2.blocks = [{ type: 'synced', ref: blockId }, { type: 'text', html: '<p>שלום {{name}}</p>', hideMobile: true },
    { type: 'button', text: 'קישור תקין', href: base + '/subscribe' }, { type: 'button', text: 'קישור שבור', href: base + '/no-such-page' },
    { type: 'button', text: 'חיצוני', href: 'https://nekuda.org.il/x' }, { type: 'image', src: base + '/media/none.png', alt: '' }];
  const put = (extra = {}) => ok('PUT', `/api/campaigns/${c2}`, { subject: 'גליון 81', preheader: '', fromName: 'נ', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: d2, html: '', listIds: [listId], ...extra });
  await put({ snapshot: true });
  let prev = await ok('GET', `/api/campaigns/${c2}/preview`);
  assert.match(prev, /כותרת מסונכרנת/);
  assert.match(prev, /<tr class="hm">/);
  await ok('PUT', `/api/blocks/${blockId}`, { block: { type: 'heading', text: 'כותרת שעודכנה', level: 2 } });
  assert.match(await ok('GET', `/api/campaigns/${c2}/preview`), /כותרת שעודכנה/);
  assert.match(await ok('GET', `/api/campaigns/${c2}/preview?as=yael@h.test`), /שלום יעל/);
  assert.equal((await call('GET', `/api/campaigns/${c2}/preview?as=nobody@h.test`)).status, 404);

  const chk = await ok('POST', `/api/campaigns/${c2}/check`, { links: true });
  const ct = chk.issues.map((i) => i.text).join('|');
  assert.ok(ct.includes(`שגיאה 404: ${base}/no-such-page`), 'קישור שבור מזוהה');
  assert.ok(!ct.includes(`${base}/subscribe`), 'קישור תקין לא מסומן');
  assert.ok(ct.includes('טקסט חלופי') && ct.includes('אין תקציר'));
  assert.equal(chk.stats.linksChecked, 3);

  d2.blocks[1].html = '<p>גרסה שנייה</p>';
  await put({ snapshot: true, subject: 'גליון 81 ב' });
  const versions = await ok('GET', `/api/campaigns/${c2}/versions`);
  assert.equal(versions.length, 2);
  await put({ subject: 'שמירה אוטומטית' });
  assert.equal((await ok('GET', `/api/campaigns/${c2}/versions`)).length, 2, 'שמירה אוטומטית לא יוצרת גרסה בכל פעם');
  await ok('POST', `/api/campaigns/${c2}/versions/${versions[1].id}/restore`);
  assert.match(await ok('GET', `/api/campaigns/${c2}/preview`), /שלום admin/);

  d2.blocks = d2.blocks.filter((b) => b.type !== 'image' && b.text !== 'קישור שבור');
  await put();
  const sentBefore = received.length;
  await ok('POST', `/api/campaigns/${c2}/send`, {});
  await app.worker.tick();
  const m2 = decodeParts(received[sentBefore].data)[1];
  assert.match(m2, /כותרת שעודכנה/);
  const links2 = app.db.all('SELECT url FROM links WHERE campaign_id=?', c2).map((l) => l.url);
  assert.ok(links2.includes('https://nekuda.org.il/x?utm_source=newsletter&utm_medium=email&utm_campaign=issue-81'), 'UTM נוסף לקישור חיצוני');
  assert.ok(links2.includes(base + '/subscribe'), 'קישור פנימי בלי UTM');
  await ok('DELETE', `/api/blocks/${blockId}`);
  step('בדיקה לפני שליחה, ערכת מותג, בלוקים מסונכרנים, גרסאות, תצוגה כנמען ו-UTM');

  // --- גרסה 0.3.0: משתמשים והרשאות ---
  const adminCookie = cookie;
  const meta3 = await ok('GET', '/api/meta');
  assert.deepEqual([meta3.user.name, meta3.user.role, meta3.google], ['admin', 'admin', false]);
  assert.ok(meta3.user.perms.includes('users.manage'));
  const editorId = (await ok('POST', '/api/users', { username: 'editor', email: 'Editor@Gmail.com', password: 'editor-pass-123', role: 'user', perms: ['campaigns.view', 'subscribers.view', 'bogus'] })).id;
  assert.equal((await call('POST', '/api/users', { username: 'editor', password: 'another-pass-1' })).status, 409);
  assert.equal((await call('POST', '/api/users', { username: 'nobody' })).status, 400, 'משתמש בלי סיסמה ובלי מייל');
  const meId = meta3.user.id;
  assert.equal((await call('PUT', `/api/users/${meId}`, { username: 'admin', role: 'user', perms: [] })).status, 409, 'אי אפשר להוריד את המנהל האחרון');
  assert.equal((await call('DELETE', `/api/users/${meId}`)).status, 409);
  cookie = '';
  await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
  const editorCookie = cookie;
  const em = (await ok('GET', '/api/meta')).user;
  assert.deepEqual([em.name, em.role, em.perms], ['editor', 'user', ['campaigns.view', 'subscribers.view']]);
  await ok('GET', '/api/campaigns');
  await ok('GET', '/api/subscribers');
  await ok('GET', '/api/dashboard');
  for (const [m, u, b] of [['POST', '/api/campaigns', {}], ['GET', '/api/users'], ['GET', '/api/settings'], ['GET', '/api/lists'], ['GET', '/api/export'],
    ['POST', `/api/campaigns/${c2}/send`, {}], ['GET', `/api/campaigns/${c2}/stats`], ['DELETE', `/api/campaigns/${c2}`], ['POST', '/api/subscribers/bulk', { all: true, action: 'delete' }], ['POST', '/api/import', { text: 'q@q.com' }]]) {
    assert.equal((await call(m, u, b)).status, 403, `${m} ${u} חסום למשתמש בלי הרשאה`);
  }
  cookie = adminCookie;
  await ok('PUT', `/api/users/${editorId}`, { username: 'editor', email: 'editor@gmail.com', role: 'user', perms: ['campaigns.view'], active: false });
  cookie = editorCookie;
  assert.equal((await call('GET', '/api/campaigns')).status, 401, 'משתמש מושבת מנותק');
  assert.equal((await call('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' })).status, 401);
  cookie = adminCookie;
  await ok('PUT', `/api/users/${editorId}`, { username: 'editor', email: 'editor@gmail.com', role: 'user', perms: ['campaigns.view'], active: true });
  step('משתמשים, הרשאות לפי פעולה, השבתה והגנה על המנהל האחרון');

  // --- כניסה עם Google מול ספק מדומה ---
  const http = await import('node:http');
  let tokenClaims = {};
  const fakeGoogle = http.createServer((req, res) => {
    const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ id_token: `${part({ alg: 'none' })}.${part(tokenClaims)}.x` }));
  });
  const gPort = await listen(fakeGoogle);
  process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${gPort}/token`;
  try {
    cookie = '';
    assert.equal((await call('GET', '/auth/google')).status, 404, 'כבוי עד שמגדירים');
    cookie = adminCookie;
    await ok('PUT', '/api/settings', { googleClientId: 'cid-1', googleClientSecret: 'secret-1' });
    const st = await ok('GET', '/api/settings');
    assert.deepEqual([st.googleClientSecret, st.hasGoogleSecret], ['', true], 'הסוד לא נחשף');
    cookie = '';
    assert.equal((await ok('GET', '/api/meta')).google, true);
    const go = async (claims) => {
      cookie = '';
      const start = await call('GET', '/auth/google');
      assert.equal(start.status, 302);
      const loc = new URL(start.headers.get('location'));
      assert.equal(loc.searchParams.get('redirect_uri'), base + '/auth/google/callback');
      tokenClaims = { iss: 'https://accounts.google.com', aud: 'cid-1', exp: Math.floor(Date.now() / 1000) + 300, email_verified: true, ...claims };
      return call('GET', `/auth/google/callback?code=abc&state=${loc.searchParams.get('state')}`);
    };
    assert.equal((await go({ email: 'stranger@gmail.com' })).status, 403, 'חשבון שלא הוגדר נדחה');
    assert.equal((await go({ email: 'editor@gmail.com', aud: 'other' })).status, 403, 'אסימון של אפליקציה אחרת נדחה');
    assert.equal((await go({ email: 'editor@gmail.com', email_verified: false })).status, 403);
    cookie = '';
    assert.equal((await call('GET', '/auth/google/callback?code=abc&state=forged')).status, 400, 'בלי state תואם');
    assert.equal((await go({ email: 'EDITOR@gmail.com' })).status, 302);
    assert.equal((await ok('GET', '/api/meta')).user.name, 'editor');
  } finally {
    delete process.env.GOOGLE_TOKEN_URL;
    fakeGoogle.close();
  }
  cookie = adminCookie;
  step('כניסה עם Google: רק למשתמשים שהוגדרו, עם בדיקת state ואסימון');

  // --- תור, נמענים לפי תגובה, פעולות מרוכזות, דף הרשמה ו-PDF ---
  const queue = await ok('GET', '/api/queue');
  assert.ok(Array.isArray(queue.campaigns) && typeof queue.sentToday === 'number');
  const sentPeople = await ok('GET', `/api/campaigns/${c2}/people?kind=sent`);
  assert.ok(sentPeople.total > 0 && sentPeople.rows[0].email);
  assert.equal((await ok('GET', `/api/campaigns/${c2}/people?kind=clicked`)).total, 0);
  const csv3 = await ok('GET', `/api/campaigns/${c2}/people.csv?kind=sent`);
  assert.ok(csv3.includes('email,name,status') && csv3.includes(sentPeople.rows[0].email));

  const bulkList = (await ok('POST', '/api/lists', { name: 'רשימה לפעולה מרוכזת' })).id;
  assert.equal((await call('POST', '/api/subscribers/bulk', { action: 'delete' })).status, 400, 'בלי סינון ובלי אישור מפורש');
  const dry = await ok('POST', '/api/subscribers/bulk', { filter: { status: 'active' }, dryRun: true });
  assert.ok(dry.count > 0);
  await ok('POST', '/api/subscribers/bulk', { filter: { status: 'active' }, action: 'addToList', listId: bulkList });
  assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM subscriptions WHERE list_id=?', bulkList).n), dry.count);
  await ok('POST', '/api/subscribers/bulk', { filter: { list: bulkList }, action: 'removeFromList', listId: bulkList });
  assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM subscriptions WHERE list_id=?', bulkList).n), 0);
  const subsBefore = Number(app.db.get('SELECT COUNT(*) n FROM subscribers').n);
  await ok('POST', '/api/import', { text: 'bulk1@del.com\nbulk2@del.com', listIds: [bulkList], status: 'active' });
  assert.equal((await ok('POST', '/api/subscribers/bulk', { filter: { list: bulkList }, action: 'delete', confirm: 'מאושר למחיקה' })).count, 2);
  assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM subscribers').n), subsBefore);

  await ok('PUT', '/api/settings', { formTitle: 'הצטרפו לגליון <נקודה>', formIntro: 'שורה א\nשורה ב', formButton: 'אני בפנים', formSuccess: 'נרשמת בהצלחה', formColor: '#aa0000', formAskName: '0', formListId: String(bulkList) });
  const formHtml = await ok('GET', '/subscribe');
  assert.ok(formHtml.includes('הצטרפו לגליון &lt;נקודה&gt;') && formHtml.includes('שורה א<br>שורה ב') && formHtml.includes('אני בפנים') && formHtml.includes('#aa0000'));
  assert.ok(!formHtml.includes('name="name"'), 'שדה השם הוסתר');
  const posted = await fetch(base + '/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=form3@new.org' });
  assert.match(await posted.text(), /נרשמת בהצלחה/);
  assert.ok(app.db.get("SELECT 1 x FROM subscribers s JOIN subscriptions sp ON sp.subscriber_id=s.id WHERE s.email='form3@new.org' AND sp.list_id=?", bulkList));

  const nl = (await ok('POST', '/api/campaigns', { template: 'newsletter' })).id;
  assert.match(await ok('GET', `/api/campaigns/${nl}/preview`), /דבר המערכת/);
  const low = (await ok('GET', `/api/campaigns/${nl}`)).design;
  low.settings.color = '#cccccc'; low.settings.contentBg = '#ffffff'; low.settings.fontSize = 11;
  await ok('PUT', `/api/campaigns/${nl}`, { design: low, subject: 'בדיקת נגישות' });
  const acc = (await ok('POST', `/api/campaigns/${nl}/check`, {})).issues.map((i) => i.text).join('|');
  assert.ok(/ניגודיות/.test(acc) && /11px/.test(acc), 'בדיקות נגישות: ' + acc);

  const pdfRes = await fetch(`${base}/api/campaigns/${c2}/pdf`, { headers: { Cookie: cookie } });
  if (meta3.pdf) {
    assert.equal(pdfRes.status, 200);
    assert.equal(Buffer.from(await pdfRes.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  } else assert.equal(pdfRes.status, 501);
  step('תור שליחה, נמענים לפי תגובה, פעולות מרוכזות, דף הרשמה ערוך, נגישות ו-PDF' + (meta3.pdf ? '' : ' (בלי Chrome)'));

  // --- גרסה 0.4.0: אישור הרשמה במייל, עדכון הרשמה, ארכיון והיסטוריה ---
  await ok('PUT', '/api/settings', { formDoubleOptIn: '1', archiveEnabled: '1', archiveTitle: 'כל הגליונות' });
  const mailsBefore = received.length;
  const pendRes = await fetch(base + '/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=opt@in.org&name=' + encodeURIComponent('דני') });
  assert.match(await pendRes.text(), /כמעט סיימנו/);
  const optRow = () => app.db.get("SELECT id, status FROM subscribers WHERE email='opt@in.org'");
  assert.equal(optRow().status, 'pending');
  assert.equal(received.length, mailsBefore + 1, 'נשלח מייל אישור');
  const confirmMail = decodeParts(received.at(-1).data).join('\n');
  const confirmLink = confirmMail.match(/\/confirm\/[\w.-]+/)[0];
  assert.equal((await call('GET', '/confirm/0.zz.bad')).status, 400);
  assert.equal((await call('GET', confirmLink)).status, 200);
  assert.equal(optRow().status, 'active');
  await ok('PUT', '/api/settings', { formDoubleOptIn: '0' });

  const { makeToken } = await import('../src/track.js');
  const prefTok = makeToken(app.db.setting('secret'), c2, optRow().id);
  const twoLists = app.db.all('SELECT id FROM lists ORDER BY id LIMIT 2').map((l) => l.id);
  for (const l of twoLists) app.db.run('INSERT OR IGNORE INTO subscriptions(subscriber_id, list_id, created_at) VALUES(?,?,0)', optRow().id, l);
  const mine = () => app.db.all('SELECT list_id FROM subscriptions WHERE subscriber_id=? ORDER BY list_id', optRow().id).map((r) => r.list_id);
  const listsBefore = mine();
  assert.match(await ok('GET', '/p/' + prefTok), /עדכון ההרשמה/);
  const keepId = listsBefore[0];
  const prefPost = await fetch(`${base}/p/${prefTok}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `name=${encodeURIComponent('דני החדש')}&list=${keepId}&list=99999` });
  assert.match(await prefPost.text(), /השינויים נשמרו/);
  assert.deepEqual(mine(), [keepId], 'אפשר רק לעזוב רשימות, לא להצטרף');
  assert.equal(app.db.get('SELECT name FROM subscribers WHERE id=?', optRow().id).name, 'דני החדש');
  assert.equal((await call('GET', '/p/1.1.forged')).status, 400);

  for (let i = 0; i < 8 && app.db.get('SELECT status FROM campaigns WHERE id=?', c2).status !== 'sent'; i++) { app.db.run('UPDATE deliveries SET next_try=0 WHERE campaign_id=?', c2); await app.worker.tick(); }
  assert.equal(app.db.get('SELECT status FROM campaigns WHERE id=?', c2).status, 'sent');
  assert.equal((await call('GET', `/archive/${c2}`)).status, 404, 'גליון שלא סומן לא מוצג');
  await ok('POST', `/api/campaigns/${c2}/public`, { public: true });
  assert.ok((await ok('GET', '/api/campaigns')).find((x) => x.id === c2).public);
  const archList = await ok('GET', '/archive');
  assert.ok(archList.includes('כל הגליונות') && archList.includes(`/archive/${c2}`));
  const archOne = await ok('GET', `/archive/${c2}`);
  assert.ok(archOne.includes('כותרת שעודכנה') && !archOne.includes('{{'));
  await ok('PUT', '/api/settings', { archiveEnabled: '0' });
  assert.equal((await call('GET', '/archive')).status, 404);

  const someone = sentPeople.rows[0];
  const hist = await ok('GET', `/api/subscribers/${someone.id}/history`);
  assert.ok(hist.deliveries.length && hist.deliveries[0].subject && hist.subscriber.created_at);
  step('אישור הרשמה במייל, דף עדכון ההרשמה, ארכיון ציבורי והיסטוריית נמען');

  // --- גרסה 0.5.0: שדרוג העורך ---
  const d5 = defaultDesign();
  d5.settings.font = "'Heebo', Arial, sans-serif"; d5.settings.headingFont = "'Suez One', Georgia, serif";
  d5.blocks = [{ type: 'heading', text: 'כ', level: 1, size: 40, blockBg: '#fff0f0' }, { type: 'text', html: '<p>ט</p>', blockBg: 'javascript:1' },
    { type: 'button', text: 'לחץ', href: 'https://x.org', size: 'l', full: true }, { type: 'button', text: 'קטן', href: 'https://x.org', size: 's' }];
  const r5 = renderDesign(d5, {});
  assert.ok(r5.includes('family=Heebo:wght@400;700&family=Suez+One') && r5.indexOf('fonts.googleapis.com') < r5.indexOf('<style>'), 'קישור לגופני רשת בראש המייל');
  assert.ok(r5.includes("font-family:'Suez One', Georgia, serif;font-size:40px") && r5.includes('bgcolor="#fff0f0"') && !r5.includes('javascript'));
  assert.ok(r5.includes('padding:16px 36px') && r5.includes('width="100%" style="width:100%;"') && r5.includes('padding:8px 18px'));
  assert.ok(!r5.includes('data-b='), 'סימוני עריכה לא נכנסים למייל');
  const e5 = renderDesign(d5, { editor: true });
  assert.ok(e5.includes('<tr data-b="0"') && e5.includes('<tr data-b="3"') && e5.indexOf('fonts.googleapis.com') > e5.indexOf('<body'));
  assert.ok(!renderDesign(defaultDesign(), {}).includes('fonts.googleapis.com'), 'בלי גופן רשת אין טעינה חיצונית');
  d5.settings.font = 'Comic Sans; } body { display:none';
  assert.ok(!renderDesign(d5, {}).includes('Comic Sans'), 'גופן לא מוכר נדחה');
  step('עורך: גופני רשת, גופן כותרות, גדלי כפתור, רקע לבלוק וסימוני עריכה');

  {
  // --- גרסה 0.6.0: שדות מותאמים, קבצים מצורפים, A/B, תנאי תצוגה, סקר ואוטומציות ---
  await ok('PUT', '/api/settings', { customFields: 'city:עיר\nname:אסור\nBad Key:x\ncity:כפול' });
  assert.deepEqual((await ok('GET', '/api/meta')).fields, [{ key: 'city', label: 'עיר' }]);
  const L6 = (await ok('POST', '/api/lists', { name: 'רשימת 0.6' })).id;
  const Lvip = (await ok('POST', '/api/lists', { name: 'VIP' })).id;
  await ok('POST', '/api/import', { text: 'v1@six.org,אחת\nv2@six.org,שתיים\nv3@six.org,שלוש\nv4@six.org,ארבע', listIds: [L6], status: 'active' });
  const six = app.db.all("SELECT id, email FROM subscribers WHERE email LIKE '%@six.org' ORDER BY id");
  await ok('PUT', `/api/subscribers/${six[0].id}`, { email: six[0].email, name: 'אחת', status: 'active', listIds: [L6, Lvip], fields: { city: 'חיפה <b>', hack: 'x' } });
  assert.equal(app.db.get('SELECT fields FROM subscribers WHERE id=?', six[0].id).fields, '{"city":"חיפה <b>"}');
  const joined = app.db.get('SELECT created_at FROM subscriptions WHERE subscriber_id=? AND list_id=?', six[0].id, L6).created_at;
  assert.ok(joined > 0, 'מועד ההצטרפות לרשימה קיימת נשמר בעריכה');

  const c6 = (await ok('POST', '/api/campaigns', {})).id;
  const d6 = defaultDesign();
  d6.blocks = [{ type: 'text', html: '<p>גר ב{{city}}.</p>' }, { type: 'text', html: '<p>רק ל-VIP</p>', onlyList: Lvip },
    { type: 'text', html: '<p>לא ל-VIP</p>', onlyList: Lvip, notInList: true }, { type: 'poll', pid: 'poll01', question: 'איך היה?', options: ['טוב', 'רע'] }];
  await ok('PUT', `/api/campaigns/${c6}`, { subject: 'נושא א', subjectB: 'נושא ב', preheader: '', fromName: 'נ', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: d6, listIds: [L6] });
  const up = await call('POST', `/api/campaigns/${c6}/attachments`, Buffer.from('%PDF-1.4 fake'), { rawBody: true, headers: { 'X-Filename': encodeURIComponent('תוכנית שנתית.pdf'), 'Content-Type': 'application/octet-stream' } });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal((await call('POST', `/api/campaigns/${c6}/attachments`, Buffer.from('MZ'), { rawBody: true, headers: { 'X-Filename': 'virus.exe', 'Content-Type': 'application/octet-stream' } })).status, 400);
  assert.equal((await ok('POST', `/api/campaigns/${c6}/check`, {})).issues.filter((i) => /city/.test(i.text)).length, 0, 'שדה מותאם הוא תג מוכר');
  const asVip = await ok('GET', `/api/campaigns/${c6}/preview?as=${six[0].email}`);
  assert.ok(asVip.includes('גר בחיפה &lt;b&gt;.') && asVip.includes('רק ל-VIP') && !asVip.includes('לא ל-VIP'));
  const from6 = received.length;
  await ok('POST', `/api/campaigns/${c6}/send`, {});
  await app.worker.tick();
  const got6 = received.slice(from6);
  assert.equal(got6.length, 4);
  const mailTo = (addr) => got6.find((m) => m.to.includes(addr)).data;
  const m1 = mailTo(six[0].email); const m2 = mailTo(six[1].email);
  assert.ok(/Content-Type: multipart\/mixed/.test(m1) && m1.includes("filename*=UTF-8''" + encodeURIComponent('תוכנית שנתית.pdf')) && m1.includes(Buffer.from('%PDF-1.4 fake').toString('base64')));
  const [t1, h1] = decodeParts(m1); const [t2, h2] = decodeParts(m2);
  assert.ok(h1.includes('רק ל-VIP') && !h1.includes('לא ל-VIP') && t1.includes('רק ל-VIP') && !t1.includes('לא ל-VIP') && !t1.includes('nm-if'));
  assert.ok(!h2.includes('רק ל-VIP') && h2.includes('לא ל-VIP') && !t2.includes('רק ל-VIP') && !h2.includes('nm-if'));
  assert.ok(h1.includes('גר בחיפה &lt;b&gt;.') && h2.includes('גר ב.'));
  const subj = (m) => Buffer.from(m.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString('utf8');
  assert.deepEqual(got6.map((m) => subj(m.data)).sort(), ['נושא א', 'נושא א', 'נושא ב', 'נושא ב']);
  const pollLink = h1.match(/\/poll\/[\w.-]+\/poll01\/1/)[0];
  assert.match(await ok('GET', pollLink), /תשובתך נרשמה/);
  await ok('GET', pollLink.replace(/1$/, '0'));
  assert.equal((await call('GET', pollLink.replace(/1$/, '7'))).status, 400);
  const st6 = await ok('GET', `/api/campaigns/${c6}/stats`);
  assert.deepEqual(st6.polls[0].options.map((o) => o.votes), [1, 0], 'הצבעה חוזרת מחליפה את הקודמת');
  assert.deepEqual(st6.ab.map((v) => [v.subject, v.sent]), [['נושא א', 2], ['נושא ב', 2]]);

  const cw = (await ok('POST', '/api/campaigns', {})).id;
  await ok('PUT', `/api/campaigns/${cw}`, { subject: 'ברוך הבא {{first_name}}', preheader: '', fromName: 'נ', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), listIds: [] });
  const au = (await ok('POST', '/api/automations', { name: 'ברוך הבא', listId: L6, campaignId: cw, delayHours: 0 })).id;
  assert.equal((await call('POST', '/api/automations', { name: 'כפול', listId: L6, campaignId: cw })).status, 409);
  app.db.run('UPDATE automations SET created_at=created_at-5 WHERE id=?', au);
  app.db.run('UPDATE subscriptions SET created_at=created_at-60 WHERE list_id=?', L6);
  await ok('POST', `/api/automations/${au}/toggle`, { active: true });
  assert.equal((await call('POST', `/api/campaigns/${cw}/send`, {})).status, 409);
  const fromA = received.length;
  await app.worker.tick();
  assert.equal(received.length, fromA, 'מי שכבר היה ברשימה לא מקבל');
  await ok('POST', '/api/import', { text: 'new@six.org,חדש בא', listIds: [L6], status: 'active' });
  await app.worker.tick();
  assert.equal(received.length, fromA + 1);
  assert.ok(received.at(-1).to.includes('new@six.org') && subj(received.at(-1).data) === 'ברוך הבא חדש');
  await app.worker.tick();
  assert.equal(received.length, fromA + 1, 'לא נשלח פעמיים');
  assert.equal(app.db.get('SELECT status FROM campaigns WHERE id=?', cw).status, 'sending', 'גליון אוטומציה נשאר פעיל');
  const autos = await ok('GET', '/api/automations');
  assert.deepEqual([autos[0].sent, autos[0].active], [1, true]);
  await ok('POST', `/api/automations/${au}/toggle`, { active: false });
  assert.equal(app.db.get('SELECT status FROM campaigns WHERE id=?', cw).status, 'paused');
  assert.equal((await call('DELETE', `/api/campaigns/${cw}`)).status, 409);
  await ok('DELETE', `/api/automations/${au}`);
  assert.deepEqual(Object.values(app.db.get('SELECT status, auto FROM campaigns WHERE id=?', cw)), ['sent', 0]);
  }
  step('שדות מותאמים, קבצים מצורפים, בדיקת A/B, תנאי תצוגה, סקר ואוטומציות');

  // --- גרסה 0.7.0: עוזר AI מול שרת Gemini מדומה ---
  {
    const { rankModels, cleanHtml, parseJson } = await import('../src/ai.js');
    assert.deepEqual(rankModels(['gemma-3-27b-it', 'gemini-2.5-pro', 'gemini-3.8-flash-preview', 'gemini-2.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-2.5-flash']
      .map((id) => ({ id, family: id.startsWith('gemma') ? 'gemma' : 'gemini' }))).map((m) => m.id).slice(0, 3), ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-4-argon'], 'מנוע מהיר, יציב וחדש קודם');
    assert.equal(cleanHtml('```html\n<h2 onclick="x()">כותרת</h2><p style="color:red">טקסט <a href="javascript:alert(1)">רע</a> <a href="https://ok.org" target="_blank">טוב</a></p><script>x()</script>\n```'),
      '<p><b>כותרת</b></p><p>טקסט רע <a href="https://ok.org">טוב</a></p>');
    assert.equal(cleanHtml('שורה א\n\nשורה ב'), '<p>שורה א</p><p>שורה ב</p>');
    assert.deepEqual(parseJson('הנה:\n```json\n[{"a":1}]\n```'), [{ a: 1 }]);

    const httpMod = await import('node:http');
    const seen = [];
    let failModel = '';
    const fake = httpMod.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        const sent = req.headers['x-goog-api-key'] || new URL(req.url, 'http://x').searchParams.get('key');
        if (sent === 'AQ.nolist' && req.method === 'GET') { res.statusCode = 403; return res.end(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'Auth keys cannot list models' } })); }
        if (sent === 'AQ.query' && req.headers['x-goog-api-key']) { res.statusCode = 401; return res.end(JSON.stringify({ error: { status: 'UNAUTHENTICATED', message: 'ACCESS_TOKEN_TYPE_UNSUPPORTED credential' } })); }
        if (sent === 'AQ.vertex') { res.statusCode = 403; return res.end(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'Requests to this API generativelanguage.googleapis.com method google.ai.generativelanguage.v1beta.GenerativeService.GenerateContent are blocked.' } })); }
        if (!['good-key', 'AQ.nolist', 'AQ.query'].includes(sent)) { res.statusCode = 400; return res.end(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } })); }
        if (req.method === 'GET') {
          return res.end(JSON.stringify({ models: [
            { name: 'models/gemini-embedding-001', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.8-flash-image', displayName: 'Image', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemma-3-27b-it', displayName: 'Gemma 3', supportedGenerationMethods: ['generateContent'] }] }));
        }
        const model = decodeURIComponent(req.url).match(/models\/([^:]+):generateContent/)[1];
        const body = JSON.parse(raw);
        seen.push({ model, body });
        if (model === failModel) { res.statusCode = 429; return res.end(JSON.stringify({ error: { message: 'quota' } })); }
        const ask = body.contents[0].parts[0].text;
        const text = /חמש שורות נושא/.test(ask) ? '```json\n[{"subject":"נושא מוצע","preheader":"תקציר מוצע"},{"subject":""}]\n```'
          : /בנה טיוטת גליון/.test(ask) ? '{"subject":"גליון חנוכה","preheader":"חג שמח","blocks":[{"type":"heading","text":"חנוכה","level":1},{"type":"text","html":"<p onclick=\\"x\\">שלום</p><script>1</script>"},{"type":"button","text":"הרשמה","href":"javascript:1"},{"type":"video","url":"x"}]}'
            : '<p style="x">טקסט <b>משופר</b></p>';
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }));
      });
    });
    process.env.GEMINI_BASE = `http://127.0.0.1:${await listen(fake)}`;
    const vseen = [];
    const fakeVertex = httpMod.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        const model = (decodeURIComponent(req.url).match(/^\/v1\/publishers\/google\/models\/([^:]+):generateContent/) || [])[1];
        if (req.headers['x-goog-api-key'] !== 'AQ.vertex' || !model) { res.statusCode = 403; return res.end(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'blocked' } })); }
        if (!['gemini-3.5-flash', 'gemini-9-custom'].includes(model)) { res.statusCode = 404; return res.end(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Publisher model not found' } })); }
        vseen.push(model);
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: '<p>תשובה מ-Vertex</p>' }] } }] }));
      });
    });
    process.env.VERTEX_BASE = `http://127.0.0.1:${await listen(fakeVertex)}`;
    try {
      assert.equal((await ok('GET', '/api/meta')).ai, false);
      assert.equal((await call('POST', '/api/ai', { action: 'chat', prompt: 'שאלה' })).status, 400, 'בלי מפתח');
      const bad = await ok('POST', '/api/ai/test', { key: 'wrong' });
      assert.ok(!bad.ok && /המפתח לא תקין/.test(bad.error));
      assert.ok(/HTTP 400/.test(bad.detail) && /לא מוכר/.test(bad.format), 'חיווי מפורט: ' + JSON.stringify(bad));
      const messy = await ok('POST', '/api/ai/test', { key: ' "good-key"\u200f\n' });
      assert.deepEqual([messy.ok, messy.cleaned], [true, true], 'מפתח עם רווחים ותווים נסתרים מנוקה');
      const nolist = await ok('POST', '/api/ai/test', { key: 'AQ.nolist' });
      assert.deepEqual([nolist.ok, nolist.used, !!nolist.listError, /AQ\./.test(nolist.format)], [true, 'gemini-flash-latest', true, true], 'מפתח שלא מורשה לרשימת המנועים עדיין עובד');
      assert.equal((await ok('POST', '/api/ai/test', { key: 'AQ.query' })).ok, true, 'מפתח שמתקבל רק בפרמטר key');
      const vx = await ok('POST', '/api/ai/test', { key: 'AQ.vertex' });
      assert.deepEqual([vx.ok, vx.vertex, vx.used, vx.auto], [true, true, 'gemini-3.5-flash', 'gemini-3.5-flash'], 'מפתח של Vertex AI מזוהה לבד: ' + JSON.stringify(vx));
      await ok('PUT', '/api/settings', { aiKey: 'AQ.vertex', aiModel: '' });
      assert.deepEqual(await ok('POST', '/api/ai', { action: 'rewrite', mode: 'improve', text: '<p>א</p>' }), { model: 'gemini-3.5-flash', html: '<p>תשובה מ-Vertex</p>' });
      await ok('PUT', '/api/settings', { aiModel: 'gemini-9-custom' });
      assert.equal((await ok('POST', '/api/ai', { action: 'rewrite', mode: 'improve', text: '<p>א</p>' })).model, 'gemini-9-custom', 'שם מנוע שהוקלד ידנית');
      assert.equal(vseen.at(-1), 'gemini-9-custom');
      await ok('PUT', '/api/settings', { clearAiKey: true, aiKey: '', aiModel: '' });
      const good = await ok('POST', '/api/ai/test', { key: 'good-key' });
      assert.deepEqual([good.ok, good.auto, good.used, good.models.map((m) => m.id)], [true, 'gemini-3.8-flash', 'gemini-3.8-flash', ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemma-3-27b-it']]);
      await ok('PUT', '/api/settings', { aiKey: ' good-key\u200e ', aiModel: '' });
      assert.equal(app.db.setting('aiKey'), 'good-key', 'המפתח נשמר נקי');
      const st7 = await ok('GET', '/api/settings');
      assert.deepEqual([st7.aiKey, st7.hasAiKey], ['', true], 'המפתח לא נחשף');
      assert.equal((await ok('GET', '/api/meta')).ai, true);
      const rw = await ok('POST', '/api/ai', { action: 'rewrite', mode: 'shorten', text: '<p>טקסט ארוך</p>' });
      assert.deepEqual([rw.html, rw.model], ['<p>טקסט <b>משופר</b></p>', 'gemini-3.8-flash']);
      assert.ok(seen.at(-1).body.systemInstruction.parts[0].text.includes('עברית') && /קצר את הטקסט/.test(seen.at(-1).body.contents[0].parts[0].text));
      failModel = 'gemini-3.8-flash';
      assert.equal((await ok('POST', '/api/ai', { action: 'write', prompt: 'כתוב ברכה' })).model, 'gemini-2.5-flash', 'כשנגמרת המכסה עוברים למנוע הבא');
      failModel = '';
      assert.deepEqual((await ok('POST', '/api/ai', { action: 'subjects', context: 'תוכן הגליון' })).subjects, [{ subject: 'נושא מוצע', preheader: 'תקציר מוצע' }]);
      const dr = await ok('POST', '/api/ai', { action: 'draft', prompt: 'גליון חנוכה' });
      assert.deepEqual(dr.blocks.map((b) => b.type), ['heading', 'text', 'button']);
      assert.deepEqual([dr.blocks[1].html, dr.blocks[2].href, dr.subject], ['<p>שלום</p>', 'https://', 'גליון חנוכה']);
      await ok('PUT', '/api/settings', { aiModel: 'gemma-3-27b-it' });
      await ok('POST', '/api/ai', { action: 'chat', prompt: 'מה דעתך?' });
      assert.ok(seen.at(-1).model === 'gemma-3-27b-it' && !seen.at(-1).body.systemInstruction && seen.at(-1).body.contents[0].parts[0].text.includes('עוזר כתיבה'), 'ל-Gemma ההנחיה בתוך ההודעה');
      cookie = '';
      await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
      assert.equal((await call('POST', '/api/ai', { action: 'chat', prompt: 'x' })).status, 403, 'בלי הרשאת עריכה אין עוזר');
      assert.equal((await call('POST', '/api/ai/test', { key: 'good-key' })).status, 403);
      cookie = adminCookie;
      await ok('PUT', '/api/settings', { clearAiKey: true, aiKey: '', aiModel: '' });
      assert.equal((await ok('GET', '/api/meta')).ai, false);
    } finally { delete process.env.GEMINI_BASE; delete process.env.VERTEX_BASE; fake.close(); fakeVertex.close(); }
  }
  step('עוזר AI: זיהוי מנועים, בדיקת מפתח, מעבר למנוע חלופי, ניקוי פלט והרשאות');

  // --- גרסה 0.7.1: דף מדיניות פרטיות ---
  cookie = '';
  const priv = await ok('GET', '/privacy');
  assert.ok(priv.includes('מדיניות פרטיות') && priv.includes('כניסת צוות עם חשבון Google') && priv.includes('כתובת המייל בלבד'));
  cookie = adminCookie;
  await ok('PUT', '/api/settings', { privacyText: 'פתיחה <b>\n\nכותרת\nגוף הפסקה' });
  const priv2 = await ok('GET', '/privacy');
  assert.ok(priv2.includes('<p>פתיחה &lt;b&gt;</p>') && priv2.includes('>כותרת</h2>') && !priv2.includes('כניסת צוות'));
  await ok('PUT', '/api/settings', { privacyText: '' });
  step('דף מדיניות פרטיות ציבורי, עם נוסח מובנה ואפשרות עריכה');

  // --- גרסה 0.7.2: אייקון ---
  cookie = '';
  for (const [f, type] of [['/favicon.svg', 'image/svg+xml'], ['/favicon.png', 'image/png'], ['/apple-touch-icon.png', 'image/png'], ['/icon-192.png', 'image/png'], ['/favicon.ico', 'image/png']]) {
    const r = await fetch(base + f);
    assert.equal(r.status, 200, f);
    assert.ok(String(r.headers.get('content-type')).startsWith(type), f);
  }
  assert.ok((await ok('GET', '/')).includes('rel="icon"') && (await ok('GET', '/privacy')).includes('rel="icon"'));
  cookie = adminCookie;
  step('אייקון לאתר: לשונית, סימניות ומסך הבית');

  // --- גרסה 0.7.6: כפתור ששולח מייל ---
  {
    const { prepareCampaign } = await import('../src/track.js');
    const cm = (await ok('POST', '/api/campaigns', {})).id;
    const dm = defaultDesign();
    const mailHref = 'mailto:office@nekuda.org.il?subject=' + encodeURIComponent('הרשמה & שאלה') + '&body=' + encodeURIComponent('שלום,') + '%0D%0A' + encodeURIComponent('אני מעוניין');
    dm.blocks = [{ type: 'button', text: 'כתבו לנו', action: 'mail', mailTo: 'office@nekuda.org.il', mailSubject: 'הרשמה & שאלה', href: mailHref },
      { type: 'button', text: 'וואטסאפ', action: 'wa', href: 'https://wa.me/972501234567?text=' + encodeURIComponent('שלום') }];
    await ok('PUT', `/api/campaigns/${cm}`, { subject: 'כפתור מייל', preheader: '', fromName: 'נ', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: dm, listIds: [] });
    prepareCampaign(app.db, app.db.get('SELECT * FROM campaigns WHERE id=?', cm));
    const prepared = app.db.get('SELECT prepared_html, prepared_text FROM campaigns WHERE id=?', cm);
    const got = (prepared.prepared_html.match(/href="(mailto:[^"]+)"/) || [])[1].replace(/&amp;/g, '&');
    assert.equal(got, mailHref, 'קישור המייל נשאר שלם ולא עובר דרך מעקב הלחיצות');
    const parsed = new URL(got);
    assert.deepEqual([parsed.pathname, parsed.searchParams.get('subject'), parsed.searchParams.get('body')], ['office@nekuda.org.il', 'הרשמה & שאלה', 'שלום,\r\nאני מעוניין']);
    assert.ok(!prepared.prepared_html.includes('href="https://wa.me') && /\/c\/\{\{TOKEN\}\}\/\d+/.test(prepared.prepared_html), 'קישור וואטסאפ נספר כלחיצה');
    assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM links WHERE campaign_id=?', cm).n), 1);
  }
  step('כפתור ששולח מייל: טיוטה עם כתובת, נושא וגוף, בלי לשבור את הקישור');

  // --- גרסה 0.8.0: הפסקות שליחה, PDF לנמענים, מחיקה מוגנת, גיבויים ועריכת ארכיון ---
  {
    const { pauseInfo, cleanRanges } = await import('../src/pause.js');
    const at = (iso) => Date.parse(iso); // 2026-11-20 הוא יום שישי. בנובמבר ישראל ב-UTC+2
    const sh = { pauseShabbat: '1', pauseRanges: '[]' };
    assert.equal(pauseInfo(sh, at('2026-11-20T09:59:00Z')).paused, false, 'שישי 11:59');
    assert.equal(pauseInfo(sh, at('2026-11-20T10:00:00Z')).paused, true, 'שישי 12:00');
    assert.equal(pauseInfo(sh, at('2026-11-21T21:59:00Z')).paused, true, 'שבת 23:59');
    assert.equal(pauseInfo(sh, at('2026-11-21T22:00:00Z')).paused, false, 'מוצאי שבת בחצות');
    assert.equal(pauseInfo({ pauseShabbat: '0', pauseRanges: '[]' }, at('2026-11-21T10:00:00Z')).paused, false);
    assert.equal(pauseInfo(sh, at('2026-07-10T08:59:00Z')).paused, false, 'בקיץ (UTC+3) שישי 11:59');
    assert.equal(pauseInfo(sh, at('2026-07-10T09:00:00Z')).paused, true, 'בקיץ שישי 12:00');
    const rg = { pauseShabbat: '0', pauseRanges: JSON.stringify([{ from: '2026-12-01T08:00', to: '2026-12-03T20:00', note: 'חג' }]) };
    assert.equal(pauseInfo(rg, at('2026-12-01T05:59:00Z')).paused, false);
    assert.match(pauseInfo(rg, at('2026-12-02T10:00:00Z')).reason, /חג.*03\/12\/2026 בשעה 20:00/);
    assert.equal(pauseInfo(rg, at('2026-12-03T18:00:00Z')).paused, false, 'בסוף הטווח השליחה מתחדשת');
    assert.deepEqual(cleanRanges([{ from: '2026-12-05T10:00', to: '2026-12-01T10:00' }, { from: 'x', to: 'y' }, { from: '2026-12-01T10:00', to: '2026-12-02T10:00', note: 'א' }]), [{ from: '2026-12-01T10:00', to: '2026-12-02T10:00', note: 'א' }]);

    // השהיה בפועל: הגליון נשאר בתור ולא יוצאות הודעות, ואחרי ההפסקה השליחה ממשיכה
    const Lp = (await ok('POST', '/api/lists', { name: 'רשימת הפסקה' })).id;
    await ok('POST', '/api/import', { text: 'p1@pause.org\np2@pause.org', listIds: [Lp], status: 'active' });
    const cp = (await ok('POST', '/api/campaigns', {})).id;
    const dp = defaultDesign();
    dp.blocks = [{ type: 'text', html: '<p>גליון עם PDF</p>' }, { type: 'button', text: 'הורד כ-PDF', action: 'pdf', href: '{{BASE}}/pdf/{{TOKEN}}' }];
    await ok('PUT', `/api/campaigns/${cp}`, { subject: 'גליון בהפסקה', preheader: '', fromName: 'נ', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: dp, listIds: [Lp] });
    await ok('PUT', '/api/settings', { pauseShabbat: '1', pauseRanges: [{ from: '2026-12-01T08:00', to: '2026-12-03T20:00', note: 'חג' }, { from: 'bad', to: 'bad' }], archiveEnabled: '0' });
    assert.equal(JSON.parse((await ok('GET', '/api/settings')).pauseRanges).length, 1);
    await ok('POST', `/api/campaigns/${cp}/send`, { public: true });
    assert.equal(app.db.setting('archiveEnabled'), '1', 'סימון לארכיון מפעיל את הארכיון');
    const fromP = received.length;
    app.worker.clock = () => at('2026-11-21T08:00:00Z');
    assert.equal(await app.worker.tick(), 0);
    assert.equal(received.length, fromP, 'בשבת לא נשלח כלום');
    assert.match(app.worker.state.paused, /שבת/);
    assert.equal(app.db.get('SELECT status FROM campaigns WHERE id=?', cp).status, 'sending');
    app.worker.clock = () => at('2026-11-22T08:00:00Z');
    await app.worker.tick();
    assert.equal(received.length, fromP + 2, 'אחרי ההפסקה השליחה ממשיכה');
    assert.equal(app.worker.state.paused, '');
    await app.worker.tick();
    assert.equal(app.db.get('SELECT status FROM campaigns WHERE id=?', cp).status, 'sent');
    app.worker.clock = null;
    await ok('PUT', '/api/settings', { pauseShabbat: '0', pauseRanges: [] });

    // כפתור PDF בתוך הגליון
    const [, hp] = decodeParts(received.at(-1).data);
    const pdfLink = hp.match(/href="[^"]*(\/pdf\/[\w.-]+)"/)[1];
    const pr = await fetch(base + pdfLink);
    if (meta3.pdf) {
      assert.equal(pr.status, 200);
      assert.equal(Buffer.from(await pr.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
      assert.equal(fs.readdirSync(path.join(dataDir, 'pdf-cache')).filter((f) => f.startsWith(`${cp}-`)).length, 1, 'ה-PDF נשמר לשימוש חוזר');
    } else assert.equal(pr.status, 503);
    assert.equal((await fetch(base + '/pdf/1.1.forged')).status, 400);

    // ארכיון: הורדה כ-PDF, עריכת גליון שנשלח, והסרה
    const arch = await ok('GET', '/archive');
    assert.ok(arch.includes(`/archive/${cp}/pdf`) && arch.includes('גליון בהפסקה'));
    assert.equal((await fetch(`${base}/archive/${cp}/pdf`)).status, meta3.pdf ? 200 : 503);
    const preparedBefore = app.db.get('SELECT prepared_html FROM campaigns WHERE id=?', cp).prepared_html;
    dp.blocks[0].html = '<p>נוסח מתוקן לארכיון</p>';
    const ed = await ok('PUT', `/api/campaigns/${cp}`, { subject: 'גליון מתוקן', preheader: '', mode: 'blocks', design: dp, fromEmail: 'hacker@evil.test', listIds: [] });
    assert.equal(ed.archive, true);
    const after = app.db.get('SELECT prepared_html, subject, from_email, status FROM campaigns WHERE id=?', cp);
    assert.deepEqual([after.prepared_html === preparedBefore, after.subject, after.from_email, after.status], [true, 'גליון מתוקן', 'office@nekuda.test', 'sent'], 'מה שנשלח לא משתנה');
    const archOne2 = await ok('GET', `/archive/${cp}`);
    assert.ok(archOne2.includes('נוסח מתוקן לארכיון') && !archOne2.includes('{{') && !archOne2.includes('גליון עם PDF'));
    assert.ok((await ok('GET', `/v/${pdfLink.split('/').pop()}`)).includes('גליון עם PDF'), 'הקישור "צפייה בדפדפן" של הנמען מציג את מה שנשלח');
    await ok('POST', `/api/campaigns/${cp}/public`, { public: false });
    assert.equal((await call('GET', `/archive/${cp}`)).status, 404);

    // מחיקה: רק מנהל, ורק עם משפט האישור
    assert.equal((await call('DELETE', `/api/campaigns/${cp}`, undefined, { noConfirm: true })).status, 400, 'בלי משפט האישור');
    assert.equal((await call('DELETE', `/api/campaigns/${cp}`, undefined, { noConfirm: true, headers: { 'X-Confirm-Delete': encodeURIComponent('כן') } })).status, 400);
    assert.equal((await call('POST', '/api/subscribers/bulk', { filter: { list: Lp }, action: 'delete' })).status, 400);
    const someSub = app.db.get("SELECT id FROM subscribers WHERE email='p1@pause.org'").id;
    assert.equal((await call('DELETE', `/api/subscribers/${someSub}`, undefined, { noConfirm: true })).status, 400);
    await ok('PUT', `/api/users/${editorId}`, { username: 'editor', email: 'editor@gmail.com', role: 'user', active: true, perms: ['campaigns.view', 'campaigns.edit', 'subscribers.view', 'subscribers.edit', 'lists.view', 'lists.edit', 'users.manage', 'settings.manage'] });
    cookie = '';
    await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
    for (const u of [`/api/campaigns/${cp}`, `/api/subscribers/${someSub}`, `/api/lists/${Lp}`, `/api/users/${meId}`]) assert.equal((await call('DELETE', u)).status, 403, `${u}: מי שאינו מנהל לא מוחק גם עם כל ההרשאות`);
    assert.equal((await call('POST', '/api/subscribers/bulk', { filter: { list: Lp }, action: 'delete', confirm: 'מאושר למחיקה' })).status, 403);
    assert.equal((await call('GET', '/api/backups')).status, 403, 'גיבויים למנהל בלבד');
    cookie = adminCookie;
    await ok('DELETE', `/api/subscribers/${someSub}`);
    await ok('DELETE', `/api/campaigns/${cp}`);

    // גיבוי
    const bk = await ok('POST', '/api/backups', {});
    assert.match(bk.name, /^backup-\d{4}-\d{2}-\d{2}_\d{4}\.tar\.gz$/);
    assert.ok(bk.size > 1000 && (await ok('GET', '/api/backups'))[0].name === bk.name);
    const dl = await fetch(`${base}/api/backups/${bk.name}`, { headers: { Cookie: cookie } });
    const buf = Buffer.from(await dl.arrayBuffer());
    assert.ok(dl.status === 200 && buf[0] === 0x1f && buf[1] === 0x8b, 'קובץ gzip');
    const { spawnSync } = await import('node:child_process');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-restore-'));
    fs.writeFileSync(path.join(out, 'b.tar.gz'), buf);
    assert.equal(spawnSync('tar', ['-xzf', path.join(out, 'b.tar.gz'), '-C', out]).status, 0);
    const { DatabaseSync } = await import('node:sqlite');
    const copy = new DatabaseSync(path.join(out, 'mailer.db'));
    assert.equal(Number(copy.prepare('SELECT COUNT(*) n FROM subscribers').get().n), Number(app.db.get('SELECT COUNT(*) n FROM subscribers').n), 'הגיבוי נפתח ומכיל את הנמענים');
    copy.close();
    assert.ok(fs.existsSync(path.join(out, 'uploads')) || !fs.existsSync(path.join(dataDir, 'uploads')));
    fs.rmSync(out, { recursive: true, force: true });
    assert.equal((await call('GET', '/api/backups/..%2Fmailer.db')).status, 404);
  }
  step('הפסקות שליחה, PDF לנמענים ובארכיון, עריכת גליון שנשלח, מחיקה מוגנת וגיבוי שנפתח');

  // --- גרסה 0.9.0: ייבוא מהמערכת הישנה ועדכון המערכת ---
  {
    const { parseHebrewDate, parseListing, safeUrl } = await import('../src/legacy.js');
    assert.equal(new Date(parseHebrewDate('נשלח ב 24 אוקטובר 2026') * 1000).toISOString().slice(0, 10), '2026-10-24');
    assert.equal(new Date(parseHebrewDate('נשלח ב 26 מרס 2026') * 1000).toISOString().slice(0, 10), '2026-03-26');
    assert.equal(parseHebrewDate('בלי תאריך'), 0);
    assert.equal(safeUrl('file:///etc/passwd'), null);
    assert.equal(safeUrl('http://127.0.0.1/x'), null, 'כתובת פנימית נחסמת');
    assert.equal(safeUrl('http://169.254.169.254/latest'), null);
    assert.ok(safeUrl('https://newsletter.nekuda.org.il/index.php?option=com_acymailing&ctrl=archive'));

    // אתר ישן מדומה, במבנה של ארכיון AcyMailing: קישורים ב-onclick, תאריך ב-sentondate, תוכן ב-newsletter_preview_area
    const httpMod = await import('node:http');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const row = (id, title, date) => `<span class="acyarchivetitle"><a onclick="acymailing.openpopup('/index.php/component/acymailing/listid-4/mailid-${id}-78?tmpl=component&amp;x=1', 800, 600); return false;" class="acymailingpopup ">${title}</a></span><span class="sentondate">נשלח ב ${date}</span>`;
    const old = httpMod.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/logo.png') { res.setHeader('Content-Type', 'image/png'); return res.end(png); }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (u.searchParams.get('ctrl') === 'archive') {
        if (u.searchParams.get('limitstart') !== '0') return res.end('<table><tr><td></td></tr></table>');
        return res.end(`<html><body><form><table><tr><td>${row(200, 'על הגלות של ספר &#039;ארבעה טורים&#039; &amp; עוד', '24 אוקטובר 2026')}${row(200, 'על הגלות של ספר &#039;ארבעה טורים&#039; &amp; עוד', '24 אוקטובר 2026')}${row(150, 'טיוטות של 50 שנה', '26 מרס 2026')}${row(99, 'גליון שבור', '01 ינואר 2026')}</td></tr></table><a href="/index.php/archive">ארכיון</a></form></body></html>`);
      }
      const id = (/mailid-(\d+)/.exec(u.pathname) || [])[1];
      if (id === '99') return res.end('<html><body><div id="acyarchiveview"><div id="newsletter_preview_area" class="newsletter_body"></div></div></body></html>');
      res.end(`<html><head><title>x</title></head><body><div id="system-message-container"></div><div id="acyarchiveview"><div id="newsletter_preview_area" class="newsletter_body"><div><div><p onclick="evil()">תוכן גליון ישן מספר ${id}</p><img src="/logo.png" alt="לוגו"><img src="https://other.example/x.png"><a href="/index.php/page">קישור יחסי</a><script>bad()</script></div></div></div><p>מחוץ לגליון</p></div><input type="hidden"></body></html>`);
    });
    const oldBase = `http://127.0.0.1:${await listen(old)}`;
    const archiveUrl = `${oldBase}/index.php?option=com_acymailing&ctrl=archive`;
    assert.equal(parseListing(`<td>${row(7, 'א', '01 מאי 2026')}</td>`, 'https://newsletter.nekuda.org.il/index.php')[0].url, 'https://newsletter.nekuda.org.il/index.php/component/acymailing/listid-4/mailid-7-78?tmpl=component&x=1');
    try {
      assert.equal((await call('POST', '/api/legacy/scan', { url: archiveUrl })).status, 502, 'בלי אישור מפורש אין גישה לכתובת פנימית');
      process.env.NM_ALLOW_LOCAL = '1';
      const scan = await ok('POST', '/api/legacy/scan', { url: archiveUrl });
      assert.deepEqual(scan.items.map((i) => [i.id, i.subject, i.exists]), [[200, "על הגלות של ספר 'ארבעה טורים' & עוד", false], [150, 'טיוטות של 50 שנה', false], [99, 'גליון שבור', false]], 'בלי כפילויות, מהחדש לישן');
      const imp = await ok('POST', '/api/legacy/import', { items: scan.items, public: true });
      assert.deepEqual(imp.results.map((r) => [r.id, r.ok]), [[200, true], [150, true], [99, false]]);
      assert.deepEqual([imp.results[0].images, imp.results[0].missing], [1, 0]);
      const rowDb = app.db.get('SELECT * FROM campaigns WHERE id=?', imp.results[0].campaignId);
      assert.deepEqual([rowDb.status, rowDb.public, rowDb.mode, new Date(rowDb.finished_at * 1000).toISOString().slice(0, 10)], ['sent', 1, 'html', '2026-10-24']);
      assert.ok(rowDb.html.includes('תוכן גליון ישן מספר 200') && !rowDb.html.includes('מחוץ לגליון') && !/script|onclick/.test(rowDb.html));
      const mediaName = (rowDb.html.match(/\/media\/(old-[0-9a-f]+\.png)/) || [])[1];
      assert.ok(mediaName && fs.existsSync(path.join(dataDir, 'uploads', mediaName)), 'התמונה הועתקה לשרת החדש');
      assert.ok(rowDb.html.includes('https://other.example/x.png') && rowDb.html.includes(`href="${oldBase}/index.php/page"`), 'תמונה מאתר אחר נשארת, וקישור יחסי הופך למלא');
      const archNow = await ok('GET', '/archive');
      assert.ok(archNow.includes('ארבעה טורים') && archNow.includes('24.10.2026'));
      assert.ok((await ok('GET', `/archive/${rowDb.id}`)).includes('תוכן גליון ישן מספר 200'));
      const again = await ok('POST', '/api/legacy/scan', { url: archiveUrl });
      assert.deepEqual(again.items.map((i) => i.exists), [true, true, false]);
      assert.equal((await ok('POST', '/api/legacy/import', { items: scan.items.slice(0, 1) })).results[0].skipped, true, 'ייבוא חוזר לא יוצר כפילות');
      assert.ok((await ok('GET', '/api/campaigns')).find((x) => x.id === rowDb.id).imported);
      cookie = '';
      await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
      assert.equal((await call('POST', '/api/legacy/scan', { url: archiveUrl })).status, 403);
      assert.equal((await call('GET', '/api/system/update')).status, 403);
      assert.equal((await call('POST', '/api/system/update', {})).status, 403);
      cookie = adminCookie;
    } finally { delete process.env.NM_ALLOW_LOCAL; old.close(); }

    // עדכון מהמאגר: מאגר מקומי עם גרסה חדשה, ועותק מותקן שמאחוריו
    const { updateStatus, pullUpdate } = await import('../src/update.js');
    const { spawnSync } = await import('node:child_process');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-upd-'));
    const g = (dir, ...args) => { const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, args.join(' ') + ': ' + r.stderr); return r.stdout; };
    const origin = path.join(tmp, 'origin'); const inst = path.join(tmp, 'installed');
    fs.mkdirSync(origin);
    g(origin, 'init', '-q', '-b', 'main'); g(origin, 'config', 'user.email', 't@t'); g(origin, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(origin, 'package.json'), '{"version":"1.0.0"}'); g(origin, 'add', '.'); g(origin, 'commit', '-qm', 'v1');
    g(tmp, 'clone', '-q', origin, inst);
    assert.deepEqual([updateStatus(inst).current, updateStatus(inst).behind], ['1.0.0', 0]);
    fs.writeFileSync(path.join(origin, 'package.json'), '{"version":"1.1.0"}'); g(origin, 'commit', '-qam', 'v1.1');
    const st9 = updateStatus(inst);
    assert.deepEqual([st9.supported, st9.current, st9.available, st9.behind, st9.dirty], [true, '1.0.0', '1.1.0', 1, false]);
    assert.deepEqual(pullUpdate(inst), { ok: true, from: '1.0.0', to: '1.1.0', changed: true });
    assert.equal(updateStatus(inst).behind, 0);
    fs.writeFileSync(path.join(inst, 'package.json'), '{"version":"local-edit"}');
    fs.writeFileSync(path.join(origin, 'package.json'), '{"version":"1.2.0"}'); g(origin, 'commit', '-qam', 'v1.2');
    const bad9 = pullUpdate(inst);
    assert.ok(!bad9.ok && /שום קובץ לא שונה/.test(bad9.error), 'שינוי מקומי שמתנגש: העדכון נעצר בלי לדרוס');
    assert.equal(fs.readFileSync(path.join(inst, 'package.json'), 'utf8'), '{"version":"local-edit"}');
    assert.equal(updateStatus(path.join(tmp, 'origin', '..', 'nope')).supported, false);
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal((await call('POST', '/api/system/update', {})).status, 400, 'בלי משפט האישור אין עדכון');
  }
  step('ייבוא גליונות מהארכיון של המערכת הישנה, ועדכון המערכת מהמאגר');

  // --- גרסה 0.9.1: שליחת בדיקה לכתובות קבועות ---
  {
    await ok('PUT', '/api/settings', { testRecipients: ' Fixed1@Nekuda.test, fixed2@nekuda.test\nלא-כתובת\nfixed1@nekuda.test\n' + Array.from({ length: 12 }, (_, i) => `x${i}@nekuda.test`).join('\n') });
    const list = (await ok('GET', '/api/meta')).testRecipients;
    assert.deepEqual([list.length, list[0], list[1]], [10, 'fixed1@nekuda.test', 'fixed2@nekuda.test'], 'עד עשר, בלי כפילויות ובלי כתובות שבורות');
    const ct = (await ok('POST', '/api/campaigns', {})).id;
    await ok('PUT', `/api/campaigns/${ct}`, { subject: 'גליון לבדיקה', preheader: '', fromName: 'נ', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), listIds: [] });
    await ok('PUT', `/api/users/${editorId}`, { username: 'editor', email: 'editor@gmail.com', role: 'user', active: true, perms: ['campaigns.view', 'campaigns.edit'] });
    cookie = '';
    await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
    assert.equal((await ok('GET', '/api/meta')).testRecipients.length, 10, 'עורך רואה את הרשימה');
    const n0 = received.length;
    const sentT = await ok('POST', `/api/campaigns/${ct}/test`, { emails: ['fixed1@nekuda.test', 'FIXED2@nekuda.test'] });
    assert.deepEqual(sentT.results.map((r) => r.ok), [true, true]);
    assert.equal(received.length, n0 + 2);
    assert.ok(received.at(-1).to.includes('fixed2@nekuda.test') && /\[בדיקה\]|=\?UTF-8/.test(received.at(-1).data));
    assert.equal((await call('POST', `/api/campaigns/${ct}/test`, { emails: ['fixed1@nekuda.test', 'stranger@else.org'] })).status, 403, 'עורך לא שולח לכתובת שלא ברשימה');
    assert.equal((await call('POST', `/api/campaigns/${ct}/test`, { emails: 'stranger@else.org' })).status, 403);
    assert.equal(received.length, n0 + 2, 'שום דבר לא נשלח כשאחת הכתובות אסורה');
    cookie = adminCookie;
    await ok('PUT', `/api/users/${editorId}`, { username: 'editor', email: 'editor@gmail.com', role: 'user', active: true, perms: ['campaigns.view', 'campaigns.edit', 'campaigns.send'] });
    cookie = '';
    await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
    assert.equal((await ok('POST', `/api/campaigns/${ct}/test`, { emails: 'free@else.org' })).results[0].ok, true, 'מי שמורשה לשלוח יכול גם לכתובת חופשית');
    cookie = adminCookie;
    assert.equal((await call('POST', `/api/campaigns/${ct}/test`, { emails: Array.from({ length: 11 }, (_, i) => `m${i}@else.org`) })).status, 400, 'עד עשר כתובות בבדיקה');
    await ok('PUT', '/api/settings', { testRecipients: '' });
    await ok('PUT', `/api/users/${editorId}`, { username: 'editor', email: 'editor@gmail.com', role: 'user', active: true, perms: ['campaigns.view', 'campaigns.edit'] });
    cookie = '';
    await ok('POST', '/api/login', { username: 'editor', password: 'editor-pass-123' });
    assert.equal((await call('POST', `/api/campaigns/${ct}/test`, { emails: 'fixed1@nekuda.test' })).status, 403, 'בלי רשימה מוגדרת עורך לא שולח בדיקה');
    cookie = adminCookie;
  }
  step('שליחת בדיקה: כתובות קבועות לעורכים, כתובת חופשית רק למורשי שליחה');

  // --- גרסה 0.9.2: מרווחים ועיצוב פסקה ---
  {
    const d = defaultDesign();
    d.blocks = [{ type: 'divider', color: '#112233', thick: 3, spaceTop: 40 },
      { type: 'text', html: '<p>רגיל</p><p style="text-align: justify;">מיושר</p><p style="margin-top: 24px; margin-bottom: 6px; line-height: 2;">מרווח</p>', spaceTop: 12, spaceBottom: 28, blockBg: '#fff0f0', hideMobile: true },
      { type: 'text', html: '<p>בלי מרווח</p>', spaceTop: 999, spaceBottom: -5 }];
    const out = renderDesign(d, {});
    assert.ok(out.includes('<tr><td style="height:40px;font-size:0;line-height:40px;">&nbsp;</td></tr>\n<tr><td class="pad" style="padding:8px 24px;">') && out.includes('border-top:3px solid #112233'), 'מרווח מעל הקו המפריד ועובי הקו');
    assert.ok(out.includes('<tr class="hm"><td bgcolor="#fff0f0" style="height:12px;font-size:0;line-height:12px;background:#fff0f0;">') && out.includes('<tr class="hm"><td bgcolor="#fff0f0" style="height:28px;'), 'המרווחים מקבלים את רקע הבלוק ואת ההסתרה בנייד');
    assert.ok(out.includes('<p style="margin:0 0 1em 0;">רגיל</p>') && out.includes('<p style="margin:0 0 1em 0;text-align: justify;">מיושר</p>') && out.includes('<p style="margin-top: 24px; margin-bottom: 6px; line-height: 2;">מרווח</p>'), 'פסקה מעוצבת שומרת על העיצוב שלה');
    assert.ok(out.includes('height:200px') && !out.includes('height:-5px') && !out.includes('height:999px'), 'מרווח מוגבל לטווח סביר');
    const ed = renderDesign(d, { editor: true });
    assert.equal((ed.match(/<tr class="hm" data-b="1"/g) || []).length, 3, 'בתצוגת העריכה גם שורות המרווח שייכות לבלוק');
    assert.ok(ed.includes('<tr data-b="0"><td style="height:40px') && ed.includes('<tr data-b="0"><td class="pad"'));
  }
  step('מרווח מעל ומתחת לכל בלוק, עובי קו מפריד, ופסקאות עם יישור ורווח משלהן');

  // --- גרסה 0.9.3: כלי תמונה בשני טורים ---
  {
    const d = defaultDesign();
    d.blocks = [{ type: 'columns', ratio: 60, valign: 'middle', cols: [{ src: '', alt: '', html: '<p>טקסט</p>' }, { src: 'https://x.test/a.png', alt: 'ספר', html: '<p>מתחת</p>', widthPct: 50, imgAlign: 'left', imgBelow: '1', href: 'https://x.test/book' }] },
      { type: 'columns', cols: [{ src: 'https://x.test/b.png', alt: '', html: '<p>א</p>' }, { src: '', alt: '', html: '<p>ב</p>' }] }];
    const out = renderDesign(d, {});
    assert.ok(out.includes('width="60%" valign="middle"') && out.includes('width="40%" valign="middle"'), 'חלוקת רוחב ויישור לגובה');
    const colW = Math.floor((600 - 36) * 0.4) - 12; const px = Math.round(colW * 0.5);
    assert.ok(out.includes(`align="left" width="${px}" style="width:50%;max-width:${px}px;"`) && out.includes('<a href="https://x.test/book"'), 'תמונה מוקטנת, מיושרת לשמאל ועם קישור');
    assert.ok(out.indexOf('<p style="margin:0 0 1em 0;">מתחת</p>') < out.indexOf('https://x.test/a.png'), 'התמונה מתחת לטקסט');
    assert.ok(out.includes('width="50%" valign="top"') && out.indexOf('https://x.test/b.png') < out.indexOf('>א</p>'), 'ברירת המחדל נשארת: חצי-חצי, תמונה מעל הטקסט');
  }
  step('שני טורים: גודל התמונה, מיקומה, קישור, חלוקת רוחב ויישור לגובה');

  // --- גרסה 0.9.5: מנת שליחה נוספת להיום ---
  {
    const { dailyTotal, dailyExtra, todayKey } = await import('../src/worker.js');
    assert.equal(dailyTotal({ dailyLimit: '0', dailyExtra: JSON.stringify({ date: todayKey(), count: 300 }) }), 0, 'בלי תקרה אין הגבלה');
    assert.equal(dailyTotal({ dailyLimit: '500', dailyExtra: JSON.stringify({ date: todayKey(), count: 300 }) }), 800);
    assert.equal(dailyExtra({ dailyExtra: JSON.stringify({ date: '2020-01-01', count: 300 }) }), 0, 'תוספת של יום אחר לא נספרת');
    const keep = app.db.setting('dailyLimit');
    app.db.setSetting('dailyLimit', '0');
    assert.equal((await call('POST', '/api/queue/extra', { count: 100 })).status, 400, 'אין תוספת בלי תקרה');
    app.db.setSetting('dailyLimit', '500');
    assert.equal((await call('POST', '/api/queue/extra', { count: 0 })).status, 400);
    assert.equal((await ok('POST', '/api/queue/extra', { count: 500 })).dailyLimit, 1000);
    assert.equal((await ok('POST', '/api/queue/extra', { count: 250 })).dailyExtra, 750, 'מנות מצטברות');
    const q = await ok('GET', '/api/queue');
    assert.ok(q.dailyLimit === 1250 && q.dailyBase === 500 && q.dailyExtra === 750);
    assert.equal((await ok('POST', '/api/queue/extra', { reset: true })).dailyLimit, 500);
    app.db.setSetting('dailyLimit', keep || '0');
  }
  step('מנת שליחה נוספת להיום: מצטברת, מתאפסת למחרת, וניתנת לביטול');

  // --- גרסה 0.9.6: חסימת השרת אצל ספק אינה כתובת מתה ---
  {
    const { parseBounce: pb, applyBounce: ab, repairBlocked, bounceKind } = await import('../src/bounce.js');
    const dsn = (rcpt, status, diag) => `To: bounce@nekuda.test\r\n\r\nFinal-Recipient: rfc822; ${rcpt}\r\nStatus: ${status}\r\nDiagnostic-Code: smtp; ${diag}\r\n`;
    const MS = '550 5.7.511 Access denied, banned sender[157.230.17.150]. To request removal from this list please forward this message to delist@microsoft.com. [ZR1PEPF.eurprd05.prod.outlook.com]';
    const RATS = '554 5.7.1 Service unavailable; Client host [157.230.17.150] blocked using spam.spamrats.com';
    const FULL = "552-5.2.2 The recipient's inbox is out of storage space and inactive. - gsmtp";
    const GONE = '554 5.1.2 Recipient address rejected: User unknown';
    assert.equal(pb(dsn('a@hotmail.test', '5.7.511', MS)).type, 'block');
    assert.equal(pb(dsn('a@x.test', '5.7.1', RATS)).type, 'block');
    assert.equal(pb(dsn('a@gmail.test', '5.2.2', FULL)).type, 'soft');
    assert.equal(pb(dsn('a@x.test', '5.1.2', GONE)).type, 'hard');
    assert.deepEqual([MS, RATS, FULL, GONE].map(bounceKind), ['microsoft', 'list:spam.spamrats.com', 'full', 'unknown']);
    const l = (await ok('POST', '/api/lists', { name: 'חסימות' })).id;
    await ok('POST', '/api/import', { text: 'ms1@hotmail.test\nms2@hotmail.test\ngone@x.test\nok@x.test', listIds: [l] });
    const camp = await ok('POST', '/api/campaigns', { subject: 'חסימה' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'חסימה', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    for (let i = 0; i < 3; i++) await app.worker.tick();
    const sid = (e) => app.db.get('SELECT id FROM subscribers WHERE email=?', e).id;
    const st = (e) => app.db.get('SELECT status FROM subscribers WHERE email=?', e).status;
    const mark = (e, err) => app.db.run("UPDATE deliveries SET status='bounced', error=? WHERE campaign_id=? AND subscriber_id=?", err, camp.id, sid(e));
    // קפיצה חדשה מסוג חסימה: הנמען נשאר פעיל
    ab(app.db, pb(dsn('ms1@hotmail.test', '5.7.511', MS))); mark('ms1@hotmail.test', MS);
    assert.equal(st('ms1@hotmail.test'), 'active', 'חסימת השרת לא חוסמת את הנמען');
    // מצב ישן: נמען שכבר סומן כקפץ בגלל חסימה, ונמען שבאמת לא קיים
    app.db.run("INSERT INTO bounces(subscriber_id, campaign_id, type, detail, created_at) VALUES(?,?,?,?,?)", sid('ms2@hotmail.test'), camp.id, 'hard', MS, 1);
    app.db.run("UPDATE subscribers SET status='bounced' WHERE id=?", sid('ms2@hotmail.test')); mark('ms2@hotmail.test', MS);
    ab(app.db, pb(dsn('gone@x.test', '5.1.2', GONE))); mark('gone@x.test', GONE);
    assert.equal(repairBlocked(app.db), 1);
    assert.equal(st('ms2@hotmail.test'), 'active', 'נמען שנחסם בטעות שוחזר');
    assert.equal(st('gone@x.test'), 'bounced', 'כתובת שלא קיימת נשארת חסומה');
    assert.equal(repairBlocked(app.db), 0, 'התיקון לא חוזר על עצמו');
    const stats = await ok('GET', `/api/campaigns/${camp.id}/stats`);
    assert.deepEqual(stats.bounceKinds, [{ kind: 'microsoft', n: 2 }, { kind: 'unknown', n: 1 }]);
    const before = received.length;
    assert.equal((await ok('POST', `/api/campaigns/${camp.id}/requeue-blocked`, {})).queued, 2);
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 2, 'רק מי שנחסם מקבל שוב');
    assert.equal((await ok('POST', `/api/campaigns/${camp.id}/requeue-blocked`, {})).queued, 0);
  }
  step('חסימת השרת אצל ספק: הנמען נשאר פעיל, שחזור של מי שנחסם בטעות, והחזרה לתור');

  // --- גרסה 0.9.7: שליחה רק לדומיינים מסוימים ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'סינון ספקים' })).id;
    await ok('POST', '/api/import', { text: 'g1@gmail.com\nG2@Gmail.com\no1@hotmail.com\nw1@walla.co.il\nfake@notgmail.com', listIds: [l] });
    const camp = await ok('POST', '/api/campaigns', { subject: 'סינון' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'סינון', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    assert.equal((await call('POST', '/api/queue/domains', { domains: '!!!' })).status, 400);
    assert.deepEqual((await ok('POST', '/api/queue/domains', { domains: '@Gmail.com; googlemail.com' })).domains, ['gmail.com', 'googlemail.com']);
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    let before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 2, 'רק נמעני Gmail קיבלו');
    const q = await ok('GET', '/api/queue');
    assert.equal(q.pendingMatching, 0);
    assert.equal(q.campaigns.find((c) => c.id === camp.id).pending, 3, 'השאר ממתינים בתור והגליון לא נסגר');
    assert.equal((await ok('GET', `/api/campaigns/${camp.id}`)).status, 'sending');
    assert.deepEqual((await ok('POST', '/api/queue/domains', { domains: '' })).domains, []);
    before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 3, 'אחרי ביטול הסינון השאר מקבלים, בלי כפילויות');
    assert.equal((await ok('GET', `/api/campaigns/${camp.id}`)).status, 'sent');
  }
  step('שליחה רק לדומיינים מסוימים: השאר מחכים בתור עד ביטול הסינון');

  // --- גרסה 0.9.8: דוח שליחה ב-Excel, והסבר למה השליחה לא מתקדמת ---
  {
    const zlib = await import('node:zlib');
    const { buildXlsx } = await import('../src/xlsx.js');
    const unzip = (buf) => { const out = {}; let p = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); const n = buf.readUInt16LE(p + 10); let cd = buf.readUInt32LE(p + 16);
      for (let i = 0; i < n; i++) { const size = buf.readUInt32LE(cd + 20), nl = buf.readUInt16LE(cd + 28), el = buf.readUInt16LE(cd + 30), cl = buf.readUInt16LE(cd + 32), off = buf.readUInt32LE(cd + 42);
        const name = buf.toString('utf8', cd + 46, cd + 46 + nl); const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
        const data = zlib.inflateRawSync(buf.subarray(start, start + size)); assert.equal(zlib.crc32(data) >>> 0, buf.readUInt32LE(cd + 16), 'סכום ביקורת'); out[name] = data.toString('utf8'); cd += 46 + nl + el + cl; }
      return out; };
    const tiny = unzip(buildXlsx([{ name: 'א/ב', rows: [['כותרת'], ['a & <b>', 5]] }, { name: 'א ב', rows: [['x']] }]));
    assert.ok(tiny['xl/workbook.xml'].includes('name="א ב"') && tiny['xl/workbook.xml'].includes('name="א ב 2"'), 'שמות גליונות חוקיים וייחודיים');
    assert.ok(tiny['xl/worksheets/sheet1.xml'].includes('a &amp; &lt;b&gt;') && tiny['xl/worksheets/sheet1.xml'].includes('<v>5</v>') && tiny['xl/worksheets/sheet1.xml'].includes('rightToLeft="1"'));
    // דוח על הגליון מבדיקת החסימות: שני נמעני Microsoft שקיבלו בסוף, אחד שלא קיים ואחד רגיל
    const camp = app.db.get("SELECT id FROM campaigns WHERE subject='חסימה'");
    const sid = app.db.get("SELECT id FROM subscribers WHERE email='ok@x.test'").id;
    app.db.run('UPDATE deliveries SET opened_at=?, opens=3, clicked_at=?, clicks=1, unsubscribed_at=? WHERE campaign_id=? AND subscriber_id=?', 1796300000, 1796300100, 1796300200, camp.id, sid);
    const res = await call('GET', `/api/campaigns/${camp.id}/report.xlsx`);
    assert.equal(res.status, 200);
    const raw = await fetch(`${base}/api/campaigns/${camp.id}/report.xlsx`, { headers: { cookie } });
    assert.match(raw.headers.get('content-type'), /spreadsheetml/);
    const book = unzip(Buffer.from(await raw.arrayBuffer()));
    const names = [...book['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(names.slice(0, 5), ['סיכום', 'כל הנמענים', 'פתחו', 'לא פתחו', 'לחצו']);
    assert.ok(names.includes('נחסמו אצל הספק') && names.includes('לפי ספק דואר') && names.includes('לפי יום') && names.includes('מי לחץ על מה') && names.length === 24);
    const sheetOf = (n) => book[`xl/worksheets/sheet${names.indexOf(n) + 1}.xml`];
    const rowsIn = (n) => (sheetOf(n).match(/<row /g) || []).length - 1;
    assert.equal(rowsIn('כל הנמענים'), 4);
    assert.equal(rowsIn('פתחו'), 1); assert.ok(sheetOf('פתחו').includes('ok@x.test'));
    assert.equal(rowsIn('הסירו את עצמם'), 1);
    assert.equal(rowsIn('קפצו - כתובת לא קיימת'), 1); assert.ok(sheetOf('קפצו - כתובת לא קיימת').includes('gone@x.test'));
    assert.equal(rowsIn('לא פתחו'), 2, 'מי שקיבל ולא פתח');
    assert.ok(sheetOf('סיכום').includes('סך הנמענים בגליון') && sheetOf('לפי ספק דואר').includes('Microsoft (Outlook, Hotmail, Live)'));
    // הסבר למה השליחה לא מתקדמת
    const l = (await ok('POST', '/api/lists', { name: 'הסבר' })).id;
    await ok('POST', '/api/import', { text: 'why1@hotmail.com\nwhy2@walla.co.il', listIds: [l] });
    const c2 = await ok('POST', '/api/campaigns', { subject: 'הסבר' });
    await ok('PUT', `/api/campaigns/${c2.id}`, { subject: 'הסבר', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', '/api/queue/domains', { domains: 'gmail.com' });
    await ok('POST', `/api/campaigns/${c2.id}/send`, {});
    await app.worker.tick();
    let q = await ok('GET', '/api/queue');
    assert.ok(q.why.some((w) => w.includes('הסינון לספקים פעיל') && w.includes('2 הממתינים')), 'מוסבר שהסינון עוצר את השליחה');
    assert.deepEqual(q.pendingProviders.map((p) => p.domain).sort(), ['hotmail.com', 'walla.co.il']);
    await ok('POST', '/api/queue/domains', { domains: '' });
    await ok('POST', `/api/campaigns/${c2.id}/pause`, {});
    q = await ok('GET', '/api/queue');
    assert.ok(q.why.some((w) => w.includes('מושהה')));
    await ok('POST', `/api/campaigns/${c2.id}/resume`, {});
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.deepEqual((await ok('GET', '/api/queue')).why.filter((w) => !w.includes('אין כרגע גליון')), []);
  }
  step('דוח שליחה ב-Excel עם כל הפילוחים, והסבר למה השליחה לא מתקדמת');

  // --- גרסה 0.9.9: שליחת גליון לרשימה נוספת ---
  {
    const a = (await ok('POST', '/api/lists', { name: 'רשימה א' })).id; const b = (await ok('POST', '/api/lists', { name: 'רשימה ב' })).id;
    await ok('POST', '/api/import', { text: 'both@add.test\nonlya@add.test', listIds: [a] });
    await ok('POST', '/api/import', { text: 'both@add.test\nonlyb1@add.test\nonlyb2@add.test', listIds: [b] });
    const camp = await ok('POST', '/api/campaigns', { subject: 'רשימה נוספת' });
    assert.equal((await call('POST', `/api/campaigns/${camp.id}/add-lists`, { listIds: [b] })).status, 409, 'בטיוטה בוחרים רשימות בעריכה');
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'רשימה נוספת', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [a] });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    let before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 2);
    assert.equal((await ok('GET', `/api/campaigns/${camp.id}`)).status, 'sent');
    assert.equal((await call('POST', `/api/campaigns/${camp.id}/add-lists`, { listIds: [] })).status, 400);
    const r = await ok('POST', `/api/campaigns/${camp.id}/add-lists`, { listIds: [b, 999999] });
    assert.equal(r.added, 2, 'רק מי שלא קיבל מתווסף');
    before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 2, 'מי שנמצא בשתי הרשימות לא מקבל פעמיים');
    const done = await ok('GET', `/api/campaigns/${camp.id}`);
    assert.equal(done.status, 'sent'); assert.deepEqual(done.listIds.sort(), [a, b].sort());
    const again = await ok('POST', `/api/campaigns/${camp.id}/add-lists`, { listIds: [b] });
    assert.equal(again.added, 0);
    assert.equal((await ok('GET', `/api/campaigns/${camp.id}`)).status, 'sent', 'בלי נמענים חדשים הגליון נשאר סגור');
    // גליון מושהה נשאר מושהה
    await ok('POST', '/api/import', { text: 'late@add.test', listIds: [a] });
    const c2 = await ok('POST', '/api/campaigns', { subject: 'מושהה' });
    await ok('PUT', `/api/campaigns/${c2.id}`, { subject: 'מושהה', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [a] });
    await ok('POST', `/api/campaigns/${c2.id}/send`, {}); await ok('POST', `/api/campaigns/${c2.id}/pause`, {});
    const p = await ok('POST', `/api/campaigns/${c2.id}/add-lists`, { listIds: [b] });
    assert.ok(p.paused && p.added === 2);
    assert.equal((await ok('GET', `/api/campaigns/${c2.id}`)).status, 'paused');
    await ok('POST', `/api/campaigns/${c2.id}/resume`, {});
    for (let i = 0; i < 3; i++) await app.worker.tick();
  }
  step('שליחת גליון לרשימה נוספת בלי כפילויות');

  // --- גרסה 0.9.10: תוצאות סקר בדוח ה-Excel ---
  {
    const zlib = await import('node:zlib');
    const unzip = (buf) => { const out = {}; const p = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); const n = buf.readUInt16LE(p + 10); let cd = buf.readUInt32LE(p + 16);
      for (let i = 0; i < n; i++) { const size = buf.readUInt32LE(cd + 20), nl = buf.readUInt16LE(cd + 28), el = buf.readUInt16LE(cd + 30), cl = buf.readUInt16LE(cd + 32), off = buf.readUInt32LE(cd + 42);
        const name = buf.toString('utf8', cd + 46, cd + 46 + nl); const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
        out[name] = zlib.inflateRawSync(buf.subarray(start, start + size)).toString('utf8'); cd += 46 + nl + el + cl; }
      return out; };
    const l = (await ok('POST', '/api/lists', { name: 'סקר' })).id;
    await ok('POST', '/api/import', { text: 'v1@poll.test\nv2@poll.test\nv3@poll.test', listIds: [l] });
    const design = defaultDesign();
    design.blocks.push({ type: 'poll', pid: 'p1', question: 'איזה ספר תרצו?', options: ['ספורנו', 'רש"י', 'רמב"ן'] });
    const camp = await ok('POST', '/api/campaigns', { subject: 'עם סקר' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'עם סקר', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design, html: '', listIds: [l] });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    for (let i = 0; i < 3; i++) await app.worker.tick();
    const sid = (e) => app.db.get('SELECT id FROM subscribers WHERE email=?', e).id;
    const pid = JSON.parse(app.db.get('SELECT design FROM campaigns WHERE id=?', camp.id).design).blocks.find((b) => b.type === 'poll').pid;
    app.db.run('INSERT INTO poll_votes(campaign_id, poll, subscriber_id, answer, created_at) VALUES(?,?,?,?,?)', camp.id, pid, sid('v1@poll.test'), 0, 1796300000);
    app.db.run('INSERT INTO poll_votes(campaign_id, poll, subscriber_id, answer, created_at) VALUES(?,?,?,?,?)', camp.id, pid, sid('v2@poll.test'), 2, 1796300500);
    app.db.run('UPDATE deliveries SET opened_at=1796290000, opens=1 WHERE campaign_id=?', camp.id);
    const raw = await fetch(`${base}/api/campaigns/${camp.id}/report.xlsx`, { headers: { cookie } });
    const book = unzip(Buffer.from(await raw.arrayBuffer()));
    const names = [...book['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
    const sheetOf = (n) => book[`xl/worksheets/sheet${names.indexOf(n) + 1}.xml`];
    const rowsIn = (n) => (sheetOf(n).match(/<row /g) || []).length - 1;
    assert.ok(['תוצאות הסקר', 'מי ענה מה בסקר', 'ענו על הסקר', 'פתחו ולא ענו על הסקר'].every((n) => names.includes(n)) && names.length === 24);
    const res = sheetOf('תוצאות הסקר');
    assert.ok(res.includes('איזה ספר תרצו?') && res.includes('ספורנו') && res.includes('רמב&quot;ן') === false && res.includes('רמב"ן') && res.includes('סך המצביעים'));
    assert.equal(rowsIn('מי ענה מה בסקר'), 2); assert.ok(sheetOf('מי ענה מה בסקר').includes('v2@poll.test') && sheetOf('מי ענה מה בסקר').includes('רמב"ן'));
    assert.equal(rowsIn('ענו על הסקר'), 2); assert.equal(rowsIn('פתחו ולא ענו על הסקר'), 1);
    assert.ok(sheetOf('כל הנמענים').includes('איזה ספר תרצו?: ספורנו') && sheetOf('סיכום').includes('ענו על סקר'));
  }
  step('דוח Excel: תוצאות הסקר ומי בחר בכל תשובה');

  // --- גרסה 0.9.11: תיקון שגיאות הקלדה בדומיינים ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'דומיינים' })).id; const l2 = (await ok('POST', '/api/lists', { name: 'דומיינים 2' })).id;
    await ok('POST', '/api/import', { text: 'dan@gmaii.com\nruth@gmai1.com\nDup@Gmaii.com\nnoa@gmial.com\nreal@mail.com\nmaybe@gmsail.com', listIds: [l] });
    await ok('POST', '/api/import', { text: 'dup@gmail.com', listIds: [l2] });
    const camp = await ok('POST', '/api/campaigns', { subject: 'דומיינים' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'דומיינים', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', '/api/queue/domains', { domains: 'gmail.com' });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    await app.worker.tick();
    const sid = (e) => app.db.get('SELECT id FROM subscribers WHERE email=?', e)?.id;
    // דן כבר "קפץ" בגלל הדומיין השגוי
    app.db.run("UPDATE subscribers SET status='bounced' WHERE id=?", sid('dan@gmaii.com'));
    app.db.run("UPDATE deliveries SET status='bounced', error='550 5.1.2 bad domain' WHERE campaign_id=? AND subscriber_id=?", camp.id, sid('dan@gmaii.com'));
    const found = (await ok('GET', '/api/subscribers/domain-fixes')).fixes;
    const f = (d) => found.find((x) => x.from === d);
    assert.ok(f('gmaii.com').count === 2 && f('gmaii.com').to === 'gmail.com' && f('gmaii.com').sure && f('gmai1.com').sure && f('gmial.com').sure);
    assert.ok(!f('mail.com') && !f('gmail.com'), 'דומיין אמיתי לא מוצע לתיקון');
    assert.ok(f('gmsail.com') && f('gmsail.com').to === 'gmail.com');
    assert.equal((await call('POST', '/api/subscribers/domain-fixes', { fixes: [{ from: 'x', to: '!!' }] })).status, 400);
    const r = await ok('POST', '/api/subscribers/domain-fixes', { fixes: [{ from: 'gmaii.com', to: 'gmail.com' }, { from: 'gmai1.com', to: 'gmail.com' }] });
    assert.deepEqual([r.changed, r.merged, r.reactivated, r.requeued], [2, 1, 1, 1]);
    assert.ok(sid('dan@gmail.com') && sid('ruth@gmail.com') && !sid('dan@gmaii.com') && !sid('Dup@Gmaii.com'));
    assert.equal(app.db.get('SELECT status FROM subscribers WHERE email=?', 'dan@gmail.com').status, 'active');
    assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM subscriptions WHERE subscriber_id=?', sid('dup@gmail.com')).n), 2, 'הרשימות של הכפילות עברו לנמען הקיים');
    const before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 2, 'אחרי התיקון הכתובות נשלחות כ-Gmail');
    assert.ok(received.slice(before).every((m) => /To: .*@gmail\.com/i.test(m.data)), 'נשלח לכתובת המתוקנת');
    await ok('POST', '/api/queue/domains', { domains: '' });
    for (let i = 0; i < 3; i++) await app.worker.tick();
  }
  step('תיקון דומיינים שגויים: זיהוי, מיזוג כפילויות, החזרה לפעילות ולתור');

  // --- גרסה 0.9.12: ניקוי כתובות פגומות ---
  {
    const { syntaxProblem } = await import('../src/cleanup.js');
    assert.equal(syntaxProblem('ok.name+tag@example.co.il'), '');
    for (const bad of ['a@b', 'x..y@gmail.com', '.x@gmail.com', 'x.@gmail.com', 'a b@gmail.com', 'info@.yhy.org.il', 'w@gmail.c0m', 'a@lahak.01g', 'gmail.com@0527.m.p1', 'אבג@gmail.com']) assert.ok(syntaxProblem(bad), bad);
    const l = (await ok('POST', '/api/lists', { name: 'ניקוי' })).id;
    await ok('POST', '/api/import', { text: 'good@clean.test\ngone1@nowhere.dead\ngone2@nowhere.dead\nnomx@nomx.test\nnull@nullmx.test\naonly@aonly.test\nflaky@flaky.test', listIds: [l] });
    const now1 = Math.floor(Date.now() / 1000);
    app.db.run("INSERT INTO subscribers(email, name, status, created_at) VALUES('broken..addr@gmail.com', '', 'active', ?)", now1);
    const brokenId = app.db.get("SELECT id FROM subscribers WHERE email='broken..addr@gmail.com'").id;
    app.db.run('INSERT INTO subscriptions(subscriber_id, list_id, created_at) VALUES(?,?,?)', brokenId, l, now1);
    assert.equal((await call('GET', '/api/subscribers/cleanup/export.csv')).status, 409);
    await ok('POST', '/api/subscribers/cleanup/scan', {});
    let d; for (let i = 0; i < 100; i++) { d = await ok('GET', '/api/subscribers/cleanup'); if (!d.running) break; await new Promise((r) => setTimeout(r, 30)); }
    assert.ok(!d.running && d.exists);
    assert.ok(d.counts.invalid >= 1 && d.counts.nodomain >= 2 && d.counts.nomail >= 2, JSON.stringify(d.counts));
    assert.ok(d.unknown >= 1, 'דומיין שהבדיקה שלו נכשלה לא נחשב פגום');
    assert.ok(d.topDomains.some((t) => t.domain === 'nowhere.dead' && t.n === 2));
    const csvRes = await fetch(`${base}/api/subscribers/cleanup/export.csv`, { headers: { cookie } });
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('gone1@nowhere.dead') && csvText.includes('broken..addr@gmail.com') && !csvText.includes('good@clean.test') && !csvText.includes('aonly@aonly.test') && !csvText.includes('flaky@flaky.test'));
    const st = (e) => app.db.get('SELECT status FROM subscribers WHERE email=?', e)?.status;
    assert.equal((await call('POST', '/api/subscribers/cleanup/apply', { kinds: [], action: 'block' })).status, 400);
    const b = await ok('POST', '/api/subscribers/cleanup/apply', { kinds: ['nomail'], action: 'block' });
    assert.ok(b.affected >= 2 && st('nomx@nomx.test') === 'blocked' && st('null@nullmx.test') === 'blocked' && st('gone1@nowhere.dead') === 'active');
    assert.ok((await call('POST', '/api/subscribers/cleanup/apply', { kinds: ['nodomain', 'invalid'], action: 'delete' })).status >= 400, 'מחיקה דורשת את משפט האישור');
    assert.equal(st('gone1@nowhere.dead'), 'active');
    const delRes = await fetch(`${base}/api/subscribers/cleanup/apply`, { method: 'POST', headers: { cookie, 'X-Requested-With': 'nm', 'Content-Type': 'application/json', 'X-Confirm-Delete': encodeURIComponent('מאושר למחיקה') }, body: JSON.stringify({ kinds: ['nodomain', 'invalid'], action: 'delete' }) });
    assert.equal(delRes.status, 200);
    const del = { body: await delRes.json() };
    assert.ok(del.body.affected >= 3 && !st('gone1@nowhere.dead') && !st('gone2@nowhere.dead') && !st('broken..addr@gmail.com'));
    assert.ok(st('good@clean.test') === 'active' && st('aonly@aonly.test') === 'active' && st('flaky@flaky.test') === 'active', 'כתובות תקינות לא נפגעות');
    assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM subscriptions WHERE subscriber_id=?', brokenId).n), 0);
  }
  step('ניקוי כתובות פגומות: מבנה שגוי, דומיין שלא קיים או שלא מקבל דואר');

  // --- גרסה 0.9.13: הרשאת ייצוא נפרדת, וייצוא תוצאות סקר בלבד ---
  {
    const camp = app.db.get("SELECT id FROM campaigns WHERE subject='עם סקר'");
    const viewer = (await ok('POST', '/api/users', { username: 'viewer13', password: 'viewer-pass-123', role: 'user', perms: ['campaigns.view', 'stats.view'] })).id;
    const adminCookie = cookie;
    await ok('POST', '/api/login', { username: 'viewer13', password: 'viewer-pass-123' });
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/stats`)).status, 200, 'צפייה בנתונים מותרת');
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/people?kind=opened`)).status, 200);
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/report.xlsx`)).status, 403, 'בלי הרשאת ייצוא אין דוח מלא');
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/people.csv?kind=opened`)).status, 403, 'בלי הרשאת ייצוא אין ייצוא רשימות');
    const raw = await fetch(`${base}/api/campaigns/${camp.id}/polls.xlsx`, { headers: { cookie } });
    assert.equal(raw.status, 200);
    const buf = Buffer.from(await raw.arrayBuffer()); const text = buf.toString('latin1');
    assert.equal((text.match(/xl\/worksheets\/sheet\d+\.xml/g) || []).length, 4, 'שני גליונות בלבד (כל שם מופיע פעמיים בארכיון)');
    cookie = adminCookie;
    await ok('PUT', `/api/users/${viewer}`, { username: 'viewer13', role: 'user', active: true, perms: ['campaigns.view', 'stats.view', 'stats.export'] });
    await ok('POST', '/api/login', { username: 'viewer13', password: 'viewer-pass-123' });
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/report.xlsx`)).status, 200);
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/people.csv?kind=opened`)).status, 200);
    cookie = adminCookie;
    assert.equal((await call('GET', `/api/campaigns/${camp.id}/report.xlsx`)).status, 200, 'מנהל מערכת תמיד רשאי');
  }
  step('הרשאת ייצוא נפרדת: צופה מקבל רק את תוצאות הסקר');

  // --- גרסה 0.9.14: ייבוא כתובות להסרה ---
  {
    const a = (await ok('POST', '/api/lists', { name: 'הסרה א' })).id; const b = (await ok('POST', '/api/lists', { name: 'הסרה ב' })).id;
    await ok('POST', '/api/import', { text: 'rm1@rm.test\nrm2@rm.test\nrm3@rm.test\nkeep@rm.test', listIds: [a, b] });
    app.db.run("UPDATE subscribers SET status='bounced' WHERE email='rm3@rm.test'");
    const camp = await ok('POST', '/api/campaigns', { subject: 'הסרה' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'הסרה', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [a] });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    const st = (e) => app.db.get('SELECT status FROM subscribers WHERE email=?', e)?.status;
    const subsOf = (e) => Number(app.db.get('SELECT COUNT(*) n FROM subscriptions WHERE subscriber_id=(SELECT id FROM subscribers WHERE email=?)', e).n);
    assert.equal((await call('POST', '/api/import/remove', { text: '' })).status, 400);
    assert.equal((await call('POST', '/api/import/remove', { text: 'rm1@rm.test', mode: 'lists', listIds: [] })).status, 400);
    // הוצאה מרשימה אחת בלבד: נשאר פעיל
    const l = await ok('POST', '/api/import/remove', { text: 'RM1@rm.test', mode: 'lists', listIds: [b] });
    assert.ok(l.found === 1 && l.fromLists === 1 && st('rm1@rm.test') === 'active' && subsOf('rm1@rm.test') === 1);
    // הפיכה ללא פעילים
    const r = await ok('POST', '/api/import/remove', { text: 'email\nrm1@rm.test\nRm2@Rm.test\nrm3@rm.test\nnew@rm.test\nnot-an-email', mode: 'deactivate' });
    assert.deepEqual([r.changed, r.already, r.notFound, r.added, r.invalid], [2, 1, 1, 0, 1]);
    assert.ok(st('rm1@rm.test') === 'unsubscribed' && st('rm2@rm.test') === 'unsubscribed' && st('rm3@rm.test') === 'bounced' && st('keep@rm.test') === 'active' && !st('new@rm.test'));
    assert.deepEqual(r.missing, ['new@rm.test']);
    const before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal(received.length, before + 1, 'רק מי שנשאר פעיל מקבל את הגליון שבתור');
    assert.equal((await ok('GET', `/api/campaigns/${camp.id}`)).status, 'sent');
    // שמירת כתובות שלא קיימות כחסומות מראש
    const m = await ok('POST', '/api/import/remove', { text: 'new@rm.test', mode: 'deactivate', addMissing: true });
    assert.ok(m.added === 1 && st('new@rm.test') === 'unsubscribed');
    await ok('POST', '/api/import', { text: 'new@rm.test', listIds: [a] });
    assert.equal(st('new@rm.test'), 'unsubscribed', 'ייבוא רגיל לא מחזיר לפעיל כתובת שהוסרה');
  }
  step('ייבוא כתובות להסרה: ללא פעילים, או הוצאה מרשימות מסוימות');

  // --- גרסה 0.9.15: ייבוא הסרה גדול לא תוקע את השרת ---
  {
    assert.ok(app.db.get("SELECT 1 x FROM sqlite_master WHERE type='index' AND name='deliveries_subscriber'"), 'אינדקס משלוחים לפי נמען');
    const plan = app.db.all("EXPLAIN QUERY PLAN UPDATE deliveries SET status='skipped' WHERE subscriber_id=1 AND status='pending'").map((r) => r.detail).join(' ');
    assert.ok(/deliveries_subscriber/.test(plan) && !/SCAN deliveries(?! USING)/.test(plan), 'עדכון לפי נמען משתמש באינדקס: ' + plan);
    // 3,000 כתובות מול תור של 6,000 משלוחים: חייב להסתיים מהר
    const l = (await ok('POST', '/api/lists', { name: 'עומס' })).id;
    const many = Array.from({ length: 6000 }, (_, i) => `load${i}@load.test`);
    await ok('POST', '/api/import', { text: many.join('\n'), listIds: [l] });
    const camp = await ok('POST', '/api/campaigns', { subject: 'עומס' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'עומס', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {});
    const t0 = Date.now();
    const r = await ok('POST', '/api/import/remove', { text: '"email"\n' + many.slice(0, 3000).map((e) => `"${e}"`).join('\n'), mode: 'deactivate' });
    assert.equal(r.changed, 3000);
    assert.ok(Date.now() - t0 < 5000, `ההסרה ארכה ${Date.now() - t0} אלפיות שנייה`);
    assert.equal(Number(app.db.get("SELECT COUNT(*) n FROM deliveries WHERE campaign_id=? AND status='pending'", camp.id).n), 3000);
    await ok('POST', `/api/campaigns/${camp.id}/pause`, {});
  }
  step('ייבוא הסרה גדול מסתיים מהר (אינדקס משלוחים לפי נמען)');

  // --- גרסה 0.9.16: ביטול הסרה לפי קובץ ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'ביטול הסרה' })).id;
    const names = Array.from({ length: 12 }, (_, i) => `un${i}@undo.test`);
    await ok('POST', '/api/import', { text: names.join('\n'), listIds: [l] });
    const sid = (e) => app.db.get('SELECT id FROM subscribers WHERE email=?', e).id;
    const st = (e) => app.db.get('SELECT status FROM subscribers WHERE email=?', e).status;
    const camp = await ok('POST', '/api/campaigns', { subject: 'ביטול הסרה' });
    await ok('PUT', `/api/campaigns/${camp.id}`, { subject: 'ביטול הסרה', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', `/api/campaigns/${camp.id}/send`, {}); await ok('POST', `/api/campaigns/${camp.id}/pause`, {});
    // un0 הסיר את עצמו דרך קישור, un1 הוסר ידנית בעבר, un2 בהסרה מרוכזת ישנה (עם עוד כתובות)
    app.db.run("UPDATE subscribers SET status='unsubscribed', unsubscribed_at=1700000001 WHERE id=?", sid('un0@undo.test'));
    app.db.run('UPDATE deliveries SET unsubscribed_at=1700000001 WHERE campaign_id=? AND subscriber_id=?', camp.id, sid('un0@undo.test'));
    app.db.run("UPDATE subscribers SET status='unsubscribed', unsubscribed_at=1700000777 WHERE id=?", sid('un1@undo.test'));
    const file = '"email"\n' + names.map((n) => `"${n}"`).join('\n') + '\n"new1@undo.test"\n"new2@undo.test"';
    const r = await ok('POST', '/api/import/remove', { text: file, mode: 'deactivate', addMissing: true });
    assert.deepEqual([r.changed, r.already, r.added], [10, 2, 2]);
    assert.equal(Number(app.db.get("SELECT COUNT(*) n FROM deliveries WHERE campaign_id=? AND status='skipped'", camp.id).n), 10);
    const pre = await ok('POST', '/api/import/restore', { text: file });
    assert.ok(pre.preview && pre.removed === 14 && pre.self === 1 && pre.single === 1);
    assert.equal(pre.batches.length, 1); assert.equal(pre.batches[0].n, 12, 'עשרה שהוסרו ושניים שנשמרו כחסומים מראש');
    assert.equal(st('un5@undo.test'), 'unsubscribed', 'תצוגה מקדימה לא משנה כלום');
    assert.equal((await call('POST', '/api/import/restore', { text: file, stamps: [123] })).status, 400);
    const done = await ok('POST', '/api/import/restore', { text: file, stamps: [pre.batches[0].at] });
    assert.deepEqual([done.restored, done.requeued], [12, 10]);
    assert.ok(st('un5@undo.test') === 'active' && st('new1@undo.test') === 'active');
    assert.ok(st('un0@undo.test') === 'unsubscribed' && st('un1@undo.test') === 'unsubscribed', 'מי שהסיר את עצמו או הוסר בנפרד נשאר מוסר');
    assert.equal(Number(app.db.get("SELECT COUNT(*) n FROM deliveries WHERE campaign_id=? AND status='skipped'", camp.id).n), 0, 'מי שחזר לפעיל חזר גם לתור');
    assert.equal((await ok('POST', '/api/import/restore', { text: file })).batches.length, 0);
  }
  step('ביטול הסרה לפי קובץ: מחזיר רק את מי שהוסר בפעולה מרוכזת');

  // --- גרסה 0.9.17: כוכבית מפרידה ממורכזת בדיוק ---
  {
    const d = defaultDesign();
    const html = (h) => { d.blocks = [{ type: 'text', html: h }]; return renderDesign(d, {}); };
    let out = html('<p>א</p><ul><li style="text-align: center;">*</li></ul><p>ב</p>');
    assert.ok(!/<ul|<li/.test(out) && out.includes('<p style="margin:0 0 1em 0;text-align:center;">*</p>'), 'כוכבית בודדת ברשימה הופכת לפסקה ממורכזת');
    out = html('<ol><li><b>* * *</b></li></ol>');
    assert.ok(!/<ol|<li/.test(out) && out.includes('<b>* * *</b></p>'));
    out = html('<blockquote style="margin: 0 40px 0 0; border: none; padding: 0px;"><p style="text-align: center;">*</p><div style="text-align: center;"><b>ייחודיות</b></div></blockquote>');
    assert.ok(!out.includes('<blockquote') && out.includes('ייחודיות'), 'הזחה סביב תוכן ממורכז מוסרת');
    out = html('<blockquote style="margin: 0 40px 0 0;"><blockquote style="margin: 0 40px 0 0;"><p style="text-align: center;">*</p></blockquote></blockquote>');
    assert.ok(!out.includes('<blockquote'), 'גם הזחה כפולה');
    out = html('<blockquote style="margin: 0 40px 0 0;"><p>ציטוט מוזח רגיל</p></blockquote><ul><li>פריט ראשון</li><li>*</li></ul><ul><li>מילה</li></ul>');
    assert.ok(out.includes('<blockquote') && (out.match(/<ul/g) || []).length === 2 && out.includes('<li>*</li>'), 'הזחה ורשימה רגילות לא משתנות');
  }
  step('כוכבית מפרידה בתוך הזחה או רשימה מתיישרת למרכז האמיתי');

  // --- גרסה 0.9.18: דף פתוח יודע שהשרת עודכן ---
  {
    const meta = await fetch(`${base}/api/meta`);
    assert.match(meta.headers.get('x-nm-version') || '', /^\d+\.\d+\.\d+$/, 'גרסת המערכת נשלחת בכל תשובה');
    assert.equal(meta.headers.get('x-nm-version'), (await meta.json()).version);
    const js = await fetch(`${base}/builder.js`);
    assert.match(js.headers.get('cache-control') || '', /no-store/, 'קוד הממשק לא נשמר במטמון');
    assert.ok((await js.text()).includes('✻ מפריד'));
  }
  step('דף פתוח מזהה עדכון גרסה, וקוד הממשק לא נשמר במטמון');

  // --- גרסה 0.9.19: כוכבית מפרידה שמורכזה ידנית ברווחים ---
  {
    const d = defaultDesign();
    const html = (h) => { d.blocks = [{ type: 'text', html: h }]; return renderDesign(d, {}); };
    const nb = '&nbsp;'.repeat(40);
    let out = html(`<p>טקסט</p><p style="text-align: justify;">${nb} ${nb}*</p><p>המשך</p>`);
    assert.ok(/<p style="margin:0 0 1em 0;text-align:center;">\*<\/p>/.test(out) && !out.includes(nb), 'רווחים שנוספו ידנית מוסרים והכוכבית ממורכזת');
    out = html(`<div>\u00a0\u00a0\u00a0 \u00a0\u00a0<b>*</b>&nbsp;&nbsp;<br></div>`);
    assert.ok(/text-align:center;"><b>\*<\/b><\/p>/.test(out));
    out = html('<p dir="ltr" style="text-align: left; margin-right: 80px; line-height: 2;">* &nbsp; * &nbsp; *</p>');
    assert.ok(/text-align:center;line-height: 2;">\* \* \*<\/p>/.test(out) && !/margin-right|text-align: left/.test(out), 'נשאר רק עיצוב שלא מזיז לרוחב');
    out = html('<p>* הערה שמתחילה בכוכבית</p><p>מחיר: 5 - 7</p><p style="text-align: left;">-</p>');
    assert.ok(out.includes('* הערה שמתחילה בכוכבית') && out.includes('מחיר: 5 - 7'), 'פסקה עם טקסט לא משתנה');
  }
  step('כוכבית מפרידה ממורכזת גם אם הוזזה ידנית ברווחים');

  // --- גרסה 0.9.20: שורות ריקות סביב המפריד לא יוצרות רווח גדול ---
  {
    const d = defaultDesign();
    const html = (h) => { d.blocks = [{ type: 'text', html: h }]; return renderDesign(d, {}); };
    let out = html('<p>לפני</p><p><br></p><p style="text-align:center">*</p><p><br></p><p>&nbsp;</p><div><br></div><p><b>כותרת</b></p><p><br></p><p>אחרי</p>');
    assert.ok(/לפני<\/p><p style="margin:0 0 1em 0;text-align:center;">\*<\/p><p style="margin:0 0 1em 0;"><b>כותרת/.test(out), 'שורות ריקות צמודות למפריד מוסרות');
    assert.ok(/כותרת<\/b><\/p><p style="margin:0 0 1em 0;"><br><\/p>/.test(out), 'שורה ריקה שלא צמודה למפריד נשארת');
    out = html('<p>לפני</p><p style="text-align:center; margin-top: 30px; margin-bottom: 40px;">*</p><p><br></p><p>אחרי</p>');
    assert.ok(/margin-top: 30px;margin-bottom: 40px;">\*<\/p><p[^>]*>אחרי/.test(out), 'רווח לפני/אחרי שנקבע למפריד נשמר');
    const js = await (await fetch(`${base}/builder.js`)).text();
    assert.ok(js.includes('at.replaceWith(star)'), 'הכפתור לא מוסיף שורה ריקה מיותרת');
  }
  step('מפריד בלי רווח גדול: שורות ריקות שצמודות אליו מוסרות');

  // --- גרסה 0.9.21: עריכה של גליון מושהה מגיעה למי שעדיין ממתין ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'עריכה באמצע' })).id;
    await ok('POST', '/api/import', { text: 'mid1@x.test\nmid2@x.test', listIds: [l] });
    const c = await ok('POST', '/api/campaigns', { subject: 'באמצע' });
    const design = (txt) => { const d = defaultDesign(); d.blocks = [{ type: 'text', html: `<p>${txt}</p>` }, { type: 'button', text: txt === 'נוסח חדש' ? 'פנייה למחבר' : 'כפתור ישן', href: 'https://example.test/' + (txt === 'נוסח חדש' ? 'new' : 'old') }]; return d; };
    const save = (txt) => ok('PUT', `/api/campaigns/${c.id}`, { subject: 'באמצע', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: design(txt), html: '', listIds: [l] });
    await save('נוסח ישן');
    await ok('POST', `/api/campaigns/${c.id}/send`, {});
    await ok('POST', `/api/campaigns/${c.id}/pause`, {});
    await save('נוסח חדש');
    await ok('POST', `/api/campaigns/${c.id}/resume`, {});
    const before = received.length;
    for (let i = 0; i < 3; i++) await app.worker.tick();
    const got = received.slice(before).filter((m) => /mid[12]@x\.test/.test(JSON.stringify(m.to || m.rcpt || '') + m.data));
    assert.equal(got.length, 2);
    const bodyOf = (m) => decodeParts(m.data).join('\n');
    for (const m of got) { const b = bodyOf(m); assert.ok(b.includes('נוסח חדש') && b.includes('פנייה למחבר'), 'מי שממתין מקבל את הגרסה שנערכה'); assert.ok(!b.includes('נוסח ישן') && !b.includes('כפתור ישן'), 'הנוסח הישן לא נשלח'); }
  }
  step('עריכת גליון מושהה: מי שעדיין ממתין מקבל את הגרסה המעודכנת');

  // --- גרסה 0.9.22: שליחה לכולם חוץ מכתובות של מיקרוסופט ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'בלי מיקרוסופט' })).id;
    const ms = ['m1@hotmail.co.il', 'm2@outlook.com', 'm3@live.com', 'm4@msn.com', 'm5@windowslive.com', 'M6@HOTMAIL.COM'];
    const rest = ['r1@gmail.com', 'r2@walla.co.il', 'r3@alive.com', 'r4@liveperson.com', 'r5@myoutlook.org'];
    await ok('POST', '/api/import', { text: [...ms, ...rest].join('\n'), listIds: [l] });
    const c = await ok('POST', '/api/campaigns', { subject: 'בלי מיקרוסופט' });
    await ok('PUT', `/api/campaigns/${c.id}`, { subject: 'בלי מיקרוסופט', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', '/api/queue/domains', { domains: 'gmail.com' });
    const r = await ok('POST', '/api/queue/domains', { skipMicrosoft: true });
    assert.ok(r.skipMicrosoft && r.domains.length === 0, 'הסינון ההפוך מבטל את הסינון לדומיינים');
    await ok('POST', `/api/campaigns/${c.id}/send`, {});
    for (let i = 0; i < 3; i++) await app.worker.tick();
    let st = (await ok('GET', `/api/campaigns/${c.id}`));
    assert.equal(st.stats.sent, rest.length, 'נשלח לכל מי שאינו מיקרוסופט, כולל דומיינים שרק דומים בשם');
    assert.equal(st.stats.pending, ms.length, 'כתובות מיקרוסופט נשארות בתור');
    assert.equal(st.status, 'sending', 'הגליון לא מסתיים כל עוד יש ממתינים');
    let q = await ok('GET', '/api/queue');
    assert.ok(q.skipMicrosoft && q.pendingTotal - q.pendingMatching >= ms.length, JSON.stringify([q.skipMicrosoft, q.pendingMatching, q.pendingTotal]));
    assert.ok(q.why.some((w) => w.includes('הכל חוץ ממיקרוסופט')), 'מוסבר למה השליחה עומדת');
    // מעבר לסינון דומיינים מבטל את הסינון ההפוך, וביטול מלא משחרר את כולם
    assert.equal((await ok('POST', '/api/queue/domains', { domains: 'gmail.com' })).skipMicrosoft, false);
    assert.equal((await ok('GET', '/api/queue')).skipMicrosoft, false);
    await ok('POST', '/api/queue/domains', { domains: '' });
    for (let i = 0; i < 3; i++) await app.worker.tick();
    st = await ok('GET', `/api/campaigns/${c.id}`);
    assert.equal(st.stats.sent, ms.length + rest.length); assert.equal(st.status, 'sent');
    const js = await (await fetch(`${base}/app.js`)).text();
    assert.ok(js.includes('הכל חוץ ממיקרוסופט'));
  }
  step('שליחה לכולם חוץ מכתובות של מיקרוסופט');

  // --- גרסה 0.9.23: אזהרה כששני גליונות נשלחים במקביל ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'במקביל' })).id;
    await ok('POST', '/api/import', { text: 'par1@x.test\npar2@x.test\npar3@x.test', listIds: [l] });
    const mk = async (subject) => { const c = await ok('POST', '/api/campaigns', { subject }); await ok('PUT', `/api/campaigns/${c.id}`, { subject, preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] }); return c; };
    const a = await mk('במקביל א'); const b = await mk('במקביל ב');
    await ok('POST', '/api/queue/domains', { domains: 'nowhere.test' });
    await ok('POST', `/api/campaigns/${a.id}/send`, {});
    assert.equal((await ok('GET', '/api/queue')).pendingInSeveral, 0, 'גליון אחד בשליחה: אין חפיפה');
    await ok('POST', `/api/campaigns/${b.id}/send`, {});
    assert.equal((await ok('GET', '/api/queue')).pendingInSeveral, 3, 'שלושה נמענים ממתינים לשני הגליונות');
    await ok('POST', `/api/campaigns/${b.id}/pause`, {});
    assert.equal((await ok('GET', '/api/queue')).pendingInSeveral, 0, 'אחרי השהיית אחד מהם אין חפיפה');
    await ok('POST', '/api/queue/domains', { domains: '' });
    for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.equal((await ok('GET', `/api/campaigns/${a.id}`)).stats.sent, 3);
    assert.equal((await ok('GET', `/api/campaigns/${b.id}`)).stats.sent, 0, 'הגליון המושהה לא נשלח');
    const js = await (await fetch(`${base}/app.js`)).text();
    assert.ok(js.includes('גליונות נשלחים במקביל') && js.includes("several('מנת השליחה')"));
  }
  step('אזהרה כששני גליונות נשלחים במקביל, וגליון מושהה לא נשלח');

  // --- גרסה 0.9.24: תבניות גליון (מבנה קבוע) ---
  {
    const fixedDesign = () => { const d = defaultDesign(); d.settings.bg = '#101010'; d.blocks = [{ type: 'heading', text: 'כותרת קבועה', fixed: true }, { type: 'text', html: '<p>כאן כותבים</p>' }, { type: 'footer', text: 'תחתית קבועה', fixed: true }]; return d; };
    assert.deepEqual(await ok('GET', '/api/templates'), []);
    assert.equal((await call('POST', '/api/templates', { name: '', design: fixedDesign() })).status, 400);
    assert.equal((await call('POST', '/api/templates', { name: 'שבורה', design: { blocks: 'x' } })).status, 400);
    const t1 = await ok('POST', '/api/templates', { name: 'שבועי', design: fixedDesign(), isDefault: true });
    const t2 = await ok('POST', '/api/templates', { name: 'מיוחד', design: { ...fixedDesign(), blocks: [{ type: 'heading', text: 'מיוחד', fixed: true }] }, isDefault: true });
    let list = await ok('GET', '/api/templates');
    assert.deepEqual(list.map((t) => [t.name, t.isDefault, t.blocks]), [['מיוחד', true, 1], ['שבועי', false, 3]], 'רק תבנית אחת היא ברירת מחדל');
    await ok('PUT', `/api/templates/${t1.id}`, { isDefault: true });
    // גליון חדש רגיל נפתח עם ברירת המחדל, כולל העיצוב הכללי והסימון "קבוע"
    let c = await ok('POST', '/api/campaigns', { mode: 'blocks' });
    assert.equal(c.template, 'שבועי');
    let full = await ok('GET', `/api/campaigns/${c.id}`);
    assert.deepEqual(full.design.blocks.map((b) => [b.type, !!b.fixed]), [['heading', true], ['text', false], ['footer', true]]);
    assert.equal(full.design.settings.bg, '#101010');
    // תבנית שנבחרה במפורש, גליון ריק, תבנית מובנית ו-HTML לא מקבלים את ברירת המחדל
    c = await ok('POST', '/api/campaigns', { mode: 'blocks', templateId: t2.id });
    assert.equal((await ok('GET', `/api/campaigns/${c.id}`)).design.blocks[0].text, 'מיוחד');
    for (const body of [{ mode: 'blocks', template: 'blank' }, { mode: 'blocks', template: 'letter' }, { mode: 'html' }]) {
      const r = await ok('POST', '/api/campaigns', body);
      assert.equal(r.template, null);
      assert.ok(!JSON.stringify((await ok('GET', `/api/campaigns/${r.id}`)).design).includes('כותרת קבועה'));
    }
    // שינוי בתבנית לא משנה גליון שכבר נפתח ממנה; שינוי שם, ביטול ברירת מחדל ומחיקה
    await ok('PUT', `/api/templates/${t1.id}`, { name: 'שבועי חדש', design: { ...fixedDesign(), blocks: [{ type: 'heading', text: 'אחרת', fixed: true }] } });
    assert.equal((await ok('GET', `/api/campaigns/${full.id}`)).design.blocks[0].text, 'כותרת קבועה');
    assert.equal((await ok('GET', `/api/templates/${t1.id}`)).design.blocks[0].text, 'אחרת');
    await ok('PUT', `/api/templates/${t1.id}`, { isDefault: false });
    assert.equal((await ok('POST', '/api/campaigns', { mode: 'blocks' })).template, null, 'בלי ברירת מחדל נפתח גליון ריק');
    await ok('DELETE', `/api/templates/${t2.id}`);
    assert.equal((await call('POST', '/api/campaigns', { mode: 'blocks', templateId: t2.id })).status, 404);
    assert.deepEqual((await ok('GET', '/api/templates')).map((t) => t.name), ['שבועי חדש']);
    // הסימון "קבוע" לא משפיע על מה שנשלח
    assert.equal(renderDesign(fixedDesign(), {}), renderDesign({ ...fixedDesign(), blocks: fixedDesign().blocks.map(({ fixed, ...b }) => b) }, {}));
    const js = await (await fetch(`${base}/app.js`)).text(); const bj = await (await fetch(`${base}/builder.js`)).text();
    assert.ok(js.includes('ניהול תבניות') && js.includes('שמירה כתבנית') && bj.includes("'קבוע'"));
    await ok('DELETE', `/api/templates/${t1.id}`);
  }
  step('תבניות גליון: מבנה קבוע, ברירת מחדל לגליון חדש וניהול');

  // --- גרסה 0.9.25: תרגום הגליון לאידיש ולאנגלית, הגהה, אישור ודף מתורגם ---
  {
    const httpT = await import('node:http');
    const { segments, translateDesign, segKey, langButtons } = await import('../web/shared/translate.js');
    let breakOnce = false; const asked = [];
    const fakeT = httpT.createServer((req, res) => {
      let raw = ''; req.on('data', (ch) => { raw += ch; });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'GET') return res.end(JSON.stringify({ models: [{ name: 'models/gemini-3.8-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] }] }));
        const body = JSON.parse(raw);
        const tag = /Yiddish/.test(JSON.stringify(body.systemInstruction || '')) ? 'YI' : 'EN';
        const items = JSON.parse(body.contents[0].parts[0].text);
        asked.push({ tag, n: items.length });
        let out = items.map((x) => x.replace(/[\u05d0-\u05ea][\u05d0-\u05ea"']*/g, tag));
        if (breakOnce && items.length > 1) { breakOnce = false; out = out.slice(1); }
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(out) + '\n```' }] }, finishReason: 'STOP' }] }));
      });
    });
    process.env.GEMINI_BASE = `http://127.0.0.1:${await listen(fakeT)}`;
    try {
      const l = (await ok('POST', '/api/lists', { name: 'תרגום' })).id;
      await ok('POST', '/api/import', { text: 'tr1@x.test', listIds: [l] });
      const sb = await ok('POST', '/api/blocks', { name: 'תחתית משותפת', block: { type: 'footer', html: '<p>תחתית <a href="{{unsubscribe_url}}">להסרה</a></p>' }, synced: true });
      const mkDesign = (first = 'שלום לכולם') => { const d = defaultDesign(); d.blocks = [{ type: 'langs', yi: 'אויף אידיש', en: 'English', align: 'center' }, { type: 'heading', text: 'כותרת הגליון', align: 'right' },
        { type: 'text', html: `<p style="text-align: right;">${first} <b>מודגש</b> {{first_name}}</p><p style="text-align:center">*</p>` }, { type: 'button', text: 'לחצו כאן', href: 'https://example.test/x' }, { type: 'divider' }, { type: 'synced', ref: sb.id }]; return d; };
      const c = await ok('POST', '/api/campaigns', { mode: 'blocks', template: 'blank' });
      const put = (design) => ok('PUT', `/api/campaigns/${c.id}`, { subject: 'גליון לתרגום', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design, html: '', listIds: [l] });
      await put(mkDesign());
      // פירוק לקטעים: רק מה שיש בו מילים, כולל בלוק מסונכרן, בלי כפתורי השפה ובלי הכוכבית
      const segs = segments(mkDesign(), { [sb.id]: { type: 'footer', html: '<p>תחתית <a href="{{unsubscribe_url}}">להסרה</a></p>' } });
      assert.deepEqual(segs.map((x) => x.where), ['כותרת', 'טקסט', 'כפתור', 'תחתית']);
      assert.equal(segKey('א'), segKey('א')); assert.notEqual(segKey('א'), segKey('ב'));
      assert.deepEqual(langButtons(mkDesign()), ['yi', 'en']);
      let all = await ok('GET', `/api/campaigns/${c.id}/translations`);
      assert.deepEqual(all.hasButtons, ['yi', 'en']); assert.equal(all.problems.length, 2); assert.equal(all.langs[0].total, 4);
      assert.equal((await call('POST', `/api/campaigns/${c.id}/send`, {})).status, 409, 'אי אפשר לשלוח כשיש כפתורי שפה בלי תרגום');
      // בלי מפתח AI: הודעה ברורה. עם מפתח: תרגום אוטומטי
      assert.equal((await call('POST', `/api/campaigns/${c.id}/translations/en/auto`, { all: true })).status, 400);
      await ok('PUT', '/api/settings', { aiKey: 'good-key', aiModel: '' });
      let en = await ok('POST', `/api/campaigns/${c.id}/translations/en/auto`, { all: true });
      assert.deepEqual([en.done, en.missing, en.status, en.subject], [4, 0, 'draft', 'EN EN']);
      breakOnce = true; // תשובה במבנה שבור לקבוצה: המערכת מתרגמת קטע קטע
      const yi = await ok('POST', `/api/campaigns/${c.id}/translations/yi/auto`, { all: true });
      assert.deepEqual([yi.missing, yi.status], [0, 'draft']);
      assert.ok(asked.filter((a) => a.tag === 'YI' && a.n === 1).length >= 4, 'אחרי תשובה שבורה מתרגמים קטע קטע');
      let st = await ok('GET', `/api/campaigns/${c.id}/translations/en`);
      assert.equal(st.segs[1].text, '<p style="text-align: right;">EN EN <b>EN</b> {{first_name}}</p><p style="text-align:center">*</p>', 'תגים, עיצוב ותגי מיזוג נשמרים');
      assert.equal(st.url, '', 'תרגום שלא אושר לא מקבל כתובת');
      const tok = (lang) => app.db.get('SELECT token FROM translations WHERE campaign_id=? AND lang=?', c.id, lang).token;
      assert.equal((await fetch(`${base}/t/${tok('en')}`)).status, 404, 'תרגום שלא אושר לא מוצג לציבור');
      assert.equal((await call('POST', `/api/campaigns/${c.id}/send`, {})).status, 409, 'תרגום שלא אושר חוסם שליחה');
      // הגהה: תיקון קטע, נושא, ואישור
      st = await ok('PUT', `/api/campaigns/${c.id}/translations/en`, { subject: 'Weekly issue', segs: { [st.segs[0].k]: 'The <script>x</script>Title', [st.segs[2].k]: 'Click here' }, approve: true });
      assert.deepEqual([st.status, st.segs[0].text, st.segs[2].text, st.subject], ['approved', 'The Title', 'Click here', 'Weekly issue']);
      assert.match(st.url, /\/t\/[a-f0-9]{24}$/);
      await ok('PUT', `/api/campaigns/${c.id}/translations/yi`, { approve: true });
      assert.equal((await ok('GET', `/api/campaigns/${c.id}/translations`)).problems.length, 0);
      // הדף המתורגם: כיוון, שפה, יישור הפוך באנגלית, סרגל שפות, בלי כפתורי השפה ובלי העברית
      const page = await (await fetch(`${base}/t/${tok('en')}`)).text();
      assert.ok(/<html lang="en" dir="ltr">/.test(page) && page.includes('<title>Weekly issue</title>'));
      assert.ok(page.includes('The Title') && page.includes('Click here') && page.includes('EN <a'), 'גם הבלוק המסונכרן מתורגם');
      assert.ok(page.includes('text-align:left;">EN EN <b>EN</b>') && page.includes('text-align:left;color'), 'היישור מתהפך באנגלית');
      assert.ok(!page.includes('כותרת הגליון') && !page.includes('אויף אידיש</a></td>') && !page.includes('{{'));
      assert.ok(page.includes(`/t/${tok('en')}/he`) && page.includes(`/t/${tok('yi')}`) && page.includes('noindex'));
      const yiPage = await (await fetch(`${base}/t/${tok('yi')}`)).text();
      assert.ok(/<html lang="yi" dir="rtl">/.test(yiPage) && yiPage.includes('text-align: right;">YI YI'));
      const he = await (await fetch(`${base}/t/${tok('en')}/he`)).text();
      assert.ok(he.includes('כותרת הגליון') && he.includes(`/t/${tok('en')}"`) && he.includes(`/t/${tok('yi')}"`), 'בדף העברי יש כפתורים לשתי השפות');
      assert.equal((await fetch(`${base}/t/${'0'.repeat(24)}`)).status, 404);
      // הגליון השתנה אחרי התרגום: הקטע החדש חסר, השאר נשמרים, והשליחה נחסמת עד השלמה
      await put(mkDesign('טקסט שונה לגמרי'));
      all = await ok('GET', `/api/campaigns/${c.id}/translations`);
      assert.deepEqual(all.langs.map((x) => [x.lang, x.missing, x.status]), [['yi', 1, 'approved'], ['en', 1, 'approved']]);
      assert.equal(all.problems.length, 2);
      assert.equal((await call('PUT', `/api/campaigns/${c.id}/translations/en`, { approve: true })).status, 409);
      await ok('POST', `/api/campaigns/${c.id}/translations/en/auto`, {});
      await ok('POST', `/api/campaigns/${c.id}/translations/yi/auto`, {});
      st = await ok('GET', `/api/campaigns/${c.id}/translations/en`);
      assert.deepEqual([st.missing, st.segs[0].text, st.status], [0, 'The Title', 'draft'], 'השלמת חסרים שומרת תיקוני הגהה, ודורשת אישור מחדש');
      assert.equal((await call('POST', `/api/campaigns/${c.id}/send`, {})).status, 409);
      await ok('PUT', `/api/campaigns/${c.id}/translations/en`, { approve: true });
      await ok('PUT', `/api/campaigns/${c.id}/translations/yi`, { approve: true });
      // גליון שכבר בשליחה: השלמת קטעים לא מבטלת את האישור, כדי שהדף לא ייעלם לנמענים
      // (נבדק בהמשך, אחרי השליחה)
      // שליחה: המייל כולל את שני הכפתורים, והקישורים שלהם נספרים כמו כל קישור
      await ok('POST', `/api/campaigns/${c.id}/send`, {});
      const before = received.length;
      for (let i = 0; i < 3; i++) await app.worker.tick();
      const mail = decodeParts(received.slice(before).find((m) => m.data.includes('tr1@x.test')).data).join('\n');
      assert.ok(mail.includes('>אויף אידיש</a>') && mail.includes('>English</a>'));
      const links = app.db.all('SELECT url FROM links WHERE campaign_id=?', c.id).map((r) => r.url);
      assert.ok(links.some((u) => u.endsWith(`/t/${tok('en')}`)) && links.some((u) => u.endsWith(`/t/${tok('yi')}`)));
      // תיקון הגהה אחרי השליחה מופיע מיד בדף, והתרגום נשאר מאושר. ביטול אישור מסיר את הדף
      st = await ok('PUT', `/api/campaigns/${c.id}/translations/en`, { segs: { [st.segs[0].k]: 'Fixed title' } });
      assert.equal(st.status, 'approved');
      assert.ok((await (await fetch(`${base}/t/${tok('en')}`)).text()).includes('Fixed title'));
      await ok('PUT', `/api/campaigns/${c.id}/translations/en`, { unapprove: true });
      assert.equal((await fetch(`${base}/t/${tok('en')}`)).status, 404);
      // כפתור של שפה בלי תרגום מאושר לא מוצג; בלי בלוק כפתורים אין חסימה
      const one = renderDesign(mkDesign(), { langs: { yi: 'https://x.test/t/1' } });
      assert.ok(one.includes('>אויף אידיש</a>') && !one.includes('>English</a>'));
      assert.ok(!renderDesign(mkDesign(), {}).includes('אויף אידיש'));
      const c2 = await ok('POST', '/api/campaigns', { mode: 'blocks', template: 'blank' });
      assert.deepEqual((await ok('GET', `/api/campaigns/${c2.id}/translations`)).problems, []);
      const flipped = translateDesign({ settings: {}, blocks: [{ type: 'heading', text: 'א' }, { type: 'text', html: '<p>ב</p>', align: 'left' }] }, null, {}, 'en');
      assert.deepEqual([flipped.settings.dir, flipped.blocks[0].align, flipped.blocks[1].align], ['ltr', 'left', 'right']);
      assert.equal(translateDesign({ settings: {}, blocks: [{ type: 'heading', text: 'א' }] }, null, {}, 'yi').settings.dir, 'rtl');
      await ok('DELETE', `/api/campaigns/${c.id}/translations/yi`);
      assert.equal((await ok('GET', `/api/campaigns/${c.id}/translations`)).langs[0].exists, false);
      const js = await (await fetch(`${base}/app.js`)).text(); const bj = await (await fetch(`${base}/builder.js`)).text();
      assert.ok(js.includes('translationsDialog') && js.includes('proofreadDialog') && bj.includes('כפתורי שפה'));
      assert.equal((await fetch(`${base}/shared/translate.js`)).status, 200);
    } finally { delete process.env.GEMINI_BASE; fakeT.close(); await ok('PUT', '/api/settings', { clearAiKey: true, aiKey: '', aiModel: '' }); }
  }
  step('תרגום לאידיש ולאנגלית: תרגום אוטומטי, הגהה, אישור, דף מתורגם וכפתורי שפה');

  // --- גרסה 0.9.26: הסרת נמען בלחיצה אחת, ועוזר עיצוב (ביקורת ועיצוב הגליון) ---
  {
    // הסרה בלחיצה אחת והחזרה
    await ok('POST', '/api/subscribers', { email: 'oneclick@x.test', name: 'לחיצה', status: 'active', listIds: [] });
    const sub = (await ok('GET', '/api/subscribers?q=oneclick')).rows[0];
    let r = await ok('POST', `/api/subscribers/${sub.id}/status`, { status: 'unsubscribed' });
    assert.deepEqual([r.status, r.was], ['unsubscribed', 'active']);
    let row = app.db.get('SELECT status, unsubscribed_at FROM subscribers WHERE id=?', sub.id);
    assert.ok(row.status === 'unsubscribed' && row.unsubscribed_at > 0);
    await ok('POST', `/api/subscribers/${sub.id}/status`, { status: 'active' });
    row = app.db.get('SELECT status, unsubscribed_at FROM subscribers WHERE id=?', sub.id);
    assert.deepEqual([row.status, row.unsubscribed_at], ['active', null]);
    assert.equal((await call('POST', `/api/subscribers/${sub.id}/status`, { status: 'bounced' })).status, 400);
    assert.equal((await call('POST', '/api/subscribers/99999999/status', { status: 'active' })).status, 404);

    // עוזר העיצוב: בדיקת התשובה של הבינה המלאכותית
    const { checkChanges, checkReview, sameContent, describeDesign, designPrompt } = await import('../src/aidesign.js');
    const html0 = '<p>פסקה ראשונה</p><p>ציטוט <b>חשוב</b> <a href="https://x.test/a">קישור</a></p>';
    const dsn = () => { const d = defaultDesign(); d.blocks = [{ type: 'heading', text: 'כותרת', level: 2, align: 'right' }, { type: 'text', html: html0, align: 'right' }, { type: 'button', text: 'לחצו', href: 'https://x.test', bg: '#1b4fd8', color: '#ffffff', align: 'center' }, { type: 'synced', ref: 1 }, { type: 'divider' }]; return d; };
    assert.ok(sameContent(html0, '<p style="text-align:justify">פסקה ראשונה</p><p style="padding-right:24px">ציטוט <b>חשוב</b> <a href="https://x.test/a">קישור</a></p>'), 'שינוי סגנון בלבד מתקבל');
    assert.ok(!sameContent(html0, html0.replace('ראשונה', 'אחרת')), 'שינוי מילה נדחה');
    assert.ok(!sameContent(html0, html0.replace('<b>חשוב</b>', 'חשוב')), 'הסרת תג נדחית');
    assert.ok(!sameContent(html0, html0.replace('x.test/a', 'evil.test')), 'שינוי קישור נדחה');
    assert.ok(!sameContent(html0, html0.replace('<p>', '<p onclick="x()">')) && !sameContent(html0, html0 + '<script>1</script>'));
    const good = '<p style="text-align:justify;">פסקה ראשונה</p><p style="padding-right:24px;">ציטוט <b>חשוב</b> <a href="https://x.test/a">קישור</a></p>';
    const chk = checkChanges(dsn(), { settings: { fontSize: 18, bg: '#F5F5F5', width: 5000, utm: 'x', font: 'Comic Sans' }, blocks: [
      { i: 0, set: { align: 'center', size: 26, text: 'כותרת אחרת', spaceBottom: 12 } }, { i: 1, set: { align: 'justify' }, html: good },
      { i: 2, set: { bg: 'red', radius: 8, href: 'https://evil.test' } }, { i: 3, set: { spaceTop: 10 } }, { i: 9, set: { align: 'left' } }, { i: 4, set: { thick: 2 }, html: '<p>x</p>' }],
      explain: ['כותרת למרכז', 5, ''] });
    assert.deepEqual(chk.settings, { fontSize: 18, bg: '#f5f5f5' });
    assert.deepEqual(chk.blocks, [{ i: 0, type: 'heading', set: { align: 'center', size: 26, spaceBottom: 12 } }, { i: 1, type: 'text', set: { align: 'justify' }, html: good }, { i: 2, type: 'button', set: { radius: 8 } }, { i: 4, type: 'divider', set: { thick: 2 } }]);
    assert.deepEqual(chk.explain, ['כותרת למרכז']); assert.equal(chk.rejected, 8);
    assert.equal(checkChanges(dsn(), { blocks: [{ i: 1, html: html0.replace('ראשונה', 'שנייה') }] }).blocks.length, 0, 'html ששינה תוכן לא נכנס');
    assert.deepEqual(checkReview(dsn(), { score: 7.4, summary: ' טוב ', issues: [{ block: 1, severity: 'high', problem: 'צפוף', fix: 'רווח' }, { block: 44, severity: 'x', problem: 'כללי' }, { problem: '' }] }),
      { score: 7, summary: 'טוב', issues: [{ block: 1, severity: 'high', problem: 'צפוף', fix: 'רווח' }, { block: null, severity: 'medium', problem: 'כללי', fix: '' }] });
    const desc = describeDesign(dsn());
    assert.ok(desc.blocks[1].html === html0 && desc.blocks[3].note && desc.settings.fontSize === 17 && !('utm' in desc.settings));
    assert.ok(designPrompt('style').includes('אסור לשנות תוכן') && designPrompt('review').includes('ביקורת עיצוב בלבד'));

    // דרך השרת, מול מנוע דמה
    const httpD = await import('node:http'); let reply = {}; let lastAsk = null;
    const fakeD = httpD.createServer((req, res) => { let raw = ''; req.on('data', (ch) => { raw += ch; }); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify({ models: [{ name: 'models/gemini-3.8-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] }] }));
      lastAsk = JSON.parse(raw);
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof reply === 'string' ? reply : JSON.stringify(reply) }] }, finishReason: 'STOP' }] }));
    }); });
    process.env.GEMINI_BASE = `http://127.0.0.1:${await listen(fakeD)}`;
    try {
      assert.equal((await call('POST', '/api/ai/design', { mode: 'review', design: dsn() })).status, 400, 'בלי מפתח: הודעה ברורה');
      await ok('PUT', '/api/settings', { aiKey: 'good-key', aiModel: '' });
      assert.equal((await call('POST', '/api/ai/design', { mode: 'style', design: { blocks: [] } })).status, 400);
      reply = { score: 6, summary: 'הגליון קריא אבל צפוף', issues: [{ block: 0, severity: 'medium', problem: 'כותרת קטנה', fix: 'להגדיל' }] };
      let d = await ok('POST', '/api/ai/design', { mode: 'review', prompt: 'בדוק ריווח', design: dsn() });
      assert.deepEqual([d.review.score, d.review.issues.length, d.review.issues[0].block], [6, 1, 0]);
      assert.ok(lastAsk.contents[0].parts[0].text.includes('בקשת המשתמש: בדוק ריווח') && lastAsk.contents[0].parts[0].text.includes('"type":"heading"'));
      reply = { settings: { contentBg: '#fffdf7' }, blocks: [{ i: 1, set: { spaceTop: 16 }, html: good }, { i: 2, set: { href: 'https://evil.test' } }], explain: ['רקע חם יותר'] };
      d = await ok('POST', '/api/ai/design', { mode: 'style', design: dsn() });
      assert.deepEqual(d.changes, { settings: { contentBg: '#fffdf7' }, blocks: [{ i: 1, type: 'text', set: { spaceTop: 16 }, html: good }], explain: ['רקע חם יותר'], rejected: 1 });
      reply = 'לא JSON בכלל';
      assert.equal((await call('POST', '/api/ai/design', { mode: 'style', design: dsn() })).status, 502);
    } finally { delete process.env.GEMINI_BASE; fakeD.close(); await ok('PUT', '/api/settings', { clearAiKey: true, aiKey: '', aiModel: '' }); }
    const js = await (await fetch(`${base}/app.js`)).text();
    assert.ok(js.includes('ביקורת עיצוב') && js.includes('עיצוב הגליון') && js.includes('quickStatus'));
  }
  step('הסרת נמען בלחיצה אחת; עוזר עיצוב: ביקורת, הצעת עיצוב ודחיית שינויים בתוכן');

  // --- גרסה 0.9.27: פעולה מרוכזת על קבוצת תגובה (כל הפותחים לרשימה), והתצוגה המקדימה לא קופצת ---
  {
    const l = (await ok('POST', '/api/lists', { name: 'קבוצות תגובה' })).id;
    await ok('POST', '/api/import', { text: 'g1@x.test\ng2@x.test\ng3@x.test\ng4@x.test', listIds: [l] });
    const c = await ok('POST', '/api/campaigns', { mode: 'blocks', template: 'blank' });
    await ok('PUT', `/api/campaigns/${c.id}`, { subject: 'קבוצות', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: defaultDesign(), html: '', listIds: [l] });
    await ok('POST', `/api/campaigns/${c.id}/send`, {});
    for (let i = 0; i < 3; i++) await app.worker.tick();
    const ids = app.db.all('SELECT d.subscriber_id id, s.email FROM deliveries d JOIN subscribers s ON s.id=d.subscriber_id WHERE d.campaign_id=? ORDER BY s.email', c.id);
    assert.equal(ids.length, 4);
    app.db.run('UPDATE deliveries SET opened_at=?, opens=1 WHERE campaign_id=? AND subscriber_id=?', 1000, c.id, ids[0].id);
    app.db.run('UPDATE deliveries SET opened_at=?, opens=3, clicked_at=?, clicks=1 WHERE campaign_id=? AND subscriber_id=?', 1000, 1001, c.id, ids[1].id);
    const count = async (kind) => (await ok('POST', `/api/campaigns/${c.id}/people/list`, { kind, dryRun: true })).count;
    assert.deepEqual([await count('opened'), await count('clicked'), await count('opened_not_clicked'), await count('opened_many'), await count('not_opened')], [2, 1, 1, 1, 2]);
    assert.equal((await ok('GET', `/api/campaigns/${c.id}/people?kind=opened_not_clicked`)).rows[0].email, 'g1@x.test');
    // רשימה חדשה מכל הפותחים
    let r = await ok('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'opened', action: 'new', name: 'פותחים של גליון הקבוצות' });
    assert.deepEqual([r.count, r.changed, r.inList, r.name], [2, 2, 2, 'פותחים של גליון הקבוצות']);
    assert.equal((await call('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'opened', action: 'new', name: 'פותחים של גליון הקבוצות' })).status, 400, 'שם רשימה שכבר קיים');
    // הוספה לרשימה קיימת בלי כפילות
    r = await ok('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'sent', action: 'add', listId: r.listId });
    assert.deepEqual([r.count, r.changed, r.inList], [4, 2, 4]);
    // הסרה מרשימה של מי שלא פתח
    r = await ok('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'not_opened', action: 'remove', listId: r.listId });
    assert.deepEqual([r.changed, r.inList], [2, 2]);
    assert.deepEqual(app.db.all('SELECT s.email FROM subscriptions sp JOIN subscribers s ON s.id=sp.subscriber_id WHERE sp.list_id=? ORDER BY s.email', r.listId).map((x) => x.email), ['g1@x.test', 'g2@x.test']);
    assert.equal(Number(app.db.get('SELECT COUNT(*) n FROM subscriptions WHERE list_id=?', l).n), 4, 'הרשימה המקורית לא השתנתה');
    assert.equal((await call('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'nope', action: 'add', listId: l })).status, 400);
    assert.equal((await call('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'opened', action: 'add', listId: 999999 })).status, 404);
    assert.equal((await call('POST', `/api/campaigns/${c.id}/people/list`, { kind: 'bounced', action: 'add', listId: l })).status, 400, 'קבוצה ריקה');
    const js = await (await fetch(`${base}/app.js`)).text(); const bj = await (await fetch(`${base}/builder.js`)).text();
    assert.ok(js.includes('groupAction') && js.includes('פתחו ולא לחצו') && bj.includes('keepScroll') && bj.includes('scrollTo(keepScroll.x, keepScroll.y)'));
  }
  step('פעולה מרוכזת על קבוצת תגובה: כל הפותחים לרשימה חדשה או קיימת, והסרה מרשימה');

  // --- גרסה 0.9.28: פעולות מרוכזות (סינון חופשי של נמענים ופעולה על כולם) והשוואת גליונות ---
  {
    const hdr = { Cookie: cookie, 'X-Requested-With': 'nm' };
    const lA = (await ok('POST', '/api/lists', { name: 'מרוכזות א' })).id; const lB = (await ok('POST', '/api/lists', { name: 'מרוכזות ב' })).id;
    await ok('POST', '/api/import', { text: 'email,name\nbk1@gmail.com,אבי\nbk2@gmail.com,בני\nbk3@walla.co.il,גדי\nbk4@walla.co.il,דני', listIds: [lA] });
    await ok('POST', '/api/import', { text: 'bk4@walla.co.il\nbk5@yahoo.com\nbk6@yahoo.com', listIds: [lB] });
    const mk = async (subject, list) => { const c = await ok('POST', '/api/campaigns', { mode: 'blocks', template: 'blank' }); const d = defaultDesign(); d.blocks.push({ type: 'button', text: 'קישור', href: 'https://example.test/' + c.id });
      await ok('PUT', `/api/campaigns/${c.id}`, { subject, preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: d, html: '', listIds: [list] }); await ok('POST', `/api/campaigns/${c.id}/send`, {}); return c.id; };
    const c1 = await mk('מרוכזות 1', lA); for (let i = 0; i < 3; i++) await app.worker.tick();
    const c2 = await mk('מרוכזות 2', lA); for (let i = 0; i < 3; i++) await app.worker.tick();
    const sid = (email) => app.db.get('SELECT id FROM subscribers WHERE email=?', email).id;
    const open = (c, email, click = false) => app.db.run(`UPDATE deliveries SET opened_at=?, opens=1${click ? ', clicked_at=?, clicks=1' : ''} WHERE campaign_id=? AND subscriber_id=?`, ...(click ? [2000, 2001] : [2000]), c, sid(email));
    open(c1, 'bk1@gmail.com', true); open(c2, 'bk1@gmail.com'); open(c1, 'bk2@gmail.com');
    const link1 = app.db.get('SELECT id FROM links WHERE campaign_id=? AND url LIKE ?', c1, '%example.test%').id;
    app.db.run('INSERT OR IGNORE INTO link_clicks(link_id, subscriber_id) VALUES(?,?)', link1, sid('bk1@gmail.com'));
    app.db.run('UPDATE subscribers SET last_open_at=? WHERE email=?', Math.floor(Date.now() / 1000) - 3600, 'bk1@gmail.com');
    app.db.run('UPDATE subscribers SET last_open_at=? WHERE email=?', Math.floor(Date.now() / 1000) - 90 * 86400, 'bk2@gmail.com');
    const emails = async (groups, random = 0) => { const r = await ok('POST', '/api/bulk/count', { filter: { groups, random } }); return { n: r.count, e: r.sample.map((x) => x.email).filter((x) => /^bk\d@/.test(x)).sort() }; };
    const only = async (groups) => (await emails([[{ t: 'field', field: 'email', op: 'starts', value: 'bk' }, ...groups]])).e.map((x) => x.slice(2, 3)).join('');
    assert.equal(await only([{ t: 'list', op: 'in', listId: lA }]), '1234');
    assert.equal(await only([{ t: 'list', op: 'notin', listId: lA }]), '56');
    assert.equal(await only([{ t: 'list', op: 'in', listId: lA }, { t: 'list', op: 'in', listId: lB }]), '4', 'וגם: בשתי הרשימות');
    assert.equal(await only([{ t: 'campaign', op: 'opened', campaignId: c1 }]), '12');
    assert.equal(await only([{ t: 'campaign', op: 'nopened', campaignId: c1 }]), '34');
    assert.equal(await only([{ t: 'campaign', op: 'clicked', campaignId: c1 }]), '1');
    assert.equal(await only([{ t: 'campaign', op: 'openednoclick', campaignId: c1 }]), '2');
    assert.equal(await only([{ t: 'campaign', op: 'nreceived', campaignId: c1 }]), '56');
    assert.equal(await only([{ t: 'link', op: 'clicked', linkId: link1 }]), '1');
    assert.equal(await only([{ t: 'link', op: 'nclicked', linkId: link1 }]), '234');
    assert.equal(await only([{ t: 'activity', op: 'openedatleast', n: 2, last: 2 }]), '1', 'פתח את שני הגליונות האחרונים');
    assert.equal(await only([{ t: 'activity', op: 'openedatleast', n: 1, last: 2 }]), '12');
    assert.equal(await only([{ t: 'activity', op: 'openednone', last: 2 }]), '34', 'קיבל ולא פתח אף אחד');
    assert.equal(await only([{ t: 'activity', op: 'receivednone', last: 2 }]), '56');
    assert.equal(await only([{ t: 'field', field: 'email', op: 'ends', value: '@gmail.com' }]), '12');
    assert.equal(await only([{ t: 'field', field: 'email', op: 'ncontains', value: 'walla' }]), '1256');
    assert.equal(await only([{ t: 'field', field: 'name', op: 'eq', value: 'גדי' }]), '3');
    assert.equal(await only([{ t: 'field', field: 'name', op: 'empty' }]), '56');
    assert.equal(await only([{ t: 'date', field: 'last_open_at', op: 'lastdays', value: 7 }]), '1');
    assert.equal(await only([{ t: 'date', field: 'last_open_at', op: 'olderdays', value: 30 }]), '23456', 'כולל מי שלא פתח אף פעם');
    assert.equal(await only([{ t: 'date', field: 'last_open_at', op: 'never' }]), '3456');
    assert.equal(await only([{ t: 'status', op: 'is', value: 'active' }]), '123456');
    // או: בין קבוצות
    assert.deepEqual((await emails([[{ t: 'campaign', op: 'clicked', campaignId: c1 }], [{ t: 'list', op: 'in', listId: lB }, { t: 'field', field: 'email', op: 'contains', value: 'yahoo' }]])).e, ['bk1@gmail.com', 'bk5@yahoo.com', 'bk6@yahoo.com']);
    // בחירה אקראית, וקלט לא תקין
    assert.equal((await emails([[{ t: 'list', op: 'in', listId: lA }]], 2)).n, 2);
    for (const bad of [[{ t: 'nope' }], [{ t: 'field', field: 'password', op: 'eq', value: 'x' }], [{ t: 'list', op: 'in' }], [{ t: 'date', field: 'created_at', op: 'before', value: 'x' }], [{ t: 'field', field: 'email', op: "eq' OR 1=1 --", value: 'x' }]]) {
      assert.equal((await call('POST', '/api/bulk/count', { filter: { groups: [bad] } })).status, 400);
    }
    assert.equal((await emails([[{ t: 'field', field: 'email', op: 'contains', value: "bk1' OR '1'='1" }]])).n, 0, 'ערך עם גרש הוא טקסט ולא קוד');
    // פעולות
    const run = (groups, body) => call('POST', '/api/bulk/run', { filter: { groups }, ...body });
    assert.equal((await run([], { action: 'unsubscribe' })).status, 400, 'בלי תנאים ובלי אישור מפורש לא פועלים על כולם');
    let r = (await run([[{ t: 'campaign', op: 'opened', campaignId: c1 }]], { action: 'newList', name: 'פותחי מרוכזות' })).data;
    assert.deepEqual([r.count, r.changed, r.name], [2, 2, 'פותחי מרוכזות']);
    r = (await run([[{ t: 'list', op: 'in', listId: lA }]], { action: 'addToList', listId: r.listId })).data;
    assert.deepEqual([r.count, r.changed], [4, 2], 'הוספה בלי כפילות');
    r = (await run([[{ t: 'activity', op: 'openednone', last: 2 }]], { action: 'unsubscribe' })).data;
    assert.equal(r.changed, 2);
    assert.equal(await only([{ t: 'status', op: 'is', value: 'unsubscribed' }]), '34');
    r = (await run([[{ t: 'status', op: 'is', value: 'unsubscribed' }, { t: 'field', field: 'email', op: 'starts', value: 'bk3' }]], { action: 'activate' })).data;
    assert.equal(r.changed, 1);
    r = (await run([[{ t: 'field', field: 'email', op: 'starts', value: 'bk' }, { t: 'list', op: 'in', listId: lB }]], { action: 'removeFromList', listId: lB })).data;
    assert.equal(r.changed, 3); assert.equal(await only([{ t: 'nolist' }]), '56');
    // הוספה לתור של גליון שנשלח: רק פעילים, ורק מי שלא קיבל
    r = (await run([[{ t: 'field', field: 'email', op: 'starts', value: 'bk' }]], { action: 'queueAdd', campaignId: c1 })).data;
    assert.deepEqual([r.count, r.changed], [6, 2], 'נכנסו רק bk5 ו-bk6: השאר כבר קיבלו או הוסרו');
    assert.equal((await ok('GET', `/api/campaigns/${c1}`)).status, 'sending');
    r = (await run([[{ t: 'field', field: 'email', op: 'eq', value: 'bk6@yahoo.com' }]], { action: 'queueRemove', campaignId: c1 })).data;
    assert.equal(r.changed, 1);
    const before = received.length; for (let i = 0; i < 3; i++) await app.worker.tick();
    assert.deepEqual(received.slice(before).map((m) => (m.data.match(/bk\d@[a-z.]+/) || [''])[0]).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i), ['bk5@yahoo.com']);
    assert.equal((await ok('GET', `/api/campaigns/${c1}`)).status, 'sent');
    // מחיקה: רק מנהל ועם אישור מוקלד
    assert.equal((await run([[{ t: 'field', field: 'email', op: 'eq', value: 'bk6@yahoo.com' }]], { action: 'delete' })).status, 400);
    assert.equal((await ok('POST', '/api/bulk/run', { filter: { groups: [[{ t: 'field', field: 'email', op: 'eq', value: 'bk6@yahoo.com' }]] }, action: 'delete' }, { headers: { 'X-Confirm-Delete': encodeURIComponent('מאושר למחיקה') } })).changed, 1);
    assert.equal(app.db.get("SELECT COUNT(*) n FROM subscribers WHERE email='bk6@yahoo.com'").n, 0);
    // ייצוא, סינונים שמורים, נתוני בחירה
    const csv = await (await fetch(`${base}/api/bulk/export`, { method: 'POST', headers: { ...hdr, 'Content-Type': 'application/json' }, body: JSON.stringify({ filter: { groups: [[{ t: 'campaign', op: 'opened', campaignId: c1 }]] } }) })).text();
    assert.ok(csv.includes('"bk1@gmail.com","אבי","active"') && csv.includes('פותחי מרוכזות') && csv.split('\r\n').length === 4);
    await ok('POST', '/api/bulk/filters', { name: 'פותחים נאמנים', filter: { groups: [[{ t: 'activity', op: 'openedatleast', n: 2, last: 2 }]] } });
    assert.equal((await ok('POST', '/api/bulk/filters', { name: 'פותחים נאמנים', filter: { groups: [[{ t: 'nolist' }]] } })).replaced, true);
    const fl = await ok('GET', '/api/bulk/filters');
    assert.deepEqual(fl.map((f) => [f.name, f.filter.groups[0][0].t]), [['פותחים נאמנים', 'nolist']]);
    await ok('DELETE', `/api/bulk/filters/${fl[0].id}`);
    const opt = await ok('GET', '/api/bulk/options');
    assert.ok(opt.lists.some((x) => x.name === 'מרוכזות א' && x.n === 4) && opt.campaigns.some((x) => x.id === c1) && opt.total > 5);
    assert.ok((await ok('GET', `/api/bulk/options?links=${c1}`)).links.some((x) => x.id === link1));
    // השוואת גליונות
    const ov = await ok('GET', '/api/stats/overview');
    const row = ov.rows.find((x) => x.id === c1);
    assert.deepEqual([row.sent, row.opened, row.clicked], [5, 2, 1]);
    const ocsv = await (await fetch(`${base}/api/stats/overview?format=csv`, { headers: hdr })).text();
    assert.ok(ocsv.includes('"מרוכזות 1"') && ocsv.includes('"40.0%"'));
    const js = await (await fetch(`${base}/app.js`)).text();
    assert.ok(js.includes('bulkPage') && js.includes('comparePage') && js.includes('פעולות מרוכזות'));
  }
  step('פעולות מרוכזות: סינון וגם/או לפי רשימה, תגובה, קישור, פעילות, תאריך ושדה; פעולות, ייצוא וסינון שמור; השוואת גליונות');

  // --- גרסה 0.9.29: תמונה גדולה בתוך טקסט לא מותחת את הגליון ---
  {
    const d = defaultDesign(); d.settings.width = 680;
    d.blocks = [{ type: 'image', src: 'https://x.test/top.jpg', fullBleed: true, widthPct: 400, align: 'right' },
      { type: 'text', html: '<p><img src="https://x.test/big.jpg" style="border: 0px;"></p><p><img src="https://x.test/b.jpg"></p><p><img src="https://x.test/c.jpg" style="width:300px;height:200px"></p><p><img src="https://x.test/d.jpg" style="max-width:50%"></p>' }];
    const out = renderDesign(d, {});
    assert.ok(out.includes('<img src="https://x.test/big.jpg" style="max-width:100%;height:auto;border: 0px;">'), 'תמונה עם עיצוב משלה מקבלת הגבלת רוחב');
    assert.ok(out.includes('<img src="https://x.test/b.jpg" style="max-width:100%;height:auto;border:0;">'));
    assert.ok(out.includes('<img src="https://x.test/c.jpg" style="max-width:100%;width:300px;height:200px">'), 'גובה שנקבע ביד נשמר');
    assert.ok(out.includes('<img src="https://x.test/d.jpg" style="max-width:50%">'), 'הגבלה קיימת לא משתנה');
    assert.ok(out.includes('width="680" style="display:block;width:100%;max-width:680px;'), 'תמונה מקצה לקצה ברוחב הגליון, גם כשהוקלד אחוז גדול מ-100');
  }
  step('תמונה בתוך טקסט מוגבלת לרוחב הגליון');

  // --- גרסה 0.9.30: תרגום מהיר (במקביל ובלי שלב החשיבה), ורקע לכל סוגי הבלוקים ---
  {
    const httpF = await import('node:http');
    let inflight = 0; let maxInflight = 0; const seen = []; let rejectThinking = false;
    const fakeF = httpF.createServer((req, res) => { let raw = ''; req.on('data', (ch) => { raw += ch; }); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify({ models: [{ name: 'models/gemini-3.8-pro', displayName: 'Pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.8-flash-lite', displayName: 'Lite', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.8-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] }] }));
      const body = JSON.parse(raw); const model = (req.url.match(/models\/([^:]+):/) || [])[1];
      const thinking = body.generationConfig && body.generationConfig.thinkingConfig;
      seen.push({ model, thinking: thinking ? thinking.thinkingBudget : null });
      if (thinking && rejectThinking) { res.statusCode = 400; return res.end(JSON.stringify({ error: { code: 400, message: 'Unknown name "thinkingConfig"', status: 'INVALID_ARGUMENT' } })); }
      inflight++; maxInflight = Math.max(maxInflight, inflight);
      setTimeout(() => { inflight--; let text = 'בסדר'; try { text = JSON.stringify(JSON.parse(body.contents[0].parts[0].text).map((x) => x.replace(/[\u05d0-\u05ea][\u05d0-\u05ea"']*/g, 'EN'))); } catch { /* בקשה שאינה תרגום */ }
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })); }, 80);
    }); });
    process.env.GEMINI_BASE = `http://127.0.0.1:${await listen(fakeF)}`;
    try {
      await ok('PUT', '/api/settings', { aiKey: 'fast-key', aiModel: 'gemini-3.8-pro' });
      const c = await ok('POST', '/api/campaigns', { mode: 'blocks', template: 'blank' });
      const d = defaultDesign(); d.blocks = Array.from({ length: 45 }, (x, i) => ({ type: 'text', html: `<p>פסקה מספר ${i} עם טקסט באורך סביר כדי שהקבוצות יתחלקו לכמה בקשות נפרדות אל המנוע</p>` }));
      await ok('PUT', `/api/campaigns/${c.id}`, { subject: 'מהיר', preheader: '', fromName: 'נקודה', fromEmail: 'office@nekuda.test', replyTo: '', mode: 'blocks', design: d, html: '', listIds: [] });
      const t0 = Date.now();
      const r = await ok('POST', `/api/campaigns/${c.id}/translations/en/auto`, { all: true });
      assert.deepEqual([r.done, r.missing], [45, 0]);
      assert.ok(maxInflight >= 3, `קבוצות הקטעים נשלחות במקביל (נמדד ${maxInflight})`);
      assert.ok(seen.length >= 5 && Date.now() - t0 < seen.length * 80, 'במקביל מהיר יותר מאחת אחרי השנייה');
      assert.ok(seen.every((x) => x.model === 'gemini-3.8-flash'), 'לתרגום נבחר מנוע מהיר, גם כשבהגדרות נבחר מנוע כבד');
      assert.ok(seen.every((x) => x.thinking === 0), 'התרגום מבקש תשובה מיידית, בלי שלב החשיבה');
      // מנוע שלא מכיר את ההגדרה: שולחים שוב בלעדיה, ולא מנסים אותה שוב
      rejectThinking = true; seen.length = 0;
      await ok('PUT', '/api/settings', { aiModel: 'gemini-3.8-flash-lite' });
      const r2 = await ok('POST', `/api/campaigns/${c.id}/translations/yi/auto`, { all: true });
      assert.equal(r2.missing, 0);
      assert.equal(seen.filter((x) => x.thinking !== null).length <= 5, true, 'אחרי סירוב אחד לא מנסים שוב את ההגדרה');
      assert.ok(seen.filter((x) => x.thinking === null).length >= 5 && seen.every((x) => x.model === 'gemini-3.8-flash-lite'), 'מנוע flash שנבחר בהגדרות נשאר');
      // עוזר רגיל (לא תרגום) לא משנה את התנהגות המנוע
      rejectThinking = false; seen.length = 0;
      await call('POST', '/api/ai', { action: 'chat', prompt: 'שלום', context: {} });
      assert.ok(seen.length >= 1 && seen.every((x) => x.thinking === null));
    } finally { delete process.env.GEMINI_BASE; fakeF.close(); await ok('PUT', '/api/settings', { clearAiKey: true, aiKey: '', aiModel: '' }); }
    // רקע בלוק לכל הסוגים
    const dd = defaultDesign();
    dd.blocks = [{ type: 'button', text: 'כפתור', href: 'https://x.test', blockBg: '#ffeecc', spaceTop: 8 }, { type: 'divider', blockBg: '#ddeeff' }, { type: 'spacer', height: 20, blockBg: '#eeddff' }, { type: 'langs', yi: 'א', en: 'E', blockBg: '#ccffee' }, { type: 'html', html: '<p>קוד</p>', blockBg: '#123456' }];
    const outBg = renderDesign(dd, { langs: { yi: '#', en: '#' } });
    for (const col of ['#ffeecc', '#ddeeff', '#eeddff', '#ccffee']) assert.ok(outBg.includes(`bgcolor="${col}" style="background:${col};`), `רקע בלוק ${col}`);
    assert.ok(outBg.includes('<tr><td bgcolor="#ffeecc" style="height:8px;'), 'גם המרווח מעל הבלוק מקבל את הרקע');
    assert.ok(!outBg.includes('#123456'), 'קוד HTML חופשי לא מקבל רקע');
    const bj = await (await fetch(`${base}/builder.js`)).text(); const js = await (await fetch(`${base}/app.js`)).text(); const css = await (await fetch(`${base}/style.css`)).text();
    assert.ok(bj.includes("class: 'fields bgrow'") && js.includes('תרגום אוטומטי לשתי השפות') && css.includes('.fields{display:flex'));
  }
  step('תרגום מהיר: במקביל, מנוע מהיר ובלי שלב החשיבה; רקע בלוק לכל הסוגים');

  {
    const { anchorName } = await import('../web/shared/render.js');
    const { segments } = await import('../web/shared/translate.js');
    const d = defaultDesign();
    d.blocks = [
      { type: 'heading', text: 'מהות הספר', align: 'center', inset: true, blockBg: '#d4ddf2', lineWidth: 3, lineColor: '#5b55aa' },
      { type: 'heading', text: 'רגילה', lineWidth: 2, lineColor: '#112233' },
      { type: 'text', html: '<p>פתיח</p>', align: 'justifyc' },
      { type: 'text', html: '<p>דברים</p>', box: true, boxTitle: 'דבר המכון', boxBg: '#eef2fc', boxLineColor: '#d4ddf2', boxTitleBg: '#5b55aa', boxRadius: 10 },
      { type: 'button', text: 'לסקר', href: '#seker', action: 'jump', outline: true, bg: '#5b55aa' },
      { type: 'poll', pid: 'abcd1', anchor: 'Seker!', question: 'מה חשוב?', options: ['א', 'ב'], title: 'זה אלי ואנוהו', intro: 'הסבר', note: 'הזוכה יפורסם', frame: true },
    ];
    const out = renderDesign(d, {});
    assert.ok(out.includes('bgcolor="#d4ddf2" style="background:#d4ddf2;border-bottom:3px solid #5b55aa;padding:9px 12px;'), 'פס כותרת בתוך השוליים עם קו תחתון');
    assert.ok(/<td class="pad[^"]*" align="right" style="padding:14px 24px;border-bottom:2px solid #112233;/.test(out), 'קו תחתון לכותרת רגילה');
    assert.ok(out.includes('text-align:justify;text-align-last:center;'), 'מיושר עם שורה אחרונה במרכז');
    assert.ok(out.includes('border-radius:10px 10px 0 0;">דבר המכון</td>') && out.includes('bgcolor="#eef2fc" style="background:#eef2fc;border:1px solid #d4ddf2;border-radius:0 0 10px 10px;'), 'תיבה עם כותרת');
    assert.ok(out.includes('style="border:2px solid #5b55aa;border-radius:') && /<a href="#seker" style="[^"]*color:#5b55aa;/.test(out) && !/<a href="#seker" target/.test(out), 'כפתור מסגרת שקופץ לעוגן באותו חלון');
    assert.ok(out.includes('<a name="seker" id="seker"'), 'עוגן על הבלוק, בשם מנוקה');
    assert.equal(out.split('#d4ddf2').length - 1, 3, 'רקע פס הכותרת נשאר בתוך השוליים ולא נמתח לכל הרוחב');
    assert.ok(out.split('border-collapse:separate;').length - 1 >= 3, 'פינות מעוגלות למסגרות');
    assert.ok(out.includes('border:2px solid') && out.includes('>זה אלי ואנוהו</div>') && out.includes('>הסבר</div>') && out.includes('>הזוכה יפורסם</div>'), 'סקר עם כותרת, הסבר, הערה ומסגרת');
    assert.equal(anchorName('  Seker 2-א '), 'seker2-'); assert.equal(anchorName('7up'), ''); assert.equal(anchorName(''), '');
    // בלוקים בלי ההגדרות החדשות נשארים בדיוק כמו קודם
    const plain = defaultDesign(); plain.blocks = [{ type: 'text', html: '<p>ט</p>', align: 'right' }, { type: 'poll', pid: 'abcd1', question: 'ש', options: ['א'] }];
    const po = renderDesign(plain, {});
    assert.ok(po.includes('<tr><td class="pad txt" align="right" style="padding:14px 24px;') && !po.includes('<a name=') && !po.includes('text-align-last'));
    // בדיקת הגליון: קפיצה לעוגן קיים תקינה, לעוגן שנמחק היא שגיאה
    const { checkEmail } = await import('../web/shared/check.js');
    const good = checkEmail({ subject: 'נושא', html: out + '{{unsubscribe_url}}' }).issues;
    assert.ok(!good.some((x) => /קפיצה|ריקים/.test(x.text)), 'קפיצה תקינה לא מסומנת');
    d.blocks[5].anchor = 'other';
    const bad = checkEmail({ subject: 'נושא', html: renderDesign(d, {}) }).issues;
    assert.ok(bad.some((x) => x.level === 'error' && /קפיצה/.test(x.text) && x.text.includes('seker')), 'קפיצה ליעד שלא קיים');
    // תרגום: גם הטקסטים החדשים מתורגמים
    d.blocks[5].anchor = 'seker';
    const where = segments(d, {}).map((x) => x.src);
    for (const t of ['דבר המכון', 'זה אלי ואנוהו', 'הסבר', 'הזוכה יפורסם']) assert.ok(where.includes(t), `קטע לתרגום: ${t}`);
    // הקישור לעוגן לא הופך לקישור מעקב בשליחה
    const cj = await ok('POST', '/api/campaigns', { name: 'קפיצה', subject: 'קפיצה', template: 'blank' });
    await ok('PUT', `/api/campaigns/${cj.id}`, { design: d, mode: 'blocks' });
    const pv = await ok('GET', `/api/campaigns/${cj.id}/preview`);
    assert.ok(String(pv.html || pv).includes('href="#seker"'));
    const bj = await (await fetch(`${base}/builder.js`)).text();
    assert.ok(bj.includes('קפיצה לבלוק אחר בגליון') && bj.includes('שם לקפיצה') && bj.includes('כפתור מסגרת בלבד') && bj.includes('קו צד'));
  }
  step('עיצוב עשיר: פס כותרת, תיבת טקסט, כפתור מסגרת, קפיצה לבלוק, סקר מורחב');

  console.log(`\nכל ${passed} קבוצות הבדיקה עברו.`);
} finally {
  smtp.close();
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

function GIF_BYTES() { return Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'); }
