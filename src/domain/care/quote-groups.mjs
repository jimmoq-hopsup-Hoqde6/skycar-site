export const MAX_FEATURED_MEMBERS = 3;

/**
 * Up to three exclusive members are the preferred technicians, shown first. Every other quote is a "further technician". Each group keeps the order it
 * arrived in (lowest price first), so no quote is hidden and members beyond three join the rest.
 * @template {{ member?: boolean }} Q
 * @param {readonly Q[]} quotes
 */
export function groupQuotes(quotes) {
  const members = quotes.filter(quote => quote.member === true).slice(0, MAX_FEATURED_MEMBERS);
  return { members, others: quotes.filter(quote => !members.includes(quote)) };
}
