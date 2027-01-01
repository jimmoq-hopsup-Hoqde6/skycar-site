import './payment-rule.css';

/** The owner's rule about payments outside Skycar. Wording only: nothing is paused by itself, a person decides. */
export function PaymentRule() {
  return <section className="technician-panel payment-rule" aria-labelledby="payment-rule-title">
    <h2 id="payment-rule-title">Every payment goes through Skycar</h2>
    <p>For jobs you get through Skycar, we don’t accept payments outside the app. That includes cash, bank transfers and any extra work.</p>
    <div className="payment-rule-result"><p><strong>If you take a payment outside Skycar and don’t tell us:</strong></p>
      <ul><li>Your account will be paused or blocked.</li><li>Skycar won’t handle any warranty for that work.</li></ul></div>
    <p>If a customer wants to pay you directly, ask them to pay in Skycar instead. Work you find yourself isn’t affected.</p>
  </section>;
}
