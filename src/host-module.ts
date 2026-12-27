import {functionHeader,parameter,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {recordItems} from "./record-functions";
import {attributes,type RecordIndex} from "./record-index";
import {pathAt} from "./record-fields";
import {ref,sameType,type Ref} from "./record-schema";
import {cfgMatches,groupEnd} from "./rust";
import {includedFunctions,type Includes,type Emitted} from "./host-include";
import {HostTypes} from "./host-types";
import {CallerSites,type HostSource} from "./host-location";
import {hostRecords} from "./host-records";
import {HostCalls,checked,value,type Value} from "./host-calls";

function stop(row:Row,i:number,token:string){
  while(i<row.length&&row[i]!==token)i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
  return i;
}

type Block={code:string;type?:Ref};

function branch(ctx:HostTypes,locals:Map<string,Value>,row:Row,result:Ref,expression:boolean,yields?:Ref,tail=false):Block{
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
  const mode=tail?"function":expression?"infer":"unit";
  const yes=block(ctx,nested,row.slice(open+1,end-1),result,mode,yields);
  let body="if ("+test+") {\n"+indent(yes.code)+"\n}";
  if(end!==row.length){
    if(row[end]!=="else"||row[end+1]!=="{"||groupEnd(row,end+1)!==row.length)throw SyntaxError("unexpected branch");
    const no=block(ctx,new Map(locals),row.slice(end+2,-1),result,mode,yields);
    if(expression&&(!yes.type||!no.type||!sameType(yes.type,no.type)))throw SyntaxError("incompatible branches");
    body+=" else {\n"+indent(no.code)+"\n}";
  }else if(expression||tail)throw SyntaxError("missing else expression");
  if(expression)return {code:"(() => {\n"+indent(prefix+body)+"\n})()",type:yes.type};
  return {code:prefix?"{\n"+indent(prefix+body)+"\n}":body};
}

function match(ctx:HostTypes,locals:Map<string,Value>,row:Row,result:Ref):Block{
  const open=stop(row,1,"{"),calls=new HostCalls(ctx,locals);
  if(groupEnd(row,open)!==row.length||row.includes("return"))throw SyntaxError("expected match arms");
  const input=calls.expr(row.slice(1,open));
  if(input.type.name!=="Option"||input.type.args[0].name!=="str")throw SyntaxError("expected a string option");
  const arms:Row[]=[];
  for(let i=open+1;i<row.length-1;){
    const arrow=stop(row,i,"=>"),start=arrow+1;
    if(arrow>=row.length-1)throw SyntaxError("missing match arm");
    const end=row[start]==="{"?groupEnd(row,start):Math.min(stop(row,start,","),row.length-1);
    arms.push(row.slice(i,end));
    i=end+Number(row[end]===",");
  }
  let type:Ref|undefined,fallback=false;
  const out:Row=[];
  for(const arm of arms){
    const i=arm.indexOf("=>"),pat=arm.slice(0,i),body=arm.slice(i+1);
    let label:string;
    if(fallback||i===-1)throw SyntaxError("invalid option match");
    if(pat.length===1&&pat[0]==="_"){label="default:";fallback=true;}
    else if(pat.length===4&&pat[0]==="Some"&&pat[1]==="("&&pat[3]===")"&&pat[2].startsWith('"'))
      label="case "+checked(calls.expr(pat),input.type)+":";
    else throw SyntaxError("unsupported string pattern");
    if(body[0]==="{"&&groupEnd(body,0)!==body.length)throw SyntaxError("incomplete match arm");
    const code=block(ctx,new Map(locals),body[0]==="{"?body.slice(1,-1):body,result,"infer");
    if(!code.type||type&&!sameType(type,code.type))throw SyntaxError("incompatible match results");
    type=code.type;
    out.push(label+" {\n"+indent(code.code)+"\n}");
  }
  if(!fallback)throw SyntaxError("non-exhaustive option match");
  return {code:"(() => {\n"+indent("switch ("+input.code+") {\n"+indent(out.join("\n"))+"\n}")+"\n})()",type};
}

function block(ctx:HostTypes,locals:Map<string,Value>,row:Row,result:Ref,mode:"function"|"infer"|"unit"="function",yields?:Ref):Block{
  const out:(string|(()=>string))[]=[],calls=new HostCalls(ctx,locals);
  // Rust allows a new binding to refer to the preceding binding of the
  // same name. Keep the old name available while evaluating the RHS.
  const fresh=(name:string)=>{
    const previous=locals.get(name)?.code??(ctx.functions.has(name)?name:undefined);
    if(!previous)return name;
    return ctx.locations?previous+"$":"$"+previous;
  };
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
    if(yields&&row[i]==="for"){
      const open=stop(row,i+1,"{"),end=groupEnd(row,open);
      const head=row.slice(i+1,open);
      out.push(...head.filter(t=>t.startsWith("//")));
      const args=head.filter(t=>!t.startsWith("//")),op=stop(args,2,"..");
      if(args[1]!=="in"||op===args.length)throw SyntaxError("expected an integer range");
      const name=ctx.binding(args[0]),id=fresh(name),inclusive=args[op+1]==="=";
      const lo=checked(calls.expr(args.slice(2,op)),"u32");
      const hi=checked(calls.expr(args.slice(op+(inclusive?2:1))),"u32");
      // Both bounds run once, left-to-right, when the generator reaches
      // this loop. In the inclusive case the final increment fits in JS.
      const bound=/^\d+$/.test(hi)?hi:"$range$end";
      const initial=id+" = "+lo+(bound===hi?"":", "+bound+" = "+hi);
      const test=id+(inclusive?" <= ":" < ")+bound;
      const nested=new Map(locals);
      nested.set(name,value("u32",id));
      const inner=block(ctx,nested,row.slice(open+1,end-1),result,"unit",yields);
      out.push("for (let "+initial+"; "+test+"; "+id+"++) {\n"+indent(inner.code)+"\n}");
      i=end+Number(row[end]===";");
      continue;
    }
    if(row[i]==="if"){
      const open=stop(row,i+1,"{");
      let end=groupEnd(row,open);
      if(row[end]==="else")end=groupEnd(row,end+1);
      const part=row.slice(i,end).filter((t,j)=>j>open-i||!t.startsWith("//"));
      out.push(...row.slice(i+1,open).filter(t=>t.startsWith("//")));
      const tail=end===row.length&&result.name!=="void"&&mode==="function"&&!yields;
      out.push(branch(ctx,locals,part,result,false,yields,tail).code);
      if(tail)returned=true;
      i=end;
      if(row[i]===";")i++;
      continue;
    }
    const end=stop(row,i,";"),comments=row.slice(i,end).filter(t=>t.startsWith("//"));
    const part=row.slice(i,end).filter(t=>!t.startsWith("//"));
    out.push(...comments);
    if(part[0]==="yield"&&yields){
      out.push("yield "+checked(calls.expr(part.slice(1),yields),yields)+";");
    }else if(part[0]==="let"){
      const mutable=part[1]==="mut",at=mutable?2:1,name=ctx.binding(part[at]);
      const vec=part.slice(at+1,at+6).join(" ")===": Vec < _ >";
      const eq=at+(vec?6:1);
      if(part[eq]!=="="||end===row.length)
        throw SyntaxError("unsupported host variable "+name);
      const expr=part.slice(eq+1);
      const rhs=expr[0]==="if"?branch(ctx,locals,expr,result,true):
        expr[0]==="match"?match(ctx,locals,expr,result):calls.expr(expr);
      if(vec&&(!ctx.scope.prelude("Vec")||rhs.type?.name!=="Vec"))throw SyntaxError("expected vector");
      if(!rhs.type||rhs.type.name==="void"||rhs.type.name==="Command"&&!("writable" in rhs&&rhs.writable))
        throw SyntaxError("invalid host initializer");
      const id=fresh(name),ty=rhs.type;
      if(yields&&!["str","String","u32","bool","char"].includes(ty.name))
        throw SyntaxError("expected scalar generator local");
      locals.set(name,value(ty,id,mutable));
      if(ty.name==="Vec"&&(vec||ty.args[0].name==="_")){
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
        const expr=explicit?part.slice(1):part;
        if(yields&&!expr.length&&result.name==="void")out.push("return;");
        else if(result.name==="Iterator"&&expr[0]==="gen"){
          const moved=expr[1]==="move",open=moved?2:1;
          if(expr[open]!=="{"||groupEnd(expr,open)!==expr.length||!moved&&locals.size)
            throw SyntaxError("expected a closed gen block or gen move");
          if([...locals.values()].some(v=>!["str","String","u32","bool","char"].includes(v.type.name)))
            throw SyntaxError("expected scalar generator captures");
          // This is a tail return. Captured locals cannot subsequently be
          // reassigned by an enclosing continuation.
          const body=block(ctx,new Map(locals),expr.slice(open+1,-1),ref("void"),"unit",result.args[0]);
          ctx.used=true;
          out.push("return "+ctx.use("gen")+"(function* () {\n"+indent(body.code)+"\n});");
        }else out.push("return "+checked(calls.expr(expr,result),result)+";");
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

function emit(parsed:NonNullable<ReturnType<typeof recordItems>>,index:RecordIndex,cfg?:ReadonlySet<string>,entry=false,includes?:Includes,source?:HostSource):Emitted|undefined{
  const ctx=new HostTypes(index.scope,parsed.uses,index.env,cfg);
  ctx.rows=parsed.items.some(d=>d.row.includes("read_to_string")&&d.row.includes("lines"));
  ctx.generators=entry&&!source&&!includes&&parsed.items.some(i=>i.row.includes("gen"));
  if(source){
    const locations=[...ctx.imports].filter(([,name])=>name==="Location");
    const file=index.sourcePath;
    if(!entry||includes||!file||/^(?:[a-zA-Z]:|\/)/.test(file)||file.includes("\\")||
       file.split("/").includes("..")||locations.length!==1)return;
    ctx.locations=new CallerSites(source,file,locations[0][0]);
  }
  if(includes)for(const [name,fn] of includes.functions)ctx.functions.set(ctx.binding(name),fn);
  const functions=parsed.items.map(({row,start,vis,comments,offset})=>{
    const header=functionHeader(row,start);
    if(!header||header.generics.length||header.predicates.length||row[header.body]!=="{")
      throw SyntaxError("unsupported host declaration");
    const name=ctx.binding(header.name),result=ctx.readResult(header.result);
    if(name==="main"&&(!entry||header.params.length||result.name!=="void")||ctx.functions.has(name))throw SyntaxError("invalid host function");
    if(ctx.locations){
      const tracked=attributes(row).attrs.filter(a=>a[0]==="track_caller");
      if(tracked.length){
        if(tracked.length!==1||name==="main"||vis)throw SyntaxError("unsupported tracked entry");
        ctx.locations.tracked.add(name);
      }
    }
    const params=header.params.map(row=>{
      const p=parameter(row);
      if(!p)throw SyntaxError("expected named host parameter");
      return {name:ctx.binding(p.name),type:ctx.read(p.type),mutable:p.type[1]==="mut"};
    });
    ctx.functions.set(name,{params,result});
    return {name,vis,comments,params,result,body:row.slice(header.body+1,-1),offset:offset+header.body+1};
  });
  const output=functions.map(({name,vis,comments,params,result,body,offset})=>{
    ctx.locations?.enter(name,body,offset);
    const locals=new Map<string,Value>();
    const inputs=params.map(p=>{
      if(locals.has(p.name))throw SyntaxError("duplicate host parameter");
      locals.set(p.name,value(p.type,p.name,p.mutable));
      return p.name+": "+ctx.type(p.type);
    });
    if(ctx.locations?.tracked.has(name))inputs.push("$caller: "+ctx.locations.alias+"<'static'>");
    const suffix=result.name==="void"?"":": "+ctx.type(result);
    const head=(vis&&vis!=="self"?"export ":"")+"function "+name+"("+inputs.join(", ")+")"+suffix+" {";
    const code=block(ctx,locals,body,result).code;
    ctx.locations?.end();
    return [...comments,head,indent(code),"}"].join("\n");
  });
  if(!ctx.used||entry&&!ctx.functions.has("main"))return;
  if(ctx.locations)output.unshift("const $file = "+JSON.stringify(ctx.locations.path)+";");
  if(entry)output.push("main();");
  const ts=[...parsed.header,ctx.render(),...includes?.imports??[],...includes?.exports??[],"",output.join("\n\n"),...parsed.footer,""].join("\n");
  return {ts,functions:ctx.functions};
}

export function hostModule(tokens:Row,index:()=>RecordIndex,cfg?:ReadonlySet<string>,entry=false,source?:HostSource){
  const generators=entry&&tokens.includes("gen")&&tokens.includes("Iterator");
  if(!tokens.includes("fn")||!generators&&!tokens.includes("std")&&!(source&&tokens.includes("core")))return;
  try{
    if(source){
      const parsed=recordItems(tokens,false,true);
      if(parsed)return emit(parsed,index(),cfg,entry,undefined,source)?.ts;
      return;
    }
    if(!entry&&tokens.includes("struct")&&tokens.includes("impl")&&(tokens.includes("PathBuf")||tokens.includes("Result")))
      return hostRecords(tokens,index(),cfg);
    if(!generators&&!tokens.includes("var")&&!tokens.includes("Command")&&!tokens.includes("read_to_string"))return;
    const includes=entry&&tokens.includes("include")?includedFunctions(tokens,index(),parsed=>emit(parsed,index(),cfg)):undefined;
    const parsed=recordItems(includes?.tokens??tokens);
    if(parsed)return emit(parsed,index(),cfg,entry,includes)?.ts;
  }catch(e){
    // An unsupported type or expression leaves the complete module to
    // the ordinary translator. No partial host output has been registered.
    if(!(e instanceof SyntaxError))throw e;
  }
}
