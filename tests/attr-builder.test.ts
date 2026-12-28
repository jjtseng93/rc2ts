import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_builtin_macros/src/alloc_error_handler";
const methods="rustc_builtin_macros/src/global_allocator";
test("checked external vector expansion, builder calls and shadowed paths",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-build-items-"));
  try{
    const dep=join(dir,"thin-vec-0.2.21");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),`
      #[macro_export] macro_rules! thin_vec{
        (@UNIT $($t:tt)*) => (());
        ($($x:expr),*) => ({
          let len = [$($crate::thin_vec!(@UNIT $x)),*].len();
          let mut vec = $crate::ThinVec::with_capacity(len);
          $(vec.push($x);)*
          vec
        });
      }
      pub struct ThinVec<T>(Vec<T>);
      impl<T> ThinVec<T>{
        pub const fn new()->ThinVec<T>{ThinVec(Vec::new())}
        pub fn insert(&mut self,idx:usize,elem:T){self.0.insert(idx,elem)}
        pub fn with_capacity(cap:usize)->Self{ThinVec(Vec::with_capacity(cap))}
        pub fn push(&mut self,val:T){self.0.push(val)}
      }`);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const table="rustc_ast/src/expand/allocator",data=readFileSync(join(out,table+".ts"),"utf8");
    const index=moduleIndex(root,dir,hostCfg(),new Map(),undefined,[dep]),dest=index.target(file);
    const run=(s:string,provider=data)=>translate(s,dest,index.resolver(file,dest,f=>f===join(root,table+".rs")?provider:undefined,true));
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(ts).toContain("let layout_new2 = cx.expr_path(layout_new);");
    const other=source.replaceAll("generate_handler","make_handler").replaceAll("layout_new","constructor_path");
    expect(run(other)).toContain("function make_handler(");
    expect(run(other)).toContain("let constructor_path2 = cx.expr_path(constructor_path);");
    expect(()=>run(source,"")).toThrow();
    for(const [before,after] of [
      ["sym::alloc_error_handler","sym::doc"],["thin_vec![layout]","thin_vec![layout, span]"],
      ["cx.expr_path(layout_new)","cx.expr_name(layout_new)"],["cx.ty_name","cx.unknown"],
      ["cx.fn_decl(params, never)","cx.fn_decl(never, params)"],["cx.ty(span","cx.ty(&span"],
      ["Ident::from_str_and_span","Ident::from_str"],["TyKind::Never","TyKind::Infer"],
      ["item.clone()","item"],["Generics::default()","Generics::new()"],
      ["check_builtin_macro_attribute(ecx","unknown(ecx"],["item.kind","other.kind"],
      ["AllocErrorMustBeFn","MissingDiagnostic"],["sym::Layout","sym::NoSuchName"]
    ]){
      expect(source).toContain(before);expect(()=>run(source.replace(before,after)),after).toThrow();
    }
    const split="rustc_builtin_macros/src/offload";
    const fn=join(root,split+".rs"),raw=readFileSync(fn,"utf8"),result=index.target(fn);
    const trans=(input:string)=>translate(input,result,index.resolver(fn,result,()=>undefined,true));
    const emitted=trans(raw);
    expect(similarity(raw,emitted)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,split+".ts"),"utf8")).toEndWith(emitted);
    for(const line of raw.match(/\/\/[^\n]*/g)??[])expect(emitted).toContain(line);
    const change=raw.replaceAll("expand_kernel","wrap").replaceAll("device_fn","accelerator")
      .replaceAll("Offload::Device(","Offload::HostMetadata(");
    expect(trans(change)).toContain("function wrap(");
    expect(trans(change)).toContain("accelerator.sig.header");
    expect(trans(change)).toContain('o.tag === "HostMetadata"');
    const changed=moduleIndex(root,dir,hostCfg(),new Map(),undefined,[dep]);
    const updated=translate(change.replaceAll("sym::never","sym::inline"),result,changed.resolver(fn,result,()=>undefined,true));
    expect(updated).toContain("TokenKind.Ident, sym.inline,");
    for(const [before,after] of [
      ["Offload::Device(","Offload::Host("],["sym::gpu_kernel","sym::MissingAbi"],
      ["sig.clone()","sig"],["normal.clone()","other.clone()"],
      ["inline_never_attr, new_id","rustc_offload_kernel_attr, new_id"],
      ["ast::Safety::Unsafe","ast::Safety::Safe"],["ecx.block(span,","ecx.block(stmt,"],
      ["ecx.pat_wild","ecx.unknown"],["sym::inline","sym::UnknownInline"],
      ["thin_vec![stmt]","thin_vec![stmt, span]"],["OffloadKernelInvalidApplication","UnknownError"],
      ["Fn(host_fn)","Fn(device_fn)"],["Spacing::Joint","Spacing::Alone"]
    ]){
      expect(raw).toContain(before);expect(()=>trans(raw.replace(before,after)),after).toThrow();
    }
    const path=join(root,methods+".rs"),input=readFileSync(path,"utf8"),target=index.target(path);
    const tableRun=(s:string,provider=data)=>translate(s,target,index.resolver(path,target,f=>f===join(root,table+".rs")?provider:undefined,true));
    const emit=tableRun(input);
    expect(similarity(input,emit)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,methods+".ts"),"utf8")).toEndWith(emit);
    for(const line of input.match(/\/\/[^\n]*/g)??[])expect(emit).toContain(line);
    expect(emit).toContain("let method3 = cx.expr_path(method2);");
    expect(emit).toContain("args.unshift(allocator3);");
    const renamed=input.replaceAll("allocator_fn","build_one").replaceAll("arg_ty","lower_input").replaceAll("ptr_u8","byte_pointer");
    const first=renamed.indexOf("fn build_one("),second=renamed.indexOf("fn call_allocator(");
    const moved=(renamed.slice(0,first)+renamed.slice(second)+"\n"+renamed.slice(first,second))
      .replace("use thin_vec::{ThinVec, thin_vec};","use thin_vec::thin_vec; use thin_vec::ThinVec;");
    expect(tableRun(moved)).toContain("function build_one(");
    expect(tableRun(renamed)).toContain("function build_one(");
    expect(tableRun(renamed)).toContain("function lower_input(");
    expect(tableRun(renamed)).toContain("function byte_pointer(");
    expect(()=>tableRun(input,data.replaceAll("ALLOCATOR_METHODS","MISSING"))).toThrow();
    for(const [before,after] of [
      ["sym::global_allocator","sym::bench"],["args.insert(0","args.insert(1"],
      ["sym::thread_local","sym::not_a_real_attr"],["Mutability::Mut","Mutability::Not"],
      ["AllocatorTy::Unit => cx.ty_unit","AllocatorTy::Layout => cx.ty_unit"],
      ["AllocatorTy::Layout | AllocatorTy::Never |","AllocatorTy::Layout |"],
      ["args.push(cx.param(span, name, ptr_u8(cx, span)))","args.push(ptr_u8(cx, span))"],
      ["ty_span, global, method.name","ty_span, method.name, global"],
      ["sym::realloc =>","sym::dealloc =>"],["method.inputs.iter()","method.inputs.iter_mut()"],
      ["item.attrs.iter()","item.attrs.iter_mut()"]
    ]){
      expect(input).toContain(before);expect(()=>tableRun(input.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native builders keep statement nesting and distinct item/signature spans",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attribute-functions-"));
  try{
    for(const file of [rel,rel+".imports","rustc_builtin_macros/src/util.word","rustc_builtin_macros/src/util.check_builtin_macro_attribute"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"attr-builder-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const generated=["alloc::Layout::from_size_align_unchecked","42 處理🦀 1","true",
      "__rust_alloc_error_handler Unsafe true true 2 Ty 0 false 42","rustc_std_internal_symbol","42","1"];
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        ...generated,"2 true Item",...generated,"40","Stmt","10 alloc_error_handler must be a function","1"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and Native AOT build each method from the translated allocator table",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-table-build-"));
  try{
    for(const file of [methods,methods+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"attr-methods-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const expected=["10 allocators cannot be `#[thread_local]`","1","10 allocators must be statics","1"];
    for(const [name,arity,attr] of [["alloc",2,"allocator"],["dealloc",3,"deallocator"],["realloc",4,"reallocator"],["alloc_zeroed",2,"allocator_zeroed"]]){
      expected.push("mem::Alignment","alloc::Layout::from_size_alignment_unchecked","arguments 2","alloc::GlobalAlloc::"+name,
        "arguments "+arity,"__rust_"+name+" Unsafe true true "+arity+" Ty 0 false 42","rustc_std_internal_symbol","rustc_"+attr,"42");
    }
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([...expected,"4","40","true Stmt"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("function expansion preserves statement wrappers, attribute copies, GPU ABI and token spans",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fn-build-"));
  try{
    for(const name of ["offload","offload.imports"]){
      const audit=auditProbe(dir,join(out,"rustc_builtin_macros/src/"+name+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"attr-fn-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const builds=["unimplemented true","1","wild 3","wild 8"];
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "3 offload_kernel must be applied to function","true 10",
        ...builds,"2 true true","inline never true","10 10 true",
        ...builds,"核🦀 1 gpu-kernel Unsafe 8 14","true true true",
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
