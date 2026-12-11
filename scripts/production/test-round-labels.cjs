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
// How far curved text wraps: kept within 90 to 330 degrees, dropped when it isn't a number.
const wrapSaved = { elements: [{ ...curvedSaved.elements[0], curve: 'top', arcSpan: 400 }, { ...curvedSaved.elements[0], id: 'c2', curve: 'top', arcSpan: 'far' }, { ...curvedSaved.elements[0], id: 'c3', curve: 'top', arcSpan: 240 }] };
validate(wrapSaved, 'template');
assert.equal(wrapSaved.elements[0].arcSpan, 330);
assert.equal('arcSpan' in wrapSaved.elements[1], false);
assert.equal(wrapSaved.elements[2].arcSpan, 240);
// A long name wrapped two-thirds of the way round misses a short bottom arc;
// wrapped most of the way round it runs into it.
const longName = 'Teyo - Strawberry Poison - 2g Rosin Jar';
const wrapTop = (arcSpan) => text('name', { curve: 'top', content: longName, fontSize: 12, charWidth: 0.8, minFontSize: 7, arcSpan });
const thc = text('thc', { curve: 'bottom', content: 'THC: 71.2%', fontSize: 12, charWidth: 0.8 });
assert.equal(bitmapTextOverlaps([wrapTop(undefined), thc], round).length, 0);
assert.equal(bitmapTextOverlaps([wrapTop(240), thc], round).length, 0);
assert.equal(bitmapTextOverlaps([wrapTop(300), thc], round).length, 1);
// Text down the side of the circle is under a long top arc, not under a half one.
const lotSide = text('side', { content: 'LOT', x: 16, y: 140, width: 30, height: 20 });
assert.equal(bitmapTextOverlaps([wrapTop(undefined), lotSide], round).length, 0);
assert.equal(bitmapTextOverlaps([wrapTop(300), lotSide], round).length, 1);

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
  // A longer wrap lets the name run past the middle line at a bigger size; half
  // the circle (missing or 180) is drawn exactly as before.
  const half = await renderThermalBitmap(design([wrapTop(undefined)]), round, {});
  assert.equal((await renderThermalBitmap(design([wrapTop(180)]), round, {})).pixelDigest, half.pixelDigest);
  assert.ok(inkOf(half).every(([, y]) => y < 127), 'half wrap stays in the top half');
  const twoThirds = inkOf(await renderThermalBitmap(design([wrapTop(240)]), round, {}));
  assert.ok(twoThirds.some(([, y]) => y > 140), 'two-thirds wrap runs past the middle line');
  const angles = twoThirds.map(([x, y]) => Math.abs(Math.atan2(x + 0.5 - 127, -(y + 0.5 - 127))) * 180 / Math.PI);
  assert.ok(Math.max(...angles) <= 124, `two-thirds wrap stays within its arc (${Math.max(...angles)})`);
  // Straight text is drawn as before: the curve setting 'none' changes nothing.
  const straight = await renderThermalBitmap(design([centre]), round, {});
  const none = await renderThermalBitmap(design([{ ...centre, curve: 'none' }]), round, {});
  assert.equal(none.pixelDigest, straight.pixelDigest);
  // Print move: sizes without one (missing or null) hash and print exactly as
  // before; a move shifts the printed ink, never the designer's drawing.
  const plain = await renderThermalBitmap(design([centre]), round, {});
  const nulls = await renderThermalBitmap(design([centre]), { ...round, printShiftX: null, printShiftY: null }, {});
  const zeros = await renderThermalBitmap(design([centre]), { ...round, printShiftX: 0, printShiftY: 0 }, {});
  for (const r of [nulls, zeros]) { assert.equal(r.inputDigest, plain.inputDigest); assert.equal(r.pixelDigest, plain.pixelDigest); assert.equal(r.zpl, plain.zpl); }
  const moved = await renderThermalBitmap(design([centre]), { ...round, printShiftX: 0.05, printShiftY: -0.05 }, {});
  const a = inkOf(plain), b = inkOf(moved);
  const minX = (d) => Math.min(...d.map(([x]) => x)), minY = (d) => Math.min(...d.map(([, y]) => y));
  assert.equal(minX(b) - minX(a), 10, 'picture moves right 0.05" (10 dots)');
  assert.equal(minY(b), minY(a), 'up/down never moves the picture, so its top is never cut');
  assert.equal(b.length, a.length, 'nothing near the middle is lost');
  assert.notEqual(moved.inputDigest, plain.inputDigest);
  assert.ok(decodeBitmapZpl(moved.zpl), 'moved print is still a valid bitmap job');
  // Up/down rides on the printer's label top for this job, then goes back to 0.
  assert.match(moved.zpl, /\^LRN\n\^PW\d+\n\^LL\d+\n\^LT-10\n\^FO0,0/);
  assert.ok(moved.zpl.endsWith('^PQ1\n^XZ\n^XA\n^LT0\n^XZ'), 'top reset after the label');
  assert.equal((moved.zpl.match(/\^FXLWBITMAP1:/g) || []).length, 1, 'still one picture proof per feed');
  assert.ok(!/\^LT/.test(plain.zpl), 'sizes without a move send no top change');
  const sideOnly = await renderThermalBitmap(design([centre]), { ...round, printShiftX: 0.05 }, {});
  assert.ok(!/\^LT/.test(sideOnly.zpl), 'a left/right move alone sends no top change');
  // Office feeds put ^LT0 first; the size's own move comes after it, so it wins.
  const office = moved.zpl.replace('^XA', '^XA\n^PON\n^LH0,0\n^LT0\n^LS0\n^PQ1');
  assert.ok(office.indexOf('^LT-10') > office.indexOf('^LT0'));
  assert.ok(decodeBitmapZpl(office));
  // The deepest allowed move (0.2") stays inside the printer's range.
  const deepest = await renderThermalBitmap(design([centre]), { ...round, printShiftY: -0.2 }, {});
  assert.match(deepest.zpl, /\^LT-41\n/);
  // Will's -0.1: the picture keeps every dot it has without a move.
  const tenth = await renderThermalBitmap(design([centre]), { ...round, printShiftY: -0.1 }, {});
  assert.equal(tenth.pixelDigest, plain.pixelDigest);
  assert.match(tenth.zpl, /\^LT-20\n/);
  const movedDraft = await renderThermalBitmap(design([centre]), { ...round, printShiftX: 0.05, printShiftY: -0.05 }, {}, true);
  const plainDraft = await renderThermalBitmap(design([centre]), round, {}, true);
  assert.equal(movedDraft.pixelDigest, plainDraft.pixelDigest, 'designer drawing does not move');
  assert.doesNotThrow(() => validate({ printShiftX: -0.06, printShiftY: null }, 'format'));
  assert.throws(() => validate({ printShiftY: 0.5 }, 'format'), /printShiftY/);
  console.log('PASS round labels');
})().catch((error) => { console.error(error); process.exit(1); });
