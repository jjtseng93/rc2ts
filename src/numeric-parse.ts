// A split pattern introduces two borrowed substrings. Keep the width of
// an inferred parse tied to every field that consumes the parsed local.
import {outside,parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {typeName} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {decodeRustString} from "./unescape";
import {indent,stringToken} from "./record-code";
import type {Method} from "./receiver-types";
import type {RecordScope} from "./record-index";

export type Numbers={scope:RecordScope;name:string;fields:Map<string,string>;
  host:Set<string>;use:(name:string,value?:boolean)=>string};
type Local={id:string;parse?:{text:string;type?:string}};
type Vars=Map<string,Local>;

export function decimalLiteral(row:Row,type:string){
  const m=row.length===1&&/^([0-9][0-9_]*)(u8|u16|u32)?$/.exec(row[0]);
  if(!m||m[2]&&m[2]!==type)throw SyntaxError("expected "+type+" value");
  const n=Number(m[1].replaceAll("_",""));
  if(n>=2**Number(type.slice(1)))throw SyntaxError("out-of-range "+type+" literal");
  return String(n);
}

export function standard(scope:RecordScope,id:string,path:RegExp){
  return path.test(scope.find([id])?.external??"");
}

function pattern(token:string){
  if(token.startsWith("'")&&token.endsWith("'")){
    const c=decodeRustString(token.slice(1,-1));
    if([...c].length===1)return JSON.stringify(c);
  }
  const s=stringToken(token);
  if(s===undefined)throw SyntaxError("expected a string or character separator");
  return JSON.stringify(s);
}

export function parseMethod(record:Numbers,m:Method,error:string){
  const {scope,name,fields,host,use}=record;
  const arg=m.params[0];
  if(m.name!=="from_str"||!m.body||m.decl.vis||m.receiver||m.params.length!==1||arg.type.join("")!=="&str"||
     !scope.primitive("str")||m.result.join("")!=="Result<Self,"+error+">"||
     !standard(scope,error,/^(?:std|core)::num::(?:error::)?ParseIntError$/)||
     !["Some","Result","Ok"].every(symbol=>scope.prelude(symbol)))throw SyntaxError("unsupported FromStr signature");
  const param=typeName(arg.name);
  host.add("FromStr");host.add("ParseIntError");host.add("split_once");
  use("Result");use("str");
  function local(vars:Vars,id:string){
    const v=vars.get(id);
    if(!v||v.parse)throw SyntaxError("expected borrowed text "+id);
    return v.id;
  }
  function bind(vars:Vars,id:string){
    typeName(id);
    if(["Some","Ok","split_once","parse",name].includes(id)||host.has(id))throw SyntaxError("shadowed parse binding "+id);
    const taken=new Set([...vars.values()].map(v=>v.id));
    let next=id;
    while(taken.has(next))next="$"+next;
    const v:Local={id:next};
    vars.set(id,v);
    return v;
  }
  function parse(row:Row,vars:Vars){
    if(row.length!==6||row.slice(1).join("")!==".parse()?")
      throw SyntaxError("expected fallible integer parse");
    return local(vars,row[0]);
  }
  function call(text:string,t:string){return "parse("+text+", "+t.slice(1)+")";}
  function block(row:Row,vars:Vars):string{
    if(row[0]==="let"){
      const end=outside(row,";");
      if(row[2]!=="="||end===row.length)throw SyntaxError("expected initialized binding");
      const text=parse(row.slice(3,end),vars),v=bind(vars,row[1]);
      v.parse={text};
      const after=block(row.slice(end+1),vars);
      if(!v.parse.type)throw SyntaxError("unconstrained integer parse");
      return "let "+v.id+" = "+call(text,v.parse.type)+";\n"+after;
    }
    if(row[0]==="if"){
      if(row[1]!=="let"||row[2]!=="Some"||row[3]!=="("||row[4]!=="(")
        throw SyntaxError("expected a borrowed pair");
      const end=groupEnd(row,4),start=end+2,open=outside(row,"{",start);
      if(row[end]!==")"||row[end+1]!=="="||row.slice(start+1,start+4).join("")!==".split_once("||
         open!==start+6||row[open-1]!==")"||open===row.length)throw SyntaxError("expected split_once");
      const then=groupEnd(row,open);
      if(row[then]!=="else"||row[then+1]!=="{"||groupEnd(row,then+1)!==row.length)
        throw SyntaxError("expected both split outcomes");
      const names=parts(row.slice(5,end-1));
      if(names.length!==2||names.some(p=>p.length!==1)||names[0][0]===names[1][0])throw SyntaxError("invalid split pattern");
      const input=local(vars,row[start]),sep=pattern(row[start+4]),inner=new Map(vars);
      const pair=names.map(p=>bind(inner,p[0]).id);
      const branch=block(row.slice(open+1,then-1),inner),other=block(row.slice(then+2,-1),new Map(vars));
      return "let ["+pair.join(", ")+"] = split_once("+input+", "+sep+");\nif ("+pair[1]+" !== undefined) {\n"+
        indent(branch)+"\n} else {\n"+indent(other)+"\n}";
    }
    if(row[0]!=="Ok"||row[1]!=="("||groupEnd(row,1)!==row.length||![name,"Self"].includes(row[2])||
       row[3]!=="{"||groupEnd(row,3)!==row.length-1)throw SyntaxError("expected a complete result record");
    const init=recordInitializer(row.slice(4,-2),fields.keys());
    if(init.base)throw SyntaxError("unexpected update base");
    const values=new Map<string,string>();
    for(const {key,value} of init.fields){
      const type=fields.get(key)!,v=value.length===1&&vars.get(value[0]);
      if(v){
        if(!v.parse||v.parse.type&&v.parse.type!==type)throw SyntaxError("conflicting field width "+key);
        v.parse.type=type;values.set(key,v.id);
      }else if(value.length===1)values.set(key,decimalLiteral(value,type));
      else values.set(key,call(parse(value,vars),type));
    }
    // Field evaluation follows the literal, even when the public constructor
    // accepts its arguments in declaration order.
    const ordered=[...fields.keys()],lines:Row=[];
    if(ordered.some((f,i)=>init.fields[i].key!==f))for(const [k,v] of values)if(v.startsWith("parse(")){
      lines.push("const $field_"+k+" = "+v+";");values.set(k,"$field_"+k);
    }
    lines.push("return new "+name+"("+ordered.map(f=>values.get(f)).join(", ")+");");
    return lines.join("\n");
  }
  const vars:Vars=new Map();bind(vars,param);
  const body=block(m.body,vars);
  return "static from_str("+param+": str): Result<"+name+", ParseIntError> {\n"+
    indent("return FromStr(parse => {\n"+indent(body)+"\n});")+"\n}";
}
