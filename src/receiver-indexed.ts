// Borrow generic named cases without copying either the collection or its
// elements. Check index and element declarations at both access sites.
import type {Calls} from "./receiver-calls";
import {parts,type Row} from "./item-syntax";
import {resolveVariant} from "./payload-pattern";
import {id} from "./receiver-inputs";
import {recordFields,typeName} from "./record-fields";
import {bind,decl,formals,resolve,ty,type Type} from "./receiver-types";
import {indexedVector} from "./collection-types";
import {groupEnd} from "./rust";

export function fresh(c:Calls,key:string){
  const name=typeName(key);
  if(c.locals.has(name)||c.functions.has(name)||c.state?.constants.has(name)||c.graph.ctx.scope.find([name])||
    ["BigInt","self","this","Some","None"].includes(name))throw SyntaxError("shadowed binding "+name);
  return name;
}

function vector(t:Type){
  return !!t.binding&&t.args.length===2&&indexedVector(t.binding);
}
export function indexedPattern(c:Calls,pattern:Row,subject:Row){
  if(pattern[3]!=="{"||subject[0]!=="&")return;
  const value=c.expr(subject),b=value.type.binding,g=c.graph;
  if(!b||value.type.borrow!=="shared"||!g.fieldTags.has(id(b)))throw SyntaxError("expected a borrowed field");
  const {variant,text,end}=resolveVariant(c,b,pattern,0),cases=g.fieldTags.get(id(b))!,v=cases.get(variant);
  if(!v?.fields||groupEnd(pattern,end)!==pattern.length)throw SyntaxError("expected a record pattern");
  const fields=parts(pattern.slice(end+1,-1)),args=bind(formals(b).params,value.type.args);
  if(fields.pop()?.join("")!=="..")throw SyntaxError("expected remaining fields");
  const seen=new Set<string>(),names:Row=[],temp="$case";
  const tag=[...cases.values()].some(v=>v.fields?.has("tag"))?"kind":"tag";
  const tests=[temp+"."+tag+" === "+text];
  for(const field of fields){
    const key=field[0],entry=v.fields.get(key);
    if(!entry||seen.has(key))throw SyntaxError("invalid field "+key);
    seen.add(key);
    const t=resolve(b.owner,entry.type,args);
    if(field.length===1){
      fresh(c,key);
      if(!vector(t)&&!c.copy(t))throw SyntaxError("unverified field binding");
      c.locals.set(key,{text:key,type:{...t,borrow:"shared"},place:value.place});
      names.push(key);
    }else{
      const inner=t.binding;
      if(field[1]!==":"||!inner)throw SyntaxError("expected a named unit variant");
      const cases=g.fieldTags.get(id(inner));
      const pat=resolveVariant(c,inner,field,2),choice=cases?.get(pat.variant);
      if(pat.end!==field.length||!choice||choice.fields||choice.tuple)throw SyntaxError("expected nested unit variant");
      const tag=cases&&[...cases.values()].some(v=>v.fields?.has("tag"))?"kind":"tag";
      tests.push(JSON.stringify(key)+" in "+temp,temp+"."+key+"."+tag+" === "+pat.text);
    }
  }
  if(!names.length)throw SyntaxError("expected fields");
  return {names,init:"const "+temp+" = "+value.text+";",extract:"const { "+names.join(", ")+" } = "+temp+";",
    test:{text:tests.join(" && "),type:ty("bool")}};
}

export function everyEmpty(c:Calls,row:Row){
  const local=c.locals.get(row[0]),t=local?.type;
  if(!local||!t||!vector(t)||row.slice(1,8).join("")!==".iter().all(")return;
  const param=fresh(c,row[9]),key=row[13],element=t.args[1],b=element.binding;
  if(!b||b.kind!=="struct"||!c.graph.roots.has(id(b))||row.slice(8).join("")!=="|"+param+"|"+param+"."+key+".is_empty())")
    throw SyntaxError("expected collection emptiness predicate");
  const {params,end}=formals(b),entry=recordFields(decl(b).row.slice(end+1,-1)).get(key);
  if(!entry||entry.vis!=="pub"||!vector(resolve(b.owner,entry.type,bind(params,element.args))))
    throw SyntaxError("unknown collection field "+key);
  return {text:local.text+".every("+param+" => !"+param+"."+key+".length)",type:ty("bool")};
}
