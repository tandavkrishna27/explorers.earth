import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import ts from 'typescript';

const source=()=>readFileSync(new URL('../../../../explorers-earth/e2e/replatform/apps.spec.ts',import.meta.url),'utf8');
function actual(){
 const ast=ts.createSourceFile('apps.ts',source(),ts.ScriptTarget.Latest,true),names=['appsBootstraps','trackAppsBootstrap','settleAppsBootstrap','navigateApps','reloadApps','closeAppsContext'];
 const parts=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text??'')||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.includes(d.name.getText(ast))));
 expect(parts.length).toBe(6);
 const code=ts.transpileModule(parts.map(n=>ts.createPrinter().printNode(ts.EmitHint.Unspecified,n,ast)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function('origin','base',code+';return {trackAppsBootstrap,settleAppsBootstrap,navigateApps,reloadApps,closeAppsContext};')('http://127.0.0.1:6000','/api/explorers/v1');
}
const owner={userId:'user-a',accountId:'account-a',handle:'owner-a'};
function deferred<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};}
class FakePage extends EventEmitter {
 href='about:blank';positive=true;closed=false;actions:string[]=[];onEvaluate?:()=>void;onGoto?:()=>void;onReload?:()=>void;evaluatedExpected:any;stateOverride?:Record<string,unknown>;
 url(){return this.href;}isClosed(){return this.closed;}
 async evaluate(fn:(expected:any)=>Promise<boolean|'anonymous-uninitialized'>,expected:any){this.onEvaluate?.();this.evaluatedExpected=expected;const state=this.stateOverride??(expected?{status:this.positive?'active-complete':'loading',isAuthenticated:true,accountId:expected.accountId,user:{id:expected.userId,documentId:expected.userId,username:expected.handle},token:null}:{status:this.positive?'signed-out':'loading',isAuthenticated:false,accountId:null,user:null,token:null});const callback=new Function('moduleValue','return ('+fn.toString().replace(/await import\([^)]*\)/,'moduleValue')+');')({default:{getState:()=>state}});return callback(expected);}
 async goto(url:string){this.actions.push('goto');this.href=url;this.onGoto?.();}async reload(){this.actions.push('reload');this.onReload?.();}
}
function request(page:FakePage,path:string,body:unknown,{holdBody=false,holdFinished=false,status=200}={}){
 const bodyGate=deferred<Buffer>(),finishGate=deferred<null>();
 const req={url:()=>`http://127.0.0.1:6000${path}`,method:()=> 'GET'};
 const response={request:()=>req,status:()=>status,body:()=>holdBody?bodyGate.promise:Promise.resolve(Buffer.from(JSON.stringify(body))),finished:()=>holdFinished?finishGate.promise:Promise.resolve(null)};
 page.emit('request',req);page.emit('response',response);
 return {req,bodyGate,finishGate,finish:()=>page.emit('requestfinished',req),fail:()=>page.emit('requestfailed',req)};
}
function authenticated(api:any){const page=new FakePage();api.trackAppsBootstrap(page,owner);page.href='http://127.0.0.1:6000/recommendations/apps';return page;}
function session(page:FakePage,options={}){return request(page,'/api/auth/get-session',{user:{id:owner.userId},session:{id:'session-a'}},options);}
function me(page:FakePage,options={}){return request(page,'/api/explorers/v1/me',{account:{id:owner.accountId,handle:owner.handle,onboardingStatus:'complete'}},options);}
it('actual bootstrap helper is present and blank documents alone need no bootstrap',async()=>{const api=actual(),p=new FakePage();api.trackAppsBootstrap(p,null);await api.settleAppsBootstrap(p,40);});
it('holds original body, response completion and request completion independently',async()=>{const api=actual(),p=authenticated(api),s=session(p,{holdBody:true,holdFinished:true}),m=me(p);m.finish();let done=false;const work=api.settleAppsBootstrap(p,150).then(()=>{done=true;});await new Promise(r=>setTimeout(r,5));expect(done).toBe(false);s.bodyGate.resolve(Buffer.from(JSON.stringify({user:{id:owner.userId},session:{id:'s'}})));await Promise.resolve();expect(done).toBe(false);s.finish();await Promise.resolve();expect(done).toBe(false);s.finishGate.resolve(null);await work;expect(done).toBe(true);});
it('captures deferred me beginning during current-state observation',async()=>{const api=actual(),p=authenticated(api);session(p).finish();let deferredMe:ReturnType<typeof me>|undefined;p.onEvaluate=()=>{if(!deferredMe)deferredMe=me(p,{holdFinished:true});};let done=false;const work=api.settleAppsBootstrap(p,150).then(()=>{done=true;});await new Promise(r=>setTimeout(r,5));expect(done).toBe(false);deferredMe!.finish();deferredMe!.finishGate.resolve(null);await work;});
it('settles every StrictMode session duplicate and every me read',async()=>{const api=actual(),p=authenticated(api),a=session(p),b=session(p),c=me(p),d=me(p);a.finish();c.finish();d.finish();const work=api.settleAppsBootstrap(p,150);setTimeout(()=>b.finish(),5);await work;});
it('failed requests remain refused even after a later good bootstrap',async()=>{const api=actual(),p=authenticated(api);const bad=session(p);bad.fail();session(p).finish();me(p).finish();await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap');await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap');});
it('anonymous requires null session and forbids me',async()=>{const api=actual(),p=new FakePage();api.trackAppsBootstrap(p,null);p.href='http://127.0.0.1:6000/owner/apps';request(p,'/api/auth/get-session',null).finish();await api.settleAppsBootstrap(p,40);me(p).finish();await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap');});
it('admits an uninitialized anonymous Apps document only on the owned public route',async()=>{
 const api=actual();
 for(const path of ['http://127.0.0.1:6000/owner/apps','http://127.0.0.1:6000/owner/apps/owned-list','http://127.0.0.1:6000/recommendations/apps','http://127.0.0.1:6001/owner/apps']){
  const page=new FakePage();api.trackAppsBootstrap(page,null);page.href=path;page.positive=false;
  if(path.startsWith('http://127.0.0.1:6000/owner/'))await api.settleAppsBootstrap(page,40);
  else await expect(api.settleAppsBootstrap(page,20)).rejects.toThrow('Apps bootstrap');
 }
});
it('an anonymous public document with a real auth request still waits for signed-out proof',async()=>{
 const api=actual(),page=new FakePage();api.trackAppsBootstrap(page,null);page.href='http://127.0.0.1:6000/owner/apps';page.positive=false;
 const pending=request(page,'/api/auth/get-session',null);
 let settled=false;const work=api.settleAppsBootstrap(page,150).then(()=>{settled=true;});
 await new Promise(r=>setTimeout(r,5));expect(settled).toBe(false);
 page.positive=true;pending.finish();await work;
});
it('wrong session identity is refused despite positive current state',async()=>{const api=actual(),p=authenticated(api);request(p,'/api/auth/get-session',{user:{id:'foreign'},session:{id:'s'}}).finish();me(p).finish();await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap');});
it('wrong account identity and non-200 transport are refused',async()=>{for(const wrong of ['identity','status']){const api=actual(),p=authenticated(api);session(p).finish();request(p,'/api/explorers/v1/me',{account:{id:wrong==='identity'?'foreign':owner.accountId,handle:owner.handle,onboardingStatus:'complete'}},{status:wrong==='status'?503:200}).finish();await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap');}});
it('positive store state cannot replace missing real requests',async()=>{const api=actual(),p=authenticated(api);await expect(api.settleAppsBootstrap(p,20)).rejects.toThrow('Apps bootstrap');});
it('unsettled current bootstrap reaches deadline and refuses navigation',async()=>{const api=actual(),p=authenticated(api);session(p).finish();me(p).finish();p.positive=false;await expect(api.settleAppsBootstrap(p,20)).rejects.toThrow('Apps bootstrap');expect(p.actions).toEqual([]);});
it('context closure awaits original pending request before actual close',async()=>{const api=actual(),p=authenticated(api),s=session(p);me(p).finish();let closed=false;const context={pages:()=>[p],close:async()=>{closed=true;p.closed=true;}};const work=api.closeAppsContext(context,150);await new Promise(r=>setTimeout(r,5));expect(closed).toBe(false);s.finish();await work;expect(closed).toBe(true);});
it('navigation awaits prior bootstrap and then requires the new document bootstrap',async()=>{const api=actual(),p=authenticated(api),old=session(p);me(p).finish();let next:ReturnType<typeof me>|undefined;p.onGoto=()=>{session(p).finish();next=me(p);};let done=false;const work=api.navigateApps(p,'http://127.0.0.1:6000/owner/apps').then(()=>{done=true;});await new Promise(r=>setTimeout(r,5));expect(p.actions).toEqual([]);old.finish();await new Promise(r=>setTimeout(r,5));expect(p.actions).toEqual(['goto']);expect(done).toBe(false);next!.finish();await work;});
it('reload fences prior transports and requires fresh session and account reads',async()=>{const api=actual(),p=authenticated(api);session(p).finish();me(p).finish();let next:ReturnType<typeof session>|undefined;p.onReload=()=>{next=session(p);me(p).finish();};let done=false;const work=api.reloadApps(p).then(()=>{done=true;});await new Promise(r=>setTimeout(r,5));expect(p.actions).toEqual(['reload']);expect(done).toBe(false);next!.finish();await work;});
it('closed pages cannot manufacture positive settlement',async()=>{const api=actual(),p=authenticated(api);session(p).finish();me(p).finish();p.closed=true;await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap page closed');});
it('browser evaluation receives only the frozen identity projection without persona cookie',async()=>{const api=actual(),p=new FakePage();api.trackAppsBootstrap(p,{...owner,cookie:'private-cookie'});p.href='http://127.0.0.1:6000/recommendations/apps';session(p).finish();me(p).finish();await api.settleAppsBootstrap(p,40);expect(Object.keys(p.evaluatedExpected)).toEqual(['userId','accountId','handle']);expect(Object.isFrozen(p.evaluatedExpected)).toBe(true);});
it('registry permits 128 originals but refuses the 129th permanently',async()=>{const api=actual(),p=authenticated(api);for(let i=0;i<127;i++)session(p).finish();me(p).finish();await api.settleAppsBootstrap(p,150);session(p).finish();await expect(api.settleAppsBootstrap(p,40)).rejects.toThrow('Apps bootstrap');});
it('budget must be a finite integer in the fixed allowed range',async()=>{for(const budget of [0,-1,1.5,NaN,Infinity,15001]){const api=actual(),p=new FakePage();api.trackAppsBootstrap(p,null);await expect(api.settleAppsBootstrap(p,budget)).rejects.toThrow('Apps bootstrap budget');}});
it('current state requires canonical user document identity and null credential',async()=>{for(const change of [{user:{id:owner.userId,documentId:'foreign',username:owner.handle}},{token:'legacy'}]){const api=actual(),p=authenticated(api);session(p).finish();me(p).finish();p.stateOverride={status:'active-complete',isAuthenticated:true,accountId:owner.accountId,user:{id:owner.userId,documentId:owner.userId,username:owner.handle},token:null,...change};await expect(api.settleAppsBootstrap(p,20)).rejects.toThrow('Apps bootstrap');}});
it('anonymous current state refuses terminal, error and legacy credential states',async()=>{for(const change of [{status:'terminal'},{status:'error'},{token:'legacy'}]){const api=actual(),p=new FakePage();api.trackAppsBootstrap(p,null);p.href='http://127.0.0.1:6000/owner/apps';request(p,'/api/auth/get-session',null).finish();p.stateOverride={status:'signed-out',isAuthenticated:false,accountId:null,user:null,token:null,...change};await expect(api.settleAppsBootstrap(p,20)).rejects.toThrow('Apps bootstrap');}});
it('actual CRUD readiness helper requires all positive native empty-list witnesses',async()=>{
 const ast=ts.createSourceFile('apps.ts',source(),ts.ScriptTarget.Latest,true);
 const names=['recommendationsPanel','addApp','expectEmptyCrudList'];
 const declarations=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text??''));
 expect(declarations).toHaveLength(names.length);
 const printer=ts.createPrinter();
 const code=ts.transpileModule(declarations.map(node=>printer.printNode(ts.EmitHint.Unspecified,node,ast)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const selectors:unknown[]=[],visible:unknown[]=[];
 const locator=(scope:unknown[]=[])=>({
  getByRole:(role:string,options:unknown)=>{const selector={scope,role,options};selectors.push(selector);return Object.assign(locator([...scope,role,options]),{selector});},
  getByText:(text:string,options:unknown)=>{const selector={scope,text,options};selectors.push(selector);return {selector};},
 });
 const helper=new Function('expect',code+';return expectEmptyCrudList;')((target:{selector:unknown})=>({toBeVisible:async()=>{visible.push(target.selector);}}));
 await helper(locator());
 const panel={scope:[],role:'tabpanel',options:{name:'Recommendations',exact:true}};
 expect(selectors).toEqual([{scope:[],role:'heading',options:{name:'Native Apps CRUD',level:1,exact:true}},panel,
  {scope:['tabpanel',panel.options],role:'button',options:{name:/^＋ Add app$/}},{scope:[],role:'tab',options:{name:'Manage',exact:true}},
  {scope:[],text:'No apps yet',options:{exact:true}},{scope:[],text:'Add your first app to start this list.',options:{exact:true}}]);
 expect(visible).toEqual(selectors.filter(selector=>selector!==selectors[1]));
});
it('CRUD proves loaded empty list before external archive and fresh loaded list before native delete',()=>{
 const ast=ts.createSourceFile('apps.ts',source(),ts.ScriptTarget.Latest,true);let crud:ts.ArrowFunction|undefined;function find(n:ts.Node){if(ts.isCallExpression(n)&&n.expression.getText(ast)==='test'&&n.arguments[0]?.getText(ast)==='titles[0]'&&ts.isArrowFunction(n.arguments[1]))crud=n.arguments[1];ts.forEachChild(n,find);}find(ast);expect(crud).toBeDefined();const calls:string[]=[];function collect(n:ts.Node){if(ts.isCallExpression(n))calls.push(n.getText(ast));ts.forEachChild(n,collect);}collect(crud!.body);
 const witnesses=calls.flatMap((call,index)=>call==='expectEmptyCrudList(page)'?[index]:[]),archive=calls.findIndex(call=>call.startsWith("command(page.request,'delete',`/recommendations/${id}`")),manage=calls.findIndex(call=>call==="page.getByRole('tab',{name:'Manage',exact:true}).click()");expect(witnesses).toHaveLength(2);expect(witnesses[0]).toBeLessThan(archive);expect(witnesses[1]).toBeGreaterThan(archive);expect(witnesses[1]).toBeLessThan(manage);expect(calls.slice(archive,witnesses[1])).toContain('reloadApps(page)');expect(calls.slice(0,witnesses[0]).at(-1)).toBe('reloadApps(page)');
});
it('all document navigation and context closure calls are inside fenced helpers and teardown fences primary page',()=>{const ast=ts.createSourceFile('apps.ts',source(),ts.ScriptTarget.Latest,true);const violations:string[]=[];function walk(n:ts.Node,fn=''){if(ts.isFunctionDeclaration(n))fn=n.name?.text??'';if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)){const name=n.expression.name.text;if(['goto','reload'].includes(name)&&!['navigateApps','reloadApps'].includes(fn))violations.push(name);if(name==='close'&&!['closeAppsContext'].includes(fn))violations.push('close');}ts.forEachChild(n,c=>walk(c,fn));}walk(ast);expect(violations).toEqual([]);expect(source()).toContain('test.afterEach(async({page})=>{await settleAppsBootstrap(page);});');});
