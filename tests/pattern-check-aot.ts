import {PatternColumn} from "../output/rustc_pattern_analysis/src/pat_column";
import {detect_mixed_deref_pat_ctors as check} from "../output/rustc_pattern_analysis/src/checks";
import {PatOrWild,BorrowVec as Vec,FieldList,Tag,type Constructor,type MatchArm,type PatCx,
  type ConstructorSet,type DeconstructedPat,type Result} from "../output/rustc_pattern_analysis/src/pat.wild";

import {Err} from "../src/compat";
interface Cx extends PatCx<Cx> {
  readonly Ty: string;
  readonly Error: string;
  readonly ArmData: number;
}
type Pat=DeconstructedPat<Cx>;
class Ctor implements Constructor<Cx> {
  constructor(readonly tag:Tag,readonly width=0){}
  arity(_cx:Cx,_ty:string){return this.width;}
  is_covered_by(_cx:Cx,other:Constructor<Cx>):Result<boolean,string>{
    if(other.tag===Tag.Opaque)return Err("opaque");
    return {ok:true,value:this.tag===other.tag||other.tag===Tag.Wildcard};
  }
}
const record=new Ctor(Tag.Struct,2),variant=new Ctor(Tag.Variant),wild=new Ctor(Tag.Wildcard);
const or=new Ctor(Tag.Or),opaque=new Ctor(Tag.Opaque),deref=new Ctor(Tag.DerefPattern);
class Input implements Pat{
  constructor(readonly kind:Ctor,readonly type:string,readonly fields:Input[]=[]){}
  is_or_pat(){return this.kind.tag===Tag.Or;}
  ctor(){return this.kind;}
  ty(){return this.type;}
  iter_fields(){return new FieldList<{idx:number,pat:Pat}>(this.fields.map((pat,idx)=>({idx,pat})));}
  specialize(_ctor:Constructor<Cx>,count:number){
    if(this.kind===opaque)throw Error("specialized opaque");
    const v=new Vec<PatOrWild<Cx>>();
    for(let i=0;i<count;i++)v.push(this.fields[i]?PatOrWild.Pat(this.fields[i]):PatOrWild.Wild<Cx>());
    return v;
  }
}
function arm(pat:Pat):MatchArm<Cx>{return {pat,has_guard:false,arm_data:0};}
const first=new Input(deref,"第一"),last=new Input(deref,"最後🦀");
const normal=new Input(variant,"一般"),ignored=new Input(opaque,"忽略");
const all=new Input(wild,"萬用");
const inner=new Input(or,"乙",[last,ignored]);
const nested=new Input(or,"甲",[first,all,inner]);
const calls:string[]=[];
class SetFor implements ConstructorSet<Cx>{
  constructor(private ty:string){}
  split(ctors:Iterable<Constructor<Cx>>&{clone():Iterable<Constructor<Cx>>}){
    const present:Constructor<Cx>[]=[];
    let m=0,n=0;
    for(const item of ctors.clone())m+=item.tag+1;
    for(const item of ctors)n+=item.tag+1;
    if(n!==m||m===0)throw Error("iterator clone");
    if(this.ty==="record")present.push(record);
    else if(this.ty==="nullary")present.push(variant);
    return {present,missing:[],missing_empty:[]};
  }
}
const cx:Cx={
  Ty:"",Error:"",ArmData:0,
  ctors_for_ty(ty){
    calls.push(ty);
    if(ty==="broken")return Err("query failed");
    return {ok:true,value:new SetFor(ty)};
  },
  report_mixed_deref_pat_ctors(d,n){return d.ty()+" + "+n.ty();}
};
export function exercise(){
  calls.length=0;
  if(!check(cx,[]).ok||calls.length!==0)throw Error("empty column");
  const initial=PatternColumn.new<Cx>([arm(nested)]);
  const patterns=initial.iter();
  if(patterns.length!==4||patterns[0]!==first||patterns[2]!==last||patterns[3]!==ignored)throw Error("order");
  const compound=PatOrWild.Pat<Cx>(nested);
  if(compound.expand_or_pat().len()!==3||compound.flatten_or_pat().len()!==4)throw Error("flattening");
  const empty=PatOrWild.Wild<Cx>();
  if(empty.as_pat()!==null||empty.is_or_pat()||empty.specialize(record,2).len()!==2)throw Error("generated wildcard");
  if(!check(cx,[arm(nested)]).ok)throw Error("opaque and wildcard should not mix");
  const err=check(cx,[arm(nested),arm(normal)]);
  if(err.ok||err.error!=="最後🦀 + 一般")throw Error("reported pattern");
  const left=new Input(record,"record",[nested,new Input(variant,"unreachable")]);
  const right=new Input(record,"record",[normal,normal]);
  const sub=PatternColumn.new<Cx>([arm(left),arm(right),arm(ignored),arm(all)]);
  const columns=sub.specialize(cx,"record",record);
  if(columns.length!==2||columns[0].iter().length!==5||columns[1].iter().length!==2)throw Error("column sizes");
  const deep=check(cx,[arm(left),arm(right)]);
  if(deep.ok||deep.error!=="最後🦀 + 一般")throw Error("recursive mix");
  const broken=new Input(variant,"broken");
  const failure=check(cx,[arm(new Input(record,"record",[broken,normal]))]);
  if(failure.ok||failure.error!=="query failed")throw Error("query propagation");
  if(!check(cx,[arm(new Input(variant,"nullary"))]).ok)throw Error("zero arity");
  if(calls.join(",")!=="第一,record,record,broken,nullary")throw Error(calls.join(","));
}
exercise();
