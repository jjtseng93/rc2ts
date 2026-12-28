// Two-phase edge splitting. The local action enum is a nullable index:
// Call has no payload and Asm(0) must remain distinct from it.
import {read} from "./choice-head";
import {edgeInputs} from "./edge-inputs";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {typeName} from "./record-fields";

function parse(row:Row){
  const a=read(row,`
#[derive(PartialEq)]
pub(super) enum @AddCallGuards {
    @AllCallEdges,
    @CriticalCallEdges,
}
pub(super) use self::@AddCallGuards::*;
impl<'@life> crate::MirPass<'@life> for @AddCallGuards {
    fn run_pass(&self, _tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        let mut @pred_count = IndexVec::from_elem(0u8, &body.basic_blocks);
        for (_, @data) in body.basic_blocks.iter_enumerated() {
            for @succ in @data.terminator.successors() {
                @pred_count[@succ] = @pred_count[@succ].saturating_add(1);
            }
        }
        enum @Action {
            Call,
            Asm { @target_index: usize },
        }
        let mut @work = Vec::with_capacity(body.basic_blocks.len());
        for (@bb, block) in body.basic_blocks.iter_enumerated() {
            let term = &block.terminator;
            match term.kind {
                TerminatorKind::Call { target: Some(@destination), unwind, .. }
                    if @pred_count[@destination] > 1
                        && (@generates_invoke(unwind) || self == &@AllCallEdges) =>
                {
                    @work.push((@bb, @Action::Call));
                }
                TerminatorKind::InlineAsm {
                    asm_macro: InlineAsmMacro::Asm,
                    ref targets,
                    ref operands,
                    unwind,
                    ..
                } if self == &@CriticalCallEdges => {
                    let @has_outputs = operands.iter().any(|@op| {
                        matches!(@op, InlineAsmOperand::InOut { .. } | InlineAsmOperand::Out { .. })
                    });
                    let @has_labels =
                        operands.iter().any(|@op| matches!(@op, InlineAsmOperand::Label { .. }));
                    if @has_outputs && (@has_labels || @generates_invoke(unwind)) {
                        for (@target_index, target) in targets.iter().enumerate() {
                            if @pred_count[*target] > 1 {
                                @work.push((@bb, @Action::Asm { @target_index }));
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        if @work.is_empty() {
            return;
        }
        let mut @new_blocks = Vec::with_capacity(@work.len());
        let @cur_len = body.basic_blocks.len();
        let mut @new_block = |source_info: SourceInfo, is_cleanup: bool, target: BasicBlock| {
            let block = BasicBlockData::new(
                Terminator { source_info, kind: TerminatorKind::goto(target) },
                is_cleanup,
            );
            let @idx = @cur_len + @new_blocks.len();
            @new_blocks.push(block);
            BasicBlock::new(@idx)
        };
        let @basic_blocks = body.basic_blocks.as_mut();
        for (@source, @action) in @work {
            let block = &mut @basic_blocks[@source];
            let is_cleanup = block.is_cleanup;
            let term = &mut block.terminator;
            let source_info = term.source_info;
            let @destination = match @action {
                @Action::Call => {
                    let TerminatorKind::Call { target: Some(ref mut @destination), .. } = term.kind
                    else {
                        unreachable!()
                    };
                    @destination
                }
                @Action::Asm { @target_index } => {
                    let TerminatorKind::InlineAsm { ref mut targets, .. } = term.kind else {
                        unreachable!()
                    };
                    &mut targets[@target_index]
                }
            };
            *@destination = @new_block(source_info, is_cleanup, *@destination);
        }
        debug!(@@message, @new_blocks.len());
        @basic_blocks.extend(@new_blocks);
    }
    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
}
fn @generates_invoke(unwind: UnwindAction) -> bool {
    match unwind {
        UnwindAction::Continue | UnwindAction::Unreachable => false,
        UnwindAction::Cleanup(_) | UnwindAction::Terminate(_) => true,
    }
}
`);
  const reserved=new Set(("m self crate debug Pass PassPolicy term target body source_info is_cleanup operands "+
    "block kind asm_macro unwind targets _tcx _ctx run_pass policy prototype constructor").split(" "));
  for(const [key,[name]] of Object.entries(a)){
    if(key==="message"){
      need(/^"[^"\\]*\{\}[^"\\]*"$/.test(name),"single debug argument");
    }else{
      need(!reserved.has(typeName(name)),"edge pass binding "+name);
      reserved.add(name);
    }
  }
  return {a};
}

export function callEdges(tokens:Row,get:()=>RecordIndex){
  if(!["InlineAsmMacro","MirPass","successors","saturating_add","InlineAsmOperand"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse),host="@rc2ts/host";
  const api=edgeInputs(get(),d,a.message[0],a.new_blocks[0]);
  return notes(0,"use")+emit`import * as m from "${api}";
import {debug} from "${host}";
import * as crate from ".";
import {PassPolicy} from ".";

export enum @AddCallGuards {
    @AllCallEdges,
    @CriticalCallEdges,
}
export const {@AllCallEdges,@CriticalCallEdges}=@AddCallGuards;

export class Pass<@life> extends crate.MirPass<@life,m.Body<@life>>{
    readonly type_name = "@AddCallGuards";
    constructor(readonly self:@AddCallGuards){super();}
    run_pass(_tcx:m.TyCtxt<@life>, body:m.Body<@life>){
        const self=this.self;
        let @pred_count=m.IndexVec.from_elem(0,body.basic_blocks);
        for(let {block:@data} of body.basic_blocks.iter_enumerated()){
            for(let @succ of @data.terminator.successors()){
                @pred_count[@succ]=m.u8.saturating_add(@pred_count[@succ],1);
            }
        }
        const @Action={Call:null,Asm(@target_index:m.usize){return @target_index;}};
        let @work:[m.BasicBlock,m.usize|null][]=[];
        for(let {${a.bb[0]==="bb"?"bb":"bb:"+typeName(a.bb[0])},block} of body.basic_blocks.iter_enumerated()){
            let {kind}=block.terminator;
            switch(kind.tag){
                case m.TerminatorKind.Call:{
                    let {target:@destination,unwind}=kind;
                    if(@destination!==m.None&&@pred_count[@destination]>1&&(@generates_invoke(unwind)||self===@AllCallEdges)){
${notes(24,"work",".","push")}                        @work.push([@bb,@Action.Call]);
                    }
                    break;
                }
                case m.TerminatorKind.InlineAsm:{
                    let {asm_macro,targets,operands,unwind}=kind;
                    if(asm_macro!==m.InlineAsmMacro.Asm||self!==@CriticalCallEdges)continue;
                    let @has_outputs=operands.iter().any(@op=>@op.tag===m.InlineAsmOperand.InOut||@op.tag===m.InlineAsmOperand.Out);
                    let @has_labels=operands.iter().any(@op=>@op.tag===m.InlineAsmOperand.Label);
                    if(@has_outputs&&(@has_labels||@generates_invoke(unwind))){
                        for(let [@target_index,target] of targets.iter().enumerate()){
                            if(@pred_count[target]>1)@work.push([@bb,@Action.Asm(@target_index)]);
                        }
                    }
                }
            }
        }
        if(!@work.length)return;
${notes(8,"let","mut","new_blocks")}        let @new_blocks:m.BasicBlockData<@life>[]=[];
        let @cur_len=body.basic_blocks.len();
        let @new_block=(source_info:m.SourceInfo,is_cleanup:m.bool,target:m.BasicBlock)=>{
            let block=m.BasicBlockData.new<@life>({source_info,kind:m.TerminatorKind.goto(target)},is_cleanup);
            let @idx=@cur_len+@new_blocks.length;
            @new_blocks.push(block);
            return m.BasicBlock.new(@idx);
        };
        let @basic_blocks=body.basic_blocks.as_mut();
        for(let [@source,@action] of @work){
            let block=@basic_blocks.at(@source);
            let is_cleanup=block.is_cleanup;
            let {kind}=block.terminator;
            let source_info=block.terminator.source_info;
            switch(@action){
                case @Action.Call:{
                    if(kind.tag!==m.TerminatorKind.Call||kind.target===m.None)m.unreachable();
                    kind.target=@new_block(source_info,is_cleanup,kind.target);
                    break;
                }
                default:{let @target_index=@action>>>0;
                    if(kind.tag!==m.TerminatorKind.InlineAsm)m.unreachable();
                    let targets=kind.targets;
                    targets.set(@target_index,@new_block(source_info,is_cleanup,targets.at(@target_index)));
                }
            }
        }
        debug(${a.message[0]})?.(@new_blocks.length);
        @basic_blocks.extend(@new_blocks);
    }
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required;
    }
}

${notes(0,"fn","generates_invoke")}function @generates_invoke(unwind:m.UnwindAction):m.bool{
    switch(unwind.tag){
        case m.UnwindAction.Continue:case m.UnwindAction.Unreachable:return false;
        case m.UnwindAction.Cleanup:case m.UnwindAction.Terminate:return true;
    }
}
`+notes(0);
}
