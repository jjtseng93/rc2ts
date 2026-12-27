import type {RecordIndex,RecordScope} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {signature} from "./lint-handler";
import {primarySpan} from "./primary-span";
import {readDirective,visibility,type Directives} from "./use";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {top} from "./fragment";

function check(test:unknown,what:string):asserts test{
  if(!test)throw SyntaxError("unverified query aggregate "+what);
}

// The consumer gets a TyCtxt from its caller. Resolve all reads against
// the actual query table, map methods and field definitions before exposing
// a structural input. Neither query values nor spans are synthesized.
function queryInputs(tcx:RecordScope,p:Record<string,string>){
  const queries=tcx.find(["crate","queries"])?.owner.child("queries");
  const resolver=tcx.find(["crate","middle","resolve","ResolverGlobalCtxt"])?.owner;
  const accessor=tcx.find(["crate","hir","map"])?.owner.child("map");
  signature(queries,"query "+p.root+"(_: ()) -> &'tcx ResolverGlobalCtxt {");
  signature(queries,"query "+p.spanFn+"(def_id: DefId) -> Span {");
  const root=resolver?.source().items.get("ResolverGlobalCtxt")?.row;
  const field=root?.indexOf(p.table)??-1;
  check(root&&field>0&&shape(root.slice(field-1,field+9),"pub @name: FxIndexMap<LocalDefId,@item>,"),"query map");
  signature(tcx.find(["crate","query","IntoQueryKey"])?.owner,
    "impl IntoQueryKey<DefId> for LocalDefId { #[inline(always)] fn into_query_key(self)->DefId { self.to_def_id() } }");
  signature(tcx.find(["rustc_hir","def_id","LocalDefId"])?.owner,
    "pub struct LocalDefId { pub local_def_index: DefIndex, }");
  signature(tcx,"pub fn "+p.dcx+"(self) -> DiagCtxtHandle<'tcx> { self.sess.dcx() }");
  check(accessor,"HIR accessor");
  const row=accessor.source().tokens;
  const at=row.findIndex((s,i)=>s===p.lookup&&row[i-1]==="fn"&&row[i-2]==="pub");
  const decl=at<0?undefined:shape(row.slice(at-2,top(row,"{",at)),
    "pub fn @method(self,@arg: LocalDefId) -> Option<&'tcx @result>");
  check(decl,"lookup");
  const result=accessor.find([decl.result]);
  check(result?.kind==="struct"&&result.owner.local,"lookup result");
  const fields=result.owner.source().items.get(result.name)?.row;
  check(fields,"group fields");
  const index=result.owner.find(["LocalExpnId"]);
  check(index?.owner===tcx.find(["rustc_span","LocalExpnId"])?.owner&&index?.indexType,"integer group key");
  const k=fields.indexOf(p.group);
  check(k>=1&&shape(fields.slice(k-1,k+10),"pub @field: Option<(LocalExpnId,bool)>"),"group type");
  return [
    "export type Span={readonly lo:number;readonly hi:number};",
    "export interface TyCtxt {",
    "    "+p.root+"(): { "+p.table+": { keys(): Iterable<LocalDefId> } };",
    "    "+p.lookup+"(id: LocalDefId): { "+p.group+": readonly [number,boolean] | null } | null;",
    "    "+p.spanFn+"(id: LocalDefId): Span;",
    "    "+p.dcx+"(): { emit_err(value: {span: Span;message: string}): unknown };",
    "}","type LocalDefId={readonly local_def_index:number};","",
  ].join("\n");
}

export function queryAggregate(tokens:string[],get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("TyCtxt")||!tokens.includes("or_insert_with")||!tokens.includes("emit_err"))return;
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  const start=top(tokens,"{",i);
  const vis=visibility(tokens,i);
  if(!vis.scope)return;
  const p=shape(tokens.slice(vis.end,start),"fn @fn(@tcx: TyCtxt<'_>)");
  if(!p||groupEnd(tokens,start)!==tokens.length)return;
  const first=top(tokens,"for",start+1);
  if(!shape(tokens.slice(start+1,first),"let mut @map=FxIndexMap::default();",p))return;
  const end=groupEnd(tokens,top(tokens,"{",first));
  // Both operands are already boolean values here. The right operand is
  // a local binding, so the short-circuit form cannot lose a side effect.
  const op=tokens.slice(first,end).find((t,i)=>["&","|"].includes(t)&&tokens[first+i+1]==="=");
  check(op,"boolean reduction");
  requireShape(tokens.slice(first,end),`for &@id in @tcx.@root(()).@table.keys() {
    if let Some(@info)=@tcx.@lookup(@id) && let Some((@key,@flag))=@info.@group {
      @map.entry(@key).or_insert_with(|| (@init,@tcx.@spanFn(@id))).0 ${op}= @flag;
    }
  }`,p);
  requireShape(tokens.slice(end,-1),`for (_,(@condition,@span)) in @map {
    if @condition { @tcx.@dcx().emit_err(@diag { @span }); }
  }`,p);
  check(p.span==="span"&&/^(true|false)$/.test(p.init),"payload");
  const index=get(),scope=index.scope;
  const names=d.uses.map(u=>{
    const b=scope.find(u.path);
    check(!u.vis&&!u.glob&&!u.extern&&b?.name===u.local&&b.owner===scope.find([u.local])?.owner,"import");
    return u.local;
  });
  const tcx=scope.find(["TyCtxt"]),map=scope.find(["FxIndexMap"]);
  check(tcx?.owner.id==="rustc_middle::ty::context"&&map?.owner.id==="rustc_data_structures::fx"&&
    names.length===3&&["FxIndexMap","TyCtxt",p.diag].every(name=>names.includes(name)),"inputs");
  signature(map.owner,"pub type FxIndexMap<K,V> = indexmap::IndexMap<K,V,FxBuildHasher>;");
  for(const k of Object.values(p))if(k!=="true"&&k!=="false")typeName(k);
  const vars=[p.fn,p.tcx,p.map,p.id,p.info,p.key,p.flag,"Span",...names];
  check(new Set(vars).size===vars.length&&![p.tcx,p.span,p.diag].includes(p.condition),"shadowing");
  const msg=primarySpan(scope,[p.diag],tcx.owner.find(["rustc_span","Span"])?.owner);
  const inputs=index.inputs(scope,queryInputs(tcx.owner,p));
  index.provide(scope,"imports",[
    'export { FxIndexMap, primary_span as '+p.diag+' } from "@rc2ts/host";',
    'export type { TyCtxt, Span } from '+JSON.stringify(inputs)+';',"",
  ].join("\n"));
  return [
    'import { '+names.join(", ")+', Span } from '+JSON.stringify(index.relative(scope,"imports"))+';',"",
    "export function "+p.fn+"("+p.tcx+": TyCtxt) {",
    "    let "+p.map+" = FxIndexMap.default<number, {flag: boolean, span: Span}>();","",
    "    for (let "+p.id+" of "+p.tcx+"."+p.root+"()."+p.table+".keys()) {",
    "        let "+p.info+" = "+p.tcx+"."+p.lookup+"("+p.id+");",
    "        if ("+p.info+"?."+p.group+") {",
    "            let ["+p.key+", "+p.flag+"] = "+p.info+"."+p.group+";",
    "            "+p.map+".entry("+p.key+")",
    "                .or_insert_with(() => ({ flag: "+p.init+", span: "+p.tcx+"."+p.spanFn+"("+p.id+") }))",
    "                .flag "+op+op+"= "+p.flag+";",
    "        }","    }","",
    "    for (let { flag: "+p.condition+", "+p.span+" } of "+p.map+".values()) {",
    "        if ("+p.condition+") {",
    "            "+p.tcx+"."+p.dcx+"().emit_err("+p.diag+"("+p.span+", "+msg+"));",
    "        }","    }","}","",
  ].join("\n");
}
