'use strict';
const {spawnSync}=require('node:child_process');
function run(action,token){
  const r=spawnSync(require('node:path').join(__dirname,'mac-lifecycle'),[action],{
    input:JSON.stringify(token||{}),encoding:'utf8',timeout:12000,shell:false
  });
  try{return JSON.parse(r.stdout)}catch{return {error:'mac_lifecycle_unavailable'}}
}
exports.open=()=>run('open');
exports.check=t=>run('check',t);
exports.close=t=>run('close',t);
