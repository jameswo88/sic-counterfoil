const $ = id => document.getElementById(id);
const el = (tag, text, className = '') => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  node.className = className;
  return node;
};

function money(units) {
  const n = BigInt(units), abs = (n < 0n ? -n : n).toString().padStart(7, '0');
  const whole = abs.slice(0, -6).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0n ? '−' : '') + whole + '.' + abs.slice(-6);
}

function movements(receipt, stage) {
  const at = stage === 3 ? receipt.after : receipt.funded;
  const table = el('table');
  const head = table.createTHead().insertRow();
  for (const name of ['Account', 'Before', 'Change', 'At this step']) {
    const th = el('th', name);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  for (const [key, name] of Object.entries({ poster: 'Poster', escrow: 'Escrow', worker: 'Worker', treasury: 'Treasury' })) {
    const row = body.insertRow();
    const delta = BigInt(at[key]) - BigInt(receipt.before[key]);
    const th = el('th', name);
    th.scope = 'row';
    row.append(th, el('td', money(receipt.before[key])),
      el('td', (delta > 0n ? '+' : '') + money(delta), delta > 0n ? 'positive' : ''),
      el('td', money(at[key])));
  }
  const note = el('p', 'MockUSDC · 6 decimals · ' + receipt.bps + ' bps fee · Allowance ' + money(at.allowance), 'note');
  return [table, note];
}

function pair(label, value) {
  const item = el('div', undefined, 'pair');
  item.append(el('div', label, 'label'), el('code', value));
  return item;
}

function delivery(r, stage) {
  return [pair('Off-chain task', r.spec), pair('Spec hash', r.specHash),
    ...(stage < 2 ? [el('p', 'Awaiting worker submission.', 'note')]
      : [pair('Worker result', r.result), pair('Result hash', r.resultHash)])];
}

function evidence(r, index) {
  const s = r.steps[index];
  const rows = [
    pair('Tool / event', s.tool + ' / ' + s.event),
    pair('Local transaction', s.tx),
    pair('SIC escrow', r.parties.escrow), pair('Mock token', r.parties.usdc),
    pair('Poster', r.parties.poster), pair('Worker', r.parties.worker),
  ];
  if (index === 3) {
    rows.push(pair('Worker transfer', money(r.accepted.workerNet) + ' → ' + r.accepted.worker),
      pair('Fee transfer', money(r.accepted.fee) + ' → ' + r.parties.treasury));
  }
  rows.push(el('p', 'Local chain only. Re-run the demo to verify a fresh settlement.', 'note'));
  return rows;
}

export function fail(message) {
  document.querySelector('main').hidden = true;
  $('loading').textContent = message;
  $('loading').hidden = false;
}

export function show({ receipt: r, source }) {
  if (r?.format !== 'counterfoil/1' || r.chainId !== 31337 || r.asset !== 'MockUSDC'
    || r.steps?.length !== 4) return fail('A local Counterfoil receipt is required.');
  let index = 3;
  let tab = 'money';
  const labels = ['Posted', 'Claimed', 'Submitted', 'Accepted'];
  const notes = [
    'The poster funded the task. The one-time token allowance was consumed in full.',
    'The worker found the open task and checked the specification before claiming it.',
    'The worker returned four unique tickets totaling 1,994 cents. The funds are still locked.',
    'The poster checked the answer. The worker transfer and the ' + money(r.fee) + ' fee match the acceptance event.',
  ];
  $('task').textContent = 'SIC #' + String(r.taskId).padStart(2, '0');
  $('source').textContent = source;
  const controls = labels.map((name, i) => {
    const b = el('button');
    b.type = 'button';
    b.append(el('span', String(i + 1).padStart(2, '0')), el('b', name));
    b.onclick = () => { index = i; render(); };
    return b;
  });
  $('stages').replaceChildren(...controls);
  const tabs = Array.from(document.querySelectorAll('[data-tab]'));
  for (const t of tabs) t.onclick = () => { tab = t.dataset.tab; render(); };

  function render() {
    const step = r.steps[index];
    $('headline').textContent = index === 3 ? 'Worker received' : 'Held in escrow';
    $('value').textContent = money(index === 3 ? r.net : step.locked);
    $('stepName').textContent = step.event;
    $('block').textContent = 'Block ' + step.block;
    $('summary').textContent = notes[index];
    controls.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(index === i));
      button.classList.toggle('past', i < index);
    });
    for (const t of tabs) t.setAttribute('aria-pressed', String(tab === t.dataset.tab));
    const build = { money: movements, work: delivery, proof: evidence }[tab];
    $('pane').replaceChildren(...build(r, index));
  }
  render();
  $('loading').hidden = true;
  document.querySelector('main').hidden = false;
}
