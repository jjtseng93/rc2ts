import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {rustTokens} from "./rust";
import {temporaryInputs} from "./temp-inputs";
import {need} from "./traversal-model";

// Recognise the group by its storage and operand operations. Local
// variable and method names, including cross-method calls, are bound
// once against the token tree before building the imports.
export function tempBuilder(tokens:Row,get:()=>RecordIndex){
  if(!["type_is_copy_modulo_regions","push_assign_constant","from_bits","LocalDecl"].every(n=>tokens.includes(n)))return;
  const {items,imports,header,footer}=sections(tokens);
  if(items.length!==1||!shape(imports,`use rustc_middle::mir::*;
    use rustc_middle::ty::Ty;
    use rustc_span::Span;
    use rustc_trait_selection::infer::InferCtxtExt;
    use tracing::debug;
    use crate::builder::Builder;`))return;
  const {body,docs,comments}=items[0],msg=body[body.indexOf("debug")+3];
  if(!msg?.startsWith('"'))return;
  const a=shape(body,`impl<'a,'tcx> Builder<'a,'tcx>{
    pub(crate) fn @temp(&mut self,@ty:Ty<'tcx>,span:Span)->Place<'tcx>{
      let @tmp=self.local_decls.push(LocalDecl::new(@ty,span));
      let @p=Place::from(@tmp);
      debug!(${msg},@p,self.local_decls[@tmp].ty);
      @p
    }
    pub(crate) fn @literal(&mut self,span:Span,const_:Const<'tcx>)->Operand<'tcx>{
      let @obj=Box::new(ConstOperand{span,user_ty:None,const_});
      Operand::Constant(@obj)
    }
    pub(crate) fn @zero(&mut self,@span:Span,@zt:Ty<'tcx>)->Operand<'tcx>{
      let @lit=Const::from_bits(self.tcx,0,self.typing_env(),@zt);
      self.@literal(@span,@lit)
    }
    pub(crate) fn @push(&mut self,@bb:BasicBlock,@info:SourceInfo,@val:u64,)->Place<'tcx>{
      let @size=self.tcx.types.usize;
      let @out=self.@temp(@size,@info.span);
      self.cfg.push_assign_constant(@bb,@info,@out,ConstOperand{
        span:@info.span,user_ty:None,const_:Const::from_usize(self.tcx,@val),
      },);
      @out
    }
    pub(crate) fn @consume(&self,@place:Place<'tcx>)->Operand<'tcx>{
      let @cx=self.tcx;
      let @t=@place.ty(&self.local_decls,@cx).ty;
      if self.infcx.type_is_copy_modulo_regions(self.param_env,@t){
        Operand::Copy(@place)
      }else{
        Operand::Move(@place)
      }
    }
  }`);
  if(!a)return;
  distinct([a.temp,a.literal,a.zero,a.push,a.consume,"typing_env","cfg","infcx","tcx","param_env","local_decls"]);
  for(const group of [[a.ty,"span",a.tmp,a.p],["span","const_",a.obj],[a.span,a.zt,a.lit],
                       [a.bb,a.info,a.val,a.size,a.out],[a.place,a.cx,a.t]])
    distinct([...group,"Operand","Place","LocalDecl","Const","Box","None","debug"]);
  const ctx=get();
  verifyEvent(ctx.scope,"debug",rustTokens(`${msg},${a.p},self.local_decls[${a.tmp}].ty`));
  const path=temporaryInputs(ctx);
  // Attach each original comment to its owning method, regardless of
  // how many doc lines an upstream version uses.
  const blocks=["","","","",""];
  let depth=0,method=-1,remaining=comments.length;
  for(const token of tokens.slice(tokens.indexOf("impl"))){
    if(token==="{")depth++;
    if(token==="}")depth--;
    if(token==="pub"&&depth===1)method++;
    if(remaining&&token.startsWith("//")){
      const target=depth===1?method+1:method;
      blocks[Math.min(4,Math.max(0,target))]+="    "+token+"\n";
      remaining--;
    }
  }
  need(!remaining,"unbound temporary comments");
  return [...header,...docs,`import {LocalDecl,Place,Operand,Const,BasicBlock,SourceInfo} from "${path}";
import {Ty,Span,u64,Frame,None,Box} from "${path}";
import {debug} from "@rc2ts/host";

export class Builder<tcx> extends Frame<tcx> {
${blocks[0]}    ${a.temp}(${a.ty}:Ty<tcx>,span:Span):Place<tcx>{
        let ${a.tmp}=this.local_decls.push(LocalDecl.new<tcx>(${a.ty},span));
        let ${a.p}=Place.from<tcx>(${a.tmp});
        debug(${msg})?.([${a.p},this.local_decls.get(${a.tmp}).ty]);
        return ${a.p};
    }

${blocks[1]}    ${a.literal}(span:Span,const_:Const<tcx>):Operand<tcx>{
        let ${a.obj}=Box.new({span,user_ty:None,const_});
        return Operand.Constant(${a.obj});
    }

${blocks[2]}    ${a.zero}(${a.span}:Span,${a.zt}:Ty<tcx>):Operand<tcx>{
        let ${a.lit}=Const.from_bits(this.tcx,0n,this.typing_env(),${a.zt});
        return this.${a.literal}(${a.span},${a.lit});
    }

${blocks[3]}    ${a.push}(${a.bb}:BasicBlock,${a.info}:SourceInfo,${a.val}:u64):Place<tcx>{
        let ${a.size}=this.tcx.types.usize;
        let ${a.out}=this.${a.temp}(${a.size},${a.info}.span);
        this.cfg.push_assign_constant(${a.bb},${a.info},${a.out}, {
            span:${a.info}.span,user_ty:None,const_:Const.from_usize(this.tcx,${a.val}),
        });
        return ${a.out};
    }

${blocks[4]}    ${a.consume}(${a.place}:Place<tcx>):Operand<tcx>{
        let ${a.cx}=this.tcx;
        let ${a.t}=${a.place}.ty(this.local_decls,${a.cx}).ty;
        if(this.infcx.type_is_copy_modulo_regions(this.param_env,${a.t})){
            return Operand.Copy(${a.place});
        }else{
            return Operand.Move(${a.place});
        }
    }
}`,...footer,""].join("\n");
}
