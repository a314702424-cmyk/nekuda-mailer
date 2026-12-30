// מודול משותף לשרת ולדפדפן: הופך עיצוב בלוקים ל-HTML רספונסיבי למייל.

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const FONTS = [
  ['Arial, Helvetica, sans-serif', 'Arial'],
  ['Tahoma, Geneva, sans-serif', 'Tahoma'],
  ['Verdana, Geneva, sans-serif', 'Verdana'],
  ["'David', 'Times New Roman', serif", 'David'],
  ["'Times New Roman', Times, serif", 'Times New Roman'],
  ['Georgia, serif', 'Georgia'],
  // גופני רשת בעברית. נטענים מ-Google Fonts. תוכנת דואר שלא תומכת בהם (למשל Gmail) תציג את הגופן החלופי שאחריהם.
  ["'Heebo', Arial, sans-serif", 'Heebo (רשת)', 'Heebo:wght@400;700'],
  ["'Assistant', Arial, sans-serif", 'Assistant (רשת)', 'Assistant:wght@400;700'],
  ["'Rubik', Arial, sans-serif", 'Rubik (רשת)', 'Rubik:wght@400;700'],
  ["'Alef', Arial, sans-serif", 'Alef (רשת)', 'Alef:wght@400;700'],
  ["'Varela Round', Arial, sans-serif", 'Varela Round (רשת)', 'Varela+Round'],
  ["'Secular One', Arial, sans-serif", 'Secular One (רשת, לכותרות)', 'Secular+One'],
  ["'Suez One', Georgia, serif", 'Suez One (רשת, לכותרות)', 'Suez+One'],
  ["'Frank Ruhl Libre', 'Times New Roman', serif", 'Frank Ruhl Libre (רשת)', 'Frank+Ruhl+Libre:wght@400;700'],
  ["'David Libre', 'David', 'Times New Roman', serif", 'David Libre (רשת)', 'David+Libre:wght@400;700'],
];
const fontOk = (v, d) => (FONTS.some((f) => f[0] === v) ? v : d);
/** תגי הטעינה של גופני הרשת שמופיעים ב-HTML בפועל. */
function fontLinks(htmlStr) {
  const used = (f) => new RegExp(`(font-family:|face=")[^;>]*?${f[0].split(',')[0].replace(/'/g, '')}`, 'i').test(htmlStr);
  const fams = FONTS.filter((f) => f[2] && used(f)).map((f) => 'family=' + f[2]);
  return fams.length ? `<link href="https://fonts.googleapis.com/css2?${fams.join('&')}&display=swap" rel="stylesheet">\n` : '';
}

export function defaultDesign() {
  return {
    settings: {
      width: 600, bg: '#eef0f4', contentBg: '#ffffff', font: FONTS[0][0], fontSize: 17,
      color: '#1a1a1a', link: '#1b4fd8', dir: 'rtl',
      mobileFontSize: 0, btnBg: '#1b4fd8', btnColor: '#ffffff', btnRadius: 6, utm: '',
    },
    blocks: [
      { type: 'heading', text: 'כותרת הגליון', level: 1, align: 'center' },
      { type: 'text', html: '<p>שלום {{name}},</p><p>כאן כותבים את תוכן הגליון.</p>', align: 'right' },
      { type: 'button', text: 'לקריאה באתר', href: 'https://', bg: '#1b4fd8', color: '#ffffff', radius: 6, align: 'center' },
      { type: 'footer', html: '<p>קיבלת מייל זה כי נרשמת לרשימת התפוצה שלנו.<br><a href="{{unsubscribe_url}}">להסרה מרשימת התפוצה</a> · <a href="{{webview_url}}">לצפייה בדפדפן</a></p>' },
    ],
  };
}

/** תבנית "מכתב אישי": טקסט פשוט בלי עיצוב כבד. */
export function letterDesign() {
  const d = defaultDesign();
  d.settings.bg = '#ffffff';
  d.blocks = [
    { type: 'text', html: '<p>שלום {{first_name}},</p><p>כאן כותבים את המכתב, בשפה פשוטה ואישית.</p><p>בברכה,<br>נקודה הוצאה לאור</p>', align: 'right' },
    { type: 'footer', html: '<p><a href="{{unsubscribe_url}}">להסרה מרשימת התפוצה</a></p>' },
  ];
  return d;
}

/** תבנית "גליון מלא": כותרת, דבר המערכת, מדורים וקריאה לפעולה. */
export function newsletterDesign() {
  const d = defaultDesign();
  d.blocks = [
    { type: 'menu', align: 'center', links: [{ label: 'גליון מספר', href: '{{webview_url}}' }, { label: 'דף הבית', href: 'https://nekuda.org.il/' }] },
    { type: 'heading', text: 'דבר המערכת', level: 1, align: 'center' },
    { type: 'text', html: '<p>שלום {{first_name}},</p><p>פתיחה קצרה: על מה הגליון הזה ולמה כדאי לקרוא אותו.</p>', align: 'justify' },
    { type: 'divider', color: '#d9dce3' },
    { type: 'heading', text: 'שם המדור', level: 2, align: 'center' },
    { type: 'text', html: '<p>תוכן המדור.</p>', align: 'justify' },
    { type: 'divider', color: '#d9dce3' },
    { type: 'heading', text: 'מדור נוסף', level: 2, align: 'center' },
    { type: 'text', html: '<p>תוכן המדור.</p>', align: 'justify' },
    { type: 'button', text: 'יש לך שאלה? כתוב לנו', href: 'https://', align: 'center' },
    { type: 'footer', html: '<p>קיבלת מייל זה כי נרשמת לרשימת התפוצה שלנו.<br><a href="{{unsubscribe_url}}">להסרה מרשימת התפוצה</a> · <a href="{{webview_url}}">לצפייה בדפדפן</a></p>' },
  ];
  return d;
}

export const youtubeThumb = (url) => {
  const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{6,})/.exec(String(url || ''));
  return m ? `https://img.youtube.com/vi/${m[1]}/hqdefault.jpg` : '';
};

export const BLOCK_DEFAULTS = {
  heading: () => ({ type: 'heading', text: 'כותרת', level: 2, align: 'right' }),
  text: () => ({ type: 'text', html: '<p>טקסט</p>', align: 'right' }),
  image: () => ({ type: 'image', src: '', alt: '', href: '', widthPct: 100, align: 'center', fullBleed: false }),
  button: () => ({ type: 'button', text: 'לחץ כאן', href: 'https://', bg: '#1b4fd8', color: '#ffffff', radius: 6, align: 'center' }),
  columns: () => ({ type: 'columns', cols: [{ src: '', alt: '', html: '<p>טור ימני</p>' }, { src: '', alt: '', html: '<p>טור שמאלי</p>' }] }),
  divider: () => ({ type: 'divider', color: '#d9dce3' }),
  spacer: () => ({ type: 'spacer', height: 24 }),
  social: () => ({ type: 'social', align: 'center', links: [{ label: 'האתר שלנו', href: 'https://' }, { label: 'פייסבוק', href: '' }, { label: 'וואטסאפ', href: '' }] }),
  menu: () => ({ type: 'menu', align: 'center', links: [{ label: 'דף הבית', href: 'https://' }, { label: 'צור קשר', href: 'https://' }] }),
  video: () => ({ type: 'video', url: '', thumb: '', caption: 'לצפייה בסרטון' }),
  poll: () => ({ type: 'poll', pid: Math.random().toString(36).slice(2, 10), question: 'מה דעתך על הגליון?', options: ['מצוין', 'טוב', 'אפשר לשפר'] }),
  langs: () => ({ type: 'langs', yi: 'אויף אידיש', en: 'English', align: 'center' }),
  html: () => ({ type: 'html', html: '<p>קוד HTML חופשי</p>' }),
  footer: () => ({ type: 'footer', html: '<p><a href="{{unsubscribe_url}}">להסרה מרשימת התפוצה</a></p>' }),
};

const color = (v, d) => (/^#[0-9a-f]{3,8}$/i.test(v || '') ? v : d);
const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const alignOf = (v, d = 'right') => (['right', 'center', 'left', 'justify'].includes(v) ? v : d);

// סימן מפריד בין קטעים (כוכבית וכדומה), אולי עטוף בהדגשה או בצבע
const ORNAMENT = "((?:<(?:b|strong|i|em|u|span|font)\\b[^>]*>\\s*)*[*✻✽❋⁂•·~◆◇★☆✦❖–—-](?:[\\s\u00a0]*[*✻✽❋⁂•·~◆◇★☆✦❖–—-]){0,6}(?:\\s|&nbsp;)*(?:</(?:b|strong|i|em|u|span|font)>\\s*)*)";
const ORNAMENT_LIST = new RegExp(`<(ul|ol)\\b[^>]*>\\s*<li\\b[^>]*>\\s*(?:<(?:p|div)\\b[^>]*>\\s*)?${ORNAMENT}(?:</(?:p|div)>\\s*)?</li>\\s*</\\1>`, 'gi');
const CENTERED_QUOTE = /<blockquote\b[^>]*>(\s*(?:<(p|div|h[1-6])\b[^>]*text-align:\s*center[^>]*>(?:(?!<\/?blockquote)[\s\S])*?<\/\2>\s*)+)<\/blockquote>/gi;

/**
 * מיישר למרכז אמיתי תוכן ממורכז שנמצא בתוך הזחה או רשימה. הזחה ורשימה מוסיפות שוליים בצד אחד בלבד,
 * ולכן כוכבית מפרידה שנכתבה בתוכן נראית מוסטת מהמרכז של העמוד.
 */
// פסקה שכל התוכן שלה הוא סימן מפריד, אולי עם רווחים מסביב (מי שמנסה למרכז ידנית בעזרת רווחים)
const SYMS = '[*✻✽❋⁂•·~◆◇★☆✦❖–—-]';
const PAD = '(?:\\s|&nbsp;|\u00a0|<br\\s*\\/?>)*';
const ORNAMENT_PARA = new RegExp(`<(p|div)\\b([^>]*)>((?:${PAD}<(?:b|strong|i|em|u|span|font)\\b[^>]*>)*)${PAD}(${SYMS}(?:(?:\\s|&nbsp;|\u00a0)*${SYMS}){0,6})${PAD}((?:<\\/(?:b|strong|i|em|u|span|font)>${PAD})*)<\\/\\1>`, 'gi');
const unpad = (t) => t.replace(/&nbsp;|\u00a0|<br\s*\/?>/gi, '').replace(/>\s+</g, '><').trim();
const BLANK = `(?:<p\\b[^>]*>${PAD}<\\/p>|<div\\b[^>]*>${PAD}<\\/div>|<br\\s*\\/?>|&nbsp;|\\s|\u00a0)*`;
const AROUND_SEP = new RegExp(`${BLANK}\u0001([^\u0001]*)\u0001${BLANK}`, 'gi');
/** משאיר מהעיצוב של הפסקה רק מה שלא משפיע על המיקום לרוחב, ומוסיף מירכוז. */
const centerStyle = (attrs) => {
  const m = /style\s*=\s*"([^"]*)"/i.exec(attrs || '');
  const keep = (m ? m[1] : '').split(';').map((d) => d.trim()).filter((d) => d && !/^(text-align|text-indent|direction|padding|padding-(left|right|inline[\w-]*)|margin-(left|right|inline[\w-]*)|float|width)\s*:/i.test(d) && !/^margin\s*:/i.test(d));
  return ['text-align:center', ...keep].join(';') + ';';
};

function trueCenter(html) {
  let out = html; let prev;
  do { prev = out; out = out.replace(CENTERED_QUOTE, '$1'); } while (out !== prev);
  out = out.replace(ORNAMENT_LIST, (m, tag, sym) => `<p style="text-align:center;">${sym.trim()}</p>`);
  // כוכבית מפרידה תמיד במרכז המדויק: בלי רווחים שנוספו ידנית, בלי הזחה ובלי יישור אחר
  out = out.replace(ORNAMENT_PARA, (m, tag, attrs, open, sym, close) => `\u0001<p style="${centerStyle(attrs)}">${unpad(open)}${sym.replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ').trim()}${unpad(close)}</p>\u0001`);
  // שורות ריקות שצמודות למפריד (מעליו או מתחתיו) יוצרות רווח גדול ולא שווה. המרווח נקבע רק לפי הפסקה עצמה
  return out.replace(AROUND_SEP, '$1').replace(/\u0001/g, '');
}

function inlineRich(htmlStr, s, extraP = '') {
  return trueCenter(String(htmlStr || ''))
    // פסקה בלי עיצוב מקבלת מרווח קבוע. פסקה שעוצבה בעורך (יישור, רווח שורות) שומרת על העיצוב שלה, ומקבלת מרווח רק אם לא נקבע לה אחד
    .replace(/<p(\s[^>]*)?>/gi, (m, a = '') => {
      if (!/style\s*=/i.test(a)) return `<p${a} style="margin:0 0 1em 0;${extraP}">`;
      return /margin/i.test(a) ? m : `<p${a.replace(/style\s*=\s*"/i, 'style="margin:0 0 1em 0;')}>`;
    })
    .replace(/<a(\s[^>]*)?>/gi, (m, a = '') => (/style\s*=/i.test(a) ? m : `<a${a} style="color:${s.link};text-decoration:underline;">`))
    // תמונה בתוך טקסט לעולם לא רחבה מהגליון. בלי זה תמונה גדולה מותחת את כל הגליון, ואז שום בלוק לא מגיע מקצה לקצה
    .replace(/<img(\s[^>]*)?>/gi, (m, a = '') => {
      if (!/style\s*=/i.test(a)) return `<img${a} style="max-width:100%;height:auto;border:0;">`;
      if (/max-width/i.test(a)) return m;
      return `<img${a.replace(/style\s*=\s*(["'])/i, (x, q) => `style=${q}max-width:100%;${/[;"'\s]height\s*:/i.test(a) ? '' : 'height:auto;'}`)}>`;
    });
}

function imgTag(src, alt, px, pct) {
  return `<img src="${esc(src)}" alt="${esc(alt)}" width="${px}" style="display:block;width:${pct}%;max-width:${px}px;height:auto;border:0;outline:none;text-decoration:none;">`;
}

function renderBlock(b, s) {
  const base = `font-family:${s.font};color:${s.color};`;
  const pad = 'padding:14px 24px;';
  switch (b.type) {
    case 'heading': {
      const level = num(b.level, 2, 1, 3);
      const size = num(b.size, [0, 30, 24, 20][level], 12, 60);
      const line = num(b.lineWidth, 0, 0, 10) ? `border-bottom:${num(b.lineWidth, 0, 0, 10)}px solid ${color(b.lineColor, s.link)};` : '';
      const hStyle = `font-family:${s.headingFont || s.font};font-size:${size}px;line-height:1.3;font-weight:bold;text-align:${alignOf(b.align)};color:${color(b.color, s.color)};`;
      // "פס כותרת בתוך השוליים": הרקע והקו התחתון לא נמתחים עד קצה הגליון, אלא נשארים בתוך שולי הטקסט
      if (b.inset) {
        const bg = color(b.blockBg, '');
        return `<tr><td class="pad" align="center" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="${level === 1 ? 'h1' : ''}" align="${alignOf(b.align)}"${bg ? ` bgcolor="${bg}"` : ''} style="${bg ? `background:${bg};` : ''}${line}padding:9px 12px;${hStyle}">${esc(b.text)}</td></tr></table></td></tr>`;
      }
      return `<tr><td class="pad${level === 1 ? ' h1' : ''}" align="${alignOf(b.align)}" style="${pad}${line}${hStyle}">${esc(b.text)}</td></tr>`;
    }
    case 'text': {
      const tAlign = b.align === 'justifyc' ? 'justify' : alignOf(b.align);
      const tCss = `text-align:${tAlign};${b.align === 'justifyc' ? 'text-align-last:center;' : ''}`;
      const tStyle = `${base}font-size:${s.fontSize}px;line-height:1.6;${tCss}`;
      if (!b.box) return `<tr><td class="pad txt" align="${tAlign}" style="${pad}${tStyle}">${inlineRich(b.html, s)}</td></tr>`;
      // תיבה: הטקסט בתוך מסגרת או רקע משלו, בתוך שולי הגליון, עם אפשרות לפס כותרת מעליה
      const bw = num(b.boxLine, 1, 0, 8); const br = num(b.boxRadius, 0, 0, 40);
      const bc = color(b.boxLineColor, s.link); const bbg = color(b.boxBg, ''); const fg = color(b.boxColor, '');
      const title = String(b.boxTitle || '').trim();
      const tbg = color(b.boxTitleBg, s.link); const tfg = color(b.boxTitleColor, '#ffffff');
      const border = bw ? `border:${bw}px solid ${bc};` : '';
      const head = title ? `<tr><td align="center" bgcolor="${tbg}" style="background:${tbg};padding:10px 16px;font-family:${s.headingFont || s.font};font-size:20px;line-height:1.3;font-weight:bold;color:${tfg};text-align:center;${br ? `border-radius:${br}px ${br}px 0 0;` : ''}">${esc(title)}</td></tr>` : '';
      const radius = br ? `border-radius:${title ? `0 0 ${br}px ${br}px` : `${br}px`};` : '';
      return `<tr><td class="pad" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${s.dir}" style="border-collapse:separate;">${head}<tr><td class="txt" align="${tAlign}"${bbg ? ` bgcolor="${bbg}"` : ''} style="${bbg ? `background:${bbg};` : ''}${border}${radius}padding:18px 20px 4px 20px;${tStyle}${fg ? `color:${fg};` : ''}">${inlineRich(b.html, s)}</td></tr></table></td></tr>`;
    }
    case 'image': {
      if (!b.src) return '';
      const pct = num(b.widthPct, 100, 10, 100);
      const inner = b.fullBleed ? s.width : s.width - 48;
      const px = Math.round(inner * pct / 100);
      const al = alignOf(b.align, 'center');
      let img = imgTag(b.src, b.alt, px, 100);
      if (b.href && b.href !== 'https://') img = `<a href="${esc(b.href)}" target="_blank" style="text-decoration:none;">${img}</a>`;
      const cell = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${al}" width="${px}" style="width:${pct}%;max-width:${px}px;"><tr><td>${img}</td></tr></table>`;
      return `<tr><td class="${b.fullBleed ? '' : 'pad'}" align="${al}" style="${b.fullBleed ? 'padding:0;' : pad}">${cell}</td></tr>`;
    }
    case 'button': {
      const bg = color(b.bg, s.btnBg);
      const fg = color(b.color, s.btnColor);
      const r = num(b.radius, s.btnRadius, 0, 40);
      const al = alignOf(b.align, 'center');
      const [padY, padX, fs] = { s: [8, 18, 14], l: [16, 36, 19] }[b.size] || [12, 26, 16];
      const full = b.full ? ' width="100%"' : '';
      const jump = /^#[\w-]+$/.test(b.href || ''); // קפיצה לבלוק אחר באותו גליון: נפתחת באותו חלון
      return `<tr><td class="pad" align="${al}" style="${pad}"><table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${al}"${full}${b.full || b.outline ? ` style="${b.full ? 'width:100%;' : ''}${b.outline ? 'border-collapse:separate;' : ''}"` : ''}><tr><td${b.outline ? '' : ` bgcolor="${bg}"`} align="center" style="${b.outline ? `border:2px solid ${bg};` : `background:${bg};`}border-radius:${r}px;text-align:center;"><a href="${esc(b.href)}"${jump ? '' : ' target="_blank"'} style="display:block;padding:${padY}px ${padX}px;font-family:${s.font};font-size:${fs}px;line-height:1.5;font-weight:bold;color:${b.outline ? bg : fg};text-decoration:none;border-radius:${r}px;">${esc(b.text)}</a></td></tr></table></td></tr>`;
    }
    case 'columns': {
      // חלוקת הרוחב בין הטורים: אחוז הרוחב של הטור הימני (הראשון)
      const first = [30, 35, 40, 50, 60, 65, 70].includes(Number(b.ratio)) ? Number(b.ratio) : 50;
      const va = ['top', 'middle', 'bottom'].includes(b.valign) ? b.valign : 'top';
      const cells = (b.cols || []).slice(0, 2).map((c, i) => {
        const share = i === 0 ? first : 100 - first;
        const colW = Math.floor((s.width - 36) * share / 100) - 12;
        let img = '';
        if (c.src) {
          const pct = num(c.widthPct, 100, 10, 100);
          const px = Math.round(colW * pct / 100);
          const al = alignOf(c.imgAlign, 'center') === 'justify' ? 'center' : alignOf(c.imgAlign, 'center');
          let tag = imgTag(c.src, c.alt, px, 100);
          if (c.href && c.href !== 'https://') tag = `<a href="${esc(c.href)}" target="_blank" style="text-decoration:none;">${tag}</a>`;
          const gapCss = c.imgBelow ? 'margin:10px 0 0 0;' : 'margin:0 0 10px 0;';
          img = `<div align="${al}" style="${gapCss}text-align:${al};"><table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${al}" width="${px}" style="width:${pct}%;max-width:${px}px;"><tr><td>${tag}</td></tr></table></div>`;
        }
        const cls = b.reverseMobile ? (i === 0 ? 'colA' : 'colB') : 'col';
        const text = inlineRich(c.html, s);
        return `<td class="${cls} txt" width="${share}%" valign="${va}" style="width:${share}%;vertical-align:${va};padding:0 6px 12px 6px;${base}font-size:${s.fontSize}px;line-height:1.6;text-align:right;">${c.imgBelow ? text + img : img + text}</td>`;
      }).join('');
      return `<tr><td class="pad" style="padding:14px 18px;"><table role="presentation" class="${b.reverseMobile ? 'revt' : ''}" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${s.dir}"><tr>${cells}</tr></table></td></tr>`;
    }
    case 'divider':
      return `<tr><td class="pad" style="padding:8px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:${num(b.thick, 1, 1, 12)}px solid ${color(b.color, '#d9dce3')};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`;
    case 'spacer': {
      const hgt = num(b.height, 24, 4, 200);
      return `<tr><td style="height:${hgt}px;font-size:0;line-height:${hgt}px;">&nbsp;</td></tr>`;
    }
    case 'social': {
      const links = (b.links || []).filter((l) => l.href && l.href !== 'https://' && l.label);
      if (!links.length) return '';
      const al = alignOf(b.align, 'center');
      return `<tr><td class="pad" align="${al}" style="${pad}text-align:${al};">${links.map((l) => `<a href="${esc(l.href)}" target="_blank" style="display:inline-block;margin:0 3px 6px 3px;padding:7px 16px;border:1px solid ${s.link};border-radius:99px;font-family:${s.font};font-size:14px;color:${s.link};text-decoration:none;">${esc(l.label)}</a>`).join('')}</td></tr>`;
    }
    case 'menu': {
      const links = (b.links || []).filter((l) => l.href && l.href !== 'https://' && l.label);
      if (!links.length) return '';
      const al = alignOf(b.align, 'center');
      return `<tr><td class="pad" align="${al}" style="padding:10px 24px;${base}font-size:15px;font-weight:bold;text-align:${al};">${links.map((l) => `<a href="${esc(l.href)}" target="_blank" style="color:${s.link};text-decoration:none;">${esc(l.label)}</a>`).join(' &nbsp;·&nbsp; ')}</td></tr>`;
    }
    case 'video': {
      if (!b.url) return '';
      const thumb = b.thumb || youtubeThumb(b.url);
      const px = s.width - 48;
      const cap = `<a href="${esc(b.url)}" target="_blank" style="font-family:${s.font};font-size:${s.fontSize}px;font-weight:bold;color:${s.link};text-decoration:none;">&#9654; ${esc(b.caption || 'לצפייה בסרטון')}</a>`;
      const pic = thumb ? `<a href="${esc(b.url)}" target="_blank" style="text-decoration:none;">${imgTag(thumb, b.caption || 'סרטון', px, 100)}</a><div style="height:10px;line-height:10px;font-size:0;">&nbsp;</div>` : '';
      return `<tr><td class="pad" align="center" style="${pad}text-align:center;">${pic}${cap}</td></tr>`;
    }
    case 'poll': {
      const pid = /^[a-z0-9]{4,12}$/.test(b.pid || '') ? b.pid : '';
      const opts = (b.options || []).map((o) => String(o || '').trim()).filter(Boolean).slice(0, 6);
      if (!pid || !opts.length) return '';
      const btns = opts.map((o, i) => `<a href="{{BASE}}/poll/{{TOKEN}}/${pid}/${i}" target="_blank" style="display:inline-block;margin:0 4px 8px 4px;padding:9px 18px;border:2px solid ${s.btnBg};border-radius:${s.btnRadius}px;font-family:${s.font};font-size:15px;font-weight:bold;color:${s.btnBg};text-decoration:none;">${esc(o)}</a>`).join('');
      const pTitle = String(b.title || '').trim() ? `<div style="font-family:${s.headingFont || s.font};font-size:${s.fontSize + 2}px;font-weight:bold;line-height:1.4;margin:0 0 6px 0;">${esc(b.title)}</div>` : '';
      const pIntro = String(b.intro || '').trim() ? `<div style="font-size:${Math.max(13, s.fontSize - 1)}px;line-height:1.6;margin:0 0 12px 0;">${esc(b.intro).replace(/\n/g, '<br>')}</div>` : '';
      const pNote = String(b.note || '').trim() ? `<div style="font-size:14px;line-height:1.5;color:${s.btnBg};margin:6px 0 4px 0;">${esc(b.note)}</div>` : '';
      const inner = `${pTitle}${pIntro}<div style="font-size:${s.fontSize + 1}px;font-weight:bold;line-height:1.5;margin:0 0 12px 0;">${esc(b.question)}</div>${btns}${pNote}`;
      if (b.frame) return `<tr><td class="pad" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${s.dir}" style="border-collapse:separate;"><tr><td align="center" style="border:2px solid ${s.btnBg};border-radius:10px;padding:18px 14px 10px;${base}text-align:center;">${inner}</td></tr></table></td></tr>`;
      return `<tr><td class="pad" align="center" style="${pad}${base}text-align:center;">${inner}</td></tr>`;
    }
    case 'html':
      return `<tr><td class="pad txt" style="${pad}${base}font-size:${s.fontSize}px;line-height:1.6;">${b.html || ''}</td></tr>`;
    case 'langs': {
      // כפתורי מעבר לתרגום. מופיע רק כפתור של שפה שהתרגום שלה אושר (בעורך מוצגים שניהם)
      const urls = s.langUrls || {};
      const fg = color(b.color, s.link);
      const btns = [['yi', 'rtl'], ['en', 'ltr']].filter(([l]) => urls[l] && String(b[l] || '').trim())
        .map(([l, d]) => `<a href="${esc(urls[l])}" dir="${d}" style="display:inline-block;margin:3px 5px;padding:6px 16px;border:1px solid ${fg};border-radius:99px;font-family:${s.font};font-size:14px;font-weight:bold;color:${fg};text-decoration:none;">${esc(b[l])}</a>`);
      if (!btns.length) return '';
      return `<tr><td class="pad" align="${alignOf(b.align, 'center')}" style="padding:8px 18px;text-align:${alignOf(b.align, 'center')};">${btns.join('')}</td></tr>`;
    }
    case 'footer':
      return `<tr><td class="pad" align="center" style="${pad}font-family:${s.font};font-size:13px;line-height:1.6;color:#6b7280;text-align:center;">${inlineRich(b.html, { ...s, link: '#6b7280' })}</td></tr>`;
    default:
      return '';
  }
}

/** שם עוגן תקין: אותיות באנגלית, ספרות ומקף. מחזיר '' אם אין. */
export const anchorName = (v) => { const t = String(v || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30); return /^[a-z]/.test(t) ? t : ''; };

function renderOne(b, s, synced, depth = 0, mark = '') {
  if (!b) return '';
  if (b.type === 'synced') return depth > 2 ? '' : renderOne(synced && synced[b.ref], s, synced, depth + 1, mark);
  let row = renderBlock(b, s);
  if (!row) return '';
  const blockBg = color(b.blockBg, '');
  if (blockBg && b.type !== 'html' && !(b.type === 'heading' && b.inset)) {
    row = row.replace(/^<tr><td([^>]*?)style="/, `<tr><td$1bgcolor="${blockBg}" style="background:${blockBg};`);
  }
  // עוגן: שם לבלוק, כדי שכפתור או קישור "קפיצה לבלוק" יוכלו להגיע אליו
  const anchor = anchorName(b.anchor);
  if (anchor) row = row.replace(/^<tr><td([^>]*)>/, `<tr><td$1><a name="${anchor}" id="${anchor}" style="display:block;height:0;line-height:0;font-size:0;"></a>`);
  // מרווח מעל ומתחת לבלוק: שורת טבלה ריקה בגובה קבוע, שמוצגת באותה צורה בכל תוכנות הדואר
  const gapBg = b.type === 'heading' && b.inset ? '' : blockBg;
  const gap = (px) => (px ? `<tr><td${gapBg ? ` bgcolor="${gapBg}"` : ''} style="height:${px}px;font-size:0;line-height:${px}px;${gapBg ? `background:${gapBg};` : ''}">&nbsp;</td></tr>` : '');
  const attr = (b.hideMobile ? ' class="hm"' : b.hideDesktop ? ' class="hd" style="display:none;mso-hide:all;"' : '') + mark;
  row = [gap(num(b.spaceTop, 0, 0, 200)), row, gap(num(b.spaceBottom, 0, 0, 200))].filter(Boolean).map((r) => (attr ? r.replace(/^<tr/, '<tr' + attr) : r)).join('\n');
  // תנאי תצוגה: הבלוק נשלח רק לחברי רשימה מסוימת, או רק למי שאינו חבר בה. השרת מסנן לפי הנמען
  const onlyList = Number(b.onlyList) || 0;
  if (onlyList > 0) row = `<!--nm-if:${b.notInList ? '!' : ''}L${onlyList}-->${row}<!--nm-end-->`;
  return row;
}

export function renderDesign(design, { subject = '', preheader = '', synced = null, editor = false, langs = null, lang = '' } = {}) {
  const d = design && design.settings ? design : defaultDesign();
  const s = { ...defaultDesign().settings, ...d.settings };
  s.width = num(s.width, 600, 320, 800);
  s.fontSize = num(s.fontSize, 17, 10, 30);
  s.bg = color(s.bg, '#eef0f4'); s.contentBg = color(s.contentBg, '#ffffff');
  s.color = color(s.color, '#1a1a1a'); s.link = color(s.link, '#1b4fd8');
  s.dir = s.dir === 'ltr' ? 'ltr' : 'rtl';
  s.langUrls = langs;
  s.btnBg = color(s.btnBg, '#1b4fd8'); s.btnColor = color(s.btnColor, '#ffffff'); s.btnRadius = num(s.btnRadius, 6, 0, 40);
  const mfs = num(s.mobileFontSize, 0, 0, 30);
  s.font = fontOk(s.font, FONTS[0][0]);
  s.headingFont = s.headingFont ? fontOk(s.headingFont, '') : '';
  // במצב עריכה כל בלוק מסומן במספרו, כדי שלחיצה עליו בתצוגה המקדימה תפתח אותו לעריכה
  const rows = (d.blocks || []).map((b, i) => renderOne(b, s, synced, 0, editor ? ` data-b="${i}"` : '')).join('\n');
  // הריפוד אחרי התקציר מונע מתוכנת הדואר למשוך טקסט מגוף המייל לשורת התצוגה המקדימה
  const pre = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${s.bg};">${esc(preheader)}${'&#847;&zwnj;&nbsp;'.repeat(70)}</div>` : '';
  const out = `<!DOCTYPE html>
<html lang="${lang || (s.dir === 'rtl' ? 'he' : 'en')}" dir="${s.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(subject)}</title>
<style>
body{margin:0;padding:0;}
table{border-collapse:collapse;}
img{border:0;}
@media only screen and (max-width:${s.width + 20}px){
  .wrap{width:100% !important;}
  .col{display:block !important;width:100% !important;box-sizing:border-box;}
  .pad{padding-left:16px !important;padding-right:16px !important;}
  .h1{font-size:25px !important;}
  .hm{display:none !important;}
  .hd{display:table-row !important;}
  .revt{display:table !important;width:100% !important;}
  .colA{display:table-footer-group !important;width:100% !important;}
  .colB{display:table-header-group !important;width:100% !important;}${mfs ? `\n  .txt{font-size:${mfs}px !important;}` : ''}
}
</style>
</head>
<body style="margin:0;padding:0;background:${s.bg};">
${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.bg}" style="background:${s.bg};">
<tr><td align="center" style="padding:16px 8px;">
<table role="presentation" class="wrap" width="${s.width}" cellpadding="0" cellspacing="0" border="0" dir="${s.dir}" bgcolor="${s.contentBg}" style="width:${s.width}px;max-width:100%;background:${s.contentBg};">
${rows}
</table>
</td></tr>
</table>
</body>
</html>`;
  const links = fontLinks(out);
  // בתצוגת העריכה הקישור לגופנים בסוף הגוף, כדי שתצוגה מקדימה לא תיתקע אם Google Fonts חסום או איטי
  return editor ? out.replace('</body>', links + '</body>') : out.replace('<style>', links + '<style>');
}

const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", middot: '·', ndash: '–', mdash: '—' };

export function htmlToText(htmlStr) {
  return String(htmlStr || '')
    .replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, '')
    .replace(/<div style="display:none[\s\S]*?<\/div>/gi, '')
    .replace(/<a\s[^>]*href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, text) => {
      const t = text.replace(/<[^>]+>/g, '').trim();
      if (!t) return '';
      return /^mailto:/i.test(href) || t === href ? t : `${t} ( ${href} )`;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? (e[0] === '#' ? String.fromCodePoint(Number(e.slice(1)) || 32) : m))
    .replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n').trim();
}
