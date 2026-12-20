import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {callbacks} from "../src/record-callbacks";
import {catalogInput,catalogRules,pairedSlice} from "../src/record-catalog";
import {catalogFilters} from "../src/record-catalog-filters";
import {RecordSchema,type Definition} from "../src/record-schema";
import {NameTable} from "../src/record-names";
import {OrdinalMethods} from "../src/record-ordinal";
import {optionalMatch} from "../src/record-optional-match";
import {structure,variants,type Variant} from "../src/record-fields";
import {pairedMethods} from "../src/enum-paired";
import {methodRows} from "../src/record-repetitions";
import {dispatch,enumBody} from "../src/record-delegates";
import {declaration,type RecordScope} from "../src/record-index";
import {groupEnd,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {Err,Ok,fixed,matchTable} from "../src/compat";
import {buildProbe} from "./native-audit";
import {InlineAsmArch as Arch,InlineAsmType,InlineAsmSize,types} from "../output/rustc_target/src/asm";
import {AvrInlineAsmReg as AVR,AvrInlineAsmRegClass as AVRC} from "../output/rustc_target/src/asm/avr";
import {Arch as CpuArch,RelocModel,RustcAbi} from "../output/rustc_target/src/spec";
import {PowerPCInlineAsmReg as PPC,PowerPCInlineAsmRegClass as PPCC,is_spe} from "../output/rustc_target/src/asm/powerpc";
import {ArmInlineAsmReg as ARM,ArmInlineAsmRegClass as ARMC} from "../output/rustc_target/src/asm/arm";
import {AArch64InlineAsmReg as AA,AArch64InlineAsmRegClass as AAC} from "../output/rustc_target/src/asm/aarch64";
import {X86InlineAsmReg as X,X86InlineAsmRegClass as XC86} from "../output/rustc_target/src/asm/x86";
import {M68kInlineAsmReg as M, M68kInlineAsmRegClass as MC} from "../output/rustc_target/src/asm/m68k";
import {Msp430InlineAsmReg as P, Msp430InlineAsmRegClass as PC} from "../output/rustc_target/src/asm/msp430";
import {CSKYInlineAsmReg as C, CSKYInlineAsmRegClass as CC} from "../output/rustc_target/src/asm/csky";
import {WasmInlineAsmReg as W, WasmInlineAsmRegClass as WC} from "../output/rustc_target/src/asm/wasm";
import {NvptxInlineAsmReg as N, NvptxInlineAsmRegClass as NC} from "../output/rustc_target/src/asm/nvptx";
import {SpirVInlineAsmReg as S, SpirVInlineAsmRegClass as SC} from "../output/rustc_target/src/asm/spirv";
import {BpfInlineAsmReg as B, BpfInlineAsmRegClass as BC} from "../output/rustc_target/src/asm/bpf";
import {HexagonInlineAsmReg as H, HexagonInlineAsmRegClass as HC} from "../output/rustc_target/src/asm/hexagon";
import {S390xInlineAsmReg as Z, S390xInlineAsmRegClass as ZC} from "../output/rustc_target/src/asm/s390x";
import {MipsInlineAsmReg as I, MipsInlineAsmRegClass as IC} from "../output/rustc_target/src/asm/mips";
import {LoongArchInlineAsmReg as L, LoongArchInlineAsmRegClass as LC} from "../output/rustc_target/src/asm/loongarch";
import {RiscVInlineAsmReg as RV, RiscVInlineAsmRegClass as RC} from "../output/rustc_target/src/asm/riscv";
import {XtensaInlineAsmReg as XT, XtensaInlineAsmRegClass as XC} from "../output/rustc_target/src/asm/xtensa";
import {SparcInlineAsmReg as SP,SparcInlineAsmRegClass as SPC} from "../output/rustc_target/src/asm/sparc";
import {target} from "../output/rustc_target/src/spec/targets/m68k_unknown_none_elf";

const base=join(import.meta.dir,".."),root=join(base,"compiler"),out=join(base,"output");
const modules=moduleIndex(root,out);
const asm="rustc_target/src/asm";
const samples=[
  ["m68k",Arch.M68k,MC,M],["msp430",Arch.Msp430,PC,P],["csky",Arch.CSKY,CC,C],
  ["wasm",Arch.Wasm32,WC,W],["nvptx",Arch.Nvptx64,NC,N],["spirv",Arch.SpirV,SC,S],
  ["bpf",Arch.Bpf,BC,B],["hexagon",Arch.Hexagon,HC,H],["s390x",Arch.S390x,ZC,Z],
  ["mips",Arch.Mips64,IC,I],["loongarch",Arch.LoongArch32,LC,L],
  ["riscv",Arch.RiscV64,RC,RV],["xtensa",Arch.Xtensa,XC,XT],["sparc",Arch.Sparc,SPC,SP],
  ["avr",Arch.Avr,AVRC,AVR],["arm",Arch.Arm,ARMC,ARM],["powerpc",Arch.PowerPC,PPCC,PPC],
  ["aarch64",Arch.AArch64,AAC,AA],["x86",Arch.X86_64,XC86,X]
] as const;

function inputs(name:string){
  const file=join(root,asm,name+".rs");
  const {scope}=modules.resolver(file,modules.target(file),()=>"",true).recordIndex!();
  const tokens=scope.source().tokens;
  function invocation(id:string){
    const i=tokens.indexOf(id)+2;
    return {name:id,input:tokens.slice(i+1,groupEnd(tokens,i)-1),macro:scope.macro([id])!};
  }
  const a=invocation("def_reg_class"),b=invocation("def_regs");
  const {category,entry}=catalogRules(a.macro,b.macro);
  entry.label=category.name;
  entry.Value=pairedSlice(scope.macro(["types"])!);
  return {file,tokens,scope,owner:a.macro.owner,entry,source:catalogInput(scope,a,b,entry.invalid)};
}

test("the full register files retain every alias, error, extra class and insertion order",()=>{
  const cpu=target(),features=new Set<string>();
  let classes=0,entries=0,aliases=0,errors=0;
  for(const [name,arch,c,r] of samples){
    const {file,source}=inputs(name);
    const rs=readFileSync(file,"utf8"),ts=readFileSync(join(out,asm,name+".ts"),"utf8");
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    for(const comment of rs.match(/^ *\/\/.*$/gm)??[])expect(ts).toContain(comment.trim());
    expect([...c.values.keys()]).toEqual(source.classes);
    expect([...r.values.keys()]).toEqual(source.entries.map(e=>e.id));
    expect(c.parse("無效 🍊")).toEqual(Err(source.classes));
    const map=c.regclass_map();
    for(let i=0;i<2;i++)r.fill_reg_map(arch,cpu.options.relocation_model,features,cpu,map);
    expect(c.regclass_map().size).toBe(source.classes.length);
    for(const cls of source.classes){
      const unit=c.parse(cls);
      if(!unit.ok)throw Error(cls);
      const v=unit.value;
      expect(v.name()).toBe(cls);
      expect(v.variant.name()).toBe(cls);
      for(const enabled of [false,true])
        expect(v.variant.supported_types(arch,enabled)).toBe(v.supported_types(arch,enabled));
      const registered=map.get(v.variant)!;
      expect([...registered].map(entry=>entry.name())).toEqual(
        source.entries.filter(e=>e.classes.includes(cls)&&r.values.get(e.id)!
          .validate(arch,cpu.options.relocation_model,features,cpu,false).ok).map(e=>e.names[0]));
      expect(c.regclass_map().get(v.variant)!.size).toBe(0);
      classes++;
    }
    for(const e of source.entries){
      const v=r.values.get(e.id)!;
      expect(v.reg_class()).toBe(c.values.get(e.classes[0])!);
      expect(v.variant.reg_class()).toBe(v.reg_class().variant);
      expect(v.variant.name()).toBe(e.names[0]);
      for(const spelling of e.names){
        const parsed=r.parse(spelling);
        if(!parsed.ok)throw Error(spelling);
        expect(parsed.value).toBe(v);
        aliases++;
      }
      entries++;
    }
    for(const [labels,msg] of source.errors){
      for(const label of labels)expect(r.parse(label)).toEqual(Err(msg));
      errors++;
    }
  }
  expect([classes,entries,errors]).toEqual([83,1243,74]);
  expect(aliases).toBeGreaterThan(entries);
});

test("each direct and forwarded callback follows the source expansion in order",()=>{
  for(const [name,,,catalog] of samples){
    const {tokens,source}=inputs(name);
    const at=tokens.indexOf("overlapping_regs");
    const visits=at<0?undefined:callbacks(tokens.slice(at-1,groupEnd(tokens,tokens.indexOf("{",at))),
      source.item,source.entries.map(e=>e.id)).visits;
    for(const [id,value] of catalog.values){
      const direct:string[]=[],outer:string[]=[];
      value.overlapping_regs(v=>direct.push(v.name()));
      value.variant.overlapping_regs(v=>outer.push(v.name()));
      const expected=(visits?.get(id)??[id]).map(k=>catalog.values.get(k)!.name());
      expect(direct).toEqual(expected);
      expect(outer).toEqual(expected);
    }
  }
  expect(HC.values.get("vreg")!.variant.supported_types(Arch.Hexagon,false)).toEqual([
    [["VecI32",16n],"hvx-length64b"],[["VecI32",32n],"hvx-length128b"]
  ]);
  expect(HC.values.get("preg")!.variant.is_clobber_only(Arch.Hexagon,false)).toBe(true);
  expect(ZC.values.get("areg")!.variant.is_clobber_only(Arch.S390x,true)).toBe(true);
});

test("features keep their order and a failed format write propagates untouched",()=>{
  expect(types({_:["I8"],simd:["F32",["VecI8",16n]],寬:["I64"]})).toEqual([
    ["I8",null],["F32","simd"],[["VecI8",16n],"simd"],["I64","寬"]
  ]);
  const parsed=C.parse("vr31");
  if(!parsed.ok)throw Error("alias");
  const seen:string[]=[];
  const failure=Err(new Error("無法寫入 🦀"));
  const writer={write_str(s:string){seen.push(s);return failure;}};
  expect(parsed.value.emit(writer,Arch.CSKY,null)).toBe(failure);
  expect(parsed.value.variant.emit(writer,Arch.CSKY,null)).toBe(failure);
  expect(seen).toEqual(["fr31","fr31"]);
  const v=Z.values.get("v8")!;
  expect(v.variant.emit(writer,Arch.S390x,null)).toBe(failure);
  expect(seen).toEqual(["fr31","fr31","%"]);
  const failName={write_str(s:string){seen.push(s);return s==="%"?Ok(undefined):failure;}};
  expect(v.emit(failName,Arch.S390x,null)).toBe(failure);
  expect(seen.slice(-2)).toEqual(["%","v8"]);
});

test("architecture, experimental classes and fallback diagnostics remain independent",()=>{
  for(const [c,narrow,wide] of [[IC,Arch.Mips,Arch.Mips64],[LC,Arch.LoongArch32,Arch.LoongArch64]] as const){
    const value=c.values.get("reg")!.variant;
    expect(value.supported_types(narrow,true).map(row=>row[0])).toEqual(["I8","I16","I32","F16","F32"]);
    expect(value.supported_types(wide,false).map(row=>row[0])).toEqual(["I8","I16","I32","I64","F16","F32","F64"]);
    expect(value.valid_modifiers(narrow,true)).toEqual([]);
  }
  expect(IC.values.get("freg")!.variant.valid_modifiers(Arch.Mips,false)).toEqual(["w"]);
  expect(LC.values.get("freg")!.variant.valid_modifiers(Arch.LoongArch64,false)).toEqual(["w","u"]);
  for(const [name,count,feature] of [["vreg",10,"lsx"],["xreg",16,"lasx"]] as const){
    const v=LC.values.get(name)!.variant;
    expect(v.is_clobber_only(Arch.LoongArch32,false)).toBe(true);
    const enabled=v.supported_types(Arch.LoongArch32,true);
    expect(enabled).toHaveLength(count);
    expect(enabled.every(row=>row[1]===feature)).toBe(true);
    expect(v.supported_types(Arch.LoongArch32,false)).toEqual([]);
    expect(v.supported_types(Arch.LoongArch32,true)).toBe(enabled);
  }
  expect(()=>LC.values.get("reg")!.variant.supported_types(Arch.Mips,false)).toThrow("unsupported register class");
});

test("a clobber may be valid without being allocatable on the reduced instruction set",()=>{
  const cpu=target(),model=cpu.options.relocation_model;
  for(const arch of [Arch.RiscV32,Arch.RiscV64]){
    for(const features of [new Set<string>(),new Set(["e"]),new Set(["E","🍊"])]){
      const map=RC.regclass_map();
      RV.fill_reg_map(arch,model,features,cpu,map);
      for(const [id,r] of RV.values){
        const allowed=!features.has("e")||!/^x(1[6-9]|[23]\d)$/.test(id);
        const result=r.validate(arch,model,features,cpu,false);
        expect(result.ok).toBe(allowed);
        if(!result.ok)expect(result.error).toContain("target feature");
        expect(r.variant.validate(arch,model,features,cpu,true).ok).toBe(true);
        expect(map.get(r.reg_class().variant)!.has(r.variant)).toBe(allowed);
      }
    }
    const types=RC.values.get("reg")!.variant.supported_types(arch,false);
    expect(types.some(([v])=>v==="I64")).toBe(arch===Arch.RiscV64);
  }
});

test("all 64 Xtensa feature combinations gate both validation and allocation",()=>{
  const cpu=target(),model=cpu.options.relocation_model;
  const names=["fp","windowed","loop","bool","mac16","s32c1i"];
  for(let mask=0;mask<64;mask++){
    const features=new Set(names.filter((_,i)=>mask&(1<<i)));
    const map=XC.regclass_map();
    XT.fill_reg_map(Arch.Xtensa,model,features,cpu,map);
    for(const [id,r] of XT.values){
      const required=id==="a7"||id==="a15"?"windowed":/^f\d/.test(id)?"fp":/^b\d/.test(id)?"bool":
        id.startsWith("l")?"loop":/^m\d|^acc/.test(id)?"mac16":id==="scompare1"?"s32c1i":null;
      const allowed=required===null||features.has(required)!==(id==="a7");
      expect(r.variant.validate(Arch.Xtensa,model,features,cpu,false).ok).toBe(allowed);
      expect(map.get(r.reg_class().variant)!.has(r.variant)).toBe(allowed);
    }
  }
  const loop=XT.values.get("lbeg")!;
  const failure=loop.validate(Arch.Xtensa,model,new Set(["Loop"]),cpu,true);
  expect(Object.isFrozen(failure)).toBe(true);
  expect(()=>Object.assign(failure,{ok:true})).toThrow();
  expect(loop.validate(Arch.Xtensa,model,new Set(["Loop"]),cpu,true)).toEqual(Err("target does not support loop registers"));
});

test("catalogue filters verify helper bindings, arguments, guards and both result expressions",()=>{
  const {scope,entry,owner,source}=inputs("riscv");
  const group={n:entry,item:dispatch(owner,entry,false),target:"../spec",arches:new Set<string>()};
  const fns=["is_e","not_e"].map(id=>({id,comments:[],body:scope.source().items.get(id)!.row}));
  const translate=(items=fns)=>catalogFilters(scope,group,source,items);
  expect(translate().locals).toEqual(["not_e","is_e"]);
  const unicode=fns.map(fn=>({...fn,body:fn.body.map(t=>t==="'e'"?"'🍎'":t)}));
  expect(translate(unicode).lines.join("\n")).toContain('.has("🍎")');
  expect(()=>translate(fns.slice(0,1))).toThrow("missing filter");
  expect(()=>translate(fns.slice(1))).toThrow("filter condition");
  for(const [before,after] of [["&&","||"],["contains","insert"],["Err","Ok"],
                              ["is_clobber","unbound"],["'e'","'🍎a'"],["bool","u32"]]){
    const items=fns.map(({body,...rest})=>{
      const row=body.slice(),i=row.lastIndexOf(before);
      if(i>=0)row[i]=after;
      return {...rest,body:row};
    });
    expect(()=>translate(items)).toThrow();
  }
});

test("parent matches allow absent arms only for proven empty payloads and preserve argument order",()=>{
  const {owner,entry}=inputs("wasm");
  const item=dispatch(owner,entry,false),cls=dispatch(owner,entry,true);
  expect([...item.routes.values()].filter(r=>r.empty).map(r=>r.key).sort()).toEqual(["Nvptx","SpirV","Wasm"]);
  expect(item.methods.get("write")!.arities.size).toBe(17);
  expect(cls.methods.get("pairs")!.arities.get("Wasm")).toBe(1);
  expect(cls.methods.get("pairs")!.arities.get("X86")).toBe(2);
  const ts=readFileSync(join(out,asm,"index.ts"),"utf8");
  for(const def of [item,cls])expect(ts).toContain(def.ts);

  const original=owner.source();
  function change(before:string,after:string):RecordScope{
    let count=0;
    const implementations=original.implementations.map(d=>{
      const pattern=before.split(" ");
      const at=d.row.findIndex((token,i)=>token===pattern[0]&&pattern.every((p,j)=>d.row[i+j]===p));
      if(at<0)return d;
      count++;
      const row=d.row.slice();
      row.splice(at,pattern.length,...(after?after.split(" "):[]));
      return declaration(row);
    });
    expect(count).toBeGreaterThan(0);
    return {...owner,source:()=>({...original,implementations})};
  }
  const swapped=change("r . emit ( out , arch , modifier )","r . emit ( out , modifier , arch )");
  const renamed=change("r . reg_class ( )","r . name ( )");
  const missing=change("Self :: X86 ( r ) => r . name ( ) . into ( ) ,","");
  expect(()=>dispatch(swapped,entry,false)).toThrow("mismatched forwarding");
  expect(()=>dispatch(renamed,entry,false)).toThrow("expected direct payload");
  expect(()=>dispatch(missing,entry,false)).toThrow("incomplete dispatch");
  const wrong=change("cb ( Self :: X86 ( r ) )","cb ( Self :: Arm ( r ) )");
  expect(()=>dispatch(wrong,entry,false)).toThrow("mismatched callback");
});

test("a single native call graph exercises all catalogues with zero causes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-registers-"));
  try{
    const entry=join(import.meta.dir,"records-catalog-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const expected=[
      "12","11","54","0","0","0",'["reg","reg_addr","reg_data"]',"reg 2","reg_addr 2","reg_data 3",
      '["reg"]',"reg 2",'["reg","freg"]',"reg 3","freg 1",'["local"]',"local 6",
      '["reg16","reg32","reg64"]',"reg16 3","reg32 5","reg64 7",'["reg"]',"reg 7",
      "reg 12","reg","reg_addr 4","reg_data 8","reg","r0 reg reg","🦀 r0","🦀 d1","🦀 r7","7",
      "w3 r3","r1:0 r1 r0","v5 f5","v18","d1","$f3 $w3","$f3 $vr3 $xr3","🦀 %","🦀 v5",
      "5 7 w","5 7 wu","0 10","0 16","10,32,32 x16 false true","13,16,1,0 a7 false false","13,0,11,16 a7 true true",
      "30 true null","106 992 480","24,32,16,8,1","24,32,32,16,1","25,32,16,8,1","25,32,32,16,1",
      "🦀 i64","🦀 f16","🦀 svbool_t","🦀 i8x","🦀 1","🦀 f128x","🦀 18446744073709551615",
      "true 1n","false 16n","false 128n","false 36028797018963980n","false null",
      "h,l","🦀 X","🦀 XH","🦀 XL","🦀 r25:r24","🦀 r25","🦀 r24","🦀 r27",
      "true 14 26,25,32,32,64,9,1,1,1,1","false 14 26,25,32,32,64,9,1,1,1,0","false 15 27,26,32,20,52,9,1,1,1,0",
      "🦀 0","🦀 63","🦀 3","🦀 cr","🦀 0","🦀 lr","🦀 spe_acc",
      "11,32,16,32,16,8,16,8,4","6,32,16,32,16,8,16,8,4","11,32,16,32,16,8,16,8,4",
      "🦀 q3","🦀 d","🦀 6","🦀 d","🦀 7",""
    ].join("\n");
    let jit:string|undefined;
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      const output=result.stdout.toString();
      expect(output.slice(0,expected.length)).toBe(expected);
      const modifiers=output.slice(expected.length);
      expect(modifiers).toStartWith("false 29,32,16,16,1\ntrue 28,32,16,16,1\nfalse 24,16,16,0,0\ntrue 23,16,16,0,0\n");
      expect(modifiers).toContain("vreg bhsdqvz 22 32\n");
      expect(modifiers).toContain("z z0 Scalable\n");
      expect(modifiers).toContain("5,4,8,8,8,8,7,1,8,8,0\n");
      expect(modifiers).toContain("13,3,13,16,16,32,7,1,8,8,8\n");
      expect(modifiers).toContain("reg lxer 6\nr rax FixedBytes,8\nreg_byte\nx ax FixedBytes,2\ne eax FixedBytes,4\n");
      if(jit!==undefined)expect(output).toBe(jit);
      else jit=output;
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("conversions honor source ordinals, multiple patterns, renames and the payload fallback",()=>{
  const rust=readFileSync(join(root,asm,"mod.rs"),"utf8");
  const body=rust.slice(rust.indexOf("pub enum InlineAsmArch {"),rust.indexOf("impl InlineAsmArch {"));
  const names=[...body.matchAll(/^    (\w+),/gm)].map(m=>m[1]);
  const tags=new Map(names.map((id,i)=>[id,i]));
  expect(names).toHaveLength(28);
  for(const [name,value] of Object.entries(Arch))if(typeof value==="number")expect(tags.get(name)).toBe(value);
  const table=rust.slice(rust.indexOf("impl InlineAsmArch {"),rust.indexOf("pub enum InlineAsmReg {"));
  const expected=new Map<string,number>();
  for(const m of table.matchAll(/^\s*((?:Arch::\w+(?: \| )?)+) => Some\(Self::(\w+)\),/gm)){
    for(const original of m[1].split(" | "))expected.set(original.slice(6),tags.get(m[2])!);
  }
  expect(expected.size).toBe(30);
  for(const [name,value] of Object.entries(CpuArch)){
    if(typeof value==="number")expect<number|null>(Arch.from_arch(value)).toBe(expected.get(name)!);
  }
  expect(Arch.from_arch(CpuArch.Other("非預設架構 🦀"))).toBeNull();
});

test("all displayed scalar and vector types use the original spelling and stop on writer failure",()=>{
  const rust=readFileSync(join(root,asm,"mod.rs"),"utf8");
  const body=rust.slice(rust.indexOf("impl fmt::Display for InlineAsmType {")).split("\n}")[0];
  const lines=[...body.matchAll(/Self::(\w+)(\(n\))? => (?:f\.write_str\(|write!\(f, )"([^"]+)"\),/g)];
  expect(lines).toHaveLength(28);
  for(const [,id,tuple,text] of lines){
    for(const n of tuple?[0n,1n,18446744073709551615n]:[0n]){
      const value=(tuple?[id,n]:id) as InlineAsmType;
      const calls:string[]=[];
      const result=InlineAsmType.fmt(value,{write_str(s){calls.push(s);return Ok(undefined);}});
      expect(result).toEqual(Ok(undefined));
      expect(calls.join("")).toBe(text.replace("{n}",String(n)));
      expect(calls).toHaveLength(tuple?2:1);
      for(let at=1;at<=calls.length;at++){
        const seen:string[]=[],fail=Err(Error("writer stopped"));
        expect(InlineAsmType.fmt(value,{write_str(s){
          seen.push(s);
          return seen.length===at?fail:Ok(undefined);
        }})).toBe(fail);
        expect(seen).toEqual(calls.slice(0,at));
      }
    }
  }
});

test("SPARC filters and range methods use the declared ordinals at every boundary",()=>{
  const cpu=target(),model=cpu.options.relocation_model;
  const keys=[...SP.values.keys()];
  expect(keys).toHaveLength(106);
  expect(SP.parse("g5")).toEqual(Ok(SP.values.get("r5")!));
  for(const [i,key] of keys.entries()){
    const reg=SP.values.get(key)!;
    expect(reg.row.index).toBe(i);
    expect(reg.dreg_number()).toBe(key.startsWith("d")?Number(key.slice(1)):null);
    expect(reg.qreg_number()).toBe(key.startsWith("q")?Number(key.slice(1)):null);
    for(const arch of [Arch.Sparc,Arch.Sparc64])for(const v9 of [false,true]){
      const features=new Set(v9?["v9"]:[]);
      const upper=/^[dq]\d+$/.test(key)&&Number(key.slice(1))>=32;
      const reason=key==="r5"&&arch===Arch.Sparc?"g5 is reserved for system on SPARC32":
        upper&&!v9?"floating point registers in the upper half can only be used on SPARCv9":null;
      for(const clobber of [true,false])
        expect(reg.variant.validate(arch,model,features,cpu,clobber)).toEqual(reason?Err(reason):Ok(undefined));
    }
  }
  const classes=SPC.values.get("reg")!;
  expect(classes.supported_types(Arch.Sparc)).toEqual([["I8",null],["I16",null],["I32",null]]);
  expect(classes.supported_types(Arch.Sparc64)).toEqual([["I8",null],["I16",null],["I32",null],["I64",null]]);
});
test("modified spellings keep high, low, fallback and overlapping aliases distinct",()=>{
  const rs=readFileSync(join(root,asm,"avr.rs"),"utf8");
  const expected=new Map<string,string[]>();
  for(const [,key,normal,high,low] of rs.matchAll(/^\s+(\w+) "([^"]+)" "([^"]+)" "([^"]+)",$/gm))
    expected.set(key,[normal,high,low]);
  expect(expected.size).toBe(14);
  const failure=Err(Error("無法輸出 🦀"));
  for(const key of AVR.values.keys()){
    const reg=AVR.values.get(key)!;
    const row=expected.get(key);
    for(const m of [null,"h","l","🦀"]){
      const seen:string[]=[];
      const out={write_str(s:string){seen.push(s);return failure;}};
      const wanted=row?row[m==="h"?1:m==="l"?2:0]:reg.name();
      expect(reg.emit(out,Arch.Avr,m)).toBe(failure);
      expect(reg.variant.emit(out,Arch.Avr,m)).toBe(failure);
      expect(seen).toEqual([wanted,wanted]);
    }
  }
  expect(AVR.parse("Z")).toEqual(AVR.parse("r31r30"));
  expect(AVR.parse("ZL")).toEqual(AVR.parse("r30"));
  expect(AVRC.values.get("reg_ptr")!.valid_modifiers(Arch.Avr)).toEqual(["h","l"]);
  expect(AVRC.values.get("reg")!.valid_modifiers(Arch.Avr)).toEqual([]);
});

test("spelling macros verify their expansion, even after local renames and Unicode edits",()=>{
  const {scope,source,tokens}=inputs("avr");
  const at=tokens.indexOf("emit_pairs")-2;
  const rule=tokens.slice(at,groupEnd(tokens,at+3));
  const block=tokens.indexOf("impl",at)+2;
  const emit=methodRows(tokens.slice(block+1,groupEnd(tokens,block)-1)).get("emit")!;
  const body=emit.slice(emit.indexOf("{")+1,-1);
  const args=["out","_arch","modifier"];
  const params=["out: fmt.Write","_arch: InlineAsmArch","modifier: Option<char>"];
  const render=(def:string[],expr:string[])=>new NameTable(scope,def,source).render(expr,args,"name","emit",params);
  const rename=(v:string)=>v==="emit_pairs"?"select_names":v==="'h'"?"'🍎'":v==='"XH"'?'"高位🦀"':v;
  const code=render(rule.map(rename),body.map(rename));
  expect(code).toContain("select_names(this, modifier)");
  expect(code).toContain('modifier === "🍎"');
  expect(code).toContain('X: ["X", "高位🦀", "XL"]');
  expect(()=>render(rule,body.map(v=>v==="Z"?"missing":v))).toThrow("unknown modified variant");
  expect(()=>render(rule,body.map(v=>v==="Z"?"X":v))).toThrow("overlapping spelling");
  expect(()=>render(rule.map(v=>v==="name"?"unknown":v),body)).toThrow("fallback");
  expect(()=>render(rule.map(v=>v==="'h'"?"'l'":v),body)).toThrow("overlapping spelling");
});

test("u64 payloads, scalar and scalable size arms retain exact arithmetic",()=>{
  const rust=readFileSync(join(root,asm,"mod.rs"),"utf8");
  const body=rust.slice(rust.indexOf("pub enum InlineAsmType {")).split("\n}")[0];
  const variants=[...body.matchAll(/^    (\w+)(\(u64\))?,/gm)];
  expect(variants).toHaveLength(28);
  const max=0xffff_ffff_ffff_ffffn;
  for(const [,id,tuple] of variants){
    const width=BigInt(id.match(/\d+$/)?.[0]??"0")/8n;
    for(const count of tuple?[0n,1n,9007199254740993n,max/width]:[1n]){
      const ty=(tuple?[id,count]:id) as InlineAsmType;
      expect(InlineAsmType.is_integer(ty)).toBe(/^I\d+$/.test(id));
      const size=InlineAsmType.size(ty);
      expect(size).toEqual(id.startsWith("Sve")?"Scalable":["FixedBytes",width*count]);
      expect(InlineAsmSize.fixed_size_bytes(size)).toBe(id.startsWith("Sve")?null:width*count);
    }
    if(tuple&&width>1n)expect(()=>InlineAsmType.size([id,max/width+1n] as InlineAsmType)).toThrow("invalid u64");
  }
  expect(()=>InlineAsmSize.FixedBytes(-1n)).toThrow("invalid u64");
  expect(()=>InlineAsmSize.FixedBytes(max+1n)).toThrow("invalid u64");
});

test("tuple enum calls resolve bindings, integer width and coverage before generating any method",()=>{
  const {owner}=inputs("avr"),original=owner.source();
  const tuple=(name:string):Variant=>({name,tuple:[["u64"]]});
  const from={name:"Shape",cases:new Map([["One",{name:"One"}],["Many",tuple("Many")],["Vec",tuple("Vec")]])};
  const to={name:"Count",cases:new Map([["Bytes",tuple("Bytes")]])};
  const body="Self::One => Count::Bytes(1), Self::Many(k) | Self::Vec(k) => Count::Bytes(k * 0x10_u64),";
  function render(arms:string){
    const row=rustTokens("impl Shape { pub fn bytes(self) -> Count { match self { "+arms+" } } }");
    const scope={...owner,source:()=>({...original,implementations:[declaration(row)]})};
    return pairedMethods(scope,from,to)!.ts[0];
  }
  expect(render(body)).toContain("Count.Bytes(BigInt(k) * 0x10n)");
  expect(()=>render(body.replace("Self::Vec(k)","Self::Vec(n)"))).toThrow("different values");
  expect(()=>render(body.replace(" | Self::Vec(k)",""))).toThrow("non-exhaustive");
  expect(()=>render(body.replace("k *","q *"))).toThrow("tuple argument");
  expect(()=>render(body.replace("0x10_u64","18446744073709551616"))).toThrow("u64 literal");
  expect(()=>render(body.replace("Count::Bytes","Other::Bytes"))).toThrow("destination variant");
});

test("guarded tables preserve false, numeric zero, wildcard results and diagnostics",()=>{
  type Query=(kind:number,enabled:boolean)=>readonly string[];
  const table=matchTable<Query>({_:["🦀"]},[["v",0,[]],["v",false,["無"]],["v",true,["🍎"]]]);
  const row=table("v");
  expect(row(0,false)).toEqual([]);
  expect(row(1,false)).toEqual(["無"]);
  expect(row(1,true)).toEqual(["🍎"]);
  const shared=matchTable<Query>({_:["🌳"]},[[["first","second"],true,["相同","🌸"]]]);
  for(const id of ["first","second"]){
    expect(shared(id)(0,true)).toEqual(["相同","🌸"]);
    expect(shared(id)(0,false)).toEqual(["🌳"]);
  }
  expect(shared("third")(0,true)).toEqual(["🌳"]);
  expect(table("u")(1,true)).toEqual(["🦀"]);
  expect(()=>matchTable<Query>({},[],"錯誤")("empty")(0)).toThrow("錯誤");
  expect(fixed<()=>number>(0)("v")()).toBe(0);
});

test("Target dereferences and Option variants control all PowerPC filters",()=>{
  const cpu=target(),model=cpu.options.relocation_model,f=new Set<string>();
  for(const abi of [null,RustcAbi.Softfloat,RustcAbi.PowerPcSpe]){
    cpu.options.rustc_abi=abi;
    expect(is_spe(cpu)).toBe(abi===RustcAbi.PowerPcSpe);
    for(const aix of [true,false])for(const arch of [Arch.PowerPC,Arch.PowerPC64]){
      cpu.options.is_like_aix=aix;
      const map=PPCC.regclass_map();
      PPC.fill_reg_map(arch,model,f,cpu,map);
      for(const [id,r] of PPC.values){
        const allowed=id==="r13"?aix&&arch===Arch.PowerPC:id==="r29"?arch!==Arch.PowerPC:
          /^v(2\d|3[01])$|^vs(5[2-9]|6[0-3])$/.test(id)?!aix:id!=="spe_acc"||abi===RustcAbi.PowerPcSpe;
        expect(r.validate(arch,model,f,cpu,true).ok).toBe(allowed);
        expect(r.variant.validate(arch,model,f,cpu,false).ok).toBe(allowed);
        expect(map.get(r.reg_class().variant)!.has(r.variant)).toBe(allowed);
      }
    }
  }
  const source=readFileSync(join(root,asm,"powerpc.rs"),"utf8").split("do_emit! {")[1];
  const emitted=new Map([...source.matchAll(/\((\w+), "([^"]+)"\)/g)].map(m=>[m[1],m[2]]));
  expect(emitted.size).toBe(PPC.values.size);
  for(const [id,r] of PPC.values){
    const seen:string[]=[];
    const sink={write_str(s:string){seen.push(s);return Ok(undefined);}};
    expect(r.variant.emit(sink,Arch.PowerPC64,"🍊").ok).toBe(true);
    expect(seen).toEqual([emitted.get(id)!]);
  }
});

test("conditional frame pointers and fallible calls preserve the first error on ARM",()=>{
  const cpu=target();
  for(let mask=0;mask<16;mask++){
    const darwin=cpu.options.is_like_darwin=!!(mask&1);
    const windows=cpu.options.is_like_windows=!!(mask&2);
    const thumb=!!(mask&4),thumb2=!!(mask&8),r7=darwin||(!windows&&thumb);
    const features=new Set<string>(["🌐"]);
    if(thumb)features.add("thumb-mode");
    if(thumb2)features.add("thumb2");
    for(const model of [RelocModel.Static,RelocModel.Ropi,RelocModel.Rwpi,RelocModel.RopiRwpi]){
      const map=ARMC.regclass_map();
      ARM.fill_reg_map(Arch.Arm,model,features,cpu,map);
      const rwpi=model===RelocModel.Rwpi||model===RelocModel.RopiRwpi;
      for(const n of [7,8,9,10,11,12,14])for(const clobber of [false,true]){
        const r=ARM.values.get("r"+n)!;
        const error=n>=8&&thumb&&!thumb2&&!clobber?"Thumb-1":n===9&&rwpi?"RWPI":
          (n===7&&r7||n===11&&!r7)?"frame pointer":null;
        const result=r.variant.validate(Arch.Arm,model,features,cpu,clobber);
        expect(result.ok).toBe(error===null);
        if(!result.ok)expect(result.error).toContain(error!);
        if(!clobber)expect(map.get(r.reg_class().variant)!.has(r.variant)).toBe(!error);
      }
    }
  }
});

test("ordinal formatting checks bounds, modifiers and both writer failures",()=>{
  const seen:string[]=[];
  const sink={write_str(s:string){seen.push(s);return Ok(undefined);}};
  for(let i=0;i<16;i++){
    const r=ARM.values.get("q"+i)!;
    for(const modifier of [null,"e","f","🍎"]){
      seen.length=0;
      expect(r.emit(sink,Arch.Arm,modifier).ok).toBe(true);
      expect(seen).toEqual(modifier===null?["q"+i]:["d",String(i*2+Number(modifier==="f"))]);
    }
  }
  expect(()=>ARM.values.get("r3")!.emit(sink,Arch.Arm,"e")).toThrow("assertion failed");
  for(const stop of [1,2]){
    seen.length=0;
    const failure=Err(new Error("錯誤🍎"));
    const writer={write_str(s:string){seen.push(s);return seen.length===stop?failure:Ok(undefined);}};
    expect(ARM.values.get("q3")!.variant.emit(writer,Arch.Arm,"f")).toBe(failure);
    expect(seen).toEqual(["d","7"].slice(0,stop));
  }
});

test("direct catalogue calls check signatures, target fields, guards, OR patterns and Option paths",()=>{
  for(const name of ["powerpc","arm"]){
    const {scope,entry,owner,source}=inputs(name);
    const schema=new RecordSchema(),spec=scope.find([entry.Target])!.owner;
    // Load only the fields under test. The unrelated linker flags require
    // a locked external macro dependency in the full compiler build.
    const groupDefs=new Map<string,Definition>();
    schema.modules.set(spec,groupDefs);
    for(const [id,fields] of [["TargetOptions",["is_like_darwin","is_like_windows","is_like_aix","rustc_abi"]],
                             ["Target",["options"]]] as const){
      const decl=spec.source().items.get(id)!,original=structure(decl)!;
      const def:Definition={...spec.find([id])!,source:decl.row.join(" "),decl,fields:new Map()};
      for(const key of fields){
        const f=original.get(key)!;
        def.fields!.set(key,{...f,ref:schema.type(spec,f.type)});
      }
      groupDefs.set(id,def);
    }
    schema.include(spec.find([entry.Model])!);
    const arches=new Set(Object.keys(Arch).filter(k=>typeof Arch[k as keyof typeof Arch]==="number"));
    const group={n:entry,item:dispatch(owner,entry,false),target:"../spec",arches,schema};
    const fns=[...scope.source().items].filter(([,d])=>d.row[d.start]==="fn").map(([id,d])=>({
      id,comments:[],body:d.row.slice(d.start),exported:d.vis==="crate",
    }));
    function change(before:string,after:string){
      let touched=false;
      const pattern=before.split(" ");
      const edited=fns.map(f=>{
        const body=f.body.slice();
        const i=body.findIndex((_,i)=>pattern.every((v,j)=>body[i+j]===v));
        if(i>=0){
          body.splice(i,pattern.length,...after.split(" "));
          touched=true;
        }
        return {...f,body};
      });
      expect(touched).toBe(true);
      return catalogFilters(scope,group,source,edited);
    }
    const direct=catalogFilters(scope,group,source,fns);
    expect(direct.dispatch).toContain("switch (id)");
    if(name==="arm"){
      expect(direct.lines.join("\n")).toContain("if (!result.ok) return result;");
      expect(()=>change("? ;",";")).toThrow("fallible");
      expect(()=>change("target , is_clobber ) ?","is_clobber , target ) ?")).toThrow("fallible");
      expect(()=>change("RopiRwpi","Rwpi")).toThrow("repeated");
      expect(()=>change("| RelocModel :: RopiRwpi","|")).toThrow("incomplete");
      expect(()=>change("is_like_darwin","absent_field")).toThrow();
    }else{
      expect(direct.lines.join("\n")).toContain("export function is_spe(");
      expect(()=>change("PowerPcSpe","Missing")).toThrow("record equality");
      expect(()=>change("RustcAbi","RelocModel")).toThrow("record equality");
      expect(()=>change("Some","Ok")).toThrow();
      expect(()=>change("is_spe ( target )","is_spe ( _arch )")).toThrow("unknown predicate");
    }
  }
});

function spellings(name:string){
  const {scope,source,entry}=inputs(name);
  const d=scope.source().implementations.find(d=>d.row[d.start+1]===source.item)!;
  const members=methodRows(d.row.slice(d.start+3,-1)),fn=members.get("emit")!;
  const body=fn.slice(fn.indexOf("{")+1,-1);
  const arch=name==="x86"?"arch":"_arch",args=["out",arch,"modifier"];
  const params=["out: fmt.Write",arch+": InlineAsmArch","modifier: Option<char>"];
  const render=(input:string[])=>new NameTable(scope,undefined,source,entry.Arch,new Set(["X86","X86_64"]))
    .render(input,args,"name","emit",params);
  return {scope,source,members,render,body};
}

test("range formatters verify the array bound, architecture, fallback, capture and Unicode",()=>{
  const {render,body}=spellings("x86");
  const replace=(a:string,b:string)=>render(body.map(t=>t===a?b:t));
  expect(replace("'a'","'🍎'")).toContain('["🍎", "b", "c", "d"]');
  expect(replace('"e{root}x"','"前{root}🦀"')).toContain('write(out, "前{root}🦀", root)');
  expect(()=>replace("X86_64","X86")).toThrow("invalid modifier default");
  expect(()=>replace("dx","si")).toThrow("index out of bounds");
  expect(()=>replace("ax","cx")).toThrow("index out of bounds");
  expect(()=>replace("xmm0","ymm0")).toThrow("prefix and offset");
  expect(()=>replace("'l'","'x'")).toThrow("modifier key");
  expect(()=>replace("'d'","'超長'")).toThrow("character");
  expect(()=>replace('"e{root}x"','"{other}"')).toThrow("capture");
  expect(()=>replace("unreachable","other")).toThrow();
  expect(()=>replace("r15","missing")).toThrow("unknown ordinal");
});

test("optional ordinal tables use explicit payloads and verify variant and method identities",()=>{
  const {scope,source,members,body,render}=spellings("aarch64");
  const table=members.get("reg_index")!,range=members.get("vreg_index")!;
  function add(id:string,row:string[]){
    const state=new OrdinalMethods(scope,source,[]);
    if(!state.add(id,row))throw SyntaxError("invalid ordinal method");
    return state;
  }
  expect(add("reg_index",table.map(v=>v==="20"?"42":v)).tables[0]).toContain("x20: 42");
  expect(add("vreg_index",range).ordinals.get("v0")).toBe(29);
  for(const [key,value] of [["x20","x18"],["x0","x19"],["20","4294967296"],["None","Some"],[source.item,"Other"]]){
    expect(()=>add("reg_index",table.map(v=>v===key?value:v))).toThrow();
  }
  expect(()=>add("vreg_index",range.map(v=>v==="v31"?"x30":v))).toThrow("range");
  expect(render(body.map(t=>t==="'v'"?"'🌐'":t))).toContain('modifier ?? "🌐"');
  expect(()=>render(body.map(t=>t==="32"?"4294967296":t))).toThrow("capture");
  expect(()=>render(body.map(t=>t==='"{prefix}{index}"'?'"{index}{prefix}"':t))).toThrow("capture");
});

test("nested guards reject differently bound sizes, conversion payloads and unreachable cases",()=>{
  const {owner,source,scope,entry:n}=inputs("x86");
  const value={name:n.Value,cases:variants(enumBody(owner,n.Value).body)};
  const size={name:"InlineAsmSize",cases:variants(enumBody(owner,"InlineAsmSize").body),partialEq:true};
  const group={n,info:{convertible:true},size,valueMethods:pairedMethods(owner,value,size),
    sizeMethods:pairedMethods(owner,size),arches:new Set(["X86","X86_64"])};
  const methods=dispatch(owner,n,true).methods;
  const block=scope.source().implementations.find(d=>d.row[d.start+1]===source.bucket)!;
  const bodies=methodRows(block.row.slice(block.start+3,-1));
  function render(kind:"suggest"|"info",key:string,replacement:string,ctx=group){
    const decl=methods.get(kind)!,fn=bodies.get(decl.id)!;
    const body=fn.slice(fn.indexOf("{")+1,-1);
    expect(body).toContain(key);
    const ids=kind==="suggest"?["_arch","ty"]:["arch","ty"];
    const params=[ids[0]+": InlineAsmArch","ty: InlineAsmType"];
    return optionalMatch(source,ctx,decl,ids,params,body.map(v=>v===key?replacement:v),kind==="suggest"?"Option<Self>":decl.result);
  }
  expect(render("info",'"eax"','"結果🍊"')).toContain('"結果🍊"');
  expect(render("info","64","0x40_u64")).toContain("case 0x40n");
  for(const [key,value] of [["size","is_integer"],["arch","other"],["into","into_iter"],["Self","Other"],
    ["64","32"],["X86_64","unknown"],["FixedBytes","Scalable"],["2","18446744073709551616"]]){
    expect(()=>render("info",key,value)).toThrow();
  }
  expect(()=>render("info","ty","ty",{...group,info:{convertible:false}})).toThrow("unresolved");
  expect(()=>render("suggest","reg_byte","unknown")).toThrow("suggested class");
  expect(()=>render("suggest","==","!=")).toThrow("class guard");
  expect(()=>render("suggest","ty","ty",{...group,size:{...size,partialEq:false}})).toThrow("class guard");
});
