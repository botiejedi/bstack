const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'skydive-watch-'));
try {
  const script=path.join(dir,'server.cjs');
  fs.writeFileSync(script,`
    require('node:os').homedir=()=>__dirname;
    require('node:child_process').spawnSync=(exe,args)=>{
      const value=args[0]==='status' ? {state:'idle',ready:true} :
        {state:'result',id:'ZK123456',request_matched:true,source:'skydive_task_title'};
      return {stdout:JSON.stringify(value)};
    };
  `+fs.readFileSync(path.join(__dirname,'server.cjs'),'utf8'));
  fs.writeFileSync(path.join(dir,'lifecycle.cjs'),`
    exports.close=token=>{
      require('node:fs').writeFileSync(__dirname+'/closed',token);
      return {closed:true};
    };
  `);
  const base=path.join(dir,'.local','share','t3-skydive');
  fs.mkdirSync(base,{recursive:true});
  fs.writeFileSync(path.join(base,'owner.json'),JSON.stringify({key:'ZK123456',token:'test-session'}));
  fs.writeFileSync(path.join(base,'dispatch.lock'),'ZK123456');
  const r=spawnSync(process.execPath,[script,'--watch','ZK123456'],{windowsHide:true,timeout:9000});
  assert.equal(r.status,0,String(r.stderr));
  assert.equal(fs.readFileSync(path.join(dir,'closed'),'utf8'),'test-session');
  assert.equal(fs.existsSync(path.join(base,'dispatch.lock')),false);
  console.log('Watcher closed the simulated owned session and released the ticket.');
} finally {fs.rmSync(dir,{recursive:true})}
