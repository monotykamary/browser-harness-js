import assert from 'node:assert/strict';
import test from 'node:test';
import { Requests, endpoint, requestURL, project, type RequestFlow, save } from './flows.ts';

const origin = 'https://example.test';
const flow: RequestFlow = { kind:'get',origin,path:'/items',keys:['q'],list:['items'],fields:['name'] };

test('flows validate destinations, parameters, storage names and field presence',()=>{
  assert.throws(()=>endpoint(new URL(origin+'/?token=a')),/unsupported_query/);
  assert.throws(()=>endpoint(new URL(origin+'/?q=a&q=b')),/unsupported_query/);
  assert.throws(()=>requestURL({...flow,path:'//other.test/items'},{q:'a'}),/origin_denied/);
  assert.throws(()=>requestURL(flow,{}),/invalid_params/);
  assert.throws(()=>save('../other',flow),/invalid_flow_name/);
  assert.throws(()=>project(flow,{items:[{}]}),/drifted/);
  assert.throws(()=>project(flow,{items:{}}),/drifted/);
  assert.deepEqual(project(flow,{items:[{name:false,other:3}]}),[{name:false}]);
});

test('requests exclude POST, redirects, subframes from another site, failed loads and non-JSON',()=>{
  const requests = new Requests(origin);
  for (const id of ['post','redirect','iframe','failed','html','ok']) {
    const url = origin+'/items?q=private';
    requests.event('Network.requestWillBeSent',{requestId:id,request:{url,method:id==='post'?'POST':'GET'},
      redirectResponse:id==='redirect'?{}:undefined,documentURL:id==='iframe'?'https://other.test':origin});
    requests.event('Network.responseReceived',{requestId:id,response:{url,mimeType:id==='html'?'text/html':'application/json',status:200}});
    requests.event(id==='failed'?'Network.loadingFailed':'Network.loadingFinished',{requestId:id,encodedDataLength:100});
  }
  assert.deepEqual([...requests.entries.keys()],['ok']);
  assert.doesNotMatch(JSON.stringify([...requests.entries]),/private/);
});

test('exported CLI passes dollar signs and quotes as JSON data and excludes raw samples',async()=>{
  const { exportSkill }=await import('./flows.ts');
  const { mkdtempSync,rmSync,writeFileSync,readdirSync }=await import('node:fs');
  const { execFileSync }=await import('node:child_process');
  const { tmpdir }=await import('node:os');
  const dir=mkdtempSync(tmpdir()+'/bhj-export-');
  try {
    exportSkill(dir+'/demo','demo',flow);
    assert.deepEqual(readdirSync(dir+'/demo').sort(),['SKILL.md','flow.json','scripts']);
    writeFileSync(dir+'/browser-harness-js','#!/bin/sh\ncat\n',{mode:0o700});
    const params={q:"$& ' a & b\n"};
    const code=execFileSync(dir+'/demo/scripts/bhj-demo',['--confirm','tab',JSON.stringify(params)],{
      encoding:'utf8',env:{...process.env,PATH:dir+':'+process.env.PATH}});
    const run=new Function('browser','return (async()=>{'+code+'})()');
    const result=await run({attach:async()=>({runFlow:(...args:unknown[])=>args,dispose:()=>{}})});
    assert.deepEqual(result,[flow,params,{confirm:true}]);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
