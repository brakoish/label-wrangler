/* eslint-disable @typescript-eslint/no-require-imports */
// Concentrates sold by the each get THC mg/serving from Total THC % x 10 x
// unit grams when Manifest and Metrc give none (Teyo 2g rosin jars).
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const source = fs.readFileSync('src/app/api/nabis/search/route.ts', 'utf8');
const context = {};
vm.createContext(context);
const body = source.slice(source.indexOf('function cleanText'), source.indexOf('function extractPotencyFromLabResults'));
vm.runInContext(ts.transpile(body), context);
const normalize = context.normalizePackage;

// Manifest database row for Teyo Frosty Gas Man 2g Rosin Jar (numeric columns arrive as strings).
const dbRow = {
  id: 1, label: '1A4120300001A94000001363', productName: 'Teyo - Frosty Gas Man - 2g Rosin Jar',
  unitOfMeasure: 'Each', thcPercent: '65.5440', cbdPercent: '0.134', servingSize: '',
  category: 'Concentrate/Extract (Non Solvent) - Each', productCategoryType: 'Concentrate',
  unitWeight: '2.0000', unitWeightUnit: 'Grams',
};
let row = normalize(dbRow);
assert.equal(row.thcMgServing, '1310.88'); // COA: 1310.888 from the lab's unrounded percent
assert.equal(row.thcPerServing, '1310.88');
assert.equal(row.thcMgPackage, '');
assert.equal(row.servingSize, '');
assert.equal(row.servingCount, '');
assert.equal(row.thcPercent, '65.54');

// Manifest's label-data response for the same package.
row = normalize({ packageTag: dbRow.label, productName: dbRow.productName, unitOfMeasure: 'Each', thcPercent: 65.544,
  productCategory: 'Concentrate/Extract (Non Solvent) - Each', productCategoryType: 'Concentrate', netWeight: 2, netWeightUnit: 'Grams', servingSize: null });
assert.equal(row.thcMgServing, '1310.88');

// A value Manifest or Metrc gives always wins.
assert.equal(normalize({ ...dbRow, thcMgServing: '1300' }).thcMgServing, '1300');
// Not a concentrate, not by the each, no weight, or a serving size given: nothing made up.
assert.equal(normalize({ ...dbRow, category: 'Flower - Each', productCategoryType: 'Buds' }).thcMgServing, '');
assert.equal(normalize({ ...dbRow, unitOfMeasure: 'Grams' }).thcMgServing, '');
assert.equal(normalize({ ...dbRow, unitWeight: null }).thcMgServing, '');
assert.equal(normalize({ ...dbRow, unitWeightUnit: 'Ounces' }).thcMgServing, '');
assert.equal(normalize({ ...dbRow, servingSize: '0.5 g' }).thcMgServing, '');
assert.equal(normalize({ ...dbRow, thcPercent: null }).thcMgServing, '');
// Milligram weights convert.
assert.equal(normalize({ ...dbRow, unitWeight: '500', unitWeightUnit: 'Milligrams' }).thcMgServing, '327.72');

// Edibles keep their own numbers.
const edible = normalize({ id: 2, label: 'X', productName: 'Gummies', unitOfMeasure: 'Each', thcMgPackage: '100', thcMgServing: '10',
  category: 'Infused Edible - Each', unitWeight: '50', unitWeightUnit: 'Grams' });
assert.equal(edible.thcMgServing, '10');
assert.equal(edible.thcMgPackage, '100');
console.log('PASS whole-unit THC mg/serving for concentrates by the each (Teyo 2g rosin), edibles and others unchanged');
