import {Builder,collect_fake_borrows,ref_pat_borrow_kind} from "../output/rustc_mir_build/src/builder/matches/util";
import {CFG,IndexVec,LocalDecl,FakeBorrowKind,MutBorrowKind,Mutability,PatConstKind,
  type MatchPairTree,Binding,SubpatternBindings,PlaceBase,TestableCase,type Projected,type Candidate} from "../output/rustc_mir_build/src/builder/matches/util.api";

class Interners{
  intern_ref(region:string,pointee:string,mut:Mutability){
    if(region!=="erased"||mut!==Mutability.Not)throw Error("reference");
    return "&"+pointee;
  }
}
class Input {
  constructor(readonly local:number,readonly projection:readonly Projected<string>[],readonly name:string){}
  ty(){return {ty:this.name};}
  as_ref(){return this;}
  iter_projections(){return this;}
  rev(){return this.projection.toReversed();}
  to_place(){return this;}
}
const cfg=new CFG<string>(),locals=new IndexVec<number,LocalDecl<string>>();
const cx=new Builder<string>({lifetimes:{re_erased:"erased"},interners:new Interners()},cfg,locals);
const source={span:{lo:2,hi:6},scope:0};
const a=cfg.start_new_block(),b=cfg.start_new_block(),c=cfg.start_new_block();
cx.false_edges(a,b,c,source);
cx.false_edges(b,c,c,source);
const edge=cfg.assert_terminator(a).kind,jump=cfg.assert_terminator(b).kind;
if(edge.tag!=="FalseEdge"||edge.real_target!==b||edge.imaginary_target!==c||jump.tag!=="Goto"||jump.target!==c)
  throw Error("false edges");
const empty:Projected<string>[]=[];
const base=new Input(2,empty,"Base");
const other=new Input(5,empty,"Other");
const field=new Input(2,[{place_ref:base,elem:{tag:"Deref"}}],"🦀");
const alias=new Input(2,field.projection,"🦀");
const deref=new Input(2,[...field.projection,{place_ref:field,elem:{tag:"Deref"}}],"Child");
const skip=new Input(5,[{place_ref:other,elem:{tag:"Deref"}}],"OtherField");
function pair(place:Input,testable_case:TestableCase,subpairs:MatchPairTree<string>[]=[]):MatchPairTree<string>{
  const kind={tag:"Testable" as const,place,testable_case,subpairs,or_subpats:undefined};return {kind};
}
const deep=pair(alias,new TestableCase("Constant",PatConstKind.Aggregate),[pair(skip,new TestableCase("Never",undefined))]);
const branch=pair(field,new TestableCase("Slice",undefined),[deep]);
const candidate:Candidate<string>={
  has_guard:false,
  extra_data:{bindings:[new SubpatternBindings("One",new Binding(skip)),new SubpatternBindings("FromOrPattern",undefined)]},
  match_pairs:[{kind:{tag:"Or",place:undefined,testable_case:undefined,subpairs:undefined,or_subpats:[{
    match_pairs:[branch,pair(deref,new TestableCase("Deref",undefined))],
    extra_data:{bindings:[new SubpatternBindings("One",new Binding(field))]}
  }]}}]
};
const unguarded=collect_fake_borrows(cx,[candidate],source.span,new PlaceBase("Local",2));
if(unguarded.length!==0)throw Error("guard");
candidate.has_guard=true;
const rows=collect_fake_borrows(cx,[candidate],source.span,new PlaceBase("Local",2));
if(rows.length!==3||rows[0][0]!==base||rows[0][2]!==FakeBorrowKind.Shallow||
   rows[1][0]!==field||rows[1][2]!==FakeBorrowKind.Deep||rows[2][0]!==deref||
   rows[2][1]!==2||rows[2][2]!==FakeBorrowKind.Deep)throw Error("borrow order");
const local=locals.get(1);
if(local.local_info.tag!=="Set"||local.local_info.data.tag!=="FakeBorrow"||local.ty!=="&🦀")throw Error("temporary");
const otherRows=collect_fake_borrows(cx,[candidate],source.span,new PlaceBase("Upvar",undefined));
if(otherRows.length!==4||otherRows[0][0]!==other)throw Error("upvar");
const mut=ref_pat_borrow_kind(Mutability.Mut),shared=ref_pat_borrow_kind(Mutability.Not);
if(mut.tag!=="Mut"||mut.kind!==MutBorrowKind.Default||shared.tag!=="Shared")throw Error("kind");
console.log(edge.tag,jump.tag,rows.length,local.ty,otherRows.length,mut.tag,shared.tag);
