// Keep Debug's record arms and specialize StableHash's positional arms.
// Two closures under every identically named property merge in Native.
import {bind,inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import {need} from "./traversal-model";

export type Fields=Map<string,Row>;
function exhaustive(body:Row,fields:Fields){
  const seen=new Set<string>();
  const rows=arms(inside(body)).map(({patterns,body})=>{
    const lhs=patterns[0],name=lhs[0],types=fields.get(name);
    need(patterns.length===1&&types&&!seen.has(name),"unique tuple case");
    seen.add(name);
    const args=types.length?parts(inside(lhs.slice(1),"(")).map(p=>{
      need(p.length===1,"single binding");return p[0];
    }):[];
    need(types.length===args.length&&(types.length||lhs.length===1),"matching tuple arity");
    return {name,types,args,body};
  });
  need(fields.size===seen.size,"exhaustive tuple cases");
  return rows;
}
function literal(row:Row){
  need(row.length===1,"string token");
  const s=stringToken(row[0]);
  need(s!==undefined,"format literal");
  return s;
}
export function renderDebug(body:Row,fields:Fields,f:string,idx:string,debug:string){
  const out:Row=[];
  const order:Row=[];
  const args={f:[f]};
  for(const arm of exhaustive(body,fields)){
    const {name,types,args:bindings,body}=arm;
    order.push(name);
    const head="        "+name+":("+bindings.join(", ")+")=>",x=bindings[0];
    distinct([...bindings.filter(v=>v!=="_"),f,"write","debug_bound_var","self","result"]);
    const direct=bind(body,"@f.write_str(@@s)",args);
    if(direct){
      need(bindings.every(v=>v==="_"),"constant label");
      out.push(head+f+".write_str("+JSON.stringify(literal(direct.s))+"),");
    }else if(types.length===2){
      need(types[0]==="BoundVarIndexKind"&&types[1].startsWith("BoundRegion<"),"bound debug argument");
      const m=read(body,"write!(@f,@@s)?;crate::debug_bound_var(@f,*@a,@b)",{...args,a:[x],b:[bindings[1]]});
      const prefix=literal(m.s);
      need(prefix&&!/[{}]/.test(prefix),"literal debug prefix");
      out.push(head+"{","            const result="+f+".write_str("+JSON.stringify(prefix)+");",
        "            if(!result.ok)return result;","            return debug_bound_var("+f+","+bindings.join(", ")+");","        },");
    }else{
      const m=read(body,"write!(@f,@@s)",args),text=literal(m.s),token="{"+x+":?}";
      need(types.length===1&&x!=="_"&&!types[0].endsWith('["ErrorGuaranteed"]')&&text.includes(token)&&
        !/[{}]/.test(text.replace(token,"")),"debug capture");
      const format=types[0]===idx?text.replace(token,()=>debug):text;
      out.push(head+"write("+f+","+JSON.stringify(format)+","+x+"),");
    }
  }
  return {out,order};
}
export function renderStable(inputBody:Row,fields:Fields,idx:string,debug:string,variantsRow:Row,tag:string,h:string,w:string){
  const tags=variants(inside(variantsRow));
  need(tags.size>0&&tags.size<=256&&!variantsRow.includes("#"),"u8 discriminants");
  const table:Row=[],order:Row=[];
  for(const [name,v] of tags){
    need(!v.tuple&&!v.fields&&name!=="__proto__","unit discriminant");
    table.push(typeName(name)+":new U8("+table.length+")");
  }
  const out=["    const "+tag+"={"+table.join(", ")+"};","    matchHash(self,"];
  const input="("+h+", "+w+")";
  for(const {name,args,types,body} of exhaustive(inputBody,fields)){
    distinct([name,...args.filter(a=>a!=="_"),h,w,tag,"Error","self"]);
    order.push(name);
    const head="        function "+name+"("+args.join(", ")+"){";
    const panic=bind(body,"panic!(@@s)");
    if(panic){
      need(types.length===1&&args[0]==="_"&&types[0]===idx,"variable panic");
      const msg=literal(panic.s);
      need(msg.endsWith("{self:?}")&&!/[{}]/.test(msg.slice(0,-8))&&debug.endsWith("{}"),"debug panic capture");
      out.push(head+"throw Error("+JSON.stringify(msg.slice(0,-8)+debug.slice(0,-2))+"+_)},");
      continue;
    }
    const active=args.filter(a=>a!=="_");
    need(args.every((a,i)=>a==="_"||types[i]!==idx&&!types[i].endsWith('["ErrorGuaranteed"]')),"hashable field");
    const call=tag+"::@disc.stable_hash"+input;
    const m=read(body,call+(active.length?";"+active.map(a=>a+".stable_hash"+input+";").join(""):""));
    const value=m.disc[0];
    need(tags.has(value),"declared discriminant");
    const run=tag+"."+value+".stable_hash"+input;
    if(!active.length)out.push(head+"return "+run+"},");
    else out.push(head,"            "+run+";",...active.map(a=>"            "+a+".stable_hash"+input+";"),"        },");
  }
  out.push("    );");
  return {out,order};
}

export function variantTables(name:string,param:string,fields:Fields,display:Row,hash:Row){
  const target="source."+name+"<"+param+">",bound=param+" extends Interner",arms="Arms<"+target+", R>";
  const result=["export const "+name+"=class<"+bound+">{"];
  for(const [id,params] of fields){
    const args=params.map((t,i)=>"a"+i+": "+t),slots=params.map((_,i)=>"a"+i);
    result.push("    "+id+"("+args.join(", ")+"): "+target+'{return {tag:"'+id+'",'+id+":["+slots.join(",")+"]}}");
  }
  result.push("}");
  for(const [i,order] of [display,hash].entries()){
    const signature=i?order.map(k=>k+":"+arms+'["'+k+'"]').join(", "):"arms:"+arms;
    result.push("export function match"+(i?"Hash":"")+"<"+bound+", R>(self:"+target+", "+signature+"):R{");
    for(const key of order){
      const args=fields.get(key)!.map((_,j)=>"self."+key+"["+j+"]");
      result.push('    if(self.tag==="'+key+'")return '+(i?"":"arms.")+key+"("+args.join(",")+")");
    }
    result.push('    throw TypeError("invalid enum variant")',"}");
  }
  return result.join("\n");
}
