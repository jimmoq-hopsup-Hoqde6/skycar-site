// The goal lists for customers and technicians (docs/GOALS.md). The database counts, this file decides what each number unlocks.
// `metal` is how the badge looks. A reward worth money would be a new field on a goal: none is decided, so none is promised here.

/** @typedef {{ id: string, badge: string, goal: string, icon: string, metal?: 'silver' | 'black', target: number, of: (facts: Record<string, number>) => number, next?: { href: string, label: string }, note?: string }} GoalRule */

/** @type {readonly GoalRule[]} */
const customer = [
  { id: 'first-car', badge: 'Garage Opener', goal: 'Add a car to your Garage', icon: 'garage', target: 1, of: f => f.cars, next: { href: '/garage', label: 'Open your Garage' } },
  { id: 'first-job', badge: 'First Shine', goal: 'Have your first job finished', icon: 'care', target: 1, of: f => f.jobs, next: { href: '/care/start', label: 'Book a service' } },
  { id: 'first-rating', badge: 'Honest Voice', goal: 'Rate a technician after a job', icon: 'star', target: 1, of: f => f.ratings, note: 'Every honest rating counts, high or low.', next: { href: '/garage/jobs', label: 'Open My Jobs' } },
  { id: 'my-technician', badge: 'Trusted Hands', goal: 'Keep a technician you’d ask again', icon: 'shield', target: 1, of: f => f.saved, next: { href: '/garage/jobs', label: 'Open My Jobs' } },
  { id: 'both-services', badge: 'Inside and Out', goal: 'Have a repair and a clean finished', icon: 'polish', metal: 'silver', target: 2, of: f => f.services, next: { href: '/care/start', label: 'Book a service' } },
  { id: 'five-jobs', badge: 'Skycar Regular', goal: 'Have five jobs finished', icon: 'jobs', metal: 'black', target: 5, of: f => f.jobs, next: { href: '/care/start', label: 'Book a service' } },
];

/** @type {readonly GoalRule[]} */
const technician = [
  { id: 'photo', badge: 'Friendly Face', goal: 'Have your profile photo approved', icon: 'person', target: 1, of: f => f.photo, next: { href: '/technician/profile/details', label: 'Go to your photo' } },
  { id: 'hours', badge: 'Open for Work', goal: 'Set your usual hours', icon: 'clock', target: 1, of: f => f.hours, next: { href: '/technician/availability', label: 'Set your hours' } },
  { id: 'first-job', badge: 'First Finish', goal: 'Finish your first job', icon: 'check', target: 1, of: f => f.jobs },
  { id: 'first-rating', badge: 'First Review', goal: 'Get your first customer rating', icon: 'star', target: 1, of: f => f.ratings, note: 'Any rating counts. Please don’t ask customers for a certain number of stars.' },
  { id: 'jobs-10', badge: 'Skycar Ten', goal: 'Finish 10 jobs', icon: 'jobs', target: 10, of: f => f.jobs },
  { id: 'jobs-50', badge: 'Skycar Silver', goal: 'Finish 50 jobs', icon: 'polish', metal: 'silver', target: 50, of: f => f.jobs },
  { id: 'jobs-100', badge: 'Skycar Black', goal: 'Finish 100 jobs', icon: 'shield', metal: 'black', target: 100, of: f => f.jobs },
];

export const GOAL_FACTS = Object.freeze({ customer: ['cars', 'jobs', 'services', 'ratings', 'saved'], technician: ['photo', 'hours', 'jobs', 'ratings'] });
const RULES = { customer, technician };

/** @param {'customer' | 'technician'} side @param {any} value @returns {Record<string, number>} */
export function readGoalFacts(side, value) {
  return Object.fromEntries(GOAL_FACTS[side].map(name => {
    if (!Number.isSafeInteger(value?.[name]) || value[name] < 0) throw new Error('Unsupported goals response');
    return [name, value[name]];
  }));
}

/** @param {'customer' | 'technician'} side @param {Record<string, number>} facts */
export function goalList(side, facts) {
  const goals = RULES[side].map(({ of, ...rule }) => {
    const done = Math.min(of(facts), rule.target);
    return { ...rule, done, unlocked: done === rule.target };
  });
  return { goals, unlocked: goals.filter(goal => goal.unlocked).length, next: goals.find(goal => !goal.unlocked) ?? null };
}
