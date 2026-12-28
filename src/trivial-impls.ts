// Erase the Rust type fragments only after inferring the allowed receiver
// union from the call. No source strings are interpreted at runtime.
import {implementationItems} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {trivialInputs} from "./trivial-inputs";
import {trivialRule} from "./trivial-rules";

export function trivialImpls(tokens:Row,get?:(()=>RecordIndex)){
  if(!get||!tokens.includes("macro_rules")||!tokens.includes("GenericTypeVisitable")||!tokens.includes("TypeFoldable"))return;
  const plan=implementationItems(tokens,["macro_rules","!"],false);
  if(!plan||plan.items.length!==4||plan.groups.length)return;
  const {items:[a,b,c,d],notes}=plan,x=trivialRule(a,b,false),y=trivialRule(c,d,true);
  need(x.key!==y.key,"distinct type macros");
  const spec=trivialInputs(get(),x.list,y.list,y.g.i);
  const {i,f,v,visitor}=x.g,t="$"+x.g.ty,u="$"+y.g.ty,j=y.g.i;
  const code=[
    'import { crate } from "'+spec+'";',
    'import { Ok, Result } from "@rc2ts/host";',"",
    ...notes(a.at+1),"// #[macro_export]",
    `export const ${x.key} = <${t} extends crate.Type>(types: [${t}, ...${t}[]]) => ({
    types,
    TypeFoldable: class<${i} extends crate.Interner> implements crate.TypeFoldable<${i}, ${t}> {
        try_fold_with<Self extends crate.Ty<${t}>, ${f} extends crate.FallibleTypeFolder<${i}>>(self: Self, _: ${f}): Result<Self, ${f}["Error"]> {
            return Ok(self)
        }
        fold_with<Self extends crate.Ty<${t}>, ${f} extends crate.TypeFolder<${i}>>(self: Self, _: ${f}): Self {
            return self
        }
    },
    TypeVisitable: class<${i} extends crate.Interner> implements crate.TypeVisitable<${i}, ${t}> {
        visit_with<${f} extends crate.TypeVisitor<${i}>>(self: crate.Ty<${t}>, visitor: ${f}): ${f}["Result"] {
            return visitor.VisitorResult.output()
        }
    },`,
    ...notes(b.at).map(s=>"    "+s),
    `    GenericTypeVisitable: class<${v}> implements crate.GenericTypeVisitable<${v}, ${t}> {
        generic_visit_with(self: crate.Ty<${t}>, ${visitor}: ${v}) {}
    }
});`,"",...notes(b.at+3),
    "export const traversal = "+x.key+"(["];
  let at=b.at+3;
  for(const arg of x.list){
    at+=arg.length+1;
    code.push(...notes(at).map(s=>"    "+s),"    "+JSON.stringify(arg.join(""))+",");
  }
  code.push(...notes(c.at).map(s=>"    "+s),"]);","",...notes(c.at+1),
    `export const ${y.key} = <${u} extends crate.Lift>(ty: ${u}) => class<${j} extends crate.Interner> implements crate.lift.Lift<${j}, ${u}> {
    readonly type = ty;
    lift_to_interner(self: crate.Lifted<${u}, ${j}>, _: ${j}) {
        return self
    }
}`,"",...notes(d.at+1),"export const lift = "+y.key+"("+JSON.stringify(y.list[0].join(""))+");",...notes(Infinity),"");
  return code.join("\n");
}
