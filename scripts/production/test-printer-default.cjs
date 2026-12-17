/* eslint-disable @typescript-eslint/no-require-imports -- Node regression harness */
require('../thermal/register.cjs');
const assert = require('node:assert/strict');
const { defaultDazzlePrinter } = require('../../src/lib/dazzlePrinter.ts');

const hp = { name: 'NPIC1CEF8 (HP LaserJet Pro M148dw)', is_default: true };
const white = { name: 'White Zebra - ZD411 (Pi)', is_default: false };
const black = { name: 'Black Zebra - ZD411 (Pi)', is_default: false };
const zp = { name: 'Zebra ZP 450 (Pi)', is_default: false };
assert.equal(defaultDazzlePrinter([white, hp, zp, black], zp.name), black.name);
assert.equal(defaultDazzlePrinter([hp, white, black]), black.name);
assert.equal(defaultDazzlePrinter([white, hp, zp], zp.name), zp.name);
assert.equal(defaultDazzlePrinter([white, hp], 'missing'), hp.name);
assert.equal(defaultDazzlePrinter([zp]), zp.name);
assert.equal(defaultDazzlePrinter([]), null);
console.log('PASS Black ZD411 takes priority in Label Wrangler, with existing fallbacks elsewhere');
