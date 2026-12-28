// Recover a reference-to-trait predicate with an optional override
// lookup. The order of the search, false values and early returns matter.
import type {RecordBinding,RecordScope} from "./record-index";
import {type Method,method,equal,bind,resolve} from "./receiver-types";
import {metadata,shape,matchRows} from "./record-repetitions";
import {typeName,memberName} from "./record-fields";
import {fieldAt} from "./receiver-inputs";
import {boolean,message,traceOperation,typedFields} from "./flow-bindings";
import {ident,flowSpecifier} from "./byte-scans";
import {type Conditional,type ReadContext} from "./conditional-enum";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import type {ProjectionImports} from "./projection-imports";
import type {Row} from "./item-syntax";

function lookup(c:MethodSyntax,scope:RecordScope,context:ReadContext,arg:string,key:string,imports:ProjectionImports){
  c.need("let");
  const name=ident(c);
  c.need("=","||","{",arg,".");
  const path=[memberName(c.take())];
  while(c.accept(".")){
    const next=c.take();
    if(next==="iter"&&c.peek()==="(")break;
    path.push(memberName(next));
  }
  c.need("(",")");
  const reverse=c.accept(".","rev","(",")");
  c.need(".","find_map","(","|","(");
  const term=ident(c);
  c.need(",");
  const value=ident(c);
  c.need(")","|","if",key,"==",term,"{","Some","(","*",value,")","}","else","{","None","}",")","}",";");
  if(new Set([name,arg,key,term,value,"Some","None"]).size!==7||!scope.prelude("Some")||!scope.prelude("None"))
    throw SyntaxError("shadowed conditional binding");
  const [first]=path;
  if(path.length<2||!equal(fieldAt(context.type,first,scope),fieldAt(context.base,first,scope)))
    throw SyntaxError("invalid override field");
  let t=context.base;
  for(const name of path.slice(0,-1)){
    t=fieldAt(t,name,scope);
    if(t.borrow||t.args.length)throw SyntaxError("expected a plain settings record");
  }
  const b=t.binding,field=b&&typedFields(b).get(path.at(-1)!);
  if(!b||!field||!scope.accessible(b.owner,field.vis)||field.type.join("")!=="Vec<(String,bool)>"||
      !b.owner.prelude("Vec")||!b.owner.prelude("String")||!b.owner.primitive("bool"))
    throw SyntaxError("unverified option vector");
  const some=imports.add("Some",flowSpecifier),none=imports.add("None",flowSpecifier);
  const iter=arg+".deref()."+path.join(".")+".iter()"+(reverse?".rev()":"");
  const ts=`let ${name} = () => ${iter}
    .find_map(([${term}, ${value}]) => ${key} === ${term} ? ${some}(${value}) : ${none});`;
  return {name,path,ts};
}

function override(scope:RecordScope,body:Row,lookup:string,field:string,key:string,imports:ProjectionImports){
  const c=new MethodSyntax(body);
  c.need("if","let","Some","(");
  const value=ident(c);
  c.need(")","=",lookup,"(",")","{");
  const macro=ident(c);
  c.need("!");
  const args=c.group("("),trace=traceOperation(scope,macro,args,imports),msg=new MethodSyntax(args);
  const label=ident(msg);
  msg.need("=","%",key,",");
  const fmt=message(msg.take());
  msg.need(",","if",value,"{");
  const yes=message(msg.take());
  msg.need("}","else","{");
  const no=message(msg.take());
  msg.need("}");
  msg.accept(",");
  msg.done();
  c.need(";",value,"}","else","{",field,"}");
  c.done();
  if(new Set([value,field,lookup,key,trace,"None"]).size!==6)throw SyntaxError("shadowed override value");
  return `let ${value} = ${lookup}();
if (${value} !== None) {
    ${trace}({ ${label}: ${key} }, ${fmt})?.(${value} ? ${yes} : ${no});
    return ${value};
} else {
    return ${field};
}`;
}

export function selector(b:RecordBinding,info:Conditional,context:ReadContext,policy:string,getName:string,imports:ProjectionImports){
  const scope=b.owner,candidates:Method[]=[];
  for(const d of scope.source().items.values()){
    if(!d.vis||d.row[d.start]!=="fn"||!d.row.includes(b.name)||!d.row.includes(policy))continue;
    const f=method(d);
    if(f?.body&&f.params.length===2&&!f.receiver&&f.generics.length===2&&f.predicates.length===1&&
       f.result.join("")==="bool"&&metadata(d.attrs))candidates.push(f);
  }
  if(candidates.length!==1)throw SyntaxError("ambiguous trait predicate");
  const [fn]=candidates,[lt,p]=fn.generics,[subject,input]=fn.params;
  const pass=typeName(subject.name),arg=typeName(input.name),P=typeName(p[0]),name=typeName(fn.name);
  const vars=bind(fn.generics);
  if(lt.length!==2||lt[0]!=="'"||p.length!==1||subject.type.join(" ")!=="& "+P||
     !equal(resolve(scope,input.type,vars),context.type)||!scope.prelude("Sized")||
     fn.predicates[0].join(" ")!==[P,":",b.name,"<",...lt,">","+","?","Sized"].join(" "))
    throw SyntaxError("unsupported trait predicate bound");
  const c=new MethodSyntax(fn.body!);
  c.need("let");
  const key=ident(c);
  c.need("=",pass,".",getName,"(",")",";");
  const use=lookup(c,scope,context,arg,key,imports);
  c.need("match",pass,".",policy,"(",arg,")");
  const rows=matchRows(["match","{",...c.group("{"),"}"],1);
  c.done();
  if(rows?.length!==2||rows[0].pattern.join(" ")!==info.name+" :: "+info.unit||rows[0].expr.length!==1||
      !shape(rows[1].pattern,"@type::@case { @field }",{type:info.name,case:info.record,field:info.field})||
      new Set([name,pass,arg,P,key,use.name,"select","specialize","Some","None"]).size!==10)
    throw SyntaxError("unverified arm of trait predicate");
  const result=boolean(rows[0].expr[0]);
  const body=override(scope,rows[1].expr,use.name,info.field,key,imports);
  const op=imports.add("select",flowSpecifier),life="$"+lt[1];
  const signature=`${name}<${life}, B, ${P} extends ${b.name}<${life}, B>>(${pass}: ${P}, ${arg}: ${context.type.name}<'_'>): bool`;
  // Bun can infer one concrete target per call site here. A generic
  // specialization splits the call on its supplied constructor. The
  // other implementation must still receive the very same method call.
  const call=pass+"."+policy+"("+arg+")";
  const ts=`export function specialize(${P}: Function) {
    return function ${signature} {
        let ${key} = ${pass}.${getName}();
${indent(indent(use.ts))}
        return ${op}(${pass} instanceof ${P} ? ${call} : ${call},
            ${info.name}.${info.unit}, () => ${result},
            "${info.record}", ({ ${info.field} }) => {
${indent(indent(indent(indent(body))))}
            }
        );
    };
}`;
  return {path:use.path,source:fn.decl.row.join(" "),ts};
}
