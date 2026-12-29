import {bind,inside,print,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function intervalTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["WrappingRange","Size","Align"].every(k=>tokens.includes(k)))return;
  const {items,header,imports,footer}=sections(tokens);
  if(!bind(imports,"use super::*;")||!items.length)return;
  const ctx=resolver.recordIndex(),s=ctx.scope;
  const b=s.find(["super","WrappingRange"]),a=s.find(["super","Align"]),z=s.find(["super","Size"]);
  need(a?.owner===s.parent?.()&&a?.owner.id==="rustc_abi"&&a.kind==="struct"&&a.name==="Align"&&
    z?.owner===a.owner&&z.kind==="struct"&&z.name==="Size"&&b?.kind==="struct"&&b.name==="WrappingRange"&&
    b.owner.local&&b.owner.parent?.()===a.owner,"interval test dependencies");
  signature(b.owner,"pub struct WrappingRange{pub start:u128,pub end:u128,}");
  signature(b.owner,"pub fn smallest_range_containing(values:impl IntoIterator<Item=u128>,size:Size,)->Option<Self>");
  signature(b.owner,"pub fn contains_range(&self,other:Self,size:Size)->bool");
  const interval=ctx.load(b.owner);
  need(interval?.includes("export class WrappingRange{")&&interval.includes("public static smallest_range_containing(")&&
    interval.includes("public contains_range(")&&interval.includes('from "@/rustc_abi/scalars"'),"unavailable range methods");
  const out=[...header,'import {WrappingRange} from "'+ctx.relative(b.owner)+'";',
    'import {Align,Size} from "@/rustc_abi/scalars";',
    'import {assert,assert_eq,unwrap,None,u64,u128,integer_range,should_panic} from "@rc2ts/compat";'];
  const names=["WrappingRange","Align","Size","assert","assert_eq","unwrap","None","u64","u128","iter","integer_range","should_panic","BigInt","Array"];
  for(const item of items){
    const h=bind(item.body,"#[test]fn @name()@@body")??
      read(item.body,"#[test]#[should_panic(expected=@@message)] fn @name()@@body");
    const name=typeName(h.name[0]);
    names.push(name);distinct(names);
    let code=client(inside(h.body),names);
    if(h.message){
      const text=stringToken(h.message[0]);need(text,"expected panic message");
      code="should_panic(()=>{\n"+indent(code)+"\n},"+JSON.stringify(text)+");";
    }
    out.push(...item.docs,...item.comments,"export function "+name+"(){",indent(code),"}");
  }
  return [...out,...footer,""].join("\n");
}

// Only exact integer syntax is accepted. Avoid Number entirely when
// constructing Rust values, even for a literal fitting into u64.
function numberOf(row:Row,signed=false,bits=128){
  const neg=signed&&row[0]==="-";
  const t=row[Number(neg)];
  need(row.length===1+Number(neg)&&/^(?:0x[\da-fA-F_]+|[0-9][0-9_]*)(?:i128)?$/.test(t)&&
    (signed||!t.endsWith("i128")),"expected integer");
  const raw=t.replace(/i128$/,"").replaceAll("_","");
  const value=BigInt(raw)*(neg?-1n:1n);
  const limit=1n<<BigInt(bits-Number(signed));
  need(value>=-limit&&value<limit,"integer outside source type");
  return {value,ts:(raw.startsWith("0x")?(neg?"-":"")+raw:value.toString())+"n"};
}
function scalar(t:Row){
  if(bind(t,"u128::MAX"))return "u128.MAX";
  if(bind(t,"i64::MIN.cast_unsigned().into()"))return "BigInt.asUintN(64,-(1n<<63n))";
  const cast=bind(t,"(@@@x).cast_unsigned()");
  if(cast){
    need(cast.x.at(-1)?.endsWith("i128"),"ambiguous signed type");
    return "BigInt.asUintN(128,"+numberOf(cast.x,true).ts+")";
  }
  return numberOf(t).ts;
}
function interval(t:Row,signed=false,shift=false){
  const i=t.findIndex(w=>w===".."||w==="..=");
  need(i>0,"expected integer range");
  const a=numberOf(t.slice(0,i),signed),b=numberOf(t.slice(i+1+Number(t[i+1]==="=")),signed),inclusive=t[i]==="..="||t[i+1]==="=";
  need(b.value-a.value<=65536n,"large range materialization");
  if(shift)need(a.value<=127n&&b.value<=(inclusive?127n:128n),"u128 shift overflow");
  return "integer_range("+a.ts+","+b.ts+(inclusive?",true":"")+")";
}
function values(t:Row):string{
  if(t[0]==="["){
    const v=inside(t,"[");
    const rep=bind(v,"@@element;@@count");
    if(rep){
      const n=numberOf(rep.count,false,64).value;need(n<=65536n,"large array repeat");
      return "Array<bigint>("+n+").fill("+scalar(rep.element)+")";
    }
    need(v.length,"untyped empty array");
    return "["+parts(v,true).map(scalar).join(",")+"]";
  }
  const shift=bind(t,"(@@@range).map(|@n|1<<@n)");
  if(shift)return interval(shift.range,false,true)+print(shift,".map(@n=>1n<<BigInt(@n))");
  const cast=bind(t,"(@@@range).map(i128::cast_unsigned)");
  if(cast)return interval(cast.range,true)+".map(x=>BigInt.asUintN(128,x))";
  const c=bind(t,"(@@@lhs).chain(@@rhs)")??bind(t,"std::iter::chain(@@lhs,@@rhs)");
  if(c)return values(c.lhs)+".concat("+values(c.rhs)+")";
  return interval(t);
}
function client(t:Row,names:string[]){
  const c=new MethodSyntax(t),out:string[]=[];
  const sizes=new Set<string>(),ranges=new Set<string>();
  function range(r:Row){
    if(r.length===1&&ranges.has(r[0]))return r[0];
    const a=read(r,"WrappingRange{start:@@@start,end:@@@end}");
    return "new WrappingRange("+scalar(a.start)+","+scalar(a.end)+")";
  }
  let helper="";
  if(c.accept("#","[","track_caller","]","fn")){
    helper=typeName(c.take());
    const a=read(c.group("("),"@x:impl IntoIterator<Item=u128>,@bytes:u64,start:u128,end:u128");
    distinct([...names,helper,a.x[0],a.bytes[0],"start","end","actual"]);
    read(c.group("{"),"assert_eq!(WrappingRange::smallest_range_containing(@x,Size::from_bytes(@bytes)),Some(WrappingRange{start,end}),);",a);
    out.push(print(a,"function "+helper+"(@x:Iterable<u128>,@bytes:u64,start:u128,end:u128){\n"+
      "    let actual=WrappingRange.smallest_range_containing(@x,Size.from_bytes(@bytes));\n"+
      "    assert(actual!==None&&actual.start===start&&actual.end===end);\n}"));
  }
  while(c.peek()){
    if(c.accept("let")){
      const id=typeName(c.take());distinct([...names,...sizes,...ranges,...(helper?[helper]:[]),id]);
      c.need("=");
      const expr:Row=[];
      while(!c.accept(";"))expr.push(c.take());
      const a=bind(expr,"Size::from_bytes(@@n)");
      if(a){
        sizes.add(id);
        out.push("let "+id+"=Size.from_bytes("+numberOf(a.n,false,64).ts+");");
      }else{
        out.push("let "+id+"="+range(expr)+";");
        ranges.add(id);
      }
      continue;
    }
    if(c.accept("assert","!")){
      const test=new MethodSyntax(c.group("("));
      const neg=test.accept("!"),id=test.take();need(ranges.has(id),"unbound interval");
      test.need(".","contains_range");
      const args=parts(test.group("("),true);
      need(args.length===2&&args[1].length===1&&sizes.has(args[1][0]),"expected interval size");
      out.push("assert("+(neg?"!":"")+id+".contains_range("+range(args[0])+","+args[1][0]+"));");
      test.done();
    }else if(c.accept("assert_eq","!")){
      const body=c.group("(");
      const a=bind(body,"Align::@constant,Align::from_bytes(@@n).unwrap()");
      if(a){
        need(["ONE","FOUR","EIGHT","MAX"].includes(a.constant[0]),"missing alignment constant");
        out.push(print(a,"assert_eq(Align.@constant.bytes(),unwrap(Align.from_bytes(")+numberOf(a.n,false,64).ts+")).bytes());");
      }else{
        const n=read(body,"WrappingRange::smallest_range_containing([],Size::from_bytes(@@n)),None");
        out.push("assert_eq(WrappingRange.smallest_range_containing([],Size.from_bytes("+numberOf(n.n,false,64).ts+")),None);");
      }
    }else if(c.accept("WrappingRange","::","smallest_range_containing")){
      const q=read(c.group("("),"@@@data,Size::from_bytes(@@n)");
      out.push("WrappingRange.smallest_range_containing("+values(q.data)+",Size.from_bytes("+numberOf(q.n,false,64).ts+"));");
    }else{
      need(helper&&c.accept(helper),"expected local assertion helper");
      const args=parts(c.group("("),true);
      need(args.length===4,"range test arity");
      out.push(helper+"("+[values(args[0]),numberOf(args[1],false,64).ts,scalar(args[2]),scalar(args[3])].join(",")+");");
    }
    c.need(";");
  }
  return out.join("\n");
}
