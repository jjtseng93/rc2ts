import {expect,test} from "bun:test";
import {Err,Ok} from "../src/compat";
import {InlineAsmArch as Arch,InlineAsmSize,InlineAsmType,ModifierInfo,type Reg} from "../output/rustc_target/src/asm";
import {AArch64InlineAsmReg as A,AArch64InlineAsmRegClass as AC,target_reserves_x18} from "../output/rustc_target/src/asm/aarch64";
import {X86InlineAsmReg as X,X86InlineAsmRegClass as XC} from "../output/rustc_target/src/asm/x86";
import {Env,Os} from "../output/rustc_target/src/spec";
import {target} from "../output/rustc_target/src/spec/targets/aarch64_unknown_linux_gnu";

function spelling(r:Reg,arch:Arch,modifier:string|null){
  const writes:string[]=[];
  const out={write_str(s:string){writes.push(s);return Ok(undefined);}};
  expect(r.variant.emit(out,arch,modifier).ok).toBe(true);
  const text=writes.join("");
  writes.length=0;
  expect(r.emit(out,arch,modifier).ok).toBe(true);
  expect(writes.join("")).toBe(text);
  return text;
}

test("all AArch64 spellings preserve missing indices, vector views, aliases and Unicode modifiers",()=>{
  for(const [id,r] of A.values){
    const number=Number(id.slice(1));
    expect(r.reg_index()).toBe(id.startsWith("x")?number:null);
    expect(r.vreg_index()).toBe(id.startsWith("v")?number:null);
    expect(spelling(r,Arch.AArch64,null)).toBe(id);
    for(const ch of ["w","q","z","🍏"])expect(spelling(r,Arch.Arm64EC,ch)).toBe(
      /^[xv]/.test(id)?ch+number:id);
  }
  expect(A.parse("x19").ok).toBe(false);
  expect(A.parse("w29").ok).toBe(false);
  expect(A.parse("wlr")).toEqual(Ok(A.values.get("x30")!));
  expect(A.parse("z31")).toEqual(Ok(A.values.get("v31")!));
});

test("x18 reservations compose with Arm64EC restrictions and both map indexes",()=>{
  const cpu=target();
  for(const os of [Os.Android,Os.Fuchsia,Os.Linux])for(let mask=0;mask<16;mask++){
    cpu.options.os=os;
    cpu.options.env=(mask&1)?Env.Ohos:Env.Gnu;
    cpu.options.is_like_darwin=!!(mask&2);
    cpu.options.is_like_windows=!!(mask&4);
    const features=new Set([mask&8?"reserve-x18":"reserve_x18","🦀"]);
    const reserved=os!==Os.Linux||!!mask;
    expect(target_reserves_x18(cpu,features)).toBe(reserved);
    for(const arch of [Arch.AArch64,Arch.Arm64EC]){
      const map=AC.regclass_map(),model=cpu.options.relocation_model;
      A.fill_reg_map(arch,model,features,cpu,map);
      for(const [id,r] of A.values){
        const ec=/^x(13|14|23|24|28)$|^v(1[6-9]|2\d|3[01])$|^p\d+$|^ffr$/.test(id);
        const allowed=!(reserved&&id==="x18"||ec&&arch===Arch.Arm64EC);
        expect(r.validate(arch,model,features,cpu,true).ok).toBe(allowed);
        expect(map.get(r.reg_class().variant)!.has(r.variant)).toBe(allowed);
      }
    }
  }
});

function info(modifier:string,result:string,bytes:number|null):ModifierInfo{
  return {modifier,result,size:bytes===null?"Scalable":["FixedBytes",BigInt(bytes)]};
}

test("tuple conversion, size guards and optional modifiers distinguish zero, scalable and unsupported sizes",()=>{
  const a=Arch.AArch64,reg=AC.values.get("reg")!.variant;
  expect(ModifierInfo.from(["🍎","測試",InlineAsmSize.FixedBytes(1n)])).toEqual(info("🍎","測試",1));
  expect(reg.default_modifier(a)).toEqual(info("x","x0",8));
  for(const [ty,bytes,ch] of [
    ["I8",1,"b"],["F16",2,"h"],["I32",4,"s"],["F64",8,"d"],["I128",16,"q"],
    ["SveVecBool",null,"z"],[["VecI16",4n],8,"d"],[["VecI8",0n],0,null],
    [["VecI8",32n],32,null],[["VecI8",18446744073709551615n],-1,null],
  ] as [InlineAsmType,number|null,string|null][]){
    expect(reg.suggest_modifier(a,ty)).toEqual(bytes===8?null:info("w","w0",4));
    for(const id of ["vreg","vreg_low16"]){
      const v=AC.values.get(id)!;
      const result=ch?info(ch,ch+"0",bytes):null;
      expect(v.suggest_modifier(a,ty)).toEqual(result);
      expect(v.variant.suggest_modifier(a,ty)).toEqual(result);
      expect(v.default_modifier(a)).toEqual(info("v","v0",16));
      expect(v.variant.supported_types(a,true).filter(([v])=>v==="SveVecI128")).toHaveLength(2);
      expect(v.variant.supported_types(a,false).some(([,sym])=>sym==="sve")).toBe(false);
    }
  }
  const overflow:InlineAsmType=["VecI16",1n<<63n];
  expect(()=>reg.suggest_modifier(a,overflow)).toThrow();
  expect(AC.values.get("ffr")!.suggest_modifier(a,overflow)).toBeNull();
  expect(XC.values.get("xmm_reg")!.suggest_class(Arch.X86,overflow)).toBeNull();
});

test("x86 class recommendations preserve identity and architecture guards",()=>{
  const byte=XC.values.get("reg_byte")!;
  for(const arch of [Arch.X86,Arch.X86_64]){
    const wide=arch===Arch.X86_64;
    for(const id of ["reg","reg_abcd"]){
      const c=XC.values.get(id)!;
      expect(c.suggest_class(arch,"I8")).toBe(byte);
      expect(c.variant.suggest_class(arch,["VecI8",1n])).toBe(byte.variant);
      expect(c.variant.suggest_class(arch,"I16")).toBeNull();
      expect(c.default_modifier(arch)).toEqual(wide?info("r","rax",8):info("e","eax",4));
      expect(c.variant.suggest_modifier(arch,"I16")).toEqual(info("x","ax",2));
      expect(c.variant.suggest_modifier(arch,"I32")).toEqual(wide?info("e","eax",4):null);
      expect(c.variant.suggest_modifier(arch,"F64")).toBeNull();
    }
    for(const len of [0,16,32,64,128]){
      const ty:InlineAsmType=["VecI8",BigInt(len)];
      const small=info("x","xmm0",16);
      expect(XC.values.get("ymm_reg")!.variant.suggest_modifier(arch,ty)).toEqual(len===32?null:small);
      expect(XC.values.get("zmm_reg")!.variant.suggest_modifier(arch,ty)).toEqual(
        len===64?null:len===32?info("y","ymm0",32):small);
    }
  }
});

test("x86 architecture filters use the first error on multi-filter rows and preserve map membership",()=>{
  const cpu=target(),model=cpu.options.relocation_model,features=new Set<string>();
  for(const arch of [Arch.X86,Arch.X86_64]){
    const map=XC.regclass_map(),wide=arch===Arch.X86_64;
    X.fill_reg_map(arch,model,features,cpu,map);
    for(const [id,r] of X.values){
      const vec=/^[xyz]mm(\d+)$/.exec(id);
      const needs64=/^(r\d+b?|[sd]il|tmm\d+)$/.test(id)||!!vec&&Number(vec[1])>=8;
      const error=wide?/^b[xlh]$/.test(id)?"rbx":/^[acd]h$/.test(id)?"high byte":null:
        id==="si"?"esi":needs64?"only available":null;
      const result=r.validate(arch,model,features,cpu,false);
      expect(result.ok).toBe(!error);
      if(!result.ok)expect(result.error).toContain(error!);
      expect(r.variant.validate(arch,model,features,cpu,true)).toEqual(result);
      expect(map.get(r.reg_class().variant)!.has(r.variant)).toBe(!error);
    }
  }
  expect(()=>X.values.get("r8")!.validate(Arch.Arm,model,features,cpu,false)).toThrow();
});

test("x86 spelling ranges retain the source's modifier defaults, aliases and unreachable arms",()=>{
  for(const arch of [Arch.X86,Arch.X86_64]){
    const prefix=arch===Arch.X86?"e":"r";
    for(const [id,r] of X.values){
      const spell=(m:string|null)=>spelling(r,arch,m);
      if(/^[a-d]x$/.test(id)){
        expect(spell(null)).toBe(prefix+id);
        for(const m of ["l","h","x"])expect(spell(m)).toBe(id[0]+m);
        for(const m of ["e","r"])expect(spell(m)).toBe(m+id);
        expect(()=>spell("🍎")).toThrow();
      }else if(id==="si"||id==="di"){
        expect(spell(null)).toBe(prefix+id);
        expect(spell("l")).toBe(id+"l");
        expect(spell("x")).toBe(id);
        expect(()=>spell("h")).toThrow();
      }else if(/^r\d+$/.test(id)){
        expect(spell(null)).toBe(arch===Arch.X86?id+"d":id);
        for(const [m,suffix] of [["l","b"],["x","w"],["e","d"],["r",""]])expect(spell(m)).toBe(id+suffix);
        expect(()=>spell("h")).toThrow();
      }else if(/^[xyz]mm/.test(id)){
        expect(spell(null)).toBe(id[0]+id.slice(3));
        for(const ch of ["x","y","z","🍎"])expect(spell(ch)).toBe(ch+id.slice(3));
      }else{
        expect(spell(null)).toBe(r.name());
        expect(spell("🍎")).toBe(r.name());
      }
    }
  }
  expect(X.parse("xmm29")).toEqual(Ok(X.values.get("zmm29")!));
  expect(X.parse("ymm16")).toEqual(Ok(X.values.get("zmm16")!));
  expect(()=>spelling(X.values.get("ax")!,Arch.Arm,null)).toThrow();
});

test("the first failed write stops the prefix, value and suffix sequence",()=>{
  for(const [reg,arch,modifier,parts] of [
    [X.values.get("ax")!,Arch.X86_64,"e",["e","a","x"]],
    [X.values.get("di")!,Arch.X86,"l",["di","l"]],
    [X.values.get("zmm31")!,Arch.X86_64,"🦀",["🦀","31"]],
    [A.values.get("v0")!,Arch.AArch64,"d",["d","0"]],
  ] as const){
    for(let stop=1;stop<=parts.length;stop++){
      const seen:string[]=[],failure=Err(new Error("失敗"));
      const sink={write_str(s:string){seen.push(s);return seen.length===stop?failure:Ok(undefined);}};
      expect(reg.variant.emit(sink,arch,modifier)).toBe(failure);
      expect(seen).toEqual(parts.slice(0,stop));
    }
  }
});
