// Fallible MIR validation. The first rejection on the definition wins;
// evaluating the body eagerly (e.g. in an array of checks) changes results.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {inlineInputs} from "./inline-inputs";
import type {Row} from "./item-syntax";
import {lintTrait} from "./mir-lints";
import {find,same} from "./query-contract";
import {stringToken} from "./record-code";
import {type RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

function rejections(entry:Entry){
  const messages:string[]=[];
  const row=entry.d.row.map((token,i,t)=>{
    if(t[i-2]!=="Err"||t[i-1]!=="("||t[i+1]!==")")return token;
    const text=stringToken(token);
    ensure(text!==undefined,"expected a static rejection");
    return "message"+messages.push(JSON.stringify(text));
  });
  return {messages,row};
}
export function inlineChecks(tokens:Row){
  if(!tokens.includes("run_lint")||!tokens.includes("and_then")||!tokens.includes("codegen_fn_attrs"))return;
  const p=implementationItems(tokens,["struct","impl","fn"]);
  if(!p||p.items.map(i=>i.kind).join()!=="struct,impl,fn,fn")return;
  const [unit,pass,def,body]=p.items,a:Capture=Object.create(null);
  if(!shape(unit.d.row,"pub(super) struct @unit;",a))return;
  requireShape(pass.d.row,`impl<'@life> @trait<'@life> for @unit{
    fn @run(&self,@cx:@cxTy<'@life>,@body:&@bodyType<'@life>){
      let @id=@body.source.def_id();
      if !@cx.hir_body_owner_kind(@id).is_fn_or_closure()||!@id.is_local(){return;}
      let @attr::@force{@span,..}=@cx.codegen_fn_attrs(@id).inline else{return;};
      if let Err(@reason)=@check(@cx,@id).and_then(|_|@inspect(@cx,@body)){
        @cx.dcx().emit_err(crate::@diagnostics::@diag{
          @span,callee_span:@cx.def_span(@id),callee:@cx.def_path_str(@id),@reason,
        });
      }
    }
  }`,a);
  const f=rejections(def),b=rejections(body);
  requireShape(f.row,`pub(super) fn @check<'@life>(@cx:@cxTy<'@life>,@id:@def,)->Result<(),&'static str>{
    let @attrs=@cx.codegen_fn_attrs(@id);
    if find_attr!(@cx,@id,@key){return Err(message1);}
    let @value=@cx.type_of(@id);
    if match @value.instantiate_identity().skip_norm_wip().kind(){
      @ty::FnDef(..)=>@cx.fn_sig(@id).instantiate_identity().skip_norm_wip().c_variadic(),
      @ty::Closure(_,@args)=>@args.as_closure().sig().c_variadic(),
      _=>false,
    }{return Err(message2);}
    if @attrs.flags.contains(@flags::@flag){return Err(message3);}
    if let Some(@intrinsic)=@cx.intrinsic(@id)&&@intrinsic.must_be_overridden{
      return Err(message4);
    }
    Ok(())
  }`,a);
  requireShape(b.row,`pub(super) fn @inspect<'@life>(_: @cxTy<'@life>,@body:&@bodyType<'@life>,)->Result<(),&'static str>{
    if @body.basic_blocks.iter().any(|@block|matches!(@block.terminator.kind,@term::@call{..})){
      return Err(message1);
    }
    Ok(())
  }`,a);
  ensure(f.messages.length===4&&b.messages.length===1&&a.span==="attr_span"&&a.reason==="reason"&&
    a.run==="run_lint"&&a.force==="Force"&&a.call==="TailCall"&&a.trait==="MirLint","unexpected lint operands");
  const paths=p.groups.flat();
  const allowed=new Set(["rustc_attr_ir::InlineAttr","rustc_attr_ir::find_attr","rustc_hir::def_id::DefId",
    "rustc_middle::middle::codegen_fn_attrs::CodegenFnAttrFlags","rustc_middle::mir::Body",
    "rustc_middle::mir::TerminatorKind","rustc_middle::ty","rustc_middle::ty::TyCtxt","crate::pass_manager::MirLint"]);
  ensure(paths.every(u=>!u.glob&&u.local===u.path.at(-1)&&allowed.delete(u.path.join("::")))&&!allowed.size,
    "unexpected lint inputs");
  const locals=[a.cx,a.body,a.id,a.reason,a.span,a.attrs,a.intrinsic,a.value,"result","kind","inline"];
  ensure(new Set(locals).size===locals.length&&![a.inspect,a.check,a.flags,a.key,"find_attr"].some(n=>locals.includes(n)),
    "shadowed lint input");
  return {p,a,def,pass,body,messages:[...f.messages,...b.messages]};
}

export function inlineLint(tokens:Row,get:()=>RecordIndex,strict=false){
  try{
    const model=inlineChecks(tokens);
    if(!model)return;
    const {p,a,def,body,pass,messages}=model,ctx=get(),s=ctx.scope;
    const emit=(t:string)=>substitute(t,a);
    ensure(["Some","Ok","Err","Result","matches"].every(id=>s.prelude(id))&&
      s.macro(["find_attr"])?.owner===s.macro(["rustc_attr_ir","find_attr"])?.owner,"shadowed result or macro");
    const lint=find(s,"crate::"+a.trait);
    same(s,a.trait,lint);
    const base=lintTrait(ctx,lint,a);
    const {spec,inputs,flagSpec,tag,force}=inlineInputs(ctx,a);
    const reject=(index:number)=>"        return result.Err("+messages[index]+");";
    return [...p.notes(pass.at),
      emit('import { @attr } from "')+spec+'";',
      'import { find_attr, str } from "@rc2ts/compat";',
      emit('import * as @flags from "')+flagSpec+'";',
      emit('import { @def, @bodyType, @ty, @cxTy, @diagnostics } from "')+inputs+'";',
      emit('import { @trait } from "')+base+'";',
      'import { result } from "@rc2ts/host";',"",
      emit("const @key = ")+tag+";","",
      emit("export class @unit<$@life> extends @trait<@cxTy<$@life>, @bodyType<$@life>> {"),
      emit('    readonly type_name = "@unit";'),
      emit("    @run(@cx: @cxTy<$@life>, @body: @bodyType<$@life>) {"),
      emit("        let @id = @body.source.def_id();"),
      emit("        if (!@cx.hir_body_owner_kind(@id).is_fn_or_closure() || !@id.is_local()) {"),
      "            return;","        }",
      emit("        let inline: @attr = @cx.codegen_fn_attrs(@id).inline;"),
      '        if (typeof inline === "number" || inline.tag !== '+force+') return;',
      emit("        let { @span } = inline.v0;"),"",
      emit("        let result = @check(@cx, @id).and_then(_ => @inspect(@cx, @body)).state;"),
      "        if (\"error\" in result) {",emit("            let @reason = result.error;"),
      emit("            @cx.dcx().emit_err<@diagnostics.@diag>({"),
      emit("                @span,"),emit("                callee_span: @cx.def_span(@id),"),
      emit("                callee: @cx.def_path_str(@id),"),emit("                @reason,"),
      "            });","        }","    }","}","",...p.notes(def.at+1),
      emit("export function @check<$@life>(@cx: @cxTy<$@life>, @id: @def<$@life>): result.Result<void, str<'static'>> {"),
      emit("    let @attrs = @cx.codegen_fn_attrs(@id);"),
      emit("    if (find_attr(@cx, @id, @key)) {"),reject(0),"    }","",
      emit("    let @value = @cx.type_of(@id);"),
      emit("    let kind: @ty.TyKind = @value.instantiate_identity().skip_norm_wip().kind();"),
      emit('    if (kind.tag === "FnDef" ? @cx.fn_sig(@id).instantiate_identity().skip_norm_wip().c_variadic() :'),
      '        kind.tag === "Closure" && "args" in kind ? kind.args.as_closure().sig().c_variadic() : false) {',reject(1),"    }","",
      emit("    if (@attrs.flags.contains(@flags.@flag)) {"),reject(2),"    }","",
      ...p.notes(def.at+def.d.row.lastIndexOf(a.intrinsic)).map(line=>"    "+line),
      emit("    let @intrinsic = @cx.intrinsic(@id);"),
      emit("    if (@intrinsic && @intrinsic.must_be_overridden) {"),reject(3),"    }",
      "    return result.Ok(undefined);","}","",...p.notes(body.at+1),
      emit("export function @inspect<$@life>(_: @cxTy<$@life>, @body: @bodyType<$@life>): result.Result<void, str<'static'>> {"),
      emit('    if (@body.basic_blocks.iter().any(@block => @block.terminator.kind.tag === "@call")) {'),
      reject(4),"    }","    return result.Ok(undefined);","}",...p.notes(Infinity),""].join("\n");
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}
