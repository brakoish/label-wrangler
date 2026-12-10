/* eslint-disable @typescript-eslint/no-require-imports -- Node regression harness */
// Round (die-cut circle) label sizes: the shape is saved and checked, the
// designer warns (never stops) about items past the round edge, and the
// printed output is exactly what the same square size prints.
require('../thermal/register.cjs');
const assert = require('node:assert/strict');
const { validate } = require('../../src/lib/validation.ts');
const { boxInsideRound, roundLabelProblems, isRoundFormat, roundCornersPath, curvedTextBox, isCurvedText } = require('../../src/lib/roundLabel.ts');
const { bitmapLayoutProblems, bitmapTextOverlaps } = require('../../src/lib/bitmapLayout.ts');
const { renderThermalBitmap } = require('../../src/lib/thermal/render.server.ts');
const { decodeBitmapZpl } = require('../../src/lib/thermal/bitmap.ts');
const { generateZPL } = require('../../src/lib/zplGenerator.ts');
const { COMMON_THERMAL_SIZES } = require('../../src/lib/types.ts');

// Saved shape: rectangle, circle or nothing; anything else refused.
assert.doesNotThrow(() => validate({ name: 'Round', type: 'thermal', width: 1.25, height: 1.25, shape: 'circle' }, 'format', true));
assert.doesNotThrow(() => validate({ shape: 'rectangle' }, 'format'));
assert.doesNotThrow(() => validate({ shape: null }, 'format'));
assert.throws(() => validate({ shape: 'hexagon' }, 'format'), /shape/);

// The preset for LabelValue's 1.25" circles.
const preset = COMMON_THERMAL_SIZES.find((p) => p.name === '1.25" round');
assert.ok(preset && preset.width === 1.25 && preset.height === 1.25 && preset.shape === 'circle');

const now = '2026-12-10T00:00:00.000Z';
const round = { id: 'f-round', name: '1.25" Round Thermal', type: 'thermal', shape: 'circle', width: 1.25, height: 1.25, dpi: 203, labelsAcross: 1, labelGap: 0.125, createdAt: now, updatedAt: now };
const square = { ...round, id: 'f-square', shape: null };
assert.equal(isRoundFormat(round), true);
assert.equal(isRoundFormat(square), false);
assert.equal(isRoundFormat({}), false);
assert.match(roundCornersPath(0, 0, 10, 10), /^M0 0H10V10H0Z M0 5A5 5/);

// Geometry: a centred box fits, a corner box doesn't.
const size = 1.25 * 203; // 253.75 dots
assert.equal(boxInsideRound({ x: 80, y: 80, width: 90, height: 90 }, size, size, 13), true);
assert.equal(boxInsideRound({ x: 2, y: 2, width: 40, height: 20 }, size, size, 13), false);
// The square inside the circle touches it only at its corners.
const half = size / 2, side = size / Math.SQRT2;
assert.equal(boxInsideRound({ x: half - side / 2 + 1, y: half - side / 2 + 1, width: side - 2, height: side - 2 }, size, size, 0), true);

const qr = (id, x, y, w) => ({ id, type: 'qr', isStatic: true, content: 'https://example.com', x, y, width: w, height: w, rotation: 0, zIndex: 1, errorCorrection: 'M' });
const rect = (id, x, y, w, h) => ({ id, type: 'rectangle', isStatic: true, x, y, width: w, height: h, rotation: 0, zIndex: 2, strokeWidth: 2, strokeColor: '#000000', fillColor: '', borderRadius: 0 });
const middle = qr('middle', 77, 77, 100);
const corner = rect('corner', 4, 4, 60, 30);

// Warned on a round size, named, with a fix; never a stop.
const problems = roundLabelProblems([middle, corner], round);
assert.equal(problems.length, 1);
assert.deepEqual(problems[0].ids, ['corner']);
assert.equal(problems[0].kind, 'outside-round');
assert.ok(!problems[0].blocking);
assert.match(problems[0].message, /round edge/);
// Items the usual check already calls off the label aren't named twice.
assert.equal(roundLabelProblems([corner], round, { skip: new Set(['corner']) }).length, 0);
// Picture designs use the drawn box.
assert.equal(roundLabelProblems([corner], round, { bitmap: true }).length, 1);
// Square sizes and sheets: nothing new.
assert.equal(roundLabelProblems([middle, corner], square).length, 0);
assert.equal(roundLabelProblems([corner], { ...round, type: 'sheet' }).length, 0);

// Printed bytes: a round size prints exactly what the same square size prints.
const template = { id: 't', name: 'Round', formatId: 'f', thermalRenderMode: 'native-v1', elements: [middle, corner], createdAt: now, updatedAt: now };
assert.equal(generateZPL(template, round, {}), generateZPL(template, square, {}));

// Curved text (exact-picture designs): saved as top, bottom or straight;
// anything else is stored as straight, like the other style choices.
const curvedSaved = { elements: [{ id: 'c', type: 'text', isStatic: true, content: 'NS LABS', x: 13, y: 13, width: 228, height: 228, rotation: 0, zIndex: 1, curve: 'sideways' }] };
validate(curvedSaved, 'template');
assert.equal(curvedSaved.elements[0].curve, 'none');
assert.doesNotThrow(() => validate({ elements: [{ ...curvedSaved.elements[0], curve: 'top' }] }, 'template'));

// First curved on a round label: the label's circle less the safe margin.
assert.deepEqual(curvedTextBox({ x: 50, y: 100, width: 150, height: 40 }, round), { x: 13, y: 13, width: 228, height: 228 });
// Elsewhere: a square around the box's middle.
assert.deepEqual(curvedTextBox({ x: 50, y: 100, width: 150, height: 40 }, square), { x: 105, y: 100, width: 40, height: 40 });

const text = (id, o) => ({ id, type: 'text', isStatic: true, content: 'NS LABS ORGANIC', x: 13, y: 13, width: 228, height: 228, rotation: 0, zIndex: 1, fontSize: 10, fontFamily: 'Liberation Sans', fontWeight: 'bold', textAlign: 'center', color: '#000000', lineHeight: 1.2, autoFit: true, ...o });
const topArc = text('top', { curve: 'top' });
const bottomArc = text('bottom', { curve: 'bottom', content: 'BATCH 12', fontWeight: 'normal' });
const centre = text('centre', { content: 'Lemon', curve: undefined, x: 60, y: 105, width: 134, height: 44 });
const centreQr = qr('qr', 87, 87, 80);
assert.ok(isCurvedText(topArc) && !isCurvedText(centre));
// Text and codes in the middle of the circle aren't under the curved text, and
// curved text hugging the safe line isn't past the round edge.
assert.equal(bitmapTextOverlaps([topArc, bottomArc, centre], round).length, 0);
assert.equal(bitmapLayoutProblems([topArc, bottomArc, centreQr], round).length, 0);
assert.equal(roundLabelProblems([topArc, bottomArc], round, { bitmap: true }).length, 0);
// Text up in the top band is still named.
assert.equal(bitmapTextOverlaps([topArc, text('high', { content: 'Hi', x: 100, y: 16, width: 54, height: 20 })], round).length, 1);
// A circle bigger than the label's is past its edge.
assert.equal(roundLabelProblems([text('big', { curve: 'top', x: 0, y: 0, width: 254, height: 254 })], round, { bitmap: true }).length, 1);

(async () => {
  const design = (elements) => ({ id: 't', name: 'Round', formatId: round.id, thermalRenderMode: 'bitmap-v1', elements, createdAt: now, updatedAt: now });
  const inkOf = (proof) => {
    const z = decodeBitmapZpl(proof.zpl), stride = Math.ceil(z.width / 8), dots = [];
    for (let y = 0; y < z.height; y++) for (let x = 0; x < z.width; x++) if (z.packed[y * stride + (x >> 3)] & (128 >> (x % 8))) dots.push([x, y]);
    return dots;
  };
  const top = inkOf(await renderThermalBitmap(design([topArc]), round, {}));
  const bottom = inkOf(await renderThermalBitmap(design([bottomArc]), round, {}));
  assert.ok(top.length > 200 && bottom.length > 100, 'curved text prints');
  const ring = (dots) => dots.map(([x, y]) => Math.hypot(x + 0.5 - 127, y + 0.5 - 127));
  // Every dot sits in the band just inside the circle of its box (radius 114).
  for (const r of [...ring(top), ...ring(bottom)]) assert.ok(r <= 115 && r >= 70, `ink at radius ${r}`);
  assert.ok(top.every(([, y]) => y < 127), 'top arc stays in the top half');
  assert.ok(bottom.every(([, y]) => y >= 127), 'bottom arc stays in the bottom half');
  // Too long with Auto-fit off: refused at print time, a warning while designing.
  const long = text('long', { curve: 'top', autoFit: false, content: 'THIS IS FAR TOO LONG TO FIT ON HALF OF A SMALL ROUND LABEL' });
  await assert.rejects(renderThermalBitmap(design([long]), round, {}), /too long for its circle/);
  const draft = await renderThermalBitmap(design([long]), round, {}, true);
  assert.equal(draft.warnings.length, 1);
  // Straight text is drawn as before: the curve setting 'none' changes nothing.
  const straight = await renderThermalBitmap(design([centre]), round, {});
  const none = await renderThermalBitmap(design([{ ...centre, curve: 'none' }]), round, {});
  assert.equal(none.pixelDigest, straight.pixelDigest);
  console.log('PASS round labels');
})().catch((error) => { console.error(error); process.exit(1); });
