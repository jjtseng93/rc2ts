import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {callbacks} from "../src/record-callbacks";
import {catalogInput,catalogRules,pairedSlice} from "../src/record-catalog";
import {catalogFilters} from "../src/record-catalog-filters";
import {dispatch} from "../src/record-delegates";
import {declaration,type RecordScope} from "../src/record-index";
import {groupEnd} from "../src/rust";
import {similarity} from "../src/similarity";
import {Err,Ok} from "../src/compat";
import {buildProbe} from "./native-audit";
import {InlineAsmArch as Arch,InlineAsmType,types} from "../output/rustc_target/src/asm";
import {Arch as CpuArch} from "../output/rustc_target/src/spec";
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
  ["riscv",Arch.RiscV64,RC,RV],["xtensa",Arch.Xtensa,XC,XT],["sparc",Arch.Sparc,SPC,SP]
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
  expect([classes,entries,errors]).toEqual([43,733,56]);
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
      "🦀 i64","🦀 f16","🦀 svbool_t","🦀 i8x","🦀 1","🦀 f128x","🦀 18446744073709551615",""
    ].join("\n");
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(expected);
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
