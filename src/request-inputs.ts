// Derive iteration order from the actual macro and use both public
// getopts predicates from the same inline module as a single projection.
import {item} from "./fragment";
import {read} from "./choice-head";
import {includes} from "./clock-inputs";
import {definition} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {structure} from "./record-fields";
import {recordDeclarations,type RecordIndex,type RecordScope} from "./record-index";
import {renderConfig} from "./session-fragment";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function nightlyOptions(ctx:RecordIndex,config:RecordScope){
  const s=ctx.scope,b=s.find(["nightly_options","match_is_nightly_build"]);
  need(b?.kind==="fn"&&b.name==="match_is_nightly_build"&&b.owner.id===config.id+"::nightly_options"&&b.owner.file===config.file,"inline nightly_options");
  const mod=b.owner;
  const feature=definition(mod,"UnstableFeatures","enum","rustc_feature");
  const {uses,items}=recordDeclarations(item(config.source().tokens,"mod","nightly_options").body);
  const use=uses.find(row=>row.join("")==="userustc_feature::UnstableFeatures;");
  const on=items.get("unstable_options_enabled"),check=items.get("match_is_nightly_build");
  const matches=mod.find(["getopts","Matches"]);
  need(use&&on&&check&&matches&&sameBinding(s.find(["getopts","Matches"]),matches),"nightly options imports");
  const a=read(on.row,`pub fn unstable_options_enabled(matches:&getopts::Matches)->bool{
    let unstable_features=UnstableFeatures::from_environment(matches.opt_str(@@key).as_deref());
    unstable_features.allow_unstable_compiler_flag(@@flag)&&matches.opt_strs(@@group).iter().any(|x|*x==@@flag)
  }`);
  read(check.row,`pub fn match_is_nightly_build(matches:&getopts::Matches)->bool{
    let krate=matches.opt_str(@@key);
    UnstableFeatures::from_environment(krate.as_deref()).is_nightly_build()
  }`,a);
  for(const tok of [a.key,a.flag,a.group])need(/^"[a-zA-Z-]+"$/.test(tok[0]),"getopts flag literal");
  const code=ctx.load(feature);
  need(code?.includes("export namespace UnstableFeatures {")&&["from_environment","is_nightly_build","allow_unstable_compiler_flag"]
    .every(x=>code.includes("export function "+x+"(")),"translated feature predicates");
  const ts=`import { UnstableFeatures } from "${ctx.link(feature)}";
import type { getopts } from "@rc2ts/print";

export function unstable_options_enabled(matches: getopts.Matches): boolean {
    const unstable_features = UnstableFeatures.from_environment(matches.opt_str(${a.key}));
    return UnstableFeatures.allow_unstable_compiler_flag(unstable_features, ${a.flag})
        && matches.opt_strs(${a.group}).some(x => x === ${a.flag});
}

export function match_is_nightly_build(matches: getopts.Matches): boolean {
    const krate = matches.opt_str(${a.key});
    return UnstableFeatures.is_nightly_build(UnstableFeatures.from_environment(krate));
}
`;
  checkSimilarity(mod.id,[...use,...on.row,...check.row].join(" "),ts);
  return ctx.provide(config,"nightly_options",ts);
}

export function requestInputs(ctx:RecordIndex){
  const s=ctx.scope,opts=s.find(["getopts","Matches"]),set=s.find(["FxHashSet"]);
  const p=opts?.owner.packageTokens?.();
  need(opts?.kind==="struct"&&opts.owner.registry==="getopts-0.2.24"&&p&&
    includes(p,"pub fn opt_strs(&self,name:&str)->Vec<String>")&&
    includes(p,"pub fn opt_str(&self,name:&str)->Option<String>"),"getopts::Matches");
  need(set?.hashSet&&includes(set.owner.packageTokens?.()??[],"pub type FxHashSet<V> = HashSet<V,FxBuildHasher>;"),"FxHashSet");
  need(s.find(["fmt","Display"])?.external==="core::fmt::Display"&&
    s.find(["LazyLock"])?.external==="std::sync::lazy_lock::LazyLock"&&
    ["Option","None","Some","String","Vec","format"].every(x=>s.prelude(x))&&!s.macro(["format"]),"print dependencies");
  const dcx=definition(s,"EarlyDiagCtxt","struct","rustc_session::session");
  signature(dcx,"pub fn early_fatal(&self,msg:impl Into<DiagMessage>)->!");
  signature(dcx,"pub fn early_struct_fatal(&self,msg:impl Into<DiagMessage>)->Diag<'_>");
  const macros=definition(s,"AllVariants","trait","rustc_session::macros");
  const derive=s.macro(["AllVariants"]);
  need(derive?.owner===macros&&derive.name==="AllVariantsDerive","AllVariants derive");
  signature(macros,`pub(crate) trait AllVariants:Copy+'static{const ALL_VARIANTS:&[Self];}`);
  signature(macros,`macro_rules! AllVariantsDerive {
    derive() ( $(#[$meta:meta])* $vis:vis enum $Type:ident {
      $( $(#[$varmeta:meta])* $Variant:ident $( = $value:literal )? ), *$(,)?
    }) => { impl $crate::macros::AllVariants for $Type {
      const ALL_VARIANTS:&[$Type] = &[$( $Type::$Variant, )*];
    }};
  }`);
  for(const [name,key,ty] of [["CodegenOptions","target_cpu","Option<String>"],["CodegenOptions","target_feature","String"],
    ["UnstableOptions","unstable_options","bool"]]){
    const b=s.find([name]);
    need(b?.owner.id==="rustc_session::options"&&b.name===name&&b.expandedRecord&&
      structure(b.expandedRecord)?.get(key)?.type.join("")===ty,"options field "+key);
  }
  const config=definition(s,"split_out_file_name","fn","rustc_session::config");
  definition(s,"OutFileName","enum",config.id);
  signature(config,`pub enum OutFileName{Real(PathBuf),Stdout,}`);
  signature(config,"fn split_out_file_name(arg:&str)->(&str,Option<OutFileName>)");
  const ts=renderConfig(config.source().tokens,ctx.runtimePath?.(config,"session")??"@rc2ts/session",config.id).ts;
  const prefix=ctx.provide(config,"partial",ts);
  return [
    'import { ordinal, Ordinal, fmt, LazyLock, FxHashSet, path_key, Option, None, Some, Vec, getopts, str, String, bool } from "@rc2ts/print";',
    'import { EarlyDiagCtxt, CodegenOptions, OutFileName, UnstableOptions } from "@rc2ts/print";',
    'import * as nightly_options from "'+nightlyOptions(ctx,config)+'";',
    'import { split_out_file_name } from "'+prefix+'";',
  ];
}
