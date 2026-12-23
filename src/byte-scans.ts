// A static string transform can take successive subslices of its input.
// The two let bindings in a split shadow the original names in Rust. A
// discarded side can be dropped, but the split must still check bounds.
import {identifierToken,tsName} from "./rust";
import {decodeRustString} from "./unescape";
import {indent} from "./record-code";
import type {RecordBinding,RecordScope} from "./record-index";
import {method} from "./receiver-types";
import {metadataAttribute} from "./item-attributes";
import {MethodSyntax} from "./method-syntax";
import {ProjectionImports} from "./projection-imports";

export const flowSpecifier="@rc2ts/flow";
export function ident(c:MethodSyntax){
  const name=c.take();
  if(!identifierToken(name)||tsName(name)!==name||name==="_"||name.startsWith("r#"))
    throw SyntaxError("unsupported binding "+name);
  return name;
}
export function literal(s:string,byte=false){
  if(!(byte?s.startsWith("b'"):s.startsWith("'"))||!s.endsWith("'"))throw SyntaxError("expected a character");
  const value=decodeRustString(s.slice(byte?2:1,-1));
  if([...value].length!==1||byte&&value.charCodeAt(0)>127)throw SyntaxError("invalid character");
  return value==="'"?"\"'\"":"'"+JSON.stringify(value).slice(1,-1).replaceAll('\\"','"')+"'";
}

export function staticTransform(b:RecordBinding,imports:ProjectionImports){
  const d=b.owner.source().items.get(b.name);
  if(!d||d.row[d.start+Number(d.row[d.start]==="const")]!=="fn")throw SyntaxError("expected a function");
  const fn=method(d);
  const valid=(t:string[])=>t.join(" ")==="& ' static str";
  if(b.kind!=="fn"||!fn?.body||fn.generics.length||fn.predicates.length||fn.receiver||
      fn.params.length!==1||!valid(fn.params[0].type)||!valid(fn.result)||!b.owner.primitive("str")||
      d.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("expected a static string transform");
  const arg=fn.params[0].name;
  if(arg===b.name||tsName(arg)!==arg||tsName(b.name)!==b.name)throw SyntaxError("invalid parameter name");
  const use=(name:string)=>imports.add(name,flowSpecifier);
  const params=use("str")+"<'static'>";
  const header="function "+fn.name+"("+arg+": "+params+"): "+params;
  return {arg,header,use,c:new MethodSyntax(fn.body),source:d.row.join(" ")};
}

function byteLoop(c:MethodSyntax,bytes:string,i:string,use:(s:string)=>string){
  c.need("while",i);
  const forward=c.accept("<");
  if(forward)c.need(bytes,".","len","(",")");
  else c.need(">","0");
  c.need("&&",bytes,"[",i);
  if(!forward)c.need("-","1");
  c.need("]");
  const op=c.accept("!=")?"!==":c.accept("==")?"===":undefined;
  if(!op)throw SyntaxError("expected a byte comparison");
  const rhs=use("b")+"("+literal(c.take(),true)+")";
  const step=forward?"+":"-";
  c.need("{",i,step,"=","1",";","}");
  const check=forward?i+" < "+bytes+".len()":i+" > 0";
  const index=forward?i:i+" - 1";
  const ts="while ("+check+" && "+bytes+".at("+index+") "+op+" "+rhs+") {\n    "+i+" "+step+"= 1;\n}";
  return {ts,strip:!forward&&op==="!=="&&rhs==="b(':')"};
}

function decode(scope:RecordScope,c:MethodSyntax,bytes:string,use:(s:string)=>string){
  if(!/^(?:core|std)::str::(?:converts::)?from_utf8$/.test(scope.find(["std","str","from_utf8"])?.external??"")||
      !["Ok","Err","panic"].every(n=>scope.prelude(n)))throw SyntaxError("unverified UTF-8 conversion");
  c.need("match","std","::","str","::","from_utf8","(",bytes,")","{","Ok","(");
  const value=ident(c);
  c.need(")","=>",value,",","Err","(","_",")","=>","panic","!","(",")");
  c.accept(",");
  c.need("}");
  c.done();
  return "return "+use("matchOk")+"("+use("std")+".str.from_utf8("+bytes+"), {\n    Ok: "+value+" => "+value+
    ",\n    Err: _ => "+use("panic")+"(),\n});";
}

export function byteScan(b:RecordBinding,imports:ProjectionImports){
  const {arg,c,header,use,source}=staticTransform(b,imports);
  c.need("let");
  const bytes=ident(c);
  if(bytes===arg)throw SyntaxError("unsupported shadowed input");
  c.need("=",arg,".","as_bytes","(",")",";");
  const lines=["let "+bytes+" = "+use("str")+"("+arg+").as_bytes();"],vars=new Set<string>();
  let stripsModule=false;
  while(c.accept("let","mut")){
    const i=ident(c);
    if(i===bytes||i===arg)throw SyntaxError("shadowed index");
    c.need("=");
    let value="0";
    if(!c.accept("0")){
      c.need(bytes,".","len","(",")");
      value=bytes+".len()";
    }
    c.need(";");
    const loop=byteLoop(c,bytes,i,use);
    lines.push((vars.has(i)?"":"let ")+i+" = "+value+";",loop.ts);
    vars.add(i);
    c.need("let","(");
    const tail=c.accept("_",",",bytes);
    if(vars.size===1&&lines.length===3)stripsModule=tail&&value!=="0"&&loop.strip;
    if(!tail)c.need(bytes,",","_");
    c.need(")","=",bytes,".","split_at","(",i,")",";");
    lines.push("["+(tail?", ":"")+bytes+"] = "+bytes+".split_at("+i+");");
  }
  if(!vars.size)throw SyntaxError("expected a byte loop");
  lines.push(decode(b.owner,c,bytes,use));
  return {source,stripsModule,ts:header+" {\n"+lines.map(indent).join("\n")+"\n}"};
}
