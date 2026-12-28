// Safe wrappers over a borrowed compiler context and a recursive scope cache.
// Each rule owns one declaration. A local name is bound by its declaration,
// never inferred from the output path or the name of the current file.
import {type Capture,shape,requireShape} from "./record-repetitions";
import {ensure} from "./body-inputs";
import {sections,distinct} from "./expansion-bridge";
import {debugInputs} from "./debug-scope-inputs";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {memberName} from "./record-fields";

const q=JSON.stringify;
type Item=ReturnType<typeof sections>["items"][number];
function lines(notes:Row,indent=""){return notes.map(n=>indent+n+"\n").join("");}
function subst(item:Item,vars:Capture,source:string) {
  const code=source.replace(/@(\w+)/g,(_,name)=>memberName(vars[name]));
  const at=code.indexOf("{\n");
  return lines(item.docs)+(at<0?lines(item.comments)+code:code.slice(0,at+2)+lines(item.comments,"    ")+code.slice(at+2));
}
function wrappers(rows:Item[],a:Capture) {
  const result:string[]=[];
  const fields:Capture=Object.create(null);
  for(const item of rows) {
    const t=item.body;
    const b:Capture=Object.create(null);
    let code:string;
    if(shape(t,`pub(crate) fn @name(@cx:&CodegenCx<'_,'_>,@id:DefId)->bool{
      !@cx.tcx.is_reachable_non_generic(@id)
    }`,b)) {
      distinct([b.cx,b.id]);
      code=`export function @name<$ll, $tcx>(@cx: CodegenCx<$ll, $tcx>, @id: DefId): bool {
    return !@cx.tcx.is_reachable_non_generic(@id);
}`;
    } else if(shape(t,`#[allow(non_snake_case)] pub(crate) fn @name<'@ll>(
      @builder:&DIBuilder<'@ll>,@arr:&[Option<&'@ll DIDescriptor>],)->&'@ll DIArray{
      unsafe { llvm::LLVMDIBuilderGetOrCreateArray(@builder,@arr.as_ptr(),@arr.len()) }
    }`,b)) {
      distinct([b.builder,b.arr]);
      code=`export function @name<$@ll>(@builder: DIBuilder<$@ll>, @arr: readonly Option<DIDescriptor>[]): DIArray {
    return @builder.llvm.LLVMDIBuilderGetOrCreateArray(@builder.as_di_builder(), @arr, @arr.length);
}`;
    } else if(shape(t,`#[inline] pub(crate) fn @name<'@a,'@ll,'@tcx>(
      @cx:&'@a CodegenCx<'@ll,'@tcx>,)->&'@a CodegenUnitDebugContext<'@ll,'@tcx>{
        @cx.dbg_cx.as_ref().unwrap()
    }`,b)) {
      distinct([b.a,b.ll,b.tcx]);fields.debug=b.name;
      code=`export function @name<$@ll, $@tcx>(@cx: CodegenCx<$@ll, $@tcx>): CodegenUnitDebugContext<$@ll, $@tcx> {
    return @cx.dbg_cx.as_ref().unwrap();
}`;
    } else if(shape(t,`#[inline] #[allow(non_snake_case)] pub(crate) fn @name<'@a,'@ll>(
      @cx:&'@a CodegenCx<'@ll,'_>)->&'@a DIBuilder<'@ll>{
      @cx.dbg_cx.as_ref().unwrap().builder.as_ref()
    }`,b)) {
      distinct([b.a,b.ll]);fields.get=b.name;
      code=`export function @name<$@ll>(@cx: CodegenCx<$@ll>): DIBuilder<$@ll> {
    return @cx.dbg_cx.as_ref().unwrap().builder.as_ref();
}`;
    } else if(shape(t,`pub(crate) fn @name<'@ll>(@cx:&CodegenCx<'@ll,'_>,@id:DefId)->&'@ll DIScope{
      @ns(@cx,@cx.tcx.parent(@id))
    }`,b)) {
      distinct([b.cx,b.id,a.ns]);ensure(b.ns===a.ns,"wrong scope lookup");
      code=`export function @name<$@ll>(@cx: CodegenCx<$@ll>, @id: DefId): DIScope {
    return @ns(@cx, @cx.tcx.parent(@id));
}`;
    } else if(shape(t,`#[derive(Debug,PartialEq,Eq)] pub(crate) enum @name { @slice,@dyn, }`,b)) {
      distinct([b.slice,b.dyn]);fields.kind=b.name;fields.slice=b.slice;fields.dyn=b.dyn;
      code=`export enum @name {
    @slice,
    @dyn,
}`;
    } else {
      Object.assign(b,fields);
      requireShape(t,`pub(crate) fn @name<'@ll,'@tcx>(@cx:&CodegenCx<'@ll,'@tcx>,@input:Ty<'@tcx>,)
        ->Option<@kind>{
        let @tail=@cx.tcx.struct_tail_for_codegen(@input,@cx.typing_env());
        let @layout=@cx.layout_of(@tail);
        trace!("wide_pointer_kind: {:?} has layout {:?} (is_unsized? {})",@tail,@layout,@layout.is_unsized());
        if @layout.is_sized(){return None;}
        match @tail.kind(){
          ty::Str | ty::Slice(_)=>Some(@kind::@slice),
          ty::Dynamic(..)=>Some(@kind::@dyn),
          ty::Foreign(_)=>{
            assert_eq!(@cx.size_of(Ty::new_imm_ptr(@cx.tcx,@tail)),@cx.size_of(Ty::new_imm_ptr(@cx.tcx,@cx.tcx.types.u8)));
            None
          }
          _=>{panic!("wide_pointer_kind() - Encountered unexpected \`pointee_tail_ty\`: {pointee_tail_ty:?}")}
        }
      }`,b);
      ensure(fields.kind&&b.tail==="pointee_tail_ty","panic capture");
      distinct([b.cx,b.input,b.tail,b.layout,b.kind,"ty","Ty","trace","Some","None","assert_eq","JSON","Error"]);
      code=`export function @name<$@ll, $@tcx>(
    @cx: CodegenCx<$@ll, $@tcx>,
    @input: Ty<$@tcx>,
): Option<@kind> {
    let @tail = @cx.tcx.struct_tail_for_codegen(@input, @cx.typing_env());
    let @layout = @cx.layout_of(@tail);
    trace("wide_pointer_kind: {:?} has layout {:?} (is_unsized? {})")?.([
        @tail, @layout, @layout.is_unsized()
    ]);
    if (@layout.is_sized()) {
        return None;
    }
    switch (@tail.kind()) {
        case ty.Str: case ty.Slice: return Some(@kind.@slice);
        case ty.Dynamic: return Some(@kind.@dyn);
        case ty.Foreign:
            assert_eq(
                @cx.size_of(Ty.new_imm_ptr(@cx.tcx, @tail)),
                @cx.size_of(Ty.new_imm_ptr(@cx.tcx, @cx.tcx.types.u8))
            );
            return None;
        default:
            throw Error("wide_pointer_kind() - Encountered unexpected \`pointee_tail_ty\`: " + JSON.stringify(@tail));
    }
}`;
    }
    result.push(subst(item,b,code));
  }
  return {fields,result};
}

function scopes(rows:Item[],a:Capture){
  return rows.map(item=>{
    const b:Capture={...a};
    if(shape(item.body,`pub(crate) fn @name<'@a,'@tcx>(
      @cx:&CodegenCx<'@a,'@tcx>,@instance:Instance<'@tcx>,)->ty::SymbolName<'@tcx>{
      @cx.tcx.symbol_name(@instance)
    }`,b)) {
      distinct([b.cx,b.instance]);distinct([b.a,b.tcx]);
      return subst(item,b,`export function @name<$@a, $@tcx>(
    @cx: CodegenCx<$@a, $@tcx>,
    @instance: Instance<$@tcx>,
): ty.SymbolName<$@tcx> {
    return @cx.tcx.symbol_name(@instance);
}`);
    }
    requireShape(item.body,`pub(crate) fn @name<'@ll>(@cx:&CodegenCx<'@ll,'_>,@id:DefId)->&'@ll DIScope{
      if let Some(&@scope)=@debug(@cx).namespace_map.borrow().get(&@id){return @scope;}
      let @key=@cx.tcx.def_key(@id);
      let @parent=@key.parent.map(|@index|@name(@cx,DefId{krate:@id.krate,index:@index}));
      let @text={
        let mut @out=String::with_capacity(64);
        type_names::push_item_name(@cx.tcx,@id,false,&mut @out);
        @out
      };
      let @scope=unsafe{llvm::LLVMDIBuilderCreateNameSpace(@get(@cx),@parent,@text.as_ptr(),@text.len(),llvm::FALSE,)};
      @debug(@cx).namespace_map.borrow_mut().insert(@id,@scope);
      @scope
    }`,b);
    distinct([b.name,b.cx,b.id,b.key,b.scope,b.parent,b.text,b.out,b.get,b.debug,"String","type_names","llvm","builder","undefined"]);
    distinct([b.index,b.cx,b.id,b.name]);
    return subst(item,b,`export function @name<$@ll>(@cx: CodegenCx<$@ll>, @id: DefId): DIScope {
    let @scope = @debug(@cx).namespace_map.borrow().get(@id);
    if (@scope !== undefined) {
        return @scope;
    }

    let @key = @cx.tcx.def_key(@id);
    let @parent = @key.parent === null ? null :
        @name(@cx, { krate: @id.krate, index: @key.parent });

    let @text;
    {
        let @out = String.with_capacity(64);
        type_names.push_item_name(@cx.tcx, @id, false, @out);
        @text = @out;
    }

    let builder = @get(@cx).as_di_builder();
    let llvm = builder.llvm;
    @scope = llvm.LLVMDIBuilderCreateNameSpace(
        builder,
        @parent,
        @text.as_ptr(),
        @text.len(),
        llvm.FALSE,
    );

    @debug(@cx).namespace_map.borrow_mut().insert(@id, @scope);
    return @scope;
}`);
  });
}

function emit(input:Row,get:()=>RecordIndex) {
  const p=sections(input);
  const a:Capture=Object.create(null);
  let code:string[],imports:string[];
  if(shape(p.imports,`use rustc_hir::def_id::DefId;
    use rustc_middle::ty::layout::{HasTypingEnv,LayoutOf};
    use rustc_middle::ty::{self,Ty};use tracing::trace;
    use super::CodegenUnitDebugContext;use super::@module::@ns;
    use crate::common::CodegenCx;use crate::llvm;
    use crate::llvm::debuginfo::{DIArray,DIBuilder,DIDescriptor,DIScope};`,a)) {
    const {fields,result}=wrappers(p.items,a);
    const ctx=get(),s=ctx.scope,ns=find(s,a.ns).owner;
    same(s,"super::"+a.module+"::"+a.ns,find(s,a.ns));
    ensure(fields.get&&fields.debug,"missing context accessors");
    for(const name of [fields.get,fields.debug])same(ns,name,find(s,name));
    const {types}=debugInputs(ctx,s,ns);
    imports=[`import { DefId, HasTypingEnv, LayoutOf, ty, Ty, trace, CodegenUnitDebugContext, CodegenCx,
    DIArray, DIBuilder, DIDescriptor, DIScope, Option, Some, None, bool, assert_eq } from ${q(types)};`,
      `import { ${a.ns} } from ${q(ctx.relative(ns))};`];
    code=result;
  }else{
    if(!shape(p.imports,`use rustc_codegen_ssa::debuginfo::type_names;use rustc_hir::def_id::DefId;
      use rustc_middle::ty::{self,Instance};use super::@module::{@get,@debug};
      use crate::common::CodegenCx;use crate::llvm;use crate::llvm::debuginfo::DIScope;`,a))return;
    code=scopes(p.items,a);
    const ctx=get(),s=ctx.scope,utils=find(s,a.get).owner;
    same(s,"super::"+a.module+"::"+a.get,find(s,a.get));
    ensure(find(s,a.debug).owner===utils,"mismatched context accessors");
    const {types,named}=debugInputs(ctx,utils,s);
    imports=[`import * as type_names from ${q(named)};`,`import { DefId, ty, Instance, CodegenCx, DIScope, String } from ${q(types)};`,
      `import { ${a.get}, ${a.debug} } from ${q(ctx.relative(utils))};`];
  }
  return [...p.header,...imports,"",code.join("\n\n"),...p.footer,""].join("\n");
}

export function debugScope(input:Row,get:()=>RecordIndex,strict=false){
  if(!input.includes("DIScope")||!input.includes("CodegenCx"))return;
  try {return emit(input,get);}
  catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}
