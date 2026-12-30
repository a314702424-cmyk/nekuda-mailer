// תרגום גליון לשפות נוספות. משותף לשרת ולדפדפן.
// הגליון מפורק לקטעי טקסט, כל קטע מזוהה לפי התוכן שלו, והתרגום נשמר לפי הזיהוי הזה.
// כך עריכה של קטע אחד בגליון משאירה את התרגום של שאר הקטעים, ורק הקטע שהשתנה מסומן כחסר.

export const LANGS = {
  yi: { name: 'אידיש', label: 'אויף אידיש', dir: 'rtl', html: 'yi', ai: 'Yiddish, written in Hebrew letters, in the natural style of Haredi and Hasidic readers' },
  en: { name: 'אנגלית', label: 'English', dir: 'ltr', html: 'en', ai: 'English' },
};
export const LANG_IDS = Object.keys(LANGS);

/** זיהוי קצר ויציב של קטע לפי התוכן שלו. */
export function segKey(text) {
  let a = 5381; let b = 52711;
  const s = String(text);
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = ((a << 5) + a + c) | 0; b = ((b << 5) + b ^ c) | 0; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** יש בקטע משהו לתרגם: לפחות אות אחת מחוץ לתגי HTML ולתגי מיזוג. */
const hasWords = (v) => /\p{L}/u.test(String(v || '').replace(/<[^>]*>/g, ' ').replace(/\{\{[^}]*\}\}/g, ' ').replace(/&[a-z#0-9]+;/gi, ' '));

/** עובר על כל קטעי הטקסט של בלוק. fn מקבל (סוג, ערך, פונקציה שמחליפה את הערך, תיאור). */
function eachText(b, fn) {
  const str = (obj, key, kind, where) => { if (obj && typeof obj[key] === 'string' && hasWords(obj[key])) fn(kind, obj[key], (v) => { obj[key] = v; }, where); };
  switch (b.type) {
    case 'heading': str(b, 'text', 'text', 'כותרת'); break;
    case 'text': if (b.box) str(b, 'boxTitle', 'text', 'כותרת תיבה'); str(b, 'html', 'html', 'טקסט'); break;
    case 'button': str(b, 'text', 'text', 'כפתור'); break;
    case 'image': str(b, 'alt', 'text', 'תיאור תמונה'); break;
    case 'columns': (b.cols || []).forEach((c, i) => { str(c, 'html', 'html', `טור ${i + 1}`); str(c, 'alt', 'text', 'תיאור תמונה'); }); break;
    case 'social': case 'menu': (b.links || []).forEach((l) => str(l, 'label', 'text', b.type === 'menu' ? 'תפריט' : 'קישור')); break;
    case 'video': str(b, 'caption', 'text', 'כיתוב סרטון'); break;
    case 'poll':
      str(b, 'title', 'text', 'כותרת סקר'); str(b, 'intro', 'text', 'הסבר לסקר');
      str(b, 'question', 'text', 'שאלת סקר');
      (b.options || []).forEach((o, i) => { if (typeof o === 'string' && hasWords(o)) fn('text', o, (v) => { b.options[i] = v; }, 'תשובת סקר'); });
      str(b, 'note', 'text', 'הערת סקר');
      break;
    case 'html': str(b, 'html', 'html', 'קוד HTML'); break;
    case 'footer': str(b, 'html', 'html', 'תחתית'); break;
    default:
  }
}

const clone = (o) => JSON.parse(JSON.stringify(o));
/** הבלוקים של הגליון כשבלוק מסונכרן מוחלף בתוכן שלו, ובלי בלוק כפתורי השפה. */
function flatBlocks(design, synced) {
  const out = [];
  for (const b of (design && design.blocks) || []) {
    if (!b || b.type === 'langs') continue;
    if (b.type === 'synced') { const src = synced && (synced.get ? synced.get(b.ref) : synced[b.ref]); if (src) out.push({ ...clone(src), hideMobile: b.hideMobile, hideDesktop: b.hideDesktop }); continue; }
    out.push(clone(b));
  }
  return out;
}

/** רשימת הקטעים לתרגום, לפי סדר הופעתם, בלי כפילויות: [{k, kind:'html'|'text', src, where}]. */
export function segments(design, synced) {
  const seen = new Set(); const out = [];
  for (const b of flatBlocks(design, synced)) eachText(b, (kind, src, set, where) => { const k = segKey(src); if (!seen.has(k)) { seen.add(k); out.push({ k, kind, src, where }); } });
  return out;
}

const flip = (a) => (a === 'right' ? 'left' : a === 'left' ? 'right' : a);
/**
 * הגליון המתורגם: כל קטע מוחלף בתרגום שלו (קטע בלי תרגום נשאר במקור), והכיוון מותאם לשפה.
 * map: אובייקט או Map מזיהוי קטע לטקסט המתורגם.
 */
export function translateDesign(design, synced, map, lang) {
  const L = LANGS[lang];
  const get = (k) => (map && (map.get ? map.get(k) : map[k])) || '';
  const out = { settings: { ...((design && design.settings) || {}) }, blocks: flatBlocks(design, synced) };
  const ltr = L && L.dir === 'ltr';
  if (L) out.settings.dir = L.dir;
  for (const b of out.blocks) {
    eachText(b, (kind, src, set) => {
      let t = get(segKey(src));
      if (!t) return;
      if (ltr && kind === 'html') t = t.replace(/text-align:\s*(right|left)/gi, (m, a) => `text-align:${flip(a.toLowerCase())}`);
      set(t);
    });
    if (ltr) {
      if (['heading', 'text', 'button', 'image', 'social', 'menu'].includes(b.type)) b.align = flip(b.align || (b.type === 'heading' || b.type === 'text' ? 'right' : b.align));
      if (b.type === 'columns' && Array.isArray(b.cols)) b.cols.forEach((c) => { if (c.imgAlign) c.imgAlign = flip(c.imgAlign); });
    }
  }
  return out;
}

/** יש בגליון בלוק של כפתורי שפה? מחזיר את השפות שהכפתור שלהן מוגדר. */
export function langButtons(design) {
  const b = ((design && design.blocks) || []).find((x) => x && x.type === 'langs');
  return b ? LANG_IDS.filter((l) => String(b[l] === undefined ? LANGS[l].label : b[l]).trim()) : [];
}
