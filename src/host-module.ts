import {functionHeader,parameter,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {recordItems} from "./record-functions";
import type {RecordIndex} from "./record-index";
import type {Ref} from "./record-schema";
import {groupEnd} from "./rust";
import {HostTypes} from "./host-types";
import {HostCalls,checked,value,type Value} from "./host-calls";

function stop(row:Row,i:number,token:string){
  while(i<row.length&&row[i]!==token)i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
  return i;
}

function block(ctx:HostTypes,locals:Map<string,Value>,row:Row,result:Ref,tail=true):string{
  const out:Row=[],calls=new HostCalls(ctx,locals);
  // Rust allows a new binding to refer to the preceding binding of the
  // same name. Keep the old name available while evaluating the RHS.
  const fresh=(name:string)=>locals.has(name)?"$"+locals.get(name)!.code:name;
  let returned=false;
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){out.push(row[i++]);continue;}
    if(returned)throw SyntaxError("unreachable host expression");
    if(row[i]==="if"){
      const open=stop(row,i+1,"{"),end=groupEnd(row,open);
      const nested=new Map(locals),condition=row.slice(i+1,open).filter(t=>!t.startsWith("//"));
      out.push(...row.slice(i+1,open).filter(t=>t.startsWith("//")));
      let test:string,prefix="";
      if(condition[0]==="let"){
        const [,variant,l,binding,r,eq,...expr]=condition;
        if(l!=="("||r!==")"||eq!=="="||variant!=="Ok"&&variant!=="Some"||!ctx.scope.prelude(variant))
          throw SyntaxError("unsupported host pattern");
        const rhs=calls.expr(expr),ok=variant==="Ok",name=ctx.binding(binding);
        const input=checked(rhs,ok?"Env":"Option");
        const id=fresh(name);
        nested.set(name,value(ok?"String":rhs.type.args[0],id));
        prefix="let "+id+" = "+input+";\n";
        test=id+" !== "+(ok?"undefined":"null");
      }else test=checked(calls.expr(condition),"bool");
      const yes=block(ctx,nested,row.slice(open+1,end-1),result,false);
      const body="if ("+test+") {\n"+indent(yes)+"\n}";
      out.push(prefix?"{\n"+indent(prefix+body)+"\n}":body);
      i=end;
      if(row[i]===";")i++;
      continue;
    }
    const end=stop(row,i,";"),comments=row.slice(i,end).filter(t=>t.startsWith("//"));
    const part=row.slice(i,end).filter(t=>!t.startsWith("//"));
    out.push(...comments);
    if(part[0]==="let"){
      const mutable=part[1]==="mut",at=mutable?2:1,name=ctx.binding(part[at]);
      if(part[at+1]!=="="||end===row.length)
        throw SyntaxError("unsupported host variable "+name);
      const rhs=calls.expr(part.slice(at+2));
      if(rhs.type.name==="void"||rhs.type.name==="Command"&&!rhs.writable)
        throw SyntaxError("invalid host initializer");
      const id=fresh(name);
      locals.set(name,value(rhs.type,id,mutable));
      out.push("let "+id+" = "+rhs.code+";");
    }else{
      const explicit=part[0]==="return";
      if(explicit||tail&&end===row.length&&result.name!=="void"){
        const rhs=calls.expr(explicit?part.slice(1):part,result);
        out.push("return "+checked(rhs,result)+";");
        returned=true;
      }else{
        const rhs=calls.expr(part);
        if(end===row.length&&rhs.type.name!=="void")throw SyntaxError("non-unit tail expression");
        out.push(rhs.code+";");
      }
    }
    i=end+1;
  }
  if(tail&&!returned&&result.name!=="void")throw SyntaxError("missing host result");
  return out.join("\n");
}

function emit(parsed:NonNullable<ReturnType<typeof recordItems>>,index:RecordIndex){
  const ctx=new HostTypes(index.scope,parsed.uses);
  const functions=parsed.items.map(({row,start,vis,comments})=>{
    const header=functionHeader(row,start);
    if(!header||header.generics.length||header.predicates.length||row[header.body]!=="{")
      throw SyntaxError("unsupported host declaration");
    const name=ctx.binding(header.name),result=ctx.read(header.result);
    if(name==="main"||ctx.functions.has(name))throw SyntaxError("invalid host function");
    const params=header.params.map(row=>{
      const p=parameter(row);
      if(!p)throw SyntaxError("expected named host parameter");
      return {name:ctx.binding(p.name),type:ctx.read(p.type),mutable:p.type[1]==="mut"};
    });
    ctx.functions.set(name,{params,result});
    return {name,vis,comments,params,result,body:row.slice(header.body+1,-1)};
  });
  const output=functions.map(({name,vis,comments,params,result,body})=>{
    const locals=new Map<string,Value>();
    const inputs=params.map(p=>{
      if(locals.has(p.name))throw SyntaxError("duplicate host parameter");
      locals.set(p.name,value(p.type,p.name,p.mutable));
      return p.name+": "+ctx.type(p.type);
    });
    const suffix=result.name==="void"?"":": "+ctx.type(result);
    const head=(vis&&vis!=="self"?"export ":"")+"function "+name+"("+inputs.join(", ")+")"+suffix+" {";
    return [...comments,head,indent(block(ctx,locals,body,result)),"}"].join("\n");
  });
  if(!ctx.used)return;
  return [...parsed.header,ctx.render(),"",output.join("\n\n"),...parsed.footer,""].join("\n");
}

export function hostModule(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("std")||!tokens.includes("fn")||!tokens.includes("var")&&!tokens.includes("Command"))return;
  try{
    const parsed=recordItems(tokens);
    if(parsed)return emit(parsed,index());
  }catch(e){
    // An unsupported type or expression leaves the complete module to
    // the ordinary translator. No partial host output has been registered.
    if(!(e instanceof SyntaxError))throw e;
  }
}
