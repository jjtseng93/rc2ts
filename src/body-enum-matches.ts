// The ordinary pattern compiler establishes arity, aliases, binding modes
// and variant identity before this compact form is considered. Only direct
// enum members and the prelude's transparent Option constructors are pure
// enough to put in a table of alternatives.
import type {MatchOps} from "./body-match";
import type {Pattern} from "./body-pattern";
import type {Expr} from "./body-syntax";
import type {BodyValues,Term,Value} from "./body-values";

function alternatives(p:Pattern):Pattern[]{
  if(p.kind==="group")return alternatives(p.inner);
  return p.kind==="or"?p.items.flatMap(alternatives):[p];
}

export function enumMatches(space:BodyValues,names:ReadonlySet<string>,ops:MatchOps<Term>,
    expr:Expr,input:Value,pattern:Pattern){
  const helpers=new Set<string>(),optional=new Set<Term>(),numeric=new Set<Term>();
  function helper(name:string){
    helpers.add(name);
    return name;
  }
  function cases(p:Pattern,t:Term):string[]|undefined{
    const out:string[]=[];
    if(t.pointee||t.borrow==="mut")return;
    for(const arm of alternatives(p)){
      const path=arm.kind==="path"||arm.kind==="ctor"?arm.path:
        arm.kind==="binding"&&!arm.byRef&&!arm.mutable&&!arm.sub?{segments:[arm.name],args:[[]]}:undefined;
      if(!path)return;
      const r=ops.resolve(path,t);
      if(!r)return;
      if(!t.binding&&!t.def&&!t.parameter&&t.name==="Option"&&t.args.length===1){
        const inner=t.args[0];
        if(inner.def?.kind!=="enum"||!inner.binding)return;
        optional.add(inner);
        if(r.kind==="none")out.push(helper("None"));
        else if(r.kind==="some"&&arm.kind==="ctor"&&arm.items.length===1){
          const items=cases(arm.items[0],inner);
          if(!items)return;
          for(const item of items)out.push(helper("Some")+"("+item+")");
        }else return;
        continue;
      }
      if(!t.binding||t.def?.kind!=="enum")return;
      const mixed=space.numericCases?.(t);
      numeric.add(t);
      if(r.kind==="variant"&&r.mixed&&mixed){
        if(r.fields===undefined)out.push(r.tag);
        else if(arm.kind==="ctor"&&arm.items.length===1&&arm.items[0].kind==="wild"&&
          r.tag===String(mixed.tag))out.push(mixed.name+"."+mixed.payload);
        else return;
      }else if(r.kind==="constant"&&t.def.cases.every(c=>c.form==="unit")&&
        t.def.cases.some(c=>r.ts.endsWith("."+c.name))){
        out.push(r.ts);
      }else return;
    }
    return out;
  }
  const {type:t,ts}=input,rows:string[]=[];
  const tuple=t.name==="tuple"&&!t.binding&&!t.def;
  if(tuple){
    while(expr.kind==="group")expr=expr.inner;
    // A freshly evaluated tuple has ordinary array slots. Re-reading the
    // components cannot trigger a getter or re-evaluate a Rust expression.
    if(expr.kind!=="tuple"||!t.args.length||t.pointee||t.borrow)return;
    for(const arm of alternatives(pattern)){
      if(arm.kind!=="tuple"||arm.items.length!==t.args.length)return;
      const fields:string[]=[];
      for(const [i,p] of arm.items.entries()){
        const choices=cases(p,t.args[i]);
        if(!choices)return;
        fields.push("["+choices.join(", ")+"]");
      }
      rows.push("["+fields.join(", ")+"]");
    }
  }else{
    if(t.def?.kind!=="enum"||!t.binding)return;
    const choices=cases(pattern,t);
    if(!choices)return;
    rows.push(...choices);
  }
  // None by itself proves nothing about the inner ABI. Keep the ordinary
  // null test unless another arm also established a numeric representation.
  for(const inner of optional)if(!numeric.has(inner))return;
  const name=helper(tuple?"matches_tuple":"matches");
  for(const key of helpers)if(names.has(key)||space.used.has(key))return;
  for(const key of helpers)space.helper(key);
  return name+"("+[ts,...rows].join(", ")+")";
}
