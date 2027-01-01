import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { goodTimeToAsk, googleReviewUrl } from '../../src/domain/care/google-review.mjs';
import { renderGoogleReviewEmail, sendGoogleReviewEmails, stopKey, verifyStopKey } from '../../src/server/care/google-reviews.mjs';

const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301', secret = 'synthetic', reviewUrl = 'https://g.page/r/Synthetic123/review', baseUrl = 'https://skycar.test';
const day = new Date('2027-01-12T03:00:00Z'), night = new Date('2027-01-12T12:00:00Z'); // 1:30 pm and 10:30 pm in Adelaide

test('nobody is asked without a real Google link', () => {
  assert.equal(googleReviewUrl({ GOOGLE_REVIEW_URL: ` ${reviewUrl} ` }), reviewUrl);
  assert.ok(googleReviewUrl({ GOOGLE_REVIEW_URL: 'https://search.google.com/local/writereview?placeid=x' }));
  for (const bad of [undefined, '', 'on', 'http://g.page/r/x/review', 'https://g.page', 'https://g.page.example.com/r/x', 'https://a@g.page/r/x', 'javascript:alert(1)'])
    assert.equal(googleReviewUrl({ GOOGLE_REVIEW_URL: bad }), null, String(bad));
});

test('reminders wait for the daytime in Adelaide', () => {
  assert.equal(goodTimeToAsk(day), true); assert.equal(goodTimeToAsk(night), false);
  assert.equal(goodTimeToAsk(new Date('2027-01-11T22:29:00Z')), false); assert.equal(goodTimeToAsk(new Date('2027-01-11T22:30:00Z')), true);
});

test('the email asks neutrally, offers nothing and can be stopped', () => {
  const email = renderGoogleReviewEmail({ journeyId: id, reviewUrl, baseUrl, secret });
  for (const part of [email.text, email.html]) {
    assert.ok(part.includes(reviewUrl)); assert.ok(part.includes(stopKey(secret, id)));
    assert.doesNotMatch(part, /5.star|five star|happy|points|credit|discount|gift|reward/i);
  }
  assert.ok(email.html.includes(`${baseUrl}/images/brand/`), 'the logo comes from Skycar, not from Google');
  assert.ok(verifyStopKey(secret, id, stopKey(secret, id)));
  for (const [other, key] of [[id, 'f'.repeat(64)], [id, ''], ['x', stopKey(secret, 'x')], [id, undefined]]) assert.equal(verifyStopKey(secret, other, key), false);
});

test('each claimed customer is emailed and recorded, and none at night', async () => {
  const calls = [], sent = [];
  const db = { rpc: async (name, args) => { calls.push([name, args]); return { error: null, data: name === 'care_google_review_claim' ? [{ journey_id: id, email: 'pat@example.com' }] : null }; } };
  const options = { db, send: async message => { sent.push(message); return { outcome: 'retry' }; }, reviewUrl, baseUrl, secret };
  assert.deepEqual(await sendGoogleReviewEmails({ ...options, now: night }), { claimed: 0, sent: 0 });
  assert.equal(calls.length, 0);
  assert.deepEqual(await sendGoogleReviewEmails({ ...options, now: day }), { claimed: 1, sent: 0 });
  assert.equal(sent[0].to, 'pat@example.com');
  assert.deepEqual(calls.at(-1), ['care_google_review_finish', { p_journey: id, p_outcome: 'retry' }]);
});

// Google removes reviews that were only asked of happy customers.
test('nothing that decides who is asked reads the stars', () => {
  const script = readFileSync('supabase/migrations/20270222090000_care_google_review_reminders.sql', 'utf8').replace(/^\s*--.*$/gm, '');
  assert.doesNotMatch(script, /stars/);
  const screen = readFileSync('src/features/care/journey/technician-review.tsx', 'utf8');
  assert.doesNotMatch(screen.slice(screen.indexOf('function GoogleReview('), screen.indexOf('function KeepTechnician(')), /stars|rating/);
});
