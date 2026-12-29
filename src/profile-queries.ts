import {aliasRigidity} from "./alias-rigidity";
import {read} from "./choice-head";
import {idMap} from "./default-maps";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {find} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function inputs(ctx:RecordIndex){
  const s=ctx.scope;
  const ty=definition(s,"ClosureSizeProfileData","struct","rustc_middle::ty");
  const inst=definition(s,"Instance","struct","rustc_middle::ty::instance");
  const cx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const sty=definition(s,"ty::EarlyBinder","type","rustc_middle::ty::sty");
  signature(sty,"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  definition(s,"ty::TypingEnv","struct",ty.id);
  definition(s,"ty::ParamEnv","struct",ty.id);
  signature(ty,"pub struct ClosureSizeProfileData<'tcx>{pub before_feature_tys:Ty<'tcx>,pub after_feature_tys:Ty<'tcx>,}");
  signature(inst,"pub struct Instance<'tcx>{pub def:InstanceKind<'tcx>,pub args:GenericArgs<'tcx>,}");
  signature(inst,"pub fn def_id(&self)->DefId{self.def.def_id()}");
  const ids=definition(inst,"DefId","struct","rustc_span::def_id");
  signature(ids,"pub fn expect_local(self)->LocalDefId{");
  idMap(ids,"LocalDefId","LocalDefIdMap");
  const root=ty.parent?.();
  signature(root?.child("query")?.child("calls"),"pub fn typeck(self,def_id:impl IntoQueryKey<LocalDefId>)->&'tcx ty::TypeckResults<'tcx>{");
  signature(root?.child("queries"),"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>{");
  signature(ty.child("typeck_results"),"pub closure_size_eval:LocalDefIdMap<ClosureSizeProfileData<'tcx>>,");
  signature(ty.child("normalize_erasing_regions"),"pub fn instantiate_and_normalize_erasing_regions<T>(self,param_args:GenericArgs<'tcx>,typing_env:ty::TypingEnv<'tcx>,value:EarlyBinder<'tcx,T>,)->T where T:TypeFoldable<TyCtxt<'tcx>>,{");
  const session=find(cx,"Session").owner;
  signature(session,"pub fn source_map(&self)->&SourceMap{");
  const span=find(session,"SourceMap").owner;
  signature(span,"pub fn span_to_diagnostic_string(&self,sp:Span)->String{");
  signature(span,"pub fn span_to_lines(&self,sp:Span)->FileLinesResult{");
  need(s.find(["OpenOptions"])?.external==="std::fs::OpenOptions"&&["Ok","Err","format","eprintln","writeln"].every(n=>s.prelude(n)),"file output scope");
  const env=queryEnvironment(ctx,ty);
  const binder=aliasRigidity(ctx,sty);
  const f=definition(sty,"ir::TypeFoldable","trait","rustc_type_ir::fold");

  ctx.provide(s,"api",`import {impl, type EarlyBinder as Bound} from "${binder}";
import type {Interner,Ty} from "${ctx.relative(f,"rigidInputs")}";
import {TypingEnv,type PseudoCanonicalInput} from "${env}";
import {LocalDefIdMap} from "@rc2ts/collections";
export {LocalDefIdMap};
export const ty={TypingEnv,EarlyBinder:new impl<Interner,Ty<Interner>>()};
type Local={local_def_index:number};
type Span={lo:number,hi:number};
interface Debug{debug():string}
type Result<T>={ok:true,value:T}|{ok:false,error:Debug};
type Lines={lines:{first():Debug;last():Debug}};
type SourceMap={span_to_diagnostic_string(span:Span):string;span_to_lines(span:Span):Result<Lines>};
export interface ClosureSizeProfileData{
 before_feature_tys:Ty<Interner>;
 after_feature_tys:Ty<Interner>;
}
export interface Instance<tcx>{args:tcx;def_id():{expect_local():Local}}
export type TyCtxt<tcx>=Interner&{
 typeck(id:Local):{closure_size_eval:LocalDefIdMap<ClosureSizeProfileData>};
 instantiate_and_normalize_erasing_regions(args:tcx,env:TypingEnv<tcx>,bound:Bound<Interner,Ty<Interner>>):Ty<Interner>;
 layout_of(input:PseudoCanonicalInput<tcx,Ty<Interner>>):Result<{size:{bytes():bigint}}>;
 def_span(id:Local):Span;
 sess:{source_map():SourceMap};
}
`);
  return ctx.relative(s,"api");
}

function parse(items:Row){
  return {a:read(items,`pub(crate) fn @dump_closure_profile<'tcx>(tcx: TyCtxt<'tcx>, @closure_instance: Instance<'tcx>) {
    let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&format!(@@filename, std::process::id()))
    else {
        eprintln!(@@missing);
        return;
    };

    let @closure_def_id = @closure_instance.def_id().expect_local();
    let @typeck_results = tcx.typeck(@closure_def_id);

    if @typeck_results.closure_size_eval.contains_key(&@closure_def_id) {
        let @typing_env = ty::TypingEnv::fully_monomorphized();

        let ClosureSizeProfileData { before_feature_tys, after_feature_tys } =
            @typeck_results.closure_size_eval[&@closure_def_id];

        let before_feature_tys = tcx.instantiate_and_normalize_erasing_regions(
            @closure_instance.args,
            @typing_env,
            ty::EarlyBinder::bind(tcx, before_feature_tys),
        );
        let after_feature_tys = tcx.instantiate_and_normalize_erasing_regions(
            @closure_instance.args,
            @typing_env,
            ty::EarlyBinder::bind(tcx, after_feature_tys),
        );

        let @new_size = tcx
            .layout_of(@typing_env.as_query_input(after_feature_tys))
            .map(|l| format!("{:?}", l.size.bytes()))
            .unwrap_or_else(|e| format!("Failed {e:?}"));

        let @old_size = tcx
            .layout_of(@typing_env.as_query_input(before_feature_tys))
            .map(|l| format!("{:?}", l.size.bytes()))
            .unwrap_or_else(|e| format!("Failed {e:?}"));

        let @closure_span = tcx.def_span(@closure_def_id);
        let @src_file = tcx.sess.source_map().span_to_diagnostic_string(@closure_span);
        let @line_nos = tcx
            .sess
            .source_map()
            .span_to_lines(@closure_span)
            .map(|l| format!("{:?} {:?}", l.lines.first(), l.lines.last()))
            .unwrap_or_else(|e| format!("{e:?}"));

        if let Err(e) = writeln!(file, "{}, {}, {}, {:?}", @old_size, @new_size, @src_file, @line_nos) {
            eprintln!("Error writing to file {e}")
        }
    }
}`)};
}

// Use the caller's bound queries and borrowed source map. Await native
// append operations and run the file drop on errors and early returns.
export function profileQueries(tokens:Row,get:()=>RecordIndex){
  if(!["OpenOptions","ClosureSizeProfileData","layout_of","writeln"].every(n=>tokens.includes(n)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  const names=new Set(["std::fs::OpenOptions","std::io::prelude","rustc_middle::ty","rustc_middle::ty::ClosureSizeProfileData",
    "rustc_middle::ty::Instance","rustc_middle::ty::TyCtxt"]);
  for(const u of d.uses){
    const p=u.path.join("::");
    need(!u.vis&&!u.extern&&names.delete(p)&&u.glob===(p==="std::io::prelude")&&(u.glob||u.local===u.path.at(-1)),"profile import");
  }
  const filename=a.filename[0],missing=a.missing[0];
  need(!names.size&&!d.modules.length&&/^"[^{}"\\]*\{\}[^{}"\\]*"$/.test(filename)&&/^"[^{}"\\]*"$/.test(missing),"profile format");
  distinct([...Object.entries(a).filter(([n])=>n!=="filename"&&n!=="missing").map(([,r])=>r[0]),
    "tcx","file","format","Script","process","quoted","ty","before_feature_tys","after_feature_tys","newer","older","lines"]);
  const api=inputs(get());
  return notes(0,"use")+`import {Script,quoted,format_io as format} from "@rc2ts/host";
import {ty,ClosureSizeProfileData,Instance,TyCtxt} from "${api}";

`+notes(0,"fn","dump_closure_profile")+emit`export async function @dump_closure_profile<tcx>(tcx:TyCtxt<tcx>,@closure_instance:Instance<tcx>){
 let file;
 try{
   file=new Script.File(await Script.fs.OpenOptions.new()
        .create(true)
        .append(true)
        .open(format(${filename},process.pid)));
 }catch{
   Script.eprintln(${missing});
   return;
 }
 try{
    let @closure_def_id=@closure_instance.def_id().expect_local();
    let @typeck_results=tcx.typeck(@closure_def_id);
    if(@typeck_results.closure_size_eval.contains_key(@closure_def_id)){
       let @typing_env=ty.TypingEnv.fully_monomorphized<tcx>();
       let {before_feature_tys,after_feature_tys}:ClosureSizeProfileData=
          @typeck_results.closure_size_eval.index(@closure_def_id);
       before_feature_tys=tcx.instantiate_and_normalize_erasing_regions(
          @closure_instance.args,
          @typing_env,
          ty.EarlyBinder.bind(tcx,before_feature_tys),
       );
       after_feature_tys=tcx.instantiate_and_normalize_erasing_regions(
          @closure_instance.args,
          @typing_env,
          ty.EarlyBinder.bind(tcx,after_feature_tys),
       );
       let newer=tcx.layout_of(ty.TypingEnv.as_query_input(@typing_env,after_feature_tys));
       let @new_size=newer.ok?format("{:?}",newer.value.size.bytes()):format("Failed {e:?}",newer.error.debug());
       let older=tcx.layout_of(ty.TypingEnv.as_query_input(@typing_env,before_feature_tys));
       let @old_size=older.ok?format("{:?}",older.value.size.bytes()):format("Failed {e:?}",older.error.debug());
       let @closure_span=tcx.def_span(@closure_def_id);
       let @src_file=tcx.sess.source_map().span_to_diagnostic_string(@closure_span);
       let lines=tcx.sess.source_map().span_to_lines(@closure_span);
       let @line_nos=lines.ok?format("{:?} {:?}",lines.value.lines.first().debug(),lines.value.lines.last().debug()):format("{e:?}",lines.error.debug());
       try{
          await file.writeln("{}, {}, {}, {:?}",@old_size,@new_size,@src_file,quoted(@line_nos))
       }catch(e){
          Script.eprintln("Error writing to file {}",String(e))
       }
    }
 }finally{await file.close()}
}
`+notes(0);
}
