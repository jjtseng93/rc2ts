import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {borrowInputs} from "./mir-lint-inputs";
import {lintTrait} from "./mir-lints";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {find,same} from "./query-contract";
import {substitute} from "./visitor-walker";
import {WalkBody} from "./walk-body";
import {publishWalkBody} from "./walk-collect";
import {unitPredicates} from "./walk-render";
import {setup} from "./walk-setup";

// A unit lint creates a read-only visitor, walks indexed blocks in order
// and diagnoses borrows selected by an Option-returning query. The visitor
// overrides visit_place (never the recursive super_place implementation).
export function borrowLint(tokens:Row,get:()=>RecordIndex,strict=false){
  if(!tokens.includes("run_lint")||!tokens.includes("visit_place")||!tokens.includes("impl"))return;
  const p=implementationItems(tokens,["struct","impl"]);
  if(!p||p.items.map(i=>i.kind).join()!=="struct,impl,struct,impl")return;
  const [unit,pass,object,visitor]=p.items,a:Capture=Object.create(null);
  if(!shape(unit.d.row,"pub(super) struct @unit;",a))return;
  const emit=(t:string)=>substitute(t,a);
  try{
    requireShape(pass.d.row,`impl<'@life> crate::@trait<'@life> for @unit{
      fn @run(&self,@cx:@cxTy<'@life>,@body:&@bodyType<'@life>){
        let @env=@body.typing_env(@cx);
        let mut @var=@checker{@body,@cx,@env};
        for(@block,@data)in @body.@blocks.iter_enumerated(){
          @var.visit_basic_block_data(@block,@data);
        }
      }
    }`,a);
    requireShape(object.d.row,`struct @checker<'@borrow,'@life>{
      @body:&'@borrow @bodyType<'@life>,@cx:@cxTy<'@life>,@env:@ty::@envTy<'@life>,
    }`,a);
    const row=visitor.d.row,at=row.indexOf("!");
    requireShape(row.slice(0,at+6),`impl<'@life> @visitor<'@life> for @checker<'_,'@life>{
      fn visit_place(&mut self,@place:&@placeTy<'@life>,@contextArg:@context,@loc:@location){
        if @contextArg.@pred()&&let Some((@adt,@pack))=@util::@check(self.@cx,self.@body,self.@env,*@place){
          let @info=self.@body.source_info(@loc);
          let @id=self.@body.source.instance.def_id();
          if let Some(@assoc)=self.@cx.trait_impl_of_assoc(@id)&&self.@cx.is_builtin_derived(@assoc){
            @bug!(@info.span,
    `,a);
    const msg=stringToken(row[at+6]);
    ensure(msg!==undefined&&!/[{}]/.test(msg),"interpolated span bug");
    requireShape(row.slice(at+7),`);}else{
      self.@cx.dcx().emit_err(@diagnostics::@diag{span:@info.span,ty_descr:@adt.descr(),align:@pack.bytes(),});
    }}}}`,a);
    const ctx=get(),s=ctx.scope;
    const paths=p.groups.flat().map(u=>u.path.join("::")+(u.glob?"::*":""));
    const required=["rustc_middle::mir::visit::"+a.context,"rustc_middle::mir::visit::"+a.visitor,
      "rustc_middle::mir::*","rustc_middle::ty","rustc_middle::ty::"+a.cxTy,
      "rustc_span::span_bug","crate::"+a.diagnostics,"crate::"+a.util];
    ensure(paths.length===required.length&&required.every(t=>paths.includes(t))&&
      a.ty==="ty"&&a.bug==="span_bug"&&a.check==="place_unalignment"&&a.run==="run_lint"&&
      a.pred==="is_borrow"&&a.envTy==="TypingEnv"&&s.prelude("Some"),"unexpected lint imports");
    const trait=binding(s,a.visitor,"trait"),lint=find(s,"crate::"+a.trait);
    same(trait.owner,a.placeTy,binding(s,a.placeTy,"struct"));
    const names={visitor:a.visitor,entry:"visit_body",bodyType:a.bodyType,local:"visit_local",
      index:"Local",context:a.context,location:a.location};
    const w=setup(ctx,trait,names,trait.owner),c=new WalkBody(ctx,w);
    c.visit(names.entry);
    ensure(unitPredicates(c).methods.has(a.pred)&&c.methods.has("visit_basic_block_data"),"missing visit predicate");
    const base=lintTrait(ctx,lint,a);
    const {spec,visitor:walk}=publishWalkBody(c),{util,inputs}=borrowInputs(ctx,a,spec);
    const bugNotes=p.notes(visitor.at+at+6).map(t=>"                    "+t);
    return [
      emit('import { @context, @visitor, @pred } from "')+walk+'";',
      emit('import { @placeTy, @bodyType, @location, @ty, @cxTy, @diagnostics } from "')+inputs+'";',
      'import { span_bug } from "@rc2ts/host";',
      'import * as '+a.util+' from "'+util+'";',
      'import * as crate from "'+base+'";',"",
      emit('export class @unit<$@life> extends crate.@trait<@cxTy<$@life>, @bodyType<$@life>> {'),
      emit('    readonly type_name = "@unit";'),
      emit("    @run(@cx: @cxTy<$@life>, @body: @bodyType<$@life>) {"),
      emit("        let @env = @body.typing_env(@cx);"),
      emit("        let @var = new @checker(@body, @cx, @env);"),
      emit("        for (let { v0: @block, v1: @data } of @body.@blocks.iter_enumerated()) {"),
      emit("            @var.visit_basic_block_data(@block, @data);"),
      "        }","    }","}","",
      emit("class @checker<$@life> extends @visitor<$@life> {"),
      emit("    constructor(readonly @body: @bodyType<$@life>, readonly @cx: @cxTy<$@life>, readonly @env: @ty.@envTy<$@life>) { super(); }"),
      emit("    visit_place(@place: @placeTy<$@life>, @contextArg: @context, @loc: @location) {"),
      emit("        if (@pred(@contextArg)) {"),
      emit("            let pair = @util.@check(this.@cx, this.@body, this.@env, @place);"),
      "            if (pair) {",
      emit("                let [@adt, @pack] = pair;"),
      emit("                let @info = this.@body.source_info(@loc);"),
      emit("                let @id = this.@body.source.instance.def_id();"),
      emit("                let @assoc = this.@cx.trait_impl_of_assoc(@id);"),
      emit("                if (@assoc && this.@cx.is_builtin_derived(@assoc)) {"),
      ...bugNotes,
      emit("                    @bug(@info.span, ")+JSON.stringify(msg)+");",
      "                } else {",
      emit("                    this.@cx.dcx().emit_err<@diagnostics.@diag>({"),
      emit("                        span: @info.span,"),
      emit("                        ty_descr: @adt.descr(),"),
      emit("                        align: @pack.bytes(),"),
      emit("                    });"),
      "                }","            }","        }","    }","}",...p.notes(Infinity),""].join("\n");
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}
