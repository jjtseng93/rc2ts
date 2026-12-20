import {parts,type Row} from "./item-syntax";
import {identifierName,identifierToken} from "./rust";

// Keep the base separate. Rust evaluates the explicit fields in source order
// before the base, even though the explicit fields override the base's values.
export function recordInitializer(row:Row,names:Iterable<string>,defaults?:ReadonlySet<string>){
  const remaining=new Set(names);
  const fields:{key:string;value:Row;shorthand:boolean}[]=[];
  let base:Row|undefined;
  for(const entry of parts(row,true)){
    if(base)throw SyntaxError("expected ..base last");
    if(entry[0]===".."){
      base=entry.slice(1);
      if(row.at(-1)===",")throw SyntaxError("unexpected comma after ..base");
      if(!base.length&&!defaults)throw SyntaxError("expected update base");
      continue;
    }
    const key=identifierName(entry[0]);
    if(!identifierToken(key)||key==="__proto__"||!remaining.delete(key))
      throw SyntaxError("unknown or duplicate field "+key);
    const shorthand=entry.length===1;
    if(!shorthand&&(entry[1]!==":"||entry.length<3))throw SyntaxError("expected field value "+key);
    fields.push({key,value:shorthand?entry:entry.slice(2),shorthand});
  }
  if(!base?.length)for(const key of remaining)
    if(!base||!defaults?.has(key))throw SyntaxError("missing field "+key);
  return {fields,base,remaining};
}

// Plain scalar reads cannot mutate the base. For calls or any other
// expression, evaluate fields as the argument before entering the closure.
export function updateLiteral(type:string,entries:string[],base:string,local:boolean,values:Row[]){
  if(!entries.length)return "{..."+base+"}";
  if(local&&values.every(v=>v.length===1&&!/^[({\[]/.test(v[0])||
      v.length===3&&v[1]==="."&&identifierToken(v[0])&&identifierToken(v[2])))
    return "{..."+base+", "+entries.join(", ")+"}";
  return "(($fields: Partial<"+type+">) => ({..."+base+", ...$fields}))({"+entries.join(", ")+"})";
}
