import {DecorateDiagCompat,LintBuffer} from "../output/rustc_errors/src/decorate_diag";
import type {DiagCtxtHandle,Level,Lint,NodeId} from "../output/rustc_errors/src/decorate_diag.imports";
import {fmt,type DelayedLints} from "../output/rustc_hir/src/lints";
import {Diag} from "../output/rustc_errors/src/diagnostic.state";
import {MultiSpan} from "../output/rustc_errors/src/diagnostic.state_api";
import {Location} from "../src/host-api";
import {Ok,Err} from "../src/compat";

const at=Location.caller("路徑🦀.rs",3,9);
const dcx={} as DiagCtxtHandle<unknown>,level={} as Level;
const span=MultiSpan.new(),lint={} as Lint,other={} as Lint;
const session={text:"參數🌈"};
const a=5 as NodeId,b=3 as NodeId,c=9 as NodeId;
const buffer=new LintBuffer();
class Message {
  into_diag<T>(cx:DiagCtxtHandle<T>,level:Level){
    return Diag.new(cx,level,"診斷🦀",at);
  }
  into(){return DecorateDiagCompat.from(this);}
}
class Source{
  into(){return span;}
}
const src=new Source();
buffer.buffer_lint(lint,a,src,new Message());
function message(text:string){return <T>(cx:DiagCtxtHandle<T>,l:Level)=>Diag.new(cx,l,text,at);}
buffer.dyn_buffer_lint(other,b,src,message("第二"));
buffer.dyn_buffer_lint_any(lint,c,src,(cx,l,s)=>{
  if(s!==session)throw Error("missing session");
  return Diag.new(cx,l,session.text,at);
});
buffer.dyn_buffer_lint(other,a,src,message("同節點"));
const first=buffer.take(a);
if(first.length!==2||first[0].lint_id.lint!==lint||first[1].lint_id.lint!==other||first[0].span!==span)throw Error("entry order");
console.log(buffer.map.keys().join(","),buffer.take(a).length);
const delayed:DelayedLints=[];
for(const row of [...first,...buffer.take(c),...buffer.take(b)]){
  delayed.push({lint_id:row.lint_id,id:{owner:{def_id:{local_def_index:3}},local_id:row.node_id},span:row.span!,callback:row.diagnostic.callback});
}
if(buffer.map.keys().length)throw Error("incorrect swap");
for(const row of delayed){
  const d=row.callback(dcx,level,session);
  if(d.dcx!==dcx||d.diag!.level!==level)throw Error("context");
  console.log(d.diag!.messages[0][0]);
}
let consumed=false;
try{delayed[0].callback(dcx,level,session);}catch{consumed=true;}
if(!consumed)throw Error("FnOnce reused");
class Writer{
  constructor(readonly fail:boolean){}
  debug_struct(name:string){console.log(name);return this;}
  field(key:string,value:unknown){
    const r=delayed[0];
    if(value!==(key==="lint_id"?r.lint_id:key==="id"?r.id:r.span))throw Error("field");
    console.log(key);return this;
  }
  finish(){return this.fail?Err(new Error("fmt")):Ok(undefined);}
}
if(!first[0].diagnostic.fmt(new Writer(false)).ok||fmt(delayed[0],new Writer(true)).ok)throw Error("fmt result");
