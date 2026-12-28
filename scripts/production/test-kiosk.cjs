/* eslint-disable @typescript-eslint/no-require-imports -- Node regression harness */
// Kiosk mode: quantities, the 3-then-the-rest split, product categories,
// filling a design from a product, who counts as a kiosk account, and what
// happens before the kiosk tables exist. Offline: the database, the session
// and cookies are in-memory fakes.
process.env.HARNESS_REAL_GUARD = '1';
const h = require('./route-harness.cjs');
const path = require('node:path');
const assert = require('node:assert/strict');
function mock(rel, exports) { const file = path.resolve(rel); require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [] }; }

// officeSql: a tagged template that answers from `sqlAnswer` and records each query.
const queries = [];
let sqlAnswer = () => [];
const missing = () => Object.assign(new Error('relation "kiosk_accounts" does not exist'), { code: '42P01' });
function officeSql() {
  const fn = (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ');
    queries.push({ text, values });
    try { const out = sqlAnswer(text, values); return out instanceof Error ? Promise.reject(out) : Promise.resolve(out); } catch (error) { return Promise.reject(error); }
  };
  fn.transaction = async (list) => Promise.all(list);
  return fn;
}
mock('src/lib/office/db.ts', { officeSql });
mock('src/lib/kiosk/brands.server.ts', {
  brandProducts: async brand => brand === 'synergy' ? new Map([['synergy blue lobster', 'Flower']]) : new Map(),
});
const jar = new Map();
const cookieStore = { get: (k) => (jar.has(k) ? { name: k, value: jar.get(k) } : undefined), set: (k, v) => jar.set(k, v), delete: (k) => jar.delete(k) };
require.cache[require.resolve('next/headers')] = { id: 'next/headers', filename: require.resolve('next/headers'), loaded: true, exports: { cookies: async () => cookieStore }, children: [], paths: [] };

const plan = require('../../src/lib/kiosk/plan.ts');
const server = require('../../src/lib/kiosk/server.ts');
const statusRoute = require('../../src/app/api/kiosk/status/route.ts');
const historyRoute = require('../../src/app/api/kiosk/history/route.ts');
const favoritesRoute = require('../../src/app/api/design-favorites/route.ts');
const designsRoute = require('../../src/app/api/kiosk/designs/route.ts');
const runsRoute = require('../../src/app/api/kiosk/runs/route.ts');
const stageRoute = require('../../src/app/api/kiosk/runs/[id]/route.ts');

const kioskUser = { id: '11111111-1111-4111-8111-111111111111', username: 'kiosk', can_print: true, can_edit: false, is_admin: false };
const owner = { id: '22222222-2222-4222-8222-222222222222', username: 'owner', can_print: true, can_edit: true, is_admin: true };
const printer = { id: '33333333-3333-4333-8333-333333333333', username: 'printer', can_print: true, can_edit: false, is_admin: false };
const reset = (user, answer) => { h.reset(); h.session.user = user; queries.length = 0; jar.clear(); sqlAnswer = answer; };
const isKiosk = (text, values) => /FROM kiosk_accounts/.test(text) ? (values[0] === kioskUser.id ? [{ '?column?': 1 }] : []) : null;

(async () => {
  // --- How many -------------------------------------------------------------------
  assert.deepEqual(plan.parseQuantity('24'), { value: 24, error: '' });
  assert.deepEqual(plan.parseQuantity(' 1,200 '), { value: 1200, error: '' }, 'commas and spaces are fine');
  assert.equal(plan.parseQuantity('').value, null);
  assert.match(plan.parseQuantity('').error, /how many/);
  assert.match(plan.parseQuantity('2.5').error, /whole number/);
  assert.match(plan.parseQuantity('-3').error, /whole number/);
  assert.match(plan.parseQuantity('0').error, /1 or more/);
  assert.equal(plan.parseQuantity('100000').value, 100000, 'no kiosk cap: the run limit only');
  assert.equal(plan.parseQuantity('100001').value, null, 'over the existing run limit');
  assert.equal(plan.parseQuantity('99999999999999999999').value, null);

  // --- 3 first, then the rest -----------------------------------------------------
  const spansOk = (split, total, cap) => {
    let next = split.test.to + 1;
    for (const part of split.rest) { assert.equal(part.from, next, 'the rest picks up right after the last label sent'); assert.ok(part.to - part.from + 1 <= cap, 'no send over the cap'); next = part.to + 1; }
    assert.equal(next - 1, total, 'every label is sent exactly once');
  };
  assert.deepEqual(plan.kioskSplit(1, 10000), { test: { from: 1, to: 1 }, rest: [] }, '1 label: the test is the whole print');
  assert.deepEqual(plan.kioskSplit(3, 10000), { test: { from: 1, to: 3 }, rest: [] });
  assert.deepEqual(plan.kioskSplit(13, 10000), { test: { from: 1, to: 3 }, rest: [{ from: 4, to: 13 }] });
  const direct = plan.rebuildKioskFlow({ total: 13, testTo: 0, stage: 'approved', cap: 8, requests: [] });
  assert.deepEqual(direct.restPlan, [{ from: 1, to: 8 }, { from: 9, to: 13 }]);
  assert.equal(plan.kioskPhase(direct, []), 'send-rest');
  const bitmap500 = plan.kioskSplit(5000, 500);
  assert.equal(bitmap500.rest.length, 10); spansOk(bitmap500, 5000, 500);
  for (const total of [1, 12, 13, 500]) spansOk(plan.kioskSplit(total, 100), total, 100);
  // A roll with labels side by side: the test is whole rows, so the rest never starts mid-row.
  assert.equal(plan.kioskTestCount(500, 5), 5);
  assert.equal(plan.kioskTestCount(500, 3), 3);
  assert.equal(plan.kioskTestCount(7, 5), 5);
  const lanes = plan.kioskSplit(500, 100, 5); spansOk(lanes, 500, 100);
  assert.ok(lanes.rest.slice(0, -1).every((p) => p.to % 5 === 0), 'every part but the last ends on a whole row');

  // --- Categories --------------------------------------------------------------------
  const cases = {
    'Flower': 'Flower', 'Buds': 'Flower', 'Flower (packaged eighth - each)': 'Flower', 'Infused Flower': 'Flower',
    'Pre-Roll Flower': 'Pre-roll', 'Infused Pre-Roll': 'Pre-roll', 'Pre-Roll Leaf': 'Pre-roll', 'Preroll': 'Pre-roll',
    'Edible (weight - each)': 'Edible', 'Infused Edible': 'Edible', 'Infused Liquid Edible': 'Edible', 'Infused Beverage': 'Edible',
    'Vape Cartridge (volume - each)': 'Vape', 'Cartridge': 'Vape', 'Concentrate (Each)': 'Concentrate', 'Extract (weight - each)': 'Concentrate', 'Kief': 'Concentrate',
    'Shake/Trim': 'Shake/Trim', 'Shake': 'Shake/Trim', 'Trim': 'Shake/Trim',
    'Infused Non-Edible': 'Other', 'Topical': 'Other', 'Seeds': 'Other', 'Clone - Cutting': 'Other', '': 'Other',
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(plan.plainCategory(name), want, `"${name}" is ${want}`);
  assert.equal(plan.plainCategory(null), 'Other');
  assert.equal(plan.productCategory({ category: 'Infused Liquid Edible' }), 'Edible');
  assert.equal(plan.productCategory({ itemName: 'x' }), null, 'no category from Nabis: nothing is filtered');
  assert.deepEqual(plan.cleanCategories(['Vape', 'Nope', 'Flower', 'Vape', 3]), ['Flower', 'Vape'], 'known ones, once each, in list order');
  const designs = [{ id: 'gummies' }, { id: 'jar' }, { id: 'any' }];
  const categories = { gummies: ['Edible'], jar: ['Flower', 'Shake/Trim'] };
  assert.deepEqual(plan.designsForCategory(designs, categories, 'Edible'), { shown: [{ id: 'gummies' }, { id: 'any' }], matched: true }, 'an edible shows edible labels and labels for every product');
  assert.deepEqual(plan.designsForCategory(designs, categories, 'Flower').shown.map((d) => d.id), ['jar', 'any']);
  assert.deepEqual(plan.designsForCategory(designs, categories, null).shown.length, 3, 'no category: all of them');
  assert.deepEqual(plan.designsForCategory([{ id: 'gummies' }], categories, 'Vape'), { shown: [{ id: 'gummies' }], matched: false }, 'nothing fits: show all, say so');
  assert.deepEqual(plan.designsInCategoryFirst(designs, categories, 'Flower'), { matching: [{ id: 'jar' }], rest: [{ id: 'gummies' }, { id: 'any' }] }, 'New run: matching designs first, nothing hidden for good');
  assert.deepEqual(plan.designsInCategoryFirst(designs, categories, 'Vape'), { matching: [], rest: designs });
  assert.deepEqual(plan.designsInCategoryFirst(designs, categories, null).matching, []);

  // --- Filling a design from a product ----------------------------------------------
  const text = (fieldName, extra = {}) => ({ id: 'txt-' + fieldName, type: 'text', isStatic: false, fieldName, ...extra });
  const units = Array.from({ length: 5 }, (_, i) => ({ itemName: 'Blue Dream 3.5g', productName: 'Blue Dream', packageTag: '1A4000000000000000001234', batchNumber: 'B-7', retailId: `RID-${i + 1}`, unitIndex: String(i + 1), category: 'Flower' }));
  const { orderUnits, inspectLabel, prepareRows, matchesBrand, gaps, checklist } = require('../../src/lib/kiosk/packaging.ts');
  assert.equal(matchesBrand(['North','Blue'], ' north '), true);
  assert.equal(matchesBrand(['North'], 'Northwest'), false);
  assert.equal(matchesBrand(['North'], ''), false);
  assert.equal(matchesBrand([], 'Other'), true);
  const used = ['RID-1', 'RID-3'];
  assert.deepEqual(orderUnits(units, used).map(r => r.retailId), ['RID-2','RID-4','RID-5','RID-1','RID-3']);
  assert.deepEqual(orderUnits(units, units.map(r => r.retailId)), units);
  assert.equal(orderUnits([...units, units[0], { retailId: '' }], []).length, 5);
  const layout = { elements: [text('productName'),text('THC %'),text('cbdPercent'),text('tacPercent'),text('Net Wt'),text('expirationDate'),
    { type:'qr',fieldName:'qr_qpt',isStatic:false }, { type:'text', isStatic:true,content:'Excelsior Legacy LLC | OCM-MICR-25-000243 | 11206 | sales@example.com' }] };
  const info = inspectLabel(layout);
  assert.equal(info.retail, true);
  assert.equal(info.tac, true);
  assert.ok(info.covers.includes('processor') && info.covers.includes('netWeight'));
  assert.equal(inspectLabel({elements:[{type:'qr',isStatic:true,content:'https://example.com'}]}).retail, false);
  const branded = [
    {brandName:'Green Boys',productName:'Green Boyz x Turtle Pie Co - Purple Sticky Rice - 3.5g'},
    {brandName:'Canna Squirt',productName:'Cannasquirt - 100mg Green Crack'},
  ];
  assert.deepEqual(prepareRows(branded, {}), branded, 'Manifest names already contain the brand');
  const edited = prepareRows(units, {brandName:'North', productName:'Dream',netWeight:'3.5 g',retailId:'fake'});
  assert.equal(edited[0].productName, 'Dream', 'print the edited name as entered');
  assert.equal(edited[0].brandName, 'North');
  assert.equal(edited[0].retailId, 'RID-1');
  assert.equal(edited[0].netWeight, '3.5 g');
  assert.equal(units[0].productName, 'Blue Dream');
  const pack = { category:'Flower', inhaled:true, tac:true, onPack:checklist('Flower',true) };
  const noSolvents = { ...pack, onPack: pack.onPack.filter(k => k !== 'solvents'), notApplicable: ['solvents'] };
  assert.deepEqual(gaps(info,noSolvents), []);
  assert.deepEqual(gaps(info,{...noSolvents,onPack:noSolvents.onPack.filter(k => k !== 'warnings'),notApplicable:['solvents','warnings']}), ['Required warnings']);
  assert.deepEqual(gaps(info, {...pack,mgG:true}), ['THC mg/g','CBD mg/g','TAC mg/g']);
  assert.ok(!pack.onPack.includes('terpenes'));
  assert.ok(!checklist('Edible',false).includes('terpenes'));
  assert.ok(!pack.onPack.includes('marketed'));
  assert.ok(gaps(info, {...pack,marketed:true}).some(f=>f.includes('marketed')));
  assert.deepEqual(gaps(info, {...pack,marketed:true,onPack:[...pack.onPack,'marketed']}),[]);
  const { kioskRoll, labelFieldError, kioskLayout } = require('../../src/lib/kiosk/packaging.ts');
  const { chooseHistory, rankDesign, printBreakdown, idCounts } = require('../../src/lib/kiosk/recommendations.ts');
  const mini = {width:1.5,height:.5,vertical:false,tac:true,mg:true,processor:false,weight:false};
  const wide = {...mini,width:2,height:1,processor:true};
  const sampleHistory = (product,style,extra={})=>({product,style,templateId:product,design:'Old',...extra});
  const jarPrint = sampleHistory('Teyo - A - 2g Rosin Jar',{...mini,width:1.25,height:1.25});
  const slip = sampleHistory('Teyo - B - 0.25g Rosin Slip',wide,{packaging:pack});
  assert.equal(chooseHistory([slip,jarPrint],'Teyo - B - 2g Rosin Jar').product,jarPrint.product);
  assert.equal(chooseHistory([slip],'Teyo - B - 2g Rosin Jar'),undefined);
  const prior = sampleHistory('Synergy - A 3.5g', mini, {packaging:pack,completed:true});
  const other = sampleHistory('Synergy - B 3.5g', wide);
  assert.equal(chooseHistory([other,prior],prior.product).product,prior.product);
  assert.equal(chooseHistory([other,other,prior],'Synergy - C 3.5g').product,prior.product);
  assert.equal(chooseHistory([prior],'Synergy - C 3.5g').packaging,pack);
  assert.equal(chooseHistory([prior],'Synergy - D 5g').packaging,undefined);
  assert.equal(chooseHistory([prior],'Synergy - D 5g').style.width,1.5);
  const baseRank={style:mini,history:prior,product:prior.product,design:'Mini TAC',missing:0,inputs:0,penalty:0};
  assert.ok(rankDesign(baseRank)<rankDesign({...baseRank,style:wide}));
  assert.ok(rankDesign({...baseRank,style:wide})<rankDesign({...baseRank,exact:true,blocked:true}));
  assert.ok(rankDesign({...baseRank,style:wide})<rankDesign({...baseRank,inputs:1,exact:true}));
  assert.ok(rankDesign({...baseRank,style:wide})<rankDesign({...baseRank,long:true}));
  const tall = {...baseRank,style:{...wide,vertical:true},product:'Zero Gravity - 1g 510 Vape Cartridge',design:'Fit · Tall TAC + storage'};
  assert.ok(rankDesign(tall)<rankDesign({...tall,design:'Fit · Jar seal TAC'}));
  const jarRank = {...tall,product:'Teyo - 2g Rosin Jar'};
  assert.equal(rankDesign(jarRank),rankDesign({...jarRank,design:'Fit · Jar seal TAC'}));
  assert.ok(rankDesign(jarRank)<rankDesign({...jarRank,design:'Fit · Bricks + Slips TAC · Teyo'}));
  assert.ok(rankDesign({...tall,inputs:5})<rankDesign({...baseRank,inputs:7,exact:true}));
  const preferred = {...baseRank,style:wide,favorite:true};
  assert.ok(rankDesign(preferred)<rankDesign({...baseRank,exact:true}));
  for (const problem of [{blocked:true},{missing:1},{inputs:1}]) {
    assert.ok(rankDesign({...preferred,...problem})>rankDesign(baseRank));
  }
  const { favoriteFor, runSuggestion, similarLayout } = require('../../src/lib/kiosk/recommendations.ts');
  assert.equal(similarLayout(mini,{...mini,shape:'rectangle'}),true);
  for (const change of [{width:2},{shape:'circle'},{tac:false},{mg:false},{processor:true},{weight:true}]) {
    assert.equal(similarLayout(mini,{...mini,...change}),false);
  }
  const favorites = [{brand:'Synergy', category:'Flower', templateId:'fav'}];
  assert.equal(favoriteFor(favorites,' SYNERGY ','Flower'),'fav');
  assert.equal(favoriteFor(favorites,'Synergy','Vape'),undefined);
  assert.equal(favoriteFor(favorites,'Other','Flower'),undefined);
  const live = [{id:'old'}, {id:'fav'}];
  assert.equal(runSuggestion(live,'fav','old')?.id,'fav');
  assert.equal(runSuggestion([{id:'fav',archivedAt:'2026'},live[0]],'fav','old')?.id,'old');
  assert.equal(runSuggestion(live,undefined,'deleted'),undefined);
  assert.deepEqual(idCounts(['a','b','c','c',''],['a','b'],['b']),{fresh:1,repeats:1,pending:1});
  assert.deepEqual(printBreakdown(12,5),{fresh:5,repeats:7});
  assert.deepEqual(printBreakdown(12,0),{fresh:0,repeats:12});
  assert.equal(prepareRows([{servingSize:'0.5 g (10 mg THC)'}],{})[0].servingSize,'0.5 g');
  assert.equal(prepareRows([{servingSize:'1 Each'}],{})[0].servingSize,'');
  assert.equal(prepareRows([{servingSize:'1 serving'}],{servingSize:'1 gummy'})[0].servingSize,'1 gummy');
  for (const [field, bad, good] of [
    ['cbdMgPackage','abc','0'], ['cbdMgServing','-1','0.25'], ['thcPercent','101','35.5'],
    ['tacMgG','1001','412.3'], ['thcMgPackage','1e3','100'], ['netWeight','?','3.5 g'],
    ['netWeight','0 g','12 fl oz'], ['netWeight','20','10 ct'], ['servingSize','1 serving','1 gummy'],
    ['servingSize','1 Each','1/2 piece'], ['servingSize','-5 ml','5 mL'], ['servingCount','2.5','10'],
    ['servingCount','0','1'],
  ]) {
    assert.ok(labelFieldError(field,bad), field + ' rejects ' + bad);
    assert.equal(labelFieldError(field,good), '', field + ' accepts ' + good);
  }
  const edible = {category:'Edible',inhaled:false,tac:false,onPack:[]};
  for (const vertical of [false,true]) {
    const weight = text('netWeight',{id:vertical?'fit-17-7':'fit-15-9',rotation:vertical?90:0});
    const base = {thermalRenderMode:'bitmap-v1',elements:[weight,text('expirationDate'),text('thcMgServing')]};
    const fields = ['servingSize','servingCount','netWeight'];
    for(let mask=0;mask<8;mask++){
      const onPack=fields.filter((_,i)=>mask & (1<<i));
      const fitted=kioskLayout(base,{...edible,onPack});
      const cols=inspectLabel(fitted).columns;
      for(const key of fields) assert.equal(cols.includes(key),!onPack.includes(key),key);
      assert.ok(cols.includes('expirationDate') && cols.includes('thcMgServing'));
      assert.equal(new Set(fitted.elements.map(e=>e.id)).size,fitted.elements.length);
      assert.equal(base.elements.length,3);
    }
  }
  const { kioskProof } = require('../../src/lib/kiosk/proof.server.ts');
  const roll = { type:'thermal', width:2, height:1, dpi:203 };
  const responsive = { thermalRenderMode:'bitmap-v1', elements:[
    { type:'text', id:'name', fieldName:'productName', x:10, y:10, width:60, height:22, longX:10, longWidth:370,
      fontSize:7, minFontSize:6, fontWeight:'bold', color:'#000000', fontFamily:'Liberation Sans', textAlign:'left', rotation:0, zIndex:0, isStatic:false },
    { type:'qr', id:'code', errorCorrection:'M', fieldName:'retailId', x:100, y:10, longX:100, longY:45, width:99, height:99, rotation:0, zIndex:1, isStatic:false },
  ] };
  const sample = { productName:'Blue', retailId:'HTTPS://EXAMPLE.INVALID/TEST0000000001' };
  const normal = await kioskProof(responsive, roll, [sample]);
  assert.ok(normal.bitmap.zpl && !normal.adjusted, JSON.stringify(normal.bitmap.warnings));
  const long = { ...sample, productName:'A much longer product name' };
  const moved = await kioskProof(responsive, roll, [long]);
  assert.ok(moved.adjusted && moved.bitmap.zpl && moved.bitmap.proof);
  assert.equal(moved.template.elements[1].y,45);
  assert.equal(responsive.elements[1].y,10);
  assert.equal((await kioskProof(moved.template, roll, [long])).bitmap.pixelDigest, moved.bitmap.pixelDigest);
  const blocked = await kioskProof(responsive, roll, [{...sample, productName:'W'.repeat(150)}]);
  assert.ok(blocked.bitmap.proof && !blocked.bitmap.zpl && blocked.bitmap.warnings[0].elementId==='name');
  const collision = structuredClone(responsive);
  collision.elements[1].longY=10;
  assert.equal((await kioskProof(collision, roll, [long])).bitmap.zpl, '');
  for (const brand of ['Teyo','Synergy','Terp Selection']) {
    for (const [width,height] of [[2,1],[1.5,.5]]) assert.equal(kioskRoll({width,height},brand),true);
    for (const [width,height] of [[1.5,1],[2.5,1]]) assert.equal(kioskRoll({width,height},brand),false);
    assert.equal(kioskRoll({width:3,height:2},brand),brand==='Teyo');
    const circle = {width:1.25,height:1.25,shape:'circle'};
    for (const name of ['', '2g Rosin Slip','0.2g Jar','12g Jar','0.5g Blueberry Rain Rosin']) assert.equal(kioskRoll(circle,brand,name),false);
    for (const name of ['Teyo - Strawberry Poison - 2g Rosin Jar','2 g Jar']) assert.equal(kioskRoll(circle,brand,name),brand==='Teyo');
  }
  assert.deepEqual(gaps(info, pack), []);
  assert.ok(gaps(info, {...pack,inhaled:false}).includes('THC mg/serving'));
  assert.ok(gaps(info, {...pack,onPack:[]}).includes('Required warnings'));
  const plain = { elements: [text('productName'), text('batchNumber')] };
  let filled = plan.kioskRunData(plain, units, 40);
  assert.equal(filled.ok, true);
  assert.equal(filled.sourceData.length, 40, 'the same product details on every label');
  assert.equal(filled.perUnit, false);
  assert.deepEqual(filled.sourceData[39], { productName: 'Blue Dream', batchNumber: 'B-7' }, 'only the columns the design uses are kept');
  assert.equal(filled.fieldMappings.productName.csvColumn, 'productName');
  const perUnit = { elements: [text('productName'), { id: 'qr', type: 'qrcode', isStatic: false, fieldName: 'retailId' }] };
  filled = plan.kioskRunData(perUnit, units, 5);
  assert.equal(filled.ok, true); assert.equal(filled.perUnit, true);
  assert.deepEqual(filled.sourceData.map((r) => r.retailId), ['RID-1', 'RID-2', 'RID-3', 'RID-4', 'RID-5'], 'one unit per label: no retail ID printed twice');
  filled = plan.kioskRunData(perUnit, units, 6);
  assert.equal(filled.ok, false); assert.match(filled.message, /Print up to 5/);
  assert.equal(plan.kioskRunData(plain, [], 3).ok, false);
  assert.equal(plan.kioskRunData(plain, units, 0).ok, false);
  const needsMore = { elements: [text('productName'), text('harvestMoonPhase', { defaultValue: 'Full moon' })] };
  const notThere = plan.kioskDesignCheck(needsMore, units);
  assert.equal(notThere.usable, false, 'a detail Nabis doesn\u2019t have would print the design\u2019s sample');
  assert.match(plan.kioskDesignProblem(notThere), /missing Harvest moon phase/);
  assert.match(plan.kioskRunData(needsMore, units, 3).message, /missing/, 'and the server refuses it too');
  const noSample = plan.kioskDesignCheck({ elements: [text('productName'), text('harvestMoonPhase')] }, units);
  assert.equal(noSample.usable, true, 'a text part with no sample just prints empty');
  assert.deepEqual(noSample.leftBlank, ['Harvest moon phase']);
  assert.deepEqual(plan.kioskLabelValues({ a: { mode: 'column', csvColumn: 'x' }, b: { mode: 'static' } }, { b: 'fixed' }, { x: '1' }), { a: '1', b: 'fixed' });
  assert.match(plan.kioskRunName('Blue Dream 3.5g', new Date(2026, 10, 16)), /^Blue Dream 3\.5g - 11\/16\/26 \(kiosk\)$/);

  // --- Where a print is ----------------------------------------------------------------
  const flow = { total: 30, testTo: 12, testIds: ['t'], restIds: [], restPlan: [], approved: false, stopped: false };
  const job = (requestId, from, to, state, extra = {}) => ({ requestId, from, to, state, count: to - from + 1, ...extra });
  assert.equal(plan.kioskPhase({ ...flow, testIds: [] }, []), 'send-test');
  assert.equal(plan.kioskPhase(flow, []), 'test-waiting', 'sent, not listed yet');
  assert.equal(plan.kioskPhase(flow, [job('t', 1, 12, 'claimed')]), 'test-printing');
  assert.equal(plan.kioskPhase(flow, [job('t', 1, 12, 'sent_to_printer')]), 'review');
  assert.equal(plan.kioskPhase(flow, [job('t', 1, 12, 'rejected', { reason: 'media out' })]), 'needs-check');
  assert.equal(plan.kioskPhase({ ...flow, stopped: true }, [job('t', 1, 12, 'sent_to_printer')]), 'stopped');
  const approved = { ...flow, approved: true, restPlan: [{ from: 13, to: 30 }] };
  assert.equal(plan.kioskPhase(approved, [job('t', 1, 12, 'sent_to_printer')]), 'send-rest');
  assert.equal(plan.kioskPhase({ ...approved, restIds: ['r'] }, [job('t', 1, 12, 'sent_to_printer'), job('r', 13, 30, 'queued')]), 'rest-waiting');
  assert.equal(plan.kioskPhase({ ...approved, restIds: ['r'] }, [job('t', 1, 12, 'sent_to_printer'), job('r', 13, 30, 'sent_to_printer')]), 'done');
  assert.equal(plan.kioskLabelsSent({ ...approved, restIds: ['r'] }, [job('t', 1, 12, 'sent_to_printer'), job('r', 13, 30, 'claimed'), job('other', 1, 30, 'sent_to_printer')]), 12, 'only this print’s own sends count');
  assert.equal(plan.kioskPhase({ ...flow, total: 12, approved: true }, [job('t', 1, 12, 'sent_to_printer')]), 'done', '12 or fewer: done after Yes');
  // Rebuilt from the office's records on another browser.
  const rebuilt = plan.rebuildKioskFlow({ total: 1000, testTo: 12, stage: 'approved', cap: 500, requests: [{ id: 't', range_from: 1, range_to: 12 }, { id: 'r1', range_from: 13, range_to: 512 }, { id: 'again', range_from: 1, range_to: 12, reprint_of: 't' }] });
  assert.deepEqual(rebuilt.testIds, ['t']); assert.deepEqual(rebuilt.restIds, ['r1'], 'reprints are not part of the print');
  assert.deepEqual(rebuilt.restPlan, [{ from: 13, to: 512 }, { from: 513, to: 1000 }], 'what was never sent is planned after what was');
  assert.equal(plan.kioskPhase(rebuilt, [job('t', 1, 12, 'sent_to_printer'), job('r1', 13, 512, 'sent_to_printer')]), 'send-rest');
  assert.deepEqual(plan.rebuildKioskFlow({ total: 20, testTo: 12, stage: 'test', cap: 500, requests: [] }).restPlan, [], 'nothing planned before Yes');
  assert.equal(plan.bitmapDigestSource(['^XA^FXLWBITMAP1:' + 'a'.repeat(64) + ':' + 'b'.repeat(64) + '^FS^XZ', '^XA^XZ']), 'b'.repeat(64) + '\n');

  // --- Missing tables -----------------------------------------------------------------------
  assert.equal(plan.isMissingTable(missing()), true);
  assert.equal(plan.isMissingTable(new Error('relation "template_categories" does not exist')), true);
  assert.equal(plan.isMissingTable(new Error('relation "runs" does not exist')), false, 'only the kiosk tables');
  assert.equal(plan.isMissingTable(new Error('connection refused')), false);
  assert.equal(plan.isMissingTable(null), false);

  // --- Who is a kiosk account ------------------------------------------------------------
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  assert.deepEqual(await server.kioskAccess(h.request('GET')).then(({ ready, kiosk }) => ({ ready, kiosk })), { ready: true, kiosk: true });
  reset(owner, (t, v) => isKiosk(t, v) ?? []);
  assert.deepEqual(await server.kioskAccess(h.request('GET')).then(({ ready, kiosk, manager }) => ({ ready, kiosk, manager })), { ready: true, kiosk: false, manager: true }, 'the owner is not a kiosk account, but may preview it');
  reset({ ...owner, is_admin: false }, (t, v) => isKiosk(t, v) ?? []);
  assert.equal((await server.kioskAccess(h.request('GET'))).manager, true, 'an editor may preview the kiosk');
  reset(printer, (t, v) => isKiosk(t, v) ?? []);
  assert.equal((await server.kioskAccess(h.request('GET'))).manager, false, 'a print-only account is not a manager');
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  assert.equal((await server.kioskAccess(h.request('GET'))).manager, false, 'the kiosk account is never a manager');
  reset(kioskUser, () => missing());
  assert.deepEqual(await server.kioskAccess(h.request('GET')).then(({ ready, kiosk, manager }) => ({ ready, kiosk, manager })), { ready: false, kiosk: false, manager: false }, 'before setup: nobody is a kiosk account');
  reset(kioskUser, () => new Error('connection refused'));
  await assert.rejects(server.kioskAccess(h.request('GET')), /connection refused/, 'a real database error is not "not set up"');
  const refused = async (user, answer) => { reset(user, answer); try { await server.requireKiosk(h.request('GET')); return 0; } catch (e) { return e.status; } };
  assert.equal(await refused(kioskUser, (t, v) => isKiosk(t, v) ?? []), 0);
  assert.equal(await refused(owner, (t, v) => isKiosk(t, v) ?? []), 0, 'the owner can preview and print from the kiosk');
  assert.equal(await refused({ ...owner, can_print: false }, (t, v) => isKiosk(t, v) ?? []), 403, 'previewing still needs print permission to print');
  assert.equal(await refused(printer, (t, v) => isKiosk(t, v) ?? []), 403, 'kiosk APIs refuse other accounts');
  assert.equal(await refused({ ...kioskUser, can_print: false }, (t, v) => isKiosk(t, v) ?? []), 403, 'a kiosk account that cannot print');
  assert.equal(await refused(kioskUser, () => missing()), 409, 'not set up yet');
  reset(null, () => []);
  assert.equal(await server.requireKiosk(h.request('GET')).then(() => 0, (e) => e.status), 401);

  // Status and the navigation hint.
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  let res = await statusRoute.GET(h.request('GET'));
  assert.deepEqual(await res.json(), { ready: true, kiosk: true, preview: false, canEdit: false, canPrint: true, username: 'kiosk', admin: false });
  assert.equal(jar.get(server.KIOSK_HINT_COOKIE), '1', 'a kiosk browser gets the hint');
  // Previously sent designs may guide a different product, never its packaging or IDs.
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? (t.includes('WITH sends') ? [
    { product: 'Another brand', brand: 'other', category: 'Flower', template_id: 'wrong' },
    { product: 'Unknown', brand: '', category: 'Flower', template_id: 'unknown' },
    { product: 'Synergy cartridge', brand: 'synergy', category: 'Vape', template_id: 'vape', design: 'Tall' },
    { product: 'Synergy Blue Lobster', brand: '', category: null, template_id: 'mini', design: 'Mini TAC' },
    { product: 'Synergy older', brand: 'synergy', category: 'Bud/Flower - Each', template_id: 'old' },
  ] : []));
  const history = await historyRoute.POST(h.request('POST', { ids: ['fresh'], product: 'New strain', brand: ' Synergy ' }));
  assert.deepEqual(await history.json(), { used: [], pending: [], previous: null, last: null, byCategory: {
    Flower: { templateId: 'mini', design: 'Mini TAC', product: 'Synergy Blue Lobster' },
    Vape: { templateId: 'vape', design: 'Tall', product: 'Synergy cartridge' },
  } });
  const unbranded = await historyRoute.POST(h.request('POST', { ids: ['fresh'], product: 'New strain', brand: '' }));
  assert.deepEqual((await unbranded.json()).byCategory, {});
  h.session.user = printer;
  const priorRun = await historyRoute.GET(new Request('https://example.test/api/kiosk/history?brand=Synergy&category=Flower&product=New+strain'));
  assert.deepEqual(await priorRun.json(),{templateId:'mini', product:'Synergy Blue Lobster', design:'Mini TAC'});
  assert.equal((await historyRoute.GET(h.request('GET'))).status,400);
  sqlAnswer = (t, v) => isKiosk(t, v) ?? []; h.session.user = owner;
  res = await statusRoute.GET(h.request('GET'));
  { const body = await res.json(); assert.equal(body.kiosk, false); assert.equal(body.preview, true, 'the owner may preview'); }
  assert.equal(jar.has(server.KIOSK_HINT_COOKIE), false, 'the hint is cleared for anyone else, a previewing owner included');
  reset(owner, () => missing());
  res = await statusRoute.GET(h.request('GET'));
  assert.equal(res.status, 200, 'the app keeps working before setup');
  assert.deepEqual(await res.json(), { ready: false, kiosk: false, preview: false, canEdit: true, canPrint: true, username: 'owner', admin: true });

  // Only editors outside staff mode may change shared defaults.
  const favorite = {brand:' Synergy ',category:'Flower',templateId:'tpl-a'};
  const saveFavorite = data => favoritesRoute.PUT(h.request('PUT',data));
  for (const user of [printer,kioskUser,{...kioskUser,can_edit:true}]) {
    reset(user,isKiosk);
    assert.equal((await saveFavorite(favorite)).status,403);
    assert.ok(!queries.some(q=>/INSERT|DELETE/.test(q.text)));
  }
  reset(owner,(t,v)=>isKiosk(t,v) ?? (/INSERT INTO design_favorites/.test(t)?[{template_id:'tpl-a'}]:[]));
  assert.equal((await saveFavorite({...favorite,category:'Any'})).status,400);
  assert.equal((await saveFavorite({...favorite,brand:'  '})).status,400);
  assert.equal((await saveFavorite(favorite)).status,200);
  assert.ok(queries.some(q=>q.text.includes('ON CONFLICT') && q.values.includes('Synergy')));
  assert.equal((await saveFavorite({...favorite,templateId:null})).status,200);
  assert.ok(queries.some(q=>q.text.includes('DELETE FROM design_favorites') && q.values.includes('Flower')));
  reset(owner,(t,v)=>isKiosk(t,v) ?? []);
  assert.equal((await saveFavorite(favorite)).status,409,'archived or missing');
  // Designs: before setup the switch is hidden (ready false), nothing breaks.
  reset(owner, () => missing());
  res = await designsRoute.GET(h.request('GET'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ready: false, categoriesReady: false, ids: [], brands: {}, categories: {}, canEdit: true });
  reset(owner, (t, v) => isKiosk(t, v) ?? (/FROM kiosk_designs/.test(t) ? [{ template_id: 'tpl-a' }] : /FROM template_categories/.test(t) ? [{ template_id: 'tpl-a', category: 'Edible' }, { template_id: 'tpl-a', category: 'Flower' }] : []));
  h.results.push([]);
  res = await designsRoute.GET(h.request('GET'));
  assert.deepEqual(await res.json(), { ready: true, categoriesReady: true, ids: ['tpl-a'], brands: {}, categories: { 'tpl-a': ['Flower', 'Edible'] }, canEdit: true, designs: [] }, 'a previewing owner gets the kiosk designs too');
  reset(printer, (t, v) => isKiosk(t, v) ?? (/FROM kiosk_designs/.test(t) ? [{ template_id: 'tpl-a' }] : []));
  res = await designsRoute.GET(h.request('GET'));
  assert.equal('designs' in await res.json(), false, 'a print-only account gets no kiosk designs');
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  res = await designsRoute.PUT(h.request('PUT', { templateId: 'tpl-a', kiosk: false }));
  assert.equal(res.status, 403, 'the kiosk account cannot change which labels are on the kiosk');
  reset({ ...owner, can_edit: false }, (t, v) => isKiosk(t, v) ?? []);
  res = await designsRoute.PUT(h.request('PUT', { templateId: 'tpl-a', kiosk: true }));
  assert.equal(res.status, 403, 'only accounts that can edit flip the switch');
  reset(owner, (t, v) => isKiosk(t, v) ?? []);
  res = await designsRoute.PUT(h.request('PUT', { templateId: 'tpl-a', categories: ['Snacks'] }));
  assert.equal(res.status, 400, 'unknown categories are refused');
  reset(owner, (t, v) => isKiosk(t, v) ?? (/kiosk_designs|template_categories/.test(t) ? missing() : []));
  h.results.push([{ id: 'tpl-a', archivedAt: null, type: 'thermal' }]);
  res = await designsRoute.PUT(h.request('PUT', { templateId: 'tpl-a', kiosk: true }));
  assert.equal(res.status, 409, 'saving before setup says so');

  reset(owner, (t, v) => isKiosk(t,v) ?? (/SELECT template_id, brands FROM/.test(t) ? [{template_id:'tpl-a', brands:['North']}] : []));
  h.results.push([{ id: 'tpl-a', archivedAt: null, type: 'thermal' }]);
  res = await designsRoute.PUT(h.request('PUT', { templateId:'tpl-a', brands:[' North ', 'North'] }));
  assert.equal(res.status,200);
  assert.deepEqual((await res.json()).brands['tpl-a'],['North']);
  assert.deepEqual(queries.find(q=>q.text.includes('INSERT INTO kiosk_design_brands')).values[1],['North']);

  // Runs: only the kiosk account, only once set up.
  const kioskRun = { templateId: 'tpl-a', quantity: 24, rows: units, packageKey: units[0].packageTag, productName: 'Blue Dream 3.5g', category: 'Flower' };
  reset(printer, (t, v) => isKiosk(t, v) ?? []);
  res = await runsRoute.POST(h.request('POST', kioskRun));
  assert.equal(res.status, 403, 'a print-only account makes runs in New run, not here');
  reset(kioskUser, () => missing());
  res = await runsRoute.POST(h.request('POST', kioskRun));
  assert.equal(res.status, 409);
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? (/FROM kiosk_designs k JOIN templates/.test(t) ? [] : []));
  res = await runsRoute.POST(h.request('POST', kioskRun));
  assert.equal(res.status, 409, 'a design taken off the kiosk can’t be printed from it');
  assert.match((await res.json()).error, /isn’t on the kiosk/);
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  res = await runsRoute.POST(h.request('POST', { ...kioskRun, quantity: 0 }));
  assert.equal(res.status, 400);
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  res = await runsRoute.GET(new Request('https://example.test/api/kiosk/runs?since=2026-11-16T00:00:00.000Z'));
  assert.deepEqual(await res.json(), { runs: [] });
  reset(kioskUser, (t,v) => isKiosk(t,v) ?? (
    /FROM runs r LEFT JOIN kiosk_runs/.test(t) ? [
      {id:'legacy',total_labels:250,printed_count:250,status:'completed'},
      {id:'mixed',total_labels:10,printed_count:3,status:'draft'},
    ] : /FROM run_print_events/.test(t) ? [
      {run_id:'legacy',range_from:1,range_to:250},
      {run_id:'mixed',range_from:3,range_to:5},
    ] : /office_jobs/.test(t) ? [{run_id:'mixed',range_from:5,range_to:7,state:'sent_to_printer'}] : []));
  res = await runsRoute.GET(new Request('https://example.test/api/kiosk/runs?product=jar'));
  const past = (await res.json()).runs;
  assert.deepEqual(past.map(r => r.sentCount), [250,7], 'combine progress, send events and office jobs without double counting');
  assert.equal(past[1].office.sent,3,'keep actual office progress separate for resuming');
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? (/FROM kiosk_runs k JOIN runs/.test(t) ? missing() : []));
  res = await runsRoute.GET(new Request('https://example.test/api/kiosk/runs'));
  assert.equal(res.status, 409);

  // "Do these look right?": only a test print waiting for the answer changes.
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? (/UPDATE kiosk_runs/.test(t) ? [{ stage: 'approved' }] : []));
  res = await stageRoute.PUT(h.request('PUT', { stage: 'approved' }), h.params('run-1'));
  assert.deepEqual(await res.json(), { stage: 'approved' });
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? (/UPDATE kiosk_runs/.test(t) ? [] : /SELECT stage/.test(t) ? [{ stage: 'approved' }] : []));
  res = await stageRoute.PUT(h.request('PUT', { stage: 'stopped' }), h.params('run-1'));
  assert.equal(res.status, 409, 'an approved print can’t be stopped from here');
  reset(kioskUser, (t, v) => isKiosk(t, v) ?? []);
  res = await stageRoute.PUT(h.request('PUT', { stage: 'printed' }), h.params('run-1'));
  assert.equal(res.status, 400);
  reset(printer, (t, v) => isKiosk(t, v) ?? []);
  res = await stageRoute.PUT(h.request('PUT', { stage: 'approved' }), h.params('run-1'));
  assert.equal(res.status, 403, 'a print-only account cannot answer the kiosk check');
  reset(owner, (t, v) => isKiosk(t, v) ?? (/UPDATE kiosk_runs/.test(t) ? [{ stage: 'approved' }] : []));
  res = await stageRoute.PUT(h.request('PUT', { stage: 'approved' }), h.params('run-1'));
  assert.deepEqual(await res.json(), { stage: 'approved' }, 'a previewing owner can answer the test label check');

  const guided = { ...kioskRun, rows: units.map(r=>({...r,brandName:'North',thcPercent:'30',cbdPercent:'0',tacPercent:'32',netWeight:'3.5g'})), packaging:pack,
    edits:{expirationDate:'12/01/27'}, quantity:4, selected:['RID-2','RID-3','RID-4','RID-5'] };
  const edibleLayout = { thermalRenderMode:'bitmap-v1', elements:[
    {...responsive.elements[0],width:380},
    {...responsive.elements[1],x:296,y:75},
    ...['thcMgPackage','thcMgServing','cbdMgPackage','cbdMgServing','expirationDate','netWeight'].map((fieldName,i) =>
      ({...responsive.elements[0],id:fieldName==='netWeight'?'fit-15-9':fieldName,fieldName,x:i%2?11:158,width:120})),
  ]};
  const ediblePack = {...edible,onPack:checklist('Edible',false).filter(k=>!['servingSize','servingCount'].includes(k))};
  const edibleEdits = {...guided.edits,thcMgPackage:'100',thcMgServing:'10',cbdMgPackage:'0',cbdMgServing:'0',servingCount:'10',servingSize:'1 gummy'};
  const ediblePreview = await kioskProof(kioskLayout(edibleLayout,ediblePack),roll,[{...guided.rows[1],...edibleEdits}]);
  assert.ok(ediblePreview.bitmap.zpl);
  for (const servingCount of ['0','10']) {
    reset(kioskUser, (t,v)=>isKiosk(t,v) ?? (/FROM kiosk_designs k/.test(t) ? [{brands:[]}] : /WITH wanted/.test(t) ? [{id:'RID-1',sent:true}] : []));
    h.results.push([{template:edibleLayout,format:roll}]);
    res=await runsRoute.POST(h.request('POST',{...guided,packaging:ediblePack,edits:{...edibleEdits,servingCount},previewDigest:ediblePreview.bitmap.pixelDigest}));
    assert.equal(res.status,servingCount==='0'?400:201,JSON.stringify(await res.json()));
    if (res.status===201) {
      const saved=h.log.find(calls=>calls[0][0]==='insert').find(entry=>entry[0]==='values')[1][0];
      assert.equal(saved.sourceData[0].servingSize,'1 gummy');
      assert.equal(saved.sourceData[0].servingCount,'10');
      assert.equal(saved.sourceData[0].netWeight,undefined);
      assert.deepEqual(saved.designSnapshot.template.elements,ediblePreview.template.elements);
    }
  }
  for (const edits of [{cbdPercent:'abc'}, {thcPercent:'-1'}, {netWeight:'?'}]) {
    reset(kioskUser, (t,v)=>isKiosk(t,v) ?? (/FROM kiosk_designs k/.test(t) ? [{brands:[]}] : /WITH wanted/.test(t) ? [{id:'RID-1',sent:true}] : []));
    h.results.push([{template:layout,format:{type:'thermal',dpi:203,width:2,height:1}}]);
    res=await runsRoute.POST(h.request('POST',{...guided,packaging:{...pack,onPack:pack.onPack.filter(k=>k!=='netWeight')},edits:{...guided.edits,...edits}}));
    assert.equal(res.status,400);
    assert.ok(!h.log.some(calls=>calls[0][0]==='insert'));
  }
  reset(kioskUser, (t,v)=>isKiosk(t,v) ?? (/FROM kiosk_designs k/.test(t) ? [{brands:['Other']}] : []));
  res = await runsRoute.POST(h.request('POST', {...guided,edits:{brandName:'Other'}}));
  assert.equal(res.status,409,'changing printed brand cannot unlock a restricted design');
  const bitmapLayout = { ...responsive, elements: [...responsive.elements, ...['thcPercent','cbdPercent','tacPercent','expirationDate'].map((fieldName,i) =>
    ({ ...responsive.elements[0], id:fieldName, fieldName, x:220, y:48+26*i, width:150, longX:220, longWidth:150 }))] };
  const preview = await kioskProof(bitmapLayout,roll,[{...guided.rows[1],expirationDate:'12/01/27'}]);
  for (const previewDigest of ['stale', preview.bitmap.pixelDigest]) {
    reset(kioskUser, (t,v)=>isKiosk(t,v) ?? (/FROM kiosk_designs k/.test(t) ? [{brands:[]}] : /WITH wanted/.test(t) ? [{id:'RID-1',sent:true}] : []));
    h.results.push([{template:bitmapLayout,format:roll}]);
    res=await runsRoute.POST(h.request('POST',{...guided,previewDigest}));
    assert.equal(res.status,previewDigest==='stale'?409:201,JSON.stringify(await res.json()));
    if (res.status===201) {
      const saved=h.log.find(calls=>calls[0][0]==='insert').find(entry=>entry[0]==='values')[1][0];
      assert.equal(saved.designSnapshot.template.elements[1].y,45);
    }
  }
  for (const test of [false,true]) {
    reset(kioskUser, (t,v)=>isKiosk(t,v) ?? (/FROM kiosk_designs k/.test(t) ? [{brands:[]}] : /WITH wanted/.test(t) ? [{id:'RID-1',sent:true}] : []));
    h.results.push([{template:layout,format:{type:'thermal',dpi:203,width:2,height:1}}]);
    res=await runsRoute.POST(h.request('POST',{...guided,test}));
    const made=await res.json();
    assert.equal(res.status,201,JSON.stringify(made));
    assert.equal(made.testCount,test?3:0);
    assert.equal(made.stage,test?'test':'approved');
    const saved=h.log.find(calls=>calls[0][0]==='insert').find(entry=>entry[0]==='values')[1][0];
    assert.equal(saved.sourceData[0].retailId,'RID-2');
    assert.deepEqual(saved.designSnapshot.kiosk.packaging,pack);
  }
  console.log('PASS kiosk: quantities, 3-then-rest (1/12/13/500), categories, filling designs, print phases, kiosk accounts, owner preview, missing tables');
})().catch((e) => { console.error(e); process.exitCode = 1; });
