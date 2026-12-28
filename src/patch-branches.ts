// A named pass enum and an adjacent-statement window. The Option is
// consumed on every iteration, even if this instruction cannot fold.
import {read} from "./choice-head";
import {branchInputs} from "./branch-inputs";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {typeName} from "./record-fields";

function parse(row:Row){
  const a=read(row,`
pub(super) enum @SimplifyConstCondition {
    @AfterInstSimplify,
    @AfterConstProp,
    @Final,
}
impl<'@life> crate::MirPass<'@life> for @SimplifyConstCondition {
    fn name(&self) -> &'static str {
        match self {
            @SimplifyConstCondition::@AfterInstSimplify => {
                @@label0
            }
            @SimplifyConstCondition::@AfterConstProp => @@label1,
            @SimplifyConstCondition::@Final => @@label2,
        }
    }
    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::optional(true)
    }
    fn run_pass(&self, tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        trace!(@@label3, body.source);
        let @typing_env = body.typing_env(tcx);
        let mut patch = MirPatch::new(body);
        fn @try_get_const<'@life, 'a>(
            @operand: &'a Operand<'@life>,
            @has_place_const: Option<(Place<'@life>, &'a ConstOperand<'@life>)>,
        ) -> Option<&'a ConstOperand<'@life>> {
            match @operand {
                Operand::Constant(@const_operand) => Some(@const_operand),
                Operand::Copy(@place) | Operand::Move(@place)
                    if let Some((@place_const, @const_operand)) = @has_place_const
                        && @place_const == *@place =>
                {
                    Some(@const_operand)
                }
                Operand::Copy(_) | Operand::Move(_) | Operand::RuntimeChecks(_) => None,
            }
        }
        'blocks: for (@bb, block) in body.basic_blocks.iter_enumerated() {
            let mut @pre_place_const: Option<(Place<'@life>, &ConstOperand<'@life>)> = None;
            for (@statement_index, @stmt) in block.statements.iter().enumerate() {
                let @has_place_const = @pre_place_const.take();
                if let StatementKind::Intrinsic(ref intrinsic) = @stmt.kind
                    && let NonDivergingIntrinsic::Assume(discr) = intrinsic
                    && let Some(c) = @try_get_const(discr, @has_place_const)
                    && let Some(@constant) = c.const_.try_eval_bool(tcx, @typing_env)
                {
                    if @constant {
                        patch.nop_statement(Location { block: @bb, @statement_index });
                    } else {
                        patch.patch_terminator(@bb, TerminatorKind::Unreachable);
                        continue 'blocks;
                    }
                } else if let StatementKind::Assign((@lhs, ref @rvalue)) = @stmt.kind
                    && let Rvalue::Use(Operand::Constant(c), _) = @rvalue
                {
                    @pre_place_const = Some((@lhs, c));
                }
            }
            let terminator = &block.terminator;
            let terminator = match terminator.kind {
                TerminatorKind::SwitchInt { ref discr, ref targets, .. }
                    if let Some(c) = @try_get_const(discr, @pre_place_const.take())
                        && let Some(@constant) = c.const_.try_eval_bits(tcx, @typing_env) =>
                {
                    let target = targets.target_for_value(@constant);
                    TerminatorKind::goto(target)
                }
                TerminatorKind::Assert { target, ref cond, expected, .. }
                    if let Some(c) = @try_get_const(&cond, @pre_place_const.take())
                        && let Some(@constant) = c.const_.try_eval_bool(tcx, @typing_env)
                        && @constant == expected =>
                {
                    TerminatorKind::goto(target)
                }
                _ => continue,
            };
            patch.patch_terminator(@bb, terminator);
        }
        patch.apply(body);
    }
}

`);
  const reserved=new Set(("trace body kind self tcx Pass policy Place Operand ConstOperand Some None Option assert "+
    "constructor prototype blocks run_pass name patch target discr cond block targets expected c crate pass "+
    "TerminatorKind StatementKind Rvalue try_eval_bits try_eval_bool Location").split(" "));
  for(const [key,[v]] of Object.entries(a)){
    if(key.startsWith("label")){
      need(/^"[^"\\]*"$/.test(v)&&(!key.endsWith("3")||v.includes("{:?}")),"constant pass message");
    }else if(key!=="life"){
      need(!reserved.has(typeName(v)),"branch binding");
      reserved.add(v);
    }
  }
  typeName(a.life[0]);
  return {a};
}

export function patchBranches(tokens:Row,get:()=>RecordIndex){
  if(!["MirPatch","MirPass","NonDivergingIntrinsic","try_eval_bool","target_for_value"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const {api,patch}=branchInputs(get(),d,a.label3[0]);
  const field=(key:string)=>a[key][0]===key?key:key+":"+typeName(a[key][0]);
  return `${notes(0,"use")}import {Operand,Place,ConstOperand,Body,TyCtxt,TerminatorKind,Location,Some,None,Option,PlaceEq} from "${api}";
import {trace} from "@rc2ts/flow";
import * as crate from ".";
import {PassPolicy} from ".";
import {MirPatch} from "${patch}";
`+emit`export enum @SimplifyConstCondition {
    @AfterInstSimplify,
    @AfterConstProp,
    @Final,
}
${notes(0,"impl")}export class Pass<@life> extends crate.MirPass<@life,Body<@life>>{
    constructor(readonly self:@SimplifyConstCondition){super();}
    name():string {
        switch(this.self){
            case @SimplifyConstCondition.@AfterInstSimplify:
                return ${a.label0[0]};
            case @SimplifyConstCondition.@AfterConstProp:return ${a.label1[0]};
            case @SimplifyConstCondition.@Final:return ${a.label2[0]};
        }
    }
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
        return PassPolicy.optional(true);
    }
    run_pass(tcx:TyCtxt<@life>,body:Body<@life>){
        trace(${a.label3[0]})?.(body.source);
        let @typing_env=body.typing_env(tcx);
        let patch=MirPatch.new<@life>(body);
        function @try_get_const<@life>(
            @operand:Operand<@life>,
            @has_place_const:Option<[Place<@life>,ConstOperand<@life>]>,
        ):Option<ConstOperand<@life>>{
            switch(@operand.tag){
                case Operand.Constant:return Some(@operand.payload);
${notes(16,"Operand","::","Copy")}                case Operand.Copy:case Operand.Move:
                    if(@has_place_const!==None){
                        let [@place_const,@const_operand]=@has_place_const;
                        if(PlaceEq(@place_const,@operand.payload))return Some(@const_operand);
                    }
                    return None;
                case Operand.RuntimeChecks:return None;
            }
        }
        blocks:for(let {${field("bb")},block} of body.basic_blocks.iter_enumerated()){
            let @pre_place_const:Option<[Place<@life>,ConstOperand<@life>]>=None;
            let @statement_index=0;
            for(let @stmt of block.statements){
                if(!("kind" in @stmt))throw Error();
                let @has_place_const=@pre_place_const;@pre_place_const=None;
${notes(16,"if","let","StatementKind")}                if(@stmt.kind.kind==="Intrinsic" && @stmt.kind.Intrinsic.tag==="Assume"){
                    let discr=@stmt.kind.Intrinsic.payload;
                    let c=@try_get_const(discr,@has_place_const);
                    if(c!==None){
                        let @constant=c.const_.try_eval_bool(tcx,@typing_env);
                        if(@constant!==None){
                            if(@constant){
                                patch.nop_statement(Location({block:@bb,@statement_index}));
                            }else{
                                patch.patch_terminator(@bb,TerminatorKind.Unreachable);
                                continue blocks;
                            }
                        }
                    }
                }else if(@stmt.kind.kind==="Assign"){
                    let {${field("lhs")},${field("rvalue")}}=@stmt.kind.Assign;
                    if(!("kind" in @rvalue))throw Error();
                    if("Use" in @rvalue && @rvalue.kind==="Use" && @rvalue.Use[0].tag==="Constant"){
                        let c=@rvalue.Use[0].payload;
                        @pre_place_const=[@lhs,c];
                    }
                }
                @statement_index++;
            }
            let {kind}=block.terminator;
            let terminator:TerminatorKind<@life>;
            switch(kind.tag){
                case TerminatorKind.SwitchInt:{
                    let {discr,targets}=kind;
                    let c=@try_get_const(discr,@pre_place_const);@pre_place_const=None;
                    if(c===None)continue;
                    let @constant=c.const_.try_eval_bits(tcx,@typing_env);
                    if(@constant===None)continue;
                    let target=targets.target_for_value(@constant);
                    terminator=TerminatorKind.goto(target);
                    break;
                }
                case TerminatorKind.Assert:{
                    let {target,cond,expected}=kind;
                    let c=@try_get_const(cond,@pre_place_const);@pre_place_const=None;
                    if(c===None)continue;
                    let @constant=c.const_.try_eval_bool(tcx,@typing_env);
                    if(@constant===None||@constant!==expected)continue;
                    terminator=TerminatorKind.goto(target);
                    break;
                }
                default:continue;
            }
            patch.patch_terminator(@bb,terminator);
        }
        patch.apply(body);
    }
}
${notes(0)}`;
}
