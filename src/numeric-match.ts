// Resolve the discriminants and field paths against the same schema used
// by the record constructors. Every arm must return the same integer tuple.
import {outside,parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {memberName,pathAt,typeName} from "./record-fields";
import {indent,stringToken,type Local} from "./record-code";
import {recordInitializer} from "./record-syntax";
import {matchRows} from "./record-repetitions";
import {derives,ref,sameType,underlying,type Ref} from "./record-schema";
import {decimalLiteral,type Numbers} from "./numeric-parse";
import type {Method} from "./receiver-types";
import type {RecordFunctions} from "./record-functions";

function place(code:RecordFunctions,row:Row){
  if(!row.length||row.length%2!==1)throw SyntaxError("invalid input path");
  return code.place(row);
}

function guard(code:RecordFunctions,row:Row){
  const not=row[0]==="!",end=row.length-5;
  if(row.slice(end,end+3).join("")!==".starts_with("||row.at(-1)!==")")throw SyntaxError("expected starts_with");
  const value=place(code,row.slice(Number(not),end)),prefix=stringToken(row.at(-2)!);
  const t=underlying(value.type);
  if(prefix===undefined||!sameType(t,ref("str"))&&!sameType(t,ref("Cow",[ref("str")])))
    throw SyntaxError("expected a string prefix test");
  return (not?"!":"")+value.code+".startsWith("+JSON.stringify(prefix)+")";
}

function condition(code:RecordFunctions,arg:Local,row:Row){
  if(row.length===1&&row[0]==="_")return;
  const {path,end}=pathAt(row),def=underlying(arg.type).def,variant=def?.choices?.get(path.at(-1)!);
  if(!def||!variant||path.length<2||end!==row.length||variant.fields||variant.tuple||
     code.binding(path.slice(0,-1))!==def)throw SyntaxError("wrong enum in tuple pattern");
  const v=code.expr(row,arg.type);
  if(!sameType(v.type,arg.type))throw SyntaxError("invalid tuple variant");
  return arg.code+" === "+v.code;
}

function neverValue(record:Numbers,code:RecordFunctions,arg:Local,id:string,row:Row){
  const def=underlying(arg.type).def;
  if(!def?.choices||!derives(def,"Debug")||row[0]!=="unreachable"||row[1]!=="!"||row[2]!=="("||
     groupEnd(row,2)!==row.length||!record.scope.prelude("unreachable"))
    throw SyntaxError("expected unreachable! with a Debug value");
  const args=parts(row.slice(3,-1),true);
  const text=args[0]?.length===1?stringToken(args[0][0]):undefined;
  if(text===undefined||args.length!==2||args[1].length!==1||args[1][0]!==id||!/^([^{}]*)\{:\?\}$/.test(text))
    throw SyntaxError("invalid fallback message");
  for(const c of def.choices.values()){
    if(c.fields||c.tuple&&(c.args.length!==1||!sameType(underlying(c.args[0]),ref("Cow",[ref("str")]))))
      throw SyntaxError("unsupported Debug variant");
  }
  record.host.add("debug");
  const desc="debug("+code.name(def)+", "+arg.code+")";
  return code.use("unreachable",true)+"("+JSON.stringify(text.slice(0,-4))+" + "+desc+")";
}

function constructor(r:Numbers,row:Row,known:Map<string,string>){
  if(![r.name,"Self"].includes(row[0])||row[1]!=="{"||groupEnd(row,1)!==row.length)
    throw SyntaxError("expected integer record result");
  const init=recordInitializer(row.slice(2,-1),r.fields.keys());
  if(init.base)throw SyntaxError("unsupported update base");
  const values=new Map<string,string>();
  for(const {key,value} of init.fields){
    const type=r.fields.get(key)!;
    if(value.length===1&&known.has(value[0])){
      const t=known.get(value[0]);
      if(t&&t!==type)throw SyntaxError("conflicting integer field "+key);
      known.set(value[0],type);
      values.set(key,value[0]);
    }else values.set(key,decimalLiteral(value,type));
  }
  return "new "+r.name+"("+[...r.fields.keys()].map(k=>values.get(k)).join(", ")+")";
}

export function numericMethod(r:Numbers,m:Method,code:RecordFunctions,all:Map<string,Method>){
  const {scope,name,fields}=r,body=m.body!;
  if(m.receiver||m.result.join("")!=="Self")throw SyntaxError("invalid numeric result");
  const known=new Map<string,string>(),borrowed=new Map<string,Ref>();
  code.locals.clear();
  const params=m.params.map(p=>{
    const id=typeName(p.name);
    if(code.locals.has(id)||id===name)throw SyntaxError("conflicting parameter "+id);
    const shared=p.type[0]==="&",t=code.schema.type(scope,p.type.slice(Number(shared)));
    if(shared&&t.def&&(t.def.choices||t.def.fields))borrowed.set(id,t);
    else if(!shared&&!t.def&&/^u(8|16|32)$/.test(t.name)&&scope.primitive(t.name))known.set(id,t.name);
    else throw SyntaxError("unexpected constructor argument");
    code.locals.set(id,{code:id,type:t,shared});
    return id+": "+code.type(t);
  });
  const start="static "+memberName(m.name)+"("+params.join(", ")+"): "+name+" {";
  if(body[0]!=="let")return start+"\n    return "+constructor(r,body,known)+";\n}";
  if(body[1]!=="(")throw SyntaxError("expected tuple pattern");
  const close=groupEnd(body,1),stop=outside(body,";",close);
  if(body[close]!=="="||stop===body.length)throw SyntaxError("expected match initializer");
  const vars=parts(body.slice(2,close-1)).map(row=>{
    if(row.length!==1)throw SyntaxError("expected tuple identifier");
    const id=typeName(row[0]);
    if(known.has(id)||borrowed.has(id)||id===name)throw SyntaxError("shadowed tuple binding");
    known.set(id,"");
    return id;
  });
  const result=constructor(r,body.slice(stop+1),known);
  if(vars.some(id=>!known.get(id)))throw SyntaxError("unconstrained tuple element");
  const expr=body.slice(close+1,stop),open=outside(expr,"{"),arms=matchRows(expr,open);
  if(!arms?.length)throw SyntaxError("expected a value-producing match");
  const tuple=expr[1]==="("&&groupEnd(expr,1)===open;
  const inputs=(tuple?parts(expr.slice(2,open-1)):[expr.slice(1,open)]).map(path=>{
    const deref=path[0]==="&",v=place(code,path.slice(Number(deref)));
    if(!deref&&!v.shared||!underlying(v.type).def?.choices)throw SyntaxError("expected borrowed enum");
    return v;
  });
  const seen=new Set<string>(),lines:Row=[];
  // Read each component once, in source order. This is important for
  // method receivers with Deref and for guards that inspect other fields.
  if(tuple){
    const ids=inputs.map(a=>a.code.split(".").at(-1)!);
    if(new Set(ids).size!==ids.length||ids.some(id=>code.locals.has(id)||known.has(id)))
      throw SyntaxError("conflicting match inputs");
    lines.push("let ["+ids.join(", ")+"] = ["+inputs.map(a=>a.code).join(", ")+"];");
    inputs.forEach((a,i)=>inputs[i]={...a,code:ids[i]});
  }
  const clauses:Row=[];
  let early:string|undefined;
  let fallback=false;
  for(const {pattern,expr:arm} of arms){
    if(fallback)throw SyntaxError("unreachable tuple pattern");
    const split=outside(pattern,"if"),p=pattern.slice(0,split);
    const pieces=p[0]==="("&&groupEnd(p,0)===p.length?parts(p.slice(1,-1)):[p];
    const tests:Row=[];
    if(p.length===1&&split===pattern.length&&p[0]==="_")fallback=true;
    else if(!tuple&&p.length===1&&split===pattern.length&&arm[0]==="unreachable"){
      const fail=neverValue(r,code,inputs[0],typeName(p[0]),arm);
      clauses.push(fail);
      fallback=true;continue;
    }else{
      if(pieces.length!==inputs.length)throw SyntaxError("wrong pattern arity");
      for(const [i,path] of pieces.entries()){
        const test=condition(code,inputs[i],path);
        if(test)tests.push(test);
      }
      const key=tests.join(" && ");
      if(seen.has(key))throw SyntaxError("duplicate pattern");
      if(split<pattern.length)tests.push(guard(code,pattern.slice(split+1)));
      else seen.add(key);
      if(!tests.length)throw SyntaxError("expected a discriminating pattern");
    }
    if(!clauses.length&&fallback)throw SyntaxError("missing concrete pattern");
    const branch=tests.length?tests.join(" && ")+" ? ":"";
    if(arm[0]==="return"){
      const call=arm.slice(1);
      const method=all.get(call[2]);
      if(call[0]!=="Self"||call[1]!=="::"||call[3]!=="("||groupEnd(call,3)!==call.length||
         !method||method.receiver||method.params.length!==1||method.result.join("")!=="Self"||
         method.params[0].type[0]!=="&"||call[4]!=="&")throw SyntaxError("invalid fallback method");
      const v=place(code,call.slice(5,-1));
      if(!sameType(v.type,code.schema.type(scope,method.params[0].type.slice(1))))throw SyntaxError("wrong fallback type");
      if(!fallback||early)throw SyntaxError("unexpected early return");
      early=name+"."+call[2]+"("+v.code+")";
      clauses.push("null");
      continue;
    }
    if(arm[0]!=="("||groupEnd(arm,0)!==arm.length)throw SyntaxError("expected tuple value");
    const values=parts(arm.slice(1,-1));
    if(values.length!==vars.length)throw SyntaxError("wrong value arity");
    const numbers=values.map((value,i)=>decimalLiteral(value,known.get(vars[i])!));
    clauses.push(branch+"["+numbers.join(", ")+"]");
  }
  if(!fallback)throw SyntaxError("unverified match coverage");
  const pair="["+vars.join(", ")+"]";
  lines.push("let "+(early?"$parts":pair)+" =\n"+indent(clauses.join(" :\n")+";"));
  if(early)lines.push("if (!$parts) return "+early+";","let "+pair+" = $parts;");
  lines.push("return "+result+";");
  return start+"\n"+indent(lines.join("\n"))+"\n}";
}
