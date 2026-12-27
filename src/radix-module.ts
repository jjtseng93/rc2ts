// Fixed ASCII buffers plus a trait with numeric default methods. Resolve
// the receiver, field names and method signatures before emitting bodies.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {bits,literal,RadixBody,type BufferType,type Op,type Table} from "./radix-expr";
import {members,method,type Method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {structure,typeName} from "./record-fields";
import type {Declaration,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {ResolveUse} from "./use";

function constant(d:Declaration,sizes:Map<string,number>,tables:Map<string,Table>){
  const r=d.row.slice(d.start),name=typeName(r[1]),eq=r.indexOf("=");
  ensure(r[2]===":"&&eq>3&&r.at(-1)===";"&&!sizes.has(name)&&!tables.has(name),"invalid constant");
  const m:Record<string,string>={},expr=r.slice(eq+1,-1),t=r.slice(3,eq);
  if(t.join("")==="usize"){
    ensure(expr.length===1&&literal(expr[0]),"invalid usize");
    sizes.set(name,Number(expr[0]));
    return (d.vis?"export ":"")+"const "+name+": usize = "+expr[0]+";";
  }
  ensure(shape(t,"[ascii::Char; @length]",m)&&sizes.has(m.length),"invalid constant array");
  const word=expr[4];
  ensure(/^b"[\x00-\x7f]*"$/.test(word)&&!word.includes("\\u"),"expected ASCII byte literal");
  const data=stringToken(word.slice(1))!;
  ensure(data?.length===sizes.get(m.length)&&data.length>1&&/^[\x00-\x7f]+$/.test(data)&&
    shape([...expr.slice(0,4),"bytes_literal",...expr.slice(5)],
      "{ let @bytes = bytes_literal ; let Some ( @view ) = @bytes . as_ascii ( ) else { panic ! ( ) } ; * @view }",m),
    "invalid ASCII conversion");
  const bytes=typeName(m.bytes),view=typeName(m.view);
  ensure(bytes!==view&&![bytes,view].some(s=>s==="b"||s==="panic"),"conflicting byte locals");
  tables.set(name,{name,limit:m.length,size:data.length});
  return [(d.vis?"export ":"")+"const "+name+": ascii.Chars<typeof "+m.length+"> = (() => {",
    "    const "+bytes+" = b("+JSON.stringify(data)+");","    const "+view+" = "+bytes+".as_ascii();",
    "    if (!"+view+") panic();","    return "+view+";","})();"].join("\n");
}

function dataType(d:Declaration){
  const fields=structure(d),name=typeName(d.row[d.start+1]);
  ensure(fields&&d.vis==="pub","expected public buffer");
  const data:BufferType={name,fields:new Map(),size:0};
  const out=["export interface "+name+" {"];
  for(const f of fields.values()){
    const r=f.type;
    ensure(!f.initial&&!f.vis&&f.name!=="constructor","expected private storage");
    let type;
    if(r.join("")==="usize")type="usize";
    else{
      ensure(!data.size&&r.length===7&&r.slice(0,5).join("")==="[ascii::Char;"&&literal(r[5])&&r[6]==="]",
        "expected fixed ASCII array");
      data.size=Number(r[5]);
      ensure(data.size>0&&data.size<=65536,"unsupported buffer capacity");
      type="ascii.Chars<"+data.size+">";
    }
    data.fields.set(f.name,type==="usize"?type:"array");
    out.push("    "+f.name+": "+type+";");
  }
  ensure(data.size,"no character storage");
  return {data,code:[...out,"}"].join("\n")};
}
function signature(d:Declaration){
  const f=method(d);
  ensure(f&&d.row[d.start]==="fn"&&!d.vis&&!d.attrs.length&&!f.generics.length&&!f.predicates.length&&
    f.name!=="constructor"&&f.name!=="into","unsupported numeric member");
  typeName(f.name);
  return f;
}
function stringTrait(d:Declaration,open:number,data:BufferType){
  const kind=d.row.slice(1,open-2).join(""),list=[...members(d.row,open)],deref=kind==="std::ops::Deref";
  if(deref){
    const item=list.shift();
    ensure(item?.row.join("")==="typeTarget=str;","invalid Deref target");
  }
  ensure(list.length===1,"expected one string member");
  const f=signature(list[0]),n=data.name;
  ensure(f.receiver==="shared"&&f.body,"expected borrowed receiver");
  if(kind==="fmt::Display"){
    const arg=f.params[0];
    ensure(f.name==="fmt"&&f.params.length===1&&arg.type.join("")==="&mutfmt::Formatter<'_>"&&
      f.result.join("")==="fmt::Result"&&shape(f.body,"@formatter . write_str ( self )",{formatter:arg.name}),
      "invalid formatter forwarding");
    const writer=typeName(arg.name);
    return ["export const Display: fmt.Display<"+n+"> = {","    fmt(self, "+writer+": fmt.Formatter<"+n+">): fmt.Result {",
      "        return "+writer+".write_str(self);","    }","};"].join("\n");
  }
  ensure((deref&&f.name==="deref"||kind==="AsRef<str>"&&f.name==="as_ref")&&
    !f.params.length&&f.result.join("")==="&str","unexpected string conversion");
  const body=new RadixBody(data,new Map(),new Map(),"","str",true,true);
  return ["export const "+(deref?"{deref}: std.ops.Deref<"+n+", str>":"AsRef_str: AsRef<str, "+n+">")+" = {",
    "    "+f.name+"(self): str {",indent(indent(body.emit(f.body))),"    }","};"].join("\n");
}
function operation(f:Method,data:BufferType):Op{
  const name=typeName(f.name),result=f.result.join("");
  ensure(f.params.length===1&&f.params[0].type.join("")==="usize"&&
    (f.receiver==="value"&&f.body&&result===data.name||!f.receiver&&result==="usize"),"unknown numeric signature");
  return {name,result,receiver:!!f.receiver};
}

export function numericTrait(tokens:Row,scope:RecordScope){
  const plan=implementationItems(tokens,["const","struct","trait","impl"]);
  ensure(plan,"unsupported numeric declarations");
  const {items,groups,notes}=plan,uses=groups.flat();
  ensure(uses.length===2&&uses.every((u,i)=>{
    const name=["ascii","fmt"][i],b=scope.find(u.path);
    return !u.selfImport&&!u.glob&&u.local===name&&u.path.join("::")==="std::"+name&&b&&
      sameBinding(scope.find([name]),b)&&!!b.external&&/^(?:std|alloc|core)::(?:ascii|fmt)$/.test(b.external);
  }),"expected standard ASCII and formatting imports");
  ensure(["Into","AsRef","Some","panic","assert_eq"].every(k=>scope.prelude(k))&&
    ["usize","str"].every(t=>scope.primitive(t)),"shadowed numeric binding");
  const sizes=new Map<string,number>(),tables=new Map<string,Table>(),traits=new Set<string>();
  const classes=new Map<string,string>(),methods=new Map<string,Op>();
  const names=new Set(["ascii","fmt","std","Deref","AsRef","Display","AsRef_str","deref","b","radix","Into","BigInt","usize","str","assert_eq","panic"]);
  const reserve=(name:string)=>{
    ensure(!names.has(name)&&!bits(name),"numeric name conflict "+name);
    names.add(typeName(name));
  };
  const out:Row=[],header=notes(items[0].at);
  let data:BufferType|undefined,trait="",wide="";
  for(const {at,d,kind} of items){
    const {row,start}=d,r=row.slice(start);
    ensure(!d.attrs.length,"unknown numeric attribute");
    out.push("",...notes(at+row.length));
    if(kind!=="impl")reserve(r[1]);
    if(kind==="const")out.push(constant(d,sizes,tables));
    else if(kind==="struct"){
      ensure(!data,"multiple buffers");
      const view=dataType(d);data=view.data;out.push(view.code);
    }else{
      ensure(data,"expected preceding buffer");
      const open=r.indexOf("{"),n=data.name;
      if(kind==="impl"&&r[open-2]==="for"&&r[open-1]===n){
        const key=r.slice(1,open-2).join("");
        ensure(!d.vis&&!traits.has(key),"duplicate trait");
        traits.add(key);out.push(stringTrait(d,open,data));continue;
      }
      const generic=kind==="trait";
      if(generic){
        const x:Record<string,string>={};
        ensure(!trait&&d.vis==="pub"&&shape(r.slice(0,open),"trait @name : Into < @word >",x)&&
          bits(x.word)&&bits(x.word)<=data.size&&scope.primitive(x.word),"invalid unsigned trait");
        trait=x.name;wide=x.word;
      }else{
        const actual=r[3];
        ensure(!d.vis&&open===4&&r[1]===trait&&r[2]==="for"&&bits(actual)&&bits(actual)<=bits(wide)&&
          !classes.has(actual)&&scope.primitive(actual),"unsupported primitive receiver");
        const name=actual.toUpperCase();reserve(name);classes.set(actual,name);
      }
      const word=generic?wide:r[3],fns=[...members(row,start+open)].map(signature),seen=new Set<string>();
      for(const f of fns){
        const op=operation(f,data);
        ensure(!seen.has(f.name),"duplicate operation");seen.add(f.name);
        if(generic)methods.set(f.name,op);
        else ensure(f.body&&!op.receiver&&methods.get(f.name)?.result===op.result,"trait signature mismatch");
      }
      if(!generic)ensure([...methods].every(([key,op])=>op.receiver||seen.has(key)),"missing required member");
      out.push(generic?"export abstract class "+trait+" extends Into<"+wide+"> {":
        "export class "+classes.get(word)+" extends "+trait+" {");
      for(const f of fns){
        const op=methods.get(f.name)!,arg=typeName(f.params[0].name);
        const head=op.name+"("+arg+": usize): "+op.result;
        if(!f.body){
          ensure(generic&&!op.receiver,"expected body");
          out.push("    abstract "+head+";");
        }else{
          ensure(!generic||op.receiver,"unexpected default");
          const b=new RadixBody(data,tables,methods,word,op.result,op.receiver,false);
          b.argument(arg);
          out.push("    "+head+" {",indent(indent(b.emit(f.body))),"    }");
        }
      }
      out.push("}");
    }
  }
  ensure(data&&classes.has(wide)&&tables.size&&traits.has("std::ops::Deref")&&
    [...methods.values()].some(op=>op.receiver),"incomplete numeric conversion");
  const imports=["ascii","fmt","b","usize","radix",...[...classes.keys()].reverse(),"str","Into","assert_eq","panic","std","AsRef"];
  const ts=[...header,'import { '+imports.join(", ")+' } from "@rc2ts/radix";',...out,...notes(Infinity),""].join("\n");
  return {classes,methods,trait,ts};
}
export function radixModule(tokens:Row,resolve:ResolveUse){
  if(!tokens.includes("as_ascii")||!tokens.includes("trait")||!tokens.includes("into")||!resolve.recordIndex)return;
  try{return numericTrait(tokens,resolve.recordIndex().scope).ts;}catch(e){if(!(e instanceof SyntaxError))throw e;}
}
