const test = require('node:test');
const assert = require('node:assert');
const orders = require('../api/orders');

test('rujukan tempahan: SPY- dan SW2W- diterima, lain ditolak', () => {
  const re = orders.ORDER_REF_RE;
  assert.ok(re.test('SW2W-261222-A1B2C3'));
  assert.ok(re.test('SPY-261222-A1B2C3'));
  assert.ok(!re.test('SPY-MJ3K9Z'));
  assert.ok(!re.test('SW2W-261222-a1b2c3'));
  assert.ok(!re.test('XYZ-261222-A1B2C3'));
});

test('notifikasi Telegram kedai SPYSTORE dengan URL laman SW2W', () => {
  const txt = orders.telegramText({
    ref: 'SPY-261222-A1B2C3', createdAt: Date.now(), lang: 'ms', total: 15,
    lines: [{ name: 'Netflix', optionLabel: 'Private', months: 1, qty: 1, subtotal: 15 }],
    name: 'Ali', phone: '60123456789', details: {}
  });
  assert.match(txt, /SPYSTORE · New order/);
  assert.match(txt, /https:\/\/sw2w\.vercel\.app\/admin/);
});

test('rujukan baharu guna awalan SPY-', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../api/orders.js'), 'utf8');
  assert.match(src, /return `SPY-\$\{d\}-/);
});
