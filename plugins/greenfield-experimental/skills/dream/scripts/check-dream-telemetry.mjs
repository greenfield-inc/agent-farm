#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';

function git(cwd,args){
  const r=spawnSync('git',args,{cwd,encoding:'utf8'});
  return {ok:r.status===0,stdout:(r.stdout||'').trim(),stderr:(r.stderr||'').trim()};
}

function parseResultsTsv(filePath){
  if(!filePath || !fs.existsSync(filePath)) return {present:false,rows:[]};
  const lines=fs.readFileSync(filePath,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  if(!lines.length) return {present:true,rows:[]};
  const header=lines[0].split('\t').map(h=>h.trim().toLowerCase());
  const hasHeader=header.includes('metric') || header.includes('status') || header.includes('delta');
  const start=hasHeader ? 1 : 0;
  const rows=[];
  for(let i=start;i<lines.length;i++){
    const cols=lines[i].split('\t');
    const get=(name,idx)=>{
      const pos=hasHeader ? header.indexOf(name) : idx;
      return pos>=0 && pos<cols.length ? cols[pos].trim() : '';
    };
    const metricRaw=get('metric',2);
    const deltaRaw=get('delta',3);
    const status=(get('status',4)||'unknown').toLowerCase();
    const metric=metricRaw!=='' && Number.isFinite(Number(metricRaw)) ? Number(metricRaw) : null;
    const delta=deltaRaw!=='' && Number.isFinite(Number(deltaRaw)) ? Number(deltaRaw) : null;
    rows.push({
      timestamp:get('timestamp',0),
      commit:get('commit',1),
      metric,
      delta,
      status,
      note:get('note',5)
    });
  }
  return {present:true,rows};
}

function analyze(worktree,{base,resultsPath,oracles,noiseFloor,direction,priorStallDreams}){
  const changedRes=git(worktree,['diff','--name-only',`${base}..HEAD`]);
  const unstagedRes=git(worktree,['diff','--name-only']);
  const stagedRes=git(worktree,['diff','--cached','--name-only']);
  const untrackedRes=git(worktree,['ls-files','--others','--exclude-standard']);
  const logRes=git(worktree,['log',`${base}..HEAD`,'--format=%H\t%ct\t%s']);

  const changedFiles=new Set();
  for(const res of [changedRes,unstagedRes,stagedRes,untrackedRes]){
    if(res.ok && res.stdout){
      for(const line of res.stdout.split(/\r?\n/)) if(line.trim()) changedFiles.add(line.trim().replaceAll('\\','/'));
    }
  }

  const normalizedOracles=oracles.map(o=>o.replaceAll('\\','/').replace(/^\.\//,'').replace(/\/$/,''));
  const tamperedOracles=[];
  for(const o of normalizedOracles){
    for(const f of changedFiles){
      if(f===o || f.startsWith(o+'/')) tamperedOracles.push(f);
    }
  }

  const commits=logRes.ok && logRes.stdout
    ? logRes.stdout.split(/\r?\n/).filter(Boolean).map(line=>{
        const [hash,ts,subject]=line.split('\t');
        return {hash,timestamp:Number(ts)||0,subject:subject||''};
      })
    : [];

  const parsed=parseResultsTsv(resultsPath);
  const rows=parsed.rows;
  let keptCount=0;
  let revertCount=0;
  let consecutiveNoGain=0;
  let smallWinStreak=0;
  let baseline=null;
  let best=null;

  const isBetter=(val,ref)=>direction==='lower' ? val < ref - noiseFloor : val > ref + noiseFloor;
  const gainMag=(val,ref)=>direction==='lower' ? ref - val : val - ref;

  for(const row of rows){
    if(row.status==='baseline' && row.metric!==null){
      baseline=row.metric;
      best=row.metric;
      continue;
    }
    if(row.status==='revert' || row.status==='reverted' || row.status==='fail' || row.status==='failed'){
      revertCount++;
      consecutiveNoGain++;
      smallWinStreak=0;
      continue;
    }
    if(row.status==='keep' || row.status==='kept' || row.status==='pass'){
      keptCount++;
      if(row.metric!==null){
        if(best===null){
          baseline=row.metric;
          best=row.metric;
          consecutiveNoGain=0;
        }else if(isBetter(row.metric,best)){
          const pct=Math.abs(best)>0 ? Math.abs(gainMag(row.metric,best)/best) : 1;
          best=row.metric;
          consecutiveNoGain=0;
          if(pct<0.05) smallWinStreak++;
          else smallWinStreak=0;
        }else{
          consecutiveNoGain++;
          smallWinStreak=0;
        }
      }else if(row.delta!==null){
        const effective=direction==='lower' ? -row.delta : row.delta;
        if(effective>noiseFloor){
          consecutiveNoGain=0;
          if(Math.abs(effective)<noiseFloor*2 && noiseFloor>0) smallWinStreak++;
        }else{
          consecutiveNoGain++;
        }
      }
    }
  }

  let recommendedAction='KEEP_PUSHING';
  let reason='Progress is active above the noise floor.';
  if(tamperedOracles.length>0){
    recommendedAction='HALT_ORACLE_TAMPERED';
    reason=`Locked read-only oracle path(s) modified: ${tamperedOracles.join(', ')}`;
  }else if(priorStallDreams>=1 && consecutiveNoGain>=3){
    recommendedAction='STOP_AND_SHIP';
    reason=`Two consecutive dream windows with ${consecutiveNoGain} non-improving entries; diminishing returns reached.`;
  }else if(consecutiveNoGain>=3 || (rows.length>=4 && revertCount/rows.length>=0.6)){
    recommendedAction='PIVOT_OR_PRUNE';
    reason=`${consecutiveNoGain} consecutive non-improving entries (${revertCount}/${rows.length} reverted/failed); direction or exhaustive suite is burning compute.`;
  }else if(smallWinStreak>=3){
    recommendedAction='ESCALATE_ASPIRATION';
    reason=`${smallWinStreak} consecutive sub-5% micro-wins detected; worker may be settling into a local minimum.`;
  }

  return {
    ok:tamperedOracles.length===0,
    worktree,
    base,
    commitCount:commits.length,
    latestCommit:commits[0]??null,
    oracleTampered:tamperedOracles.length>0,
    tamperedOracles,
    resultsPresent:parsed.present,
    totalRuns:rows.length,
    keptCount,
    revertCount,
    consecutiveNoGain,
    smallWinStreak,
    baseline,
    best,
    noiseFloor,
    direction,
    recommendedAction,
    reason
  };
}

try{
  const {positionals,values}=parseArgs({
    allowPositionals:true,
    options:{
      base:{type:'string',default:'HEAD~1'},
      results:{type:'string'},
      oracle:{type:'string',multiple:true,default:[]},
      'noise-floor':{type:'string',default:'0'},
      direction:{type:'string',default:'higher'},
      'prior-stall-dreams':{type:'string',default:'0'}
    }
  });
  const [worktree=process.cwd()]=positionals;
  if(!fs.statSync(worktree).isDirectory()) throw new Error(`Expected worktree directory: ${worktree}`);
  const direction=values.direction.toLowerCase();
  if(direction!=='higher' && direction!=='lower') throw new Error('--direction must be higher or lower');
  const noiseFloor=Number(values['noise-floor']);
  const priorStallDreams=Number(values['prior-stall-dreams']);
  if(!Number.isFinite(noiseFloor) || noiseFloor<0) throw new Error('--noise-floor must be a non-negative number');
  if(!Number.isSafeInteger(priorStallDreams) || priorStallDreams<0) throw new Error('--prior-stall-dreams must be a non-negative integer');

  const resultsPath=values.results ? path.resolve(worktree,values.results) : path.join(worktree,'results.tsv');
  const report=analyze(worktree,{
    base:values.base,
    resultsPath,
    oracles:values.oracle,
    noiseFloor,
    direction,
    priorStallDreams
  });
  console.log(JSON.stringify(report,null,2));
  if(report.oracleTampered) process.exitCode=2;
}catch(error){
  console.log(JSON.stringify({ok:false,errors:[error.message]}));
  process.exitCode=2;
}
