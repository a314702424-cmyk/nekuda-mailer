// עוזר עיצוב: מכין לבינה המלאכותית תיאור של עיצוב הגליון, ובודק את מה שהיא מחזירה.
// הכלל: הבינה המלאכותית רשאית לשנות עיצוב בלבד. כל שינוי עובר כאן בדיקה, ושינוי שנוגע בתוכן נדחה.
import { FONTS, htmlToText } from '../web/shared/render.js';

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : undefined);
const hexOrNone = (v) => (v === '' ? '' : hex(v));
const int = (min, max) => (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : undefined; };
const oneOf = (...list) => (v) => (list.includes(v) ? v : undefined);
const bool = (v) => (typeof v === 'boolean' ? v : undefined);
const ALIGN3 = oneOf('right', 'center', 'left');
const ALIGN4 = oneOf('right', 'center', 'left', 'justify', 'justifyc');
const FONT_VALUES = FONTS.map((f) => f[0]);

/** מה מותר לשנות בהגדרות הכלליות, ואיך בודקים כל ערך. */
const SETTINGS = {
  width: int(480, 760), bg: hex, contentBg: hex, color: hex, link: hex, btnBg: hex, btnColor: hex,
  fontSize: int(14, 22), mobileFontSize: (v) => (Number(v) === 0 ? 0 : int(15, 22)(v)), btnRadius: int(0, 30),
  font: oneOf(...FONT_VALUES), headingFont: (v) => (v === '' ? '' : oneOf(...FONT_VALUES)(v)),
};
const COMMON = { spaceTop: int(0, 80), spaceBottom: int(0, 80), blockBg: hexOrNone };
/** מה מותר לשנות בכל סוג בלוק. */
const BLOCK = {
  heading: { align: ALIGN3, color: hexOrNone, level: int(1, 3), size: int(14, 48), lineWidth: int(0, 10), lineColor: hex, inset: bool },
  text: { align: ALIGN4 },
  image: { align: ALIGN3, widthPct: int(20, 100), fullBleed: bool },
  button: { align: ALIGN3, bg: hex, color: hex, radius: int(0, 30), size: oneOf('', 's', 'l'), full: bool, outline: bool },
  columns: { ratio: oneOf(30, 35, 40, 50, 60, 65, 70), valign: oneOf('top', 'middle', 'bottom') },
  divider: { color: hex, thick: int(1, 8) },
  spacer: { height: int(4, 80) },
  social: { align: ALIGN3 }, menu: { align: ALIGN3 }, langs: { align: ALIGN3, color: hexOrNone },
  footer: {}, video: {}, poll: {}, html: {},
};

const words = (html) => htmlToText(String(html || '')).replace(/\s+/g, ' ').trim();
const tagNames = (html) => (String(html || '').match(/<\/?[a-z][a-z0-9]*/gi) || []).map((t) => t.toLowerCase());
const hrefs = (html) => (String(html || '').match(/href\s*=\s*("[^"]*"|'[^']*')/gi) || []).map((t) => t.replace(/^href\s*=\s*/i, '').slice(1, -1));
/**
 * HTML של בלוק טקסט אחרי עיצוב מחדש מתקבל רק אם התוכן לא השתנה: אותן מילים, אותם תגים באותו סדר ואותם קישורים.
 * מותר להשתנות רק מה שבתוך התגים (יישור, הזחה, מרווחים).
 */
export function sameContent(before, after) {
  if (typeof after !== 'string' || !after.trim() || after.length > 60000) return false;
  if (/<\s*(script|style|iframe|object|embed|link|meta)\b/i.test(after) || /\son\w+\s*=/i.test(after) || /javascript:/i.test(after) || /expression\s*\(|url\s*\(/i.test(after)) return false;
  return words(before) === words(after) && tagNames(before).join(' ') === tagNames(after).join(' ') && hrefs(before).join('\n') === hrefs(after).join('\n');
}

/** תיאור קצר של הגליון בשביל הבינה המלאכותית: הגדרות, ולכל בלוק הסוג, העיצוב והתוכן. */
export function describeDesign(design) {
  const s = (design && design.settings) || {};
  const settings = {};
  for (const k of Object.keys(SETTINGS)) if (s[k] !== undefined && s[k] !== '') settings[k] = s[k];
  const blocks = ((design && design.blocks) || []).map((b, i) => {
    const out = { i, type: b.type };
    if (b.type === 'synced') { out.note = 'shared block, cannot be changed here'; return out; }
    for (const k of [...Object.keys(BLOCK[b.type] || {}), ...Object.keys(COMMON)]) if (b[k] !== undefined && b[k] !== '') out[k] = b[k];
    if (b.type === 'heading' || b.type === 'button') out.text = String(b.text || '').slice(0, 200);
    if (b.type === 'text' || b.type === 'footer') { const html = String(b.html || ''); if (html.length <= 6000) out.html = html; else { out.text = words(html).slice(0, 600); out.note = 'long text: html cannot be restyled, only block properties'; } }
    if (b.type === 'columns') out.cols = (b.cols || []).map((c) => ({ image: !!c.src, text: words(c.html).slice(0, 200) }));
    if (b.type === 'image') out.hasLink = !!b.href;
    return out;
  });
  return { settings, blocks };
}

/** ההנחיות לבינה המלאכותית: מה היא מקבלת, מה מותר לה לשנות ובאיזה מבנה להחזיר. */
export function designPrompt(mode) {
  const allowed = Object.entries(BLOCK).filter(([, v]) => Object.keys(v).length).map(([t, v]) => `${t}: ${Object.keys(v).join(', ')}`).join('; ');
  return 'אתה מעצב ניוזלטרים מקצועי לקהל דובר עברית (כיוון כתיבה מימין לשמאל), של הוצאת ספרים תורנית. '
    + 'אתה מקבל JSON שמתאר גליון: settings (הגדרות כלליות) ו-blocks (הבלוקים לפי הסדר, לכל אחד i, type, מאפייני העיצוב שלו והתוכן). '
    + 'עקרונות: היררכיה ברורה בין כותרות לטקסט; יישור עקבי (טקסט רץ לימין או מיושר לשני הצדדים, כותרות ראשיות למרכז או לימין באופן אחיד); ריווח נושם ואחיד בין מדורים; '
    + 'ניגודיות טובה בין טקסט לרקע; צבעים מעטים ועקביים; גודל טקסט קריא (16 עד 18, ובנייד לפחות 16); כפתור בולט אחד לכל קריאה לפעולה; '
    + 'ציטוט או מובאה בהזחה מהשוליים; מפריד (כוכבית) במרכז עם רווח שווה מעליו ומתחתיו; בלי גודש של צבעים, הדגשות וגדלים. '
    + (mode === 'review'
      ? 'המשימה: ביקורת עיצוב בלבד, בלי לשנות דבר. החזר JSON בלבד במבנה: {"score": מספר שלם 1 עד 10, "summary": "משפט או שניים", "issues": [{"block": מספר ה-i של הבלוק או null לבעיה כללית, "severity": "high" או "medium" או "low", "problem": "מה הבעיה", "fix": "מה לעשות"}]}. עד 12 בעיות, החשובות ראשונות. כתוב בעברית, קצר וענייני, בלי מחמאות כלליות.'
      : 'המשימה: לשפר את העיצוב לפי העקרונות ולפי בקשת המשתמש אם יש. אסור לשנות תוכן: לא מילים, לא סדר בלוקים, לא קישורים, לא תמונות. '
        + `מותר לשנות ב-settings רק: ${Object.keys(SETTINGS).join(', ')} (צבעים בפורמט #rrggbb; font ו-headingFont רק אחד מאלה: ${FONT_VALUES.join(' | ')}). `
        + `בכל בלוק מותר לשנות רק: ${Object.keys(COMMON).join(', ')} (מרווח בפיקסלים מעל ומתחת, צבע רקע), ולפי הסוג: ${allowed}. align הוא right, center, left (ובטקסט גם justify). `
        + 'בבלוק שיש לו html מותר להחזיר html מעוצב מחדש: בדיוק אותו טקסט ואותם תגים באותו סדר, כשהשינוי היחיד הוא במאפיין style של התגים p, div, span, li, ul, ol, blockquote '
        + '(text-align, padding-right או padding-left להזחה, margin-top, margin-bottom, line-height). אל תוסיף ואל תסיר תגים. אם אין מה לשפר ב-html, אל תחזיר אותו. '
        + 'בלוק מסוג synced אסור לשנות. שנה רק מה שבאמת משפר, ושמור על אופי הגליון. '
        + 'החזר JSON בלבד במבנה: {"settings": {מאפיין: ערך}, "blocks": [{"i": מספר הבלוק, "set": {מאפיין: ערך}, "html": "רק אם עוצב מחדש"}], "explain": ["מה שינית ולמה, משפט קצר לכל שינוי משמעותי, בעברית"]}.');
}

/** בודק את תשובת העיצוב ומחזיר רק שינויים מותרים ותקינים, יחד עם מה שנדחה. */
export function checkChanges(design, raw) {
  const out = { settings: {}, blocks: [], explain: [], rejected: 0 };
  if (!raw || typeof raw !== 'object') return out;
  const cur = (design && design.settings) || {};
  for (const [k, v] of Object.entries(raw.settings && typeof raw.settings === 'object' ? raw.settings : {})) {
    const ok = SETTINGS[k] ? SETTINGS[k](v) : undefined;
    if (ok === undefined) { out.rejected++; continue; }
    if (cur[k] !== ok) out.settings[k] = ok;
  }
  const seen = new Set();
  for (const ch of Array.isArray(raw.blocks) ? raw.blocks.slice(0, 300) : []) {
    const i = Number(ch && ch.i);
    const b = design.blocks[i];
    if (!Number.isInteger(i) || !b || b.type === 'synced' || seen.has(i)) { out.rejected++; continue; }
    seen.add(i);
    const rules = { ...COMMON, ...(BLOCK[b.type] || {}) };
    const set = {};
    for (const [k, v] of Object.entries(ch.set && typeof ch.set === 'object' ? ch.set : {})) {
      const ok = rules[k] ? rules[k](v) : undefined;
      if (ok === undefined) { out.rejected++; continue; }
      if (b[k] !== ok && !(ok === '' && b[k] === undefined)) set[k] = ok;
    }
    const item = { i, type: b.type, set };
    if (ch.html !== undefined && (b.type === 'text' || b.type === 'footer')) {
      if (sameContent(b.html, ch.html)) { if (ch.html !== b.html) item.html = ch.html; } else out.rejected++;
    }
    if (Object.keys(set).length || item.html) out.blocks.push(item);
  }
  out.explain = (Array.isArray(raw.explain) ? raw.explain : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 20).map((x) => x.trim().slice(0, 300));
  return out;
}

/** בודק את תשובת הביקורת. */
export function checkReview(design, raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const score = Math.round(Number(r.score));
  return {
    score: score >= 1 && score <= 10 ? score : 0,
    summary: typeof r.summary === 'string' ? r.summary.trim().slice(0, 600) : '',
    issues: (Array.isArray(r.issues) ? r.issues : []).filter((x) => x && typeof x.problem === 'string' && x.problem.trim()).slice(0, 12).map((x) => ({
      block: Number.isInteger(x.block) && design.blocks[x.block] ? x.block : null,
      severity: ['high', 'medium', 'low'].includes(x.severity) ? x.severity : 'medium',
      problem: x.problem.trim().slice(0, 400), fix: typeof x.fix === 'string' ? x.fix.trim().slice(0, 400) : '',
    })),
  };
}
