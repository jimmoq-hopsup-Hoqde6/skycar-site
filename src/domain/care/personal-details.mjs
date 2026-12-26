// Keeps personal details out of the customer and technician chat (Marcel, 26 December 2026): phone numbers, email and street
// addresses, links, social media and bank details. The street address is already on the booking for the technician.
// The page uses it to explain straight away, and the server uses it to refuse. It also reads the usual ways around it:
// spaced or spelled-out digits, "at gmail dot com", and a number split over several messages.
const WORDS = { zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
const WORD = Object.keys(WORDS).join('|');
const PROVIDERS = 'gmail|googlemail|hotmail|outlook|live|icloud|yahoo|bigpond|optusnet|iinet|internode|adam|proton|protonmail|me|msn';
const ENDINGS = 'com|net|org|au|io|co|me|biz|info|app|dev|edu|gov';

const EMAIL = [
  /[\p{L}\p{N}._%+-]+\s*@\s*[\p{L}\p{N}-]+(\s*\.\s*[\p{L}\p{N}-]+)+/u,
  // sam at gmail dot com, sam (at) example [dot] com
  new RegExp(`[\\p{L}\\p{N}._%+-]+\\s*(?:@|[([{]\\s*at\\s*[)\\]}]|\\bat\\b)\\s*[\\p{L}\\p{N}-]+\\s*(?:[([{]\\s*dot\\s*[)\\]}]|\\bdot\\b)\\s*(?:${ENDINGS})\\b`, 'u'),
  // sam at gmail.com, sam@gmail
  new RegExp(`(?:@|[([{]\\s*at\\s*[)\\]}]|\\bat\\b)\\s*(?:${PROVIDERS})\\s*(?:\\.|\\bdot\\b)\\s*(?:${ENDINGS})\\b`, 'u'),
  new RegExp(`[\\p{L}\\p{N}._%+-]@\\s*(?:${PROVIDERS})\\b`, 'u'),
  /\b(?:gmail|googlemail|hotmail|bigpond|optusnet|protonmail)\b/u,
];

function plain(text) {
  // Look-alike digits, invisible characters and keycap emoji.
  return String(text).normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF\u00AD\uFE0F\u20E3]/g, '').toLowerCase();
}

function digits(text) {
  return text
    .replace(new RegExp(`\\b(double|triple)[\\s-]+(${WORD}|\\d)\\b`, 'g'), (_, times, digit) => (WORDS[digit] ?? digit).repeat(times === 'double' ? 2 : 3))
    .replace(new RegExp(`\\b(${WORD})\\b`, 'g'), word => WORDS[word])
    // The letter o typed for a zero.
    .replace(/(?<![\p{L}\p{N}])[\do](?:[\s.-]*[\do])+(?!\p{L})/gu, run => (/\d/.test(run) ? run.replaceAll('o', '0') : run));
}

// 04…, 02/03/07/08…, +61…, 1300/1800…, however it is spaced.
const AUSTRALIAN = /(?<!\d)(?:(?:\+|00)?61[^\p{L}\d$]{0,3}0?|0)[^\p{L}\d$]{0,3}[23478](?:[^\p{L}\d$]{0,3}\d){8}(?!\d)|(?<!\d)1[38]00(?:[^\p{L}\d$]{0,3}\d){6}(?!\d)/u;
const DATE_OR_TIME = /\b\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*(?:20)?\d{2}\b|\b20\d{2}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[:.]\d{2}(?!\d)/g;
// Only for the count of digits below. A phone number that starts like one is still found in the text as it was typed.
const DAY = '(?:0?[1-9]|[12]\\d|3[01])', MONTH = '(?:0?[1-9]|1[0-2])', CLOCK = '(?:0?[5-9]|1\\d|2[0-3])(?:00|15|30|45)';
const DAYS_AND_TIMES = new RegExp(`(?<![\\d/])${DAY}[/.]${MONTH}(?![\\d/])|\\b${DAY} ${MONTH} 20\\d{2}\\b|\\b${CLOCK}\\s*(?:-|–|to)\\s*${CLOCK}\\b`, 'g');
// "02/01 03/01 04/01": nothing but dates, so it can't be a number with something in front or behind.
const DATE_LIST = new RegExp(`(?<![\\d/+])(?<!\\d[\\s.-]{1,3})${DAY}/${MONTH}(?:[\\s,]+${DAY}/${MONTH})+(?![\\s.,/-]*\\d)`, 'g');
// "28 29 30 31": days of the month, in order.
const dayList = run => { const days = run.match(/\d+/g).map(Number); return days.every((day, index) => day >= 1 && day <= 31 && (!index || day > days[index - 1])); };
const LONG_NUMBER = /\d(?:[\s.()/_*-]{0,3}\d){7,}/;

const LINK = new RegExp(`https?:|\\bwww\\.|\\b[\\p{L}\\p{N}-]{2,}\\.(?:com|net|org|au|io|biz|info|app)\\b`, 'u');
const SOCIAL = /(?<![\p{L}\p{N}])@[\p{L}\p{N}_.]{3,}|\b(?:whats\s?app|telegram|instagram|insta|facebook|messenger|snapchat|we\s?chat|viber|tik\s?tok)\b/u;
const BANK = /\b(?:bsb|pay\s?id|pay\s?pal|bank details|account (?:number|no))\b/u;
// "2 cars on the road" is not an address. Words such as drive and close need a name in front: "8 Example Close".
const NOT_A_NAME = '(?!(?:the|on|a|an|of|in|my|your|to|and|or|at|by|off|down|from|up|cars?|spots?|side|main|same|other|mins?|minutes?|hours?|hrs?|metres?|meters?|km|m|am|pm)\\b)';
const STREET = new RegExp(`\\b\\d+[a-z]?(?:\\s*/\\s*\\d+)?,?\\s+(?:${NOT_A_NAME}[\\p{L}'’-]+\\s+){1,3}(?:street|st|road|rd|avenue|ave|terrace|tce|crescent|cres|highway|hwy|boulevard|blvd|parade|pde)\\b`, 'iu');
const NAMED_STREET = /\b\d+[A-Za-z]?,?\s+(?:\p{Lu}[\p{L}'’-]+\s+){1,2}(?:[Dd]rive|[Dd]r|[Cc]ourt|[Cc]t|[Pp]lace|[Pp]l|[Cc]lose|[Ll]ane|[Ww]ay|[Gg]rove|[Cc]ircuit)\b/u;

/** @typedef {'phone' | 'email' | 'link' | 'social' | 'bank' | 'address'} PersonalDetail */
/** @param {string} text @returns {PersonalDetail | null} */
export function personalDetails(text) {
  const value = plain(text);
  if (EMAIL.some(pattern => pattern.test(value))) return 'email';
  const numbers = digits(value).replace(DATE_LIST, ' on '), withoutTimes = numbers.replace(DATE_OR_TIME, ' at ');
  const counted = withoutTimes.replace(DAYS_AND_TIMES, ' at ').replace(/(?<!\d)\d{1,2}(?:[\s,]+\d{1,2}(?!\d))+/g, run => (dayList(run) ? ' on ' : run));
  // A list of times such as "9:30, 10:30, 11:30" is not a phone number.
  if (AUSTRALIAN.test(withoutTimes) || AUSTRALIAN.test(numbers.replace(/\b\d{1,2}:\d{2}\b|\d{1,2}\/\d{1,2}\/(?:20)?\d{2}\b/g, ' at ')) || LONG_NUMBER.test(counted)) return 'phone';
  if (LINK.test(value)) return 'link';
  if (SOCIAL.test(value)) return 'social';
  if (BANK.test(value)) return 'bank';
  if (STREET.test(value) || NAMED_STREET.test(String(text).normalize('NFKC'))) return 'address';
  return null;
}

/**
 * The same check for a new message that follows the sender's own recent ones, oldest first. Only a number that runs on
 * from the end of one message to the start of the next counts.
 * @param {string[]} earlier @param {string} text @returns {PersonalDetail | null}
 */
export function personalDetailsAcross(earlier, text) {
  const alone = personalDetails(text);
  if (alone) return alone;
  let joined = digits(plain(text)).trim();
  if (!/^[+(]?\d/.test(joined)) return null;
  for (const before of [...earlier].reverse()) {
    const previous = digits(plain(before)).trim();
    if (!/\d\)?$/.test(previous)) return null;
    joined = `${previous} ${joined}`;
    if (AUSTRALIAN.test(joined)) return 'phone';
    if (!/^[+(]?\d[\d\s().-]*$/.test(previous)) return null;
  }
  return null;
}

export const PERSONAL_DETAILS_MESSAGE = 'This wasn’t sent because it looks like it has personal details in it. Please take out any phone number, email, address, link, social media or bank details. Everything your booking needs is already in Skycar.';
