// Buffered diagnostics carry higher-ranked callbacks across compilation
// phases. Keep the shared callback ABI independent of the storage layout.
import {implementationItems} from "./associated-impl-syntax";
import {diagnosticState} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {api} from "./linked-schema";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {metadata,requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const q=(s:string)=>JSON.stringify(s);
const sig="for<'a> FnOnce(DiagCtxtHandle<'a>,Level";
const tail=")->Diag<'a>+@first+@second+'static";
const fun="<a>(d: DiagCtxtHandle<a>, l: Level";
const result=") => Diag<a>";
const markers=" & @first & @second";
function checkMarkers(a:Capture){
  need([a.first,a.second].sort().join()==="DynSend,DynSync","thread marker bounds");
}

function inputs(ctx:RecordIndex,buffer:boolean){
  const s=ctx.scope,owner=binding(s,"Diag","struct").owner;
  for(const key of ["DynSend","DynSync"]){
    const b=binding(s,key,"trait");
    signature(b.owner,"pub unsafe auto trait "+key+" {}");
  }
  for(const key of ["DiagCtxtHandle","Level","MultiSpan"])
    need(binding(s,key).owner===binding(owner,key).owner,"incompatible "+key);
  for(const id of ["fmt::Formatter","fmt::Result","fmt::Debug","any::Any"]){
    const path=buffer&&id==="any::Any"?["Any"]:["std",...id.split("::")];
    need(s.find(path)?.external==="core::"+id,"unsupported "+id);
  }
  for(const key of buffer?["From","Box","Some","Vec","Option","Into","FnOnce"]:["Box","FnOnce"])
    need(s.prelude(key),"shadowed "+key);
  const lint=binding(s,"LintId","struct");
  signature(lint.owner,"pub struct LintId{pub lint:&'static Lint,}");
  const {origin,provider,multi}=diagnosticState({...ctx,scope:owner});
  const source=ctx.typeImport(lint.owner,["Lint"],true);
  const types=[
    'export type {DiagCtxtHandle,Level} from '+q(origin)+';',
    'export type {Diag} from '+q(provider)+';',
    'export type {MultiSpan} from '+q(multi)+';',
    // A single Bun isolate has no cross-worker transfer. The marker
    // bounds carry no data or methods and add no runtime wrapper.
    'export type DynSend = unknown;',
    'export type DynSync = unknown;',
    'export namespace std {',
    '    namespace any { type Any = unknown; }',
    '    namespace fmt {',
    '        type Result = RustFmt.Result;',
    '        interface Formatter { debug_struct(name: string): DebugStruct; }',
    '        interface DebugStruct { field(key: string, value: unknown): DebugStruct; finish(): Result; }',
    '    }',
    '}',
    'import type {fmt as RustFmt} from "@rc2ts/compat";',
  ];
  if(!buffer){
    const ids=binding(s,"HirId","struct").owner;
    signature(ids,"pub struct HirId { pub owner:OwnerId,pub local_id:ItemLocalId, }");
    signature(ids,"pub struct OwnerId { pub def_id:LocalDefId, }");
    signature(ids.find(["LocalDefId"])?.owner,"pub struct LocalDefId { pub local_def_index:DefIndex, }");
    need(binding(ids,"ItemLocalId").indexType,"item local index");
    types.push('export type {Box} from "@rc2ts/compat";',
      'export type FnOnce<F> = import("@rc2ts/collections").FnOnce<F>;',
      'export interface HirId { readonly owner: { readonly def_id: { readonly local_def_index: number } }; readonly local_id: number; }',
      'import type {Lint} from '+q(source)+';',
      'export type LintId = {readonly lint: Lint};','');
    return ctx.inputs(s,types.join("\n"));
  }
  need(binding(s,"Lint").owner===binding(lint.owner,"Lint").owner,"lint identity");
  requireShape(api(lint,"of"),"fn of(lint:&'static Lint)->LintId{LintId{lint}}",{});
  need(binding(s,"Diagnostic","trait").owner===owner,"diagnostic trait");
  signature(owner,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  signature(binding(s,"FxIndexMap","type").owner,"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  need(binding(s,"NodeId").indexType,"integer index key");
  types.push('import type {DiagCtxtHandle,Level} from '+q(origin)+';',
    'import type {Diag} from '+q(provider)+';',
    'export interface Into<T> { into(): T; }',
    'export interface Diagnostic { into_diag<a>(dcx: DiagCtxtHandle<a>, level: Level): Diag<a>; }',
    'export type {Lint} from '+q(source)+';',
    'export type NodeId = number & { private_use_as_methods_instead: '+q(binding(s,"NodeId").owner.id.replaceAll("::","/")+"/NodeId")+' };',
    'export type {Any,Vec,Option} from "@rc2ts/compat";','');
  const dep=ctx.inputs(s,types.join("\n"));
  ctx.provide(s,"imports",[
    'export type * from '+q(dep)+';',
    'export {Box,Some} from "@rc2ts/compat";',
    'export {FxIndexMap,FnOnce,type FnSlot} from "@rc2ts/collections";',
    ''
  ].join("\n"));
  return ctx.relative(s,"imports");
}

function debug(row:Row,id:string,fields:Row,method:boolean){
  const open=row.indexOf("debug_struct"),a:Capture={id};
  need(open>0,"Debug::fmt builder");
  requireShape(row.slice(0,open),"impl std::fmt::Debug for @id {fn fmt(&self,@f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{@f.",a);
  need(row[open+1]==="("&&row[open+2]===q(id)&&row[open+3]===")","debug name");
  const lines=[(method?"":"export function ")+"fmt("+(method?"":"self: "+id+", ")+a.f+": std.fmt.Formatter): std.fmt.Result {",
    "    return "+a.f+".debug_struct("+q(id)+")"];
  let i=open+4;
  while(row[i+1]==="field"){
    const key=row[i+8];
    need(fields.includes(key),"unsupported debug field");
    requireShape(row.slice(i,i+10),".field("+q(key)+",&self.@key)",{key});
    lines.push("        .field("+q(key)+", "+(method?"this":"self")+"."+key+")");
    i+=10;
  }
  requireShape(row.slice(i),".finish()}}",{});
  lines.push("        .finish()","}");
  return lines.map(l=>(method?"    ":"")+l).join("\n");
}

export function deferredDiagnostics(tokens:Row,index:()=>RecordIndex){
  if(!["FnOnce","debug_struct","DynSync","DynSend","Diag"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["type","struct","impl"]);
  if(!plan)return;
  const ctx=index(),a:Capture=Object.create(null),out:Row=[];
  const {items,notes}=plan,buffer=items[0].kind==="struct";
  const imports=plan.groups.flat().map(u=>{
    need(!u.glob&&u.path.at(-1)===u.local,"named diagnostic inputs");return u.local;
  });
  const expected=["DynSend","DynSync","MultiSpan","Diag","DiagCtxtHandle","Level","LintId",
    ...buffer?["Lint","Diagnostic","Any","NodeId","FxIndexMap"]:["HirId"]];
  need([...imports].sort().join()===expected.sort().join(),"diagnostic imports");
  let cursor=0;
  function next(nested=false){
    const item=items[cursor++];
    need(item&&item.d.vis===(item.kind==="impl"?"":"pub"),"deferred diagnostic declaration");
    const {attrs}=item.d;
    need(metadata(attrs)||item.kind==="struct"&&attrs.length===1&&shape(attrs[0],"derive(Default,Debug)"),
      "unsupported buffer attribute");
    out.push(...notes(item.at+(nested?item.d.start+1:item.d.row.length)));
    return item.d.row.slice(item.d.start);
  }
  if(!buffer){
    requireShape(next(),"type @slice=Box<[@record]>;",a);
    out.push(substitute("export type @slice = Box<@record[]>;",a));
    requireShape(next(),"struct @record {pub @lint:LintId,pub @id:HirId,pub @span:MultiSpan,pub @callback:Box<dyn "+
      sig+",&dyn std::any::Any"+tail+",>,}",a);
    checkMarkers(a);
    out.push(substitute("export type @record = {\n    @lint: LintId,\n    @id: HirId,\n    @span: MultiSpan,\n    @callback: Box<FnOnce<"+
        fun+", s: std.any.Any"+result+">"+markers+">,\n}",a));
    out.push(debug(next(),a.record,[a.lint,a.id,a.span],false));
    imports.push("Box","FnOnce","std");
  }else{
    const wrapper=next(true);
    requireShape(wrapper,"struct @wrapper(pub Box<dyn "+sig+",&dyn Any"+tail+",>,);",a);
    checkMarkers(a);
    // This verified one-field record constructor has no computation. Keep
    // it and its of() call together in the measured caller, outside the host.
    out.push("export type LintId = { lint: Lint };","const LintId = { of(lint: Lint) { return { lint } } };",
      substitute("export class @wrapper {",a),...notes(items[1].at).map(t=>"    "+t),
      substitute("    readonly callback;\n    constructor(callback: FnSlot<Box<("+fun+", s: Any"+result+")"+markers+">>) { this.callback = FnOnce(callback); }",a));
    out.push(debug(next(),a.wrapper,[],true));
    const from={wrapper:a.wrapper} as Capture;
    requireShape(next(),"impl<@D:for<'a> Diagnostic<'a>+@first+@second+'static> From<@D> for @wrapper{#[inline] fn from(@d:@D)->Self{Self(Box::new(|@cx,@level,_|@d.into_diag(@cx,@level)))}}",from);
    checkMarkers(from);
    out.push(substitute("    static from<@D extends Diagnostic"+markers+">(@d: @D) {\n        return new @wrapper({method: Box.new((@cx, @level, _) => @d.into_diag(@cx, @level))})\n    }\n}",from));
    const record=next(true);
    requireShape(record,"struct @record{pub @span:Option<MultiSpan>,pub @node:NodeId,pub @lint:LintId,pub @diag:@wrapper,}",a);
    out.push(substitute("export type @record = {",a));
    const start=items[cursor-1].at+items[cursor-1].d.start;
    for(const [key,type] of [["span","Option<MultiSpan>"],["node","NodeId"],["lint","LintId"],["diag",a.wrapper]]){
      out.push(...notes(start+record.indexOf(a[key])+1).map(t=>"    "+t),"    "+a[key]+": "+type+",");
    }
    out.push("}");
    requireShape(next(),"struct @storage{pub @map:FxIndexMap<NodeId,Vec<@record>>,}",a);
    out.push(substitute("export class @storage {\n    @map = new FxIndexMap<NodeId, Vec<@record>>();",a));
    const impl=next(true);
    requireShape(impl.slice(0,3),"impl @storage{",a);
    out.push(...queueMethods(impl,a,notes,items[cursor-1].at+items[cursor-1].d.start+3),"}");
    imports.splice(imports.indexOf("LintId"),1);
    imports.splice(imports.indexOf("FxIndexMap"),0,"FnSlot","FnOnce");
    imports.push("Box","std","Vec","Option","Some","Into");
  }
  need(cursor===items.length,"unexpected additional diagnostic declarations");
  out.push(...notes(Infinity));
  return 'import { '+imports.join(", ")+' } from '+q(inputs(ctx,buffer))+(buffer?";":"")+"\n"+out.join("\n");
}

function queueMethods(row:Row,a:Capture,notes:(end:number)=>Row,at:number){
  const out:Row=[],seen=new Set<string>();
  for(const d of members(row,2)){
    need(d.vis==="pub"&&metadata(d.attrs),"buffer method visibility");
    const r=d.row.slice(d.start),b:Capture={...a};
    delete b.first;delete b.second;
    let code:string;
    if(shape(r,"fn @method(&mut self,@item:@record){self.@map.entry(@item.@node).or_default().push(@item);}",b)){
      a.add=b.method;
      code="    @method(@item: @record) {\n        this.@map.entry(@item.@node).or_default().push(@item);\n    }";
    }else if(shape(r,"fn @method(&mut self,@id:NodeId)->Vec<@record>{self.@map.swap_remove(&@id).unwrap_or_default()}",b)){
      code="    @method(@id: NodeId): Vec<@record> {\n        return this.@map.swap_remove(@id).unwrap_or_default()\n    }";
    }else{
      need(a.add,"record insertion must precede adapters");
      const generic=r[2]==="<",any=r.includes("Any");
      const param=generic?"@F:"+sig+(any?",&dyn Any":"")+tail:"";
      const convert=!generic?"@cb.into()":"@wrapper(Box::new("+(any?"@cb":"|@cx,@level,_|@cb(@cx,@level)") +"))";
      requireShape(r,"fn @method"+(generic?"<"+param+",>":"")+
        "(&mut self,@l:&'static Lint,@node:NodeId,@span:impl Into<MultiSpan>,@cb:"+(generic?"@F":"impl Into<@wrapper>")+
        ",){self.@add(@record{@lint:LintId::of(@l),@node,@span:Some(@span.into()),@diag:"+convert+",});}",b);
      if(generic)checkMarkers(b);
      const bound=generic?"<@F extends ("+fun+(any?", s: Any":"")+result+")"+markers+">":"";
      const callback=!generic?"@cb.into()":"new @wrapper({"+(any?"direct":"lift")+": Box.new("+
        (any?"@cb":"(@cx, @level, _) => @cb(@cx, @level)") +")})";
      code="    @method"+bound+"(\n        @l: Lint, @node: NodeId, @span: Into<MultiSpan>, @cb: "+(generic?"@F":"Into<@wrapper>")+
        ",\n    ) {\n        this.@add({\n            @lint: LintId.of(@l),\n            @node,\n            @span: Some(@span.into()),\n            @diag: "+callback+",\n        });\n    }";
    }
    need(!seen.has(b.method),"duplicate buffer method");seen.add(b.method);
    const begin=notes(at+1);
    at+=d.row.length;
    const body=notes(at);
    code=substitute(code,b);
    if(body.length)code=code.replace("{\n","{\n"+body.map(t=>"        "+t).join("\n")+"\n");
    out.push(...begin.map(t=>"    "+t),code);
  }
  return out;
}
