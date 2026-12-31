// Resolve a concrete call into an indexed impl when a lifetime occurring
// only in an associated bound must be inferred from the caller's trait.
import {bodyDeclaration,type FnItem,type ImplItem} from "./body-declarations";
import {metadataAttribute} from "./item-attributes";
import {sameProjectedType} from "./body-obligations";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {parameterId,show,type Term,type Variables} from "./body-values";
import type {RecordBinding,RecordScope} from "./record-index";
import type {ContextCatalog} from "./context-catalog";
import type {Operand} from "./context-expression";
import type {BodyBound,BodyType} from "./body-type";

const simple=(t:BodyType)=>t.kind==="path"&&!t.path.qualifier&&!t.path.call&&
  t.path.segments.length===1&&!t.path.args[0].length?t.path.segments[0]:undefined;
const plain=(v:BodyBound)=>v.kind==="trait"&&!v.negative&&!v.optional&&!v.constant&&!v.async&&
  !v.binders.length&&!v.path.call&&!v.path.qualifier&&v.path.args.slice(0,-1).every(a=>!a.length)?v.path:undefined;
export type ContextMethod={impl:ImplItem;fn:FnItem;on:Term;args:Term[];result:Term;vars:Variables;order:number};
function candidates(b:RecordBinding,key:string,executable:boolean){
  const scopes=new Set([b.owner,...b.owner.implScopes?.(b)??b.owner.implementations(b.name)]);
  const matches:{impl:ImplItem;fn:FnItem;order:number}[]=[];
  for(const source of scopes){
    const decls=[...source.source().implementations,...source.expandedImpls()];
    for(const [index,d] of decls.entries()){
      if(!d.row.some((t,i)=>t==="fn"&&d.row[i+1]===key))continue;
      const h=d.row.slice(0,d.row.indexOf("{",d.start));
      if(h.includes("for"))continue;
      const impl=bodyDeclaration(d,{signaturesOnly:true,member:()=>false});
      if(impl.kind!=="impl"||impl.trait||impl.self.kind!=="path"||impl.self.path.qualifier||
         !sameBinding(source.find(impl.self.path.segments),b))continue;
      ensure(source===b.owner&&index<source.source().implementations.length&&!impl.negative&&!impl.vis&&
        !impl.modifiers.length&&impl.attrs.every(a=>metadataAttribute(a))&&!impl.predicates.length,
        "unverified impl "+b.name+"::"+key);
      const selected=bodyDeclaration(d,{signaturesOnly:!executable,member:m=>
        m.row[m.start]==="fn"&&m.row[m.start+1]===key});
      ensure(selected.kind==="impl","invalid method block");
      for(const fn of selected.items){
        ensure(fn.kind==="fn"&&fn.name===key&&fn.row.at(-1)==="}"&&!fn.predicates.length&&
          !fn.variadic&&!fn.modifiers.length&&fn.attrs.every(a=>metadataAttribute(a))&&fn.args.every(a=>!a.attrs.length),
          "unverified contextual method "+key);
        matches.push({impl,fn,order:index});
      }
    }
  }
  const pick=matches[0];
  ensure(matches.length===1,"missing or ambiguous method "+b.name+"::"+key);
  return pick;
}
export function contextMethod(cat:ContextCatalog,b:RecordBinding,key:string,from:RecordScope,
                              args:Operand[],executable:boolean,expected?:Term):ContextMethod{
  const {fn,impl,order}=candidates(b,key,executable),owner=b.owner;
  ensure(from.accessible(owner,fn.vis)&&fn.args.length===args.length&&
    (executable?!fn.receiver&&fn.body:fn.receiver?.kind==="owned"&&!fn.receiver.type),
    "invalid receiver or visibility "+key);
  const vars:Variables=new Map(),declared=new Set<string>();
  for(const p of [...impl.params,...fn.params]){
    ensure(!p.attrs.length&&!declared.has(parameterId(p))&&
      (p.kind==="lifetime"&&!p.bounds.length||p.kind==="type"&&!p.default),"unsupported binder "+p.name);
    declared.add(parameterId(p));
  }
  function bind(name:string,t:Term){
    const old=vars.get(name);
    ensure(declared.has(name)&&(!old||sameProjectedType(old,t))&&name.startsWith("$")===!!t.region,
      "inconsistent context method binder "+name);
    vars.set(name,t);
  }
  for(const [i,a] of fn.args.entries()){
    const t=a.type,v=args[i],ref=t.kind==="reference";
    const k=simple(ref?t.target:t);
    if(!k||!declared.has(k))continue;
    ensure(!ref||!t.lifetime&&v.type===cat.self&&(!t.mutable||v.mutable),"invalid context method loan "+k);
    bind(k,v.type);
  }
  for(const p of fn.params){
    if(p.kind==="lifetime")continue;
    ensure(p.kind==="type","unsupported context binder");
    const path=p.bounds.length===1&&plain(p.bounds[0]);
    ensure(vars.get(p.name)===cat.self&&path&&sameBinding(owner.find(path.segments),cat.trait),
      "wrong method context "+p.name);
    const constraints=path.args.at(-1)!;
    ensure(constraints.length>=cat.def.params.length,"missing context lifetime "+key);
    const slots=new Set<string>();
    for(const [i,c] of constraints.entries()){
      if(i<cat.def.params.length){
        ensure(c.kind==="lifetime","expected lifetime in context bound");
        bind("$"+c.name,cat.vars.get(parameterId(cat.def.params[i]))!);
      }else{
        ensure(c.kind==="binding"&&!c.args.length&&!slots.has(c.name),"invalid associated binding "+key);
        const id=simple(c.type),value=cat.vars.get("Self::"+c.name);
        ensure(id&&value,"unverified associated type "+c.name);
        slots.add(c.name);
        bind(id,value);
      }
    }
  }
  for(const p of impl.params){
    if(p.kind==="lifetime")continue;
    ensure(p.kind==="type","unsupported impl binder");
    const value=vars.get(p.name);
    ensure(value,"unresolved context argument "+p.name);
    for(const bound of p.bounds){
      const path=plain(bound),trait=path&&!path.args.at(-1)!.length&&owner.find(path.segments);
      ensure(trait&&trait.kind==="trait"&&trait.owner.local,"unverified impl requirement "+p.name);
      const slots=cat.parents.flatMap(parent=>parent.def.items.flatMap(d=>{
        if(d.kind!=="type"||d.params.length||d.predicates.length||cat.vars.get("Self::"+d.name)!==value)return [];
        return d.bounds.some(a=>{
          const p=plain(a);
          return p&&!p.args.at(-1)!.length&&sameBinding(parent.trait.owner.find(p.segments),trait);
        })?[d]:[];
      }));
      ensure(slots.length===1,"missing associated requirement "+trait.name+" on "+show(value));
    }
  }
  ensure(vars.size===declared.size,"unverified context binders "+key);
  const on=cat.infer.resolve(impl.self,vars,owner);
  ensure(sameBinding(on.binding,b)&&(!expected||sameProjectedType(expected,on)),"invalid projected receiver "+b.name);
  vars.set("Self",on);
  const inputs=fn.args.map((a,i)=>{
    const v=args[i],type=a.type,ref=type.kind==="reference";
    const t=cat.infer.resolve(ref?type.target:type,vars,owner);
    ensure(sameProjectedType(t,v.type)&&(!ref||v.type===cat.self),"wrong contextual argument "+key);
    return t;
  });
  return {impl,fn,on,args:inputs,result:cat.infer.resolve(fn.result,vars,owner),order,vars};
}
