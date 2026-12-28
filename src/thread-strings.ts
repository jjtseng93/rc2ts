// Typed string tables local to a worker. Follow a thread_local! definition
// and the imports at its use site rather than trusting the receiver name.
import {groupEnd} from "./rust";
import {indent,stringToken} from "./record-code";
import {type RecordBinding,type RecordScope} from "./record-index";
import {ident,flowSpecifier,literal,staticTransform} from "./byte-scans";
import {MethodSyntax} from "./method-syntax";
import {ProjectionImports} from "./projection-imports";

function table(scope:RecordScope,key:string,imports:ProjectionImports){
  const {tokens,items}=scope.source();
  if(items.has(key)||!scope.prelude("thread_local"))throw SyntaxError("shadowed local table "+key);
  const rows=[];
  for(let i=0;i<tokens.length;){
    const t=tokens[i];
    if(t==="thread_local"&&tokens[i+1]==="!"&&tokens[i+2]==="{"&&
       (i===0||tokens[i-1]===";"||tokens[i-1]==="}")&&tokens[i+3]==="static"&&tokens[i+4]===key)
      rows.push(tokens.slice(i,groupEnd(tokens,i+2)));
    i=["(","{","["].includes(t)?groupEnd(tokens,i):i+1;
  }
  if(rows.length!==1)throw SyntaxError("missing or ambiguous thread-local "+key);
  const row=rows[0],c=new MethodSyntax(row);
  c.need("thread_local","!","{","static",key,":");
  const cell=ident(c);
  c.need("<");
  const map=ident(c);
  const text=["&","'","static","str"];
  c.need("<",...text,",",...text,">",">","=","{",cell,"::","new","(",map,"::","default","(",")",")","}",";","}");
  c.done();
  const cb=scope.find([cell]),mb=scope.find([map]);
  if(!cb||!mb||!/^(?:core|std)::cell::RefCell$/.test(cb.external??"")||
      !mb.hashMap&&!/^std::collections::(?:hash::map::)?HashMap$/.test(mb.external??""))
    throw SyntaxError("unverified map storage");
  imports.path([cell],cb,{spec:flowSpecifier,name:cb.name});
  imports.path([map],mb,{spec:flowSpecifier,name:mb.name});
  const init=imports.add("thread_local",flowSpecifier);
  const ty=map+"<str<'static'>, str<'static'>>";
  const ts="const "+key+" = "+init+"<"+cell+"<"+ty+">>(() => "+cell+".new("+map+".default()));";
  return {source:row.join(" "),ts};
}

type Use=(s:string)=>string;
function transform(c:MethodSyntax,ch:string,use:Use):string{
  if(!c.accept("if")){
    c.need("vec","!","[");
    const values=[];
    while(!c.accept("]")){
      if(c.accept(ch)){
        if(c.accept(".")){
          const op=ident(c);
          if(op!=="to_ascii_lowercase")throw SyntaxError("unsupported character operation");
          c.need("(",")");
          values.push(use("char")+"."+op+"("+ch+")");
        }else values.push(ch);
      }else values.push(literal(c.take()));
      if(!c.accept(",")){c.need("]");break;}
    }
    c.done();
    return "return ["+values.join(", ")+"];";
  }
  c.need(ch);
  let test;
  if(c.accept(".")){
    const op=ident(c);
    if(op!=="is_ascii_uppercase")throw SyntaxError("unsupported ASCII test");
    c.need("(",")");
    test=use("char")+"."+op+"("+ch+")";
  }else {
    const eq=c.accept("==");
    if(!eq)c.need("!=");
    test=ch+(eq?" === ":" !== ")+literal(c.take());
  }
  const branch=transform(new MethodSyntax(c.group("{")),ch,use);
  c.need("else");
  const yes="if ("+test+") {\n"+indent(branch)+"\n} else ";
  if(c.peek()==="if")return yes+transform(c,ch,use);
  const other=transform(new MethodSyntax(c.group("{")),ch,use);
  c.done();
  return yes+"{\n"+indent(other)+"\n}";
}

function miss(c:MethodSyntax,arg:string,e:string,use:Use){
  c.need("let");
  const local=ident(c);
  c.need(":","String","=",arg,".","chars","(",")",".","flat_map","(","|");
  const ch=ident(c);
  c.need("|");
  const body=transform(new MethodSyntax(c.group("{")),ch,use);
  c.need(")",".","collect","(",")",";","let");
  const result=ident(c);
  c.need("=","&","*","String","::","leak","(","format","!","(");
  const fmt=stringToken(c.take());
  if(fmt===undefined||!/^([^{}]*)\{\}([^{}]*)$/.test(fmt))throw SyntaxError("unsupported string format");
  c.need(",",local,")",")",";",e,".","insert","(",result,")",";",result);
  c.done();
  if(new Set([arg,e,local,result]).size!==4)throw SyntaxError("shadowed table binding");
  const value=use("String");
  return [
    "let "+local+": "+value+" = str("+arg+").chars().flat_map("+ch+" => {\n"+indent(body)+"\n}).collect();",
    "let "+result+" = "+value+".leak("+use("format")+"("+JSON.stringify(fmt)+", "+local+"));",
    e+".insert("+result+");","return "+result+";",
  ].join("\n");
}

export function threadString(b:RecordBinding,imports:ProjectionImports){
  const {arg,c,header,use,source}=staticTransform(b,imports);
  const scope=b.owner,key=ident(c);
  if(!["String","vec","format"].every(n=>scope.prelude(n)))throw SyntaxError("shadowed string prelude");
  const storage=table(scope,key,imports);
  c.need(".","with","(","|");
  const names=ident(c);
  c.need("|","match",names,".","borrow_mut","(",")",".","entry","(",arg,")","{");
  const entry=ident(c),eb=scope.find([entry]);
  if(!eb||!/^std::collections::(?:hash::map|hash_map)::Entry$/.test(eb.external??""))throw SyntaxError("unverified entry");
  imports.path([entry],eb,{spec:flowSpecifier,name:eb.name});
  c.need("::","Occupied","(");
  const e=ident(c);
  c.need(")","=>","*",e,".","get","(",")",",",entry,"::","Vacant","(",e,")","=>");
  if(new Set([key,arg,names,e]).size!==4)throw SyntaxError("shadowed map binding");
  const branch=miss(new MethodSyntax(c.group("{")),arg,e,use);
  c.accept(",");
  c.need("}",")");
  c.done();
  const lines=[
    "let "+e+" = "+names+".borrow_mut().entry("+arg+");",
    "switch ("+e+".tag) {",
    "    case "+entry+".Occupied: return "+e+".get();",
    "    case "+entry+".Vacant: {\n"+indent(indent(branch))+"\n    }",
    "}",
  ];
  const ts=header+" {\n    return "+key+".with("+names+" => {\n"+indent(indent(lines.join("\n")))+"\n    });\n}";
  return {key,storage,source,ts};
}
