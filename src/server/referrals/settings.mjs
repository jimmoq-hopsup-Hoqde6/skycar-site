/** Off unless REFERRALS is "on": every reward costs Skycar money. Rewards already earned keep working when it is off. */
export const referralsOn = (env = process.env) => env.REFERRALS === 'on';
