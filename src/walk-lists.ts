// Translate keyed chains populated by a Visitor. A field's role is
// determined by its type, then checked at its initialization and update.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {bitSetContract} from "./bit-set-contract";
import {binding} from "./flow-bindings";
import {growableStorage} from "./indexed-schema";
import {sameBinding} from "./input-shapes";
import {outside,parts,type Row} from "./item-syntax";
import {api} from "./linked-schema";
import {MethodSyntax} from "./method-syntax";
import {formals,members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {remember} from "./visitor-body";
import {statements} from "./visitor-syntax";
import {substitute} from "./visitor-walker";
import {publishWalker} from "./walk-collect";
import {enumChoices} from "./walk-types";

function record(e:Entry,a:Capture,pattern:string){
  const {row,start}=e.d,i=row.indexOf("{",start);
  requireShape(row.slice(start,i),pattern,a);
  const fields=recordFields(row.slice(i+1,-1));
  for(const f of fields.values())need(!f.initial&&!f.vis,"private list fields");
  return fields;
}
function methods(e:Entry,a:Capture,pattern:string){
  const {row,start}=e.d,i=row.indexOf("{",start);
  requireShape(row.slice(start,i),pattern,a);
  need(!e.d.vis,"impl visibility");
  const names=new Set<string>();
  return [...members(row,i)].map(d=>{
    const m=method(d,false,true);
    need(!d.attrs.length&&m?.body&&!m.generics.length&&!m.predicates.length&&
      !m.receiverLifetime&&!names.has(m.name)&&!["constructor","self"].includes(m.name),"list method");
    names.add(m.name);
    typeName(m.name);
    return m;
  });
}
function fields(records:Iterable<string>,row:Row){
  const {fields,base}=recordInitializer(row,records);
  need(!base,"record update");
  return fields;
}
function schema(items:Entry[],a:Capture){
  const [table,alias,node,,,builder]=items;
  need(table.d.vis&&!alias.d.vis&&!node.d.vis&&!builder.d.vis,"list visibility");
  const {row,start}=alias.d;
  requireShape(row.slice(start),"type @alias=IndexVec<@key,@node>;",a);
  const heads=new Set<string>(),slots:Row=[];
  for(const [k,f] of record(table,a,"struct @table")){
    if(f.type.join("")===a.alias){
      remember(a,"pool",k);
    }else{
      requireShape(f.type,"IndexVec<@index,Option<@key>>",a);
      heads.add(k);
    }
    slots.push(typeName(k)+": "+f.type.join(""));
  }
  const data:Row=[];
  for(const [k,f] of record(node,a,"struct @node")){
    if(f.type[0]==="Option"){
      requireShape(f.type,"Option<@key>",a);
      remember(a,"next",k);
    }else{
      requireShape(f.type,"@point",a);
      remember(a,"value",k);
    }
    data.push(typeName(k)+": "+f.type.join(""));
  }
  const state:Row=[];
  for(const [k,f] of record(builder,a,"struct @builder<'@borrow>")){
    const t=f.type;
    if(t.includes("mut")){
      requireShape(t,"&'@borrow mut @table",a);
      state.push(remember(a,"receiver",k)+": "+a.table+"State");
    }else if(t[0]==="&"){
      requireShape(t,"&'@borrow @map",a);
      state.push(remember(a,"source",k)+": "+a.map);
    }else{
      requireShape(t,"DenseBitSet<@index>",a);
      state.push(remember(a,"filter",k)+": DenseBitSet<"+a.index+">");
    }
  }
  need(heads.size&&a.pool&&a.next&&a.value&&a.receiver&&a.source&&a.filter,"list storage");
  return {heads,slots,data,state};
}

function build(m:Method,a:Capture,heads:Set<string>){
  const [live,map,body]=m.params;
  need(m.params.length===3&&live.mutable&&!map.mutable&&!body.mutable&&m.result.join("")==="Self","list inputs");
  requireShape(live.type,"impl Iterator<Item=@index>",a);
  requireShape(map.type,"&@map",a);
  requireShape(body.type,"&@bodyType<'_>",a);
  remember(a,"live",live.name);remember(a,"mapping",map.name);remember(a,"input",body.name);
  const s=[...statements(m.body!)];
  need(s.length===8&&s.every((v,i)=>!v.block&&v.tail===(i===s.length-1)),"builder statements");
  const code=(t:string)=>substitute(t,a),lines:Row=[];
  requireShape(s[0].head,"let @empty=IndexVec::from_elem(None,&@input.@declarations)",a);
  lines.push(code("let @empty = IndexVec.from_elem<@index, Option<@key>>(None, @input.@declarations);"));
  const init=new MethodSyntax(s[1].head);
  init.need("let","mut");remember(a,"result",init.take());init.need("=",a.table);
  let moved=false;
  const values=fields([...heads,a.pool],init.group("{")).map(({key,value})=>{
    if(key===a.pool){
      requireShape(value,"IndexVec::new()",a);
      return key+code(": IndexVec.new(@key)");
    }
    need(!moved,"use of moved list");
    if(value.join("")===a.empty){moved=true;return key+": "+a.empty;}
    requireShape(value,"@empty.clone()",a);
    return key+code(": @empty.clone()");
  });
  init.done();
  lines.push(code("let @result = new @table({\n")+indent(values.join(",\n"))+"\n});");
  requireShape(s[2].head,"let Some(@head)=@live.next() else {return @result}",a);
  lines.push(code("let @head = @live.next();"),code("if (@head === None) return @result;"));
  requireShape(s[3].head,"let mut @bits=DenseBitSet::new_empty(@input.@declarations.len())",a);
  lines.push(code("let @bits = DenseBitSet.new_empty<@index>(@input.@declarations.length);"));
  requireShape(s[4].head,"@bits.insert(@head)",a);
  lines.push(code("@bits.insert(@head);"));
  requireShape(s[5].head,"@live.for_each(|@item| { @bits.insert(@item); })",a);
  lines.push(code("for (let @item of @live) @bits.insert(@item);"));
  const call=new MethodSyntax(s[6].head);
  call.need(a.builder);
  const props=fields([a.receiver,a.source,a.filter],call.group("{")).map(({key,value,shorthand})=>{
    if(key===a.receiver){
      requireShape(value,"&mut @result",a);
      return key+code(": @result.self");
    }
    const id=key===a.source?a.mapping:a.bits;
    need(value.length===1&&value[0]===id,"builder argument");
    return shorthand?key:key+": "+id;
  });
  requireShape(call.rest(),".@entry(@input)",a);
  requireShape(s[7].head,"@result",a);
  lines.push(code("new @builder({ ")+props.join(", ")+code(" }).@entry(@input);"),code("return @result;"));
  const names=[a.live,a.mapping,a.input,a.empty,a.result,a.bits,a.head,a.item];
  need(new Set(names).size===names.length,"shadowed builder");
  return "static "+m.name+code("(@live: Iterator<@index>, @mapping: @map, @input: @bodyType<unknown>) {\n")+indent(lines.join("\n"))+"\n}";
}

function query(m:Method,a:Capture,heads:Set<string>){
  need(m.receiver==="shared"&&m.params.length===1&&!m.params[0].mutable,"chain query");
  requireShape(m.result,"impl Iterator<Item=@point>",a);
  const {name,type}=m.params[0],b={...a,param:name};
  if(type[0]==="Option"){
    requireShape(type,"Option<@key>",a);
    remember(a,"chain",m.name);
    const i=outside(m.body!,".");
    requireShape(m.body!.slice(0,i),"std::iter::successors(@param,|&@from| self.@pool[@from].@next)",b);
    requireShape(m.body!.slice(i),".map(|@to| self.@pool[@to].@value)",b);
    return m.name+substitute("(@param: Option<@key>) {\n    return successors(@param, @from => this.self.@pool.at(@from).@next)"+
      ".map(@to => this.self.@pool.at(@to).@value);\n}",b);
  }
  requireShape(type,"@index",a);
  const q=shape(m.body!,"self.@chain(self.@field[@param])",b);
  need(q&&heads.has(q.field),"chain entry");
  remember(a,"chain",q.chain);
  return m.name+substitute("(@param: @index) { return this.@chain(this.self.@field.at(@param)); }",q);
}

// A mutable reference selected by a match is a pair (vector, key). Keep
// the old value live through push and commit the new head afterwards.
function callback(ctx:RecordIndex,m:Method,a:Capture,heads:Set<string>){
  const code=(t:string)=>substitute(t,a);
  need(m.receiver==="mut"&&!m.result.length&&m.params.length===3&&!m.decl.vis,"visitor callback");
  remember(a,"local",m.name);
  const params=m.params.map(({name,type,mutable},i)=>{
    need(!mutable&&type.length===1,"callback argument");
    remember(a,["k","contextArg","pos"][i],name);
    remember(a,["index","context","location"][i],type[0]);
    return name+": "+type[0];
  });
  const [guard,...rest]=statements(m.body!);
  need(guard?.kind==="if"&&guard.block&&!guard.otherwise&&!rest.length,"guarded insertion");
  requireShape(guard.head,"self.@filter.contains(@k)&&let Some(@case)=@module::@classify(@contextArg)",a);
  const ops=[...statements(guard.block)];
  need(ops.length===4&&ops.every(s=>!s.block&&!s.tail),"insertion operations");
  const c=new MethodSyntax(ops[0].head);
  c.need("let");remember(a,"cell",c.take());c.need("=","match",a.case);
  const options=parts(c.group("{")).map(row=>{
    const opt=shape(row,"@kind::@tag=> &mut self.@receiver.@field[@k]",{...a});
    need(opt&&heads.has(opt.field),"head selection");
    remember(a,"kind",opt.kind);
    return opt;
  });
  c.done();
  const available=enumChoices(binding(ctx.scope,a.kind,"enum"));
  const label=remember(a,"label",a.module===a.case?"_"+a.case:a.case);
  const choices=options.map(({tag,field},i)=>{
    const v=available.get(tag);
    need(v&&!v.tuple&&!v.fields,"unexpected category");available.delete(tag);
    const arm=code("this.self.@receiver.")+field;
    return i+1===options.length?arm:label+" === "+a.kind+"."+tag+" ? "+arm+" :";
  });
  need(!available.size,"incomplete categories");
  requireShape(ops[1].head,"let @p=self.@source.@convert(@pos)",a);
  const push=new MethodSyntax(ops[2].head);
  push.need("let");remember(a,"added",push.take());
  push.need("=","self",".",a.receiver,".",a.pool,".","push");
  const node=new MethodSyntax(push.group("("));push.done();
  node.need(a.node);
  const args=fields([a.value,a.next],node.group("{")).map(({key,shorthand,value})=>{
    if(key===a.value){
      requireShape(value,"@p",a);
      return shorthand?key:key+": "+a.p;
    }
    requireShape(value,"*@cell",a);
    return key+code(": @cell.at(@k)");
  });
  node.done();
  requireShape(ops[3].head,"*@cell=Some(@added)",a);
  const names=[a.k,a.contextArg,a.pos,label,a.cell,a.p,a.added,a.kind,a.module,"Some","None"];
  need(new Set(names).size===names.length,"shadowed insertion");
  const lines=[
    code("let @cell = ")+choices.join("\n    ")+";",
    code("let @p = this.self.@source.@convert(@pos);"),
    code("let @added = this.self.@receiver.@pool.push({ ")+args.join(", ")+" });",
    code("@cell.set(@k, Some(@added));")
  ];
  const inner=code("let @label = @module.@classify(@contextArg);\nif (@label !== None) {\n")+indent(lines.join("\n"))+"\n}";
  return m.name+"("+params.join(", ")+code(") {\n    if (this.self.@filter.contains(@k)) {\n")+indent(indent(inner))+"\n    }\n}";
}

// Adapt the walker's compact unit discriminants to the declaration-order
// ordinals of a separately translated enum. Payload slots already carry
// their full original variant index; never coerce a payload to a number.
function contextAdapter(ctx:RecordIndex,a:Capture,ts:string){
  const input=binding(ctx.scope,a.context,"enum"),path="enum:"+input.owner.id+"::"+a.context;
  need(ts.includes('from "'+path+'"'),"missing enum provider");
  const imports=[a.context+" as Raw"],plain:Row=[],mapped:Row=[];
  for(const [k,v] of enumChoices(input)){
    need(v.tuple?.length===1&&v.tuple[0].length===1,"context payload");
    const detail=binding(input.owner,v.tuple[0][0],"enum"),arms=enumChoices(detail);
    const units:Row=[];
    for(const [id,item] of arms){
      if(item.fields||item.tuple)need(item.tuple?.length===1,"unsupported context payload");
      else units.push(id);
    }
    const call="return "+a.classify+"(Raw."+k+"(";
    if(units.length===arms.size){
      plain.push('if (c.tag === "'+k+'") '+call+"c.data as number));");
    }else{
      need(!mapped.length&&units.length,"mixed context");
      imports.push(detail.name);
      mapped.push('if (typeof c.data !== "number") '+call+"c.data));","switch (c.data) {",
        ...units.map((id,i)=>"    case "+i+": "+call+detail.name+"."+id+"));"),
        '    default: throw Error("invalid context");',"}");
    }
  }
  need(mapped.length,"missing mixed context");
  const fn=a.classify+"(c: "+a.context+") {\n"+indent([...plain,...mapped].join("\n"))+"\n}";
  return {line:'import { '+imports.join(", ")+' } from "'+path+'";',object:"export const "+a.module+" = {\n"+indent(fn)+"\n};"};
}
export function classifiedWalker(ctx:RecordIndex,a:Capture){
  const {scope}=ctx,code=(s:string)=>substitute(s,a);
  const dep=binding(scope,a.kind,"enum").owner;
  const category=binding(dep,a.classify,"fn");
  need(category.owner===dep,"module origins");
  need(sameBinding(dep.find([a.context]),binding(scope,a.context)),"MIR input identity");
  const fn=method(dep.source().items.get(a.classify)!);
  need(fn?.body&&fn.decl.vis&&!fn.receiver&&fn.params.length===1&&!fn.generics.length&&
    fn.params[0].type.join("")===a.context&&fn.result.join("")==="Option<"+a.kind+">","classification");
  const ts=ctx.load(dep);
  need(ts&&ts.includes("export function "+a.classify+"("),"untranslated classifier");
  const adapter=contextAdapter(ctx,a,ts);
  const walker=publishWalker(ctx,binding(scope,a.visitor,"trait"),{
    visitor:a.visitor,bodyType:a.bodyType,entry:a.entry,local:a.local,location:a.location,index:a.index,
    context:a.context,declarations:a.declarations
  });
  return {code,...walker,adapter,dep};
}

export function walkerWithLocations(ctx:RecordIndex,a:Capture){
  const walker=classifiedWalker(ctx,a),{code}=walker,{scope}=ctx;
  const points=binding(scope,a.map,"struct").owner;
  need(binding(scope,a.point).owner===points&&sameBinding(points.find([a.location]),binding(scope,a.location)),"MIR point origin");
  const convert=api(binding(scope,a.map),a.convert);
  requireShape(convert.slice(0,convert.indexOf("{")),"fn @convert(&self,@arg:@location)->@point",a);
  const map=ctx.load(points);
  need(map?.includes("export class "+a.map+" ")&&
    map.includes(code("@convert(@arg: @location): @point {")),"untranslated list inputs");
  return {...walker,points};
}
function provider(ctx:RecordIndex,a:Capture){
  const {scope}=ctx;
  const {code,visitor,spec,adapter,dep,points}=walkerWithLocations(ctx,a);
  return [
    code('import type { @context } from "')+visitor+'";',adapter.line,
    code('import { @classify, @kind } from "')+ctx.relative(dep)+'";',
    code('export { @kind };'),
    'export type Index<T extends string> = import("@rc2ts/collections").Index<`'+scope.id+'::${T}`>;',
    'export { Lists as IndexVec, DenseBitSet, newtype_index, Iterator, successors } from "@rc2ts/collections";',
    'export { type Option, None, Some } from "@rc2ts/compat";',
    code('export type { @bodyType, @index, @location } from "')+spec+'";',
    code('export { @visitor, type @context } from "')+visitor+'";',
    code('export { @map, @point } from "')+ctx.relative(points)+'";',
    adapter.object,""
  ].join("\n");
}

export function linkedVisitor(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!r.localIndex||!["newtype_index","successors","IndexVec","DenseBitSet","impl"].every(k=>tokens.includes(k)))return;
  const p=implementationItems(tokens,["struct","type","impl","!"]);
  need(p&&p.items.length===7&&p.items.every(e=>!e.d.attrs.length),"list declarations");
  const ctx=r.recordIndex(),{scope}=ctx,a:Capture=Object.create(null);
  const {items,notes}=p,{heads,slots,data,state}=schema(items,a);
  const {row,vis,start}=items[3].d,bang=row.indexOf("!");
  need(!vis&&start===0&&bang>0&&row[bang+1]==="{"&&row.at(-1)==="}","public index");
  const key=r.localIndex(row.slice(0,bang).filter(t=>t!=="::"),row.slice(bang+2,-1));
  need(key&&key.name===a.key&&!key.associated.size&&!key.constants.size,"unverified node key");
  const inherent=methods(items[4],a,"impl @table");
  need(inherent.filter(m=>!m.receiver).length===1&&inherent.some(m=>m.params[0]?.type[0]==="Option"),"builder and iterator");
  const impl=inherent.map(m=>(m.decl.vis?"":"private ")+(m.receiver?query(m,a,heads):build(m,a,heads)));
  const [cb,...rest]=methods(items[6],a,"impl @visitor<'_> for @builder<'_>");
  need(cb&&!rest.length,"single visit event");
  const hook=callback(ctx,cb,a,heads);
  const names=["Index","IndexVec","DenseBitSet",a.context,a.visitor,a.bodyType,a.index,a.location,a.map,a.point,a.module,a.kind];
  const imports=new Set(names.slice(1));
  for(const u of p.groups.flat()){
    need(!u.glob&&imports.delete(u.local),"unexpected input");
    if(u.local===a.module){
      need(u.selfImport&&sameBinding(scope.find([...u.path,a.kind]),binding(scope,a.kind)),"module import");
    }else need(!u.selfImport&&sameBinding(scope.find(u.path),binding(scope,u.local)),"unresolved "+u.local);
  }
  need(!imports.size,"missing inputs");
  const vec=binding(scope,"IndexVec","struct"),idx=binding(vec.owner,"Idx","trait");
  need(growableStorage(vec,idx).has("usize")&&sameBinding(bitSetContract(binding(scope,"DenseBitSet","struct")),idx),"index storage");
  const [[i],[t]]=formals(vec).params;
  requireShape(api(vec,"new"),"const fn new()->Self { @vec::from_raw(Vec::new()) }",{vec:vec.name});
  requireShape(api(vec,"from_elem"),"fn from_elem<@s>(@v:@t,@rows:&IndexSlice<@i,@s>)->Self where @t:Clone, "+
    "{ @vec::from_raw(vec![@v;@rows.len()]) }",{vec:vec.name,i,t});
  for(const k of ["Option","None","Some","Iterator"])need(scope.prelude(k),"shadowed "+k);
  names.push("Option","None","Some","newtype_index","successors","Iterator");
  const all=[...names,a.table,a.alias,a.node,a.key,a.builder,a.table+"State",a.builder+"State"];
  need(new Set(all).size===all.length,"shadowed list names");
  const code=(s:string)=>substitute(s,a);
  const providerTS=provider(ctx,a);
  ctx.provide(scope,"imports",providerTS);
  return [
    ...notes(items[0].at+1),'import { '+names.join(", ")+' } from "'+ctx.relative(scope,"imports")+'";',"",
    code("type @table")+"State = {\n"+indent(slots.join(",\n"))+"\n};",
    ...notes(items[1].at),code("type @alias = IndexVec<@key, @node>;"),
    ...notes(items[2].at),code("type @node = { ")+data.join(", ")+" };",
    ...notes(items[3].at),code('export type @key = Index<"@key">;'),
    code("export const @key = newtype_index<@key>(")+key.max+");","",
    ...notes(items[4].at),code("export class @table {"),"    constructor(readonly self: "+a.table+"State) {}",
    indent(impl.join("\n")),"}","",...notes(items[5].at),
    "type "+a.builder+"State = { "+state.join(", ")+" };",
    ...notes(items[6].at),code("class @builder extends @visitor<unknown> {"),
    "    constructor(readonly self: "+a.builder+"State) { super(); }",
    ...notes(Infinity),indent(hook),"}",""
  ].join("\n");
}
