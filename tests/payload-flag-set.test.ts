import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Err,Ok,FlagSet8,FlagSet32,serde} from "../src/compat";
import {FlagOperations} from "../src/payload-set-operations";
import {flagIterator,schemaObject,stringInput} from "../src/payload-set-source";
import {declaration,type RecordScope} from "../src/record-index";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {SanitizerSet} from "../output/rustc_structures/src/sanitizer_set";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"..");
const read=(name:string)=>readFileSync(join(root,name),"utf8");

test("the set provider, unit tests and record users share a single runtime class",()=>{
  for(const base of ["sanitizer_set","tests"]){
    const path="rustc_structures/src/"+base;
    expect(similarity(read("compiler/"+path+".rs"),read("output/"+path+".ts"))).toBeGreaterThanOrEqual(.6);
  }
  const spec=read("output/rustc_target/src/spec/index.ts");
  expect(spec).toContain('import { SanitizerSet } from "rustc_structures/sanitizer_set";');
  const variants=read("output/rustc_attr_ir/src/data_structures.AttributeKind.variants.ts");
  expect(variants).toContain('import { SanitizerSet } from "rustc_structures/sanitizer_set";');
  expect(read("output/rustc_structures/src/tests.ts")).toContain('import { SanitizerSet } from "./sanitizer_set";');
  expect(SanitizerSet.ADDRESS).toBe(SanitizerSet.ADDRESS);
  const first=SanitizerSet.ADDRESS.union(SanitizerSet.MEMORY).mutually_exclusive()!;
  first.reverse();
  expect(SanitizerSet.ADDRESS.union(SanitizerSet.MEMORY).mutually_exclusive()![0]).toBe(SanitizerSet.ADDRESS);
});

test("the original flag table determines order, exclusions, display and fallible parsing on JIT and AOT",()=>{
  const source=read("compiler/rustc_structures/src/sanitizer_set.rs");
  const flags=new Map([...source.matchAll(/const (\w+)\s*=\s*1 << (\d+);/g)].map(m=>[m[1],1<<Number(m[2])]));
  const labels=new Map([...source.matchAll(/SanitizerSet::(\w+) => "([^"]+)"/g)].map(m=>[m[1],m[2]]));
  const pairs=[...source.matchAll(/\(SanitizerSet::(\w+), SanitizerSet::(\w+)\)/g)]
    .map(m=>[flags.get(m[1])!,flags.get(m[2])!]);
  expect(flags.size).toBe(14);
  expect(pairs.length).toBe(31);
  const all=[...flags.values()].reduce((a,b)=>a|b,0),names=[...flags.keys()].map(k=>labels.get(k)!);
  const target=read("compiler/rustc_target/src/spec/targets/x86_64_unknown_linux_gnu.rs")
    .match(/supported_sanitizers\s*=([^;]+);/)![1];
  const supported=[...target.matchAll(/SanitizerSet::(\w+)/g)].reduce((bits,m)=>bits|flags.get(m[1])!,0);
  const expected=[
    String(supported),names.join(", "),[...flags.keys()].join(" | "),"SanitizerSet 0 0 "+all,"string "+names.join(","),
    ...[...flags.values()].map(String),"custom: unknown sanitizer 名稱🦀","invalid 2 bytes, expected a string",
    "1 ","2 address","3 address, ","ADDRESS | 0xc000","1","49152",
  ];
  for(let bits=0;bits<=all;bits++){
    const input=((bits*31)^0x5a5a)&65535;
    let allowed=input;
    for(const [x,y] of pairs){
      if(bits&x)allowed&=~y;
      if(bits&y)allowed&=~x;
    }
    const [a,b]=pairs.find(([x,y])=>(bits&x)&&(bits&y))??[0,0];
    expected.push([bits,a,b,bits|allowed,input].join(" "));
  }
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-flag-set-"));
  try{
    const entry="tests/payload-flag-set-aot.ts";
    const {probe,causes,log}=buildProbe(temp,entry);
    expect(causes,log).toBe(0);
    for(const argv of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(argv,{cwd:root});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(expected.join("\n")+"\n");
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},60_000);

test("narrow and wide sets preserve unnamed bits and the first formatting failure",()=>{
  class Byte extends FlagSet8<Byte>{constructor(bits:number){super(bits,["LEFT","RIGHT"],Byte);}}
  class Word extends FlagSet32<Word>{constructor(bits:number){super(bits,["LEFT","RIGHT"],Word);}}
  expect(()=>new Byte(256)).toThrow(RangeError);
  expect(()=>new SanitizerSet(-1)).toThrow(RangeError);
  expect(()=>new Word(2**32)).toThrow(RangeError);
  expect(new Word(0x80000001).iter().map(v=>v.bits())).toEqual([1,0x80000000]);
  expect(new Word(0xffffffff).difference(new Word(1)).bits()).toBe(0xfffffffe);
  expect(new Byte(0xa2).debug()).toBe("RIGHT | 0xa0");
  expect(new Byte(0).debug()).toBe("");
  const log:string[]=[],error=Err(Error("stop"));
  expect(new Byte(0x83).debug_fmt({write_str(text){log.push(text);return text==="RIGHT"?error:Ok(undefined);}})).toBe(error);
  expect(log).toEqual(["LEFT"," | ","RIGHT"]);
  expect(()=>new SanitizerSet(0x4000).fmt({write_str(){return Ok(undefined);}})).toThrow("unrecognized sanitizer 0x4000");
  const visitor=new serde.StringVisitor({invalid_value(bytes,expected){return [bytes.length,expected];}});
  expect(visitor.visit_string("名字🦀")).toEqual(Ok("名字🦀"));
  expect(()=>visitor.visit_str("\ud800")).toThrow(TypeError);
  expect(visitor.visit_bytes(new Uint8Array([0xff]))).toEqual(Err([1,"a string"]));
  expect(visitor.visit_byte_buf(new TextEncoder().encode("\ufeff名稱🦀"))).toEqual(Ok("\ufeff名稱🦀"));
});

test("pair operations validate Rust receivers, references, binding order and captured errors",()=>{
  const ops=new FlagOperations("Mark",new Set(["開","閉"]),false);
  const pairs="const PAIRS: &'static [(Mark, Mark)] = &[(Self::開, Mark::閉)];";
  expect(ops.pairs(declaration(rustTokens(pairs)))).toContain("[Mark.開, Mark.閉]");
  const combine="for &(l,r) in Self::PAIRS { if self.contains(l) && other.contains(r) { other -= r; } } other | self";
  expect(ops.combine(rustTokens(combine),"other")).toContain("other = other.difference(r)");
  const lookup="Self::PAIRS.into_iter().find(|&(l,r)| self.contains(*r) && self.contains(*l)).copied()";
  expect(ops.find(rustTokens(lookup))).toContain("this.contains(r) && this.contains(l)");
  expect(ops.stringsMatch(rustTokens('Ok(match s { "🦀" => Mark::開, x => return Err(format!("無效 {x}")), })'),"s"))
    .toContain('["🦀", Mark.開]');
  for(const [from,to] of [["l,r","l,l"],["Self::PAIRS","Self::OTHER"],["other -= r","self -= r"],
    ["other -= r","other |= r"],["contains(l)","contains(*l)"],["other | self","other | unknown"]])
    expect(()=>ops.combine(rustTokens(combine.replace(from,to)),"other")).toThrow();
  expect(()=>ops.find(rustTokens(lookup.replace("*r","r")))).toThrow();
  expect(()=>ops.find(rustTokens(lookup.replace(".copied()","")))).toThrow();
  expect(()=>ops.stringsMatch(rustTokens('Some(match self { Mark::NO => "x", _ => return None })'))).toThrow();
  expect(()=>ops.stringsMatch(rustTokens('Ok(match s { "x" => Mark::閉, x => return Err(format!("{y}")), })'),"s")).toThrow();
});

test("a local package or an empty implementation cannot stand in for the dependency",()=>{
  for(const local of [true,false]){
    const fake=(id:string)=>({id,local,registry:local?undefined:id.split("::")[0]+"-1.0.0",packageTokens:()=>[]});
    const scope={
      find(path:string[]){
        if(path.at(-1)==="Cow")return {external:"alloc::borrow::Cow"};
        if(path.at(-1)==="TryFrom")return {external:"core::convert::TryFrom"};
        const name=path.at(-1)!;
        const id=name==="Schema"?"schemars::schema":name==="SchemaGenerator"?"schemars::generate":
          name==="json_schema"?"schemars::macros":name==="JsonSchema"?"schemars":"serde_core::de";
        const kind=name==="json_schema"?"macro":name.startsWith("Schema")?"struct":"trait";
        return {name,kind,owner:fake(id)};
      },
      macro(){return {name:"bitflags",owner:{...fake("bitflags"),find(){return undefined;}}};},
    } as unknown as RecordScope;
    expect(()=>schemaObject(scope,"schemars",[])).toThrow("unverified");
    expect(()=>stringInput(scope,"serde")).toThrow();
    expect(()=>flagIterator(scope,["bitflags","bitflags"])).toThrow("unverified");
  }
});
