// A unit variant with an inherent method needs an identity as well as a
// name. Keep a single value per variant. A method returning a different
// fieldless enum may still return an ordinary ordinal.
import {type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {typeName,memberName,variants} from "./record-fields";
import {indent} from "./record-code";
import {matchRows,metadata} from "./record-repetitions";
import {metadataAttribute} from "./item-attributes";
import {type RecordBinding} from "./record-index";
import {unitEnum} from "./unit-enum";
import {implementations} from "./receiver-inputs";
import {decl,formals,members,method} from "./receiver-types";
import {copied} from "./receiver-enum";
import {MethodSyntax} from "./method-syntax";
import {flowSpecifier} from "./byte-scans";

// Match-only imports use a separately validated ordinal definition.
// Derive-generated methods are never projected for this operation.
export function units(b:RecordBinding,readOnly=false){
  const d=decl(b),g=formals(b);
  if(b.kind!=="enum"||!b.owner.local||d.vis!=="pub"||!metadata(d.attrs.filter(a=>!(readOnly&&a[0]==="derive")))||
      g.params.length||d.row[g.end]!=="{"||groupEnd(d.row,g.end)!==d.row.length||!copied(b))
    throw SyntaxError("unsupported unit enum "+b.name);
  const entries=variants(d.row.slice(g.end+1,-1));
  for(const v of entries.values()){
    if(v.fields||v.tuple||["prototype","constructor"].includes(v.name))
      throw SyntaxError("expected unit variant "+v.name);
  }
  return new Set(entries.keys());
}

export function unitPatterns(b:RecordBinding,row:Row,left:Set<string>){
  const c=new MethodSyntax(row),out=[];
  do{
    const name=c.take();
    if(name!=="Self"&&name!==b.name)throw SyntaxError("wrong enum qualifier "+name);
    c.need("::");
    const key=memberName(c.take());
    if(!left.delete(key))throw SyntaxError("unknown or covered variant "+key);
    out.push(b.name+"."+key);
  }while(c.accept("|"));
  c.done();
  return out;
}

function valueType(b:RecordBinding,row:Row){
  const name=typeName(row[0]);
  if(row.length!==1)throw SyntaxError("unsupported match output");
  if(/^(?:u8|u16|u32|usize)$/.test(name)&&b.owner.primitive(name)){
    const max=name==="usize"?Number.MAX_SAFE_INTEGER:2**Number(name.slice(1))-1;
    return {type:"number",value:(v:Row)=>{
      if(v.length!==1||!/^(?:0|[1-9]\d*)$/.test(v[0])||Number(v[0])>max)
        throw SyntaxError("expected an in-range unsigned literal");
      return v[0];
    }};
  }
  const item=b.owner.find([name]);
  if(!item||item.owner!==b.owner||item.name!==name||item.name===b.name)
    throw SyntaxError("expected a local result enum");
  const names=units(item);
  return {type:name,item,names,value:(v:Row)=>{
    if(v.length!==3||v[0]!==name||v[1]!=="::"||!names.has(v[2]))
      throw SyntaxError("invalid unit result");
    return name+"."+v[2];
  }};
}

export function unitMethods(b:RecordBinding){
  const choices=units(b),name=typeName(b.name),lines=[],rs=[decl(b).row.join(" ")];
  const ops=new Map<string,string>(),outputs=new Map<string,{rs:string;ts:string}>();
  const reserved=new Set(["unit","cases","number",name]);
  if(reserved.size!==4)throw SyntaxError("shadowed unit implementation");
  for(const impl of implementations(b)){
    if(impl.trait.length)continue;
    const {row,open}=impl,functions=[];
    if(open!==2||row[0]!=="impl")throw SyntaxError("unsupported inherent impl");
    for(const d of members(row,open)){
      const fn=method(d);
      if(d.vis!=="pub"||!fn?.body||fn.receiver!=="shared"||fn.params.length||fn.generics.length||
         fn.predicates.length||fn.body[1]!=="self"||d.attrs.some(a=>!metadataAttribute(a)))
        throw SyntaxError("unsupported inherent unit method");
      const key=memberName(fn.name);
      if(ops.has(key)||key==="constructor")throw SyntaxError("ambiguous unit method "+key);
      const output=valueType(b,fn.result),arms=matchRows(fn.body,2);
      if(!arms?.length)throw SyntaxError("expected a unit match");
      if(output.item){
        if(reserved.has(output.type))throw SyntaxError("shadowed result type");
        outputs.set(output.type,{rs:decl(output.item).row.join(" "),ts:unitEnum(output.type,
          [...output.names].map(name=>({name,docs:[]})))});
      }
      const remaining=new Set(choices),values=[];
      let other:string|undefined;
      for(const {pattern,expr} of arms){
        if(!remaining.size)throw SyntaxError("unreachable unit arm");
        const value=output.value(expr);
        if(pattern.length===1&&pattern[0]==="_"){
          remaining.clear();
          other=value;
          continue;
        }
        const names=unitPatterns(b,pattern,remaining);
        values.push("["+[...names,value].join(", ")+"]");
      }
      if(remaining.size||!values.length)throw SyntaxError("incomplete unit match");
      const cases="cases(this, [\n"+values.map(v=>indent(v+",")).join("\n")+"\n]"+(other!==undefined?", "+other:"")+")";
      lines.push(key+"(): "+output.type+" {\n"+indent("return "+cases+";")+"\n}");
      functions.push(d.row.join(" "));
      ops.set(key,fn.result[0]);
    }
    if(functions.length)rs.push(row.slice(0,open+1).join(" ")+"\n"+functions.join("\n")+"\n}");
  }
  if(!ops.size)throw SyntaxError("missing unit methods");
  const membersText=[...choices].map(v=>v+": unit()").join(", ");
  const code=['import { cases } from "'+flowSpecifier+'";',"export const "+name+" = { "+membersText+" };",
    "function unit() {\n    return {\n"+indent(indent(lines.join(",\n")))+"\n    };\n}"];
  for(const result of outputs.values()){rs.push(result.rs);code.push(result.ts);}
  return {b,choices,ops,source:rs.join("\n"),ts:code.join("\n\n")+"\n"};
}
