const {test}=require('node:test');
const assert=require('node:assert/strict');
const {assess,inventory,buildRecord}=require('./baseline.cjs');
test('unknown live artifacts cannot be passed off as a release',()=>{
  const rec=buildRecord();
  assert.equal(assess(rec).status,'Blocked');
  assert.equal(rec.findings.length,16);
  assert.ok(rec.findings.every(r=>r.outcome==='Not run'));
  const fields=Object.keys(rec.source);
  const example=Object.fromEntries(fields.map(k=>[k,'synthetic']));
  Object.assign(example,{webSha:rec.candidate,apiSha:rec.candidate,apiDigest:'sha256:'+'b'.repeat(64)});
  const complete={...rec,...example,source:{...example}};
  assert.equal(assess(complete).status,'Ready for comparison');
  delete complete.apiDigest;
  assert.deepEqual(assess(complete),{status:'Blocked',missing:['apiDigest']});
  complete.apiDigest='latest';
  assert.equal(assess(complete).status,'Blocked');
});
test('inventory omits URL details and distinguishes aliases from public observations',()=>{
  const rows=inventory([{category:'Books',url:'https://example.invalid/hidden/books/secret',historicalPotentialAliases:[{url:'https://example.invalid/hidden/books/prior'}]}]);
  assert.deepEqual(rows.map(r=>r.kind),['current','possible alias']);
  assert.doesNotMatch(JSON.stringify(rows),/hidden|secret|prior/);
  assert.ok(rows.every(r=>r.outcome==='Not run'));
});
