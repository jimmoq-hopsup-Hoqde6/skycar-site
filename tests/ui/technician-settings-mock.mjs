// Made-up answer of /api/v1/technician/profile, for every UI test that opens the technician's Profile page.
export const settings = (changed = {}) => ({
  hidden_since: null, business_name: 'Synthetic Panel Care', description: 'Mobile repairs at your home.', insurance_valid_until: '2030-12-31', email: 'sam@skycar.example',
  application: { kind: 'business', contact_name: 'Sam Example', phone: '0400 000 000', abn: '51824753556', insurer: 'Example Insurance', insurance_policy_number: 'PL-1' },
  change: null, stopped_by: [], open: { bookings: 0, unfinished: 0, guarantee_until: null, unpaid: 0, reserve_cents: 0 }, ...changed,
});
/** ...and of /api/v1/technician/phone. */
export const phoneState = (changed = {}) => ({ mode: 'off', technician: true, number: '+61400000000', checked: false, request: null, ...changed });
/** Register this after any catch-all route: Playwright asks the newest route first. */
export const mockSettings = async (page, account, changed) => { await page.route('**/api/v1/technician/phone', route => route.fulfill({ json: { data: phoneState() } })); await page.route('**/api/v1/technician/profile', route => route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: settings(changed) } })); };
