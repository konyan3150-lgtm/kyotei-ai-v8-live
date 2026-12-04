(function(){
  const PREFIX='kyotei_v8_dev_result_';
  const MODES=['hit','balance','return'];
  const LABELS={hit:'的中重視',balance:'バランス',return:'回収重視'};
  const LEVELS={buy:'購入推奨',caution:'注意',skip:'見送り',none:'判定なし'};
  const pct=v=>(Number(v||0)*100).toFixed(1)+'%';

  function assessBase(r,rows,mode){
    if(!Array.isArray(rows)||rows.length<6||rows.some(x=>!Array.isArray(x.p)))return{level:'none',score:0,reasons:['V8計算データが不足しています']};
    let details=[];try{details=v8ScoreDetails(r,rows,exhibitionScores(r))||[]}catch(e){}
    const coverage=details.length?Math.round(details.reduce((s,x)=>s+Number(x.coverage||0),0)/details.length):0;
    const ranked=rows.map(x=>Number(x.p?.[0]||0)).sort((a,b)=>b-a),top=ranked[0]||0,gap=top-(ranked[1]||0);
    const picks=makeBets(rows,6,mode),hole=Number(picks[0]?.hole||0);
    let level='skip',score=0;
    if(mode==='hit'){
      score=Math.round(Math.min(100,top*58+gap*85+coverage*.32));
      if(coverage>=82&&top>=.62&&gap>=.25)level='buy';
      else if(coverage>=70&&top>=.48&&gap>=.14)level='caution';
    }else if(mode==='balance'){
      score=Math.round(Math.min(100,top*52+gap*72+coverage*.36));
      if(coverage>=80&&top>=.55&&gap>=.18)level='buy';
      else if(coverage>=68&&top>=.42&&gap>=.10)level='caution';
    }else{
      score=Math.round(Math.min(100,hole*80+top*34+coverage*.45));
      if(coverage>=80&&top>=.38&&hole>=.22)level='buy';
      else if(coverage>=68&&top>=.30&&hole>=.14)level='caution';
    }
    if(coverage<65)level='skip';
    const reasons=[`1着最上位 ${pct(top)}・2位との差 ${pct(gap)}`,`情報充足度 ${coverage}%`];
    if(mode==='return')reasons.push(`V8穴度 ${(hole*100).toFixed(0)}%`);
    if(coverage<80)reasons.push('不足データがあるため厳選判定を抑えています');
    return{level,score,coverage,top,gap,hole,reasons,created_at:new Date().toISOString()}
  }

  function assess(r,rows,mode){
    const base=assessBase(r,rows,mode),reasons=[...(base.reasons||[])];let level=base.level;
    if(typeof valueAssessmentForMode==='function'){
      const value=valueAssessmentForMode(mode,rows);
      if(value.available){
        if(!value.picks.length){level='skip';reasons.push(`期待値EV ${value.threshold.toFixed(2)}以上なし`)}
        else reasons.push(`期待値買い目 ${value.picks.length}点・最高EV ${Math.max(...value.picks.map(x=>x.ev)).toFixed(2)}`)
      }else{
        level='none';
        reasons.push('3連単オッズ未取得のため購入推奨を保留')
      }
    }
    return{...base,level,reasons,created_at:new Date().toISOString()}
  }

  function allAssessments(r,rows){return Object.fromEntries(MODES.map(m=>[m,assess(r,rows,m)]))}
  function allBaseAssessments(r,rows){return Object.fromEntries(MODES.map(m=>[m,assessBase(r,rows,m)]))}
  window.purchaseRecommendationsForRace=function(r,rows){return{value:allAssessments(r,rows),base:allBaseAssessments(r,rows)}};
  function openForSaving(r){if(hasOfficialResult(r)||typeof isRaceCancelled==='function'&&isRaceCancelled(r,D?.programs?.stadiums?.[sid]?.races))return false;const close=typeof raceCloseMs==='function'?raceCloseMs(r):NaN;return !Number.isFinite(close)||close>Date.now()}
  function saveAssessments(r,rows,recs,baseRecs){
    if(!openForSaving(r))return false;
    const key=resultStoreKey();let rec;try{rec=JSON.parse(localStorage.getItem(key)||'null')}catch(e){return false}
    if(!rec||rec.settled||rec.source==='server')return false;
    // Persist the purchase decision against the same odds snapshot as the saved EV picks.
    const oddsAt=rec.odds_snapshot_at||null;
    recs=Object.fromEntries(Object.entries(recs||{}).map(([mode,x])=>[mode,{...x,odds_snapshot_at:oddsAt}]));
    rec.recommendations=recs;rec.recommendation_version=3;
    rec.base_recommendations=baseRecs;rec.base_recommendation_version=1;
    try{localStorage.setItem(key,JSON.stringify(rec));return true}catch(e){return false}
  }

  function savedDecision(){
    const key=resultStoreKey(),server=window.v8GetServerPrediction?.(key);
    if(server)return server;
    let local=null;try{local=JSON.parse(localStorage.getItem(key)||'null')}catch(e){}
    return local||server||null
  }
  function storedAssessments(){return window.v8SavedValueRecommendations(savedDecision())}
  function storedBaseAssessments(){return savedDecision()?.base_recommendations||null}
  function recommendedStats(mode,isBase=false){
    if(window.__v8HistoryStatus&&window.__v8HistoryStatus!=='ready')return null;
    let races=0,hits=0,invest=0,payout=0;
    const records=window.v8GetSavedPredictions?.()||(()=>{const out={};try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith(PREFIX))try{out[key]=JSON.parse(localStorage.getItem(key)||'null')}catch(e){}}}catch(e){}return out})();
    for(const rec of Object.values(records)){
      if(rec?.source!=='server')continue;
      const recommendation=isBase?rec?.base_recommendations?.[mode]:rec?.recommendations?.[mode];
      if(recommendation?.level!=='buy')continue;
      const data=isBase?rec?.modes?.[mode]:rec?.value_modes?.[mode];if(!data?.settled||data.skipped||!Number(data.stake))continue;
      races++;if(data.hit)hits++;invest+=Number(data.stake||0);payout+=Number(data.payout||0)
    }
    return{races,hits,hitRate:races?hits/races*100:0,roi:invest?payout/invest*100:0}
  }

  function ensureBox(){
    let box=document.getElementById('recommendationBox');if(box)return box;
    const bets=document.getElementById('bets');if(!bets)return null;
    box=document.createElement('div');box.id='recommendationBox';box.className='recommendation-box';bets.insertAdjacentElement('beforebegin',box);return box
  }
  function ensureBaseBox(){
    let box=document.getElementById('baseRecommendationBox');if(box)return box;
    const bets=document.getElementById('baseBets');if(!bets)return null;
    box=document.createElement('div');box.id='baseRecommendationBox';box.className='recommendation-box';bets.insertAdjacentElement('beforebegin',box);return box
  }
  function updateModeButtons(selector, recommendations) {
    for (const button of document.querySelectorAll(selector + ' button[data-mode]')) {
      const decision = recommendations?.[button.dataset.mode]?.level;
      const level = Object.hasOwn(LEVELS, decision) ? decision : 'none';
      let badge = button.querySelector('.mode-decision');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'mode-decision';
        button.append(badge);
      }
      button.dataset.decision = level;
      badge.textContent = LEVELS[level];
    }
  }

  function clearModeDecisions() {
    updateModeButtons('.value-modes');
    updateModeButtons('.base-modes');
  }

  function boxHtml(title,recs,currentMode,stats){
    let current=recs[currentMode]||recs.hit;
    const score=Number(current?.score),hasScore=current?.level!=='none'&&current?.score!=null&&Number.isFinite(score)&&score>0;
    const reasons=current?.reasons?.length?current.reasons:
      current?.level==='none'?['締切前の判定記録がありません']:
      ['締切前の購入判断は保存済みです。判定指数の詳細は保存されていません'];
    const chips=MODES.map(m=>`<div class="recommend-chip ${m===currentMode?'active':''} ${recs[m]?.level||'none'}"><span>${LABELS[m]}</span><b>${LEVELS[recs[m]?.level]||'判定なし'}</b></div>`).join('');
    const statText=!stats?'全期間の推奨成績は、結果・成績欄を開くと取得します。':stats.races?`購入推奨のみ：${stats.races}R・的中率 ${stats.hitRate.toFixed(1)}%・回収率 ${stats.roi.toFixed(1)}%`:'購入推奨の確定実績は、これから蓄積されます';
    return `<div class="recommend-title"><span>${title}</span><strong class="${current.level}">${LEVELS[current.level]||'判定なし'}</strong></div><div class="recommend-chips">${chips}</div><div class="recommend-score">判定指数 <b>${hasScore?Math.round(score):'--'}</b>${hasScore?'/100':''}</div><ul>${reasons.map(x=>`<li>${String(x)}</li>`).join('')}</ul><div class="recommend-stats">${statText}</div>`
  }
  function renderRecommendation(r,rows){
    const box=ensureBox();if(!box)return;
    const cancelled=typeof isRaceCancelled==='function'&&isRaceCancelled(r,D?.programs?.stadiums?.[sid]?.races),cancelledRecs=()=>Object.fromEntries(MODES.map(m=>[m,{level:'none',score:0,reasons:['開催中止のため購入対象外です']} ]));
    let recs=allAssessments(r,rows),isOpen=openForSaving(r),saved=storedAssessments();
    if(cancelled)recs=cancelledRecs();else if(savedDecision()?.source==='server'||!isOpen){if(saved)recs=saved;else recs=Object.fromEntries(MODES.map(m=>[m,{level:'none',score:0,reasons:['締切前の判定記録がありません']}]))}
    box.innerHTML=boxHtml('V8 購入判断（期待値対応）',recs,valuePredictionMode,recommendedStats(valuePredictionMode))
    const baseBox=ensureBaseBox();if(!baseBox)return;
    let baseRecs=allBaseAssessments(r,rows),savedBase=storedBaseAssessments();
    if(cancelled)baseRecs=cancelledRecs();else if(!isOpen){if(savedBase)baseRecs=savedBase;else baseRecs=Object.fromEntries(MODES.map(m=>[m,{level:'none',score:0,reasons:['締切前の判定記録がありません']}]))}
    baseBox.innerHTML=boxHtml('V8 購入判断',baseRecs,basePredictionMode,recommendedStats(basePredictionMode,true));
    updateModeButtons('.value-modes', recs);
    updateModeButtons('.base-modes', baseRecs);
  }

  const baseSave=savePredictionSnapshot;
  savePredictionSnapshot=function(r,rows){const result=baseSave(r,rows);if(openForSaving(r)&&models.length===3&&rows?.length===6)saveAssessments(r,rows,allAssessments(r,rows),allBaseAssessments(r,rows));return result};
  clearModeDecisions();
  const clearDisplay = clearRaceDisplay;
  clearRaceDisplay = function() {
    clearModeDecisions();
    return clearDisplay();
  };

  const baseRace = race;
  race = function(r) {
    baseRace(r);
    try {
      renderRecommendation(r, predictionRowsForRace(r));
    } catch (e) {
      clearModeDecisions();
      const box = ensureBox();
      if (box) box.textContent = '購入判断を計算できません';
    }
  };
})();
