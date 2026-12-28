import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {arms} from "./query-patterns";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {stackArms} from "./type-walker-arms";
import {walkerTypes} from "./type-walker-inputs";
import {substitute} from "./visitor-walker";

function tree(row:Row,a:Capture,d:ReturnType<typeof walkerTypes>,mark:()=>Row){
  const open=row.indexOf("{",row.indexOf("match"));
  requireShape(row.slice(0,open+1),`fn @push<@I:Interner>(@stack:&mut @aliasTy<@I>,@parent:@I::GenericArg){
    match @parent.kind(){`,a);
  requireShape(row.slice(-2),"}}",{});
  const left=new Set(["Type","Const","Lifetime"]),out:Row=[];
  for(const {patterns,body} of arms(row.slice(open+1,-2))){
    const kind=patterns[0][4],c={...a};
    need(patterns.length===1&&left.delete(kind),"argument variant");
    const head="        case ty.GenericArgKind."+kind+":";
    if(kind==="Lifetime"){
      requireShape(patterns[0],"ty::GenericArgKind::Lifetime(_)",{});
      need(!body.length,"lifetime children");out.push(head+"return");
    }else{
      requireShape(patterns[0],"ty::GenericArgKind::"+kind+"(@valueNode)",c);
      requireShape(body.slice(0,body.indexOf("{")+1),"match @valueNode.kind(){",c);
      need(body.at(-1)==="}","inner match");
      distinct([c.valueNode,c.stack,"v","k","ty"]);
      const slot=kind==="Type"?"ty":"ct";
      out.push(head+"{",substitute(`            let @valueNode=v.${slot}
            let k=@valueNode.kind()
            switch(k.tag){`,c),stackArms(body.slice(body.indexOf("{")+1,-1),d[slot],c,mark),"            }","        }");
    }
  }
  need(!left.size,"missing argument arm");
  return out.join("\n");
}

export function typeWalker(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["SsoHashSet","GenericArgKind","PatternKind","ExistentialPredicate","SmallVec","Iterator"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["type","struct","impl","fn"]);
  need(plan?.items.map(e=>e.kind).join()==="type,struct,impl,impl,fn,fn","stack walker");
  const {items:[alias,record,init,iterator,push,pattern],notes,groups}=plan;
  const paths=["smallvec::SmallVec","smallvec::smallvec","tracing::debug","crate::data_structures::SsoHashSet","crate::inherent","crate","crate::Interner"];
  const imports=groups.flat(),ctx=get(),s=ctx.scope,a:Capture={};
  need(imports.length===paths.length&&imports.every((u,i)=>u.path.join("::")===paths[i]&&
    u.glob===(i===4)&&u.local===(i===4?"":i===5?"ty":u.path.at(-1))),"walker imports");
  const size=alias.d.row.at(-4)!;
  need(/^[1-9]\d*$/.test(size)&&Number(size)<=0xffff_ffff,"inline size");
  requireShape(alias.d.row,"type @aliasTy<@I>=SmallVec<[<@I as Interner>::GenericArg;"+size+"]>;",a);
  requireShape(record.d.row,`pub struct @record<@I:Interner>{
    @stack:@aliasTy<@I>,@last:usize,pub @seen:SsoHashSet<@I::GenericArg>,
  }`,a);
  requireShape(init.d.row,`impl<@I:Interner>@record<@I>{
    pub fn new(@root:@I::GenericArg)->Self{
      Self{@stack:smallvec![@root],@last:1,@seen:SsoHashSet::new()}
    }
    pub fn @skip(&mut self){self.@stack.truncate(self.@last);}
  }`,a);
  const row=iterator.d.row,events=row.flatMap((k,i)=>k==="debug"&&row[i+1]==="!"?[row[i+3]]:[]);
  need(events.length===2,"walker events");
  for(const msg of events){
    const v=stringToken(msg);
    need(v&&v.split("{:?}").length===2&&!/[{}]/.test(v.replace("{:?}","")),"stack trace");
    verifyEvent(s,"debug",[msg,",","self",".",a.stack]);
  }
  requireShape(row,`impl<@I:Interner>Iterator for @record<@I>{
    type Item=@I::GenericArg;
    fn next(&mut self)->Option<@I::GenericArg>{
      debug!(${events[0]},self.@stack);
      loop{
        let @next=self.@stack.pop()?;
        self.@last=self.@stack.len();
        if self.@seen.insert(@next){
          @push::<@I>(&mut self.@stack,@next);
          debug!(${events[1]},self.@stack);
          return Some(@next);
        }
      }
    }
  }`,a);
  requireShape(pattern.d.row,`fn @recurse<@I:Interner>(@stack:&mut @aliasTy<@I>,@pat:@I::Pat){
    match @pat.kind(){
      ty::PatternKind::Range{start,end}=>{@stack.push(end.into());@stack.push(start.into());}
      ty::PatternKind::Or(@pats)=>{for @pat in @pats.iter(){@recurse::<@I>(@stack,@pat)}}
      ty::PatternKind::NotNull=>{}
    }
  }`,a);
  const d=walkerTypes(ctx),lead=notes(alias.at);
  const note=(end:number,pad="")=>notes(end).map(x=>pad+x+"\n").join("");
  const open=note(alias.at+1),doc=note(record.at+1),ctor=note(init.at+1),skip=note(init.at+init.d.row.indexOf(a.skip)+1,"        ");
  const iter=note(iterator.at+1),pushDoc=note(push.at+1);
  const branches=tree(push.d.row,a,d,()=>notes(push.at+push.d.row.indexOf("View")+1));
  distinct([a.stack,a.last,a.seen]);
  distinct([a.I,a.aliasTy,a.record,a.stack,a.root,a.next,a.push,a.recurse,a.parent,a.pat,a.pats,"ty","v","k","start","end",
    "impl","Interner","Self","Some","None","Option","SsoHashSet","SmallVec","smallvec","debug","map","unimplemented","self"]);
  distinct([a.skip,"next","constructor"]);
  const code=substitute(`import {SmallVec,smallvec,map,debug,SsoHashSet,ty,Interner,usize,Option,Some,None,unimplemented} from ${JSON.stringify(d.api)}
%NOTE%type @aliasTy<@I extends Interner> = SmallVec<@I["GenericArg"],${size}>
%NOTE%export interface @record<@I extends Interner> {
    @stack:@aliasTy<@I>
    @last:usize
    @seen:SsoHashSet<@I["GenericArg"]>
}
%NOTE%export function impl<@I extends Interner>(){
    type Self=@record<@I>
    return new class{
        public new(@root:@I["GenericArg"]):Self{
            return {@stack:smallvec(@root),@last:1,@seen:SsoHashSet.new()}
        }
%NOTE%        public @skip(self:Self){
            self.@stack.truncate(self.@last)
        }
%NOTE%        next(self:Self):Option<@I["GenericArg"]>{
            debug(%FIRST%)?.(self.@stack)
            for(;;){
                let @next=self.@stack.pop()
                if(@next===None)return None
                self.@last=self.@stack.len()
                if(self.@seen.insert(@next)){
                    @push<@I>(self.@stack,@next)
                    debug(%SECOND%)?.(self.@stack)
                    return Some(@next)
                }
            }
        }
    }
}
%NOTE%function @push<@I extends Interner>(@stack:@aliasTy<@I>,@parent:@I["GenericArg"]){
    let v=@parent.kind()
    switch(v.tag){
%NOTE%
    }
}
%NOTE%function @recurse<@I extends Interner>(@stack:@aliasTy<@I>,@pat:@I["Pat"]){
    let k=@pat.kind()
    switch(k.tag){
        case ty.PatternKind.Range:{
            let {start,end}=k
            @stack.push(end.into())
            @stack.push(start.into())
            return
        }
        case ty.PatternKind.Or:{
            for(let @pat of k.pats.iter())@recurse<@I>(@stack,@pat)
            return
        }
        case ty.PatternKind.NotNull:return
    }
}`,a);
  const comment=[open,doc,ctor,skip,iter,pushDoc,branches,note(pattern.at+1)];
  return [...lead,code.replace(/%NOTE%|%FIRST%|%SECOND%/g,k=>k==="%NOTE%"?comment.shift()!:JSON.stringify(stringToken(events[k==="%FIRST%"?0:1]))),...notes(Infinity),""].join("\n");
}
