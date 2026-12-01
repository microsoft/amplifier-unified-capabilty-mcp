import test from 'node:test';
import assert from 'node:assert/strict';
import {createMCPCapabilities,type Context,type Json,type Options} from '../src/index.js';

const session='ahp-session:/caller-context';
function fixture(authorizeHost?:Options['authorizeHost']){
 const calls:Json[]=[],sessions:string[]=[];
 const owner=createMCPCapabilities({
  broker:{request:async(method,args)=>{
   calls.push({method,args});
   if(method==='snapshot')return {servers:[]};
   if(method==='read')return {status:'completed'};
   return {receipt:{id:args.commandId,status:'completed'}};
  },close:async()=>{}},
  authorizeHost,
  inspectSession:async(uri,context)=>{
   sessions.push(uri);
   if(uri!==session||context.clientId!=='session-client')throw Error('Session caller unavailable');
   return {workingDirectory:'/owned'};
  },
  registerExternal:async()=>{throw Error('No resource registration expected');}
 });
 const action=(channel:string,context:Context)=>owner.action({version:1,channel,topic:'connectors',operation:'smartTools.configure',commandId:'context-fixture',args:{name:'Fixture'}},context);
 const read=(scope:string,clientId:string)=>owner.read({uri:'amplifier-capability://mcp/connectors',topic:'connectors',scope,clientId});
 const resource=(clientId:string)=>owner.resourceRead({channel:'ahp-root://',uri:'amplifier-mcp://operations/fixture?session=host'},{clientId});
 return {owner,calls,sessions,action,read,resource};
}

for(const channel of ['host','ahp-root://']){
 test(`${channel} requires the host authorization hook`,async()=>{
  const f=fixture();
  try{
   await assert.rejects(f.action(channel,{clientId:'host-client'}),/host caller context/);
   await assert.rejects(f.read(channel,'host-client'),/host caller context/);
   await assert.rejects(f.resource('host-client'),/host caller context/);
   assert.deepEqual(f.calls,[]);assert.deepEqual(f.sessions,[]);
  }finally{await f.owner.close();}
 });

 test(`${channel} retains the caller's session binding`,async()=>{
  let authorizations=0;
  const f=fixture(async()=>{authorizations++;return true;});
  try{
   for(const binding of [session,{uri:session}])await assert.rejects(f.action(channel,{clientId:'session-client',session:binding}),/host caller context/);
   await assert.rejects(f.action(channel,{clientId:''}),/host caller context/);
   assert.equal(authorizations,0);assert.deepEqual(f.calls,[]);
  }finally{await f.owner.close();}
 });

 test(`${channel} uses the host's caller decision for actions and reads`,async()=>{
  const contexts:Readonly<Context>[]=[];
  const f=fixture(async context=>{contexts.push(context);return context.clientId==='host-client';});
  try{
   await assert.rejects(f.action(channel,{clientId:'other-client'}),/host caller context/);
   await assert.rejects(f.read(channel,'other-client'),/host caller context/);
   await assert.rejects(f.resource('other-client'),/host caller context/);
   assert.deepEqual(f.calls,[]);
   assert.equal((await f.action(channel,{clientId:'host-client',origin:'ui'})).accepted,true);
   assert.equal((await f.read(channel,'host-client')).scope,'host');
   assert.deepEqual(JSON.parse((await f.resource('host-client')).data),{status:'completed'});
   assert.deepEqual(f.calls.map(call=>call.method),['action','snapshot','snapshot','read']);
   assert.ok(f.calls.every(call=>call.args.scope==='host'));
   assert.equal(contexts.length,6);assert.deepEqual(contexts[3],{clientId:'host-client',origin:'ui'});assert.deepEqual(f.sessions,[]);
  }finally{await f.owner.close();}
 });
}

test('session dispatch retains its existing caller checks',async()=>{
 let hostCalls=0;const f=fixture(async()=>{hostCalls++;return true;});
 try{
  await assert.rejects(f.action(session,{clientId:'other-client'}),/Session caller unavailable/);
  await assert.rejects(f.action(session,{clientId:'session-client',session:'ahp-session:/other'}),/authenticated context/);
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.action(session,{clientId:'session-client',session})).accepted,true);
  assert.equal((await f.read(session,'session-client')).scope,session);
  assert.equal(hostCalls,0);assert.ok(f.calls.every(call=>call.args.scope===session));
 }finally{await f.owner.close();}
});

test('host authorization errors leave broker dispatch untouched',async()=>{
 const f=fixture(async()=>{throw Error('Host caller unavailable');});
 try{
  await assert.rejects(f.action('host',{clientId:'host-client'}),/Host caller unavailable/);
  assert.deepEqual(f.calls,[]);
 }finally{await f.owner.close();}
});

test('host authorization requires an explicit positive decision',async()=>{
 for(const decision of [undefined,{}]){
  const f=fixture(async()=>decision as unknown as boolean);
  try{
   await assert.rejects(f.action('host',{clientId:'host-client'}),/host caller context/);
   assert.deepEqual(f.calls,[]);
  }finally{await f.owner.close();}
 }
});
