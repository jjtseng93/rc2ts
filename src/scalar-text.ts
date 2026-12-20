// Owned strings can stay JS strings. Slice positions, searches, insertions
// and lengths still use Rust UTF-8 byte offsets.
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {integerText} from "./package-constants";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {recordItems} from "./record-functions";
import {groupEnd,identifierToken} from "./rust";
import {decodeRustString} from "./unescape";
import {bootstrapUse,type ResolveUse} from "./use";

type Value={type:string;code:string};
type Slot=Value&{mutable:boolean};
type Signature={args:Map<string,Slot>;result:string};
type Context={functions:Map<string,Signature>;imports:Set<string>};
export const textScalars=new Set(["usize","isize","f64","String","bool"]);
const helpers=["str","is_digit","insert","format"];
const ts=(type:string)=>type==="String"?"string":type;

function local(id:string){
  if(id.startsWith("r#")||helpers.includes(id)||["arguments","eval"].includes(id))throw SyntaxError("shadowed string helper "+id);
  return typeName(id);
}

export function textHeader(id:string,args:Map<string,{type:string}>,result:string){
  const params=[...args].map(([name,p])=>name+": "+ts(p.type));
  return "function "+id+"("+params.join(", ")+"): "+ts(result)+" {";
}

function character(t:string){
  if(!t?.startsWith("'")||!t.endsWith("'"))throw SyntaxError("expected character");
  const c=decodeRustString(t.slice(1,-1));
  if(!c.isWellFormed()||Array.from(c).length!==1)throw SyntaxError("invalid character");
  return JSON.stringify(c);
}

function until(row:Row,from:number,...stop:string[]){
  let i=from;
  while(i<row.length&&!stop.includes(row[i]))i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
  return i;
}

function requireType(value:Value,type:string){
  if(value.type!==type)throw SyntaxError("expected "+type+", found "+value.type);
  return value.code;
}

class TextBody {
  constructor(readonly ctx:Context,readonly locals:Map<string,Slot>){}
  use(id:string){
    this.ctx.imports.add(id);
    return id;
  }
  variable(id:string,mutable=false){
    const v=this.locals.get(id);
    if(!v||mutable&&!v.mutable)throw SyntaxError("missing or immutable local "+id);
    return v;
  }
  expression(row:Row):Value{
    const [first,op,member]=row;
    if(!first)throw SyntaxError("missing string expression");
    if(first==="if")return this.conditional(row);
    for(const ops of [["||"],["&&"],["<",">","==","!="],["+","-"]]){
      const i=until(row,0,...ops);
      if(i===row.length)continue;
      const right=row.slice(i+1);
      if(until(right,0,...ops)<right.length)throw SyntaxError("group repeated scalar operations");
      const left=this.expression(row.slice(0,i)),other=this.expression(right);
      const ty=ops.length===1?"bool":"usize";
      requireType(left,ty);requireType(other,ty);
      const operator=row[i]==="=="||row[i]==="!="?row[i]+"=":row[i];
      const rhs=right[0]==="if"?"("+other.code+")":other.code;
      return {type:ops.length===2?"usize":"bool",code:left.code+" "+operator+" "+rhs};
    }
    if(first==="("&&groupEnd(row,0)===row.length){
      const expr=this.expression(row.slice(1,-1));
      return {...expr,code:"("+expr.code+")"};
    }
    if(row.length===1){
      const literal=integerText(first,"usize");
      if(literal!==undefined)return {type:"usize",code:literal};
      if(first==="true"||first==="false")return {type:"bool",code:first};
      return this.variable(first);
    }
    if(first==="format"&&op==="!"&&member==="("&&row.length===5&&row[4]===")"){
      const pattern=stringToken(row[3]);
      const m=pattern?.match(/^\{([\p{ID_Start}_]\p{ID_Continue}*)(?::\.(\d+))?\}$/u);
      if(!m)throw SyntaxError("expected a single numeric capture");
      const value=this.variable(m[1]);
      if(m[2]===undefined?!["usize","isize"].includes(value.type):value.type!=="f64"||Number(m[2])>100)
        throw SyntaxError("incompatible capture or precision");
      return {type:"String",code:this.use("format")+"("+JSON.stringify(pattern)+", "+value.code+")"};
    }
    if(op==="("&&groupEnd(row,1)===row.length){
      const fn=this.ctx.functions.get(first),args=parts(row.slice(2,-1),true);
      if(!fn||this.locals.has(first)||args.length!==fn.args.size)throw SyntaxError("unknown function or arity "+first);
      const inputs=[...fn.args.values()].map((p,i)=>requireType(this.expression(args[i]),p.type));
      return {type:fn.result,code:first+"("+inputs.join(", ")+")"};
    }
    const text=requireType(this.variable(first),"String");
    if(op==="."&&member==="len"&&row.slice(3).join(" ")==="( )")
      return {type:"usize",code:this.use("str")+"("+text+").len()"};
    if(op==="."&&member==="starts_with"&&row[3]==="("&&row[5]===")"&&row.length===6){
      const pattern=stringToken(row[4]);
      return {type:"bool",code:text+".startsWith("+(pattern===undefined?character(row[4]):JSON.stringify(pattern))+")"};
    }
    const dot=op==="["?groupEnd(row,1):1;
    if(row[dot]==="."&&row[dot+1]==="find"&&row[dot+2]==="("&&groupEnd(row,dot+2)===row.length){
      let start="";
      if(dot>1){
        if(row[dot-2]!=="..")throw SyntaxError("expected unbounded slice");
        if(dot>4)start=", "+requireType(this.expression(row.slice(2,dot-2)),"usize");
      }
      const closure=row.slice(dot+3,-1),bar=closure.indexOf("|",1);
      if(closure[0]!=="|"||!identifierToken(closure[1])||
         !(bar===2||bar===4&&closure[2]===":"&&closure[3]==="char"))throw SyntaxError("expected a character predicate");
      const neg=closure[bar+1]==="!",test=closure.slice(bar+1+Number(neg));
      if(test[0]!==closure[1]||test[1]!=="."||test[2]!=="is_digit"||test[3]!=="("||test[5]!==")"||
          test.length!==6||!/^\d+$/.test(test[4])||Number(test[4])>0xffffffff)
        throw SyntaxError("expected a digit test with a u32 radix");
      return {type:"Option<usize>",code:this.use("str")+"("+text+start+").find("+
        this.use("is_digit")+"("+Number(test[4])+")"+(neg?", false":"")+")"};
    }
    throw SyntaxError("unsupported string expression "+row.slice(0,5).join(" "));
  }

  conditional(row:Row){
    const open=until(row,1,"{"),close=groupEnd(row,open);
    if(row[close]!=="else"||row[close+1]!=="{"||groupEnd(row,close+1)!==row.length)
      throw SyntaxError("expected two branches");
    let test:string,a:Value;
    if(row[1]==="let"){
      if(row[2]!=="Some"||row[3]!=="("||row[5]!==")"||row[6]!=="="||open!==8)
        throw SyntaxError("expected if let Some on a local variable");
      const found=requireType(this.variable(row[7]),"Option<usize>");
      if(row[4]!==row[7]&&this.locals.has(row[4]))throw SyntaxError("shadowed local "+row[4]);
      const then=new TextBody(this.ctx,new Map(this.locals));
      then.locals.set(local(row[4]),{type:"usize",code:found,mutable:false});
      test=found+" !== null";
      a=then.expression(row.slice(open+1,close-1));
    }else{
      test=requireType(this.expression(row.slice(1,open)),"bool");
      a=this.expression(row.slice(open+1,close-1));
    }
    const b=requireType(this.expression(row.slice(close+2,-1)),a.type);
    return {type:a.type,code:test+" ? "+a.code+" : "+b};
  }
  block(row:Row,result?:string):string{
    const out:string[]=[];
    let returned=false;
    for(let i=0;i<row.length;){
      if(row[i].startsWith("//")){out.push(row[i++]);continue;}
      if(row[i]==="while"){
        const open=until(row,i+1,"{");
        if(!row[open])throw SyntaxError("missing loop body");
        const end=groupEnd(row,open);
        const guard=requireType(this.expression(row.slice(i+1,open)),"bool");
        const body=new TextBody(this.ctx,new Map(this.locals));
        out.push("while ("+guard+") {",indent(body.block(row.slice(open+1,end-1))),"}");
        i=end;
        continue;
      }
      const end=until(row,i,";"),stmt=row.slice(i,end),[head,op,method]=stmt;
      if(end===row.length){
        if(!result)throw SyntaxError("unexpected loop result");
        out.push("return "+requireType(this.expression(stmt),result)+";");
        returned=true;
      }else if(head==="let"){
        const mutable=op==="mut",at=mutable?2:1,id=local(stmt[at]);
        if(this.locals.has(id)||stmt[at+1]!=="=")throw SyntaxError("invalid or shadowed local "+id);
        const expr=this.expression(stmt.slice(at+2));
        this.locals.set(id,{type:expr.type,code:id,mutable});
        out.push((mutable?"let ":"const ")+id+" = "+expr.code+";");
      }else if(op==="."&&method==="insert"&&stmt[3]==="("&&groupEnd(stmt,3)===stmt.length){
        const text=requireType(this.variable(head,true),"String");
        const args=parts(stmt.slice(4,-1),true);
        if(args.length!==2||args[1].length!==1)throw SyntaxError("invalid String::insert arguments");
        const index=requireType(this.expression(args[0]),"usize");
        out.push(text+" = "+this.use("insert")+"("+text+", "+index+", "+character(args[1][0])+");");
      }else if((op==="-"||op==="+")&&method==="="){
        const lhs=requireType(this.variable(head,true),"usize");
        out.push(lhs+" "+op+"= "+requireType(this.expression(stmt.slice(3)),"usize")+";");
      }else throw SyntaxError("unsupported statement in string function");
      i=end+1;
    }
    if(result&&!returned)throw SyntaxError("missing return value");
    return out.join("\n");
  }
}

export function textFunctions(tokens:Row,resolver:ResolveUse,compat:string){
  if(!tokens.includes("String")||!tokens.includes("fn")||
     !tokens.some(t=>t==="insert"||t==="find"||t==="format"))return;
  const p=recordItems(tokens);
  if(!p||p.uses.length||!p.items.length||p.items.some(it=>it.row[it.start]!=="fn"))return;
  const ctx:Context={functions:new Map(),imports:new Set()};
  const defs=[];
  for(const item of p.items){
    const fn=functionHeader(item.row,item.start)!;
    if(fn.result.length!==1||!textScalars.has(fn.result[0])||
       fn.params.some(row=>{const par=parameter(row);return !par||par.type.length!==1||!textScalars.has(par.type[0])}))return;
    const id=local(fn.name),args=new Map<string,Slot>();
    if(ctx.functions.has(id)||textScalars.has(id))throw SyntaxError("conflicting function "+id);
    for(const row of fn.params){
      const p=parameter(row)!,key=local(p.name);
      if(args.has(key))throw SyntaxError("duplicate parameter "+key);
      args.set(key,{code:key,type:p.type[0],mutable:p.mutable});
    }
    const result=fn.result[0];
    for(const t of [...args.values()].map(p=>p.type).concat(result))if(t!=="String")ctx.imports.add(t);
    ctx.functions.set(id,{args,result});
    defs.push({item,id,fn,args,result});
  }
  const names=["format","Some","String","char",...ctx.imports];
  if(names.some(n=>ctx.functions.has(n))||resolver!==bootstrapUse&&!resolver.standardPrelude?.([],names))
    throw SyntaxError("unverified string or scalar binding");
  const bodies=defs.map(({item,id,fn,args,result})=>{
    const body=new TextBody(ctx,new Map(args)).block(item.row.slice(fn.body+1,-1),result);
    const visible=item.vis||resolver.testChildUses?.(id);
    return [...item.comments,(visible?"export ":"")+textHeader(id,args,result),
      indent(body),"}"].join("\n");
  });
  const header=ctx.imports.size?["import { "+[...ctx.imports].join(", ")+" } from "+JSON.stringify(compat)+";",""]:[];
  return [...p.header,...header,bodies.join("\n\n"),...p.footer].join("\n")+"\n";
}
