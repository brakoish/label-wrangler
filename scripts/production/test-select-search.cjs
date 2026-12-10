/* eslint-disable @typescript-eslint/no-require-imports -- Node regression harness */
// Design picker search: every word typed must appear, in any order.
require('../thermal/register.cjs');
const assert=require('node:assert/strict');
const {matchesSearch,filterOptions}=require('../../src/components/ui/selectSearch.ts');
const designs=[
 {value:'a',label:'Red Eye - 1.5 x .5 Roll (bitmap)',sublabel:'1.5" × 0.5" Roll'},
 {value:'b',label:'Red Eye - 1.25" Round (bitmap)',sublabel:'1.25″ Round Thermal'},
 {value:'c',label:'Teyo - Rosin Jar',sublabel:'2" × 1" Roll'},
 {value:'d',label:'Café Gummies',sublabel:''},
];
assert.deepEqual(filterOptions(designs,'').map(d=>d.value),['a','b','c','d'],'empty search lists everything');
assert.deepEqual(filterOptions(designs,'   ').map(d=>d.value),['a','b','c','d']);
assert.deepEqual(filterOptions(designs,'red eye').map(d=>d.value),['a','b']);
assert.deepEqual(filterOptions(designs,'ROUND red').map(d=>d.value),['b'],'any order, any case');
assert.deepEqual(filterOptions(designs,'1.25"').map(d=>d.value),['b'],'straight quote finds curly');
assert.deepEqual(filterOptions(designs,'2x1').map(d=>d.value),[],'no false match');
assert.deepEqual(filterOptions(designs,'2" x 1"').map(d=>d.value),['c'],'size in the sublabel, × typed as x');
assert.deepEqual(filterOptions(designs,'cafe').map(d=>d.value),['d'],'accents ignored');
assert.deepEqual(filterOptions(designs,'zzz').map(d=>d.value),[]);
assert.equal(matchesSearch('Teyo - Rosin Jar','jar teyo'),true);
console.log('PASS select search: words in any order, case/accents/quotes ignored, sizes searchable');
