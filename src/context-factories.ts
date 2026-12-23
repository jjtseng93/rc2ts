// A borrowed context can cache a per-record scalar. Resolve the two
// provider queries and the match on the returned attribute before emitting
// a constructor. Keep every arm lazy, including the provider fallback.
import {bind,decl,equal,formals,region,resolve,ty,type Type} from "./receiver-types";
import {borrowedBase,implementations,fieldAt} from "./receiver-inputs";
import {type RecordBinding,type RecordIndex} from "./record-index";
import {type Row} from "./item-syntax";
import {indent} from "./record-code";
import {binding,inherent,shared,scalarGetter,typedFields} from "./flow-bindings";
import {metadata,matchRows,shape} from "./record-repetitions";
import {MethodSyntax} from "./method-syntax";
import type {ProjectionImports} from "./projection-imports";
import {moduleSpec} from "./collection-graph";
import {unitMethods,units,unitPatterns} from "./unit-methods";
import {generatedQuery} from "./generated-queries";
import {typeName,memberName} from "./record-fields";
import {ident,flowSpecifier} from "./byte-scans";

function wrapper(b:RecordBinding){
  const d=decl(b),{params}=formals(b),fields=typedFields(b);
  if(!metadata(d.attrs)||fields.size!==2||params.length!==1||params[0][0]!=="'"||params[0].length!==2||
      [...fields.values()].some(f=>f.vis||f.initial))throw SyntaxError("unsupported wrapper "+b.name);
  const name=typeName(b.name),scope=b.owner,base=borrowedBase(b),impl=inherent(b);
  const derefs=[...implementations(b,true)].filter(i=>i.trait.length);
  if(!base?.binding||base.args.length||derefs.length!==1||impl.methods.size!==2)
    throw SyntaxError("expected a direct Deref on "+name);
  const [deref]=derefs,ops=[...impl.methods.values()];
  const factory=ops.find(op=>!op.receiver),getter=ops.find(op=>op.receiver);
  if(!getter||!factory||factory.params.length!==2||factory.result.join(" ")!=="Self"||!factory.decl.vis||!getter.decl.vis||
      shared(getter,0).result.join(" ")!=="usize"||!scope.primitive("usize"))
    throw SyntaxError("expected a factory and an unsigned getter");
  const match=shape(getter.body!,"self.@value"),value=match?.value;
  if(!value||fields.get(value)?.type.join(" ")!=="usize")throw SyntaxError("invalid scalar getter");
  const [slot]=[...fields.keys()].filter(n=>n!==value),t=fields.get(slot)!.type;
  if(t.slice(0,3).join(" ")!=="& "+params[0].join(" ")||t[3]!==base.binding.name||t.length!==4||
      !shape(deref.row.slice(deref.open+1,-1),"type Target=@base; fn deref(&self)->&Self::Target{self.@slot}",
        {base:base.binding.name,slot}))throw SyntaxError("incorrect shared storage");
  const source=[d.row,impl.source,deref.row].map(r=>typeof r==="string"?r:r.join(" ")).join("\n");
  return {name,scope,base:{...base,binding:base.binding,borrow:"shared" as const},value,slot,
    factory,getter:getter.name,params,source};
}

function matchLevel(c:MethodSyntax,scope:RecordBinding["owner"],receiver:Type,key:Type,
                    input:string,id:string,fallback:Row,imports:ProjectionImports,ctx:RecordIndex){
  c.need("match",input,".");
  const query=memberName(c.take());
  c.need("(",id,")",".");
  const field=memberName(c.take()),t=generatedQuery(receiver,query,key).result;
  const attr=fieldAt(t,field,scope),b=attr.binding;
  if(!b||attr.args.length||attr.borrow)throw SyntaxError("expected unit enum from query");
  const ordinal=ctx.typeImport(scope,imports.route(b.name));
  const name=imports.path([b.name],b,{spec:ordinal});
  const rows=matchRows(["match","{",...c.group("{"),"}"],1);
  if(!rows||rows.length<2||rows.length>4)throw SyntaxError("unsupported attribute match");
  const remaining=units(b,true),lines:string[]=[];
  let level:ReturnType<typeof unitMethods>|undefined;
  for(const {pattern,expr} of rows){
    if(pattern[0]!==name)throw SyntaxError("invalid variant path");
    const [k,...more]=unitPatterns(b,pattern,remaining);
    if(more.length)throw SyntaxError("unexpected alternative");
    let rhs:string;
    if(expr.join(" ")===fallback.join(" "))rhs=fallback.join("");
    else{
      const m=shape(expr,"@enum::@variant.@method()");
      if(!m)throw SyntaxError("unsupported value in scalar match");
      const item=binding(scope,m.enum,"enum");
      if(!level)level=unitMethods(item);
      if(item.owner!==level.b.owner||item.name!==level.b.name||!level.choices.has(m.variant)||
          level.ops.get(m.method)!=="usize")throw SyntaxError("unverified scalar method on unit variant");
      const prefix=imports.path([m.enum],item,{spec:moduleSpec(item.owner)});
      rhs=prefix+"."+m.variant+"."+m.method+"()";
    }
    lines.push(k+", () => "+rhs+",");
  }
  if(remaining.size||!level)throw SyntaxError("incomplete attribute match");
  const op=imports.add(rows.length===4?"match":"match"+rows.length,flowSpecifier);
  const ts=op+"("+input+"."+query+"("+id+")."+field+",\n"+indent(lines.join("\n"))+"\n)";
  return {level,ts,query,field,ordinal,name};
}

export function contextFactory(ctx:RecordIndex,b:RecordBinding,imports:ProjectionImports){
  const w=wrapper(b),{scope,base,slot,value,factory,params,getter,name}=w;
  const vars=bind(params),lifetime=region(params[0]),session=typeName(base.binding.name);
  const [arg,key]=factory.params,input=typeName(arg.name),id=typeName(key.name);
  const receiver=resolve(scope,arg.type,vars),keyType=resolve(scope,key.type,vars);
  if(!receiver.binding||receiver.args.length!==1||receiver.args[0].name!==lifetime||!keyType.binding||
      keyType.args.length||keyType.borrow||!keyType.binding.owner.local||keyType.name!==keyType.binding.name||
      receiver.binding.name!==receiver.name)throw SyntaxError("incompatible context factory parameters");
  const c=new MethodSyntax(factory.body!);
  c.need("let",value,"=","if","!",input,".");
  const test=memberName(c.take());
  c.need("(",id,")",".");
  const flag=memberName(c.take());
  c.need("(",")");
  const cond=generatedQuery(receiver,test,keyType).result;
  scalarGetter(cond,flag,scope,"bool");
  const fallback=c.group("{"),first=new MethodSyntax(fallback);
  first.need(input,".");
  const field=memberName(first.take());
  first.need(".");
  const get=memberName(first.take());
  first.need("(",")");
  first.done();
  if(!equal(fieldAt(receiver,field,scope),base))throw SyntaxError("mismatched context reference");
  scalarGetter(base,get,scope,"usize");
  c.need("else","{","let");
  const local=ident(c);
  if(new Set([value,input,id,local]).size!==4)throw SyntaxError("shadowed context binding");
  c.need("=");
  const level=matchLevel(c,scope,receiver,keyType,input,id,fallback,imports,ctx);
  c.need(";",local,".");
  const limit=c.take();
  if(!["min","max"].includes(limit)||!scope.prelude("Ord"))throw SyntaxError("unverified scalar bound");
  c.need("(",...fallback,")","}",";","Self","{",slot,":",input,".",field,",",value);
  c.accept(",");
  c.need("}");
  c.done();
  const keyName=imports.path([keyType.name],keyType.binding),argName=receiver.name;
  const usize=imports.add("usize",flowSpecifier);
  const body=`let ${value} = !${input}.${test}(${id}).${flag}()
    ? ${fallback.join("")}
    : (() => {
        let ${local} = ${indent(indent(level.ts)).trimStart()};
        return Math.${limit}(${local}, ${fallback.join("")});
    })();
return new ${name}(${input}.${field}, ${value});`;
  const ts=`export class ${name}<${lifetime}> {
    constructor(private ${slot}: ${session}, private ${value}: ${usize}) {}

    public static ${factory.name}<${lifetime}>(${input}: ${argName}<${lifetime}>, ${id}: ${keyName}) {
${indent(indent(body))}
    }

    public ${getter}(): ${usize} { return this.${value}; }
    deref(): ${session} { return this.${slot}; }
}`;
  const keySpec=ctx.typeImport(scope,imports.route(keyName),true);
  const argSpec=ctx.typeImport(scope,imports.route(argName),true);
  const sessionSpec=ctx.typeImport(scope,imports.route(session),true);
  const inputs=`export type ${argName}<${lifetime}> = import("${argSpec}").${argName}<${lifetime}> & {
    readonly ${field}: ${session};
    ${test}(${id}: import("${keySpec}").${keyName}): { ${flag}(): boolean };
    ${level.query}(${id}: import("${keySpec}").${keyName}): { readonly ${level.field}: import("${level.ordinal}").${level.name} };
};`;
  const external={session,sessionSpec,get,inputs,field};
  const type={...ty(name,[ty("$_")],b),borrow:"shared" as const};
  return {scope,b,receiver,context:{type,base,getter},source:w.source,ts,level:level.level,external};
}
export type Factory=ReturnType<typeof contextFactory>;
