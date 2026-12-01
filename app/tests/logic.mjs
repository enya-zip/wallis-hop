import assert from 'node:assert/strict';
import {setup,validateAction,applyAction,isGameOver,viewFor} from '../src/logic.js';
let s=setup(['p']);
const jump=(state,charge,p='p')=>({type:'jump',charge,revision:state.revision});
assert.equal(validateAction(s,'intruder',jump(s,.5)).ok,false);
for(const c of [-1,1.1,NaN,Infinity,'0.5',null])assert.equal(validateAction(s,'p',jump(s,c)).ok,false);
assert.equal(validateAction(s,'p',{type:'jump',charge:.5,revision:99}).ok,false);
const original=JSON.stringify(s),a=jump(s,(s.target.gap-80)/240);
s=applyAction(s,'p',a);
assert.equal(s.hops,1);assert.equal(s.score,150);assert.equal(original,JSON.stringify(setup(['p'])));
assert.equal(validateAction(s,'p',a).ok,false);
assert.equal(viewFor(s,'intruder').canPlay,false);
for(let i=1;i<5;i++)s=applyAction(s,'p',jump(s,(s.target.gap-80)/240));
assert.equal(s.boost,true);s=applyAction(s,'p',jump(s,0));
assert.equal(s.last.hit,true);assert.equal(s.last.rocket,true);assert.equal(s.target.world,1);
let all=setup(['p']);
for(let i=0;i<500;i++){
 const c=(all.target.gap-80)/240;
 assert.ok(c>=0&&c<=1);assert.ok(all.target.gap+all.target.width/2<355);
 const before=JSON.stringify(all);
 const next=applyAction(all,'p',jump(all,c));
 assert.equal(JSON.stringify(all),before);assert.equal(next.last.hit,true);
 all=next;
}
let fail=setup(['p']);
for(let i=0;i<3;i++)fail=applyAction(fail,'p',jump(fail,0));
assert.equal(isGameOver(fail).over,true);assert.equal(validateAction(fail,'p',jump(fail,.5)).ok,false);
console.log('PASS: validation, immutable state, replay prevention, scoring, boost, progression, 500 reachable platforms, game-over');
