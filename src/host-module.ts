import {functionHeader,parameter,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {recordItems} from "./record-functions";
import {attributes,type RecordIndex} from "./record-index";
import {pathAt} from "./record-fields";
import {sameType,type Ref} from "./record-schema";
import {cfgMatches,groupEnd} from "./rust";
import {HostTypes} from "./host-types";
import {HostCalls,checked,value,type Value} from "./host-calls";

function stop(row:Row,i:number,token:string){
  while(i<row.length&&row[i]!==token)i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
  return i;
}

type Block={code:string;type?:Ref};

function branch(ctx:HostTypes,locals:Map<string,Value>,row:Row,result:Ref,expression:boolean):Block{
  if(expression&&row.includes("return"))throw SyntaxError("nonlocal return in a conditional expression");
  const open=stop(row,1,"{"),end=groupEnd(row,open),calls=new HostCalls(ctx,locals);
  const nested=new Map(locals),condition=row.slice(1,open);
  let test:string,prefix="";
  if(condition[0]==="let"){
    const [,variant,l,binding,r,eq,...expr]=condition;
    if(l!=="("||r!==")"||eq!=="="||variant!=="Ok"&&variant!=="Some"||!ctx.scope.prelude(variant))
      throw SyntaxError("unsupported host pattern");
    const rhs=calls.expr(expr),ok=variant==="Ok",name=ctx.binding(binding);
    const input=checked(rhs,ok?"Env":"Option");
    const id=locals.has(name)?"$"+locals.get(name)!.code:name;
    nested.set(name,value(ok?"String":rhs.type.args[0],id));
    prefix="let "+id+" = "+input+";\n";
    test=id+" !== "+(ok?"undefined":"null");
  }else test=checked(calls.expr(condition),"bool");
  const mode=expression?"infer":"unit";
  const yes=block(ctx,nested,row.slice(open+1,end-1),result,mode);
  let body="if ("+test+") {\n"+indent(yes.code)+"\n}";
  if(end!==row.length){
    if(row[end]!=="else"||row[end+1]!=="{"||groupEnd(row,end+1)!==row.length)throw SyntaxError("unexpected branch");
    const no=block(ctx,new Map(locals),row.slice(end+2,-1),result,mode);
    if(expression&&(!yes.type||!no.type||!sameType(yes.type,no.type)))throw SyntaxError("incompatible branches");
    body+=" else {\n"+indent(no.code)+"\n}";
  }else if(expression)throw SyntaxError("missing else expression");
  if(expression)return {code:"(() => {\n"+indent(prefix+body)+"\n})()",type:yes.type};
  return {code:prefix?"{\n"+indent(prefix+body)+"\n}":body};
}

function block(ctx:HostTypes,locals:Map<string,Value>,row:Row,result:Ref,mode:"function"|"infer"|"unit"="function"):Block{
  const out:(string|(()=>string))[]=[],calls=new HostCalls(ctx,locals);
  // Rust allows a new binding to refer to the preceding binding of the
  // same name. Keep the old name available while evaluating the RHS.
  const fresh=(name:string)=>locals.has(name)?"$"+locals.get(name)!.code:name;
  let returned=false,type:Ref|undefined;
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){out.push(row[i++]);continue;}
    if(returned)throw SyntaxError("unreachable host expression");
    // configure() leaves attributes on ordinary expression statements.
    // Resolve a complete path call before applying its target predicate.
    if(row[i]==="#"){
      const {attrs,end}=attributes(row,i),path=pathAt(row,end);
      if(!attrs.length||row[path.end]!=="("||row[groupEnd(row,path.end)]!==";")
        throw SyntaxError("unsupported host statement attribute");
      let enabled=true;
      for(const a of attrs){
        if(a[0]!=="cfg"||a[1]!=="("||groupEnd(a,1)!==a.length)throw SyntaxError("expected cfg");
        if(!cfgMatches(a.slice(2,-1),ctx.cfg))enabled=false;
      }
      i=enabled?end:groupEnd(row,path.end)+1;
      continue;
    }
    if(row[i]==="if"){
      const open=stop(row,i+1,"{");
      let end=groupEnd(row,open);
      if(row[end]==="else")end=groupEnd(row,end+1);
      const part=row.slice(i,end).filter((t,j)=>j>open-i||!t.startsWith("//"));
      out.push(...row.slice(i+1,open).filter(t=>t.startsWith("//")));
      out.push(branch(ctx,locals,part,result,false).code);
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
      const expr=part.slice(at+2);
      const rhs=expr[0]==="if"?branch(ctx,locals,expr,result,true):calls.expr(expr);
      if(!rhs.type||rhs.type.name==="void"||rhs.type.name==="Command"&&!("writable" in rhs&&rhs.writable))
        throw SyntaxError("invalid host initializer");
      const id=fresh(name),ty=rhs.type;
      locals.set(name,value(ty,id,mutable));
      if(ty.name==="Vec"&&ty.args[0].name==="_"){
        out.push(()=>{
          if(!["str","String","OsString","PathBuf","Path","bool"].includes(ty.args[0].name))throw SyntaxError("unknown vector element");
          return "let "+id+": "+ctx.type(ty)+" = "+rhs.code+";";
        });
      }else out.push("let "+id+" = "+rhs.code+";");
    }else if(part.length>=3&&part[1]==="="){
      const lhs=locals.get(part[0]);
      if(!lhs?.writable)throw SyntaxError("immutable host assignment");
      out.push(lhs.code+" = "+checked(calls.expr(part.slice(2),lhs.type),lhs.type)+";");
    }else{
      const explicit=part[0]==="return",tail=end===row.length;
      if(explicit||mode==="function"&&tail&&result.name!=="void"){
        if(mode==="infer")throw SyntaxError("nonlocal return in branch");
        const rhs=calls.expr(explicit?part.slice(1):part,result);
        out.push("return "+checked(rhs,result)+";");
        returned=true;
      }else{
        const rhs=calls.expr(part);
        if(tail&&mode==="infer"){type=rhs.type;out.push("return "+rhs.code+";");}
        else{
          if(tail&&!["void","never"].includes(rhs.type.name))throw SyntaxError("non-unit tail expression");
          out.push(rhs.code+";");
        }
      }
    }
    i=end+1;
  }
  if(mode==="function"&&!returned&&result.name!=="void"||mode==="infer"&&!type)throw SyntaxError("missing host result");
  return {code:out.map(line=>typeof line==="string"?line:line()).join("\n"),type};
}

function emit(parsed:NonNullable<ReturnType<typeof recordItems>>,index:RecordIndex,cfg?:ReadonlySet<string>,entry=false){
  const ctx=new HostTypes(index.scope,parsed.uses,index.env,cfg);
  const functions=parsed.items.map(({row,start,vis,comments})=>{
    const header=functionHeader(row,start);
    if(!header||header.generics.length||header.predicates.length||row[header.body]!=="{")
      throw SyntaxError("unsupported host declaration");
    const name=ctx.binding(header.name),result=ctx.read(header.result);
    if(name==="main"&&(!entry||header.params.length||result.name!=="void")||ctx.functions.has(name))throw SyntaxError("invalid host function");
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
    return [...comments,head,indent(block(ctx,locals,body,result).code),"}"].join("\n");
  });
  if(!ctx.used||entry&&!ctx.functions.has("main"))return;
  if(entry)output.push("main();");
  return [...parsed.header,ctx.render(),"",output.join("\n\n"),...parsed.footer,""].join("\n");
}

export function hostModule(tokens:Row,index:()=>RecordIndex,cfg?:ReadonlySet<string>,entry=false){
  if(!tokens.includes("std")||!tokens.includes("fn")||!tokens.includes("var")&&!tokens.includes("Command"))return;
  try{
    const parsed=recordItems(tokens);
    if(parsed)return emit(parsed,index(),cfg,entry);
  }catch(e){
    // An unsupported type or expression leaves the complete module to
    // the ordinary translator. No partial host output has been registered.
    if(!(e instanceof SyntaxError))throw e;
  }
}
