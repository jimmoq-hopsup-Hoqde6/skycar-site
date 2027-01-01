// The rules every technician agrees to (D-058, D-064). The exact words are saved with each agreement, so this is the only place
// they are written. Change a word and the version must change too: everyone is then asked again. A test holds the two together.
export const TECHNICIAN_RULES = Object.freeze({
  version: '2027-01-02',
  rules: [
    {
      id: 'payment', title: 'Every payment goes through Skycar',
      intro: 'For jobs you get through Skycar, we don’t accept payments outside the app. That includes cash, bank transfers and any extra work.',
      never: [],
      broken: 'If you take a payment outside Skycar and don’t tell us:',
      results: ['Your account will be paused or blocked.', 'Skycar won’t handle any warranty for that work.'],
      end: 'If a customer wants to pay you directly, ask them to pay in Skycar instead. Work you find yourself isn’t affected.',
    },
    {
      id: 'conduct', title: 'We don’t tolerate inappropriate behaviour',
      intro: 'You work at people’s homes, and everyone there must feel safe with you. On a Skycar job and in every message, never:',
      never: [
        'harass, threaten or insult anyone',
        'make sexual comments or advances',
        'treat anyone worse because of who they are, such as their race, religion, sex, age or disability',
        'turn up affected by alcohol or drugs',
        'use a customer’s details for anything but the job',
      ],
      broken: 'If you break this rule:',
      results: ['Your account will be paused while we look into it.', 'You can be removed from Skycar for good.'],
      end: 'This works both ways. If a customer behaves like this towards you, tell Skycar.',
    },
  ],
  agree: 'I’ve read Skycar’s rules on payments and behaviour, and I agree to them.',
});

/** The rules as plain text, as they are kept with each agreement. */
export function rulesText({ rules, agree } = TECHNICIAN_RULES) {
  const list = items => items.map(item => `- ${item}`);
  return [...rules.map(rule => [rule.title, rule.intro, ...list(rule.never), rule.broken, ...list(rule.results), rule.end].join('\n')), agree].join('\n\n');
}

const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** @param {any} value @returns {{ agreed_at: string | null }} */
export function readRulesAgreement(value) {
  if (!value || typeof value !== 'object' || !(value.agreed_at === null || time(value.agreed_at))) throw new Error('Skycar’s rules could not be loaded.');
  return { agreed_at: value.agreed_at };
}

/** @param {any} value @returns {{ expert_id: string, business_name: string, agreed_at: string | null }[]} */
export function readRulesAgreements(value) {
  if (!Array.isArray(value) || !value.every(item => item && typeof item.expert_id === 'string' && typeof item.business_name === 'string')) throw new Error('The list could not be loaded.');
  return value.map(item => ({ expert_id: item.expert_id, business_name: item.business_name, ...readRulesAgreement(item) }));
}
