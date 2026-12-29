import {inside,read} from "./choice-head";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

// Keep each slice arm and or-pattern in order. A trailing ".." permits
// additional elements. A leading "_" skips a slot without evaluating it.
function pattern(row:Row){
  const positions=parts(inside(row,"["));
  const fields=positions.map((p,i)=>{
    if(p[0]===".."){
      need(p.length===1&&i===positions.length-1,"trailing slice rest");
      return "ty.rest";
    }
    const alts=parts(p,"|").map(t=>{
      need(t.length===1&&/^(?:r#*)?"/.test(t[0]),"expected literal slice alternative");
      return JSON.stringify(t[0].startsWith("r")?t[0].slice(t[0].indexOf('"')+1,t[0].lastIndexOf('"')):decodeRustString(t[0].slice(1,-1)));
    });
    need(alts.length,"missing slice pattern");
    return alts.length===1?alts[0]:"["+alts.join(",")+"]";
  });
  return "is("+fields.join(",")+")";
}
export function sliceSelections(group:Row,notes:(level:number,...ts:string[])=>string){
  const arms=inside(group),out:string[]=[];
  let i=0;
  while(i<arms.length){
    const j=top(arms,"=>",i);
    need(j<arms.length,"slice arm");
    if(arms[i]==="_"){
      read(arms.slice(i),"_ => None,");
      out.push("        return None;");
      return out.join("\n");
    }
    const cond=parts(arms.slice(i,j),"|").map(pattern);
    out.push(notes(8,...arms.slice(i,i+2))+"        if("+cond.join("\n          || ")+")");
    const start=j+1;
    if(arms[start]==="{"){
      i=groupEnd(arms,start);
      const a=read(arms.slice(start,i),`{
        if let @@slot = args.as_slice() && let Some(ty) = ty.as_type() {
          Some(smallvec![ty])
        } else { None }
      }`);
      const slot=parts(inside(a.slot,"["));
      need(slot.length>=2&&slot.at(-1)?.join("")===".."&&slot.at(-2)?.join("")==="ty"&&
        slot.slice(0,-2).every(p=>p.join("")==="_"),"borrowed prefix pattern");
      out[out.length-1]+=`{
            let [${",".repeat(slot.length-2)}arg]=args.as_slice();
            let ty=arg?.as_type();
            if(ty)return Some(smallvec(ty));
            else return None;
        }`;
      if(arms[i]===",")i++;
    }else{
      i=top(arms,",",start)+1;
      read(arms.slice(start,i),"Some(smallvec![]),");
      out[out.length-1]+="return Some(smallvec());";
    }
  }
  throw SyntaxError("missing slice fallback");
}
