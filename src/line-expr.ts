import {literal} from "./byte-scans";
import {outside,parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {ensure,local,opAt,requireType,value,variable,type Locals,type Signature,type Value} from "./sequence-expr";

export type LineEnv={imports:Set<string>;fn:Map<string,Signature>;enums:Map<string,Set<string>>};
export const pair="Option<[usize, usize]>",optional="Option<string>";
export function name(id:string){
  ensure(!["Line","Lines","BytePos"].includes(id));
  return variable(id);
}
export function lineExpression(env:LineEnv,vars:Locals,row:Row):Value{
  const [id,next]=row,n=row.length;ensure(n);
  const expr=(r:Row)=>lineExpression(env,vars,r);
  const take=(r:Row,k:string)=>requireType(expr(r),k);
  const use=(s:string)=>{env.imports.add(s);return s;};
  if(n===1){
    if(vars.has(id))return local(vars,id);
    if(id==="true"||id==="false")return value("bool",id);
    if(/^(0|[1-9]\d*)$/.test(id)&&Number.isSafeInteger(Number(id)))return value("usize",id);
    if(id==="None")return value("None",use(id));
    if(id.startsWith("'"))return value("char",literal(id));
    const s=stringToken(id);if(s!==undefined)return value("str",JSON.stringify(s));
  }
  if(id==="if"){
    const start=outside(row,"{"),end=groupEnd(row,start);
    ensure(row[end]==="else"&&row[end+1]==="{"&&groupEnd(row,end+1)===n);
    const yes=expr(row.slice(start+1,end-1)),no=expr(row.slice(end+2,-1));
    ensure(yes.kind===no.kind||yes.kind===pair&&no.kind==="None");
    return value(yes.kind,take(row.slice(1,start),"bool")+" ? "+yes.code+" : "+no.code);
  }
  if(next==="::"&&n===3){
    if(id==="usize"&&row[2]==="MAX")return value(id,use(id)+".MAX");
    ensure(env.enums.get(id)?.has(row[2])&&!vars.has(id));
    return value(id,id+"."+row[2]);
  }
  if(shape(row,"@s.lines().collect::<Vec<&str>>()"))
    return value("Lines",local(vars,id,"Line").code+".lines().collect()");
  if(id==="("&&groupEnd(row,0)===n){
    const v=expr(row.slice(1,-1));return value(v.kind,"("+v.code+")");
  }
  const pos=opAt(row);
  if(pos>0){
    const op=row[pos]+(["<",">"].includes(row[pos])&&row[pos+1]==="="?"=":"");
    const left=expr(row.slice(0,pos)),right=row.slice(pos+1+Number(op!==row[pos]));
    const logic=["&&","||"].includes(op),equal=["==","!="].includes(op);
    if(equal)ensure(["str","bool","char","usize"].includes(left.kind)||env.enums.has(left.kind));
    else ensure(left.kind===(logic?"bool":"usize")&&op!=="/");
    return value(["+","-","*"].includes(op)?"usize":"bool",left.code+" "+op+" "+take(right,left.kind));
  }
  if(id==="!")return value("bool","!"+take(row.slice(1),"bool"));
  if(id==="*"&&n===2)return value("str",local(vars,next,"Line").code+".text");
  if(id==="&"){
    const v=local(vars,next);
    if(n===2)return v;
    ensure(row[2]==="["&&row[4]===".."&&n===6&&row[5]==="]"&&v.kind==="Line");
    return value("str",v.code+".slice("+take([row[3]],"usize")+").text");
  }
  if(next==="["&&groupEnd(row,1)===n)return value("Line",local(vars,id,"Lines").code+".at("+take(row.slice(2,-1),"usize")+")");
  if(next==="::"&&row[2]==="intern"&&id==="Symbol"&&row[3]==="("&&groupEnd(row,3)===n){
    const start=row[4]==="&"?5:4;
    return value("Symbol",use("Symbol")+".intern("+take(row.slice(start,-1),"str")+")");
  }
  if(next==="("&&groupEnd(row,1)===n){
    const args=row.slice(2,-1);
    if(id==="Some"&&args[0]==="("&&groupEnd(args,0)===args.length){
      const v=parts(args.slice(1,-1),true);ensure(v.length===2);
      return value(pair,use("Some")+"<[usize, usize]>(["+v.map(r=>take(r,"usize")).join(", ")+"])");
    }
    const fn=env.fn.get(id);ensure(fn&&!vars.has(id));
    const types=[...fn.args.values()],actual=parts(args,true);ensure(types.length===actual.length);
    return value(fn.result,id+"("+actual.map((a,i)=>take(a,types[i])).join(", ")+")");
  }
  if(shape(row,"@s.first()?[..@end].to_string()")){
    const lines=local(vars,id,"Lines").code,limit=local(vars,row[8],"usize").code;
    return value("first",lines+".len() ? "+use("Some")+"("+lines+".at(0).slice(0, "+limit+").to_string()) : "+use("None"));
  }
  let dot=-1;
  for(let i=0;i<n;i++){
    if(["(","{","["].includes(row[i]))i=groupEnd(row,i)-1;
    else if(row[i]===".")dot=i;
  }
  ensure(dot>0&&row[dot+2]==="("&&groupEnd(row,dot+2)===n);
  const base=expr(row.slice(0,dot)),method=row[dot+1],args=row.slice(dot+3,-1),s=base.code;
  const send=(k:string,text="")=>value(k,s+"."+method+"("+text+")");
  if(method==="contains"||method==="starts_with"){
    const arg=expr(args);ensure(["str","char"].includes(arg.kind));
    if(base.kind==="Line")return send("bool",arg.code);
    return value("bool",requireType(base,"str")+(method==="contains"?".includes(":".startsWith(")+arg.code+")");
  }
  if(base.kind==="Line"&&method==="strip_prefix")return send(optional,take(args,"str"));
  if(base.kind==="Lines"&&method==="join")return send("str",take(args,"str"));
  if(base.kind==="firstLine"&&(method==="is_some_and"||method==="map")){
    const nested=new Map(vars),id=name(args[1]);
    ensure(!nested.has(id)&&args[0]==="|"&&args[2]==="|");
    nested.set(id,value("Line",id));
    const op=lineExpression(env,nested,args.slice(3));
    ensure(op.kind===(method==="map"?"usize":"bool"));
    return send(method==="map"?"firstIndex":"bool",id+" => "+op.code);
  }
  if(base.kind==="firstIndex"&&method==="unwrap_or")return send("usize",take(args,"usize"));
  if(base.kind==="chars"&&method==="all"){
    ensure(args.length===6&&args[0]==="|"&&name(args[1])===args[3]&&args[2]==="|"&&args[4]==="==");
    return send("bool",literal(args[5]));
  }
  ensure(!args.length);
  if(method==="len"&&(base.kind==="Lines"||base.kind==="Line"))return send("usize");
  if(method==="first"&&base.kind==="Lines")return send("firstLine");
  if(method==="as_str"&&base.kind==="Symbol")return value("Line","new "+use("Line")+"("+s+")");
  if(base.kind==="Line"){
    if(method==="is_empty")return send("bool");
    if(method==="chars")return send("chars");
    if(method==="trim"||method==="trim_start")return send("Line");
  }
  throw SyntaxError("unsupported line method "+base.kind+"."+method);
}
