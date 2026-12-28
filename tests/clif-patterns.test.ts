import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const path="rustc_codegen_cranelift/src/optimize/peephole";
const source=readFileSync(join(root,"compiler",path+".rs"),"utf8");

test("if let chains use the linked instruction formats and all original bindings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"clif-pattern-"));
  try{
    const src=join(dir,"src"),out=join(dir,"out"),sys=join(dir,"library");
    const app=join(src,"consumer"),file=join(app,"src/lib.rs");
    async function pkg(base:string,name:string,code:string,deps=""){
      await Bun.write(join(base,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2024"\n'+deps+"\n");
      await Bun.write(join(base,"src/lib.rs"),code);
      return base;
    }
    const library=(name:string,code:string,deps="")=>pkg(join(dir,name+"-1.0.0"),name,code,deps);
    await pkg(app,"consumer",source,'[dependencies]\ncranelift-codegen="1"\ncranelift-frontend="1"');
    for(const name of ["std","core"])await pkg(join(sys,name),name,"");
    const fe=await library("cranelift-frontend","pub struct FunctionBuilder<'a>{pub func:&'a mut Function,}");
    const ir=await library("cranelift-codegen","pub mod ir;",'[build-dependencies]\ncranelift-codegen-meta="1"');
    await Bun.write(join(ir,"src/ir/mod.rs"),`pub mod condcodes; pub mod immediates;
      pub struct Inst(u32);pub struct Value(u32);
      pub enum InstructionData{} pub enum Opcode{}
      include!(concat!(env!("OUT_DIR"),"/opcodes.rs"));
      pub struct Function {pub stencil:FunctionStencil,}
      impl core::ops::Deref for Function{
        type Target=FunctionStencil;fn deref(&self)->&Self::Target{&self.stencil}
      }
      pub struct FunctionStencil{pub dfg:DataFlowGraph,}
      pub struct DataFlowGraph{pub insts:Insts,}
      impl DataFlowGraph{pub fn value_def(&self,v:Value)->ValueDef{unimplemented!()}}
      pub enum ValueDef{Result(Inst,usize),Param(Block,usize),Union(Value,Value),}
      impl Index<Inst> for Insts{fn index(&self,inst:Inst)->&InstructionData{&self.0[inst]}}`);
    await Bun.write(join(ir,"src/ir/condcodes.rs"),"pub enum IntCC{NotEqual,Equal,}");
    await Bun.write(join(ir,"src/ir/immediates.rs"),"pub struct Imm64(i64);impl Imm64{pub fn bits(&self)->i64{self.0}}");
    await Bun.write(join(ir,"build.rs"),"use cranelift_codegen_meta as meta;fn main(){meta::generate(&isas,&out_dir,&isle_dir);}");
    const meta=await library("cranelift-codegen-meta",`mod gen_inst;mod shared;
      fn generate(){gen_inst::generate(&shared_defs.all_formats,&shared_defs.all_instructions,"opcodes.rs","inst_builder.rs",out_dir,)?;}`);
    await Bun.write(join(meta,"src/gen_inst.rs"),`fn run(){
      fmt.add_block("pub enum InstructionData",|fmt|{
        fmt.line("opcode: Opcode,");fmtln!(fmt,"args: [Value; {}],",format.num_value_operands);});
      fmt.add_block("pub enum Opcode",|fmt|{});
    }`);
    await Bun.write(join(meta,"src/shared/mod.rs"),"mod formats; mod instructions;");
    const formats=join(meta,"src/shared/formats.rs");
    await Bun.write(formats,`fn formats(){Formats{
      int_compare:Builder::new("IntCompare").imm(&imm.intcc).value().value().build(),
      unary_imm:Builder::new("UnaryImm").imm(&imm.imm64).build(),
    }}`);
    await Bun.write(join(meta,"src/shared/instructions.rs"),`fn instructions(){
      Inst::new("icmp","comparison",&formats.int_compare,);
      Inst::new("iconst","constant",&formats.unary_imm,);
    }`);
    async function build(s:string,arch="arm64",packages=[ir,fe,meta]){
      await Bun.write(file,s);
      const idx=moduleIndex(src,out,hostCfg(arch),new Map(),sys,packages),dest=idx.target(file);
      const ts=translate(s,dest,idx.resolver(file,dest,()=>undefined,true));
      await idx.writePaths(new Map([[file,ts]]));
      return ts;
    }
    for(const arch of ["arm64","x64"]){
      const ts=await build(source,arch);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(readFileSync(join(root,"output",path+".ts"),"utf8")).toEndWith(ts);
      const cc=readFileSync(join(out,"consumer/src/lib.condcodes.ts"),"utf8");
      expect(cc.indexOf("NotEqual,")).toBeLessThan(cc.lastIndexOf("Equal,"));
    }
    const renamed=source.replaceAll("arg_inst","index").replaceAll("maybe_unwrap_bool_not","negated")
      .replaceAll("IntCC::Equal","IntCC::NotEqual").replaceAll("bits() == 0","bits() != 42");
    const other=await build(renamed);
    for(const value of ["function negated(","ValueDef.Result(index,","cond: IntCC.NotEqual","bits() !== 42n"])
      expect(other).toContain(value);
    for(const s of [
      source.replace("&& let","|| let"),source.replace("IntCC::Equal","IntCC::Missing"),
      source.replace("value_def(imm)","value_def(bogus)"),source.replace("insts[imm_inst]","insts[arg_inst]"),
      source.replace("imm.bits()","imm.count()"),source.replace("return None","return Some(true)"),
      source.replace("Opcode::Iconst","Opcode::Iadd"),source.replace("args: [icmp_arg, imm]","args: [a, b, c]"),
      source.replace("ValueDef::Result(arg_inst, 0)","ValueDef::Result(arg_inst, -1)"),
    ])await expect(build(s)).rejects.toThrow();
    await expect(build(source,"arm64",[ir,fe])).rejects.toThrow();
    await Bun.write(formats,readFileSync(formats,"utf8").replace(".value().value()",".value()"));
    await expect(build(source)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("branch evaluation and short-circuiting agree in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"clif-branch-"));
  try{
    const entry=join(import.meta.dir,"clif-patterns-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(args,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("value=2 lookups=8");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
