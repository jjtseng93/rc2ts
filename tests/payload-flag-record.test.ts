import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {flagRecords} from "../src/payload-flag-record";
import {rustTokens,hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {generatedImports} from "../src/declaration-imports";
import {BitFlags16,BitFlags32} from "../src/compat";
import {rules,flagSource} from "./payload-flag-rules";

const root=join(import.meta.dir,"..");
const data=`use helper::Encode;
use crate::graph::{Mode, Node};

#[derive(Clone, Copy, Encode)]
pub struct Marks(u16);

masks::bitflags! {
    impl Marks: u16 {
        /// 保留 🦀
        const 開 = 1 << 13;
        const CLOSED = 0b11_0011;
    }
}

#[derive(Clone, Copy, Encode)]
pub struct Summary {
    pub marks: Marks,
    pub enabled: bool,
}

impl Summary {
    pub fn done(self) -> bool {
        self.marks.contains(Marks::開 | Marks::CLOSED)
    }
    pub fn check<'a>(&self, mode: Mode<'a>, node: Node<'a>) -> bool {
        if self.enabled && self.marks.contains(Marks::開) && !node.inspect(mode) {
            return false;
        }
        if self.marks.contains(Marks::CLOSED) {
            return false;
        }
        true
    }
    pub fn 允許<'other>(&self, node: Node<'other>, mode: Mode<'other>) -> bool {
        if !self.enabled {
            return false;
        }
        if self.marks.contains(Marks::開 | Marks::CLOSED) && node.inspect(mode) {
            return true;
        }
        false
    }
}`;

test("local flag predicates require the storage, macro and input signatures from the same module",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-flag-record-"));
  try{
    const src=join(temp,"source"),out=join(temp,"out"),file=join(src,"app/src/consumer.rs");
    const pkg=(name:string)=>'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2021"\n';
    await Bun.write(join(src,"helper/Cargo.toml"),pkg("helper")+'[lib]\nproc-macro=true');
    await Bun.write(join(src,"helper/src/lib.rs"),'#[proc_macro_derive(Encode)] pub fn encode() {}');
    await Bun.write(join(src,"app/Cargo.toml"),pkg("app")+'[dependencies]\nhelper={path="../helper"}\nmasks={package="bitflags",version="2"}');
    await Bun.write(join(src,"app/src/lib.rs"),"pub mod graph; pub mod consumer;");
    await Bun.write(join(src,"app/src/graph.rs"),`
      pub struct Mode<'s> { state: &'s bool }
      pub struct Node<'s> { mode: Mode<'s> }
      impl<'s> Node<'s> {
          pub fn inspect(self, source: Mode<'s>) -> bool { self.mode.state == source.state }
      }`);
    await Bun.write(file,data);
    const load=(source:string)=>{
      const flags=flagSource(join(temp,"pkg"),source);
      const index=moduleIndex(src,out,hostCfg(),undefined,undefined,[flags]);
      const target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true);
      return {index,target,resolver,run:(rs:string)=>flagRecords(rustTokens(rs,true),resolver,"@rc2ts/compat")};
    };
    const {index,target,resolver,run}=load(rules);
    const ts=translate(data,target,resolver);
    expect(similarity(data,ts)).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const audit=auditProbe(temp,target,join(out,"tsconfig.json"));
    expect(audit.causes,audit.log).toBe(0);
    expect(ts).toContain("/// 保留 🦀\n    static get 開() { return 1 << 13; }");
    expect(ts).toContain('extends BitFlags16<"Marks">');
    expect(ts).toContain("return this.marks.contains(Marks.開 | Marks.CLOSED);");
    expect(ts).toContain("if (this.enabled && this.marks.contains(Marks.開) && !node.inspect(mode))");
    expect(ts).toContain("public 允許<$other>(node: Node<$other>, mode: Mode<$other>): bool");
    expect(run(data.replace("!node.inspect(mode)","node.inspect(mode)"))).toContain(" && node.inspect(mode)");
    for(const [before,after] of [
      ["Marks(u16)","Marks(u8)"],["1 << 13","1 << 12"],["Marks::CLOSED","Marks::OTHER"],
      ["Marks::開 |","Summary::開 |"],["Marks::開 |","Marks::開 &"],
      ["Marks::CLOSED)","Marks::CLOSED, Marks::開)"],["self.marks","self.enabled"],
      ["impl Summary","impl Marks"],["self.enabled &&","mode &&"],["mode: Mode<'a>","mode: Mode<'absent>"],
      ["node.inspect(mode)","node.inspect(node)"],["node.inspect(mode)","node.inspect()"],
      ["node.inspect(mode)","node.unresolved(mode)"],["return false;","return mode;"],
      ["self.marks.contains","self.marks.overlaps"],["Clone, Copy, Encode","Clone, Copy, Mystery"],
      ["&self, mode:","&self, Marks: bool, mode:"],
    ]){
      expect(data).toContain(before);
      expect(()=>run(data.replace(before,after)),after).toThrow();
    }
    expect(()=>load(rules.replace("BitOr for","NotBitOr for")).run(data)).toThrow("unverified BitOr");
    expect(()=>load(rules.replace("Output = Self","Output = u16")).run(data)).toThrow("unverified BitOr");
    expect(()=>load(rules.replace("self.0 & other.0","self.0 | other.0")).run(data)).toThrow("unverified flag storage");
  }finally{rmSync(temp,{recursive:true,force:true});}
},60_000);

test("a checked field interface can serve a type-only argument without hiding conflicts",async()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-checked-input-"));
  try{
    const name="demo::types::Shape::@input",target=join(root,"Shape.input.d.ts");
    const head="export interface Shape<$a> {\n",full=head+"    size: number;\n}\n";
    const base='declare const tag: unique symbol;\nexport type Shape<$a> = { readonly [tag]: ["demo::types::Shape", $a] };\n';
    const opaque={head,base},disk=(s:string)=>s,paths=new Map<string,string>();
    const users=new Map([["observe.ts",""],["forward.ts",""]]);
    for(const file of users.keys())await Bun.write(join(root,file),"");
    const stored=()=>readFileSync(target,"utf8");
    const header="// Generated by rc2ts.\n";
    for(const order of [[...users.keys()],[...users.keys()].reverse()]){
      const types=generatedImports(root,"type:");
      for(const file of order)types.input(file,name,target,file==="observe.ts"?full:base,opaque);
      expect(()=>types.input("other",name,target,full.replace("number","boolean"),opaque)).toThrow("內容衝突");
      expect(()=>types.input("other",name,target,base.replace("tag","newTag"),opaque)).toThrow("內容衝突");
      expect(()=>types.input("other",name,target,full.replace("$a","$b"),opaque)).toThrow("內容衝突");
      const previous=await types.write(paths,users,disk);
      expect(stored()).toBe(header+full);
      const partial=generatedImports(root,"type:");
      partial.input("forward.ts",name,target,base,opaque);
      const forward=new Map([["forward.ts",""]]);
      await partial.write(paths,forward,disk,previous);
      expect(stored()).toBe(header+full);
      // A failed reader is absent from a complete build's accepted output.
      await types.write(paths,forward,disk);
      expect(stored()).toBe(header+base);
    }
  }finally{rmSync(root,{recursive:true,force:true});}
});

test("native unsigned flag storage retains the upper bits",()=>{
  const small=new BitFlags16<"small">(0x8001),wide=new BitFlags32<"wide">(0x8000_0001);
  expect(small.contains(0x8001)).toBeTrue();
  expect(small.contains(0x8002)).toBeFalse();
  expect(wide.contains(0x8000_0000)).toBeTrue();
  expect(wide.contains(0x8000_0002)).toBeFalse();
  expect(()=>new BitFlags16(0x1_0000)).toThrow(RangeError);
  expect(()=>new BitFlags32(0x1_0000_0000)).toThrow(RangeError);
});

test("every u8 mask keeps short-circuit order and the caller's exact argument identities in JIT and Native",()=>{
  const name="rustc_middle/src/middle/deduced_param_attrs";
  const source=readFileSync(join(root,"compiler",name+".rs"),"utf8"),ts=readFileSync(join(root,"output",name+".ts"),"utf8");
  expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-flag-record-check-"));
  try{
    const expected=["1 2 4 8"];
    for(let bits=0;bits<=255;bits++)for(let flags=0;flags<4;flags++){
      const drop=!!(bits&1),shared=!!(bits&2),write=!!(bits&4),capture=!!(bits&8);
      const destroys=drop&&!!(flags&1),readonly=!write&&!destroys&&(!shared||!!(flags&2));
      const reads=write?"":(drop?"D":"")+(shared&&!destroys?"F":"");
      const captures=drop&&!capture?"D":"";
      expected.push([bits,flags,write&&capture,!!(bits&128),readonly,!capture&&!destroys,reads+"/"+captures].join(" "));
    }
    for(let i=0;i<5;i++)expected.push("RangeError: flag bits out of range");
    const entry=join(import.meta.dir,"payload-flag-record-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:root});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(expected.join("\n")+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
