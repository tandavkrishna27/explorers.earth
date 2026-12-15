const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const fields=['webSha','apiDigest','apiSha','releaseTag','journalHead','schemaFingerprint','proxyRevision','flags','fixtureRevision','testClock','locale','owner'];
const sha=value=>createHash('sha256').update(value).digest('hex');
function assess(record){
  const missing=fields.filter(key=>{
    const value=record[key];
    if(!record.source?.[key]||value==null||value===''||/^(unknown|pending|unverified)$/i.test(value))return true;
    if(key==='apiDigest')return !/^sha256:[0-9a-f]{64}$/.test(value);
    if(key==='webSha'||key==='apiSha')return !/^[0-9a-f]{40}$/.test(value);
    return false;
  });
  return {status:missing.length?'Blocked':'Ready for comparison',missing};
}
function inventory(rows){
  const list=[];
  for(const row of rows){
    for(const [i,link] of [row,...row.historicalPotentialAliases].entries()){
      const url=new URL(link.url);
      const category=url.pathname.split('/')[2];
      if(!['books','places','games','apps','people','movies','products','guides'].includes(category))throw Error('Unexpected route');
      list.push({kind:i?'possible alias':'current',category,key:sha(url.pathname),outcome:'Not run'});
    }
  }
  return list;
}
function buildRecord(){
  const matrix=fs.readFileSync(path.join(root,'docs/superpowers/plans/phase-1-coverage.csv'),'utf8');
  const findings=Array.from(matrix.matchAll(/^(UAT-\d+),M0,(P\d),([^,]+),/gm),([,id,priority,suite])=>({id,priority,suite,outcome:'Not run'}));
  if(new Set(findings.map(f=>f.id)).size!==16||findings.length!==16)throw Error('Expected 16 M0 findings');
  const candidate=git('rev-parse','HEAD');
  const record={candidate,node:process.version,recordedAt:new Date().toISOString(),
    ...Object.fromEntries(fields.map(k=>[k,null])),source:Object.fromEntries(fields.map(k=>[k,null])),
    candidateProxy:git('rev-parse','HEAD:deploy/nginx/explorers.conf'),
    candidateJournal:git('show','HEAD:tunes/shared/music-migration-contract.ts').match(/EXPECTED_MUSIC_MIGRATION_ID = "([^"]+)"/)?.[1],
    matrixSha256:sha(matrix),findings};
  record.comparison=assess(record);
  return record;
}
module.exports={assess,inventory,buildRecord};
if(require.main===module){
 const record=buildRecord();
 if(process.argv[2]){
   record.guestInventory=inventory(JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')));
   if(record.guestInventory.length!==17||record.guestInventory.filter(i=>i.kind==='current').length!==9)throw Error('Check historical alias inventory');
 }
 const dir=path.join(root,'.tmp','evidence',record.candidate);
 fs.mkdirSync(dir,{recursive:true});
 const file=path.join(dir,'baseline.json');
 // Each run is a new local snapshot, never overwrite reviewed operator evidence.
 const body=JSON.stringify(record,null,2)+'\n';
 fs.writeFileSync(file,body,{flag:'wx'});
 console.log(file,sha(body),record.comparison.status);
}
