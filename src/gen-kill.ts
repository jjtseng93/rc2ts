import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {genKillInputs} from "./gen-kill-inputs";

// A backwards transfer with the same GenKill operations for plain and
// transitive liveness. Keep call outputs delayed until the return edge.
export function genKill(tokens:Row,get:()=>RecordIndex){
  if(!["Analysis","GenKill","CallReturnPlaces","Visitor","apply_primary_statement_effect"].every(t=>tokens.includes(t)))return;
  const {d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
pub struct @MaybeLiveLocals;
impl<'tcx> Analysis<'tcx> for @MaybeLiveLocals {
    type Domain = DenseBitSet<Local>;
    type Direction = Backward;
    const NAME: &'static str = "liveness";
    fn bottom_value(&self, body: &mir::Body<'tcx>) -> Self::Domain {
        DenseBitSet::new_empty(body.local_decls.len())
    }
    fn initialize_start_block(&self, _: &mir::Body<'tcx>, _: &mut Self::Domain) {
    }
    fn apply_primary_statement_effect(
        &self,
        state: &mut Self::Domain,
        statement: &mir::Statement<'tcx>,
        location: Location,
    ) {
        @LivenessTransferFunction(state).visit_statement(statement, location);
    }
    fn apply_primary_terminator_effect(
        &self,
        state: &mut Self::Domain,
        terminator: &mir::Terminator<'tcx>,
        location: Location,
    ) {
        @LivenessTransferFunction(state).visit_terminator(terminator, location);
    }
    fn apply_call_return_effect(
        &self,
        state: &mut Self::Domain,
        _block: mir::BasicBlock,
        @return_places: CallReturnPlaces<'_, 'tcx>,
    ) {
        if let CallReturnPlaces::Yield(@resume_place) = @return_places {
            @YieldResumeEffect(state).visit_place(
                &@resume_place,
                PlaceContext::MutatingUse(MutatingUseContext::Yield),
                Location::START,
            )
        } else {
            @return_places.for_each(|place| {
                if let Some(local) = place.as_local() {
                    state.kill(local);
                }
            });
        }
    }
}
pub struct @LivenessTransferFunction<'a, I>(pub &'a mut I);
impl<'tcx, I> Visitor<'tcx> for @LivenessTransferFunction<'_, I>
where
    I: GenKill<Local>,
{
    fn visit_place(&mut self, place: &mir::Place<'tcx>, context: PlaceContext, location: Location) {
        if let PlaceContext::MutatingUse(MutatingUseContext::Yield) = context {
            return;
        }
        match @DefUse::@for_place(*place, context) {
            @DefUse::@Def => {
                if let PlaceContext::MutatingUse(
                    MutatingUseContext::Call | MutatingUseContext::AsmOutput,
                ) = context
                {
                } else {
                    self.0.kill(place.local);
                }
            }
            @DefUse::@Use => self.0.gen_(place.local),
            @DefUse::@PartialWrite | @DefUse::NonUse => {}
        }
        self.visit_projection(place.as_ref(), context, location);
    }
    fn visit_local(&mut self, local: Local, context: PlaceContext, _: Location) {
        @DefUse::@apply(self.0, local.into(), context);
    }
}
struct @YieldResumeEffect<'a>(&'a mut DenseBitSet<Local>);
impl<'tcx> Visitor<'tcx> for @YieldResumeEffect<'_> {
    fn visit_place(&mut self, place: &mir::Place<'tcx>, context: PlaceContext, location: Location) {
        @DefUse::@apply(self.0, *place, context);
        self.visit_projection(place.as_ref(), context, location);
    }
    fn visit_local(&mut self, local: Local, context: PlaceContext, _: Location) {
        @DefUse::@apply(self.0, local.into(), context);
    }
}
pub enum @DefUse {
    @Def,
    @Use,
    @PartialWrite,
    NonUse,
}
impl @DefUse {
    fn @apply(state: &mut impl GenKill<Local>, place: Place<'_>, context: PlaceContext) {
        match @DefUse::@for_place(place, context) {
            @DefUse::@Def => state.kill(place.local),
            @DefUse::@Use => state.gen_(place.local),
            @DefUse::@PartialWrite | @DefUse::NonUse => {}
        }
    }
    pub fn @for_place(place: Place<'_>, context: PlaceContext) -> @DefUse {
        match context {
            PlaceContext::NonUse(_) => @DefUse::NonUse,
            PlaceContext::MutatingUse(
                MutatingUseContext::Call
                | MutatingUseContext::Yield
                | MutatingUseContext::AsmOutput
                | MutatingUseContext::Store,
            ) => {
                if place.is_indirect() {
                    @DefUse::@Use
                } else if place.projection.is_empty() {
                    @DefUse::@Def
                } else {
                    @DefUse::@PartialWrite
                }
            }
            PlaceContext::MutatingUse(MutatingUseContext::SetDiscriminant) => {
                if place.is_indirect() { @DefUse::@Use } else { @DefUse::@PartialWrite }
            }
            PlaceContext::MutatingUse(
                MutatingUseContext::RawBorrow
                | MutatingUseContext::Borrow
                | MutatingUseContext::Drop,
            )
            | PlaceContext::NonMutatingUse(
                NonMutatingUseContext::RawBorrow
                | NonMutatingUseContext::Copy
                | NonMutatingUseContext::Inspect
                | NonMutatingUseContext::Move
                | NonMutatingUseContext::PlaceMention
                | NonMutatingUseContext::FakeBorrow
                | NonMutatingUseContext::SharedBorrow,
            ) => @DefUse::@Use,
            PlaceContext::MutatingUse(MutatingUseContext::Projection)
            | PlaceContext::NonMutatingUse(NonMutatingUseContext::Projection) => {
                unreachable!("A projection could be a def or a use and must be handled separately")
            }
        }
    }
}
pub struct @MaybeTransitiveLiveLocals<'a> {
    @always_live: &'a DenseBitSet<Local>,
    @debuginfo_locals: &'a DenseBitSet<Local>,
}
impl<'a> @MaybeTransitiveLiveLocals<'a> {
    pub fn new(
        @always_live: &'a DenseBitSet<Local>,
        @debuginfo_locals: &'a DenseBitSet<Local>,
    ) -> Self {
        @MaybeTransitiveLiveLocals { @always_live, @debuginfo_locals }
    }
    pub fn @can_be_removed_if_dead<'tcx>(
        @stmt_kind: &StatementKind<'tcx>,
        @always_live: &DenseBitSet<Local>,
        @debuginfo_locals: &DenseBitSet<Local>,
    ) -> Option<Place<'tcx>> {
        let @destination = match @stmt_kind {
            StatementKind::Assign((place, rvalue)) => (rvalue.is_safe_to_remove()
                && (!@debuginfo_locals.contains(place.local)
                    || (place.as_local().is_some() && @stmt_kind.as_debuginfo().is_some())))
            .then_some(*place),
            StatementKind::SetDiscriminant { place, .. } => {
                (!@debuginfo_locals.contains(place.local)).then_some(**place)
            }
            StatementKind::StorageAlloc(local) => {
                (!@debuginfo_locals.contains(*local)).then_some((*local).into())
            }
            StatementKind::FakeRead(_)
            | StatementKind::StorageLive(_)
            | StatementKind::StorageDead(_)
            | StatementKind::AscribeUserType(..)
            | StatementKind::PlaceMention(..)
            | StatementKind::Coverage(..)
            | StatementKind::Intrinsic(..)
            | StatementKind::ConstEvalCounter
            | StatementKind::BackwardIncompatibleDropHint { .. }
            | StatementKind::Nop => None,
        };
        if let Some(@destination) = @destination
            && !@destination.is_indirect()
            && !@always_live.contains(@destination.local)
        {
            return Some(@destination);
        }
        None
    }
}
impl<'a, 'tcx> Analysis<'tcx> for @MaybeTransitiveLiveLocals<'a> {
    type Domain = DenseBitSet<Local>;
    type Direction = Backward;
    const NAME: &'static str = "transitive liveness";
    fn bottom_value(&self, body: &mir::Body<'tcx>) -> Self::Domain {
        @MaybeLiveLocals.bottom_value(body)
    }
    fn initialize_start_block(&self, body: &mir::Body<'tcx>, state: &mut Self::Domain) {
        @MaybeLiveLocals.initialize_start_block(body, state)
    }
    fn apply_primary_statement_effect(
        &self,
        state: &mut Self::Domain,
        statement: &mir::Statement<'tcx>,
        location: Location,
    ) {
        if let Some(@destination) =
            Self::@can_be_removed_if_dead(&statement.kind, self.@always_live, self.@debuginfo_locals)
            && !state.contains(@destination.local)
        {
            return;
        }
        @MaybeLiveLocals.apply_primary_statement_effect(state, statement, location);
    }
    fn apply_primary_terminator_effect(
        &self,
        state: &mut Self::Domain,
        terminator: &mir::Terminator<'tcx>,
        location: Location,
    ) {
        @MaybeLiveLocals.apply_primary_terminator_effect(state, terminator, location)
    }
    fn apply_call_return_effect(
        &self,
        state: &mut Self::Domain,
        block: mir::BasicBlock,
        @return_places: CallReturnPlaces<'_, 'tcx>,
    ) {
        @MaybeLiveLocals.apply_call_return_effect(state, block, @return_places);
    }
}
`)}));
  const api=genKillInputs(get(),d);
  // The two verified visit_local bodies are identical. Keep one method
  // implementation while retaining separate overrides for visit_place.
  return emit`import {DenseBitSet,MutatingUseContext,NonMutatingUseContext,PlaceContext,Visitor,mir,CallReturnPlaces,Local,Location,Place,StatementKind,Analysis,Backward,GenKill,Domain,as_ref,unreachable} from "${api}";

${notes(0,"pub","struct","MaybeLiveLocals")}export class @MaybeLiveLocals<tcx> implements Analysis<tcx>{
    readonly Direction=Backward;
    readonly NAME="liveness";
    bottom_value(body:mir.Body<tcx>){
${notes(8,"DenseBitSet","::","new_empty")}        return DenseBitSet.new_empty<Local>(body.local_decls.length);
    }
${notes(4,"fn","initialize_start_block")}    initialize_start_block(_:mir.Body<tcx>,_state:Domain){
${notes(8,"}","fn","apply_primary_statement_effect")}    }
    apply_primary_statement_effect(state:Domain,statement:mir.Statement<tcx>,location:Location){
        new @LivenessTransferFunction(state).visit_statement(statement,location);
    }
    apply_primary_terminator_effect(state:Domain,terminator:mir.Terminator<tcx>,location:Location){
        new @LivenessTransferFunction(state).visit_terminator(terminator,location);
    }
    apply_call_return_effect(state:Domain,_block:mir.BasicBlock,@return_places:CallReturnPlaces<tcx>){
        if(@return_places.tag==="Yield"){
            let @resume_place=@return_places.Yield;
            new @YieldResumeEffect(state).visit_place(@resume_place,PlaceContext.MutatingUse(MutatingUseContext.Yield),Location.START);
        }else{
            @return_places.for_each(place=>{
                const local=place.as_local();
                if(local!==null)state.kill(local);
            });
        }
    }
}
export class @LivenessTransferFunction<tcx,I extends GenKill<Local>> extends Visitor<tcx>{
    constructor(readonly state:I){super();}
    visit_place(place:Place<tcx>,context:PlaceContext,location:Location){
        if(context.tag==="MutatingUse"&&context.data===MutatingUseContext.Yield){
${notes(12,"return",";")}            return;
        }
        switch(@DefUse.@for_place(place,context)){
            case @DefUse.@Def:{
                if(context.tag==="MutatingUse"&&(context.data===MutatingUseContext.Call||context.data===MutatingUseContext.AsmOutput)){
${notes(16,"else","{","self",".","0",".","kill")}                }else{
                    this.state.kill(place.local);
                }
                break;
            }
            case @DefUse.@Use:this.state.gen_(place.local);break;
            case @DefUse.@PartialWrite:case @DefUse.NonUse:break;
        }
        this.visit_projection(as_ref(place),context,location);
    }
    visit_local=visit_local;
}
function visit_local(this:{state:GenKill<Local>},local:Local,context:PlaceContext,_:Location){
    @DefUse.@apply(this.state,Place.from(local),context);
}
class @YieldResumeEffect<tcx> extends Visitor<tcx>{
    constructor(readonly state:DenseBitSet<Local>){super();}
    visit_place(place:Place<tcx>,context:PlaceContext,location:Location){
        @DefUse.@apply(this.state,place,context);
        this.visit_projection(as_ref(place),context,location);
    }
    visit_local=visit_local;
}
export type @DefUse=0|1|2|3;
export const @DefUse={
${notes(4,"Def",",")}    @Def:0,
${notes(4,"Use",",")}    @Use:1,
${notes(4,"PartialWrite",",")}    @PartialWrite:2,
${notes(4,"NonUse",",")}    NonUse:3,
    @apply<tcx>(state:GenKill<Local>,place:Place<tcx>,context:PlaceContext){
        switch(@DefUse.@for_place(place,context)){
            case @DefUse.@Def:state.kill(place.local);break;
            case @DefUse.@Use:state.gen_(place.local);break;
            case @DefUse.@PartialWrite:case @DefUse.NonUse:break;
        }
    },
    @for_place<tcx>(place:Place<tcx>,context:PlaceContext):@DefUse{
        switch(context.tag){
            case "NonUse":return @DefUse.NonUse;
            case "MutatingUse":switch(context.data){
                case MutatingUseContext.Call:
                case MutatingUseContext.Yield:
                case MutatingUseContext.AsmOutput:
                case MutatingUseContext.Store:
${notes(20,"if","place",".","is_indirect")}                    if(place.is_indirect())return @DefUse.@Use;
                    else if(!place.projection.length)return @DefUse.@Def;
                    else return @DefUse.@PartialWrite;
${notes(16,"PlaceContext","::","MutatingUse","(","MutatingUseContext","::","SetDiscriminant")}                case MutatingUseContext.SetDiscriminant:
                    return place.is_indirect()?@DefUse.@Use:@DefUse.@PartialWrite;
${notes(16,"PlaceContext","::","MutatingUse","(","MutatingUseContext","::","RawBorrow")}                case MutatingUseContext.RawBorrow:
                case MutatingUseContext.Borrow:
                case MutatingUseContext.Drop:return @DefUse.@Use;
                case MutatingUseContext.Projection:break;
            }
            break;
            case "NonMutatingUse":switch(context.data){
                case NonMutatingUseContext.RawBorrow:
                case NonMutatingUseContext.Copy:
                case NonMutatingUseContext.Inspect:
                case NonMutatingUseContext.Move:
                case NonMutatingUseContext.PlaceMention:
                case NonMutatingUseContext.FakeBorrow:
                case NonMutatingUseContext.SharedBorrow:return @DefUse.@Use;
                case NonMutatingUseContext.Projection:break;
            }
        }
        return unreachable("A projection could be a def or a use and must be handled separately");
    }
} as const;
${notes(0,"pub","struct","MaybeTransitiveLiveLocals")}export class @MaybeTransitiveLiveLocals<tcx> implements Analysis<tcx>{
    constructor(readonly @always_live:DenseBitSet<Local>,readonly @debuginfo_locals:DenseBitSet<Local>){}
${notes(4,"pub","fn","new")}    static new<tcx>(@always_live:DenseBitSet<Local>,@debuginfo_locals:DenseBitSet<Local>){
        return new @MaybeTransitiveLiveLocals<tcx>(@always_live,@debuginfo_locals);
    }
    static @can_be_removed_if_dead<tcx>(@stmt_kind:StatementKind<tcx>,@always_live:DenseBitSet<Local>,@debuginfo_locals:DenseBitSet<Local>):Place<tcx>|null{
${notes(8,"let","destination","=")}        let @destination:Place<tcx>|null=null;
        switch(@stmt_kind.kind){
            case "Assign":{
                let {lhs:place,rvalue}=@stmt_kind.Assign;
                @destination=rvalue.is_safe_to_remove()&&(!@debuginfo_locals.contains(place.local)||(place.as_local()!==null&&@stmt_kind.as_debuginfo()!==null))?place:null;
                break;
            }
            case "SetDiscriminant":{
                const {place}=@stmt_kind;
                @destination=!@debuginfo_locals.contains(place.local)?place:null;
                break;
            }
            case "StorageAlloc":{
                const local=@stmt_kind.StorageAlloc;
                @destination=!@debuginfo_locals.contains(local)?Place.from(local):null;
                break;
            }
${notes(12,"StatementKind","::","FakeRead")}            case "FakeRead":case "StorageLive":case "StorageDead":case "AscribeUserType":case "PlaceMention":case "Coverage":case "Intrinsic":case "ConstEvalCounter":case "BackwardIncompatibleDropHint":case "Nop":break;
        }
        if(@destination!==null&&!@destination.is_indirect()&&!@always_live.contains(@destination.local)){
            return @destination;
        }
        return null;
    }
    readonly Direction=Backward;
    readonly NAME="transitive liveness";
    private readonly @MaybeLiveLocals=new @MaybeLiveLocals<tcx>();
    bottom_value(body:mir.Body<tcx>){
        return this.@MaybeLiveLocals.bottom_value(body);
    }
    initialize_start_block(body:mir.Body<tcx>,state:Domain){
        this.@MaybeLiveLocals.initialize_start_block(body,state);
    }
    apply_primary_statement_effect(state:Domain,statement:mir.Statement<tcx>,location:Location){
${notes(8,"if","let","Some","(","destination",")","=","Self")}        const @destination=@MaybeTransitiveLiveLocals.@can_be_removed_if_dead(statement.kind,this.@always_live,this.@debuginfo_locals);
        if(@destination!==null&&!state.contains(@destination.local)){
${notes(12,"return",";")}            return;
        }
        this.@MaybeLiveLocals.apply_primary_statement_effect(state,statement,location);
    }
    apply_primary_terminator_effect(state:Domain,terminator:mir.Terminator<tcx>,location:Location){
        this.@MaybeLiveLocals.apply_primary_terminator_effect(state,terminator,location);
    }
    apply_call_return_effect(state:Domain,block:mir.BasicBlock,@return_places:CallReturnPlaces<tcx>){
        this.@MaybeLiveLocals.apply_call_return_effect(state,block,@return_places);
    }
}
`+notes(0);
}
