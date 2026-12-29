import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import type {RecordIndex} from "./record-index";
import {guardInputs} from "./guard-inputs";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

// Keep guard creation, duplicate suppression and dereference prefixes
// in the same order as the source, with shared captures for recursion.
function parse(items:Row){
  const a=read(items,`impl<'a, 'tcx> Builder<'a, 'tcx> {
    pub(crate) fn @false_edges(
        &mut self,
        @from_block: BasicBlock,
        real_target: BasicBlock,
        imaginary_target: BasicBlock,
        source_info: SourceInfo,
    ) {
        if imaginary_target != real_target {
            self.cfg.terminate(
                @from_block,
                source_info,
                TerminatorKind::FalseEdge { real_target, imaginary_target },
            );
        } else {
            self.cfg.goto(@from_block, source_info, real_target);
        }
    }
}
pub(super) fn @collect_fake_borrows<'tcx>(
    cx: &mut Builder<'_, 'tcx>,
    @candidates: &[Candidate<'tcx>],
    @temp_span: Span,
    scrutinee_base: PlaceBase,
) -> Vec<(Place<'tcx>, Local, FakeBorrowKind)> {
    if @candidates.iter().all(|@candidate| !@candidate.has_guard) {
        return Vec::new();
    }
    let mut @collector =
        @FakeBorrowCollector { cx, scrutinee_base, fake_borrows: FxIndexMap::default() };
    for @candidate in @candidates.iter() {
        @collector.@visit_candidate(@candidate);
    }
    let fake_borrows = @collector.fake_borrows;
    debug!(@@msg, fake_borrows);
    let tcx = cx.tcx;
    fake_borrows
        .iter()
        .map(|(@matched_place, @borrow_kind)| {
            let @fake_borrow_deref_ty = @matched_place.ty(&cx.local_decls, tcx).ty;
            let @fake_borrow_ty =
                Ty::new_imm_ref(tcx, tcx.lifetimes.re_erased, @fake_borrow_deref_ty);
            let mut @fake_borrow_temp = LocalDecl::new(@fake_borrow_ty, @temp_span);
            @fake_borrow_temp.local_info = ClearCrossCrate::Set(Box::new(LocalInfo::FakeBorrow));
            let @fake_borrow_temp = cx.local_decls.push(@fake_borrow_temp);
            (*@matched_place, @fake_borrow_temp, *@borrow_kind)
        })
        .collect()
}
pub(super) struct @FakeBorrowCollector<'a, 'b, 'tcx> {
    cx: &'a mut Builder<'b, 'tcx>,
    scrutinee_base: PlaceBase,
    fake_borrows: FxIndexMap<Place<'tcx>, FakeBorrowKind>,
}
impl<'a, 'b, 'tcx> @FakeBorrowCollector<'a, 'b, 'tcx> {
    fn @fake_borrow(&mut self, place: Place<'tcx>, kind: FakeBorrowKind) {
        if self.fake_borrows.get(&place).is_some_and(|k| *k >= kind) {
            return;
        }
        self.fake_borrows.insert(place, kind);
        self.@fake_borrow_deref_prefixes(place);
    }
    fn @fake_borrow_deref_prefixes(&mut self, place: Place<'tcx>) {
        for (@place_ref, @elem) in place.as_ref().iter_projections().rev() {
            if let ProjectionElem::Deref = @elem {
                let place = @place_ref.to_place(self.cx.tcx);
                if self.fake_borrows.get(&place).is_some() {
                    return;
                }
                self.fake_borrows.insert(place, FakeBorrowKind::Shallow);
            }
        }
    }
    fn @visit_candidate(&mut self, @candidate: &Candidate<'tcx>) {
        for @binding in &@candidate.extra_data.bindings {
            if let super::SubpatternBindings::One(@binding) = @binding {
                self.@visit_binding(@binding);
            }
        }
        for @match_pair in &@candidate.match_pairs {
            self.@visit_match_pair(@match_pair);
        }
    }
    fn @visit_flat_pat(&mut self, @flat_pat: &FlatPat<'tcx>) {
        for @binding in &@flat_pat.extra_data.bindings {
            if let super::SubpatternBindings::One(@binding) = @binding {
                self.@visit_binding(@binding);
            }
        }
        for @match_pair in &@flat_pat.match_pairs {
            self.@visit_match_pair(@match_pair);
        }
    }
    fn @visit_match_pair(&mut self, @match_pair: &MatchPairTree<'tcx>) {
        match @match_pair.kind {
            MatchPairKind::Or { ref or_subpats } => {
                for @flat_pat in or_subpats {
                    self.@visit_flat_pat(@flat_pat);
                }
            }
            MatchPairKind::Testable { place, ref testable_case, ref subpairs } => {
                if matches!(
                    testable_case,
                    TestableCase::Deref { .. }
                        | TestableCase::Constant { kind: PatConstKind::Aggregate, .. }
                ) {
                    self.@fake_borrow(place, FakeBorrowKind::Deep);
                } else {
                    self.@fake_borrow(place, FakeBorrowKind::Shallow);
                    for @subpair in subpairs {
                        self.@visit_match_pair(@subpair);
                    }
                }
            }
        }
    }
    fn @visit_binding(&mut self, Binding { source, .. }: &Binding<'tcx>) {
        if let PlaceBase::Local(l) = self.scrutinee_base
            && l != source.local
        {
            return;
        }
        self.@fake_borrow_deref_prefixes(*source);
    }
}
#[must_use]
pub(crate) fn @ref_pat_borrow_kind(@ref_mutability: Mutability) -> BorrowKind {
    match @ref_mutability {
        Mutability::Mut => BorrowKind::Mut { kind: MutBorrowKind::Default },
        Mutability::Not => BorrowKind::Shared,
    }
}`);
  return {a};
}

export function guardBorrows(tokens:Row,get:()=>RecordIndex){
  if(!["PatConstKind","SubpatternBindings","iter_projections","MatchPairTree","FakeBorrowKind"].every(n=>tokens.includes(n)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  const required=new Set(["rustc_data_structures::fx::FxIndexMap","rustc_middle::mir","rustc_middle::ty::Ty","rustc_span::Span","tracing::debug",
    "crate::builder::Builder","crate::builder::expr::as_place::PlaceBase",
    ...["Binding","Candidate","FlatPat","MatchPairKind","MatchPairTree","PatConstKind","TestableCase"].map(n=>"crate::builder::matches::"+n)]);
  for(const u of d.uses){
    const p=u.path.join("::");
    need(!u.vis&&!u.extern&&required.delete(p)&&u.glob===(p==="rustc_middle::mir")&&(u.glob||u.local===u.path.at(-1)),"guard import "+p);
  }
  need(!required.size&&!d.modules.length,"guard inputs");
  const ctx=get(),s=ctx.scope,msg=a.msg[0];
  need(msg.startsWith('"')&&s.prelude("Box")&&s.prelude("matches")&&s.prelude("Vec"),"guard prelude");
  const bound=Object.entries(a).filter(([k])=>k!=="msg").map(([,v])=>v[0]);
  distinct([...bound,"cfg","constructor_","fake_borrows","tcx","cx","scrutinee_base","local","source","debug","real_target","imaginary_target","source_info","place","kind","l","k",
    "Builder","Frame","FxIndexMap","Vec","Ty","LocalDecl","LocalInfo","BorrowKind","MutBorrowKind","FakeBorrowKind","Mutability","Box","ClearCrossCrate","TerminatorKind"]);
  verifyEvent(s,"debug",[msg,",","fake_borrows"]);
  const path=guardInputs(ctx);
  return notes(0,"use")+`import {FxIndexMap,LocalDecl,ClearCrossCrate,Box,LocalInfo,Place,FakeBorrowKind,MutBorrowKind,BorrowKind,BasicBlock,SourceInfo,TerminatorKind,Local,Mutability} from "${path}";
import {Ty,Span} from "${path}";
import {debug} from "@rc2ts/host";
import {Frame,PlaceBase,Binding,Candidate,FlatPat,MatchPairKind,MatchPairTree,PatConstKind,TestableCase,Vec} from "${path}";

`+emit`export class Builder<tcx> extends Frame<tcx>{
${notes(1,"fn","false_edges")} @false_edges(@from_block:BasicBlock,real_target:BasicBlock,imaginary_target:BasicBlock,source_info:SourceInfo){
   if(imaginary_target!=real_target){
     this.cfg.terminate(
       @from_block,
       source_info,
       TerminatorKind.FalseEdge({real_target,imaginary_target}),
     );
   }else{
     this.cfg.goto(@from_block,source_info,real_target);
   }
 }
}
${notes(0,"fn","collect_fake_borrows")}export function @collect_fake_borrows<tcx>(
 cx:Builder<tcx>,
 @candidates:Candidate<tcx>[],
 @temp_span:Span,
 scrutinee_base:PlaceBase,
):Vec<[Place<tcx>,Local,FakeBorrowKind]> {
 if(@candidates.every(@candidate=>!@candidate.has_guard)){
   return [];
 }
 let @collector=new @FakeBorrowCollector<tcx>(cx,scrutinee_base,FxIndexMap.default());
 for(let @candidate of @candidates){
   @collector.@visit_candidate(@candidate)
 }
 let fake_borrows=@collector.fake_borrows;
 debug(${msg})?.([fake_borrows]);
 let tcx=cx.tcx;
 return fake_borrows.iter().map(({key:@matched_place,value:@borrow_kind})=>{
   let @fake_borrow_deref_ty=@matched_place.ty(cx.local_decls,tcx).ty;
   let @fake_borrow_ty=Ty.new_imm_ref(tcx,tcx.lifetimes.re_erased,@fake_borrow_deref_ty);
   let @fake_borrow_temp=LocalDecl.new<tcx>(@fake_borrow_ty,@temp_span);
   @fake_borrow_temp.local_info=ClearCrossCrate.Set(Box.new(LocalInfo.FakeBorrow));
   let local=cx.local_decls.push(@fake_borrow_temp);
   return [@matched_place,local,@borrow_kind] as [Place<tcx>,Local,FakeBorrowKind]
 });
}
${notes(0,"struct","FakeBorrowCollector")}export class @FakeBorrowCollector<tcx>{
 constructor(public cx:Builder<tcx>,public scrutinee_base:PlaceBase,public fake_borrows:FxIndexMap<Place<tcx>,FakeBorrowKind>){}
${notes(1,"fn","fake_borrow")} @fake_borrow(place:Place<tcx>,kind:FakeBorrowKind){
   if(this.fake_borrows.get(place).is_some_and(k=>k>=kind)){
     return
   }
   this.fake_borrows.insert(place,kind);
${notes(3,"self",".","fake_borrow_deref_prefixes")}   this.@fake_borrow_deref_prefixes(place);
 }
${notes(1,"fn","fake_borrow_deref_prefixes")} @fake_borrow_deref_prefixes(place:Place<tcx>){
   for(let {place_ref:@place_ref,elem:@elem} of place.as_ref().iter_projections().rev()){
     if(@elem.tag==="Deref"){
${notes(7,"let","place","=")}       let place=@place_ref.to_place(this.cx.tcx);
       if(this.fake_borrows.get(place).is_some()){
         return;
       }
       this.fake_borrows.insert(place,FakeBorrowKind.Shallow);
     }
   }
 }
${notes(1,"fn","visit_candidate")} @visit_candidate(@candidate:Candidate<tcx>){
   for(let @binding of @candidate.extra_data.bindings){
     if(@binding.tag==="One"){
       this.@visit_binding(@binding.data);
     }
   }
   for(let @match_pair of @candidate.match_pairs){
     this.@visit_match_pair(@match_pair)
   }
 }
${notes(1,"fn","visit_flat_pat")} @visit_flat_pat(@flat_pat:FlatPat<tcx>){
   for(let @binding of @flat_pat.extra_data.bindings){
     if(@binding.tag==="One"){
       this.@visit_binding(@binding.data);
     }
   }
   for(let @match_pair of @flat_pat.match_pairs){
     this.@visit_match_pair(@match_pair)
   }
 }
${notes(1,"fn","visit_match_pair")} @visit_match_pair(@match_pair:MatchPairTree<tcx>){
    switch(@match_pair.kind.tag){
      case "Or": {
        for(let @flat_pat of @match_pair.kind.or_subpats){
          this.@visit_flat_pat(@flat_pat)
        }
        return
      }
      case "Testable":{
        let {place,testable_case,subpairs}=@match_pair.kind;
        if(testable_case.tag==="Deref"||
           testable_case.tag==="Constant"&&testable_case.kind===PatConstKind.Aggregate){
${notes(11,"self",".","fake_borrow")}           this.@fake_borrow(place,FakeBorrowKind.Deep)
        }else{
${notes(11,"self",".","fake_borrow")}           this.@fake_borrow(place,FakeBorrowKind.Shallow);
           for(let @subpair of subpairs){
              this.@visit_match_pair(@subpair);
           }
        }
      }
    }
 }
${notes(1,"fn","visit_binding")} @visit_binding({source}:Binding<tcx>){
   if(this.scrutinee_base.tag==="Local"&&this.scrutinee_base.data!=source.local){
${notes(6,"return")}      return
   }
${notes(3,"self",".","fake_borrow_deref_prefixes")}   this.@fake_borrow_deref_prefixes(source)
 }
}
${notes(0,"fn","ref_pat_borrow_kind")}export function @ref_pat_borrow_kind(@ref_mutability:Mutability):BorrowKind{
  switch(@ref_mutability){
    case Mutability.Mut:return {tag:"Mut",kind:MutBorrowKind.Default};
    case Mutability.Not:return {tag:"Shared"};
  }
}
${notes(0)}`;
}
