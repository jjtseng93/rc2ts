import {InlineAsmArch as Arch,InlineAsmType,InlineAsmSize} from "../output/rustc_target/src/asm";
import {AvrInlineAsmReg as AVR,AvrInlineAsmRegClass as AVRC} from "../output/rustc_target/src/asm/avr";
import {Arch as CpuArch} from "../output/rustc_target/src/spec";
import {M68kInlineAsmReg as M, M68kInlineAsmRegClass as MC} from "../output/rustc_target/src/asm/m68k";
import {Msp430InlineAsmReg as P, Msp430InlineAsmRegClass as PC} from "../output/rustc_target/src/asm/msp430";
import {CSKYInlineAsmReg as C, CSKYInlineAsmRegClass as CC} from "../output/rustc_target/src/asm/csky";
import {WasmInlineAsmReg as W, WasmInlineAsmRegClass as WC} from "../output/rustc_target/src/asm/wasm";
import {NvptxInlineAsmReg as N, NvptxInlineAsmRegClass as NC} from "../output/rustc_target/src/asm/nvptx";
import {SpirVInlineAsmReg as S, SpirVInlineAsmRegClass as SC} from "../output/rustc_target/src/asm/spirv";
import {BpfInlineAsmReg as B} from "../output/rustc_target/src/asm/bpf";
import {HexagonInlineAsmReg as H} from "../output/rustc_target/src/asm/hexagon";
import {S390xInlineAsmReg as Z} from "../output/rustc_target/src/asm/s390x";
import {MipsInlineAsmReg as I, MipsInlineAsmRegClass as IC} from "../output/rustc_target/src/asm/mips";
import {LoongArchInlineAsmReg as L, LoongArchInlineAsmRegClass as LC} from "../output/rustc_target/src/asm/loongarch";
import {RiscVInlineAsmReg as RV, RiscVInlineAsmRegClass as RC} from "../output/rustc_target/src/asm/riscv";
import {XtensaInlineAsmReg as XT, XtensaInlineAsmRegClass as XC} from "../output/rustc_target/src/asm/xtensa";
import {SparcInlineAsmReg as SP,SparcInlineAsmRegClass as SPC} from "../output/rustc_target/src/asm/sparc";
import {target} from "../output/rustc_target/src/spec/targets/m68k_unknown_none_elf";
import {Ok} from "../src/compat";

const cpu=target(),arch=Arch.M68k,features=new Set<string>();
const out={write_str(s:string){console.log("🦀",s);return Ok(undefined);}};
for(const regs of [M,P,C,W,N,S]){
  const unknown=regs.parse("錯誤☕️");
  if(unknown.ok||unknown.error!=="unknown register")throw Error("register error");
  console.log(regs.values.size);
}

function inspect(classes:typeof MC,arch:Arch){
  const invalid=classes.parse("🍊");
  if(invalid.ok)throw Error("invalid class");
  console.log(JSON.stringify(invalid.error));
  for(const v of classes.values.values()){
    const b=v.variant;
    if(v.name()!==b.name()||b.valid_modifiers(arch,false).length||b.default_modifier(arch)!==null||
       b.suggest_modifier(arch,"I16")!==null||b.suggest_class(arch,"I32")!==null||
       b.is_clobber_only(arch,false))throw Error("class dispatch");
    console.log(b.name(),b.supported_types(arch,false).length);
  }
}
inspect(MC,Arch.M68k);
inspect(PC,Arch.Msp430);
inspect(CC,Arch.CSKY);
inspect(WC,Arch.Wasm32);
inspect(NC,Arch.Nvptx64);
inspect(SC,Arch.SpirV);

const map=MC.regclass_map();
M.fill_reg_map(arch,cpu.options.relocation_model,features,cpu,map);
for(const klass of map.keys()){
  const entries=map.get(klass)!;
  console.log(klass.name(),entries.size);
  for(const v of entries)if(v.name()==="d1"){
    if(!v.validate(arch,cpu.options.relocation_model,features,cpu,true).ok)throw Error("validation");
    console.log(v.reg_class().name());
  }
}
const alias=C.parse("a0"),m=M.parse("d1"),p=P.parse("r7");
if(!alias.ok||!m.ok||!p.ok)throw Error("register");
console.log(alias.value.name(),m.value.reg_class().name(),p.value.variant.reg_class().name());
alias.value.variant.emit(out,Arch.CSKY,null);
m.value.emit(out,arch,null);
p.value.emit(out,Arch.Msp430,null);
const n=NC.parse("reg64");
if(!n.ok)throw Error("type");
console.log(n.value.supported_types(Arch.Nvptx64).length);
const v5=Z.values.get("v5")!;
for(const item of [B.values.get("w3")!,H.values.get("r1_0")!,Z.values.get("f5")!,Z.values.get("v18")!,m.value,
  I.values.get("f3")!,L.values.get("vr3")!]){
  const names:string[]=[];
  item.variant.overlapping_regs(v=>names.push(v.name()));
  console.log(names.join(" "));
}
v5.variant.emit(out,Arch.S390x,null);
function widths(c:typeof IC,narrow:Arch,wide:Arch){
  const value=c.values.get("reg")!.variant;
  console.log(value.supported_types(narrow,false).length,value.supported_types(wide,false).length,
    c.values.get("freg")!.variant.valid_modifiers(wide,true).join(""));
}
widths(IC,Arch.Mips,Arch.Mips64);
widths(LC,Arch.LoongArch32,Arch.LoongArch64);
for(const key of ["vreg","xreg"]){
  const value=LC.values.get(key)!.variant;
  console.log(value.supported_types(Arch.LoongArch32,false).length,value.supported_types(Arch.LoongArch32,true).length);
}

function checkFilters(classes:typeof RC,regs:typeof RV,arch:Arch,features:Set<string>,id:string){
  const output=classes.regclass_map();
  const model=cpu.options.relocation_model;
  regs.fill_reg_map(arch,model,features,cpu,output);
  const counts:number[]=[];
  for(const c of output.keys())counts.push(output.get(c)!.size);
  const r=regs.values.get(id)!.variant;
  console.log(counts.join(","),id,r.validate(arch,model,features,cpu,false).ok,r.validate(arch,model,features,cpu,true).ok);
}
checkFilters(RC,RV,Arch.RiscV64,new Set(["e"]),"x16");
checkFilters(XC,XT,Arch.Xtensa,new Set(["fp","windowed"]),"a7");
checkFilters(XC,XT,Arch.Xtensa,new Set(["loop","mac16","bool","s32c1i"]),"a7");

let converted=0;
for(const source of Object.values(CpuArch))if(typeof source==="number"){
  if(Arch.from_arch(source)===null)throw Error("unknown architecture");
  converted++;
}
console.log(converted,Arch.from_arch(CpuArch.Mips32r6)===Arch.Mips,Arch.from_arch(CpuArch.Other("新架構🦀")));
let sumD=0,sumQ=0,count=0;
for(const reg of SP.values.values()){
  const found=SP.parse(reg.name());
  if(!found.ok||found.value!==reg)throw Error("lost register alias");
  sumD+=found.value.dreg_number()??0;
  sumQ+=reg.qreg_number()??0;
  count++;
}
console.log(count,sumD,sumQ);
for(const a of [Arch.Sparc,Arch.Sparc64])for(const fs of [new Set<string>(),new Set(["v9"])]){
  const sets=SPC.regclass_map(),counts:number[]=[];
  SP.fill_reg_map(a,cpu.options.relocation_model,fs,cpu,sets);
  for(const key of sets.keys())counts.push(sets.get(key)!.size);
  console.log(counts.join(","));
}
const types:InlineAsmType[]=["I64","F16","SveVecBool",["VecI8",1n],["VecF128",18446744073709551615n]];
for(const t of types)if(!InlineAsmType.fmt(t,out).ok)throw Error("failed to display type");
const operands:InlineAsmType[]=["I8","F128",["VecI16",64n],["VecF32",9007199254740995n],"SveVecBool"];
for(const t of operands){
  const size=InlineAsmType.size(t);
  console.log(InlineAsmType.is_integer(t),InlineAsmSize.fixed_size_bytes(size));
}
console.log(AVRC.values.get("reg_pair")!.variant.valid_modifiers(Arch.Avr,false).join(","));
for(const key of ["X","r25r24"]){
  const r=AVR.values.get(key)!;
  for(const m of [null,"h","l"])r.variant.emit(out,Arch.Avr,m);
}
AVR.values.get("r27")!.emit(out,Arch.Avr,"🦀");
import {PowerPCInlineAsmReg as PPC,PowerPCInlineAsmRegClass as PPCC,is_spe} from "../output/rustc_target/src/asm/powerpc";
import {target as spe} from "../output/rustc_target/src/spec/targets/powerpc_unknown_linux_gnuspe";
import {target as unix} from "../output/rustc_target/src/spec/targets/powerpc_unknown_linux_gnu";
import {target as aix} from "../output/rustc_target/src/spec/targets/powerpc64_ibm_aix";
for(const pc of [spe(),unix(),aix()]){
  const a=Arch.from_arch(pc.arch)!;
  const map=PPCC.regclass_map();
  PPC.fill_reg_map(a,pc.options.relocation_model,features,pc,map);
  const counts:number[]=[];
  for(const c of map.keys())counts.push(map.get(c)!.size);
  console.log(is_spe(pc),a,counts.join(","));
}
for(const k of ["v0","vs63","r3","cr","cr0","lr","spe_acc"]){
 const r=PPC.values.get(k)!;
 r.variant.emit(out,Arch.PowerPC,null);
}
import {ArmInlineAsmReg as ARM,ArmInlineAsmRegClass as ARMC} from "../output/rustc_target/src/asm/arm";
import {RelocModel} from "../output/rustc_target/src/spec";
for(const f of [new Set<string>(),new Set(["thumb-mode"]),new Set(["thumb-mode","thumb2"])]){
 const map=ARMC.regclass_map();
 ARM.fill_reg_map(Arch.Arm,RelocModel.Rwpi,f,cpu,map);
 const counts:number[]=[];
 for(const c of map.keys())counts.push(map.get(c)!.size);
 console.log(counts.join(","));
}
for(const m of [null,"e","f"])ARM.values.get("q3")!.variant.emit(out,Arch.Arm,m);
import {AArch64InlineAsmReg as AA,AArch64InlineAsmRegClass as AAC,target_reserves_x18} from "../output/rustc_target/src/asm/aarch64";
for(const a of [Arch.AArch64,Arch.Arm64EC])for(const features of [new Set<string>(),new Set(["reserve-x18"])]){
  const map=AAC.regclass_map();
  AA.fill_reg_map(a,cpu.options.relocation_model,features,cpu,map);
  const counts:number[]=[];
  for(const c of map.keys())counts.push(map.get(c)!.size);
  console.log(target_reserves_x18(cpu,features),counts.join(","));
}
for(const c of AAC.values.values()){
  const v=c.variant, a=Arch.AArch64;
  console.log(c.name(),v.valid_modifiers(a,true).join(""),v.supported_types(a,false).length,v.supported_types(a,true).length);
  const def=v.default_modifier(a);
  if(def)console.log(def.modifier,def.result,String(def.size));
  for(const t of ["I8","I16","I32","F64","I128","SveVecF16",["VecI8",32n]] as InlineAsmType[]){
    const info=v.suggest_modifier(a,t);
    if(info)console.log(info.modifier,info.result,String(info.size));
  }
}
for(const id of ["x0","x20","x30","v0","v31","ffr","p3"]){
  const r=AA.values.get(id)!;
  console.log(r.reg_index(),r.vreg_index());
  r.variant.emit(out,Arch.AArch64,null);
  r.emit(out,Arch.AArch64,"🍎");
}
import {X86InlineAsmReg as X,X86InlineAsmRegClass as XC86} from "../output/rustc_target/src/asm/x86";
for(const a of [Arch.X86,Arch.X86_64]){
  const map=XC86.regclass_map(),model=cpu.options.relocation_model;
  X.fill_reg_map(a,model,features,cpu,map);
  const counts:number[]=[];
  for(const c of map.keys())counts.push(map.get(c)!.size);
  console.log(counts.join(","));
  for(const key of ["ax","ah","si","r10","r9b","xmm8","ymm7","zmm29","k2"]){
    const r=X.values.get(key)!, peers:string[]=[];
    r.overlapping_regs(v=>{peers.push(v.name());});
    console.log(r.variant.validate(a,model,features,cpu,false).ok,peers.join("/"));
    r.variant.emit(out,a,null);
  }
  for(const c of XC86.values.values()){
    const v=c.variant;
    console.log(v.name(),v.valid_modifiers(a,false).join(""),v.supported_types(a,false).length);
    const def=v.default_modifier(a);
    if(def)console.log(def.modifier,def.result,String(def.size));
    for(const t of ["I8","I16","I32","F64","I128","SveVecF16",["VecI8",32n]] as InlineAsmType[]){
      const info=v.suggest_modifier(a,t);
      if(info)console.log(info.modifier,info.result,String(info.size));
      const other=v.suggest_class(a,t);
      if(other)console.log(other.name());
    }
  }
}
for(const m of ["x","l","e","h","r"])X.values.get("ax")!.emit(out,Arch.X86_64,m);
