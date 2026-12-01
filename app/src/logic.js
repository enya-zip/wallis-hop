export const meta={game:"WALLIS HOP!",minPlayers:1,maxPlayers:1};
function platform(n){
 const stage=Math.floor(n/6);
 const gap=n===0?174:150+((n*53+n*n*7)%139);
 const width=Math.max(57,106-Math.min(n,20)*2.2);
 const cow=n>7&&n%5===3;
 return {gap,width,cow,world:stage%3,stage};
}
export function setup(players){return {players:[...players],hops:0,score:0,lives:3,combo:0,boost:false,revision:0,target:platform(0),last:null};}
export function validateAction(s,p,a){
 if(!s||!s.players.includes(p))return {ok:false,error:"spectator"};
 if(s.lives<=0||s.hops>=36)return {ok:false,error:"game over"};
 if(!a||a.type!=="jump"||!Number.isFinite(a.charge)||a.charge<0||a.charge>1)return {ok:false,error:"invalid jump"};
 if(a.revision!==s.revision)return {ok:false,error:"stale action"};
 return {ok:true};
}
export function applyAction(s,p,a){
 if(!validateAction(s,p,a).ok)return s;
 const distance=s.boost?s.target.gap:80+a.charge*240;
 const delta=distance-s.target.gap;
 const left=-s.target.width/2-6,right=s.target.width/2+6-(s.target.cow?27:0);
 const hit=delta>=left&&delta<=right;
 const perfect=hit&&Math.abs(delta)<14;
 const combo=perfect?s.combo+1:0;
 const hops=s.hops+(hit?1:0);
 const earned=hit&&(hops%12===0)&&s.lives<3;
 const lives=hit?Math.min(3,s.lives+(earned?1:0)):s.lives-1;
 const bonus=hit?(perfect?150:100)+(s.boost?200:0):0;
 const boosted=hit&&!s.boost&&combo>=5;
 return {...s,hops,lives,score:s.score+bonus,combo:boosted||s.boost?0:combo,boost:boosted,
 revision:s.revision+1,target:hit?platform(hops):s.target,
 last:{hit,perfect,distance,bonus,earned,rocket:s.boost,boosted,delta}};
}
export function isGameOver(s){return s.lives<=0||s.hops>=36?{over:true,winner:s.hops>=36?s.players[0]:null,score:s.score}:{over:false};}
export function viewFor(s,p){return {...s,canPlay:s.players.includes(p)&&s.lives>0&&s.hops<36};}
