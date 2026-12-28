// A unit case and a case carrying a boolean record. Keep a single
// constructor for the data case, and check the original field shorthand.
import type {RecordBinding,RecordScope} from "./record-index";
import {variants,memberName,typeName} from "./record-fields";
import {metadata,shape} from "./record-repetitions";
import {decl,formals,resolve,equal,ty,type Method,type Type} from "./receiver-types";
import {fieldAt} from "./receiver-inputs";
import {boolean,inherent,scalarGetter,shared} from "./flow-bindings";
import {flowSpecifier} from "./byte-scans";
import type {ProjectionImports} from "./projection-imports";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";

export function conditionalEnum(b:RecordBinding,imports:ProjectionImports){
  const {owner}=b,name=typeName(b.name),d=decl(b),{params,end}=formals(b);
  if(b.kind!=="enum"||!metadata(d.attrs)||params.length||d.row[end]!=="{"||!owner.primitive("bool"))
    throw SyntaxError("expected a simple sum type "+name);
  const cases=[...variants(d.row.slice(end+1,-1)).values()];
  const unit=cases.find(v=>!v.fields&&!v.tuple),record=cases.find(v=>v.fields?.size===1);
  if(!record?.fields||!unit||cases.length!==2)throw SyntaxError("unsupported conditional variants");
  const [f]=record.fields.values(),field=typeName(f.name);
  if(f.type.join(" ")!=="bool"||f.initial||f.vis)throw SyntaxError("expected a boolean payload");
  const impl=inherent(b),[ctor]=impl.methods.values();
  if(impl.methods.size!==1||ctor.receiver||ctor.params.length!==1||ctor.params[0].type.join(" ")!=="bool"||
     ctor.params[0].name!==field||ctor.result.join(" ")!=="Self"||
     !shape(ctor.body!,"Self::@record { @field }",{record:record.name,field}))
    throw SyntaxError("unverified record variant constructor");
  const bool=imports.add("bool",flowSpecifier),make=ctor.name;
  if(unit.name===make)throw SyntaxError("ambiguous conditional variant and constructor");
  const ts=`export type ${name} = "${unit.name}" | { ${record.name}: { ${field}: ${bool} } };
export const ${name} = {
    ${unit.name}: "${unit.name}",
    ${make}(${field}: ${bool}): ${name} { return { ${record.name}: { ${field} } }; }
} as const;`;
  return {b,name,make,unit:unit.name,record:record.name,field,ctor,source:d.row.join(" ")+"\n"+impl.source,ts};
}
export type Conditional=ReturnType<typeof conditionalEnum>;

export type ReadContext={type:Type;base:Type;getter:string};
export type EnumRead={kind:"enum";keys:string[];path:string[];name:string};
export type BooleanRead={kind:"field";keys:string[]}|{kind:"method";key:string}|EnumRead;

// Boolean expressions on a borrowed wrapper can mix its own scalar
// getter with fields and methods supplied by the Deref target.
export function condition(scope:RecordScope,fn:Method,info:Conditional,ctx:ReadContext){
  shared(fn,1);
  const id=typeName(fn.params[0].name);
  const result=resolve(scope,fn.result,new Map());
  if(!equal(result,ty(info.name,[],info.b))||!equal(resolve(scope,fn.params[0].type,new Map()),ctx.type)||
      !scope.accessible(info.b.owner,info.ctor.decl.vis))throw SyntaxError("incompatible policy signature");
  const signature=fn.name+"("+id+": crate."+ctx.type.name+"<unknown>): "+info.name+" {";
  const reads:BooleanRead[]=[];
  if(shape(fn.body!,"@type::@unit",{type:info.name,unit:info.unit})){
    const text=signature+"\n"+indent("return "+info.name+"."+info.unit+";")+"\n}";
    return {text,reads};
  }
  const c=new MethodSyntax(fn.body!);
  c.need(info.name,"::",info.make,"(");
  function atom():string{
    if(c.accept("!"))return "!"+atom();
    if(c.accept("(")){
      const expr=or();
      c.need(")");
      return "("+expr+")";
    }
    if(["true","false"].includes(c.peek()))return boolean(c.take());
    c.need(id,".");
    const key=memberName(c.take());
    if(c.accept("(",")")){
      if(key===ctx.getter){
        const sign=c.take(),op=(sign==="<"||sign===">")&&c.accept("=")?sign+"=":sign,value=c.take();
        if(!["<",">","<=",">=","!=","=="].includes(op)||!/^(?:0|[1-9]\d*)$/.test(value)||!Number.isSafeInteger(Number(value)))
          throw SyntaxError("invalid scalar comparison");
        return id+"."+key+"() "+(op==="=="||op==="!="?op+"=":op)+" "+value;
      }
      scalarGetter(ctx.base,key,scope,"bool");
      reads.push({kind:"method",key});
      return id+".deref()."+key+"()";
    }
    const keys=[key];
    while(c.accept("."))keys.push(memberName(c.take()));
    let t=ctx.type;
    for(const field of keys)t=fieldAt(t,field,scope);
    if(!equal(fieldAt(ctx.type,key,scope),fieldAt(ctx.base,key,scope)))
      throw SyntaxError("shadowed borrowed option");
    const b=t.binding;
    if(b?.kind==="enum"&&!t.borrow&&!t.args.length&&b.owner.local){
      const op=c.take(),name=typeName(c.take());
      c.need("::");
      const choice=typeName(c.take()),v=scope.variant([name,choice]);
      if(!["==","!="].includes(op)||!v||v.name!==b.name||v.owner!==b.owner||v.variant!==choice||name!==b.name)
        throw SyntaxError("unresolved enum comparison");
      const cases=variants(decl(b).row.slice(formals(b).end+1,-1));
      if(!cases.has(choice)||[...cases.values()].some(v=>v.tuple||v.fields))
        throw SyntaxError("expected unit-only options");
      const path=[...b.owner.id.split("::"),b.name];
      reads.push({kind:"enum",keys,name,path});
      return id+".deref()."+keys.join(".")+" "+op+"= "+name+"."+choice;
    }
    if(!equal(t,ty("bool")))throw SyntaxError("expected a borrowed boolean option");
    reads.push({kind:"field",keys});
    return id+".deref()."+keys.join(".");
  }
  function and(){
    let text=atom();
    while(c.accept("&&"))text+=" && "+atom();
    return text;
  }
  function or(){
    let text=and();
    while(c.accept("||"))text+=" || "+and();
    return text;
  }
  const value=or();
  c.accept(",");
  c.need(")");
  c.done();
  const text=signature+"\n"+
    indent("return "+info.name+"."+info.make+"("+value+");")+"\n}";
  return {text,reads};
}
