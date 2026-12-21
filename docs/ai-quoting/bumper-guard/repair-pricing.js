// One example in AUD minor units. These amounts do not set prices for other jobs.
function repairQuote(choice) {
  const bumper = ['Front right bumper', 'Repair & paint', 45000];
  const brush = ['Front right guard', 'Brush touch on the lower edge', 5000];
  const repaint = ['Front right guard', 'Prepare, mask & repaint', 35000];
  const discount = ['Combined booking discount', 'Bumper and guard painted together', -5000];
  const rows = [bumper];
  switch (choice) {
    case 'bumper': break;
    case 'brush': rows.push(brush); break;
    case 'paint': rows.push(repaint, discount); break;
    default: throw new RangeError('Choose a valid guard treatment');
  }
  const total = rows.reduce((sum, row) => sum + row[2], 0);
  const fullTotal = bumper[2] + repaint[2] + discount[2];
  return {choice, currency:'AUD', rows, total,
    subtotal: rows.reduce((sum, row) => sum + Math.max(0, row[2]), 0),
    savingVsRepaint: choice === 'brush' ? fullTotal - total : 0};
}
if (typeof module !== 'undefined') module.exports = {repairQuote};
