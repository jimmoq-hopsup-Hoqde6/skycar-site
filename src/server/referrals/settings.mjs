/** A referral only gives points on the customers' reward bar, so inviting is on and off with that bar (docs/REFERRALS.md).
 * Money rewards earned before 2027 keep working either way. */
export const referralsOn = (env = process.env) => env.CUSTOMER_REWARD === 'on';
