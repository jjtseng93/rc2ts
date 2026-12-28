import {engineInputs,knownBound} from "./bound-engine";
import {sections,definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {requireShape,type Capture} from "./record-repetitions";
import {sameImports} from "./use-groups";
import {substitute} from "./visitor-walker";
import {find,same} from "./query-contract";
import {ensure} from "./body-inputs";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";

type Rule=[string,string];
type Item=ReturnType<typeof sections>["items"][number];

const compare:Rule[]=[
  [`pub fn @sub_types<'tcx>(
    @tcx: TyCtxt<'tcx>,
    @typing_env: TypingEnv<'tcx>,
    @src: Ty<'tcx>,
    @dest: Ty<'tcx>,
) -> bool {
    @relate_types(@tcx, @typing_env, Variance::Covariant, @src, @dest)
}`,
`export function @sub_types<$tcx>(
    @tcx: TyCtxt<$tcx>,
    @typing_env: TypingEnv<$tcx>,
    @src: Ty<$tcx>,
    @dest: Ty<$tcx>,
): bool {
    return @relate_types(@tcx, @typing_env, Variance.Covariant, @src, @dest);
}`],
  [`pub fn @relate_types<'tcx>(
    @tcx: TyCtxt<'tcx>,
    @typing_env: TypingEnv<'tcx>,
    @variance: Variance,
    @src: Ty<'tcx>,
    @dest: Ty<'tcx>,
) -> bool {
    if @src == @dest {
        return true;
    }

    let (@infcx, @param_env) = @tcx.infer_ctxt().ignoring_regions().build_with_typing_env(@typing_env);
    let @ocx = ObligationCtxt::new(&@infcx);
    let @cause = ObligationCause::dummy();
    let @src = @ocx.normalize(&@cause, @param_env, Unnormalized::new_wip(@src));
    let @dest = @ocx.normalize(&@cause, @param_env, Unnormalized::new_wip(@dest));
    match @ocx.relate(&@cause, @param_env, @variance, @src, @dest) {
        Ok(()) => {}
        Err(_) => return false,
    };
    @ocx.evaluate_obligations_error_on_ambiguity().no_errors()
}`,
`export function @relate_types<$tcx>(
    @tcx: TyCtxt<$tcx>,
    @typing_env: TypingEnv<$tcx>,
    @variance: Variance,
    @src: Ty<$tcx>,
    @dest: Ty<$tcx>,
): bool {
    if (@src === @dest) {
        return true;
    }

    let {@infcx, @param_env} = @tcx.infer_ctxt().ignoring_regions().build_with_typing_env(@typing_env);
    let @ocx = ObligationCtxt.new(@infcx);
    let @cause = ObligationCause.dummy<$tcx>();
    let $@src = @ocx.normalize(@cause, @param_env, Unnormalized.new_wip(@src));
    let $@dest = @ocx.normalize(@cause, @param_env, Unnormalized.new_wip(@dest));
    if (!@ocx.relate(@cause, @param_env, @variance, $@src, $@dest).ok) {
        return false;
    }
    return @ocx.evaluate_obligations_error_on_ambiguity().no_errors();
}`],
];

const structural:Rule[]=[
  [`fn @has_structural_eq_impl<'tcx>(@tcx: TyCtxt<'tcx>, @adt_ty: Ty<'tcx>) -> bool {
    let @infcx = &@tcx.infer_ctxt().build(TypingMode::non_body_analysis());
    let @cause = ObligationCause::dummy();

    let @ocx = ObligationCtxt::new(@infcx);
    let @structural_peq_def_id = @infcx.tcx.require_lang_item(LangItem::StructuralPeq, @cause.span);
    @ocx.register_bound(@cause.clone(), ty::ParamEnv::empty(), @adt_ty, @structural_peq_def_id);

    @ocx.evaluate_obligations_error_on_ambiguity().no_errors()
}`,
`function @has_structural_eq_impl<$tcx>(@tcx: TyCtxt<$tcx>, @adt_ty: Ty<$tcx>): bool {
    let { TypingMode, ty } = @tcx;
    let @infcx = @tcx.infer_ctxt().build(TypingMode.non_body_analysis());
    let @cause = ObligationCause.dummy<$tcx>();
    let @ocx = ObligationCtxt.new(@infcx);
    let @structural_peq_def_id = @infcx.tcx.require_lang_item(LangItem.StructuralPeq, @cause.span);
    @ocx.register_bound({ ...@cause, code: { ...@cause.code } }, ty.ParamEnv.empty(), @adt_ty, @structural_peq_def_id);
    return @ocx.evaluate_obligations_error_on_ambiguity().no_errors();
}`],
  [`pub(crate) fn @provide(@providers: &mut Providers) {
    @providers.@has_structural_eq_impl = @has_structural_eq_impl;
}`,
`export function @provide(@providers: Providers) {
    @providers.@has_structural_eq_impl = @has_structural_eq_impl;
}`],
];

const helper:Rule=[
  `fn @helper<'tcx>(@tcx:TyCtxt<'tcx>,@query:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>,@item:LangItem,)->bool{
     let (@infcx,@param_env)=@tcx.infer_ctxt().ignoring_regions().build_with_typing_env(@query.typing_env);
     let @trait_def_id=@tcx.require_lang_item(@item,DUMMY_SP);
     traits::type_known_to_meet_bound_modulo_regions(&@infcx,@param_env,@query.value,@trait_def_id)
  }`,
  `function @helper<$tcx>(
    @tcx: TyCtxt<$tcx>,
    @query: ty.PseudoCanonicalInput<$tcx, Ty<$tcx>>,
    @item: LangItem,
): bool {
    let { @infcx, @param_env } =
        @tcx.infer_ctxt().ignoring_regions().build_with_typing_env(@query.typing_env);
    let @trait_def_id = @tcx.require_lang_item(@item, DUMMY_SP);
    return traits.type_known_to_meet_bound_modulo_regions(@infcx, @param_env, @query.value, @trait_def_id);
}`
];

function emit(item:Item,rule:Rule,bindings:Capture){
  requireShape(item.body,rule[0],bindings);
  const body=rule[1].replace(/let \{\s*@infcx, @param_env\s*\}/,()=>{
    const names=["infcx","param_env"].map(key=>bindings[key]===key?"@"+key:key+": @"+key);
    return "let { "+names.join(", ")+" }";
  });
  const result=substitute(body,bindings);
  const start=result.indexOf("{\n")+2;
  return [...item.docs,result.slice(0,start)+item.comments.map(c=>"    "+c+"\n").join("")+result.slice(start)].join("\n");
}

function render(items:Item[],rules:Rule[],locals:Row){
  ensure(items.length===rules.length,"unexpected bound operations");
  const captures:Capture=Object.create(null);
  const code=items.map((item,i)=>emit(item,rules[i],captures));
  distinct([...Object.values(captures),...locals,"Ty","TyCtxt","ObligationCtxt","ObligationCause","ty","TypingMode","LangItem","Variance","Unnormalized"]);
  return {captures,code};
}

function itemTag(s:RecordScope,name:string){
  const row=find(s,"LangItem").expandedDeclaration?.row;
  ensure(row?.some((r,i)=>r===name&&[",","}"].includes(row[i+1])),"unrecognized language item "+name);
}

function providers(ctx:RecordIndex,inputs:ReturnType<typeof engineInputs>,scope:RecordScope,items:Item[]){
  const s=ctx.scope,code:string[]=[],names=new Set<string>();
  ensure(items.length>=3,"missing query wrapper");
  const core=items.at(-2)!,registration=items.at(-1)!;
  const a:Capture=Object.create(null),body=emit(core,helper,a);
  distinct([...Object.values(a),"traits","LangItem","ty","DUMMY_SP"]);
  // The wrappers and the update expression may have different orders.
  // Check registration against their actual Rust query declarations.
  for(const item of items.slice(0,-2)){
    const b:Capture={helper:a.helper};
    const comma=item.body[item.body.indexOf(")")-1]===","?",":"";
    code.push(emit(item,[
      `fn @name<'tcx>(@tcx:TyCtxt<'tcx>,@query:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>${comma})->bool{
        @helper(@tcx,@query,LangItem::@tag)
      }`,
      `function @name<$tcx>(@tcx: TyCtxt<$tcx>, @query: ty.PseudoCanonicalInput<$tcx, Ty<$tcx>>): bool {
    return @helper(@tcx, @query, LangItem.@tag);
}`
    ],b));
    itemTag(s,b.tag);
    distinct([b.tcx,b.query,b.name,b.helper,"LangItem","ty","DUMMY_SP"]);
    signature(scope,"query "+b.name+"(env:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->bool");
    ensure(!names.has(b.name),"duplicate query");
    names.add(b.name);
  }
  code.push(body);
  const row=registration.body,open=row.lastIndexOf("{"),init=parts(row.slice(open+1,-3));
  const rest=init.pop(),fields=init.map(p=>{
    ensure(p.length===1&&names.has(p[0]),"unknown provider field");
    return p[0];
  });
  ensure(rest&&fields.length===names.size,"incomplete query provider");
  const b:Capture=Object.create(null);
  code.push(emit(registration,[
    `pub(crate) fn @provide(@providers:&mut Providers){*@providers=Providers{${fields.join(",")},..*@providers};}`,
    `export function @provide(@providers: Providers) {
    Object.assign(@providers, {
${fields.map(f=>"        "+f+",").join("\n")}
    });
}`
  ],b));
  distinct([b.provide,b.providers,a.helper,"Object","traits","ty","LangItem",...fields]);
  const traits=knownBound(ctx,inputs);
  const types=ctx.provide(s,"types",`import type { Ty, TyCtxt, ty } from "${inputs.spec}";
export { LangItem, type Ty, type TyCtxt, type ty, DUMMY_SP, type bool } from "${inputs.spec}";
export * as traits from "${traits}";
export interface Providers {
${fields.map(f=>"    "+f+"<I>(tcx:TyCtxt<I>, query:ty.PseudoCanonicalInput<I,Ty<I>>):boolean;").join("\n")}
}
`);
  return {code,types};
}

function translate(input:Row,get:()=>RecordIndex){
  const {header,imports,items,footer}=sections(input);
  const cmp=sameImports(imports,`use rustc_infer::infer::TyCtxtInferExt;
use rustc_middle::traits::ObligationCause;
use rustc_middle::ty::{Ty, TyCtxt, TypingEnv, Unnormalized, Variance};
use rustc_trait_selection::traits::ObligationCtxt;`);
  const eq=sameImports(imports,`use rustc_attr_ir::lang_items::LangItem;
use rustc_infer::infer::TyCtxtInferExt;
use rustc_middle::query::Providers;
use rustc_middle::ty::{self, Ty, TyCtxt, TypingMode};
use rustc_trait_selection::traits::{ObligationCause, ObligationCtxt};`);
  const wrappers=sameImports(imports,`use rustc_attr_ir::lang_items::LangItem;
use rustc_infer::infer::TyCtxtInferExt;
use rustc_middle::query::Providers;
use rustc_middle::ty::{self, Ty, TyCtxt};
use rustc_span::DUMMY_SP;
use rustc_trait_selection::traits;`);
  if(!cmp&&!eq&&!wrappers)return;
  const ctx=get(),s=ctx.scope;
  const alias=wrappers?"traits::":"";
  const owner=definition(s,alias+"ObligationCtxt","struct","rustc_trait_selection::traits::engine");
  const infer=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  signature(infer,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>");
  signature(infer,"pub fn ignoring_regions(mut self)->Self");
  signature(infer,"pub fn build_with_typing_env(mut self,typing_env:TypingEnv<'tcx>,)->(InferCtxt<'tcx>,ty::ParamEnv<'tcx>)");
  const inputs=engineInputs(ctx,owner);
  same(s,"TyCtxt",find(inputs.traits,"TyCtxt"));
  same(s,"Ty",find(inputs.traits,"Ty"));
  same(s,alias+"ObligationCause",find(inputs.traits,"ObligationCause"));
  const middle=find(s,"Ty").owner;
  signature(middle,"pub struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);");
  signature(middle,"pub struct TypingEnv<'tcx>{#[type_foldable(identity)] #[type_visitable(ignore)] typing_mode:TypingModeEqWrapper<'tcx>,pub param_env:ParamEnv<'tcx>,}");
  let result:{types:string;code:string[]},names:string;
  if(cmp){
    same(s,"Variance",find(owner,"Variance"));
    same(s,"Unnormalized",find(owner,"Unnormalized"));
    definition(s,"TypingEnv","struct",middle.id);
    ensure(s.prelude("Ok")&&s.prelude("Err"),"shadowed result");
    const {code}=render(items,compare,[]);
    names="Ty, TyCtxt, TypingEnv, Unnormalized, Variance, ObligationCause, ObligationCtxt, bool";
    result={code,types:inputs.spec};
  }else{
    same(s,"LangItem",find(inputs.lang,"LangItem"));
    const scope=definition(s,"Providers","struct","rustc_middle::queries");
    if(wrappers){
      definition(s,"DUMMY_SP","const","rustc_span::span_encoding");
      same(s,"traits::type_known_to_meet_bound_modulo_regions",find(inputs.traits,"type_known_to_meet_bound_modulo_regions"));
      signature(middle,"pub struct PseudoCanonicalInput<'tcx,T>{pub typing_env:TypingEnv<'tcx>,pub value:T,}");
      result=providers(ctx,inputs,scope,items);
      names="LangItem, Ty, TyCtxt, Providers, ty, traits, DUMMY_SP, bool";
    }else{
      same(s,"TypingMode",find(infer,"TypingMode"));
      signature(infer,"pub fn build(&mut self,typing_mode:TypingMode<'tcx>)->InferCtxt<'tcx>");
      const mode=definition(find(s,"TypingMode").owner,"ir::TypingMode","enum","rustc_type_ir::infer_ctxt");
      signature(mode,"pub fn non_body_analysis()->TypingMode<I>");
      signature(middle,"pub fn empty()->Self{Self{caller_bounds:ListWithCachedTypeInfo::empty()}}");
      ensure(find(s,"ObligationCause").owner.source().items.get("ObligationCause")?.attrs.some(a=>a.includes("Clone")),"cloneable cause");
      itemTag(s,"StructuralPeq");
      const {code,captures:a}=render(items,structural,["Providers"]);
      signature(scope,"query "+a.has_structural_eq_impl+"(ty:Ty<'tcx>)->bool");
      const types=ctx.provide(s,"types",`import type { Ty, TyCtxt } from "${inputs.spec}";
export { LangItem, type Ty, type TyCtxt, ObligationCause, ObligationCtxt, type bool } from "${inputs.spec}";
export interface Providers {
    ${a.has_structural_eq_impl}<I>(tcx:TyCtxt<I>, adt_ty:Ty<I>):boolean;
}
`);
      result={code,types};
      names="LangItem, TyCtxt, Ty, Providers, ObligationCause, ObligationCtxt, bool";
    }
  }
  const path=cmp?result.types:ctx.relative(s,"types");
  return [...header,'import { '+names+' } from '+JSON.stringify(path)+';',"",result.code.join("\n\n"),...footer,""].join("\n");
}

export function boundQueries(input:Row,get:()=>RecordIndex,strict=false){
  if(!input.includes("TyCtxtInferExt")||!input.includes("TyCtxt")||
     !input.includes("ObligationCtxt")&&!input.includes("type_known_to_meet_bound_modulo_regions"))return;
  try{return translate(input,get);}
  catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}
