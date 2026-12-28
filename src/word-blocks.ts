// Little-endian byte input, full-word loops, and the residual length
// match. An &mut argument is an actual cell, shared with the caller.
// Infer which locals need cells before translating their declarations.
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {width,wordLiteral} from "./host-word-expr";
import {functionHeader,outside,parameter,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {arms,until} from "./query-patterns";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Arg={name:string,type:string};
type Fn={args:Arg[],result:string,start:number,exported:boolean,body:Row};
type Env={functions:Map<string,Fn>,arrays:Map<string,string>};
function literal(row:Row,type:string,small=false){
  const l=wordLiteral(row);
  need(l&&l.literal!==undefined&&l.literal>=0n,"unsigned literal");
  const text=width(l,type).code;
  return small?text.slice(0,-1):text;
}
function converted(n:string){return BigInt(n.replaceAll("_","").replace(/n$/,""));}
function index(token:string){
  const v=literal([token],"usize",true);
  need(converted(v)<=0x7fffffffn,"bounded index");
  return Number(converted(v));
}
function byteType(row:Row){
  if(shape(row,"&[u8]"))return "Bytes";
  if(row.length===6&&row[0]==="&"&&row[1]==="["&&row[2]==="u8"&&row[3]===";"&&row[5]==="]")
    return "Bytes:"+index(row[4]);
  if(shape(row,"&mut u64"))return "MutU64";
  if(row.length===1&&["u32","u64"].includes(row[0]))return row[0];
  throw SyntaxError("word parameter");
}
function annotated(type:string){return type.split(":")[0];}

class Body {
  private locals=new Map<string,string>();
  private cells=new Set<string>();
  private mutable=new Set<string>();
  private prelude:Row=[];
  constructor(private env:Env,private fn:Fn,private notes:(end:number)=>Row){
    const row=fn.body;
    for(let i=0;i<row.length;i++)
      if(row[i]==="&"&&row[i+1]==="mut")this.cells.add(typeName(row[i+2]));
    for(const {name,type} of fn.args){
      this.locals.set(name,type);
      if(type.startsWith("Bytes:"))this.prelude.push(name+".exact("+type.slice(6)+"n);");
    }
  }
  private is(name:string,type:string){
    need(this.locals.get(name)===type,"expected "+type+" binding "+name);
    return name;
  }
  private bytes(name:string){
    need(this.locals.get(name)?.startsWith("Bytes"),"byte slice "+name);
    return name;
  }
  private value(name:string){
    if(this.locals.get(name)==="MutU64")return name+".v";
    return this.is(name,"u64");
  }
  private range(row:Row){
    need(row[0]==="&"&&row[2]==="["&&row.at(-1)==="]"&&row[4]==="..","borrowed byte range");
    const data=this.bytes(row[1]),lo=row[3];
    const offset=this.locals.has(lo)?this.is(lo,"usize"):literal([lo],"usize");
    const upper=row.slice(5,-1);
    let hi="";
    if(upper.length===3){
      need(upper[0]===lo&&upper[1]==="+","relative range upper bound");
      hi=offset+" + "+index(upper[2])+"n";
    }else if(upper.length)hi=literal(upper,"usize");
    return data+".slice("+offset+(hi?", "+hi:"")+")";
  }
  private call(name:string,args:Row[],result:string){
    // Check the width of every argument, including calls to a helper
    // declared later in the module. Mutable arguments must be disjoint.
    const f=this.env.functions.get(name);
    need(f&&f!==this.fn&&f.args.length===args.length&&f.result===result,"word call "+name);
    const refs:Row=[];
    const values=args.map((arg,i)=>{
      const {type}=f.args[i];
      if(type==="MutU64"){
        const m=shape(arg,"&mut @id");
        need(m&&this.mutable.has(m.id),"mutable word argument");
        refs.push(this.is(m.id,type));
        return m.id;
      }
      if(type.startsWith("Bytes:")){
        need(arg.length===2&&arg[0]==="&"&&this.env.arrays.get(arg[1])===type,"fixed byte input");
        return arg[1];
      }
      if(type==="Bytes")return arg.length===1?this.bytes(arg[0]):this.range(arg);
      // Both shift counts in the complementary shifts must fit.
      if(type==="u32"){
        const n=literal(arg,"u32");
        need(converted(n)>0n&&converted(n)<64n,"nonzero word shift");
        return n;
      }
      return this.word(arg);
    });
    distinct(refs);
    for(const arg of args)for(const ref of refs)if(arg.includes(ref))
      need(shape(arg,"&mut "+ref),"aliased call");
    return name+"("+values.join(", ")+")";
  }
  private word(row:Row):string {
    const xor=outside(row,"^");
    if(xor<row.length)return this.word(row.slice(0,xor))+" ^ "+this.word(row.slice(xor+1));
    if(wordLiteral(row))return literal(row,"u64");
    if(row.length===1)return this.value(row[0]);
    if(row.length===2&&row[0]==="*")return this.is(row[1],"MutU64")+".v";
    let a=shape(row,"@x.wrapping_add(*@y)");
    if(a)return this.is(a.x,"MutU64")+".wrapping_add("+this.is(a.y,"MutU64")+".v)";
    a=shape(row,"(@x<<@n)|(@x>>(64-@n))");
    if(a){
      this.is(a.x,"u64");this.is(a.n,"u32");
      return "u64.shl("+a.x+", "+a.n+") | ("+a.x+" >> (64n - "+a.n+"))";
    }
    a=shape(row,"u64::from_le_bytes(@data.try_into().unwrap())");
    if(a)return "u64.from_le_bytes("+this.bytes(a.data)+".try_into().unwrap())";
    a=shape(row.slice(0,-1),"(@data.len() as u64)<<");
    if(a){
      const n=index(row.at(-1)!);need(n<64,"length shift");
      return "u64.shl("+this.bytes(a.data)+".len(), "+n+"n)";
    }
    if(row[1]==="("&&groupEnd(row,1)===row.length)
      return this.call(row[0],parts(row.slice(2,-1),true),"u64");
    throw SyntaxError("unrecognized word expression "+row.slice(0,9).join(" "));
  }
  private narrow(row:Row){
    const c=new MethodSyntax(row);
    c.need("(","(");const value=this.value(c.take());c.need("%");
    const mod=literal([c.take()],"u64");c.need(")","+");
    const add=literal([c.take()],"u64");c.need(")","as","u16");c.done();
    need(converted(mod)>0n&&converted(mod)-1n+converted(add)<=0xffffffffffffffffn,"unchecked residue addition");
    return "u16.cast(("+value+" % "+mod+") + "+add+")";
  }
  private declare(c:MethodSyntax){
    const mutable=c.accept("mut"),name=typeName(c.take());
    need(!this.locals.has(name)&&!this.env.functions.has(name)&&!this.env.arrays.has(name)&&
      !["u64","u32","u16","Bytes","MutU64"].includes(name),"shadowed word binding");
    const typed=c.accept(":","u64");c.need("=");
    const row=until(c,";");c.need(";");
    let type="u64",value:string;
    if(!typed&&mutable&&shape(row,"0")){type="usize";value="0n";}
    else if(!typed&&row[0]==="&"){type="Bytes";value=this.range(row);}
    else value=this.word(row);
    if(mutable)this.mutable.add(name);
    const cell=this.cells.has(name);
    if(cell){
      need(mutable&&type==="u64","borrowed word");
      type="MutU64";value="new MutU64("+value+")";
    }
    this.locals.set(name,type);
    return "let "+name+(typed&&!cell?": "+type:"")+" = "+value+";";
  }
  private residual(c:MethodSyntax){
    const data=this.bytes(c.take());c.need(".","len","(",")");
    const cases=arms(c.group("{")),seen=new Set<number>();
    const last=cases.pop();
    need(last&&last.patterns.length===1&&shape(last.patterns[0],"_")&&!last.body.length,"empty default");
    const lines=["switch ("+data+".len()) {"];
    for(const [i,{patterns,body}] of cases.entries()){
      const len=index(patterns[0][0]);
      need(patterns.length===1&&patterns[0].length===1&&!seen.has(len),"length pattern");
      seen.add(len);lines.push("    case "+len+"n: {");
      const arm=new MethodSyntax(body);
      while(arm.peek()!==undefined){
        const dst=this.is(arm.take(),"u64");
        need(this.mutable.has(dst),"immutable word");
        arm.need("|=");const grouped=arm.accept("(");
        arm.need(data,"[");const offset=index(arm.take());
        arm.need("]","as","u64");
        need(offset<len,"byte outside matched length");
        let value=data+".byte("+offset+")";
        if(grouped){
          arm.need(")","<","<");const bits=index(arm.take());
          need(bits<=56,"lossy byte shift");
          value="("+value+") << "+bits+"n";
        }
        arm.need(";");lines.push("        "+dst+" |= "+value+";");
      }
      if(i+1<cases.length)lines.push("        break;");
      lines.push("    }");
    }
    return [...lines,"}"];
  }
  private block(row:Row,start:number,loop=false){
    const lines:Row=[],c=new MethodSyntax(row),previous=this.locals,mutable=this.mutable;
    this.locals=new Map(previous);this.mutable=new Set(mutable);
    let returned=false;
    while(c.peek()!==undefined){
      lines.push(...this.notes(start+row.length-c.rest().length+1));
      if(c.accept("let"))lines.push(this.declare(c));
      else if(c.accept("match"))lines.push(...this.residual(c));
      else if(c.accept("for")){
        c.need("_","in","0","..");const n=index(c.take()),body=c.group("{");
        const stmt=new MethodSyntax(body),method=stmt.take(),args=parts(stmt.group("("),true);
        stmt.need(";");stmt.done();
        lines.push("for (let _ = 0; _ < "+n+"; _++) {","    "+this.call(method,args,"void")+";","}");
      }else if(!loop&&c.accept("while")){
        const i=this.is(c.take(),"usize");c.need("+");const n=index(c.take());c.need("<","=");
        const data=this.bytes(c.take());c.need(".","len","(",")");
        const from=start+row.length-c.rest().length+1,body=c.group("{");
        const adds=body.flatMap((v,j)=>v==="+="?[j]:[]);
        need(n>0&&adds.length===1&&body[adds[0]-1]===i&&index(body[adds[0]+1])===n,"loop progress");
        lines.push("while ("+i+" + "+n+"n <= "+data+".len()) {",
          ...this.block(body,from,true).map(indent),"}");
      }else{
        const rest=until(c,";");
        if(!c.accept(";")){
          need(!loop&&this.fn.result!=="void","missing word statement");
          lines.push("return "+(this.fn.result==="u16"?this.narrow(rest):this.word(rest)));
          returned=true;
          continue;
        }
        const deref=rest[0]==="*",at=Number(deref),id=rest[at],op=rest[at+1],rhs=rest.slice(at+2);
        if(!deref&&loop&&op==="+="){
          need(this.mutable.has(id)&&rhs.length===1,"mutable loop cursor");
          lines.push(this.is(id,"usize")+" += "+index(rhs[0])+"n;");
          continue;
        }
        need((deref?this.is(id,"MutU64"):this.mutable.has(id))&&["=","^=","|="].includes(op),"mutating word "+op);
        lines.push(this.value(id)+" "+op+" "+this.word(rhs)+";");
      }
    }
    this.locals=previous;this.mutable=mutable;
    need(loop||returned===(this.fn.result!=="void"),"word result");
    return lines;
  }
  emit(){
    const {args,result,body,start}=this.fn;
    const params=args.map(a=>a.name+": "+annotated(a.type));
    return ["("+params.join(", ")+")"+(result==="void"?"":": "+result)+" {",
      ...this.prelude.map(indent),...this.block(body,start).map(indent),"}"].join("\n");
  }
}

export function blockProgram(tokens:Row,scope:RecordScope){
  // The source lexer splits compound assignments at the equals sign.
  const folded:Row=[];
  for(const t of tokens){
    if(t==="="&&["^","|","+"].includes(folded.at(-1)??""))folded[folded.length-1]+=t;
    else folded.push(t);
  }
  const plan=implementationItems(folded,["fn","const"],false);
  if(!plan||plan.groups.length)return;
  const env:Env={functions:new Map(),arrays:new Map()},values=new Map<string,string>();
  const reserved=["u64","u32","u16","u8","Bytes","MutU64"];
  need(reserved.slice(0,4).every(t=>scope.primitive(t))&&scope.prelude("TryInto"),"word primitives");
  const names=plan.items.map(({d})=>typeName(d.row[d.start+1]));
  distinct([...names,...reserved]);
  for(const [i,entry] of plan.items.entries()){
    const {d,at}=entry,{row,start}=d,name=names[i];
    if(entry.kind==="const"){
      const c=new MethodSyntax(row);
      c.need("const",name,":","[","u8",";");const n=index(c.take());
      c.need("]","=");const bytes=parts(c.group("[")).map(p=>literal(p,"u8",true));c.need(";");c.done();
      need(n===bytes.length,"fixed byte count");
      env.arrays.set(name,"Bytes:"+n);
      values.set(name,"Bytes.array(["+bytes.join(", ")+",])");
      continue;
    }
    const header=functionHeader(row,start);
    need(header&&!header.generics.length&&!header.predicates.length&&row[header.body]==="{"&&
      (d.vis==="pub"||start===0||row[start-1]==="]")&&d.attrs.every(a=>shape(a,"inline(always)")),"simple word function");
    const args=header.params.map(p=>{
      const a=parameter(p);need(a&&!a.mutable,"simple word parameter");
      return {name:typeName(a.name),type:byteType(a.type)};
    });
    distinct([...args.map(a=>a.name),...names,...reserved]);
    const result=header.result.join("");
    need(!result||result==="u16"||result==="u64","word function result");
    // Unit tests can call the private fixed-array form through super.
    const exported=d.vis==="pub"||args.some(a=>a.type.startsWith("Bytes:"));
    need(!exported||args.every(a=>a.type.startsWith("Bytes")),"borrowed byte interface");
    env.functions.set(name,{args,result:result||"void",start:at+header.body+1,
      body:row.slice(header.body+1,-1),exported});
  }
  const lines=['import { MutU64, Bytes, u64, u32, u16 } from "@rc2ts/host";',""];
  for(const [i,{at}] of plan.items.entries()){
    const name=names[i],fn=env.functions.get(name);
    lines.push(...plan.notes(at+1));
    if(fn)lines.push((fn.exported?"export ":"")+"function "+name+new Body(env,fn,plan.notes).emit(),"");
    else lines.push("const "+name+" = "+values.get(name)+";","");
  }
  if(lines.at(-1)==="")lines.pop();
  return {ts:[...lines,...plan.notes(Infinity),""].join("\n"),env};
}

export function wordBlocks(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!resolve.cfg?.has("target_pointer_width=64")||
    !["from_le_bytes","u64","wrapping_add","match","while","^"].every(v=>tokens.includes(v)))return;
  return blockProgram(tokens,resolve.recordIndex().scope)?.ts;
}
