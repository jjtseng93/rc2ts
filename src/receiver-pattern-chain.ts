// Preserve left-to-right evaluation of let chains. A subsequent scrutinee
// may depend on a captured field, so its initializer belongs in the guard.
import type {Calls} from "./receiver-calls";
import {groupEnd,identifierToken} from "./rust";
import {parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {resolveVariant,variantBinding} from "./payload-pattern";
import {id} from "./receiver-inputs";
import {valueType} from "./receiver-enum";
import {ty} from "./receiver-types";

function fresh(c:Calls,name:string){
  if(!identifierToken(name)||name==="_"||typeName(name)!==name||c.locals.has(name)||c.functions.has(name)||
    c.graph.ctx.scope.find([name])||c.state?.constants.has(name))throw SyntaxError("ambiguous pattern variable "+name);
  return name;
}
function temp(c:Calls,stem:string){
  for(let i=0;i<=c.plan.fn.body!.length;i++){
    const name=stem+(i||"");
    if(!c.plan.fn.body!.includes(name)&&!c.locals.has(name))return name;
  }
  throw SyntaxError("cannot allocate match temporary");
}
export function namedGuard(c:Calls,pattern:Row,subject:Row){
  if(pattern[3]!=="{"||!pattern.includes(":"))return;
  const value=c.expr(subject),b=value.type.binding;
  if(!b||!value.member||groupEnd(pattern,3)!==pattern.length)throw SyntaxError("expected a variant place");
  const {variant,text}=resolveVariant(c,b,pattern,0);
  const fields=c.graph.payloads.tables.get(id(b))?.get(variant)?.fields;
  if(!fields)throw SyntaxError("unknown named variant "+variant);
  const rest=new Set(fields.keys()),load=temp(c,"$value"),names:string[]=[];
  for(const f of parts(pattern.slice(4,-1))){
    const [field,colon,local]=f;
    if(f.join("")==="..")throw SyntaxError("unverified record rest");
    const entry=fields.get(field);
    if(!entry||!rest.delete(field)||f.length!==3||colon!==":")throw SyntaxError("invalid renamed variant field");
    if(local==="_")continue;
    const name=fresh(c,local),type=valueType(b,entry.type);
    if(!c.copy(type))throw SyntaxError("expected a copied variant field");
    c.locals.set(name,{type,text:load+"."+field});
    names.push(name);
  }
  if(rest.size||!names.length)throw SyntaxError("incomplete record variant guard");
  const key=c.graph.payloads.keyed.has(id(b))?b.name:"tag";
  return {names,extract:"",init:"const "+load+" = "+value.text+";",test:{text:load+"."+key+" === "+text,type:ty("bool")}};
}
export function chainedGuard(c:Calls,head:Row,eq:number,tail:Row){
  const base=variantBinding(c,head.slice(0,eq),head.slice(eq+1));
  if(!base.name||tail[0]!=="let"||tail[4]!=="("||tail[6]!==")"||tail[7]!=="=")
    throw SyntaxError("expected a chained tuple binding");
  const value=c.expr(tail.slice(8)),b=value.type.binding;
  if(!b||value.type.borrow)throw SyntaxError("expected a copied tuple");
  const {variant,name:typeName}=resolveVariant(c,b,tail,1,true);
  const table=c.graph.factories.enums.tables.get(id(b)),tuple=table?.cases.get(variant)?.tuple;
  if(table?.mode!=="tuple"||tuple?.length!==1)throw SyntaxError("expected a unary tuple");
  const type=valueType(b,tuple[0]),name=fresh(c,tail[5]),slot=temp(c,"$tuple");
  if(!c.copy(type))throw SyntaxError("expected a copied tuple member");
  const annotation=c.graph.text(c.graph.caller,value.type);
  c.locals.set(name,{type,text:name});
  const init=[base.init,"let "+slot+": "+annotation+";"].filter(Boolean).join("\n");
  const test=base.test.text+" && ("+slot+" = "+value.text+")[0] === "+JSON.stringify(variant);
  return {init,test:{type:ty("bool"),text:test},names:[base.name,name],extract:"const "+name+" = "+slot+"[1];"};
}
export function ignoredTuple(c:Calls,subject:Row,pattern:Row){
  if(pattern[3]!=="("||pattern[4]!=="_"||pattern[5]!==")"||pattern.length!==6)return;
  const value=c.expr(subject),b=value.type.binding;
  if(!b)return;
  const info=c.graph.factories.enums.tables.get(id(b));
  if(info?.mode!=="tuple")return;
  const {variant}=resolveVariant(c,b,pattern,0,true);
  if(info.cases.get(variant)?.tuple?.length!==1)throw SyntaxError("expected unary ignored variant");
  return {text:value.text+"[0] === "+JSON.stringify(variant),type:ty("bool")};
}
