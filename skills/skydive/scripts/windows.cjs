'use strict';
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const receipt=require('node:path').join(__dirname,'parked.json');
const normal=require('node:path').join(__dirname,'v0.3.1','skydive.exe');
function ui(){
  const r=spawnSync(normal,['status'],{
    windowsHide:true,shell:false,encoding:'utf8',timeout:38000
  });
  try{return JSON.parse(r.stdout)}catch{return {state:'cli_unavailable',error:'cli_unavailable'}}
}
function invoke(mode,token) {
  const ps = String.raw`
$ErrorActionPreference='Stop'
function Reply($data){$data | ConvertTo-Json -Compress;exit}
function Client {Get-Process -Name Skydive -ErrorAction SilentlyContinue | Where-Object SessionId -eq (Get-Process -Id $PID).SessionId}
function Mic {
 $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\OpenAI.Codex_2p2nqsd0c76g0'
 $m=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
 return ($m.LastUsedTimeStart -gt 0 -and $m.LastUsedTimeStop -lt $m.LastUsedTimeStart)
}
if ($env:SKY_MODE -in 'open','reopen'){
 if($env:SKY_MODE -eq 'open' -and (Client)){Reply @{error='existing_instance'}}
 if($env:SKY_MODE -eq 'reopen'){
  $prior=$env:SKY_TOKEN | ConvertFrom-Json
  $existing=@(Client)
  if($existing.Count -ne 1 -or $existing[0].Id -ne $prior.pid -or $existing[0].StartTime.ToFileTimeUtc().ToString() -ne $prior.start){Reply @{error='instance_changed'}}
 }
 if(Mic){Reply @{error='microphone_active'}}
 (New-Object -ComObject Shell.Application).ShellExecute('shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!Skydive')
 for($i=0;$i -lt 40;$i++){
  Start-Sleep -Milliseconds 200
  $p=@(Client)
  if($p.Count -eq 1 -and $p[0].StartTime){
    Reply @{token=@{pid=$p[0].Id;start=$p[0].StartTime.ToFileTimeUtc().ToString()}}
  }
 }
 Reply @{error='launch_unconfirmed'}
}
$t=$env:SKY_TOKEN | ConvertFrom-Json
$p=Client | Where-Object { $_.Id -eq $t.pid -and $_.StartTime.ToFileTimeUtc().ToString() -eq $t.start }
if(!$p){Reply @{closed=$true}}
if(Mic){Reply @{error='microphone_active_stop_manually'}}
if($env:SKY_MODE -eq 'check'){Reply @{valid=$true}}
if($p.MainWindowTitle -eq 'Set Up Skydive'){Reply @{error='setup_required'}}
if($p.CloseMainWindow() -and $p.WaitForExit(3500)){Reply @{closed=$true}}
Reply @{error='close_unconfirmed'}
`;
  const r=spawnSync(process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoLogo','-NoProfile','-NonInteractive','-Command',ps],
    {windowsHide:true,shell:false,encoding:'utf8',timeout:14000,env:{...process.env,SKY_MODE:mode,SKY_TOKEN:JSON.stringify(token||{})}});
  try{return JSON.parse(r.stdout)}catch{return {error:'lifecycle_unavailable'}}
}
function parked(s){
  if(s.state!=='controls_unavailable'||s.uia?.windows!==0||s.draft||!s.result_store)return null;
  try{
    const t=JSON.parse(fs.readFileSync(receipt,'utf8'));
    return invoke('check',t).valid?t:null;
  }catch{return null}
}
exports.status=()=>{
  const s=ui();
  return parked(s)?{...s,state:'closed',background_process:true}:s;
};
exports.open=()=>{
  const s=ui();
  const t=parked(s);
  if(!t&&s.state!=='closed')return {error:'existing_instance'};
  const r=invoke(t?'reopen':'open',t);
  if(r.token&&fs.existsSync(receipt))fs.unlinkSync(receipt);
  return r;
};
exports.check=t=>invoke('check',t);
exports.close=t=>{
  const r=invoke('close',t);
  if(r.error==='close_unconfirmed'){
    const s=ui();
    if(s.state==='closed')return {closed:true};
    if(s.state==='controls_unavailable'&&s.uia?.windows===0&&!s.draft&&invoke('check',t).valid){
      fs.writeFileSync(receipt,JSON.stringify(t));
      return {panel_closed:true,background_process:true,microphone_active:false};
    }
  }
  return r;
};
