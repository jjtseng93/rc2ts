import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {switchInputs} from "./switch-inputs";

function parse(row:Row){
  const a=read(row,`
pub(super) struct @UnreachableEnumBranching;
fn @get_discriminant_local(terminator: &TerminatorKind<'_>) -> Option<Local> {
    if let TerminatorKind::SwitchInt { discr: Operand::Move(p), .. } = terminator {
        p.as_local()
    } else {
        None
    }
}
fn @get_switched_on_type<'tcx>(
    @block_data: &BasicBlockData<'tcx>,
    tcx: TyCtxt<'tcx>,
    body: &Body<'tcx>,
) -> Option<Ty<'tcx>> {
    let terminator = &@block_data.terminator;
    let @local = @get_discriminant_local(&terminator.kind)?;
    let @stmt_before_term = @block_data.statements.last()?;
    if let StatementKind::Assign((l, Rvalue::Discriminant(@place))) = @stmt_before_term.kind
        && l.as_local() == Some(@local)
    {
        let ty = @place.ty(body, tcx).ty;
        if ty.is_enum() {
            return Some(ty);
        }
    }
    None
}
fn @variant_discriminants<'tcx>(
    layout: &TyAndLayout<'tcx>,
    ty: Ty<'tcx>,
    tcx: TyCtxt<'tcx>,
) -> FxHashSet<u128> {
    match &layout.variants {
        Variants::Empty => {
            FxHashSet::default()
        }
        Variants::Single { index } => {
            let mut @res = FxHashSet::default();
            @res.insert(
                ty.discriminant_for_variant(tcx, *index)
                    .map_or(index.as_u32() as u128, |discr| discr.val),
            );
            @res
        }
        Variants::Multiple { variants, .. } => variants
            .iter_enumerated()
            .filter_map(|(@idx, layout)| {
                (!layout.is_uninhabited())
                    .then(|| ty.discriminant_for_variant(tcx, @idx).unwrap().val)
            })
            .collect(),
    }
}
impl<'tcx> crate::MirPass<'tcx> for @UnreachableEnumBranching {
    fn policy(&self, ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::optional(ctx.mir_opt_level() >= 1)
    }
    fn run_pass(&self, tcx: TyCtxt<'tcx>, body: &mut Body<'tcx>) {
        trace!(@@label0, body.source);
        let mut @unreachable_targets = Vec::new();
        let mut @patch = MirPatch::new(body);
        for (bb, @bb_data) in body.basic_blocks.iter_enumerated() {
            trace!(@@label1, bb);
            if @bb_data.is_cleanup {
                continue;
            }
            let Some(@discriminant_ty) = @get_switched_on_type(@bb_data, tcx, body) else { continue };
            let layout = tcx.layout_of(body.typing_env(tcx).as_query_input(@discriminant_ty));
            let mut @allowed_variants = if let Ok(layout) = layout {
                @variant_discriminants(&layout, @discriminant_ty, tcx)
            } else if let Some(variant_range) = @discriminant_ty.variant_range(tcx) {
                variant_range
                    .map(|variant| {
                        @discriminant_ty.discriminant_for_variant(tcx, variant).unwrap().val
                    })
                    .collect()
            } else {
                continue;
            };
            trace!(@@label2, @allowed_variants);
            @unreachable_targets.clear();
            let TerminatorKind::SwitchInt { targets, discr } = &@bb_data.terminator.kind else {
                bug!()
            };
            for (index, (val, _)) in targets.iter().enumerate() {
                if !@allowed_variants.remove(&val) {
                    @unreachable_targets.push(index);
                }
            }
            let @replace_otherwise_to_unreachable = @allowed_variants.len() <= 1
                && !body.basic_blocks[targets.otherwise()].is_empty_unreachable();
            if @unreachable_targets.is_empty() && !@replace_otherwise_to_unreachable {
                continue;
            }
            let @unreachable_block = @patch.unreachable_no_cleanup_block();
            let mut targets = targets.clone();
            if @replace_otherwise_to_unreachable {
                let @otherwise_is_last_variant = @allowed_variants.len() == 1;
                if @otherwise_is_last_variant {
                    #[allow(rustc::potential_query_instability)]
                    let @last_variant = *@allowed_variants.iter().next().unwrap();
                    targets.add_target(@last_variant, targets.otherwise());
                }
                @unreachable_targets.push(targets.iter().count());
            }
            for index in @unreachable_targets.iter() {
                targets.all_targets_mut()[*index] = @unreachable_block;
            }
            @patch.patch_terminator(bb, TerminatorKind::SwitchInt { targets, discr: discr.clone() });
        }
        @patch.apply(body);
    }
}
`);
  const reserved=new Set("self ctx tcx body kind discr targets bb l p rvalue layout index variants val variant variant_range ty terminator trace bug crate".split(" "));
  for(const [k,[v]] of Object.entries(a)){
    if(k.startsWith("label")){
      need(/^"[^"{}\\]*\{:\?\}[^"{}\\]*"$/.test(v),"trace format");
    }else{
      need(typeName(v)===v&&!reserved.has(v),"switch binding "+v);
      reserved.add(v);
    }
  }
  return {a};
}

// Only inspect set iteration when there is exactly one discriminant left.
// Use bigint for Rust u128 all the way to SwitchTargets. The generated
// .fill replaces one edge in-place without changing the number of targets.
export function switchVariants(tokens:Row,get:()=>RecordIndex){
  if(!["MirPatch","Variants","discriminant_for_variant","all_targets_mut"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const {api,path}=switchInputs(get(),d,[a.label0[0],a.label1[0],a.label2[0]],a.allowed_variants[0]);
  const field=(key:string)=>a[key][0]===key?key:key+":"+a[key][0];
  return notes(0,"use")+`import {Variants,FxHashSet,BasicBlockData,Body,Local,Operand,Rvalue,StatementKind,TerminatorKind,TyAndLayout,Ty,TyCtxt,bug,Option} from "${api}";
import {trace} from "@rc2ts/flow";
import * as crate from ".";
import {PassPolicy} from ".";
import {MirPatch} from "${path}";

`+emit`function @get_discriminant_local(terminator:TerminatorKind<unknown>):Option<Local>{
    if(terminator.tag===TerminatorKind.SwitchInt&&terminator.discr.tag===Operand.Move){
        let p=terminator.discr.payload;
        return p.as_local();
    }
    return null;
}
${notes(0,"fn","get_switched_on_type")}function @get_switched_on_type<tcx>(
    @block_data:BasicBlockData<tcx>,tcx:TyCtxt<tcx>,body:Body<tcx>,
):Option<Ty<tcx>>{
    let terminator=@block_data.terminator;
${notes(4,"let","local")}    let @local=@get_discriminant_local(terminator.kind);
    if(@local===null)return null;
    let @stmt_before_term=@block_data.statements[(@block_data.statements.length-1)>>>0];
    if(!@stmt_before_term)return null;
    let kind=@stmt_before_term.kind;
    if(kind.kind===StatementKind.Assign){
        let {lhs:l,rvalue}=kind.Assign;
        if("Discriminant" in rvalue&&rvalue.kind===Rvalue.Discriminant&&l.as_local()===@local){
            let @place=rvalue.Discriminant;
            let ty=@place.ty(body,tcx).ty;
            if(ty.is_enum())return ty;
        }
    }
    return null;
}
function @variant_discriminants<tcx>(layout:TyAndLayout<tcx>,ty:Ty<tcx>,tcx:TyCtxt<tcx>):FxHashSet<bigint>{
    switch(layout.variants.tag){
        case Variants.Empty:
${notes(12,"FxHashSet","::","default")}            return new FxHashSet();
        case Variants.Single:{
            if(!("index" in layout.variants))throw TypeError();
            let index=layout.variants.index;
            let @res=new FxHashSet<bigint>();
            @res.add(ty.discriminant_for_variant(tcx,index)?.val??BigInt(index));
            return @res;
        }
        case Variants.Multiple:{
            if(!("variants" in layout.variants))throw TypeError();
            let variants=layout.variants.variants;
            let @res=new FxHashSet<bigint>();
            for(let {${field("idx")},layout} of variants.iter_enumerated()){
                if(!layout.is_uninhabited())@res.add(ty.discriminant_for_variant(tcx,@idx)!.val);
            }
            return @res;
        }
    }
}

export class @UnreachableEnumBranching<tcx> extends crate.MirPass<tcx,Body<tcx>>{
    readonly type_name="@UnreachableEnumBranching";
    policy(ctx:crate.PassCtx<unknown>):PassPolicy{
        return PassPolicy.optional(ctx.mir_opt_level()>=1);
    }
    run_pass(tcx:TyCtxt<tcx>,body:Body<tcx>){
        trace(${a.label0[0]})?.(body.source);
        let @unreachable_targets:number[]=[];
        let @patch=MirPatch.new<tcx>(body);
        for(let {bb,block:@bb_data} of body.basic_blocks.iter_enumerated()){
            trace(${a.label1[0]})?.(bb);
            if(@bb_data.is_cleanup)continue;
            let @discriminant_ty=@get_switched_on_type(@bb_data,tcx,body);
            if(!@discriminant_ty)continue;
            let layout=tcx.layout_of(body.typing_env(tcx).as_query_input(@discriminant_ty));
            let @allowed_variants:FxHashSet<bigint>;
            if(layout){
${notes(16,"variant_discriminants")}                @allowed_variants=@variant_discriminants(layout,@discriminant_ty,tcx);
            }else{
                let variant_range=@discriminant_ty.variant_range(tcx);
                if(!variant_range)continue;
${notes(16,"variant_range",".","map")}                @allowed_variants=new FxHashSet();
                for(let variant of variant_range){
                    @allowed_variants.add(@discriminant_ty.discriminant_for_variant(tcx,variant)!.val);
                }
            }
            trace(${a.label2[0]})?.(@allowed_variants);
            @unreachable_targets.length=0;
            let kind=@bb_data.terminator.kind;
            if(kind.tag!==TerminatorKind.SwitchInt)bug("impossible case reached");
            let targets=kind.targets,discr=kind.discr;
            let index=0;
            for(let {val} of targets.iter()){
                if(!@allowed_variants.delete(val))@unreachable_targets.push(index);
                index++;
            }
${notes(12,"let","replace_otherwise_to_unreachable")}            let @replace_otherwise_to_unreachable=@allowed_variants.size<=1
                &&!body.basic_blocks.at(targets.otherwise()).is_empty_unreachable();
            if(!@unreachable_targets.length&&!@replace_otherwise_to_unreachable)continue;
            let @unreachable_block=@patch.unreachable_no_cleanup_block();
            targets=targets.clone();
            if(@replace_otherwise_to_unreachable){
                let @otherwise_is_last_variant=@allowed_variants.size===1;
                if(@otherwise_is_last_variant){
${notes(20,"let","last_variant")}                    let @last_variant=@allowed_variants.values().next().value!;
                    targets.add_target(@last_variant,targets.otherwise());
                }
                @unreachable_targets.push(targets.iter().length);
            }
            for(let index of @unreachable_targets){
                targets.all_targets_mut().fill(@unreachable_block,index,index+1);
            }
            @patch.patch_terminator(bb,TerminatorKind.switch_int(targets,discr.clone()));
        }
        @patch.apply(body);
    }
}
`+notes(0);
}
