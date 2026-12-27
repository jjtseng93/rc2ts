import type {Row} from "./item-syntax";
import {Body} from "./linked-body";
import {Expressions,signature} from "./linked-expr";
import {bindings,direct,fieldName,instance,parseModel,read,show,type RecordType} from "./linked-model";
import {linkedSpecifier} from "./linked-schema";
import {indent} from "./record-code";
import type {RecordScope} from "./record-index";
import type {ResolveUse} from "./use";

export function linkedSource(tokens:Row,scope:RecordScope){
  const c=parseModel(tokens,scope),{items}=c;
  // Classes merge impl blocks that may appear much later than their
  // declarations. Keep each method's comments with that method.
  const notesAt=new Map<number,Row>();
  let pos=0;
  for(const token of tokens){
    if(!token.startsWith("//")){pos++;continue;}
    const row=notesAt.get(pos)??[];
    row.push(token);notesAt.set(pos,row);
  }
  function notes(end:number,from=0){
    const out:Row=[];
    for(const [at,rows] of notesAt)if(at>=from&&at<end){
      out.push(...rows);notesAt.delete(at);
    }
    return out;
  }
  const names=["Debug","DenseBitSet","Idx","Slice","IndexSlice","IndexVec","Vec","Slot","Ref","Option","None","Some","usize","bool",
    "debug","debug_assert","assert_eq","Iterator","Iter","into_iter","Stack","ArrayVec","ExactSizeIterator","put","get"];
  const out=[...notes(items[0].at),"import { "+names.join(", ")+" } from "+JSON.stringify(linkedSpecifier)+";",""];
  const emitted=new Set<string>();
  function declaration(m:RecordType){
    const prefix=m.pub?"export ":"",self=instance(m),vars=bindings(m,self),name=m.name+signature(m);
    const fields=[...m.fields].map(([k,f])=>fieldName(m,k)+": "+show(read(f.type,c,vars,true)));
    const data="{ "+fields.join(", ")+" }",plain=direct(m);
    if(!m.tuple&&!m.methods.size){out.push(prefix+"type "+name+" = "+data+";");return;}
    const base=m.item?" extends "+(m.exact?"ExactSizeIterator":"Iter")+"<"+show(read(m.item,c,vars))+">":m.index?" implements Idx":"";
    out.push(prefix+"class "+name+base+" {");
    if(m.tuple)out.push("    constructor(public readonly _0: "+(m.wide?"usize | bigint":"usize")+") {}");
    else if(plain)out.push("    constructor("+fields.map(f=>"readonly "+f).join(", ")+") {}");
    else if(m.item)out.push("    constructor(private self: "+data+") { super(); }");
    else out.push("    private constructor(private self: "+m.name+"Data"+show(self).slice(m.name.length)+") {}");
    for(const {fn,trait,at} of m.methods.values()){
      const end=at+fn.decl.row.length;
      out.push(indent(new Body(c,n=>notes(Math.min(n,end),at),fn,at,m).render(trait)));
      out.push(...notes(end,at).map(indent));
    }
    out.push("}");
  }
  for(const {kind,d,at} of items){
    const {row:r,start}=d,name=r[start+1];
    out.push(...notes(at+1));
    if(kind==="struct"){
      const m=c.types.get(name)!;
      if(m.tuple||!m.methods.size)declaration(m);
      else if(!direct(m)&&!m.item){
        const self=instance(m),vars=bindings(m,self);
        const fields=[...m.fields].map(([k,f])=>k+": "+show(read(f.type,c,vars,true)));
        out.push("type "+name+"Data"+show(self).slice(name.length)+" = { "+fields.join(", ")+" };");
      }
    }else if(kind==="const"){
      const t=c.constants.get(name)!,v=new Expressions(c).expr(r.slice(start+5,-1),new Map(),t);
      out.push((d.vis?"export ":"")+"const "+name+": "+show(t)+" = "+v.code+";");
    }else{
      for(const m of c.types.values())if(!m.tuple&&!emitted.has(m.name)&&[...m.methods.values()].some(f=>f.at>at&&f.at<at+r.length)){
        declaration(m);emitted.add(m.name);
      }
    }
    out.push(...notes(at+r.length));
    if(out.at(-1)!=="")out.push("");
  }
  return [...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
export function linkedModule(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("ensure_contains_elem")||!tokens.includes("ExactSizeIterator"))return;
  try{return linkedSource(tokens,resolver.recordIndex().scope);}catch(e){if(!(e instanceof SyntaxError))throw e;}
}
