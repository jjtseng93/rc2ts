// Type-check the operations of a fixed-width block macro at each call.
// Every successful call must yield the same TS function body. In particular
// no literal argument is substituted into, or folded out of, the body.
import {close,parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import type {Use} from "./use";

type Role="integer"|"pointer"|"word"|"atomic"|"cell"|"nonzero"|"slice"|"byte_ptr"|"bool"|"unit";
export type Term={kind:Role;type:string;code:string;literal?:bigint;negative?:boolean};
export const integer=/^[ui](?:8|16|32|64|128|size)$/;
const atomic=/^Atomic([UI])(8|16|32|64|size)$/;
export const bits=(type:string)=>type.endsWith("size")?64:Number(type.slice(1));

export function width(value:Term,type:string):Term{
  if(!integer.test(type)||value.kind!=="integer"||value.type&&value.type!==type)
    throw SyntaxError("mismatched integer type "+type);
  if(value.literal!==undefined){
    const fit=type[0]==="u"?BigInt.asUintN:BigInt.asIntN;
    if(type[0]==="u"&&value.negative||fit(bits(type),value.literal)!==value.literal)throw SyntaxError("out of range for "+type);
  }
  return {...value,type};
}

export function wordLiteral(row:Row):Term|undefined{
  const neg=row[0]==="-";
  if(row.length!==(neg?2:1))return;
  const n=/^(0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*)([ui](?:8|16|32|64|128|size))?$/.exec(row.at(-1)!);
  if(!n)return;
  const digits=n[1].replaceAll("_","");
  if(/^0[xob]$/.test(digits)||neg&&n[2]?.startsWith("u"))throw SyntaxError("invalid integer literal");
  const literal=(neg?-1n:1n)*BigInt(digits);
  // Rust accepts repeated separators, trailing separators and decimal
  // leading zeroes. Retain source spelling where JS also accepts it.
  const raw=n[1].replace(/^0([xob])_+/,"0$1").replace(/_+$/,"").replace(/_{2,}/g,"_");
  const code=(neg?"-":"")+(/^0[_\d]/.test(raw)?BigInt(digits).toString():raw)+"n";
  const out:Term={kind:"integer",type:n[2]??"",code,literal,negative:neg};
  return out.type?width(out,out.type):out;
}

function external(scope:RecordScope,path:Row){
  const b=scope.find(path);
  if(b?.external)return b.external;
  const v=scope.variant(path);
  if(v&&v.name==="Ordering"&&v.variant==="SeqCst"&&!v.owner.local)
    return v.owner.id+"::Ordering::SeqCst";
}

// A std reexport may resolve to a core definition when the library
// source tree is available. Require the use and its alias to agree.
function imported(scope:RecordScope,u:Use,local:boolean){
  if(u.vis||u.glob||u.selfImport||u.extern)throw SyntaxError("expected named value import");
  const path=external(scope,u.path);
  if(!path||(local?scope.find([u.local])||["std","core"].includes(u.local):external(scope,[u.local])!==path))
    throw SyntaxError("unverified numeric import "+u.local);
  const native=path.replace(/^(?:std|core)::/,"");
  if(native===path)throw SyntaxError("nonstandard numeric import");
  if(native==="hint::black_box")return "black_box";
  if(native==="intrinsics::compare_bytes")return "compare_bytes";
  if(native==="mem::transmute"||native==="intrinsics::transmute")return "transmute";
  if(native==="num::NonZero"||native==="num::nonzero::NonZero")return "NonZero";
  if(native==="sync::atomic::Ordering::SeqCst")return "SeqCst";
  const a=native.match(/^sync::atomic::(\w+)$/)?.[1];
  if(a&&atomic.test(a))return a;
  throw SyntaxError("unsupported numeric import "+path);
}

export class WordBindings {
  readonly imports=new Map<string,string>();
  readonly used=new Set<string>();
  readonly reserved=new Set<string>(["main","Math","BigInt"]);
  constructor(readonly scope:RecordScope,readonly cfg:ReadonlySet<string>,uses:Use[],local=false){
    for(const u of uses)this.bind(imported(scope,u,local),typeName(u.local));
    if(!cfg.has("target_pointer_width=64"))throw SyntaxError("unsupported pointer width");
  }
  private bind(id:string,key:string){
    if(this.reserved.has(key)||this.imports.has(key))throw SyntaxError("duplicate numeric import "+key);
    this.imports.set(key,id);
    return key;
  }
  use(id:string,key=id){
    if(!this.imports.has(key))this.bind(id,key);
    if(this.imports.get(key)!==id)throw SyntaxError("shadowed numeric binding "+key);
    this.used.add(key);
    return key;
  }
  primitive(key:string){
    if(!integer.test(key)||!this.scope.primitive(key))throw SyntaxError("expected an integer type "+key);
    return this.use(key);
  }
  // A block macro may read its expr parameter more than once. A float
  // cast is an expression thunk, not a precomputed integer argument.
  deferred(row:Row){
    const key=row[0],id=this.imports.get(key);
    if((id!=="black_box"&&id!=="box")||row[1]!=="("||groupEnd(row,1)!==row.length-2||row.at(-2)!=="as")
      throw SyntaxError("unsupported deferred numeric expression");
    if(id==="black_box"&&this.used.has(key))throw SyntaxError("mixed eager and deferred intrinsic");
    const target=this.primitive(row.at(-1)!),args=row.slice(2,-3);
    let value:string;
    const f=(name:string)=>{
      if(!/^f(32|64)$/.test(name)||!this.scope.primitive(name))throw SyntaxError("expected primitive float");
      return name;
    };
    if(args.length===3&&args[1]==="::"&&["MIN","MAX","NAN","INFINITY","NEG_INFINITY"].includes(args[2])){
      value=this.use(f(args[0]))+"."+args[2];
    }else{
      const neg=args[0]==="-",literal=args.at(-1)?.match(/^(0|[1-9]\d*)(\.\d+)?(f32|f64)$/);
      if(!literal||args.length!==1+Number(neg))throw SyntaxError("expected a typed float literal");
      const type=f(literal[3]),text=(neg?"-":"")+literal[1]+(literal[2]??"");
      // Avoid double rounding of a long decimal through a JS Number.
      if(type==="f32"&&Math.fround(Number(text))!==Number(text)||!Number.isFinite(Number(text)))
        throw SyntaxError("unsupported rounded float literal");
      value=type==="f32"?"Math.fround("+text+")":text;
    }
    this.imports.set(key,"box");
    return {type:target,code:this.use("box",key)+"("+value+").as("+target+")"};
  }
  argument(key:string):Term{
    const id=this.imports.get(key);
    const a=id&&atomic.exec(id);
    if(a){
      const type=a[1].toLowerCase()+a[2];
      if(!this.cfg.has("target_has_atomic="+(a[2]==="size"?"ptr":a[2])))throw SyntaxError("atomic width unavailable");
      return {kind:"atomic",type,code:this.use(id!,key)};
    }
    return {kind:"word",type:key,code:this.primitive(key)};
  }
}

export class WordBody {
  constructor(readonly env:WordBindings,readonly locals=new Map<string,Term>()){}
  private descriptor(key:string){
    const term=this.locals.get(key)??this.env.argument(key);
    if(term.kind!=="word")throw SyntaxError("expected an integer name");
    return term;
  }
  private order(row:Row){
    if(row.length!==1||this.env.imports.get(row[0])!=="SeqCst"||this.locals.has(row[0]))
      throw SyntaxError("expected a sequentially consistent ordering");
    return this.env.use("SeqCst",row[0]);
  }
  private operation(row:Row,unsafe:boolean,expected?:Term):Term{
    const token=row[0],arg=this.locals.get(token),id=this.env.imports.get(token);
    if(arg&&row.length===1&&arg.kind!=="word"&&arg.kind!=="atomic"&&arg.kind!=="cell")return arg;
    const literal=wordLiteral(row);
    if(literal)return literal;
    if(token==="("&&groupEnd(row,0)===row.length){
      const x=this.expr(row.slice(1,-1),unsafe,expected);
      return {...x,code:"("+x.code+")"};
    }
    if(token==="unsafe"&&!unsafe&&row[1]==="{"&&groupEnd(row,1)===row.length){
      if(!row.some(t=>this.env.imports.get(t)==="transmute"))throw SyntaxError("unverified unsafe block");
      return this.expr(row.slice(2,-1),true,expected);
    }
    if(row[1]==="::"&&row.length===3&&["MIN","MAX"].includes(row[2])){
      const d=this.descriptor(token);
      return {kind:"integer",type:d.type,code:d.code+"."+row[2]};
    }
    if(row[1]==="::"&&row[2]==="new"&&row[3]==="("&&groupEnd(row,3)===row.length){
      const d=arg??this.env.argument(token);
      if(d.kind!=="atomic")throw SyntaxError("expected an atomic integer");
      const init=width(this.expr(row.slice(4,-1),unsafe),d.type);
      return {kind:"cell",type:d.type,code:d.code+".new("+init.code+")"};
    }
    if(arg?.kind==="cell"&&row[1]==="."&&row[3]==="("&&groupEnd(row,3)===row.length){
      const fn=row[2],args=parts(row.slice(4,-1),true);
      const load=fn==="load";
      if(load?args.length!==1:!["fetch_max","fetch_min"].includes(fn)||args.length!==2)
        throw SyntaxError("unsupported atomic operation");
      const prefix=load?"":width(this.expr(args[0],unsafe),arg.type).code+", ";
      return {kind:"integer",type:arg.type,code:arg.code+"."+fn+"("+prefix+this.order(args.at(-1)!)+")"};
    }
    if(!arg&&id==="black_box"&&row[1]==="("&&groupEnd(row,1)===row.length){
      const value=this.expr(row.slice(2,-1),unsafe,expected);
      if(!["integer","pointer","nonzero","slice"].includes(value.kind))throw SyntaxError("unsupported opaque value");
      return {...value,code:this.env.use(id,token)+"("+value.code+")"};
    }
    if(!arg&&id==="NonZero"&&row[1]==="::"&&row[2]==="<"&&close(row,2)===4&&
       row[5]==="::"&&row[6]==="new"&&row[7]==="("){
      const end=groupEnd(row,7);
      if(row.slice(end).join(" ")!==". unwrap ( )")throw SyntaxError("expected NonZero::new(...).unwrap()");
      const d=this.descriptor(row[3]);
      if(d.type[0]!=="u")throw SyntaxError("expected unsigned NonZero");
      const val=width(this.expr(row.slice(8,end-1),unsafe),d.type);
      const call=this.env.use(id,token)+".new("+val.code+", "+d.code+".BITS)";
      return {kind:"nonzero",type:d.type,code:this.env.use("unwrapOption")+"("+call+")"};
    }
    if(!arg&&id==="transmute"&&unsafe){
      let start=1,target=expected,types="";
      if(row[1]==="::"&&row[2]==="<"){
        const end=close(row,2),args=parts(row.slice(3,end));
        if(args.length!==2||args[0].join(" ")!=="* const ( )"||args[1].length!==1)
          throw SyntaxError("unverified transmute arguments");
        target=this.descriptor(args[1][0]);
        types="<"+this.env.use("$const")+"<void>, "+target.code+">";
        start=end+1;
      }
      if(!target||row[start]!=="("||groupEnd(row,start)!==row.length)
        throw SyntaxError("missing transmute destination");
      const src=this.expr(row.slice(start+1,-1),true);
      if(types?src.kind!=="pointer"||!["usize","isize"].includes(target.type):
         src.kind!=="nonzero"||src.type!==target.type)throw SyntaxError("mismatched transmute");
      const code=this.env.use(id,token)+types+"("+src.code+", "+target.code+")";
      return {kind:"integer",type:target.type,code};
    }
    throw SyntaxError("unverified numeric expression "+row.slice(0,4).join(" "));
  }
  protected expr(row:Row,unsafe=false,expected?:Term):Term{
    let split=-1;
    for(let i=0;i<row.length;i++){
      const t=row[i];
      if(["(","[","{"].includes(t)){i=groupEnd(row,i)-1;continue;}
      if(t==="<"&&row[i-1]==="::"){i=close(row,i);continue;}
      if(t===">"&&row[i+1]===">"||t==="/"||t==="%"){
        if(split!==-1)throw SyntaxError("compound integer expression requires parentheses");
        split=i;
      }
    }
    if(split!==-1){
      const shift=row[split]===">",op=shift?">>":row[split];
      const a=this.expr(row.slice(0,split),unsafe),b=this.expr(row.slice(split+(shift?2:1)),unsafe);
      const type=a.type||expected?.type||(!shift&&b.type)||"i32";
      width(a,type);width(b,shift?b.type||"i32":type);
      if(b.literal===undefined||(shift?b.literal<0n||b.literal>=bits(type):b.literal===0n||b.literal===-1n))
        throw SyntaxError("unchecked divisor or shift count");
      // Rust permits a shift count of a different integer type. JS needs
      // two bigints. Re-establish that domain for a dynamic count even
      // when linked callers pass other types through the same black_box.
      const rhs=shift&&!wordLiteral(row.slice(split+2))?"BigInt("+b.code+")":b.code;
      return {kind:"integer",type,code:a.code+" "+op+" "+rhs};
    }
    if(row.length>5&&row.slice(-5).join(" ")==="as * const ( )"){
      const value=width(this.expr(row.slice(0,-5),unsafe),"usize");
      return {kind:"pointer",type:"usize",code:value.code+" as "+this.env.use("$const")+"<void>"};
    }
    return this.operation(row,unsafe,expected);
  }
  statement(row:Row){
    if(row[0]==="const"&&row[2]===":"&&row[4]==="="){
      const key=typeName(row[1]);
      if(this.locals.has(key)||this.env.imports.has(key)||this.env.reserved.has(key))
        throw SyntaxError("shadowed numeric constant");
      const target=this.descriptor(row[3]),rhs=row.slice(5);
      if(!wordLiteral(rhs)&&(rhs.length!==1||!rhs[0].startsWith("$")))
        throw SyntaxError("unverified constant expression");
      const value=width(this.expr(rhs,false,target),target.type);
      this.locals.set(key,{...value,code:key});
      return "const "+key+" = "+target.code+".check("+value.code+");";
    }
    if(row[0]==="let"){
      const name=typeName(row[1]),eq=row.indexOf("=");
      if(eq!==2&&(eq!==4||row[2]!==":")||this.locals.has(name)||this.env.imports.has(name)||this.env.reserved.has(name))
        throw SyntaxError("unsupported numeric binding");
      const hint=eq===4?this.descriptor(row[3]):undefined;
      let value=this.expr(row.slice(eq+1),false,hint);
      if(hint)value=width(value,hint.type);
      else if(value.kind==="integer"&&!value.type)value=width(value,"i32");
      if(!["integer","pointer","cell"].includes(value.kind))throw SyntaxError("unsupported numeric value");
      this.locals.set(name,{...value,code:name});
      return "const "+name+(hint?": bigint":"")+" = "+value.code+";";
    }
    if(row[0]==="assert_eq"&&row[1]==="!"&&row[2]==="("&&groupEnd(row,2)===row.length&&
       this.env.scope.prelude("assert_eq")&&!this.env.scope.macro(["assert_eq"])){
      const args=parts(row.slice(3,-1),true);
      if(args.length!==2)throw SyntaxError("expected two assertion operands");
      const lhs=this.expr(args[0]),rhs=this.expr(args[1]),type=lhs.type||rhs.type||"i32";
      width(lhs,type);width(rhs,type);
      return this.env.use("assert_eq")+"("+lhs.code+", "+rhs.code+");";
    }
    throw SyntaxError("unsupported numeric statement");
  }
}
