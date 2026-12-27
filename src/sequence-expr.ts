import {literal} from "./byte-scans";
import {outside,parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

export const option="Option<usize>",candidate="Option<Symbol>",words="Vec<str>",symbols="Vec<Symbol>",slice="readonly Symbol[]";
export type Value={kind:string;code:string;mutable?:boolean};
export type Signature={args:Map<string,string>;result:string;public:boolean};
export type Env={helpers:Set<string>;functions:Map<string,Signature>;debug:boolean};
export type Locals=Map<string,Value>;
export function value(kind:string,code:string):Value{return {kind,code};}
export function ensure(x:unknown):asserts x{
  if(!x)throw SyntaxError("unsupported or unverified sequence operation");
}
export function requireType(v:Value,kind:string){
  ensure(v.kind===kind||kind===slice&&v.kind===symbols);
  return v.code;
}
export function local(vars:Locals,id:string,kind?:string){
  const v=vars.get(id);ensure(v&&(!kind||v.kind===kind));
  return v;
}
const reserved=new Set(["str","usize","bool","Symbol","Vec","cmp","mem","chars","vec","range","Option","Some","None","then_some",
  "debug_assert","unwrapOption","Bun","Buffer","Math","eval","arguments","String","assert_eq","assert_ne","char"]);
export function variable(id:string){
  ensure(typeName(id)===id&&!reserved.has(id));
  return id;
}
export function bind(vars:Locals,id:string,kind:string,mutable=false){
  ensure(!vars.has(id));
  const code=variable(id);
  vars.set(id,{kind,code,mutable});return code;
}

const levels=[["||"],["&&"],["==","!=",">","<",">=","<="],["+","-"],["*","/"]];
export function opAt(row:Row){
  for(const level of levels){
    let found=-1;
    for(let i=0;i<row.length;i++){
      if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
      if(i>0&&level.includes(row[i]))found=i;
    }
    if(found>0)return found;
  }
  return -1;
}
export function read(env:Env,vars:Locals,row:Row):Value{
  const [id,next]=row,n=row.length;
  ensure(n);
  const expr=(r:Row)=>read(env,vars,r);
  const use=(k:string)=>{env.helpers.add(k);return k;};
  if(n===1){
    if(vars.has(id))return local(vars,id);
    if(["true","false"].includes(id))return value("bool",id);
    if(/^(?:0|[1-9]\d*)$/.test(id)&&Number.isSafeInteger(Number(id)))return value("usize",id);
    const s=stringToken(id);
    if(s!==undefined)return value("str",JSON.stringify(s));
    if(id==="None")return value("None",use("None"));
  }
  if(id==="if"){
    const start=outside(row,"{"),end=groupEnd(row,start);
    ensure(row[end]==="else");
    const test=requireType(expr(row.slice(1,start)),"bool"),yes=expr(row.slice(start+1,end-1));
    const tail=row.slice(end+1);
    if(tail[0]!=="if")ensure(tail[0]==="{"&&groupEnd(tail,0)===tail.length);
    const no=expr(tail[0]==="if"?tail:tail.slice(1,-1));
    return value(yes.kind,test+" ? "+yes.code+" : "+requireType(no,yes.kind));
  }
  if(id==="vec"&&next==="!"&&row[2]==="["&&groupEnd(row,2)===n){
    if(n===4)return value(symbols,"[]");
    const split=outside(row,";",3);
    return value("row",use("vec")+"("+requireType(expr(row.slice(3,split)),"usize")+", "+
      requireType(expr(row.slice(split+1,-1)),"usize")+")");
  }
  const collected=shape(row,"&@s.chars().collect::<Vec<_>>()[..]");
  if(collected)return value("scalars",use("chars")+"("+local(vars,collected.s,"str").code+")");
  if(id==="("){
    const end=groupEnd(row,0);
    if(shape(row.slice(end),".collect::<Vec<_>>()")){
      ensure(row.slice(1,4).join("")==="0..=");
      return value("row",use("range")+"("+requireType(expr(row.slice(4,end-1)),"usize")+")");
    }
    if(end===n){
      const v=expr(row.slice(1,-1));return value(v.kind,"("+v.code+")");
    }
  }
  const split=shape(row.slice(0,4),"@s.split(");
  if(split&&n===10&&row.slice(5).join("")===").collect()")
    return value(words,local(vars,split.s,"str").code+".split("+literal(row[4])+")");
  const pos=opAt(row);
  if(pos>0){
    const extra=(row[pos]==="<"||row[pos]===">")&&row[pos+1]==="=";
    const left=expr(row.slice(0,pos)),right=expr(row.slice(pos+1+Number(extra))),op=row[pos]+(extra?"=":"");
    if(["&&","||"].includes(op))return value("bool",requireType(left,"bool")+" "+op+" "+requireType(right,"bool"));
    if(op==="=="||op==="!="){
      ensure(["char","str","usize","bool",words].includes(left.kind));
      const rhs=requireType(right,left.kind);
      return value("bool",left.kind===words?(op==="!="?"!":"")+"Bun.deepEquals("+left.code+", "+rhs+", true)":
        left.code+" "+op+"= "+rhs);
    }
    const code=requireType(left,"usize")+" "+op+" "+requireType(right,"usize");
    return value(["<",">","<=",">="].includes(op)?"bool":"usize",op==="/"?"Math.floor("+code+")":code);
  }
  if(id==="!")return value("bool","!"+requireType(expr(row.slice(1)),"bool"));
  if(id==="usize"&&row.join("")==="usize::MAX")return value("usize",use("usize")+".MAX");
  if(id==="&"&&n===2&&vars.get(next)?.kind===symbols)return value(slice,local(vars,next).code);
  if(id==="*"&&n===2)return value("Symbol",local(vars,next,"Symbol").code);
  if(next==="["&&groupEnd(row,1)===n){
    const base=local(vars,id),index=requireType(expr(row.slice(2,-1)),"usize");
    if(base.kind==="scalars")return value("char",base.code+".at("+index+")");
    return value("usize",requireType(base,"row")+"["+index+"]");
  }
  let dot=-1;
  for(let i=0;i<n;i++){
    if(["(","{","["].includes(row[i]))i=groupEnd(row,i)-1;
    else if(row[i]===".")dot=i;
  }
  if(dot>0&&row[dot+2]==="("&&groupEnd(row,dot+2)===n){
    const method=row[dot+1],args=row.slice(dot+3,-1),src=row.slice(0,dot);
    if(method==="unwrap_or_else"){
      ensure(args[0]==="||");
      return value("usize",requireType(expr(src),option)+" ?? "+requireType(expr(args.slice(1)),"usize"));
    }
    const base=expr(src),s=base.code;
    if(["abs_diff","div_ceil"].includes(method))return value("usize",use("usize")+"."+method+"("+
      requireType(base,"usize")+", "+requireType(expr(args),"usize")+")");
    if(method==="then_some")return value(option,use("then_some")+"("+requireType(base,"bool")+", "+requireType(expr(args),"usize")+")");
    ensure(!args.length);
    if(method==="as_str")return value("str",requireType(base,"Symbol"));
    if(method==="chars")return value("chars",use("chars")+"("+requireType(base,"str")+")");
    if(method==="count")return value("usize",requireType(base,"chars")+".len()");
    if(method==="len"){
      if(base.kind==="str")return value("usize","Number(Buffer.byteLength("+s+"))");
      if(base.kind===symbols)return value("usize",s+".length");
      return value("usize",requireType(base,"scalars")+".len()");
    }
    if(method==="is_some")return value("bool",requireType(base,candidate)+" !== "+use("None"));
    if(method==="unwrap")return value("usize",use("unwrapOption")+"("+requireType(base,option)+")");
    if(method==="to_uppercase")return value("str",requireType(base,"str")+".toUpperCase()");
  }
  if(id==="cmp"&&next==="::"&&["min","max"].includes(row[2])&&row[3]==="("&&groupEnd(row,3)===n){
    const args=parts(row.slice(4,-1),true);ensure(args.length===2);
    return value("usize",use("cmp")+"."+row[2]+"("+args.map(a=>requireType(expr(a),"usize")).join(", ")+")");
  }
  if(next==="("&&groupEnd(row,1)===n){
    const args=parts(row.slice(2,-1),true).map(expr);
    if(id==="Some"){
      ensure(args.length===1&&["usize","Symbol"].includes(args[0].kind));
      return value("Option<"+args[0].kind+">",use("Some")+"("+args[0].code+")");
    }
    const fn=env.functions.get(id);
    ensure(fn&&!vars.has(id)&&args.length===fn.args.size);
    const params=[...fn.args.values()];
    const list=args.map((v,i)=>v.kind==="None"&&[option,candidate].includes(params[i])?v.code:requireType(v,params[i]));
    return value(fn.result,id+"("+list.join(", ")+")");
  }
  throw SyntaxError("unknown sequence expression "+row.slice(0,10).join(" "));
}
