// Type-check one expanded byte-reader or fixed-buffer writer. The word
// parameters of all calls to a rule must produce the same function body.
import {ident} from "./byte-scans";
import {bits} from "./host-word-expr";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {ensure,variable} from "./sequence-expr";

export type Loop={kind:string;ty:string;argument:string;value?:string;byte:string;op:string;debug:boolean};
type Kind="bool"|"byte"|"int"|"word"|"literal";
type Value={code:string;kind:Kind};
type Locals=Map<string,{kind:Kind;mutable:boolean}>;
function value(code:string,kind:Kind):Value{return {code,kind};}
function compatible(a:Kind,b:Kind){
  if(a==="literal"&&b!=="bool")return b;
  ensure(a===b||b==="literal"&&a!=="bool");
  return a;
}
function number(c:MethodSyntax){
  const t=c.take();
  ensure(/^(?:0x[0-9a-fA-F]+|[1-9]\d*|0)$/.test(t)&&BigInt(t)<=255n);
  return t+"n";
}
function expression(c:MethodSyntax,m:Loop,vars:Locals):Value{
  let a:Value;
  if(c.peek()==="("){
    const inner=new MethodSyntax(c.group("("));
    a=expression(inner,m,vars);inner.done();
    a=value("("+a.code+")",a.kind);
  }else if(c.accept("<",m.kind,">","::")){
    if(c.accept("BITS"))a=value(m.ty+".BITS","int");
    else{
      c.need("from","(");const x=expression(c,m,vars);c.need(")");ensure(x.kind==="byte");a=value(x.code,"word");
    }
  }else if(c.accept("!","0","<","<")){
    const id=ident(c);ensure(vars.get(id)?.kind==="int");
    return value(m.ty+(m.debug?".shl(":".wrapping_shl(")+"~0n, "+id+")","word");
  }else if(c.accept("!")){
    const x=expression(c,m,vars);
    ensure(x.kind==="bool");
    return value("!"+x.code,x.kind);
  }else if(c.accept("-")){
    ensure(m.kind.startsWith("i"));a=value("-"+number(c),"literal");
  }else if(/^\d/.test(c.peek()))a=value(number(c),"literal");
  else{
    const id=ident(c);
    if(!m.value&&id===m.argument){
      c.need(".",m.byte,"(",")");
      a=value(id+"."+m.byte+"()","byte");
    }else{
      const local=vars.get(id);ensure(local);
      if(c.accept(".",m.op,"(")){
        ensure(local.kind==="int");
        const n=number(c);c.need(")");
        a=value((m.value?"u":"s")+"."+m.op+"("+id+", "+n+")","int");
      }else a=value(id,local.kind);
    }
  }
  if(c.accept("as")){
    if(c.accept(m.kind)){ensure(a.kind==="byte");a.kind="word";}
    else{
      c.need("u8");ensure(a.kind==="word"&&m.value);
      // Stores narrow to u8. A masked low byte also has no high bits.
      if(c.peek()!==";")a.code="u8.cast("+a.code+")";
      a.kind="byte";
    }
  }
  if(c.rest()[3]!==">"&&c.accept("<","<")){
    const shift=ident(c);ensure(vars.get(shift)?.kind==="int");
    ensure(a.kind==="word");
    return value(m.ty+(m.debug?".shl(":".wrapping_shl(")+a.code+", "+shift+")","word");
  }
  if(["||","&&","==","!=","<","&","|"].includes(c.peek())){
    const op=c.take(),b=expression(c,m,vars),kind=compatible(a.kind,b.kind);
    ensure((op==="||"||op==="&&")===(kind==="bool"));
    return value(a.code+" "+op+" "+b.code,op==="&"||op==="|"?kind:"bool");
  }
  return a;
}
function block(c:MethodSyntax,m:Loop,outer:Locals,loop=false):string{
  const vars=new Map(outer),lines:Row=[];
  const nested=(inLoop=loop)=>"{\n"+indent(block(new MethodSyntax(c.group("{")),m,vars,inLoop))+"\n}";
  const expr=()=>expression(c,m,vars);
  while(c.peek()){
    if(c.accept("loop")){
      lines.push("while (true) "+nested(true));
    }else if(c.accept("if")){
      const test=expr();ensure(test.kind==="bool");
      let line="if ("+test.code+") "+nested();
      if(c.accept("else"))line+=" else "+nested();
      lines.push(line);
    }else if(c.accept("unsafe")){
      ensure(m.value);
      c.need("{","*",m.argument,".","get_unchecked_mut","(");
      const index=ident(c);ensure(vars.get(index)?.kind==="int");
      c.need(")","=");const v=expr();ensure(v.kind==="byte");c.need(";","}");
      lines.push(m.argument+".get_unchecked_mut("+index+").set("+v.code+");");
    }else if(c.accept("let")){
      const mutable=c.accept("mut"),id=variable(ident(c));
      ensure(![m.argument,m.value,"s","u","self","this","u8"].includes(id));
      if(c.accept("=")){
        const v=expr();
        // Unsuffixed constants take their type from the eventual uses.
        // A reader can accumulate the word with |= or count shift bits.
        const rest=c.rest(),accumulator=rest.some((t,i)=>t===id&&rest[i+1]==="|"&&rest[i+2]==="=");
        const kind=v.kind==="literal"?(!m.value&&accumulator?"word":"int"):v.kind;
        vars.set(id,{kind,mutable});
        lines.push("let "+id+" = "+v.code+";");
      }else{
        ensure(mutable);vars.set(id,{kind:"byte",mutable});lines.push("let "+id+": u8;");
      }
      c.need(";");
    }else if(c.accept("break",";")){
      ensure(loop);lines.push("break;");
    }else if(c.peek()==="return"||c.rest().length===1){
      const explicit=c.accept("return"),v=expr();
      if(explicit)c.need(";");else c.done();
      ensure(v.kind===(m.value?"int":"word"));
      lines.push("return "+(!m.value&&vars.get(v.code)?.kind==="word"?m.ty+".cast("+v.code+")":v.code)+";");
    }else{
      const id=ident(c),local=vars.get(id);
      ensure(local?.mutable);
      if(c.accept(">",">","=")){
        const n=number(c);ensure(local.kind==="word"&&Number(n.slice(0,-1))<bits(m.kind));
        lines.push(id+" >>= "+n+";");
      }else{
        const or=c.accept("|");c.need("=");
        const v=expr();compatible(local.kind,v.kind);ensure(!or||local.kind!=="bool");
        lines.push(id+(or?" |= ":" = ")+v.code+";");
      }
      c.need(";");
    }
  }
  return lines.join("\n");
}
export function wordLoop(c:MethodSyntax,m:Loop){
  const vars:Locals=new Map();
  ensure(!["u","s","u8"].includes(m.argument));
  if(m.value){
    ensure(!["u","s","u8",m.argument].includes(m.value));
    vars.set(m.value,{kind:"word",mutable:true});
  }
  return block(c,m,vars);
}
