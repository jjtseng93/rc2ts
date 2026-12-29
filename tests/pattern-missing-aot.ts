import {lint_nonexhaustive_missing_variants as lint} from "../output/rustc_pattern_analysis/src/lints";
import {type HirId,type ErrorGuaranteed,PatternColumn,type RustcPatCtxt,type MatchArm,type NonExhaustiveOmittedPattern,type NonExhaustiveOmittedPatternLintOnArm,NON_EXHAUSTIVE_OMITTED_PATTERNS as code,rustc_lint_defs} from "../output/rustc_pattern_analysis/src/lints.api";
import {PatOrWild,BorrowVec as Vec,FieldList,Tag,type Constructor,type ConstructorSet,type DeconstructedPat} from "../output/rustc_pattern_analysis/src/pat.wild";
import {type Constructor as C,Types,Data} from "../output/rustc_pattern_analysis/src/pat.api";
import type {WitnessPat} from "../output/rustc_pattern_analysis/src/pat.witness";
import type {Span as RawSpan} from "../output/rustc_span/src/span_encoding.types";
import type {Ty as RawTy} from "../output/rustc_middle/src/ty/mod.types";

type Cx=RustcPatCtxt<void,void>;
type Pat=DeconstructedPat<Cx>;
interface NodeId extends HirId{}
class NodeId{constructor(readonly id:number){}}
const matchId=new NodeId(0),armId=new NodeId(1);
interface Guarantee extends ErrorGuaranteed{}
class Guarantee{constructor(readonly reason:string){}}
interface Span extends RawSpan{}
class Span{
    constructor(readonly lo:number,readonly hi:number){}
    shrink_to_lo(){return new Span(this.lo,this.lo)}
}
interface Ty extends RawTy<void>{}
class Ty{
    constructor(readonly name:string){}
    clone(){return this}
    inner(){return this}
}
const span=new Span(5,12);
const root=new Ty("Struct"),nested=new Ty("Nested"),empty=new Ty("Never"),broken=new Ty("broken");
class Ctor implements Constructor<Cx>{
    constructor(readonly tag:Tag,readonly n=0){}
    clone(){return new Ctor(this.tag,this.n)}
    arity(){return this.n}
    is_covered_by(_cx:Cx,other:Constructor<Cx>){return {ok:true as const,value:this.tag===other.tag}}
}
const struct=new Ctor(Tag.Struct,2),some=new Ctor(Tag.Variant),hidden=new Ctor(Tag.Hidden),non=new Ctor(Tag.NonExhaustive);
const other=new Ctor(Tag.Ref,1);
class Input implements Pat{
    constructor(readonly kind:Ctor,readonly type:Ty,readonly fields:Input[]=[]){}
    is_or_pat(){return false;}
    ctor(){return this.kind}
    ty(){return this.type}
    data(){return {span};}
    iter_fields(){return new FieldList<{idx:number,pat:Pat}>(this.fields.map((pat,idx)=>({idx,pat})))}
    specialize(_ctor:Constructor<Cx>,count:number){
        const v=new Vec<PatOrWild<Cx>>();
        for(let i=0;i<count;i++)v.push(this.fields.at(i)?PatOrWild.Pat(this.fields.at(i)!):PatOrWild.Wild<Cx>());
        return v;
    }
}
class SetFor implements ConstructorSet<Cx>{
    constructor(readonly type:Cx["Ty"]){}
    all_empty(){return this.type===empty;}
    split(ctors:Iterable<Constructor<Cx>>){
        const present:Ctor[]=[];for(const c of ctors)if(c instanceof Ctor)present.push(c);const missing=this.type===nested?[hidden,non,other]:[];
        return {present,missing,missing_empty:[]};
    }
}
class Checked{
    is_ok_and(f:(s:SetFor)=>boolean){return this instanceof Good&&f(this.value)}
}
class Good extends Checked{
    readonly ok=true;
    constructor(readonly value:SetFor){super()}

}
class Bad extends Checked{
    readonly ok=false;readonly error=new Guarantee("broken");

}
let allow=false;
const events:string[]=[];
const tcx={
    lint_level_spec_at_node(l:typeof code,id:HirId){
        if(l!==code)throw Error("wrong lint");
        const suppressed=allow&&id===matchId;
        return {is_allow(){return suppressed},level(){return {tag:suppressed?rustc_lint_defs.Level.Allow:rustc_lint_defs.Level.Warn,as_str(){return suppressed?"allow":"warn"}}},src:{span(){return span}}};
    },
    emit_node_span_lint(l:typeof code,id:HirId,s:RawSpan,d:NonExhaustiveOmittedPattern<void>){
        if(l!==code||id!==matchId||s!==span||d.scrut_ty!==root)throw Error("diagnostic");
        events.push(d.uncovered.witness_1,d.uncovered.witness_2,d.uncovered.witness_3,String(d.uncovered.count));
    },
    dcx(){return {emit_warn(d:NonExhaustiveOmittedPatternLintOnArm){
        if(d.span!==span||d.lint_span!==span||d.lint_name!=="non_exhaustive_omitted_patterns"||!d.suggest_lint_on_match)throw Error("note");
        events.push(d.lint_level);
    }}}
};
function print(w:WitnessPat<Cx>):string{
    if(!(w instanceof Data))throw Error("not a witness");
    const items:string[]=[];for(let i=0;i<w.fields.length;i++){const c=w.fields.at(i);if(c===undefined)throw RangeError();items.push(print(c))};return String(w.ctor.tag)+"("+items.join(",")+")";
}
const cx:Cx={
    P:undefined,T:undefined,Ty:root,Error:new Guarantee("mixed"),ArmData:armId,
    tcx,match_lint_level:matchId,scrut_span:span,whole_match_span:span,
    print_witness_pat:print,
    is_foreign_non_exhaustive_enum(ty){return ty===nested},
    ctors_for_ty(ty){return ty===broken?new Bad():new Good(new SetFor(ty))},
    ctor_sub_tys(ctor:C<Cx>){
        if(ctor.tag===Tag.Struct)return new Types([{ty:nested,skip:{_0:false}},{ty:nested,skip:{_0:false}}]);
        if(ctor.tag===Tag.Ref)return new Types([{ty:empty,skip:{_0:false}},{ty:nested,skip:{_0:true}}]);
        return new Types<{ty:Ty;skip:{_0:boolean}}>([]);
    },
    report_mixed_deref_pat_ctors(){return new Guarantee("mixed")},
};
function run(arms:MatchArm<Cx>[]){
    return lint(cx,arms,PatternColumn.new<Cx>(arms),root);
}
function arm(pat:Input):MatchArm<Cx>{return {arm_data:armId,has_guard:false,pat}}
const p=new Input(some,nested),arms=[arm(new Input(struct,root,[p,p]))];
if(!run([]).ok||!run(arms).ok||run([arm(new Input(some,broken))]).ok)throw Error("column");
allow=true;
if(!run(arms).ok)throw Error("warn");
console.log(events.join("|"));
