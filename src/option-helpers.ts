import {ident,literal} from "./byte-scans";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";

export function simpleName(id:string){
  ensure(!["EarlyDiagCtxt","UnstableOptions","PathBuf","Diag","None","Some","Option","String","Result","Chars","assert_eq",
    "Ok","Err","assert","str","bool","unwrap","match","is_ascii_alphabetic","is_ascii_alphanumeric"].includes(id));
  return typeName(id);
}
export function stringArg(c:MethodSyntax){
  const text=stringToken(c.take());ensure(text!==undefined);return JSON.stringify(text);
}

// Preserve both the leading character predicate and the lazy all() test.
// The loop consumes only the remaining Unicode scalars.
export function characterPredicate(row:Row){
  const c=new MethodSyntax(row);
  c.need("fn");const id=simpleName(ident(c));c.need("(");const text=simpleName(ident(c));
  c.need(":","&","str",")","->","bool","{","let","mut");
  const chars=simpleName(ident(c));
  c.need("=",text,".","chars","(",")",";","if","let","Some","(");
  const start=simpleName(ident(c));
  c.need(")","=",chars,".","next","(",")","&&","(");
  function test(arg:string){
    c.need(arg,".");const method=c.take();
    ensure(method==="is_ascii_alphabetic"||method==="is_ascii_alphanumeric");
    c.need("(",")","||",arg,"==");return method+"("+arg+") || "+arg+" == "+literal(c.take());
  }
  const lead=test(start);
  c.need(")","{",chars,".","all","(","|");
  const ch=simpleName(ident(c));c.need("|");const rest=test(ch);
  c.need(")","}","else","{","false","}","}");c.done();
  ensure(new Set([id,text,chars,start,ch]).size===5);
  const next=chars+".next()";
  return {id,ts:[
    "function "+id+"("+text+": str): bool {",
    "    const "+chars+" = new Chars("+text+");",
    "    const "+start+" = "+next+";",
    "    if ("+start+" !== None && ("+lead+")) {",
    "        for (let "+ch+" = "+next+"; "+ch+" !== None; "+ch+" = "+next+") {",
    "            if (!("+rest+")) return false;",
    "        }","        return true;","    } else {","        return false;","    }","}",
  ].join("\n")};
}

// A conditional Some arm consumes the split only if the guard succeeds.
// Preserve the fallback Some(_) arm, including the empty side of a pair.
export function guardedSplit(row:Row,predicate:string){
  const c=new MethodSyntax(row);
  c.need("fn");const id=simpleName(ident(c));c.need("(");const text=simpleName(ident(c));
  c.need(":","&","str",",");const opts=simpleName(ident(c));
  c.need(":","&","UnstableOptions",")","->","bool","{","match",text,".","split_once","(");
  const separator=stringArg(c);ensure(separator!=='""');c.need(")");
  const h=shape(c.group("{"),`Some((@a,@b)) if @opts.namespaced_crates=>@predicate(@a)&&@predicate(@b),
    Some(_)=>false,None=>@predicate(@text),`,{opts,predicate,text});
  ensure(h&&new Set([id,opts,text,predicate,h.a,h.b]).size===6);c.need("}");c.done();
  return {id,ts:[
    "function "+id+"("+text+": str, "+opts+": UnstableOptions): bool {",
    "    const $pair = str.split_once("+text+", "+separator+");",
    "    if ($pair !== None) {",
    "        const ["+h.a+", "+h.b+"] = $pair;",
    "        return "+opts+".namespaced_crates && "+predicate+"("+h.a+") && "+predicate+"("+h.b+");",
    "    }","    return "+predicate+"("+text+");","}",
  ].join("\n")};
}

export function formatMessage(c:MethodSyntax,variables:Set<string>){
  c.need("format","!","(");
  const s=stringToken(c.take());ensure(s!==undefined);c.need(")");
  return s.split(/(\{\w+\})/).map((part,i)=>{
    if(i%2){
      const id=part.slice(1,-1);ensure(variables.has(id));return id;
    }
    ensure(!/[{}]/.test(part));return JSON.stringify(part);
  }).join(" + ");
}

// Guard statements may build and annotate a diagnostic before returning it.
// Reject a path that would leak a live diagnostic or consume one twice.
export function diagnosticGuards(c:MethodSyntax,dcx:string,opts:string,texts:Set<string>,validate:string,predicate:string){
  const unavailable=new Set([dcx,opts,validate,predicate,...texts]);
  const variables=new Set(texts),diagnostics=new Set<string>();
  function stringRef(){
    const id=ident(c);ensure(variables.has(id));return id;
  }
  function test():string{
    if(c.accept("!"))return "!"+test();
    if(c.accept(opts,".","namespaced_crates"))return opts+".namespaced_crates";
    if(c.accept(validate,"(","&")){
      const id=stringRef();c.need(",",opts,")");
      return validate+"("+id+", "+opts+")";
    }
    if(c.accept(predicate,"(","&")){
      const id=stringRef();c.need(")");
      return predicate+"("+id+")";
    }
    const id=stringRef();c.need(".","split","(");
    const separator=stringArg(c);ensure(separator!=='""');c.need(")",".","count","(",")");
    const op=c.take(),bound=c.take();
    ensure([">","<","==","!="].includes(op)&&/^(?:0|[1-9]\d*)$/.test(bound)&&Number.isSafeInteger(Number(bound)));
    return id+".split("+separator+").length "+op+" "+bound;
  }
  function fatal(){
    c.need(dcx,".","early_struct_fatal","(");
    const msg=formatMessage(c,variables);c.need(")");return dcx+".early_struct_fatal("+msg+")";
  }
  function branch(depth:number):string{
    const conditions=[test()];
    while(["&&","||"].includes(c.peek()))conditions.push(c.take(),test());
    c.need("{");
    const lines:Row=[],locals:Row=[];
    let returned=false;
    while(!c.accept("}")){
      ensure(!returned);
      if(c.peek().startsWith("//"))lines.push(c.take());
      else if(c.accept("if"))lines.push(branch(depth+1));
      else if(c.accept("let")){
        const mut=c.accept("mut"),key=simpleName(ident(c));c.need("=");
        ensure(!unavailable.has(key));unavailable.add(key);locals.push(key);
        if(c.peek()===dcx){
          ensure(mut&&depth===0);diagnostics.add(key);lines.push("const "+key+" = "+fatal()+";");
        }else{
          const s=stringRef();c.need(".","replace","(");
          const from=literal(c.take());c.need(",");const to=stringArg(c);c.need(")");
          ensure(!to.includes("$"));variables.add(key);
          lines.push("const "+key+" = "+s+".replaceAll("+from+", "+to+");");
        }
        c.need(";");
      }else if(c.accept("return","Err","(")){
        ensure(depth===0);
        const direct=c.peek()===dcx,arg=direct?fatal():ident(c);
        ensure(direct||diagnostics.delete(arg));
        lines.push("return Err("+arg+");");c.need(")",";");returned=true;
      }else{
        const id=ident(c);ensure(diagnostics.has(id));c.need(".","help","(");
        lines.push(id+".help("+formatMessage(c,variables)+");");c.need(")",";");
      }
    }
    for(const key of locals){ensure(!diagnostics.has(key));unavailable.delete(key);variables.delete(key);}
    return "if ("+conditions.join(" ")+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  const lines:Row=[];
  while(c.peek()==="if"||c.peek()?.startsWith("//"))lines.push(c.accept("if")?branch(0):c.take());
  return lines;
}
