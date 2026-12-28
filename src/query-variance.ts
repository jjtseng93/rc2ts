// A query formatted by zipping generic arguments with a borrowed slice,
// then emitted for crate and item attributes. Generic argument construction
// is shared with the instance query. Formatting dispatches on input values.
import {argumentBuilder} from "./argument-builder";
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {unitAttribute} from "./lint-find";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {ownerQueries} from "./query-attributes";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

function dependencies(scope:RecordScope,uses:Use[]){
  const imports=new Set(["std::fmt::Write","rustc_attr_ir::find_attr","rustc_hir::def::DefKind",
    "rustc_hir::def_id::LocalDefId","rustc_middle::ty::GenericArgs","rustc_middle::ty::TyCtxt"]);
  for(const u of uses){
    const b=scope.find(u.path);
    need(!u.glob&&u.local===u.path.at(-1)&&imports.delete(u.path.join("::"))&&
      (u.local==="find_attr"?scope.macro([u.local])?.owner===scope.macro(u.path)?.owner:
        b&&sameBinding(scope.find([u.local]),b)),"unresolved query import "+u.local);
  }
  need(!imports.size&&["String","format","write"].every(k=>scope.prelude(k)),"formatting prelude");
  const {queries}=ownerQueries(scope),g=scope.find(["GenericArgs"]),def=scope.find(["DefKind"]);
  const d=def?.owner.source().items.get(def.name),err=scope.find(["TyCtxt"])?.owner.find(["DiagCtxtHandle"])?.owner;
  need(g&&def?.owner.id==="rustc_hir::def"&&d&&d.row[d.start]==="enum"&&
    sameBinding(queries.find(["DefKind"]),def)&&scope.find(["LocalDefId"])?.owner.id==="rustc_span::def_id",
    "definition types");
  const variance=queries.find(["ty","Variance"]);
  need(variance?.kind==="enum"&&variance.owner.id==="rustc_type_ir","variance type");
  signature(variance.owner,"impl fmt::Debug for Variance{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{");
  signature(scope.find(["LocalDefId"])?.owner,"impl From<LocalDefId> for DefId{");
  signature(scope.find(["LocalDefId"])?.owner,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  const kinds=variants(d.row.slice(d.row.indexOf("{")+1,-1));
  const hir=scope.find(["rustc_middle","hir"])?.owner.child("hir");
  signature(queries,"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems{");
  signature(queries,"query def_kind(def_id:DefId)->DefKind{");
  signature(hir,"pub fn owners(&self)->impl Iterator<Item=OwnerId>{");
  signature(hir,"pub fn opaques(&self)->impl Iterator<Item=LocalDefId>{");
  signature(hir?.child("map"),"pub fn hir_krate_attrs(self)->&'tcx [Attribute]{");
  signature(scope.find(["rustc_hir","OwnerId"])?.owner,"pub struct OwnerId{pub def_id:LocalDefId,}");
  signature(err,"pub fn span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->ErrorGuaranteed{");
  signature(err,"pub fn span_delayed_bug(self,sp:impl Into<MultiSpan>,msg:impl Into<Cow<'static,str>>,)->ErrorGuaranteed{");
  return {queries,g,kinds};
}

function distinct(...names:string[]){
  need(new Set(names.map(typeName)).size===names.length,"shadowed query input");
}
function formatSlice(row:Row,queries:RecordScope){
  const c=new MethodSyntax(row);
  c.need("fn");
  const fn=typeName(c.take()),args=shape(c.group("("),"@cx:TyCtxt<'_>,@def:LocalDefId");
  need(args,"formatting arguments");
  const {cx,def}=args;
  c.need("->","String","{","let");
  const list=typeName(c.take());c.need("=",cx,".");
  const query=typeName(c.take());
  signature(queries,"query "+query+"(def_id:DefId)->&'tcx [ty::Variance]{");
  c.need("(",def,")",";","let");
  const generics=typeName(c.take());c.need("=","GenericArgs","::");
  const build=typeName(c.take());
  c.need("(",cx,",",def,")",";","let","mut");
  const ret=typeName(c.take());
  c.need("=","String","::","with_capacity","(");
  const start=c.take();c.need("+");
  const size=c.take();need([start,size].every(x=>/^[1-9][0-9]{0,5}$/.test(x)),"bounded capacity");
  c.need("*",list,".","len","(",")",")",";",ret,".","push","(","'['",")",";","for");
  const pat=shape(c.group("("),"@arg,@item");need(pat,"zip bindings");
  const {arg,item}=pat;
  distinct(cx,def,list,generics,ret,arg,item,"String","GenericArgs","std");
  c.need("in",generics,".","iter","(",")",".","zip","(",list,".","iter","(",")",")","{","write","!","(",ret,",");
  const text=stringToken(c.take());
  need(text==="{"+arg+"}: {"+item+":?}, ","display and debug substitution");
  c.need(")",".","unwrap","(",")",";","}","if","!",list,".","is_empty","(",")","{");
  for(let i=0;i<2;i++)c.need(ret,".","pop","(",")",";");
  c.need("}",ret,".","push","(","']'",")",";",ret,"}");c.done();
  return {fn,build,query,lines:[
    `function ${fn}(${cx}: TyCtxt, ${def}: LocalDefId): string {`,
    `    let ${list} = ${cx}.${query}(${def});`,
    `    let ${generics} = GenericArgs.${build}(${cx}, ${def});`,
    `    let ${ret} = String.with_capacity(${start} + ${size} * ${list}.length);`,
    `    ${ret}.push('[');`,
    `    std.iter.zip(${generics}.items, ${list}).for_each((${arg}, ${item}) => {`,
    `        ${ret}.push_str(${arg}.value.display() + ": " + ${item}.debug() + ", ");`,
    "    });",`    if (${list}.length) {`,`        ${ret}.pop();`,`        ${ret}.pop();`,"    }",
    `    ${ret}.push(']');`,`    return ${ret}.value;`,"}"]};
}

function attribute(c:MethodSyntax,scope:RecordScope,cx:string,id:string){
  c.need("find_attr","!");
  const args=c.group("("),m=shape(args,cx+","+id+",@key");
  need(m,"unit attribute");
  return {name:typeName(m.key),tag:unitAttribute(scope,"find_attr",args,cx,id,m.key)};
}

function visitor(row:Row,scope:RecordScope,m:ReturnType<typeof dependencies>,format:string){
  const c=new MethodSyntax(row);
  c.need("pub","(","crate",")","fn");
  const fn=typeName(c.take());c.need("(");
  const cx=typeName(c.take());c.need(":","TyCtxt","<","'","_",">",")","{","let");
  const items=typeName(c.take());
  c.need("=",cx,".","hir_crate_items","(","(",")",")",";","if");
  const a=attribute(c,scope,cx,"crate");
  c.need("{","for");
  const opaque=typeName(c.take());
  const emit=(id:string,owner:boolean)=>{
    c.need(cx,".","dcx","(",")",".","span_err","(",cx,".","def_span","(",id,")",",",format,"(",cx,",",id);
    if(owner)c.need(".","def_id");
    c.need(")",")",";");
    return `${cx}.dcx().span_err(${cx}.def_span(${id}), ${format}(${cx}, ${id}${owner?".def_id":""}));`;
  };
  c.need("in",items,".","opaques","(",")","{");
  const first=emit(opaque,false);
  c.need("}","}","for");
  const id=typeName(c.take());
  c.need("in",items,".","owners","(",")","{","if","!");
  const b=attribute(c,scope,cx,id);
  c.need("{","continue",";","}","match",cx,".","def_kind","(",id,")","{");
  const cases=new Set<string>();
  do{
    c.need("DefKind","::");
    const name=typeName(c.take()),v=m.kinds.get(name);
    need(v&&!v.fields&&!v.tuple&&!cases.has(name),"expected unit definition");
    cases.add(name);
  }while(c.accept("|"));
  c.need("=>","{");
  const second=emit(id,true);
  c.need("}");
  const kind=typeName(c.take());
  c.need("=>","{","let");
  const msg=typeName(c.take());
  c.need("=","format","!","(");
  const text=stringToken(c.take());c.need(",","rustc_span","::","sym","::");
  const symbol=scope.find(["rustc_span","sym",c.take()]);
  const debug="{"+kind+":?}";
  need(symbol?.owner.id==="rustc_span::symbol::sym_generated"&&symbol.symbolValue!==undefined&&text?.endsWith(debug)&&
    text.indexOf("{}")>=0&&!/[{}]/.test(text.replace("{}","").replace(debug,"")),"delayed bug format");
  const prefix=text!.slice(0,-debug.length).replace("{}",()=>symbol.symbolValue!);
  c.need(",",")",";",cx,".","dcx","(",")",".","span_delayed_bug","(",cx,".","def_span","(",id,")",",",msg,")",";","}","}","}","}");
  c.done();
  const local=[fn,format,cx,items,a.name,b.name,"find_attr","find_crate_attr","String","std","GenericArgs"];
  distinct(...local,opaque);distinct(...local,id,kind,msg);
  return {a,b,lines:[
    `export function ${fn}(${cx}: TyCtxt) {`,
    `    let ${items} = ${cx}.hir_crate_items();`,"",
    `    if (find_crate_attr(${cx}, "crate", ${a.name})) {`,
    `        for (let ${opaque} of ${items}.opaques()) {`,
    "            "+first,"        }","    }","",
    `    for (let ${id} of ${items}.owners()) {`,
    `        if (!find_attr(${cx}, ${id}, ${b.name})) {`,"            continue;","        }","",
    `        let ${kind} = ${cx}.def_kind(${id});`,
    `        switch (${kind}.tag) {`,
    ...[...cases].map(name=>'            case '+JSON.stringify(name)+':'),
    "                "+second,"                break;","            default: {",
    `                let ${msg} = ${JSON.stringify(prefix)} + ${kind}.debug();`,
    `                ${cx}.dcx().span_delayed_bug(${cx}.def_span(${id}), ${msg});`,
    "            }","        }","    }","}"]};
}

export function varianceQuery(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  if(!get||!tokens.includes("zip")||!tokens.includes("find_attr")||!tokens.includes("span_delayed_bug"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==2)return;
  const ctx=get(),{scope}=ctx,{items:[f,g],notes}=plan;
  const model=dependencies(scope,plan.groups.flat()),fmt=formatSlice(f.d.row,model.queries);
  const visit=visitor(g.d.row,scope,model,fmt.fn);
  const api=argumentBuilder(ctx,model.queries,model.g,fmt.build);
  const generic=ctx.relative(model.g.owner).replace(/\/([^/]+)$/,"/@$1");
  const spec=ctx.inputs(scope,`import type * as ty from "${generic}";
interface Display { display(): string }
interface Debug { debug(): string }
interface DefKind extends Debug {
    readonly tag: ${[...model.kinds.keys()].map(k=>JSON.stringify(k)).join(" | ")};
}
interface Span { readonly lo: number; readonly hi: number }
type Attribute = { readonly tag: 0; readonly v0: number | { readonly tag: number } } | { readonly tag: 1 | 2 };
export interface LocalDefId extends ty.Into<ty.DefId> { readonly local_def_index: number }
interface OwnerId {
    readonly def_id: LocalDefId;
    get_attrs(tcx: TyCtxt): readonly Attribute[];
}
export interface TyCtxt extends ty.TyCtxt<Display> {
    ${fmt.query}(id: LocalDefId): readonly Debug[];
    hir_crate_items(): { opaques(): Iterable<LocalDefId>; owners(): Iterable<OwnerId> };
    hir_krate_attrs(): readonly Attribute[];
    def_span(id: LocalDefId | OwnerId): Span;
    def_kind(id: OwnerId): DefKind;
    dcx(): { span_err(span: Span, message: string): void; span_delayed_bug(span: Span, message: string): void };
}
`);
  const preamble=notes(f.at);
  for(const [at,line] of [[f.d.row.indexOf("mut")-1,3],[f.d.row.indexOf("if"),8]] as const){
    const comments=notes(f.at+at+1).map(comment=>"    "+comment);
    fmt.lines[line]=[...comments,fmt.lines[line]].join("\n");
  }
  return [...preamble,`import { BufferString as String, std, find_attr, find_crate_attr } from "${compat}";`,
    `import type { LocalDefId, TyCtxt } from "${spec}";`,`import { GenericArgs } from "${api.generic}";`,"",
    ...[visit.a,visit.b].map(a=>"const "+a.name+" = "+a.tag+";"),"",
    ...notes(g.at),...fmt.lines,"",...notes(Infinity),...visit.lines,""].join("\n");
}
