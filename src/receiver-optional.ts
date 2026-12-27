import {groupEnd} from "./rust";
import {parts,type Row} from "./item-syntax";
import type {Calls} from "./receiver-calls";
import {fresh} from "./receiver-indexed";
import {id,implementations} from "./receiver-inputs";
import {decl,members,method,scalar,ty,type Type} from "./receiver-types";
import {structure} from "./record-fields";

// A transparent comparison is valid only for a derived single-field
// scalar and the public getter which reads that exact field.
export function getter(c:Calls,t:Type,ordered=false){
  const trait=ordered?"PartialOrd":"PartialEq";
  const b=t.binding;
  if(!b||!c.copy(t)||b.kind!=="struct"||!b.owner.prelude(trait))return;
  const d=decl(b),fields=structure(d);
  if(!fields||fields.size!==1||!d.attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.join("")===trait)))return;
  const [field]=fields.values();
  const name=field.type[0],ops=c.graph.inputs.shapes.get(id(b))?.ops;
  if(field.type.length!==1||!scalar(name)||!b.owner.primitive(name)||!ops)return;
  for(const {row,open,trait} of implementations(b)){
    if(trait.length)continue;
    for(const item of members(row,open)){
      if(item.vis!=="pub"||item.row[item.start]!=="fn"||!ops.has(item.row[item.start+1]))continue;
      const fn=method(item);
      if(fn?.body?.join("")==="self."+field.name&&!fn.params.length&&fn.receiver==="value"&&fn.result.join("")===name)
        return "."+fn.name+"()";
    }
  }
}

export function optionalUse(c:Calls,row:Row){
  const local=c.locals.get(row[0]),t=local?.type;
  if(!local||!t||t.name!=="Option"||t.binding||t.borrow||!t.args[0]?.binding)return;
  const inner=t.args[0];
  if(row.slice(1).join("")===".is_some()")return {type:ty("bool"),text:local.text+" !== null"};
  if(row.slice(1,5).join("")!==".filter(|")return;
  const arg=fresh(c,row[5]),op=row.indexOf("==");
  if(row[6]!=="|"||row[7]!==arg||row[8]!=="."||op!==10||groupEnd(row,3)!==row.length||!c.copy(inner))
    throw SyntaxError("unsupported optional predicate");
  const m=c.graph.factories.models.get(id(inner.binding!)),type=m?.fields.get(row[9]);
  const get=type&&getter(c,type);
  if(!type||!get)throw SyntaxError("unverified scalar comparison");
  const right=c.expr(row.slice(op+1,-1),type);
  c.match(right.type,type);
  c.graph.caller.compat.add("None");
  return {type:t,text:local.text+" && "+local.text+"."+row[9]+get+" === "+right.text+get+" ? "+local.text+" : None"};
}

export function assignOption(c:Calls,row:Row){
  const local=c.locals.get(row[0]),t=local?.type;
  if(!local?.mutable||!t||t.name!=="Option"||t.binding||row[1]!=="="||row[2]!=="Some"||row[3]!=="("||
    groupEnd(row,3)!==row.length||row.at(-2)!=="?"||!c.graph.ctx.scope.prelude("Some")||c.locals.has("Some")||c.functions.has("Some"))return;
  c.match(t,c.plan.result);
  // Some(expr?) propagates failure before any following statement.
  const value=c.expr(row.slice(4,-2),t);
  c.match(value.type,t);
  c.graph.caller.compat.add("None");
  return local.text+" = "+value.text+";\nif ("+local.text+" === None) return None;";
}
