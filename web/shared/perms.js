// רשימת ההרשאות. משותפת לשרת ולדפדפן.
export const PERM_GROUPS = [
  ['גליונות', [
    ['campaigns.view', 'צפייה בגליונות'], ['campaigns.edit', 'יצירה ועריכה, בלוקים שמורים, תבניות, ושליחת בדיקה לכתובות הקבועות'],
    ['campaigns.send', 'שליחה, תזמון, השהיה ואוטומציות'], ['stats.view', 'צפייה בנתוני שליחה ורשימות נמענים לפי תגובה, וייצוא תוצאות סקר בלבד'],
    ['stats.export', 'ייצוא נתוני שליחה: דוח Excel מלא ורשימות נמענים לפי תגובה'],
  ]],
  ['נמענים', [
    ['subscribers.view', 'צפייה בנמענים'], ['subscribers.edit', 'הוספה, עריכה ופעולות מרוכזות'],
    ['subscribers.import', 'ייבוא'], ['subscribers.export', 'ייצוא'],
  ]],
  ['רשימות תפוצה', [['lists.view', 'צפייה ברשימות'], ['lists.edit', 'יצירה ועריכה']]],
  ['ניהול', [['settings.manage', 'הגדרות המערכת ודף ההרשמה'], ['users.manage', 'ניהול משתמשים והרשאות']]],
];
export const ALL_PERMS = PERM_GROUPS.flatMap(([, items]) => items.map(([key]) => key));

const RULES = [
  [/^\/(logout|password|dashboard)$/, null],
  [/^\/users/, 'users.manage'],
  [/^\/settings/, 'settings.manage'],
  [/^\/backups/, 'settings.manage'],
  [/^\/system/, 'settings.manage'],
  [/^\/legacy/, 'campaigns.edit'],
  [/^\/upload$/, ['campaigns.edit', 'settings.manage']],
  [/^\/lists/, { GET: 'lists.view', _: 'lists.edit' }],
  [/^\/import\/(remove|restore)$/, 'subscribers.edit'],
  [/^\/import$/, 'subscribers.import'],
  [/^\/export$/, 'subscribers.export'],
  [/^\/bulk\/export$/, 'subscribers.export'],
  [/^\/bulk\/(count|options)$/, 'subscribers.view'],
  [/^\/bulk/, { GET: 'subscribers.view', _: 'subscribers.edit' }],
  [/^\/stats\/overview/, 'stats.view'],
  [/^\/subscribers/, { GET: 'subscribers.view', _: 'subscribers.edit' }],
  [/^\/(brand|blocks|templates)/, { GET: 'campaigns.view', _: 'campaigns.edit' }],
  [/^\/campaigns\/:id\/(send|pause|resume|unschedule|requeue-blocked|add-lists)$/, 'campaigns.send'],
  [/^\/campaigns\/:id\/people\/list$/, 'subscribers.edit'],
  [/^\/campaigns\/:id\/(people\.csv|report\.xlsx)$/, 'stats.export'],
  [/^\/campaigns\/:id\/(stats|people|polls\.xlsx)$/, 'stats.view'],
  [/^\/campaigns\/:id\/check$/, 'campaigns.view'],
  [/^\/campaigns/, { GET: 'campaigns.view', _: 'campaigns.edit' }],
  [/^\/ai\/test$/, 'settings.manage'],
  [/^\/ai(\/design)?$/, 'campaigns.edit'],
  [/^\/queue\/(extra|domains)$/, 'campaigns.send'],
  [/^\/queue$/, 'campaigns.view'],
  [/^\/automations/, { GET: 'campaigns.view', _: 'campaigns.send' }],
];

/** ההרשאה הנדרשת לנתיב API. נתיב שלא מופיע בכללים פתוח למנהלים בלבד. */
export function permFor(method, pattern) {
  for (const [rx, rule] of RULES) {
    if (!rx.test(pattern)) continue;
    if (rule === null || typeof rule === 'string' || Array.isArray(rule)) return rule;
    return rule[method] || rule._;
  }
  return 'users.manage';
}
