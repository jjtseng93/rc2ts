// A DOT writer uses a real graph builder and a checked chain of Rust str
// replacements. Only constructor-created places with zero projections can
// collapse to the debug format of their local index.
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {method} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

function escapeFunction(ctx:RecordIndex,alias:string,name:string){
  const symbol=ctx.scope.find([alias,name]),s=symbol?.owner;
  need(symbol&&s?.local&&symbol.name===name&&symbol.kind==="fn"&&s.primitive("str")&&s.prelude("String"),
    "unresolved string replacement function");
  const d=s.source().items.get(name),fn=d&&method(d);
  need(d&&fn?.body&&d.vis==="pub"&&!d.attrs.length&&d.row[d.start]==="fn"&&
    !fn.generics.length&&!fn.predicates.length&&!fn.receiver&&fn.params.length===1&&
    fn.params[0].type.join("")==="&str"&&fn.result.join("")==="String","expected simple str function");
  const arg=typeName(fn.params[0].name),c=new MethodSyntax(fn.body);
  c.need(arg);
  const code=["export function "+name+"("+arg+": string): string {","    return "+arg];
  while(c.peek()){
    c.need(".","replace","(");
    const token=c.take();
    need(token.startsWith("'")&&token.endsWith("'"),"expected replacement char");
    const key=decodeRustString(token.slice(1,-1));
    c.need(",");
    const text=stringToken(c.take());
    need([...key].length===1&&text!==undefined,"replacement literals");
    c.need(")");
    // JS recognizes special replacement patterns beginning with '$'.
    code.push("        .replaceAll("+JSON.stringify(key)+", "+JSON.stringify(text.split("$").join("$$"))+")");
  }
  need(code.length>2,"missing string transformation");
  const ts=code.join("\n")+";\n}\n";
  checkSimilarity(s.id+"::"+name,d.row.join(" "),ts);
  return {s,ts,key:"string."+name,spec:"@/"+s.id.replaceAll("::","/")+"/"+name};
}

function localPlace(root:RecordScope){
  const pretty=root.child("pretty"),stmt=root.child("statement");
  need(pretty&&stmt&&root.orderedIndex?.(["Local"])&&sameBinding(stmt.find(["Place"]),binding(root,"Place","struct"))&&
    sameBinding(pretty.find(["Place"]),binding(root,"Place","struct")),"unresolved place");
  signature(root,'#[debug_format="_{}"]pub struct Local{const RETURN_PLACE=0;}');
  signature(stmt,"impl From<Local> for Place<'_>{#[inline] fn from(local:Local)->Self{Place{local,projection:List::empty()}}}");
  signature(stmt,"pub fn as_ref(&self)->PlaceRef<'tcx>{PlaceRef{local:self.local,projection:self.projection}}");
  const list=binding(stmt,"List","type").owner;
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"impl_list_empty!((),());");
  signature(list,"static EMPTY:ListSkeleton<$header_ty,MaxAlign>=ListSkeleton{header:$header_init,len:0,data:[]};");
  signature(pretty,"impl Debug for Place<'_>{fn fmt(&self,fmt:&mut Formatter<'_>)->fmt::Result{self.as_ref().fmt(fmt)}}");
  signature(pretty,`impl Debug for PlaceRef<'_>{fn fmt(&self,fmt:&mut Formatter<'_>)->fmt::Result{
    pre_fmt_projection(self.projection,fmt)?;write!(fmt,"{:?}",self.local)?;post_fmt_projection(self.projection,fmt)
  }}`);
  for(const [name,suffix] of [["pre_fmt_projection",".rev()"],["post_fmt_projection",""]]){
    const decl=pretty.source().items.get(name),f=decl&&method(decl);
    need(f?.body&&!f.decl.attrs.length,"projection formatter");
    const loop=new MethodSyntax(f.body);
    loop.need(...rustTokens("for &elem in projection.iter()"+suffix));
    loop.group("{");
    loop.need("Ok","(","(",")",")");
    loop.done();
  }
}

function caller(s:RecordScope){
  const root=binding(s,"Body","struct").owner,ty=binding(s,"TyCtxt","struct").owner;
  const core=root.parent?.(),query=core?.child("queries"),types=core?.child("ty");
  need(root.id==="rustc_middle::mir"&&ty.id==="rustc_middle::ty::context"&&types&&
    sameBinding(s.find(["Place"]),binding(root,"Place","struct")),"MIR and type contexts");
  localPlace(root);
  signature(query,"query mir_keys(_:())->&'tcx rustc_data_structures::fx::FxIndexSet<LocalDefId>{");
  for(const name of ["mir_for_ctfe","optimized_mir"])signature(query,"query "+name+"(key:DefId)->&'tcx mir::Body<'tcx>{");
  signature(types,"pub fn is_const_fn(self,def_id:impl IntoQueryKey<DefId>)->bool{");
  signature(ty,"pub fn is_trivial_const(self,def_id:impl IntoQueryKey<DefId>)->bool{");
  signature(types,"pub fn instance_mir(self,instance:ty::InstanceKind<'tcx>)->&'tcx Body<'tcx>{");
  const item=s.find(["ty","InstanceKind"]);
  need(item&&sameBinding(types.find(["InstanceKind"]),item),"unresolved instance kind");
  signature(item.owner,"pub enum InstanceKind<'tcx>{Item(DefId),");
  signature(binding(root,"DefId").owner,"impl LocalDefId{#[inline] pub fn to_def_id(self)->DefId{");
  signature(types.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String{");
  signature(root,"pub fn args_iter(&self)->impl Iterator<Item=Local>+ExactSizeIterator+use<>{");
  signature(root,"pub fn vars_and_temps_iter(&self,)->impl DoubleEndedIterator<Item=Local>+ExactSizeIterator{");
  signature(root,"pub fn return_ty(&self)->Ty<'tcx>{");
  for(const field of ["local_decls:IndexVec<Local,LocalDecl<'tcx>>","var_debug_info:Vec<VarDebugInfo<'tcx>>",
    "ty:Ty<'tcx>","mutability:Mutability","name:Symbol","value:VarDebugInfoContents<'tcx>"])signature(root,"pub "+field+",");
  signature(root,"impl<'tcx> Debug for VarDebugInfoContents<'tcx>{");
  signature(binding(root,"Mutability").owner,"pub fn is_mut(self)->bool{");
  const options=binding(ty,"Session").owner.find(["config","Options"])?.owner;
  signature(options,"graphviz_font:String=(");
  signature(options,"graphviz_dark_mode:bool=(");
}

export function dotInputs(ctx:RecordIndex,alias:string,escape:string,builder:string){
  const s=ctx.scope,dep=binding(s,builder,"fn").owner,spec=ctx.relative(dep);
  need(/^\.\/\w+$/.test(spec)&&dep.parent?.()===binding(s,"Body").owner&&
    ctx.load(dep)?.includes("export function "+builder+"<"),"untranslated graph builder");
  signature(dep,"pub(crate) fn "+builder+"<'tcx>(tcx:TyCtxt<'tcx>,body:&Body<'_>)->Graph{");
  need(["std::fmt::Debug","core::fmt::Debug"].includes(s.find(["Debug"])?.external??""),"unresolved Debug");
  const settings=s.find(["GraphvizSettings"]),api=s.find(["Write"]);
  need(s.find(["io"])?.external==="std::io"&&["std::io::Write","core::io::write::Write"].includes(api?.external??"")&&
    (settings?.external==="gsgdt::GraphvizSettings"||settings?.owner.registry==="gsgdt-0.1.2"&&
      settings.owner.id==="gsgdt::graph"&&settings.kind==="struct"),"unresolved DOT imports");
  if(!settings.external){
    const tokens=settings.owner.packageTokens?.();
    const layout=rustTokens("pub struct GraphvizSettings {pub graph_attrs:Option<String>,pub node_attrs:Option<String>,pub edge_attrs:Option<String>,pub graph_label:Option<String>,}");
    need(tokens?.some((t,i)=>t==="pub"&&layout.every((v,j)=>tokens[i+j]===v)),"invalid drawing settings");
  }
  need(["Some","Vec","String","Ok"].every(id=>s.prelude(id))&&["write","writeln","format","vec"].every(id=>!s.macro([id])),
    "invalid DOT prelude");
  caller(s);
  const html=escapeFunction(ctx,alias,escape);
  const types=ctx.inputs(s,[
    'import type { Body as Base, DefId, TyCtxt as Context } from "./@'+spec.slice(2)+'";',
    'type Debug = import("@rc2ts/collections").debug_fmt.Debug;',
    "interface LocalDefId { to_def_id(): DefId }",
    "export type Body<T> = Base<T> & {",
    "    args_iter(): Iterable<number>;",
    "    vars_and_temps_iter(): Iterable<number>;",
    "    local_decls: {at(local: number): {mutability: {is_mut(): boolean}; ty: Debug}};",
    "    return_ty(): Debug;",
    "    var_debug_info: readonly {name: string; value: Debug}[];",
    "};",
    "export type TyCtxt<T> = Context<T> & {",
    "    sess: {opts: {unstable_opts: {graphviz_font: string; graphviz_dark_mode: boolean}}};",
    "    mir_keys(): readonly LocalDefId[];",
    "    is_trivial_const(id: LocalDefId): boolean;",
    "    is_const_fn(id: LocalDefId): boolean;",
    "    optimized_mir(id: LocalDefId): Body<T>;",
    "    mir_for_ctfe(id: LocalDefId): Body<T>;",
    '    instance_mir(instance: {tag: "Item"; data: DefId}): Body<T>;',
    "    def_path_str(id: DefId): string;",
    "};","",
  ].join("\n"));
  ctx.provide(html.s,html.key,html.ts,html.spec);
  return {types,builder:spec,html:html.spec};
}
