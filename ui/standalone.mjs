import { fail, show } from './view.mjs';

try {
  const receipt = JSON.parse(document.getElementById('data').textContent);
  show({ receipt, source: 'Local rehearsal' });
} catch { fail('Unable to display this receipt.'); }
