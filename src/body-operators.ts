// Operators are checked on Rust terms, before choosing the JS operator.
// A suffix affects coercions even when the JS value itself is a number.
import {decodeRustBytes,decodeRustString} from "./unescape";
import {stringToken} from "./record-code";
import {ensure} from "./body-inputs";
import {big,bool,integer,numeric,term,same,str,unit,value,type BodyValues,type Term,type Value} from "./body-values";

export function rustLiteral(token:string,expected?:Term,negative=false):Value{
  const text=stringToken(token);
  if(text!==undefined&&!negative)return value({...str,borrow:"shared"},JSON.stringify(text));
  if(!negative&&(token==="true"||token==="false"))return value(bool,token);
  if(!negative&&/^(?:b)?'/.test(token)){
    const bytes=token.startsWith("b"),ch=bytes?decodeRustBytes(token.slice(2,-1)):decodeRustString(token.slice(1,-1));
    const cp=ch.codePointAt(0);
    ensure(cp!==undefined&&String.fromCodePoint(cp)===ch&&(!bytes||cp<256),"invalid scalar literal");
    if(bytes)return value(term("u8"),String(cp));
    const escaped=JSON.stringify(ch).slice(1,-1).replaceAll('\\"','"').replaceAll("'","\\'");
    return value(term("char"),"'"+escaped+"'");
  }
  const match=/^(0[xX][\da-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?[\d_]+)?)([iu](?:8|16|32|64|128|size)|f32|f64)?$/.exec(token);
  ensure(match,"invalid numeric literal "+token);
  const raw=match[1].replaceAll("_","");
  const fractional=!/^0[box]/i.test(raw)&&/[.eE]/.test(raw);
  const n=match[2]??(expected&&numeric(expected.name)?expected.name:fractional?"f64":"i32");
  const sign=negative?"-":"";
  if(integer(n)){
    ensure(!fractional,"integer expected");
    const amount=BigInt(raw)*(negative?-1n:1n);
    const width=n.endsWith("size")?64:Number(n.slice(1));
    ensure((n.startsWith("u")?BigInt.asUintN(width,amount):BigInt.asIntN(width,amount))===amount,"integer overflow "+token);
    if(!big(n))ensure(Number.isSafeInteger(Number(amount)),"integer literal outside JS safe range");
    return value(term(n),sign+raw+(big(n)?"n":""));
  }
  return value(term(n),n==="f32"?"Math.fround("+sign+raw+")":sign+raw);
}
// A bare integer initializer defaults to i32 only when no earlier use
// provides its width. Once observed, a binding cannot change representation.
const preferred=new WeakMap<Value,{select:(t:Term)=>void;compare:(literal:string)=>boolean;pending:()=>boolean}>();
export function integerLocal(ts:string,mutable:boolean,literal:string,...alternatives:string[]):Value{
  let resolved:Term|undefined;
  const local:Value={ts,mutable,get type(){return resolved??=term("i32");}};
  preferred.set(local,{
    pending:()=>!resolved,
    select(t){
      if(!resolved&&integer(t.name)&&!big(t.name)&&!t.word&&!t.parameter&&!t.borrow&&!t.def&&!t.binding){
        for(const token of alternatives)rustLiteral(token,t);
        resolved=rustLiteral(literal,t).type;
      }
    },
    compare(token){
      if(resolved)return false;
      alternatives.push(token);
      return true;
    },
  });
  return local;
}
export function expectInteger(v:Value,t:Term){
  preferred.get(v)?.select(t);
}
export function pendingInteger(v:Value){
  return preferred.get(v)?.pending()??false;
}
// The comparison itself is independent of the integer width. Retain
// the literal constraint until a call or assignment determines that width.
export function compareInteger(v:Value|undefined,token:string){
  if(!v||!/^\d[\d_]*$/.test(token)||Number(token.replaceAll("_",""))>0x7fffffff||
      !preferred.get(v)?.compare(token))return;
  return rustLiteral(token).ts;
}
// A u64 result can return to the JS usize domain only when the
// expression proves the conversion exact. A remainder is smaller than
// its non-zero divisor. Do not propagate this fact through a mutable
// binding, a function return, or arbitrary arithmetic.
type Sized=Value&{exactIndex?:true};
export function castNumber(v:Sized,target:Term){
  const from=v.type.name,to=target.name;
  ensure((numeric(from)||from==="char"||from==="bool")&&(numeric(to)||to==="char"),"unsupported scalar cast "+from+" to "+to);
  if(from===to)return v;
  let ts=v.ts;
  if(to==="char"){
    ensure(from==="u8","expected u8 as char");
    return value(target,"String.fromCharCode("+ts+")");
  }
  if(from==="char")ts="("+ts+").codePointAt(0)!";
  else if(from==="bool")ts="Number("+ts+")";
  if(big(to)){
    ensure(!from.startsWith("f"),"float to wide integer cast");
    const result:Sized=value(target,"BigInt.as"+(to[0]==="u"?"Uint":"Int")+"N("+to.slice(1)+", "+(big(from)?ts:"BigInt("+ts+")")+")");
    if(to==="u64"&&!target.word&&from==="usize"&&!v.type.borrow)result.exactIndex=true;
    return result;
  }
  if(to==="f32"||to==="f64"){
    if(big(from))ts="Number("+ts+")";
    return value(target,to==="f32"?"Math.fround("+ts+")":ts);
  }
  if(to==="isize"||to==="usize"){
    if(from==="u64"&&!v.type.word&&to==="usize"&&v.exactIndex)return value(target,"Number("+ts+")");
    ensure(!big(from)&&integer(from)&&(from[0]===to[0]||to==="isize"),"pointer-sized narrowing");
    return value(target,ts);
  }
  const bits=Number(to.slice(1)),uint=to.startsWith("u");
  if(big(from))ts="Number(BigInt.as"+(uint?"Uint":"Int")+"N("+bits+", "+ts+"))";
  else if(from.startsWith("f")){
    const max=2**(bits-Number(!uint));
    ts="Math.max("+(uint?0:-max)+", Math.min("+(max-1)+", Math.trunc("+ts+") || 0))";
  }else if(uint)ts="("+ts+(bits===32?" >>> 0":" & "+(2**bits-1))+")";
  else ts=bits===32?"("+ts+" | 0)":"("+ts+" << "+(32-bits)+" >> "+(32-bits)+")";
  return value(target,ts);
}
export function scalarBinary(lhs:Value,op:string,rhs:Value,space:BodyValues):Value{
  const left=lhs.ts,right=rhs.ts,t=lhs.type,n=t.name;
  const assign=op==="="||op.endsWith("=")&&!["==","!=","<=",">="].includes(op);
  const arith=assign?op.slice(0,-1):op;
  ensure(same(t,rhs.type)||(["<<",">>"].includes(arith)&&integer(n)&&integer(rhs.type.name)),
    "E0308 incompatible operands "+n+" "+op+" "+rhs.type.name);
  if(assign)ensure(lhs.mutable,"E0594 cannot assign to immutable binding "+left);
  const expr=(sign:string,ty:Term=t,a=left,b=right)=>value(assign?unit:ty,a+" "+sign+(assign?"=":"")+" "+b);
  if(assign&&lhs.assign){
    ensure(!arith,"unsupported compound assignment through index");
    return value(unit,lhs.assign(right));
  }
  if(!arith)return expr("");
  // An atomic machine word must retain every bit when it leaves the cell.
  // Preserve checked arithmetic only on this separate bigint representation.
  if(t.word&&["<<",">>","+","-","*"].includes(arith)){
    ensure(rhs.type.word,"word operation on a different integer type");
    if(assign)ensure(/^[\w$]+(?:\.[\w$]+)*$/.test(left),"unsupported compound assignment place");
    const ts=arith==="<<"||arith===">>"?"usize."+(arith==="<<"?"shl":"shr")+"("+left+", "+right+")":
      "usize.check("+left+" "+arith+" "+right+")";
    return assign?value(unit,left+" = "+ts):value(t,ts);
  }
  if(op==="&&"||op==="||"){
    ensure(n==="bool","expected bool operands");
    return expr(op);
  }
  if(["==","!=","<=",">=","<",">"].includes(op)){
    if(t.indexed==="Idx"){
      if(op==="=="||op==="!=")return expr(op+"=",bool);
      ensure(t.binding?.owner.orderedIndex?.([t.binding.name]),"missing Ord on index key");
      return expr(op,bool);
    }
    if(n==="std.io.ErrorKind"&&!t.binding&&!t.def&&!t.parameter&&(op==="=="||op==="!="))return expr(op+"=",bool);
    if(["std.ffi.OsStr","std.ffi.OsString","std.path.Path","std.path.PathBuf"].includes(n)&&
        !t.binding&&!t.def&&!t.parameter&&(op==="=="||op==="!=")){
      ensure(!!t.borrow===!!rhs.type.borrow,"cannot compare borrowed and owned paths");
      return value(bool,(op==="!="?"!":"")+left+".eq("+right+")");
    }
    ensure(numeric(n)||["str","String","char","bool"].includes(n),"expected scalar comparison "+n);
    if(op==="=="||op==="!=")return expr(op+"=",bool);
    if(n==="char")return expr(op,bool,"("+left+").codePointAt(0)!","("+right+").codePointAt(0)!");
    ensure(numeric(n),"comparison needs an ordering implementation for "+n);
    return expr(op,bool);
  }
  ensure(numeric(n)&&!t.parameter&&!t.binding,"unexpected operand type "+n);
  if(["%","/"].includes(arith)&&integer(n)){
    ensure(!assign||/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(left),"compound integer division place");
    const wide=big(n),signed=n[0]==="i",divide=arith==="/";
    const literal=/^(?:\d+|0x[\da-f]+|0o[0-7]+|0b[01]+)n?$/i.test(right);
    if(literal)ensure(BigInt(right.replace(/n$/,""))!==0n,"unconditional division by zero");
    let ts:string;
    if(literal&&(wide||!signed)){
      // A positive literal cannot overflow. BigInt already truncates.
      const operation=left+" "+arith+" "+right;
      ts=divide&&!wide?"Math.trunc("+operation+")":operation;
    }else{
      // isize is bounded to safe integers on the number path. Its MIN
      // cannot be represented there, and the word path is unsigned.
      const min=signed&&n!=="isize"?-(1n<<BigInt(Number(n.slice(1))-1)):undefined;
      const helper=space.helper((divide?"div":"rem")+(wide?"Big":"Int"));
      ts=helper+"("+left+", "+right+(min===undefined?"":", "+min+(wide?"n":""))+")";
    }
    const result:Sized=assign?value(unit,left+" = "+ts):value(t,ts);
    if(op==="%"&&n==="u64"&&(rhs as Sized).exactIndex)result.exactIndex=true;
    return result;
  }
  if(arith===">>"||arith==="<<"){
    ensure(integer(n)&&!n.endsWith("size")&&integer(rhs.type.name)&&!rhs.type.parameter&&
      !rhs.type.binding&&!rhs.type.def,"unsupported shift type");
    ensure(!assign||/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(left),"compound shift place");
    const width=Number(n.slice(1)),wide=big(n),unsigned=n[0]==="u",shl=arith==="<<";
    let count:string;
    if(/^-?(?:\d+|0x[\da-f]+|0o[0-7]+|0b[01]+)n?$/i.test(right)){
      ensure(right[0]!=="-"&&BigInt(right.replace(/n$/,""))<BigInt(width),"invalid constant shift");
      count=right.replace(/n$/,"")+(wide?"n":"");
    }else{
      count=space.helper("shiftCount")+"("+right+", "+width+", "+shl+")";
      if(wide)count="BigInt("+count+")";
    }
    let ts=left+" "+(shl?"<<":unsigned&&!wide?">>>":">>")+" "+count;
    if(shl){
      if(wide)ts="BigInt.as"+(unsigned?"Uint":"Int")+"N("+width+", "+ts+")";
      else if(unsigned)ts="("+ts+")"+(width===32?" >>> 0":" & "+(2**width-1));
      else if(width<32)ts="("+ts+" << "+(32-width)+" >> "+(32-width)+")";
    }
    return assign?value(unit,left+" = "+ts):value(t,ts);
  }
  if(["|","&","^"].includes(arith)){
    ensure(integer(n)&&!n.endsWith("size")&&big(n)===big(rhs.type.name),"unsupported bit operation");
    const result=expr(arith);
    if(n==="u32"){
      ensure(!assign,"unsigned bit assignment");
      return value(t,"("+result.ts+") >>> 0");
    }
    return result;
  }
  ensure(["+","-","*","/","%"].includes(arith),"unsupported binary operator "+op);
  if(n==="f32"){
    ensure(!assign,"compound single precision operation");
    return value(t,"Math.fround("+expr(arith).ts+")");
  }
  return expr(arith);
}
