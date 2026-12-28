// Rust's recursive name writer is shared by qualified paths and the LLVM scope cache.
// Read the complete match table from the active source. Neither spelling nor the
// order of the two nested enum types can stand in for a discriminant.
import {ensure} from "./body-inputs";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordScope,RecordIndex} from "./record-index";
import {parts} from "./item-syntax";
import {checkSimilarity} from "./similarity";
import {requireShape} from "./record-repetitions";

const q=JSON.stringify;
function labels(names:RecordScope) {
  const hir=definition(names,"CoroutineKind","enum","rustc_hir::hir");
  for(const kind of ["CoroutineSource","CoroutineDesugaring"])definition(names,kind,"enum",hir.id);
  signature(hir,"Desugared(CoroutineDesugaring,CoroutineSource),Coroutine(Movability),");
  const form=(name:string)=>{
    const row=hir.source().items.get(name)!.row;
    return parts(row.slice(row.indexOf("{")+1,-1),true).map(p=>{
      ensure(p.length===1,"expected nullary coroutine variant");
      return p[0];
    });
  };
  const sources=form("CoroutineSource"),kinds=form("CoroutineDesugaring");
  const table=names.source().items.get("coroutine_kind_label")!.row;
  const start=table.indexOf("match");
  requireShape(table.slice(0,start+3),`fn coroutine_kind_label(coroutine_kind:Option<CoroutineKind>)->&'static str {
    use CoroutineDesugaring::*;use CoroutineKind::*;use CoroutineSource::*;match coroutine_kind {`,{});
  const arms=parts(table.slice(start+3,-2),true),values=new Map<string,string>();
  for(const arm of arms) {
    const label=arm.at(-1)!;
    ensure(/^"[a-z_]+"$/.test(label),"expected string labels");
    const a:Record<string,string>=Object.create(null);
    if(arm[0]==="None")requireShape(arm,"None=>"+label,{});
    else if(arm[2]==="Coroutine")requireShape(arm,"Some(Coroutine(_))=>"+label,{});
    else requireShape(arm,"Some(Desugared(@kind,@source))=>"+label,a);
    const key=a.kind?a.kind+"."+a.source:arm[0]==="None"?"None":arm[2];
    ensure(!values.has(key),"duplicate coroutine label");values.set(key,label);
  }
  const at=(key:string)=>{
    const label=values.get(key);ensure(label,"unknown coroutine "+key);return label;
  };
  ensure(values.size===kinds.length*sources.length+2,"unknown coroutine arm");
  const cases=kinds.map(kind=>`        case ${q(kind)}: switch (coroutine_kind.source) {
${sources.map(src=>`            case ${q(src)}: return ${at(kind+"."+src)};`).join("\n")}
        }`);
  return {
    fields:`export type CoroutineKind = { tag: "Coroutine" }
    | { tag: "Desugared"; desugaring: ${kinds.map(k=>q(k)).join(" | ")}; source: ${sources.map(k=>q(k)).join(" | ")} };`,
    code:`function coroutine_kind_label(coroutine_kind: Option<CoroutineKind>): string {
    if (coroutine_kind === null) return ${at("None")};
    if (coroutine_kind.tag === "Coroutine") return ${at("Coroutine")};
    switch (coroutine_kind.desugaring) {
${cases.join("\n")}
    }
}`
  };
}

export function writeNames(ctx:RecordIndex,names:RecordScope) {
  const defs=definition(names,"DefPathData","enum","rustc_hir_id::definitions");
  definition(names,"DisambiguatedDefPathData","struct",defs.id);
  definition(names,"DefPathDataName","enum",defs.id);
  signature(defs,"pub struct DefKey {pub parent:Option<DefIndex>,pub disambiguated_data:DisambiguatedDefPathData,}");
  signature(defs,"pub struct DisambiguatedDefPathData {pub data:DefPathData,pub disambiguator:u32,}");
  signature(defs,"pub fn name(&self)->DefPathDataName");
  const captures=labels(names);
  signature(names,`pub fn push_item_name(tcx:TyCtxt<'_>,def_id:DefId,qualified:bool,output:&mut String){
    let def_key=tcx.def_key(def_id);
    if qualified && let Some(parent)=def_key.parent{
      push_item_name(tcx,DefId{krate:def_id.krate,index:parent},true,output);
      output.push_str("::");
    }
    push_unqualified_item_name(tcx,def_id,def_key.disambiguated_data,output);
  }`);
  signature(names,`fn push_disambiguated_special_name(label:&str,disambiguator:u32,cpp_like_debuginfo:bool,output:&mut String,){
    if cpp_like_debuginfo { write!(output,"{label}\${disambiguator}").unwrap(); }
    else { write!(output,"{{{label}#{disambiguator}}}").unwrap(); }
  }`);
  signature(names,`fn push_unqualified_item_name(tcx:TyCtxt<'_>,def_id:DefId,disambiguated_data:DisambiguatedDefPathData,output:&mut String,){
    match disambiguated_data.data{
      DefPathData::CrateRoot=>{output.push_str(tcx.crate_name(def_id.krate).as_str());}
      DefPathData::Closure=>{
        let label=coroutine_kind_label(tcx.coroutine_kind(def_id));
        push_disambiguated_special_name(label,disambiguated_data.disambiguator,cpp_like_debuginfo(tcx),output,);
      }
      _=>match disambiguated_data.data.name(){
        DefPathDataName::Named(name)=>{output.push_str(name.as_str());}
        DefPathDataName::Anon{namespace}=>{
          push_disambiguated_special_name(namespace.as_str(),disambiguated_data.disambiguator,cpp_like_debuginfo(tcx),output,);
        }
      },
    };
  }`);
  signature(names,"pub fn cpp_like_debuginfo(tcx:TyCtxt<'_>)->bool{tcx.sess.target.is_like_msvc}");
  const source=["push_item_name","coroutine_kind_label","push_disambiguated_special_name","push_unqualified_item_name","cpp_like_debuginfo"]
    .map(id=>names.source().items.get(id)!.row.join(" ")).join("\n");
  const module=ctx.relative(names,"item");
  const code=`import { BufferString, type bool, type Option } from "@rc2ts/compat";

export function push_item_name(tcx: TyCtxt, def_id: DefId, qualified: bool, output: BufferString) {
    let def_key = tcx.def_key(def_id);
    if (qualified && def_key.parent !== null) {
        let parent = def_key.parent;
        push_item_name(tcx, { krate: def_id.krate, index: parent }, true, output);
        output.push_str("::");
    }

    push_unqualified_item_name(tcx, def_id, def_key.disambiguated_data, output);
}

${captures.code}

function push_disambiguated_special_name(
    label: string,
    disambiguator: number,
    cpp_like_debuginfo: bool,
    output: BufferString,
) {
    if (cpp_like_debuginfo) {
        output.push_str(\`\${label}$\${disambiguator}\`);
    } else {
        output.push_str(\`{\${label}#\${disambiguator}}\`);
    }
}

function push_unqualified_item_name(
    tcx: TyCtxt,
    def_id: DefId,
    disambiguated_data: DisambiguatedDefPathData,
    output: BufferString,
) {
    switch (disambiguated_data.data.tag) {
        case "CrateRoot": {
            output.push_str(tcx.crate_name(def_id.krate).as_str());
            break;
        }
        case "Closure": {
            let label = coroutine_kind_label(tcx.coroutine_kind(def_id));
            push_disambiguated_special_name(
                label,
                disambiguated_data.disambiguator,
                cpp_like_debuginfo(tcx),
                output,
            );
            break;
        }
        default: {
            let data = disambiguated_data.data.name();
            switch (data.tag) {
                case "Named": {
                    let name = data.name;
                    output.push_str(name.as_str());
                    break;
                }
                case "Anon": {
                    let {namespace} = data;
                    push_disambiguated_special_name(
                        namespace.as_str(),
                        disambiguated_data.disambiguator,
                        cpp_like_debuginfo(tcx),
                        output,
                    );
                    break;
                }
            }
        }
    }
}

export function cpp_like_debuginfo(tcx: TyCtxt): bool {
    return tcx.sess.target.is_like_msvc;
}
`;
  checkSimilarity(names.id+"::push_item_name",source,code);
  const inputs=`
export type DefId = { readonly krate: number; readonly index: number };
interface Symbol { as_str(): string }
type DefPathDataName = { tag: "Named"; name: Symbol } | { tag: "Anon"; namespace: Symbol };
export interface DisambiguatedDefPathData {
    readonly data: { tag: "CrateRoot" | "Closure" } | { tag: "Other"; name(): DefPathDataName };
    readonly disambiguator: number;
}
export interface DefKey { readonly parent: Option<number>; readonly disambiguated_data: DisambiguatedDefPathData }
${captures.fields}
export interface TyCtxt {
    readonly sess: { target: { is_like_msvc: bool } };
    def_key(def_id: DefId): DefKey;
    crate_name(krate: number): Symbol;
    coroutine_kind(def_id: DefId): Option<CoroutineKind>;
}
`;
  ctx.provide(names,"item",code+inputs);
  return module;
}
