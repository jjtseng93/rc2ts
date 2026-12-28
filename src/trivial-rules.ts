// One positive repetition, one type capture and one or more trait impls.
// Check the token sequence for every expanded receiver. A successful rule
// match alone does not prove that the impls operate on the input types.
import type {Entry} from "./associated-impl-syntax";
import {parts,type Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

const traversal=`$(
  impl<@i:$crate::Interner> $crate::TypeFoldable<@i> for $@ty{
    fn try_fold_with<@f:$crate::FallibleTypeFolder<@i>>(self,_:&mut @f,)->::std::result::Result<Self,@f::Error>{Ok(self)}
    #[inline] fn fold_with<@f:$crate::TypeFolder<@i>>(self,_:&mut @f,)->Self{self}
  }
  impl<@i:$crate::Interner> $crate::TypeVisitable<@i> for $@ty{
    #[inline]fn visit_with<@f:$crate::TypeVisitor<@i>>(&self,_:&mut @f)->@f::Result{
      <@f::Result as $crate::VisitorResult>::output()
    }
  }
  unsafe impl<@v> $crate::GenericTypeVisitable<@v> for $@ty{
    fn generic_visit_with(&self,@visitor:&mut @v){}
  }
)+`;
const lift=`$(impl<@i:$crate::Interner>$crate::lift::Lift<@i> for $@ty{
  type Lifted=Self;fn lift_to_interner(self,_:@i)->Self{self}
})+`;

export function trivialRule(def:Entry,call:Entry,lifting:boolean){
  const {row,start}=def.d,t=row.slice(start),key=typeName(t[2]),u=call.d.row;
  need(def.kind==="macro_rules"&&t[1]==="!"&&t[3]==="{"&&t.at(-1)==="}"&&key===t[2]&&
    (lifting?!start:shape(row.slice(0,start),"#[macro_export]"))&&
    u[0]===key&&u[1]==="!"&&u[2]==="{"&&u.at(-1)==="}","trait macro definition and invocation");
  const rules=importRules(t.slice(4,-1),true);
  need(rules.length===1&&t[4]==="("&&!t.includes("derive"),"single arm");
  const {pattern,expansion}=rules[0];
  const g=shape(pattern,lifting?"$($@ty:ty),+ $(,)?":"$($@ty:ty,)+");
  need(g&&shape(expansion,lifting?lift:traversal,g)&&g.ty!=="crate","simple trait delegation macro");
  for(const name of [key,...Object.values(g)])need(typeName(name)===name&&
    !["crate","Ok","Result","Self","self","visitor","traversal","lift"].includes(name),"unshadowed impl name");
  need(g.i!==g.f,"distinct generics");
  const args=u.slice(3,-1),expanded=expandImports(rules,args),list=parts(args);
  need(expanded&&list.length,"positive type expansion");
  let off=0;
  for(const ty of list){
    need(ty.length,"nonempty type");
    for(let p=2;p<expansion.length-2;p++){
      const token=expansion[p];
      if(token!=="$")need(token===expanded[off++],"trait transcriber");
      else if(expansion[++p]===g.ty){
        for(const x of ty)need(x===expanded[off++],"same receiver");
      }else need(expansion[p]==="crate"&&expanded[off++]==="crate","definition site crate");
    }
  }
  need(off===expanded.length,"complete receiver list");
  return {key,g,list};
}
