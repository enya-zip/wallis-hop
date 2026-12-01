import { SELF } from "cloudflare:test";
import { expect, it } from "vitest";
async function open(name:string,playerId:string){
 const res=await SELF.fetch("https://game.test/ws/"+name,{headers:{Upgrade:"websocket"}});
 expect(res.status).toBe(101);
 const ws=res.webSocket!;
 ws.accept();
 const frames:any[]=[];
 ws.addEventListener("message",(e:MessageEvent)=>{try{frames.push(JSON.parse(String(e.data)))}catch{}});
 ws.send(JSON.stringify({type:"join",playerId}));
 async function wait(pred:(v:any)=>boolean){
  for(let i=0;i<100;i++){const hit=frames.find(pred);if(hit)return hit;await scheduler.wait(10)}
  throw new Error("Frame timeout");
 }
 return {ws,frames,wait};
}
it("starts solo, validates jumps and persists scoring",async()=>{
 const r=await open("solo-"+crypto.randomUUID(),"p");
 const initial=await r.wait(v=>v.type==="state"&&v.status==="playing");
 expect(initial.view.lives).toBe(3);
 const charge=(initial.view.target.gap-80)/240;
 r.ws.send(JSON.stringify({type:"action",action:{type:"jump",charge,revision:0}}));
 const next=await r.wait(v=>v.view?.revision===1);
 expect(next.view.score).toBe(150);
 expect(next.view.hops).toBe(1);
 r.ws.send(JSON.stringify({type:"action",action:{type:"jump",charge,revision:0}}));
 const err=await r.wait(v=>v.type==="error");
 expect(err.error).toBe("stale action");
 r.ws.close();
});
it("keeps rooms separate and blocks spectators",async()=>{
 const name="private-"+crypto.randomUUID();
 const a=await open(name,"a");
 await a.wait(v=>v.status==="playing");
 const b=await open(name,"b");
 const bs=await b.wait(v=>v.type==="state");
 expect(bs.view.canPlay).toBe(false);
 b.ws.send(JSON.stringify({type:"action",action:{type:"jump",charge:.4,revision:0}}));
 expect((await b.wait(v=>v.type==="error")).error).toContain("spectators");
 const c=await open("other-"+crypto.randomUUID(),"c");
 expect((await c.wait(v=>v.type==="state")).view.score).toBe(0);
 a.ws.close();b.ws.close();c.ws.close();
});
