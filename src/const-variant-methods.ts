import {bind,inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Fields} from "./hash-matches";
import {parts,type Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName} from "./record-fields";
import {need} from "./traversal-model";

function literal(s:Row){
  const text=stringToken(s[0]);
  need(text!==undefined,"literal format");return text;
}
export function constDebug(row:Row,fields:Fields){
  const m=read(row,`impl<I:Interner>fmt::Debug for ConstKind<I>{
    fn fmt(&self,@f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{
      use ConstKind::*;
      match self @@body
    }
  }`);
  const f=memberName(m.f[0]),seen=new Set<string>();
  const out=["export function fmtConstKind<I extends Interner>(self:ConstKind<I>,"+f+":fmt.Formatter):fmt.Result{",
    "    return match(self,{"];
  let capture="";
  for(const {patterns,body} of arms(inside(m.body))){
    const p=read(patterns[0],"@key@@args"),k=p.key[0],types=fields.get(k);
    need(types&&patterns.length===1&&!seen.has(k),"const pattern");
    const args=parts(inside(p.args,"(")).map(t=>{need(t.length===1,"plain binding");return t[0]});
    need(args.length===types.length&&types.length,"const pattern arity");
    const js=args.map(x=>x==="var"?"$var":x==="_"?x:memberName(x));
    need(new Set(js).size===js.length,"distinct Debug bindings");
    distinct([...js.filter(x=>x!=="_"&&x!=="$var"),f,"write","debug_bound_var","self","alias","fmtInferConst"]);
    seen.add(k);
    const head="        "+k+":("+js.join(",")+")=>",slot=types.join(",");
    const call=bind(body,"write!(@f,@@s)",{f:[f]});
    if(call){
      const text=literal(call.s);
      if(slot==='I["ErrorGuaranteed"]'){
        need(args[0]==="_"&&!/[{}]/.test(text.replaceAll("{{","").replaceAll("}}","")),"escaped error text");
        out.push(head+f+".write_str("+JSON.stringify(text.replaceAll("{{","{").replaceAll("}}","}"))+"),");
      }else if(slot==="ty.IsRigid,ty.AliasConst<I>"){
        need(text==="AliasConst({"+args[0]+":?}, {"+args[1]+":?})","derived Debug arguments");
        capture=args[1];
        out.push(head+"alias("+f+","+JSON.stringify(text)+","+js.join(",")+"),");
      }else{
        need(args.length===1&&args[0]!=="_"&&text==="{"+args[0]+":?}","single Debug capture");
        out.push(head+(slot==="InferConst"?"fmtInferConst("+js[0]+","+f+")":"write("+f+","+JSON.stringify(text)+","+js[0]+")")+",");
      }
    }else{
      need(slot==="BoundVarIndexKind,ty.BoundConst<I>","bound constant");
      read(body,"crate::debug_bound_var(@f,*@d,@v)",{f:[f],d:[args[0]],v:[args[1]]});
      out.push(head+"debug_bound_var("+f+","+js.join(",")+"),");
    }
  }
  need(seen.size===fields.size&&capture,"exhaustive constants");
  return {capture,out:[...out,"    })","}"]};
}
export function numericCases(fmt:Row,hash:Row,fields:Fields,index:string,debug:string){
  const d=read(fmt,`impl fmt::Debug for InferConst{
    fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{match self @@arms}
  }`),f=memberName(d.f[0]);
  const h=read(hash,`impl StableHash for InferConst{
    fn stable_hash<@g:StableHashCtxt>(&self,@cx:&mut @g,@w:&mut StableHasher){match self @@arms}
  }`);
  const [g,cx,w]=[h.g,h.cx,h.w].map(t=>memberName(t[0]));
  const display=["export function fmtInferConst(self:InferConst,"+f+":fmt.Formatter):fmt.Result{","    switch(self.tag){"];
  const stable=["export function stable_hash<"+g+" extends StableHashCtxt>(self:InferConst,"+cx+":"+g+","+w+":StableHasher){","    switch(self.tag){"];
  distinct([f,"self","InferConst","write"]);
  distinct([g,cx,w,"self","u32","InferConst","Error"]);
  for(const [j,body] of [d.arms,h.arms].entries()){
    const seen=new Set<string>();
    for(const {patterns,body:expr} of arms(inside(body))){
      const p=read(patterns[0],"InferConst::@key(@@arg)"),k=p.key[0],arg=p.arg[0],ts=fields.get(k);
      need(ts&&ts.length===1&&[index,"u32"].includes(ts[0])&&!seen.has(k)&&patterns.length===1,"numeric pattern");
      seen.add(k);
      const head="        case InferConst."+k+":";
      if(j===0){
        const s=literal(read(expr,"write!(@f,@@text)",{f:[f]}).text),token="{"+arg+":?}";
        need(arg!=="_"&&s.includes(token)&&!/[{}]/.test(s.replace(token,"")),"index Debug capture");
        display.push(head+"return write("+f+","+JSON.stringify(s.replace(token,()=>ts[0]===index?debug:"{:?}"))+",self.n)");
      }else if(ts[0]===index){
        const s=literal(read(expr,"panic!(@@text)").text);
        need(arg==="_"&&s.endsWith("{self:?}")&&!/[{}]/.test(s.slice(0,-8)),"numeric hash panic");
        const [left,right]=debug.split("{}");
        stable.push(head+"throw Error("+JSON.stringify(s.slice(0,-8)+left)+"+self.n+"+JSON.stringify(right)+")");
      }else{
        const n=memberName(arg);
        distinct([cx,w,n,"u32","self"]);
        read(expr,"@n.stable_hash(@cx,@w)",{n:[n],cx:[cx],w:[w]});
        stable.push(head+"{let {n:"+n+"}=self;return u32.stable_hash("+n+","+cx+","+w+")}");
      }
    }
    need(seen.size===fields.size,"numeric exhaustiveness");
  }
  return {display:[...display,"    }","}"],stable:[...stable,"    }","}"]};
}

export function branchAccess(row:Row,fields:Fields){
  const i=row.indexOf("{");
  read(row.slice(0,i),"impl<I:Interner>ValTreeKind<I>");
  const names=new Set<string>();
  const ops=[...members(row,i)].map(({row,attrs,start})=>{
    const m=read(row.slice(start-1),"pub fn @name(&self)->@@@result{match self @@arms}");
    const key=memberName(m.name[0]);
    need(!names.has(key),"distinct accessor");names.add(key);
    const option=bind(m.result,"Option<I::@t>"),type=(option??read(m.result,"I::@t")).t[0];
    need(option?!attrs.length:attrs.length===1&&attrs[0].join("")==="inline","accessor attributes");
    const result='I["'+type+'"]';
    const out=["        "+key+"(self:ValTreeKind<I>):"+(option?"Option<"+result+">":result)+"{","            switch(self.tag){"];
    const seen=new Set<string>();
    let hits=0;
    for(const {patterns,body} of arms(inside(m.arms))){
      const p=read(patterns[0],"ValTreeKind::@key@@args"),k=p.key[0],arg=inside(p.args,"(");
      const items=fields.get(k);
      need(items&&items.length===1&&!seen.has(k)&&patterns.length===1,"branch pattern");
      seen.add(k);
      const head="                case ValTreeKind."+k+":return ";
      if(arg.join("")===(option?"_":"..")){
        if(option){read(body,"None");out.push(head+"None");}
        else{
          const msg=literal(read(body,"panic!(@@msg,self)").msg);
          need(msg.endsWith("{:?}")&&!/[{}]/.test(msg.slice(0,-4)),"single debug panic");
          out.push(head+"panic("+JSON.stringify(msg)+",self)");
        }
      }else{
        need(arg.length===1&&items[0]===result,"branch accessor result");
        read(body,option?"Some(*@x)":"*@x",{x:arg});
        hits++;
        out.push(head+(option?"Some(self.tree)":"self.tree"));
      }
    }
    need(seen.size===fields.size&&hits===1,"branch exhaustiveness");
    return [...out,"            }","        }"].join("\n");
  });
  return ["export function implValTreeKind<I extends Interner>(){","    return {",ops.join(",\n"),"    }","}"];
}
