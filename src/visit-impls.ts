// Lower each trait implementation to an adapter on the borrowed receiver.
// Tuple and container adapters implement the trait themselves. As a result,
// a child can be another generated adapter, including a nested collection.
import {implementationItems} from "./associated-impl-syntax";
import {attributeComment} from "./item-attributes";
import {parametersAt,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {Declaration,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import {visitInputs} from "./visit-inputs";

function visitImpl(d:Declaration,trait:string,fn:string){
  const {row:r,start,attrs}=d;
  need(!d.vis&&r[start]==="unsafe"&&r[start+1]==="impl"&&
    attrs.every(a=>shape(a,"expect(rustc::default_hash_types,rustc::potential_query_instability)")),"unsafe trait adapter");
  const {end,params}=parametersAt(r,start+2),i=r.indexOf("{",end);
  const h=shape(r.slice(end,end+5),trait+"<@v> for");
  need(h&&i>end+5&&r.at(-1)==="}"&&r.at(-2)==="}","visitor trait and method");
  const {v}=h,head=r.slice(end+5,i),open=r.indexOf("{",i+1),sig=shape(r.slice(i+1,open+1),
    "fn "+fn+"(&self,@arg:&mut "+v+"){");
  need(sig&&typeName(sig.arg)===sig.arg&&!["self","this","ForPair","item"].includes(sig.arg),"visitor argument");
  const arg=sig.arg,body=r.slice(open+1,-2);
  const names=new Set<string>(),bindings:Row=[];
  for(const p of params){
    const n=typeName(p[p[0]==="const"?1:0]);
    need(!names.has(n)&&![trait,"ForPair","ArrayOf","Slice","Option","Result","std","crate","indexmap"].includes(n),"generic name");
    names.add(n);
    if(p.length===1||shape(p,n+":?Sized"))bindings.push(n);
    else if(shape(p,"const "+n+":usize"))bindings.push(n+" extends number");
    else if(shape(p,n+":Idx")||shape(p,n+":Interner"))bindings.push(n+" extends "+p[2]);
    else{
      const b=trait+"<"+v+">";
      need(shape(p,n+":"+b)||shape(p,n+":?Sized+"+b),"visitable field bound");
      bindings.push(n+" extends "+b);
    }
  }
  const guard=(expected:string)=>need(shape(params.flatMap((p,i)=>i?[",",...p]:p),expected),"receiver bounds");
  const calls:Row=[],bound=(n:string)=>n+":"+trait+"<"+v+">",operate=(value:string)=>value+"."+fn+"("+arg+")";
  let key="",type="";
  const pair=shape(head,"(@a,@b)"),tuple=pair??shape(head,"(@a,@b,@c)");
  const raw=shape(head,"&@t"),single=shape(head,"@kind<@t>"),fixed=shape(head,"[@t;@n]"),
    small=shape(head,"SmallVec<[@t;@n]>"),slice=shape(head,"[@t]"),index=shape(head,"IndexVec<@x,@t>");
  const opt=shape(head,"Option<@t>"),result=shape(head,"Result<@t,@e>");
  const map=shape(head,"std::collections::HashMap<@k,@t,@s>")??shape(head,"indexmap::IndexMap<@k,@t,@s>");
  const set=shape(head,"std::collections::HashSet<@t,@s>")??shape(head,"indexmap::IndexSet<@t,@s>");
  if(tuple){
    const fields=Object.values(tuple);
    key=pair?"Pair":"Triple";type="["+fields.join(", ")+"]";
    guard([v,...fields.map(bound)].join(","));
    need(shape(body,fields.map((_,n)=>operate("self."+n)+";").join("")),"tuple fields in order");
    fields.forEach((_,n)=>calls.push(operate("this.self["+n+"]")+";"));
  }else if(raw||single&&["Arc","Box"].includes(single.kind)){
    const {t}=raw??single!;
    key=raw?"Ref":single!.kind;type=raw?t:key+"<"+t+">";
    guard(v+","+t+":?Sized+"+trait+"<"+v+">");
    need(shape(body,raw?t+"::"+fn+"(*self,"+arg+")":operate("(**self)")),"deref visit");
    calls.push(operate("this.self"));
  }else if(opt){
    key="Option";type=key+"<"+opt.t+">";guard(v+","+bound(opt.t));
    const cases=shape(body,"match self{Some(@value)=>"+operate("@value")+",None=>{}}");
    need(cases&&cases.value!==arg,"optional child");
    calls.push("if (this.self !== null) "+operate("this.self"));
  }else if(result){
    key="Result";type=key+"<"+result.t+", "+result.e+">";guard([v,bound(result.t),bound(result.e)].join(","));
    const cases=shape(body,"match self{Ok(@a)=>"+operate("@a")+",Err(@b)=>"+operate("@b")+",}");
    need(cases&&cases.a!==arg&&cases.b!==arg,"both result cases");
    calls.push("const self = this.self;","(self.ok ? self.value : self.error)."+fn+"("+arg+");");
  }else if(!body.length){
    const phantom=shape(head,"std::marker::PhantomData<@t>"),builder=shape(head,"std::hash::BuildHasherDefault<@s>"),
      leaf=shape(head,"crate::FnSigKind<@i>");
    need(phantom||builder||leaf,"an inert receiver");
    guard((phantom?phantom.t+":?Sized":builder?builder.s:leaf!.i+":Interner")+","+v);
    key=head.at(-4)!;type=head.join("").replaceAll("::",".");
  }else{
    const seq=small??fixed??slice??index??single;
    const entry=map??set;
    if(entry){
      key=head[head.indexOf("<")-1];type=head.join("").replaceAll("::",".");
      guard([v,...(map?[bound(map.k)]:[]),bound(entry.t),bound(entry.s)].join(","));
    }else{
      need(seq&&(small||fixed||slice||index||single&&["Vec","ThinVec"].includes(single.kind)),"visitable collection");
      key=small?"SmallVec":fixed?"Array":slice?"Slice":index?"IndexVec":single!.kind;
      type=(fixed?"ArrayOf":key)+"<"+(index?index.x+", ":"")+seq.t+(seq.n?", "+seq.n:"")+">";
      guard(v+","+bound(seq.t)+(seq.n?",const "+seq.n+":usize":index?","+index.x+":Idx":""));
    }
    const p=shape(body,"self.iter().for_each(|@item|"+operate("@item")+");"+(entry?operate("self.hasher()")+";":""));
    need(p&&typeName(p.item)===p.item&&p.item!==arg,"iteration before hasher");
    const target=map?"new ForPair<"+[v,map.k,map.t].join(", ")+">("+p.item+")":p.item;
    calls.push("this.self"+(map?".entries()":set?".values()":"")+".forEach("+p.item+" => "+operate(target)+");");
    if(entry)calls.push(operate("this.self.hasher()")+";");
  }
  return {key,lines:[...attrs.map(a=>attributeComment(["#","[",...a,"]"])),
    "export class For"+key+"<"+bindings.join(", ")+"> implements "+trait+"<"+v+"> {",
    "    constructor(private self: "+type+") {}","    "+fn+"("+arg+": "+v+") {",
    ...calls.map(line=>"        "+line),"    }","}",""]};
}

export function visitImpls(tokens:Row,get?:(()=>RecordIndex)){
  if(!get||!tokens.includes("unsafe")||!tokens.includes("trait")||!tokens.includes("SmallVec")||!tokens.includes("IndexVec"))return;
  const plan=implementationItems(tokens,["unsafe"],false);
  if(!plan)return;
  const {items:[first,...rest],groups,notes}=plan,{row,start,attrs,vis}=first.d;
  const trait=shape(row.slice(start),"unsafe trait @name<@v>{fn @fn(&self,@arg:&mut @v);}");
  need(vis==="pub"&&trait&&attrs.every(a=>shape(a,"rustc_diagnostic_item="+JSON.stringify(trait.name)))&&
    Object.values(trait).every(n=>typeName(n)===n),"single visitor operation");
  const ctx=get(),b=ctx.scope.find([trait.name]);
  need(b?.kind==="trait"&&b.owner===ctx.scope,"local trait");
  const out=[...notes(first.at)],keys=new Set<string>();
  const lines=[...notes(first.at+1),...attrs.map(a=>attributeComment(["#","[",...a,"]"])),
    "export interface "+trait.name+"<"+trait.v+"> {","    "+trait.fn+"("+trait.arg+": "+trait.v+"): void","}",""];
  for(const e of rest){
    const m=visitImpl(e.d,trait.name,trait.fn);
    need(!keys.has(m.key),"distinct receivers");keys.add(m.key);
    lines.push(...notes(e.at+e.d.row.length),...m.lines);
  }
  need(keys.size&&(!keys.has("IndexMap")&&!keys.has("HashMap")||keys.has("Pair")),"map traversal requires pair visit");
  return [...out,visitInputs(ctx,groups.flat(),keys),"",...lines,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
