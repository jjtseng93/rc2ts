// Expressions used by scalar scanners. Preserve the Rust byte-index
// convention at every str slice and keep the values of Option<T> distinct
// from false, zero and the empty string.
import {top,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";
import {need} from "./traversal-model";

export type ScanEnv={
  defaults:Map<string,Set<string>>;classes:Set<string>;tuples:Set<string>;aliases:Map<string,string>;methods:Set<string>;records:Map<string,Map<string,string>>;
  variants:Map<string,{type:string;arity:number;glob:boolean;numeric:boolean}>;
};
export function formatText(template:string,args:string[],names:Map<string,string>){
  let tail="",i=0;
  const values:string[]=[];
  for(let offset=0;offset<template.length;){
    const c=template[offset++];
    if(c!=="{"&&c!=="}"){tail+=c;continue;}
    if(template[offset]===c){tail+=c;offset++;continue;}
    const end=template.indexOf("}",offset);
    need(c==="{"&&end>=offset,"invalid format placeholder");
    const name=template.slice(offset,end);
    const value=name?names.get(name):args[i++];
    need(value,"missing format argument");
    if(tail||!values.length)values.push(JSON.stringify(tail));
    values.push(value);
    tail="";offset=end+1;
  }
  need(i===args.length,"unused format argument");
  if(tail||!values.length)values.push(JSON.stringify(tail));
  return values.join(" + ");
}

export function scalar(e:ScanEnv,t:Row):string{
  const expr=(v:Row)=>scalar(e,v),args=(v:Row)=>parts(v).map(expr),first=t[0];
  need(t.length,"missing expression");
  if(first==="&"||first==="*")return expr(t.slice(1));
  if(t[1]==="["&&t.some(x=>x.startsWith("b'")))return byteTest(e,t);
  const map=shape(t,"@style.map_or(1,|@n| @n+2)");
  if(map)return expr([map.style])+" === None ? 1 : "+expr([map.style])+" + 2";
  const last=shape(t,"@list.last().map(|(@r,_)|@r.end).unwrap_or(0)");
  if(last)return "Number("+expr([last.list])+".last()?.r.end ?? 0)";
  if(t[0]==="if"){
    const a=shape(t,"if @v {1} else {0}");
    need(a,"scalar conditional");
    return "("+expr([a.v])+" ? 1 : 0)";
  }
  for(const op of ["..","||","&&","==","!=",">=","<=",">","<","+","-"]){
    const i=top(t,op);
    if(i===t.length)continue;
    const equal=(op===">"||op==="<")&&t[i+1]==="=";
    const a=expr(t.slice(0,i)),b=expr(t.slice(i+(equal?2:1)));
    if(op==="..")return "rng("+a+", "+b+")";
    const compare=op==="=="||op==="!=";
    const strict=compare;
    return a+" "+(strict||equal?op+"=":op)+" "+b;
  }
  if(first==="!"&&t.slice(-4).join("")===".is_empty()")return expr(t.slice(1,-4))+".length";
  if(first==="!")return "!"+expr(t.slice(1));
  if(first==="("&&groupEnd(t,0)===t.length){
    const elements=args(t.slice(1,-1));
    if(elements.length===1)return "("+elements[0]+")";
    return "["+elements.join(", ")+"]";
  }
  if(first==="format"&&t[1]==="!"&&t[2]==="("&&groupEnd(t,2)===t.length){
    const [head,...rest]=parts(t.slice(3,-1));
    const text=stringToken(head?.[0]??"");
    need(text!==undefined&&head.length===1,"format literal");
    return formatText(text,rest.map(expr),e.aliases);
  }
  if(t.at(-1)===")"&&t.includes("map")){
    const i=t.lastIndexOf("map");
    const call=t.slice(i+2,-1),literal=stringToken(call[4]??"");
    if(i>=2&&literal!==undefined&&shape([...call.slice(0,4),"label",...call.slice(5)],"|@span| (label.to_owned(),@span)")&&
       t[i-1]==="."&&t[i+1]==="("&&groupEnd(t,i+1)===t.length){
      const receiver=t.slice(0,i-1);
      need(receiver.slice(-4).join("")===".clone()","expected owned label span");
      return "labelled("+expr(receiver.slice(0,-4))+", "+JSON.stringify(literal)+")";
    }
  }
  if(first==="Some"&&t[1]==="("&&groupEnd(t,1)===t.length){
    const p=parts(t.slice(2,-1));need(p.length===1,"Some arity");return "Some("+expr(p[0])+")";
  }
  if(first==="None"&&t.length===1)return "None";
  if(first==="u16"&&t.join("")==="u16::MAX")return "0xffff";
  if(first==="Box"&&t.slice(1,4).join("")==="::new("&&groupEnd(t,3)===t.length)return expr(t.slice(4,-1));
  if(t.slice(-2).join(" ")==="as u16")return expr(t.slice(0,-2));
  if(first==="vec"&&t.join("")==="vec![]")return "[]";
  if(first==="rustc_lexer"&&t[1]==="::"&&["is_id_start","is_id_continue"].includes(t[2])&&t[3]==="("&&groupEnd(t,3)===t.length)
    return "rustc_lexer."+t[2]+"("+expr(t.slice(4,-1))+")";
  if(e.records.has(first)&&t[1]==="{"&&groupEnd(t,1)===t.length){
    const keys=[...e.records.get(first)!.keys()],fields=new Set(keys),ctor=e.classes.has(first),values=parts(t.slice(2,-1)).map(row=>{
      const id=typeName(row[0]);need(fields.delete(id)&&(row.length===1||row[1]===":"),"unknown record field "+id);
      const value=expr(row.length===1?row:row.slice(2));
      if(e.defaults.get(first)?.has(id))return "";
      if(ctor){
        need(id===keys[keys.length-fields.size-1],"record constructor order");
        return value;
      }
      return value===id?id:id+": "+value;
    }).filter(Boolean);
    need(!fields.size,"missing fields for "+first);
    const body=values.length<=3?"{"+values.join(", ")+"}":"{\n"+values.map(v=>"    "+v+",").join("\n")+"\n}";
    return ctor?"new "+first+"("+values.join(", ")+")":body;
  }
  const qualified=t[1]==="::",key=qualified?t[2]:first,pos=qualified?3:1;
  const variant=e.variants.get(key);
  if(variant&&(qualified?first===variant.type:variant.glob)){
    const {arity,numeric,type}=variant;
    let values:Row=[];
    if(arity){
      need(t[pos]==="("&&groupEnd(t,pos)===t.length,"variant call "+key);
      values=args(t.slice(pos+1,-1));
    }else need(t.length===pos,"unit variant "+key);
    need(arity===values.length,"variant arity "+key);
    if(numeric)return type+"."+key;
    if(variant.glob)return key+(arity?"("+values.join(", ")+")":"");
    if(e.classes.has(type))return type+"."+key+"("+values.join(", ")+")";
    return values.length?"["+JSON.stringify(key)+", "+values.join(", ")+"]":JSON.stringify(key);
  }
  if(qualified&&e.records.has(first)&&t.slice(2).join("")==="default()")return first+".default()";
  let value=e.aliases.get(first);
  if(!value){
    const literal=stringToken(first);
    if(literal!==undefined)value=JSON.stringify(literal);
    else if(first==="true"||first==="false"||/^\d+$/.test(first)||/^'(?:[^']|\\.)+'$/u.test(first))value=first;
    else throw SyntaxError("unresolved scalar "+t.slice(0,12).join(" "));
  }
  for(let i=1;i<t.length;){
    if(t[i]==="["){
      const end=groupEnd(t,i),range=t.slice(i+1,end-1),split=top(range,"..");
      need(split<range.length,"byte slice");
      value="slice("+value+", "+(split?expr(range.slice(0,split)):"0")+(split+1===range.length?"":", "+expr(range.slice(split+1)))+")";
      i=end;continue;
    }
    need(t[i]==="."&&identifierToken(t[i+1]),"scalar member "+t.slice(i).join(" "));
    const name=typeName(t[i+1]);i+=2;
    if(t[i]!=="("){value+="."+name;continue;}
    const end=groupEnd(t,i),input=t.slice(i+1,end-1);
    i=end;
    if(name==="len"&&!input.length)value="len("+value+")";
    else if(["to_string","to_owned","into"].includes(name)&&!input.length)continue;
    else if(name==="chars"&&!input.length)value="scalar_chars("+value+")";
    else if(name==="as_bytes"&&!input.length)value="TextEncoder.prototype.encode.call(new TextEncoder(), "+value+")";
    else if(name==="as_str"&&!input.length)value+=".as_str()";
    else if(name==="starts_with")value+=".startsWith("+expr(input)+")";
    else if(name==="cloned"&&!input.length)value="clone_char("+value+")";
    else if(name==="push"&&input[0]==="("&&groupEnd(input,0)===input.length)value+=".push("+args(input.slice(1,-1)).join(", ")+")";
    else if(name==="clone"&&!input.length)value="copy_range("+value+")";
    else if(name==="is_some"&&!input.length)value="("+value+" !== None)";
    else if(name==="is_empty"&&!input.length)value="(!"+value+".length)";
    else if(name==="is_whitespace"&&!input.length)value="/\\p{White_Space}/u.test("+value+")";
    else if(name==="to_digit"&&input.join("")==="10")value="to_digit("+value+")";
    else if(name==="escape_debug"&&!input.length)value="escape_debug("+value+")";
    else if(name==="then_some")value=value+" ? "+expr(input)+" : None";
    else if(name==="insert"&&input[0]==="0"&&input[1]===",")value+=".unshift("+args(input.slice(2)).join(", ")+")";
    else if(name==="get")value=value+".get("+expr(input)+") ?? None";
    else if(name==="push"||name==="is_identifier"||e.methods.has(name))value+="."+name+"("+args(input).join(", ")+")";
    else throw SyntaxError("unsupported scalar call "+name);
  }
  return value;
}

function byteTest(e:ScanEnv,t:Row){
  const end=groupEnd(t,1),args=t.slice(2,end-1),split=top(args,".."),rhs=t.slice(end);
  const head=scalar(e,t.slice(0,1));
  const byte=rhs.at(-2)??"";
  if(split===args.length){
    need(rhs.length===2&&rhs[0]==="=="&&/^b'[^']'$/.test(rhs[1]),"byte equality");
    return head+"["+scalar(e,args)+"] === "+rhs[1].charCodeAt(2);
  }
  need(/^b'[^']'$/.test(byte)&&shape([...rhs.slice(0,-2),"byte",")"],".iter().all(|&@c| @c == byte)"),"all bytes equal");
  const start=scalar(e,args.slice(0,split)),stop=split+1<args.length?scalar(e,args.slice(split+1)):head+".length";
  return "all_bytes("+head+", "+start+", "+stop+", "+byte.charCodeAt(2)+")";
}
