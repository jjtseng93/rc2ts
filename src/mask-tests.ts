import {initMask} from "./allocation-mask";
import {bind,inside,read} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function maskTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["InitMask","Size","InitMaskBlocks"].every(k=>tokens.includes(k)))return;
  const {items,header,imports,footer}=sections(tokens);
  if(!bind(imports,"use super::*;use crate::mir::interpret::alloc_range;")||!items.length)return;
  const ctx=resolver.recordIndex(),s=ctx.scope,mask=s.parent?.(),allocation=mask?.parent?.();
  need(mask&&allocation&&definition(s,"super::InitMask","struct",mask.id)===mask&&
    definition(s,"super::InitMaskBlocks","enum",mask.id)===mask&&
    definition(s,"crate::mir::interpret::alloc_range","fn",allocation.id)===allocation,"foreign mask test");
  definition(s,"super::Size","struct","rustc_abi");
  need(resolver.cfg?.has("debug_assertions"),"debug assertion configuration");
  const {path,ranges}=initMask(ctx,mask);
  const names=["InitMask","range_as_init_chunks","AllocRange","alloc_range","Size","usize","assert","assert_eq"];
  const out=[...header,'import {InitMask,range_as_init_chunks} from "'+path+'";',
    'import {AllocRange,alloc_range} from "'+ranges+'";',
    'import {Size} from "@/rustc_abi/scalars";','import {usize,assert,assert_eq} from "@rc2ts/compat";'];
  let count="";
  for(const {body} of items){
    if(body[0]!=="fn")continue;
    need(!count,"repeated block counter");
    const h=read(body,`fn @count(@mask:&InitMask)->usize{
      match @mask.blocks{
        InitMaskBlocks::Lazy{..}=>0,
        InitMaskBlocks::Materialized(ref @blocks)=>@blocks.blocks.len(),
      }
    }`);
    count=typeName(h.count[0]);
    names.push(count);
  }
  need(count,"missing block counter");
  for(const {body,docs,comments} of items){
    out.push(...docs,...comments);
    if(body[0]==="fn"){
      const h=read(body,"fn @name(@mask:&InitMask)->usize@@body");
      const q=read(inside(h.body),"match @mask.blocks{InitMaskBlocks::Lazy{..}=>0,InitMaskBlocks::Materialized(ref @blocks)=>@blocks.blocks.len(),}",h);
      const m=typeName(h.mask[0]),b=typeName(q.blocks[0]);
      distinct([...names,m,b]);
      out.push("function "+count+"("+m+":InitMask):usize{",
        "    let "+b+"="+m+".blocks.blocks;","    return "+b+"===null?0:"+b+".blocks.length","}");
    }else{
      const h=read(body,"#[test]fn @name()@@block"),name=typeName(h.name[0]);
      names.push(name);distinct(names);
      const code=client(inside(h.block),count,names);
      out.push("export function "+name+"(){",indent(code),"}");
    }
  }
  return [...out,...footer,""].join("\n");
}

function number(t:Row){
  need(t.length===1&&/^\d+$/.test(t[0])&&Number.isSafeInteger(Number(t[0])),"index outside exact integer bounds");
  return String(Number(t[0]));
}
function client(body:Row,count:string,names:Row){
  const c=new MethodSyntax(body),locals=new Set<string>(),out:Row=[];
  let mask="";
  function alloc(t:Row){
    if(t.length===1&&locals.has(t[0]))return t[0];
    const r=bind(t,"(@@start..@@end).into()");
    if(r)return "AllocRange.from_usize({start:"+number(r.start)+",end:"+number(r.end)+"})";
    const a=read(t,"alloc_range(Size::from_bytes(@@x),Size::from_bytes(@@n))");
    return "alloc_range(Size.from_bytes("+number(a.x)+"),Size.from_bytes("+number(a.n)+"))";
  }
  function assertion(t:Row,i?:string){
    const neg=t[0]==="!",row=neg?t.slice(1):t;
    const result=bind(row,"@m.is_range_initialized(@r).@state()");
    if(result){
      need(!neg&&!i&&result.m[0]===mask&&locals.has(result.r[0])&&["is_ok","is_err"].includes(result.state[0]),"range result");
      return "assert("+(result.state[0]==="is_err"?"!":"")+mask+".is_range_initialized("+result.r[0]+").ok);";
    }
    const a=read(row,"@m.get(Size::from_bytes(@@index))"+(i?",@@message":""));
    need(a.m[0]===mask&&(!i||a.index[0]===i),"index receiver");
    let tail="";
    if(i){
      const message=stringToken(a.message[0]);
      need(message?.startsWith("{"+i+"}")&&!/[{}]/.test(message.slice(i.length+2)),"index diagnostic");
      tail=",String("+i+")+"+JSON.stringify(message!.slice(i.length+2));
    }
    return "assert("+(neg?"!":"")+mask+".get(Size.from_bytes("+(i??number(a.index))+"))"+tail+");";
  }
  while(c.peek()){
    if(c.accept("for")){
      const i=typeName(c.take());distinct([...names,mask,...locals,i]);
      c.need("in");const lo=number([c.take()]);c.need("..");const hi=number([c.take()]);
      const a=read(c.group("{"),"assert!@@args;");
      out.push("for(let "+i+"="+lo+";"+i+"<"+hi+";"+i+"++){",indent(assertion(inside(a.args,"("),i)),"}");
      continue;
    }
    const stmt:Row=[];
    while(!c.accept(";"))stmt.push(c.take());
    if(stmt[0]==="let"){
      const init=bind(stmt,"let mut @mask=InitMask::new(Size::from_bytes(@@n),@state)");
      if(init){
        need(!mask&&["false","true"].includes(init.state[0]),"initial mask");
        mask=typeName(init.mask[0]);distinct([...names,...locals,mask]);
        out.push("let "+mask+"=InitMask.new(Size.from_bytes("+number(init.n)+"),"+init.state[0]+");");
      }else{
        const r=read(stmt,"let @range=@@@expr");
        const name=typeName(r.range[0]);
        distinct([...names,mask,name]);
        out.push((locals.has(name)?"":"let ")+name+"="+alloc(r.expr)+";");
        locals.add(name);
      }
    }else if(stmt[0]==="assert"){
      out.push(assertion(inside(read(stmt,"assert!@@args").args,"(")));
    }else if(stmt[0]==="assert_eq"){
      const a=bind(stmt,"assert_eq!(@count(&@mask),@@n)");
      if(a){
        need(a.count[0]===count&&a.mask[0]===mask,"unexpected block counter");
        out.push("assert_eq("+count+"("+mask+"),"+number(a.n)+");");
      }else{
        const q=read(stmt,"assert_eq!(@@n,@mask.range_as_init_chunks@@args.count())");
        need(q.mask[0]===mask,"unexpected chunk receiver");
        out.push("assert_eq("+number(q.n)+",range_as_init_chunks("+mask+","+alloc(inside(q.args,"("))+").count());");
      }
    }else{
      const r=read(stmt,"@mask.set_range(@@@expr,@state)");
      need(r.mask[0]===mask&&["false","true"].includes(r.state[0]),"unexpected mask assignment");
      out.push(mask+".set_range("+alloc(r.expr)+","+r.state[0]+");");
    }
  }
  return out.join("\n");
}
