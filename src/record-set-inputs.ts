import {ensure} from "./body-inputs";
import {checkLock,includes} from "./clock-inputs";
import {binding} from "./host-project";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import {structure,variants} from "./record-fields";
import type {Declaration,RecordBinding,RecordIndex} from "./record-index";
import {metadata,shape,type Capture} from "./record-repetitions";
import {readDirective,type Directives} from "./use";

function accessor(ctx:RecordIndex,b:RecordBinding,key:string){
  const {name,owner}=b,decl=owner.source().items.get(name);
  ensure(b.kind==="struct"&&owner.local&&decl?.attrs.some(a=>a[0]==="derive"&&a.includes("Copy"))&&
    owner.primitive("u64"),"expected Copy measurement");
  const found:Declaration[]=[];
  for(const d of owner.source().implementations){
    const i=d.row.indexOf("{",d.start);
    if(!shape(d.row.slice(d.start,i),"impl @name",{name}))continue;
    for(const f of members(d.row,i))if(f.vis==="pub"&&
      shape(f.row.slice(f.start+(f.row[f.start]==="const"?1:0),f.row.indexOf("{",f.start)),"fn @key(self)->u64",{key}))found.push(f);
  }
  ensure(found.length===1,"missing measurement accessor");
  return ctx.contractType(b,"export interface "+name+" { "+key+"(): bigint; }\n");
}

export function setInputs(ctx:RecordIndex,uses:Row[],n:Capture){
  const {scope}=ctx;
  const deps=new Map<string,RecordBinding>();
  for(const row of uses){
    const d:Directives={uses:[],modules:[]};
    ensure(readDirective(row,0,d)===row.length,"invalid collection imports");
    for(const u of d.uses){
      const b=scope.find([u.local]);
      ensure(!u.extern&&!u.glob&&!u.vis&&b&&b.name===u.local&&!deps.has(u.local)&&sameBinding(scope.find(u.path),b),
        "ambiguous collection input");
      deps.set(u.local,b);
    }
  }
  const get=(id:string)=>{
    const b=deps.get(id);ensure(b&&deps.delete(id),"missing import "+id);
    return b;
  };
  ensure(get("cmp").external==="core::cmp"&&["Reverse","max"].every(k=>scope.find(["cmp",k])?.external==="core::cmp::"+k)&&
    ["Display","Formatter","Result"].every(k=>scope.find(["std","fmt",k])?.external==="core::fmt::"+k),
    "invalid ordering or formatting API");
  checkLock(get("Lock"));
  const set=get("FxHashSet");
  ensure(set.hashSet&&includes(set.owner.packageTokens?.()??[],"pub type FxHashSet<V> = HashSet<V,FxBuildHasher>;"),
    "invalid hash set");
  ensure(get("Symbol").symbolType&&scope.primitive("u64")&&scope.primitive("bool")&&
    ["String","ToString","Vec","Option","Some","None","Default"].every(k=>scope.prelude(k))&&
    ["assert","panic","write","print","println"].every(k=>scope.prelude(k)&&!scope.macro([k])),"invalid record prelude");
  const types=[n.alignTy,n.sizeTy].map(id=>'import type { '+id+' } from "'+accessor(ctx,get(id),n.bytes)+'";');
  ensure(!deps.size,"unconsumed imports");
  return ['import { cmp, println, matchGroups as match, RecordLock as Lock, RecordSet as FxHashSet, ToString, to_string } from "@rc2ts/host";',
    ...types,'import { Symbol, Option, u64, Vec, fmt, bool, None, assert, panic } from "@rc2ts/compat";'];
}

export function enumCases(d:Declaration){
  const {row,start,attrs}=d;
  ensure(d.vis==="pub"&&metadata(attrs)&&["Hash","Eq","PartialEq"].every(k=>attrs.some(a=>a.includes(k)))&&
    row[start]==="enum"&&row[start+2]==="{","expected hashable enum");
  const cases=variants(row.slice(start+3,-1));
  ensure([...cases.values()].every(v=>!v.fields&&!v.tuple),"expected unit variants");
  return [...cases.keys()].map(binding);
}

export function record(d:Declaration){
  const fields=structure(d),name=binding(d.row[d.start+1]);
  ensure(d.vis==="pub"&&metadata(d.attrs)&&["Hash","Eq","PartialEq"].every(k=>d.attrs.some(a=>a.includes(k)))&&fields,
    "expected hashable record");
  const labels:Row=[];
  const text=["export interface "+name+" {"];
  for(const [key,f] of fields){
    ensure(f.vis==="pub"&&!f.initial,"unexpected hashable field");
    labels.push(binding(key));
    text.push("    "+key+": "+f.type.join("").replace(/^String$/,"string")+",");
  }
  return {labels,text:[...text,"}"]};
}

// A field-order tuple is independent of JS object insertion order. Derive
// all nested comparisons, including fields that are not shown in the report.
export function key(n:Capture,records:Map<string,ReturnType<typeof record>>){
  function tuple(type:string,key:string,id:string,nested?:string){
    const fields=records.get(type)!.labels;
    return fields.map(field=>id+"."+field+(field===key&&nested?nested:"")).join(", ");
  }
  const inner=".map(f => ["+tuple(n.fieldTy,"","f")+"])";
  const variants=".map(v => ["+tuple(n.variantTy,n.fields,"v",inner)+"])";
  const fields=records.get(n.infoTy)!.labels;
  return "x => [x."+n.description+", "+fields.filter(field=>field!==n.description)
    .map(field=>"x."+field+(field===n.variants?variants:"")).join(", ")+"]";
}
