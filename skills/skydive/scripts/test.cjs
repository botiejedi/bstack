const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'skydive-test-'));
let input, output, sends=0, ready=true, opened=0, closed=0;
const id='ZK123456';
let refuseClose=false,blocked=false;
let reply={id,state:'paused'};
function spawnSync(exe,args,opt) {
  assert.equal(opt.windowsHide,true);
  assert.equal(opt.shell,false);
  if(args[0]==='send') sends++;
  return {stdout:JSON.stringify(args[0]==='status'?{ready:ready&&!blocked,state:ready?(blocked?'controls_unavailable':'idle'):'closed',result_store:true}:
    args[0]==='send'?{id,state:'submitted'}:reply)};
}
const mocks={
  'node:os':{homedir:()=>dir},
  './lifecycle.cjs':{
    open(){opened++;ready=true;return {token:42}},
    close(token){if(refuseClose)return {error:'close_refused'};assert.equal(token,42);closed++;ready=false;return {closed:true}}
  },
  'node:child_process':{spawnSync,spawn:()=>({on(){},unref(){}})},
  'node:readline':{createInterface:()=>({on:(_,cb)=>{input=cb}})}
};
function call(name,args={}) {
  input(JSON.stringify({id:1,method:'tools/call',params:{name,arguments:args}}));
  return JSON.parse(output.result.content[0].text);
}
try {
  vm.runInNewContext('(function(){'+fs.readFileSync(path.join(__dirname,'server.cjs'),'utf8')+'\n})()',{
    __filename,
    require:k=>mocks[k]||require(k),
    process:{platform:process.platform,stdout:{write:s=>{output=JSON.parse(s)}}}
  });
  const run=()=>call('skydive_run',{task:'Return 3 + 4'});
  assert.equal(run().submitted,false);
  assert.equal(sends,0);
  assert.equal(opened,0);
  ready=false;
  assert.equal(call('skydive_status').state,'closed');
  assert.equal(opened,0);
  blocked=true;
  const denied=run();
  assert.equal(denied.submitted,false);
  assert.equal(denied.cleanup.error,'session_needs_attention');
  assert.equal(sends,0);
  assert.equal(call('skydive_status').active_ticket,null);
  assert.equal(call('skydive_status').cleanup,null);
  assert.equal(run().submitted,false); // Still-open window belongs to the user now.
  assert.equal(opened,1);
  blocked=false;ready=false;
  assert.equal(run().id,id);
  assert.equal(run().state,'busy');
  assert.equal(call('skydive_wait',{id}).state,'paused');
  reply={id,state:'result',source:'skydive_task_title',request_matched:false};
  assert.equal(call('skydive_wait',{id}).state,'unconfirmed');
  assert.equal(call('skydive_status').active_ticket,id);
  reply.request_matched=true;
  assert.equal(call('skydive_wait',{id}).state,'result');
  assert.equal(call('skydive_status').active_ticket,null);
  assert.equal(sends,1);
  assert.equal(opened,2);
  assert.equal(closed,1);
  refuseClose=true;
  assert.equal(run().id,id);
  assert.equal(call('skydive_wait',{id}).cleanup.error,'close_refused');
  assert.equal(call('skydive_status').cleanup.error,'close_refused');
  assert.equal(call('skydive_status').active_ticket,id);
  assert.equal(run().state,'busy');
  console.log('Passed readiness, single submission, pause, reply matching and release.');
} finally {
  fs.rmSync(dir,{recursive:true});
}
