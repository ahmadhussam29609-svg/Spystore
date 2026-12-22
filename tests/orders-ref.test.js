const test = require('node:test');
const assert = require('node:assert');
const orders = require('../api/orders');

test('rujukan tempahan: SW2W- baharu dan SPY- lama diterima, lain ditolak', () => {
  const re = orders.ORDER_REF_RE;
  assert.ok(re.test('SW2W-261222-A1B2C3'));
  assert.ok(re.test('SPY-261222-A1B2C3'));
  assert.ok(!re.test('SPY-MJ3K9Z'));
  assert.ok(!re.test('SW2W-261222-a1b2c3'));
  assert.ok(!re.test('XYZ-261222-A1B2C3'));
});

test('notifikasi Telegram guna nama SW2W dan URL laman tunggal', () => {
  const txt = orders.telegramText({
    ref: 'SW2W-261222-A1B2C3', createdAt: Date.now(), lang: 'ms', total: 15,
    lines: [{ name: 'Netflix', optionLabel: 'Private', months: 1, qty: 1, subtotal: 15 }],
    name: 'Ali', phone: '60123456789', details: {}
  });
  assert.match(txt, /SW2W · New order/);
  assert.match(txt, /https:\/\/spystore\.vercel\.app\/admin/);
  assert.doesNotMatch(txt, /SPYSTORE|Spy Store/); // domain spystore.vercel.app dikekalkan
});
