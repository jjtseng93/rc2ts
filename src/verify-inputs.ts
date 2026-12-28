import {bind,inside,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,recordFields,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const q=JSON.stringify;
export function oncePredicate(ctx:RecordIndex,b:RecordBinding){
  const {owner:s}=b,d=decl(b);
  need(s.find(["OnceLock"])?.external==="std::sync::once_lock::OnceLock"&&
    s.find(["std","env","var_os"])?.external==="std::env::var_os"&&s.primitive("bool"),"once predicate imports");
  const use="use std::sync::OnceLock;";
  signature(s,use);
  const a=read(d.row,`
    pub fn @test()->bool{
      static @key:OnceLock<bool>=OnceLock::new();
      *@key.get_or_init(||std::env::var_os(@@variable).is_some())
    }`);
  const variable=stringToken(a.variable[0]);
  need(variable!==undefined&&variable.length>0&&!variable.includes("=")&&!variable.includes("\0"),"environment key");
  const rust=use+d.row.join(" ");
  const ts='import { OnceLock, std, bool } from "@rc2ts/sync";\n'+print(a,`let cache: OnceLock<bool>;
export function @test(): bool {
    const @key: OnceLock<bool> = cache ??= OnceLock.new();
    return @key.get_or_init(() => std.env.var_os(`)+q(variable)+").is_some());\n}\n";
  const report=checkSimilarity(s.id+"::"+b.name,rust,ts);
  return {rust,ts,report,body:ts.slice(ts.indexOf("\n")+1)};
}

// The type used by the producer of a query result and by its verifier
// must agree. The data words are compared by value, never by JS identity.
export function fingerprintType(b:RecordBinding){
  const {owner,name}=b;
  if(name==="Fingerprint"&&b.kind==="struct"){
    signature(owner,"#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy)]#[repr(C)]pub struct Fingerprint(u64,u64);");
    return "export type Fingerprint = readonly [bigint, bigint];\n";
  }
  if(name==="StableHashState"&&b.kind==="struct"){
    signature(owner,"pub fn stable_hash_controls(&self)->StableHashControls{self.stable_hash_controls}");
    signature(binding(owner,"StableHashControls","struct").owner,"pub struct StableHashControls{pub hash_spans:bool,}");
    return "export interface StableHashState<L> { stable_hash_controls(): { hash_spans: boolean }; }\n";
  }
}

// Only named String substitutions are admitted. Generate accesses to
// declared fields, preserving repeated notes and literal Unicode text.
function message(text:string,keys:Set<string>){
  const pieces:string[]=[];
  let i=0;
  while(i<text.length){
    const open=text.indexOf("{",i),end=open<0?text.length:open;
    const literal=text.slice(i,end);
    need(!literal.includes("}"),"unmatched diagnostic brace");
    if(literal)pieces.push(q(literal));
    if(open<0)break;
    const close=text.indexOf("}",open),key=text.slice(open+2,close);
    need(close>open+2&&text[open+1]==="$"&&keys.has(key),"unknown diagnostic field");
    pieces.push("String(fields."+memberName(key)+")");
    i=close+1;
  }
  return pieces.length?pieces.join(" + "):'""';
}
function diagnostic(ctx:RecordIndex,id:string,keys:Set<string>){
  const b=find(ctx.scope,"crate::diagnostics::"+id),d=decl(b);
  const [derive,...attrs]=d.attrs;
  need(b.kind==="struct"&&d.vis&&derive&&bind(derive,"derive(Diagnostic)")&&
    b.owner.macro(["Diagnostic"])?.owner.id==="rustc_macros","diagnostic derive");
  const head=d.row.slice(d.start+2);
  if(keys.size){
    const fields=recordFields(inside(head));
    need(fields.size===keys.size&&[...fields.values()].every(f=>
      f.vis==="pub"&&keys.has(f.name)&&f.type.join("")==="String"&&!f.initial),"diagnostic arguments");
  }else need(head.join("")===";","unit diagnostic");
  const parts=attrs.map((attr,i)=>{
    const a=read(attr,i?"note(@@text)":"diag(@@text)"),text=stringToken(a.text[0]);
    need(text!==undefined,"diagnostic literal");
    return message(text,keys);
  });
  need(parts.length,"missing diagnostic");
  const data="{ kind: "+q(id)+" as const, message: "+parts[0]+", notes: ["+parts.slice(1).join(", ")+"], unit: undefined, fields }";
  return {owner:b.owner,emit:keys.size?id+"(fields: errors."+id+") { return "+data+"; }":
    id+": "+data.replace(", unit: undefined, fields }",", unit: new errors."+id+"(), fields: undefined }")};
}

export function verifyInputs(ctx:RecordIndex,a:Captures){
  const {scope}=ctx,cx=binding(scope,"TyCtxt","struct"),state=binding(scope,"StableHashState","struct");
  const fp=binding(scope,"Fingerprint","struct"),graph=binding(scope,"DepGraphData","struct");
  const index=binding(scope,"SerializedDepNodeIndex","struct"),node=binding(graph.owner,"DepNode","struct");
  same(scope,"crate::dep_graph::"+graph.name,graph);
  same(scope,"crate::dep_graph::"+index.name,index);
  same(scope,"crate::ty::TyCtxt",cx);
  same(scope,"crate::ich::StableHashState",state);
  same(scope,"rustc_data_structures::fingerprint::Fingerprint",fp);
  same(graph.owner,index.name,index);
  same(graph.owner,fp.name,fp);
  same(cx.owner,state.name,state);
  need(index.indexType&&index.indexMax&&scope.find(["Cell"])?.external==="core::cell::Cell"&&
    scope.primitive("bool")&&["thread_local","format","panic","Option","String","Fn"].every(k=>scope.prelude(k))&&
    ["thread_local","format","panic"].every(k=>!scope.macro([k])),"verification prelude");
  const trace=scope.find(["instrument"]);
  need(trace?.external==="tracing::instrument"||scope.macro(["instrument"])?.owner.id==="tracing_attributes","instrument");
  signature(fp.owner,"impl Fingerprint{pub const ZERO:Fingerprint=Fingerprint(0,0);");
  signature(node.owner,"impl fmt::Debug for DepNode{");
  signature(graph.owner,"pub fn data(&self)->Option<&DepGraphData>");
  signature(graph.owner,"pub fn is_index_green(&self,prev_index:SerializedDepNodeIndex)->bool");
  signature(graph.owner,"pub fn prev_value_fingerprint_of(&self,prev_index:SerializedDepNodeIndex)->Fingerprint");
  signature(graph.owner,"pub(crate)fn prev_node_of(&self,prev_index:SerializedDepNodeIndex)->&DepNode");
  signature(cx.owner,"pub dep_graph:DepGraph,");
  signature(cx.owner,"pub fn with_stable_hashing_context<R>(self,f:impl FnOnce(StableHashState<'_>)->R)->R");
  signature(cx.owner,"pub fn dcx(self)->DiagCtxtHandle<'tcx>");
  signature(find(cx.owner,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  const local=binding(scope,"LOCAL_CRATE","const");
  signature(local.owner,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(cx.owner.find(["crate","queries"])?.owner.child("queries"),"query crate_name(_:CrateNum)->Symbol");
  const from=binding(scope,a.from[0],"fn");
  same(scope,"rustc_session::utils::"+from.name,from);
  oncePredicate(ctx,from);
  const first=diagnostic(ctx,typeName(a.first[0]),new Set());
  const last=diagnostic(ctx,typeName(a.last[0]),new Set([a.cmd[0],a.node[0]]));
  need(first.owner===last.owner&&a.first[0]!==a.last[0],"diagnostic source");
  const inputs=`import * as errors from ${q(ctx.link(first.owner))};
import type { Option } from "@rc2ts/compat";
export { Option, record_ne, Cell, span as instrument, type bool } from "@rc2ts/compat";
export { panicDebug as panic } from "@rc2ts/sync";
export { ${from.name} } from ${q(ctx.link(from.owner))};
export type String = string;
export const LOCAL_CRATE = 0;

export const crate = {
    diagnostics: {
        ${first.emit},
        ${last.emit},
    }
};
export type Diagnostic = typeof crate.diagnostics.${a.first[0]} | ReturnType<typeof crate.diagnostics.${a.last[0]}>;
export type SerializedDepNodeIndex = import("@rc2ts/collections").Index<"SerializedDepNodeIndex">;
${fingerprintType(fp)}${fingerprintType(state)}
export interface DepGraphData {
    is_index_green(index: SerializedDepNodeIndex): boolean;
    prev_value_fingerprint_of(index: SerializedDepNodeIndex): Fingerprint;
    prev_node_of(index: SerializedDepNodeIndex): { debug(): string };
}
export interface TyCtxt<L> {
    dep_graph: { data(): ReturnType<typeof Option<DepGraphData>> };
    with_stable_hashing_context<R>(f: (hcx: StableHashState<unknown>) => R): R;
    dcx(): { emit_err(error: Diagnostic): void };
    crate_name(id: number): string;
}
`;
  ctx.provide(scope,"imports",inputs);
}
