import type {Row} from "./item-syntax";
import {BlockTemplate} from "./host-word-program";
import {wordLiteral} from "./host-word-expr";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import type {Use} from "./use";

// Track an upper bound on |slot|. Actual updates and failure codes stay
// inside the generated function and are never evaluated by the translator.
type Slots=Map<string,bigint>;
const magnitude=(n:bigint)=>n<0n?-n:n;
type Role="function"|"word"|"result"|"place";
type Capture={row:Row;part:string;role?:Role};

function signed(row:Row){
  const term=wordLiteral(row);
  if(term?.literal===undefined||term.type&&term.type!=="i32"||BigInt.asIntN(32,term.literal)!==term.literal)
    throw SyntaxError("expected i32");
  return term.literal;
}

// Check the Rust declarations before admitting a native function. These
// are compiler intrinsics with no source bodies, not named Rust helpers.
export class CountIntrinsics {
  readonly counters=new Set<string>();
  private boxes=new Set<string>();
  private used=new Set<string>();
  constructor(private scope:RecordScope){}
  declare(row:Row){
    const p=shape(row,"#[rustc_intrinsic] pub const fn @fn<@t:Copy>(@x:@t)->u32;");
    const b=p&&this.scope.find([p.fn]);
    if(!p||["Copy","u32"].includes(typeName(p.t))||!["ctlz","cttz"].includes(p.fn)||this.counters.has(p.fn)||b?.owner!==this.scope||
       b.name!==p.fn||b.kind!=="fn"||b.intrinsic?.join(" ")!==row.join(" ")||
       !this.scope.prelude("Copy")||!this.scope.primitive("u32"))
      throw SyntaxError("unverified integer intrinsic");
    this.counters.add(p.fn);
  }
  bind(u:Use){
    if(u.glob||u.extern||u.selfImport||u.vis)return false;
    const b=this.scope.find(u.path),local=this.scope.find([u.local]);
    if(!b||!local||b.name!=="black_box"||b.owner!==local.owner||b.name!==local.name||
       b.external!==local.external)return false;
    if(b.intrinsic){
      if(!shape(b.intrinsic,"#[rustc_intrinsic] pub const fn black_box<@t>(@x:@t)->@t;"))return false;
    }else if(!/^(?:std|core)::intrinsics::black_box$/.test(b.external??""))return false;
    const name=typeName(u.local);
    if(this.boxes.has(name)||this.counters.has(name)||["libc","start","u8","i32","u32","i64","u64","i128","u128","BitCount","main"].includes(name))
      throw SyntaxError("shadowed intrinsic");
    this.boxes.add(name);
    return true;
  }
  isBox(name:string){return this.boxes.has(name);}
  box(name:string){
    if(!this.boxes.has(name))throw SyntaxError("unverified intrinsic "+name);
    this.used.add(name);
  }
  imports(){
    if(this.used.size!==this.boxes.size)throw SyntaxError("unconsumed intrinsic");
    const names=[...this.boxes].map(s=>s==="black_box"?s:"black_box as "+s);
    return this.counters.size?[...names,...this.counters,"type BitCount"]:names;
  }
  exports(){
    return this.counters.size?"\nexport { "+[...this.counters].join(", ")+" };":"";
  }

  // Rust return in a macro leaves the *enclosing* function. In a tail
  // sequence of calls returning i32, undefined means fall through. JS ??
  // stops on every actual return value, including 0, in source order.
  control(row:Row,reserved:Set<string>){
    if(!this.counters.size)return;
    for(const name of [...this.counters,...this.boxes,"BitCount","i32","u32"]){
      if(reserved.has(name))throw SyntaxError("shadowed intrinsic access");
      reserved.add(name);
    }
    const macros=new Map<string,BlockTemplate>(),slots:Slots=new Map();
    const lines:(string|BlockTemplate)[]=[],tail:Row=[];
    let i=0;
    for(;i<row.length;){
      if(row[i].startsWith("//")){lines.push(row[i++]);continue;}
      if(row[i]==="macro_rules"&&row[i+1]==="!"&&row[i+3]==="{"){
        const key=typeName(row[i+2]),end=groupEnd(row,i+3);
        if(reserved.has(key)||macros.has(key)||slots.has(key))throw SyntaxError("shadowed block macro");
        const macro=new BlockTemplate(key,row.slice(i+4,end-1));
        macros.set(key,macro);
        lines.push(macro);
        i=end;
      }else if(row[i]==="let"&&row[i+1]==="mut"){
        const key=typeName(row[i+2]),end=row.indexOf(";",i);
        if(row[i+3]!=="="||reserved.has(key)||macros.has(key)||slots.has(key)||end<0)
          throw SyntaxError("invalid mutable slot");
        const initial=signed(row.slice(i+4,end));
        slots.set(key,magnitude(initial));
        lines.push("let "+key+" = {v: "+initial+"};");
        i=end+1;
      }else break;
    }
    let count=0;
    while(i<row.length){
      if(row[i].startsWith("//")){tail.push(row[i++]);continue;}
      const macro=macros.get(row[i]);
      if(!macro)break;
      if(row[i+1]!=="!"||row[i+2]!=="(")throw SyntaxError("expected block macro call");
      const end=groupEnd(row,i+2);
      if(row[end]!==";")throw SyntaxError("missing macro terminator");
      const call=new CountCall(this,macro,slots,row.slice(i+3,end-1));
      tail.push(call.emit()+" ??");
      i=end+1;
      count++;
    }
    if(!count||[...macros.values()].some(m=>!m.code))throw SyntaxError("unused block macro");
    const last=row.slice(i);
    tail.push((last.length===1&&slots.has(last[0])?last[0]+".v":String(signed(last)))+";");
    lines.push("return "+tail[0]+"\n"+indent(tail.slice(1).join("\n")));
    return "{\n"+indent(lines.map(t=>typeof t==="string"?t:t.code!).join("\n"))+"\n}";
  }
}

class CountCall {
  private captures=new Map<string,Capture>();
  constructor(private env:CountIntrinsics,private macro:BlockTemplate,private slots:Slots,args:Row){
    const rows=macro.match(args);
    let i=0;
    for(const [key,part] of macro.formals)this.captures.set("$"+key,{row:rows[i++],part});
  }
  private use(key:string,role:Role){
    const c=this.captures.get(key);
    if(!c||c.role&&c.role!==role)throw SyntaxError("invalid intrinsic operand "+key);
    c.role=role;
    return c.row[0];
  }
  private input(row:Row):{code:string;width:string}{
    if(row.length===1){
      const key=row[0];
      this.use(key,"word");
      // '$' cannot occur within a Rust identifier, so type metadata
      // cannot collide with an ordinary capture name.
      return {code:key,width:key+"$bits"};
    }
    if(row[1]!=="("||groupEnd(row,1)!==row.length)throw SyntaxError("invalid integer input");
    this.env.box(row[0]);
    const x=this.input(row.slice(2,-1));
    return {...x,code:row[0]+"("+x.code+")"};
  }
  private count(row:Row){
    if(row.length===1){this.use(row[0],"result");return row[0];}
    if(row[1]!=="("||groupEnd(row,1)!==row.length)throw SyntaxError("invalid bit count");
    const key=row[0];
    if(!this.env.counters.has(this.use(key,"function")))throw SyntaxError("unexpected intrinsic");
    const input=this.input(row.slice(2,-1));
    return key+"("+input.code+", "+input.width+")";
  }
  private result(row:Row){
    if(row.length===1&&this.captures.has(row[0])){
      this.use(row[0],"place");
      return row[0]+".v";
    }
    return String(signed(row));
  }
  private body(){
    const row=this.macro.body,lines:Row=[];
    let branches=0;
    for(let i=0;i<row.length;){
      const key=row[i];
      if(key.startsWith("//")){lines.push(key);i++;continue;}
      if(key==="if"){
        const open=row.indexOf("{",i+1),end=groupEnd(row,open);
        const op=row.findIndex((t,k)=>k>i&&k<open&&["==","!="].includes(t));
        if(op<0||row[open+1]!=="return")throw SyntaxError("expected an early numeric return");
        const left=this.count(row.slice(i+1,op)),right=this.count(row.slice(op+1,open));
        const ret=this.result(row.slice(open+2,end-(row[end-2]===";"?2:1)));
        lines.push("if ("+left+" "+row[op]+"= "+right+") {\n    return "+ret+";\n}");
        branches++;i=end;
      }else{
        const op=row[i+1],end=row.indexOf(";",i);
        if(!["+","-"].includes(op)||row[i+2]!=="="||end<0)throw SyntaxError("unsupported integer update");
        const place=this.use(key,"place"),previous=this.slots.get(place);
        if(previous===undefined)throw SyntaxError("missing mutable integer");
        // Reject any possible overflow on a path reaching this write.
        // Keep every update and every comparison in the emitted function.
        const value=signed(row.slice(i+3,end)),next=previous+magnitude(value);
        if(next>0x7fff_ffffn)throw SyntaxError("possible integer overflow");
        this.slots.set(place,next);
        lines.push(key+".v "+op+"= "+value+";");
        i=end+1;
      }
    }
    if(!branches)throw SyntaxError("expected a conditional return");
    return "{\n"+indent(lines.join("\n"))+"\n}";
  }
  emit(){
    const body=this.body(),params:Row=[],args:Row=[];
    for(const [key,{role,row,part}] of this.captures){
      if(role==="function"||role==="place"){
        if(row.length!==1||part!=="ident"||(role==="function"?!this.env.counters.has(row[0]):!this.slots.has(row[0])))
          throw SyntaxError("expected intrinsic or local binding");
        params.push(key+": "+(role==="function"?"BitCount":"{v: i32}"));
        args.push(row[0]);
      }else{
        const n=wordLiteral(row);
        if(!role||!n?.type||!/^u(8|16|32|64|128)$/.test(n.type)||!["expr","literal"].includes(part))
          throw SyntaxError("expected a typed unsigned literal");
        if(role==="word"){
          params.push(key+": bigint",key+"$bits: number");
          args.push(n.code,n.type.slice(1));
        }else{
          if(n.type!=="u32")throw SyntaxError("mismatched bit count");
          params.push(key+": u32");
          args.push(n.code.slice(0,-1)+" as u32");
        }
      }
    }
    this.macro.render("function "+this.macro.name+"("+params.join(", ")+") "+body);
    return this.macro.name+"("+args.join(", ")+")";
  }
}
