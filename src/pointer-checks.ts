import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {pointerInputs} from "./pointer-inputs";

function parse(row:Row){
  const a=read(row,`
pub(crate) struct @PointerCheck<'tcx> {
    pub(crate) cond: Operand<'tcx>,
    pub(crate) assert_kind: Box<AssertKind<Operand<'tcx>>>,
}
#[derive(Copy, Clone)]
pub(crate) enum @BorrowedFieldProjectionMode {
    @FollowProjections,
    @NoFollowProjections,
}
pub(crate) fn @check_pointers<'tcx, F>(
    tcx: TyCtxt<'tcx>,
    body: &mut Body<'tcx>,
    excluded_pointees: &[Ty<'tcx>],
    @on_finding: F,
    field_projection_mode: @BorrowedFieldProjectionMode,
) where
    F: Fn(
         TyCtxt<'tcx>,
         Place<'tcx>,
         Ty<'tcx>,
         PlaceContext,
         &mut IndexVec<Local, LocalDecl<'tcx>>,
         &mut ThinVec<Statement<'tcx>>,
         SourceInfo,
    ) -> @PointerCheck<'tcx>,
{
    if tcx.lang_items().get(LangItem::PanicImpl).is_none() {
        return;
    }
    let typing_env = body.typing_env(tcx);
    let basic_blocks = body.basic_blocks.as_mut();
    let local_decls = &mut body.local_decls;
    for block in basic_blocks.indices().rev() {
        for statement_index in (0..basic_blocks[block].statements.len()).rev() {
            let location = Location { block, statement_index };
            let statement = &basic_blocks[block].statements[statement_index];
            let source_info = statement.source_info;
            let mut @finder = @PointerFinder::new(
                tcx,
                local_decls,
                typing_env,
                excluded_pointees,
                field_projection_mode,
            );
            @finder.visit_statement(statement, location);
            for (local, ty, context) in @finder.@into_found_pointers() {
                debug!("Inserting check for {:?}", ty);
                let mut @insert_check = |@block_data: &mut BasicBlockData<'tcx>, @new_block_idx| {
                    let @pointer_check = @on_finding(
                        tcx,
                        local,
                        ty,
                        context,
                        local_decls,
                        &mut @block_data.statements,
                        source_info,
                    );
                    let @new_terminator = Terminator {
                        source_info,
                        kind: TerminatorKind::Assert {
                            cond: @pointer_check.cond,
                            expected: true,
                            target: @new_block_idx,
                            msg: @pointer_check.assert_kind,
                            unwind: UnwindAction::Unreachable,
                        },
                    };
                    std::mem::replace(&mut @block_data.terminator, @new_terminator)
                };
                basic_blocks.push_with(|@new_block_idx, basic_blocks| {
                    let @block_data = &mut basic_blocks[location.block];
                    let @remaining_stmts = @block_data.statements.split_off(location.statement_index);
                    let @old_terminator = @insert_check(@block_data, @new_block_idx);
                    BasicBlockData::new_stmts(
                        @remaining_stmts,
                        @old_terminator,
                        @block_data.is_cleanup,
                    )
                });
            }
        }
    }
}
struct @PointerFinder<'a, 'tcx> {
    tcx: TyCtxt<'tcx>,
    local_decls: &'a mut LocalDecls<'tcx>,
    typing_env: ty::TypingEnv<'tcx>,
    pointers: Vec<(Place<'tcx>, Ty<'tcx>, PlaceContext)>,
    excluded_pointees: &'a [Ty<'tcx>],
    field_projection_mode: @BorrowedFieldProjectionMode,
}
impl<'a, 'tcx> @PointerFinder<'a, 'tcx> {
    fn new(
        tcx: TyCtxt<'tcx>,
        local_decls: &'a mut LocalDecls<'tcx>,
        typing_env: ty::TypingEnv<'tcx>,
        excluded_pointees: &'a [Ty<'tcx>],
        field_projection_mode: @BorrowedFieldProjectionMode,
    ) -> Self {
        @PointerFinder {
            tcx,
            local_decls,
            typing_env,
            excluded_pointees,
            pointers: Vec::new(),
            field_projection_mode,
        }
    }
    fn @into_found_pointers(self) -> Vec<(Place<'tcx>, Ty<'tcx>, PlaceContext)> {
        self.pointers
    }
    fn @should_visit_place(&self, context: PlaceContext) -> bool {
        match context {
            PlaceContext::MutatingUse(
                MutatingUseContext::Store
                | MutatingUseContext::Call
                | MutatingUseContext::Yield
                | MutatingUseContext::Drop
                | MutatingUseContext::Borrow,
            ) => true,
            PlaceContext::NonMutatingUse(
                NonMutatingUseContext::Copy
                | NonMutatingUseContext::Move
                | NonMutatingUseContext::SharedBorrow,
            ) => true,
            _ => false,
        }
    }
}
impl<'a, 'tcx> Visitor<'tcx> for @PointerFinder<'a, 'tcx> {
    fn visit_place(&mut self, place: &Place<'tcx>, context: PlaceContext, location: Location) {
        if !self.@should_visit_place(context) || !place.is_indirect() {
            return;
        }
        let pointer = Place::from(place.local);
        let @pointer_ty = pointer.ty(self.local_decls, self.tcx).ty;
        let ty::RawPtr(mut @pointee_ty, _) = @pointer_ty.kind() else {
            trace!("Indirect, but not based on an raw ptr, not checking {:?}", place);
            return;
        };
        if matches!(self.field_projection_mode, @BorrowedFieldProjectionMode::@FollowProjections)
            && matches!(
                context,
                PlaceContext::NonMutatingUse(NonMutatingUseContext::SharedBorrow)
                    | PlaceContext::MutatingUse(MutatingUseContext::Borrow)
            )
        {
            @pointee_ty = place.ty(self.local_decls, self.tcx).ty;
        }
        if !@pointee_ty.is_sized(self.tcx, self.typing_env) {
            trace!("Raw pointer, but pointee is not known to be sized: {:?}", @pointer_ty);
            return;
        }
        let @element_ty = match @pointee_ty.kind() {
            ty::Array(ty, _) => ty,
            _ => @pointee_ty,
        };
        if self.excluded_pointees.contains(&@element_ty) {
            trace!("Skipping pointer for type: {:?}", @pointee_ty);
            return;
        }
        self.pointers.push((pointer, @pointee_ty, context));
        self.super_place(place, context, location);
    }
}
`);
  const reserved=new Set("self tcx body local typing_env basic_blocks block statement_index location statement source_info context local_decls ty pointer place k kind".split(" "));
  for(const [v] of Object.values(a)){
    need(typeName(v)===v&&!reserved.has(v),"pointer binding "+v);
    reserved.add(v);
  }
  return {a};
}

// A visitor collects every applicable pointer before editing the graph.
// The callback is invoked at the split point and can append real statements.
export function pointerChecks(tokens:Row,get:()=>RecordIndex){
  if(!["Visitor","push_with","split_off","RawPtr","PanicImpl"].every(t=>tokens.includes(t)))return;
  const {d,notes,emit}=visitorSource(tokens,parse);
  const {api,langs}=pointerInputs(get(),d);
  return notes(0,"use")+emit`import {LangItem} from "${langs}";
import {ThinVec,IndexVec,MutatingUseContext,NonMutatingUseContext,PlaceContext,Visitor,Operand,Box,AssertKind,Body,Local,LocalDecl,Statement,SourceInfo,Location,BasicBlockData,BasicBlock,InputPlace,TypingEnv,Terminator,TerminatorKind,UnwindAction,std,LocalDecls,Place,ty,Ty,TyCtxt,debug,trace,matches,bool} from "${api}";
${notes(0,"pub","(","crate",")","struct")}export interface @PointerCheck<tcx>{
    cond:Operand<tcx>,
    assert_kind:Box<AssertKind<Operand<tcx>>>,
}
${notes(0,"pub","(","crate",")","enum")}export enum @BorrowedFieldProjectionMode {
    @FollowProjections,
    @NoFollowProjections,
}
${notes(0,"pub","(","crate",")","fn")}export function @check_pointers<tcx,C extends TyCtxt<tcx>,F extends (
    tcx: C,
    pointer: Place<tcx>,
    @pointee_ty: Ty<tcx>,
    context: PlaceContext,
    local_decls: IndexVec<Local,LocalDecl<tcx>>,
    stmts: ThinVec<Statement<tcx>>,
    source_info: SourceInfo,
)=>@PointerCheck<tcx>>(
    tcx: C,
    body: Body<tcx>,
    excluded_pointees: readonly Ty<tcx>[],
    @on_finding:F,
    field_projection_mode: @BorrowedFieldProjectionMode,
){
${notes(4,"if","tcx")}    if(tcx.lang_items().get(LangItem.PanicImpl)===null)return;
    let typing_env=body.typing_env(tcx);
    let basic_blocks=body.basic_blocks.as_mut();
    let local_decls=body.local_decls;
${notes(4,"for","block")}    for(let block of basic_blocks.indices().rev()){
        for(let statement_index=basic_blocks.raw[block>>>0].statements.raw.length;statement_index-->0;){
            let location=new Location(block,statement_index);
            let statement=basic_blocks.raw[block>>>0].statements.raw[statement_index>>>0];
            let source_info=statement.source_info;
            let @finder=@PointerFinder.new(tcx,local_decls,typing_env,excluded_pointees,field_projection_mode);
            @finder.visit_statement(statement,location);
            for(let {0:local,1:ty,2:context} of @finder.@into_found_pointers()){
                debug("Inserting check for {:?}")?.(ty);
                let @insert_check=(@block_data:BasicBlockData<tcx>,@new_block_idx:BasicBlock)=>{
${notes(20,"let","pointer_check")}                    let @pointer_check=@on_finding(tcx,local,ty,context,local_decls,@block_data.statements,source_info);
                    let @new_terminator=new Terminator<tcx>(
                        source_info,
                        TerminatorKind.Assert<tcx>({
                            cond:@pointer_check.cond,
                            expected:true,
${notes(28,"target",":")}                            target:@new_block_idx,
                            msg:@pointer_check.assert_kind,
${notes(28,"unwind",":")}                            unwind:UnwindAction.Unreachable,
                        }),
                    );
${notes(20,"std","::","mem")}                    return std.mem.replace(()=>@block_data.terminator,v=>@block_data.terminator=v,@new_terminator);
                };
                basic_blocks.push_with((@new_block_idx,basic_blocks)=>{
                    let @block_data=basic_blocks[location.block>>>0];
${notes(20,"let","remaining_stmts")}                    let @remaining_stmts=@block_data.statements.split_off(location.statement_index);
${notes(20,"let","old_terminator")}                    let @old_terminator=@insert_check(@block_data,@new_block_idx);
${notes(20,"BasicBlockData","::","new_stmts")}                    return BasicBlockData.new_stmts(@remaining_stmts,@old_terminator,@block_data.is_cleanup);
                });
            }
        }
    }
}
function checked(local:Local):Local{
    if(!Number.isInteger(local)||local<0)throw RangeError("invalid local");
    return local;
}
class @PointerFinder<tcx> extends Visitor<tcx>{
    pointers:[Place<tcx>,Ty<tcx>,PlaceContext][]=[];
    private constructor(
        readonly tcx:TyCtxt<tcx>,
        readonly local_decls:LocalDecls<tcx>,
        readonly typing_env:TypingEnv<tcx>,
        readonly excluded_pointees:readonly Ty<tcx>[],
        readonly field_projection_mode:@BorrowedFieldProjectionMode,
    ){super();}
    static new<tcx>(
        tcx:TyCtxt<tcx>,local_decls:LocalDecls<tcx>,typing_env:TypingEnv<tcx>,
        excluded_pointees:readonly Ty<tcx>[],field_projection_mode:@BorrowedFieldProjectionMode,
    ){
        return new @PointerFinder(tcx,local_decls,typing_env,excluded_pointees,field_projection_mode);
    }
    @into_found_pointers():[Place<tcx>,Ty<tcx>,PlaceContext][]{
        return this.pointers;
    }
${notes(4,"fn","should_visit_place")}    @should_visit_place(context:PlaceContext):bool{
        return matches(context,"MutatingUse",MutatingUseContext.Store,MutatingUseContext.Call,
            MutatingUseContext.Yield,MutatingUseContext.Drop,MutatingUseContext.Borrow)
            ||matches(context,"NonMutatingUse",NonMutatingUseContext.Copy,NonMutatingUseContext.Move,NonMutatingUseContext.SharedBorrow);
    }
    visit_place(place:InputPlace<tcx>,context:PlaceContext,location:Location){
        let self=this;
        if(!self.@should_visit_place(context)||!place.is_indirect())return;
${notes(8,"let","pointer")}        let pointer=Place.from<tcx>(place instanceof Place ? place.local : checked(place.local));
        let @pointer_ty=pointer.ty(self.local_decls,self.tcx).ty;
${notes(8,"let","ty","::","RawPtr")}        let k=@pointer_ty.kind();
        if(k.tag!==ty.RawPtr){
            trace("Indirect, but not based on an raw ptr, not checking {:?}")?.(place);
            return;
        }
        let @pointee_ty=k.RawPtr[0];
${notes(8,"if","matches")}        if(self.field_projection_mode===@BorrowedFieldProjectionMode.@FollowProjections
            &&(matches(context,"NonMutatingUse",NonMutatingUseContext.SharedBorrow)
            ||matches(context,"MutatingUse",MutatingUseContext.Borrow))){
${notes(12,"pointee_ty","=","place")}            @pointee_ty=place.ty(self.local_decls,self.tcx).ty;
        }
${notes(8,"if","!","pointee_ty")}        if(!@pointee_ty.is_sized(self.tcx,self.typing_env)){
            trace("Raw pointer, but pointee is not known to be sized: {:?}")?.(@pointer_ty);
            return;
        }
${notes(8,"let","element_ty")}        let kind=@pointee_ty.kind();
        let @element_ty=@pointee_ty;
        if(kind.tag===ty.Array)[@element_ty]=kind.Array;
${notes(8,"if","self",".","excluded_pointees")}        if(self.excluded_pointees.includes(@element_ty)){
            trace("Skipping pointer for type: {:?}")?.(@pointee_ty);
            return;
        }
        self.pointers.push([pointer,@pointee_ty,context]);
        self.super_place(place,context,location);
    }
}
`+notes(0);
}
