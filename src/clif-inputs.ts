import {ensure} from "./body-inputs";
import {source,requireCode} from "./jit-lanes";
import type {RecordIndex,RecordScope} from "./record-index";
import {groupEnd,identifierToken} from "./rust";
import {checkSimilarity} from "./similarity";

// InstructionData and Opcode come from build-script-generated opcodes.rs.
// Check the linked source, generator inputs and the selected formats before
// matching an opcode string. Value numbers are indexes, never truth tests.
export function clifInputs(ctx:RecordIndex){
  function linked(name:string,kind:string,packageName="cranelift-codegen"){
    const b=ctx.scope.find(name.split("::"));
    ensure(b?.kind===kind&&b.name===name.split("::").at(-1)&&b.owner.registry?.startsWith(packageName+"-"),
      "missing linked declaration "+name);
    return b.owner;
  }
  const ir="cranelift_codegen::ir::",value=linked("Value","struct"),data=linked("InstructionData","enum"),
    cc=linked("IntCC","enum"),dfg=linked("ValueDef","enum"),builder=linked("FunctionBuilder","struct","cranelift-frontend");
  ensure(data===linked("Opcode","enum")&&value===linked(ir+"Inst","struct")&&
    [data,cc,dfg].every(o=>o.registry===value.registry),"mismatched instruction providers");
  const entities=source(value),graph=source(dfg),opcodes=source(data),func=source(linked(ir+"Function","struct"));
  requireCode(entities,"pub struct Value(u32);");
  requireCode(entities,"pub struct Inst(u32);");
  requireCode(source(builder),"pub func:&'a mut Function,");
  requireCode(func,"pub stencil:FunctionStencil,");
  requireCode(func,"impl core::ops::Deref for Function {type Target=FunctionStencil;fn deref(&self)->&Self::Target{&self.stencil}}");
  requireCode(func,"pub dfg:DataFlowGraph,");
  requireCode(graph,"pub fn value_def(&self,v:Value)->ValueDef{");
  requireCode(graph,"pub enum ValueDef{Result(Inst,usize),Param(Block,usize),Union(Value,Value),}");
  requireCode(graph,"pub insts:Insts,");
  requireCode(graph,"fn index(&self,inst:Inst)->&InstructionData{");
  const imm=source(linked(ir+"immediates::Imm64","struct"));
  requireCode(imm,"pub struct Imm64(i64);");
  requireCode(imm,"pub fn bits(&self)->i64{self.0}");
  requireCode(opcodes,'include!(concat!(env!("OUT_DIR"),"/opcodes.rs"));');
  const {gen,formats,instructions}=clifInstructions(data);
  requireCode(gen,'fmt.add_block("pub enum InstructionData",');
  requireCode(gen,'fmt.line("opcode: Opcode,");');
  requireCode(gen,'fmtln!(fmt,"args: [Value; {}],",format.num_value_operands);');
  requireCode(gen,'fmt.add_block("pub enum Opcode",');
  requireCode(formats,'unary_imm:Builder::new("UnaryImm").imm(&imm.imm64).build(),');
  requireCode(formats,'int_compare:Builder::new("IntCompare").imm(&imm.intcc).value().value().build(),');
  for(const [code,format] of [["icmp","int_compare"],["iconst","unary_imm"]]){
    const at=requireCode(instructions,'Inst::new("'+code+'",');
    requireCode(instructions.slice(at+1,at+8),',&formats.'+format+',)');
  }
  const row=source(cc),start=requireCode(row,"pub enum IntCC {"),end=groupEnd(row,start-1);
  const names=row.slice(start,end-1);
  ensure(names.length%2===0&&names.every((s,i)=>i%2?s===",":identifierToken(s)),"invalid IntCC variant");
  const codes=names.filter((_,i)=>!(i%2));
  ensure(new Set(codes).size===codes.length,"duplicate condition code");
  const ts="export enum IntCC {\n"+codes.map(c=>"    "+c+",").join("\n")+"\n}\n";
  checkSimilarity(cc.id,row.slice(start-4,end).join(" "),ts);
  return {codes,provide:()=>ctx.provide(ctx.scope,"condcodes",ts,"cranelift_codegen/ir/condcodes")};
}

export function clifInstructions(data:RecordScope){
  const input=data.buildInput?.("cranelift_codegen_meta");
  ensure(input&&input.provider.registry?.startsWith("cranelift-codegen-meta-"),"unlinked instruction metadata");
  const {script,provider}=input;
  requireCode(script,"use cranelift_codegen_meta as meta;");
  requireCode(script,"meta::generate(&isas,&out_dir,&isle_dir)");
  requireCode(source(provider),'gen_inst::generate(&shared_defs.all_formats,&shared_defs.all_instructions,"opcodes.rs","inst_builder.rs",out_dir,)?;');
  const gen=source(provider.child("gen_inst")),shared=provider.child("shared");
  const formats=source(shared?.child("formats")),instructions=source(shared?.child("instructions"));
  return {provider,gen,formats,instructions};
}
