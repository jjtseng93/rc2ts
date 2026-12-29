import {sections,definition,distinct} from "./expansion-bridge";
import {read,print} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {allocatorMethods} from "./allocator-abi";
import {conversion} from "./allocator-wrappers";
import {clifFactories} from "./cranelift-factories";

function wrapper(ctx:RecordIndex,id:string){
  const owner=definition(ctx.scope,"crate::common::"+id,"fn","rustc_codegen_cranelift::common");
  const {items,uses}=owner.source(),d=items.get(id);
  const prelude=uses.find(v=>v.join("")==="usecrate::prelude::*;");
  need(d&&prelude&&uses.some(v=>v.slice(0,4).join("")==="usecranelift_frontend::{"&&
      v.includes("FunctionBuilder")&&v.includes("FunctionBuilderContext")),"wrapper imports");
  const a=read(d.row,`pub(crate) fn @wrapper(
      module:&mut dyn Module,sig:Signature,@name:&str,@callee:&str,
  ){
      let @wrapperId=module.declare_function(@name,Linkage::Export,&sig).unwrap();
      let @calleeId=module.declare_function(@callee,Linkage::Import,&sig).unwrap();
      let mut ctx=Context::new();
      ctx.func.signature=sig;
      {
          let mut func_ctx=FunctionBuilderContext::new();
          let mut bcx=FunctionBuilder::new(&mut ctx.func,&mut func_ctx);
          let block=bcx.create_block();
          bcx.switch_to_block(block);
          let func=&mut bcx.func.stencil;
          let args=func.signature.params.iter()
              .map(|param|func.dfg.append_block_param(block,param.value_type)).collect::<Vec<Value>>();
          let callee_func_ref=module.declare_func_in_func(@calleeId,bcx.func);
          let call_inst=bcx.ins().call(callee_func_ref,&args);
          let results=bcx.inst_results(call_inst).to_vec();
          bcx.ins().return_(&results);
          bcx.seal_all_blocks();
          bcx.finalize(module.target_config());
      }
      module.define_function(@wrapperId,&mut ctx).unwrap();
  }`,{wrapper:[id]});
  distinct([...Object.values(a).map(v=>v[0]),"module","sig","ctx","func_ctx","bcx","block","func","callee_func_ref","args","results",
      "call_inst","Context","FunctionBuilder","FunctionBuilderContext","Linkage"]);
  const api=clifFactories(ctx,owner);
  // Function.signature is reached via Deref<Target = FunctionStencil>.
  const ts=print(a,`import {Factories, Module, Signature, str, Linkage} from "./allocator.api";

export function @wrapper<B extends object>(
    module: Module,
    sig: Signature,
    @name: str,
    @callee: str,
    {Context, FunctionBuilderContext, FunctionBuilder}: Factories<B>,
) {
    const @wrapperId = module.declare_function(@name, Linkage.Export, sig).unwrap();
    const @calleeId = module.declare_function(@callee, Linkage.Import, sig).unwrap();
    const ctx = Context.new();
    ctx.func.stencil.signature = sig;
    {
        const func_ctx = FunctionBuilderContext.new();
        const bcx = FunctionBuilder.new(ctx.func, func_ctx);
        const block = bcx.create_block();
        bcx.switch_to_block(block);
        const func = bcx.func.stencil;
        const args = func.signature.params.map(param => func.dfg.append_block_param(block, param.value_type));
        const callee_func_ref = module.declare_func_in_func(@calleeId, bcx.func);
        const call_inst = bcx.ins().call(callee_func_ref, args);
        const results = [...bcx.inst_results(call_inst)];
        bcx.ins().return_(results);
        bcx.seal_all_blocks();
        bcx.finalize(module.target_config());
    }
    module.define_function(@wrapperId, ctx).unwrap();
}
`);
  checkSimilarity(owner.id,"use cranelift_frontend::{FunctionBuilder,FunctionBuilderContext};"+[...prelude,...d.row].join(" "),ts);
  return {api,via:ctx.provide(owner,"wrapper",ts)};
}

export function allocatorBlocks(t:Row,get:()=>RecordIndex){
  if(!["AllocatorMethod","FunctionBuilderContext","seal_all_blocks","AbiParam"].every(n=>t.includes(n)))return;
  const m=sections(t);
  read(m.imports,`use cranelift_frontend::{FunctionBuilder,FunctionBuilderContext};
    use rustc_ast::expand::allocator::{AllocatorMethod,AllocatorTy,NO_ALLOC_SHIM_IS_UNSTABLE,default_fn_name,global_fn_name,};
    use rustc_symbol_mangling::mangle_internal_symbol;
    use crate::prelude::*;`);
  need(m.items.length===1,"allocator codegen");
  const [main]=m.items;
  const a=read(main.body,`pub(crate) fn @entry(tcx:TyCtxt<'_>,module:&mut dyn Module,methods:&[AllocatorMethod]){
    let usize_ty=module.target_config().pointer_type();
    for method in methods{
      let mut arg_tys=Vec::with_capacity(method.inputs.len());
      for input in method.inputs.iter(){match input.ty @@input}
      let output=match method.output @@output;
      let sig=Signature{
        call_conv:module.target_config().default_call_conv,
        params:arg_tys.iter().cloned().map(AbiParam::new).collect(),
        returns:output.into_iter().map(AbiParam::new).collect(),
      };
      crate::common::@wrapper(module,sig,&mangle_internal_symbol(tcx,&global_fn_name(method.name)),
         &mangle_internal_symbol(tcx,&default_fn_name(method.name)),);
    }
    {
      let sig=Signature{call_conv:module.target_config().default_call_conv,params:vec![],returns:vec![],};
      let func_id=module.declare_function(&mangle_internal_symbol(tcx,NO_ALLOC_SHIM_IS_UNSTABLE),Linkage::Export,&sig,).unwrap();
      let mut ctx=Context::new();
      ctx.func.signature=sig;
      let mut func_ctx=FunctionBuilderContext::new();
      let mut bcx=FunctionBuilder::new(&mut ctx.func,&mut func_ctx);
      let block=bcx.create_block();
      bcx.switch_to_block(block);
      bcx.ins().return_(&[]);
      bcx.seal_all_blocks();
      bcx.finalize(module.target_config());
      module.define_function(func_id,&mut ctx).unwrap();
    }
  }`);
  const entry=typeName(a.entry[0]),fn=typeName(a.wrapper[0]);
  const ctx=get(),{methods,mangler}=allocatorMethods(ctx),{api,via}=wrapper(ctx,fn);
  const pad=(n:number,s:string)=>s.split("\n").map(l=>" ".repeat(n)+l).join("\n");
  return [...m.header,`import {Factories, Type, TyCtxt, Module, Option, None, Some, panic, Signature, Linkage} from "${api}";
import {AllocatorMethod, AllocatorTy, NO_ALLOC_SHIM_IS_UNSTABLE, default_fn_name, global_fn_name} from "${methods}";
import {mangle_internal_symbol} from "${mangler}";
import {${fn}} from "${via}";
`,...main.docs,...main.comments,`export function ${entry}<B extends object>(tcx: TyCtxt, module: Module, methods: readonly AllocatorMethod[], factories: Factories<B>) {
    const {Context, FunctionBuilderContext, FunctionBuilder, AbiParam} = factories;
    const usize_ty = module.target_config().pointer_type();
    for (const method of [...methods]) {
        const arg_tys: Type[] = [];
        for (const input of [...method.inputs]) {
            switch (input.ty) {
${pad(16,conversion(a.input,["usize_ty"],"arg_tys"))}
            }
        }
        let output: Option<Type>;
        switch (method.output) {
${pad(12,conversion(a.output,["usize_ty"]))}
        }
        const sig: Signature = {
            call_conv: module.target_config().default_call_conv,
            params: arg_tys.map(t => AbiParam.new(t)),
            returns: output === None ? [] : [AbiParam.new(output)],
        };
        ${fn}(
            module, sig,
            mangle_internal_symbol(tcx, global_fn_name(method.name)),
            mangle_internal_symbol(tcx, default_fn_name(method.name)),
            factories,
        );
    }
    {
        const sig: Signature = {call_conv: module.target_config().default_call_conv, params: [], returns: []};
        const func_id = module.declare_function(mangle_internal_symbol(tcx, NO_ALLOC_SHIM_IS_UNSTABLE), Linkage.Export, sig).unwrap();
        const ctx = Context.new();
        ctx.func.stencil.signature = sig;
        const func_ctx = FunctionBuilderContext.new();
        const bcx = FunctionBuilder.new(ctx.func, func_ctx);
        const block = bcx.create_block();
        bcx.switch_to_block(block);
        bcx.ins().return_([]);
        bcx.seal_all_blocks();
        bcx.finalize(module.target_config());
        module.define_function(func_id, ctx).unwrap();
    }
}
`,...m.footer].join("\n");
}
