import {bind,inside,read} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {memberName} from "./record-fields";
import {arms,shape,type Notes} from "./rejection-patterns";
import {need} from "./traversal-model";
import type {Patterns} from "./type-patterns";

// Each alternative covers an entire variant or splits only the final
// Mutability field. A repeated discriminant is legal only in the latter
// case and both arms must be adjacent to preserve the original order.
export function mappingArms(block:Row,kinds:Patterns,name:string,flags:ReadonlyMap<string,string>,notes:Notes){
  const covered=new Set<string>(),lines:string[]=[];
  let open:string|undefined;
  const seen=new Set<string>();
  let diagnosis=false;
  for(const {pattern,expr} of arms(block)){
    const tags:string[]=[];
    let guard="";
    for(const branch of parts(pattern,"|")){
      const {name,names,slots}=shape(branch,kinds);
      const last=names.at(-1);
      const test=last==="Mut"||last==="Not"?last:"";
      need(names.every((n,i)=>n==="_"+i||(n===test&&slots[i]==="mut"&&i===slots.length-1)),"unexpected bound payload");
      need(!tags.includes(name)&&(!tags.length||guard===test),"incompatible or pattern");
      tags.push(name);guard=test;
    }
    const key=tags.join("|");
    if(open)need(key===open&&guard&&!seen.has(guard),"overlapping flag branches");
    else{
      const cases=tags.map(tag=>{
        need(!covered.has(tag),"repeated flag branch");
        covered.add(tag);
        return "case ty."+tag+":";
      });
      lines.push(notes(12,"ty","::",tags[0])+"            "+cases.join(""));
      if(guard){
        lines.push("                switch(k.mutbl){");
        open=key;
      }
    }
    if(guard){
      lines.push("                    case "+guard+":");
      seen.add(guard);
    }
    const body=expr[0]==="{"?inside(expr):expr;
    const msg=bind(body,`tcx.dcx().span_err(rustc_span::DUMMY_SP,format!(@@message));
      ${name}::empty()`);
    if(msg){
      const pattern=stringToken(msg.message[0]);
      need(!guard&&pattern&&/^[^{}]*\{ty:\?\}[^{}]*$/.test(pattern),"single type diagnostic");
      diagnosis=true;
      lines.push("                tcx.dcx().span_err(DUMMY_SP,format("+JSON.stringify(pattern.replace("{ty:?}","{:?}"))+",ty_))",
        "                return "+name+".empty()");
    }else if(bind(body,"unimplemented!()")){
      lines.push("                return unimplemented()");
    }else{
      const rhs=parts(body,"|").map(v=>{
        const k=read(v,name+"::@flag").flag[0];
        need(flags.has(k),"unknown mapping flag "+k);
        return name+"."+memberName(k);
      });
      need(rhs.length,"empty flag union");
      lines.push(" ".repeat(guard?24:16)+"return "+(rhs.length===1?rhs[0]:rhs.map(x=>"u64("+x+")").join("|")));
    }
    if(seen.size===2){
      lines.push("                }");
      seen.clear();open=undefined;
    }
  }
  need(!open&&covered.size===kinds.size&&diagnosis,"non-exhaustive mapping");
  return lines.join("\n");
}
