import {Answer,Condition,Reason,and,or} from "../output/rustc_type_ir/src/transmute";
const a=Answer.If(Condition.Immutable({ty:"🦀"})),b=Answer.If(Condition.Transmutable({src:"α",dst:"β"}));
const x=and(a,b),y=and(b,a),z=and(x,y);
function show<R,T>(v:Answer<R,T>){
  if(v.kind==="If"&&(v.value.kind==="IfAll"||v.value.kind==="IfAny")){
    let text="";
    for(const item of v.value.list.iter()){
        if(item.kind==="Immutable")text+=item.data.ty;
        if(item.kind==="Transmutable")text+=String(item.data.src)+item.data.dst;
    }
    console.log(v.value.kind,text,v.value.list.iter().length)
  }
  if(v.kind==="No")console.log(v.value.kind);
}
show(z);show(y);
show(or(Answer.No(Reason.DstIsBitIncompatible),Answer.No(Reason.TypeError)));
show(or(Answer.No(Reason.TypeError),or(a,b)));
show(or(b,or(b,a)));
