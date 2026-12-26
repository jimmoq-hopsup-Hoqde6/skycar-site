// Loaded into the test server with NODE_OPTIONS=--require: emails for Resend go to the test's own stand-in instead.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => String(input?.url ?? input).startsWith('https://api.resend.com/')
  ? realFetch(`${process.env.TEST_RESEND_URL}/resend/emails`, init) : realFetch(input, init);
