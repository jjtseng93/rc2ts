// Allocator ABI: lower a method descriptor into parameters and a return
// type. Read the order and multiplicity of each emitted argument.
import {sections} from "./expansion-bridge";
import {bind,inside,read} from "./choice-head";
import type {Row} from "./item-syntax";
import {matchArms,parts} from "./fragment";
import {typeName} from "./record-fields";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {RecordIndex} from "./record-index";
import {allocatorMethods,gccAllocatorInputs} from "./allocator-abi";

function string(token:Row){
  const text=stringToken(token[0]);
  need(token.length===1&&text!==undefined,"allocator literal");
  return text;
}
export function conversion(block:Row,types:string[],out?:string){
  const names=new Set(["Layout","Ptr","Usize","Never","ResultPtr","Unit"]);
  const branches=matchArms(inside(block)).map(({pattern,value})=>{
    const cases=parts(pattern,"|").map(p=>{
      const name=read(p,"AllocatorTy::@id").id[0];
      need(names.delete(name),"unknown or repeated allocator type");
      return "case AllocatorTy."+name+":";
    });
    const row=value[0]==="{"?inside(value):value;
    const msg=bind(row,"panic!(@@message)");
    const lines:string[]=[];
    const valid=(id:string)=>{need(types.includes(id),"unbound backend type");return id;};
    if(msg)lines.push("panic("+JSON.stringify(string(msg.message))+")");
    else if(out){
      for(const op of parts(row,";")){
        const a=read(op,"@out.push(@ty)",{out:[out]});
        lines.push(out+".push("+valid(a.ty[0])+")");
      }
    }else{
      const rhs=bind(row,"None")?"None":"Some("+valid(read(row,"Some(@ty)").ty[0])+")";
      lines.push("output = "+rhs);
    }
    if(!msg)lines.push("break");
    return cases.join(" ")+"\n"+lines.map(x=>"    "+x+";").join("\n");
  });
  need(!names.size,"incomplete allocator conversion");
  return branches.join("\n");
}
function widths(block:Row){
  const arms=matchArms(inside(block)),fallback=arms.pop();
  need(fallback,"target pointer width");
  const id=read(fallback.pattern,"@id").id;
  const msg=string(read(fallback.value,"bug!(@@msg,@id)",{id}).msg);
  need(msg.endsWith("{}")&&!/[{}]/.test(msg.slice(0,-2)),"width message");
  const keys=new Set<string>();
  const cases=arms.map(({pattern,value})=>{
    const n=pattern[0];
    need(pattern.length===1&&/^(16|32|64)$/.test(n)&&!keys.has(n),"target width");
    keys.add(n);
    const ty=read(value,"context.new_type::<@id>()").id[0];
    need(["u16","u32","u64"].includes(ty),"target integer");
    return "case "+n+': usize = context.new_type("'+ty+'"); break;';
  });
  cases.push("default: bug("+JSON.stringify(msg.slice(0,-2))+" + tcx.sess.target.pointer_width);");
  return cases.join("\n");
}
function wrapper(row:Row,name:string){
  const a=read(row,`fn @name(tcx:TyCtxt<'_>,context:&Context<'_>,from_name:&str,to_name:Option<&str>,
     types:&[Type<'_>],output:Option<Type<'_>>,){
    let void=context.new_type::<()>();
    let args:Vec<_> =types.iter().enumerate().map(|(index,typ)|context.new_parameter(None,*typ,format!(@@format,index))).collect();
    let func=context.new_function(None,FunctionType::Exported,output.unwrap_or(void),&args,from_name,false,);
    #[cfg(feature="master")]func.add_attribute(FnAttribute::Visibility(symbol_visibility_to_gcc(tcx.sess.default_visibility(),)));
    if tcx.sess.must_emit_unwind_tables(){}
    let block=func.new_block(@@entry);
    if let Some(to_name)=to_name{
      let args:Vec<_> =types.iter().enumerate().map(|(index,typ)|context.new_parameter(None,*typ,format!(@@inner,index))).collect();
      let callee=context.new_function(None,FunctionType::Extern,output.unwrap_or(void),&args,to_name,false,);
      #[cfg(feature="master")]callee.add_attribute(FnAttribute::Visibility(gccjit::Visibility::Hidden));
      let args=args.iter().enumerate().map(|(i,_)|func.get_param(i as i32).to_rvalue()).collect::<Vec<_>>();
      let ret=context.new_call(None,callee,&args);
      if output.is_some(){block.end_with_return(None,ret);}else{block.add_eval(None,ret);block.end_with_void_return(None);}
    }else{assert!(output.is_none());block.end_with_void_return(None);}
  }`,{name:[name]});
  const parameters=(pattern:Row)=>{
    const fmt=string(pattern);
    need(fmt.endsWith("{}")&&!/[{}]/.test(fmt.slice(0,-2)),"parameter format");
    return "types.map((typ, index) => context.new_parameter(None, typ, "+JSON.stringify(fmt.slice(0,-2))+" + index))";
  };
  return `function ${name}(
    tcx: TyCtxt,
    context: Context,
    from_name: str,
    to_name: Option<str>,
    types: readonly Type[],
    output: Option<Type>,
) {
    const unit = context.new_type("()");
    const args: ToRValue[] = ${parameters(a.format)};
    const func = context.new_function(None, FunctionType.Exported, output ?? unit, args, from_name, false);
    func.add_attribute(FnAttribute.Visibility(symbol_visibility_to_gcc(tcx.sess.default_visibility())));
    if (tcx.sess.must_emit_unwind_tables()) {}
    const block = func.new_block(${JSON.stringify(string(a.entry))});
    if (to_name !== None) {
        const args = ${parameters(a.inner)};
        const callee = context.new_function(None, FunctionType.Extern, output ?? unit, args, to_name, false);
        callee.add_attribute(FnAttribute.Visibility(Visibility.Hidden));
        const inputs = [];
        for (let i = 0; i < args.length; i++) inputs.push(func.get_param(i).to_rvalue());
        const ret = context.new_call(None, callee, inputs);
        if (output !== None) {
            block.end_with_return(None, ret);
        } else {
            block.add_eval(None, ret);
            block.end_with_void_return(None);
        }
    } else {
        assert(output === None);
        block.end_with_void_return(None);
    }
}`;
}

export function allocatorWrappers(t:Row,get:()=>RecordIndex){
  if(!["AllocatorMethod","new_parameter","make_pointer","end_with_void_return"].every(n=>t.includes(n)))return;
  const m=sections(t);
  read(m.imports,`use gccjit::FnAttribute;
    use gccjit::{Context,FunctionType,ToRValue,Type};
    use rustc_ast::expand::allocator::{AllocatorMethod,AllocatorTy,NO_ALLOC_SHIM_IS_UNSTABLE,default_fn_name,global_fn_name,};
    use rustc_middle::ty::TyCtxt;
    use rustc_span::bug;
    use rustc_symbol_mangling::mangle_internal_symbol;
    use crate::GccContext;
    use crate::base::symbol_visibility_to_gcc;`);
  need(m.items.length===2,"allocator definitions");
  const [main,helper]=m.items;
  const a=read(main.body,`pub(crate) unsafe fn @main(tcx:TyCtxt<'_>,mods:&mut GccContext,_module_name:&str,methods:&[AllocatorMethod],){
    let context=&mods.context;
    let usize=match tcx.sess.target.pointer_width @@width;
    let i8=context.new_type::<i8>();
    let i8p=i8.make_pointer();
    for method in methods{
      let mut types=Vec::with_capacity(method.inputs.len());
      for input in method.inputs.iter(){match input.ty @@input}
      let output=match method.output @@output;
      let from_name=mangle_internal_symbol(tcx,&global_fn_name(method.name));
      let to_name=mangle_internal_symbol(tcx,&default_fn_name(method.name));
      @wrapper(tcx,context,&from_name,Some(&to_name),&types,output);
    }
    @wrapper(tcx,context,&mangle_internal_symbol(tcx,NO_ALLOC_SHIM_IS_UNSTABLE),None,&[],None,);
  }`);
  const entry=typeName(a.main[0]),fn=typeName(a.wrapper[0]);
  const code=wrapper(helper.body,fn);
  const ctx=get(),{methods,mangler}=allocatorMethods(ctx),{api,spec}=gccAllocatorInputs(ctx);
  const types=["usize","i8","i8p"];
  const pad=(n:number,s:string)=>s.split("\n").map(l=>" ".repeat(n)+l).join("\n");
  return [...m.header,`import {FnAttribute, Context, FunctionType, ToRValue, Type, TyCtxt, GccContext, Visibility, Option, None, Some, bug, panic, assert, str} from "${api}";
import {AllocatorMethod, AllocatorTy, NO_ALLOC_SHIM_IS_UNSTABLE, default_fn_name, global_fn_name} from "${methods}";
import {mangle_internal_symbol} from "${mangler}";
import {symbol_visibility_to_gcc} from "${spec}";
`,...main.docs,...main.comments,`export function ${entry}(
    tcx: TyCtxt,
    mods: GccContext,
    _module_name: str,
    methods: readonly AllocatorMethod[],
) {
    const context = mods.context;
    let usize: Type;
    switch (tcx.sess.target.pointer_width) {
${pad(8,widths(a.width))}
    }
    const i8 = context.new_type("i8");
    const i8p = i8.make_pointer();
    for (const method of [...methods]) {
        const types: Type[] = [];
        for (const input of [...method.inputs]) {
            switch (input.ty) {
${pad(16,conversion(a.input,types,"types"))}
            }
        }
        let output: Option<Type>;
        switch (method.output) {
${pad(12,conversion(a.output,types))}
        }
        const from_name = mangle_internal_symbol(tcx, global_fn_name(method.name));
        const to_name = mangle_internal_symbol(tcx, default_fn_name(method.name));
        ${fn}(tcx, context, from_name, Some(to_name), types, output);
    }
    ${fn}(tcx, context, mangle_internal_symbol(tcx, NO_ALLOC_SHIM_IS_UNSTABLE), None, [], None);
}
`,...helper.docs,...helper.comments,code,...m.footer,""].join("\n");
}
