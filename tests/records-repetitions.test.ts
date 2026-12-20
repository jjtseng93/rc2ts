import {expect,test} from "bun:test";
import {readdirSync} from "node:fs";
import {join} from "node:path";
import {importRules} from "../src/macro-imports";
import {moduleIndex} from "../src/modules";
import {catalogInput,catalogRules,pairedSlice} from "../src/record-catalog";
import {callbacks,visitGroups} from "../src/record-callbacks";
import {characters,choiceRows} from "../src/record-catalog-choices";
import {declaration} from "../src/record-index";
import {emptyEnum,enumRule,literalKeys,receiverMatch,shape,type Macro} from "../src/record-repetitions";
import {groupEnd,rustTokens as t} from "../src/rust";

test("macro capture identity survives renamed and nested repetitions",()=>{
  const pattern="$@name:ident { $($@key:ident,)* }";
  const names=shape(t("$Colors:ident { $($tone:ident,)* }"),pattern)!;
  expect(names.name).toBe("Colors");
  expect(names.key).toBe("tone");
  expect(shape(t("$(Self::$tone => paint($tone),)*"),"$(Self::$@key=>paint($@key),)*",names)).toBe(names);
  expect(shape(t("$(Self::$tone => paint($other),)*"),"$(Self::$@key=>paint($@key),)*",names)).toBeUndefined();
  expect(shape(t("$Colors:ident { $($tone:ident,)+ }"),pattern)).toBeUndefined();
  expect(shape(t("$Colors:ident { $($tone:ident,)* } ;"),pattern)).toBeUndefined();
});

test("repeated enum rules retain the method bodies and every trailing item",()=>{
  const body=`
    ($X:ident { $($k:ident,)* }) => {
        #[derive(Copy, Clone)]
        pub enum $X { $($k,)* }
        impl $X {
            pub fn text(self) -> &'static str {
                match self { $(Self::$k => stringify!($k),)* }
            }
        }
        pub(super) fn count() -> usize { [$($X::$k,)*].len() }
    }`;
  const rule=importRules(t(body),true)[0];
  const {methods,tail}=enumRule(rule,{type:"X",value:"k"});
  expect(methods.get("text")?.slice(0,4)).toEqual(["fn","text","(","self"]);
  expect(tail.join("")).toContain("pub(super)fncount()");
  expect(()=>enumRule(rule,{type:"X",value:"v"})).toThrow();
  for(const change of [
    body.replace("impl $X","impl $Y"),
    body.replace("pub enum","enum"),
    body.replace("#[derive(Copy, Clone)]","#[proc_macro]"),
    body.replace("pub fn","pub const fn"),
    body.replace("fn count", "fn other(){} fn count")
  ])expect(()=>enumRule(importRules(t(change),true)[0],{type:"X",value:"k"})).toThrow();
});

test("match parsing preserves nested expressions, block arms and Unicode",()=>{
  const row=t('match self {Self::東(x)=>{x.name(1,2)} Self::西(z)=>F::wrap(z.read()), Self::Nil=>unreachable!("閉鎖 🦀"),}');
  const arms=receiverMatch(row)!;
  expect(Array.from(arms.keys())).toEqual(["東","西","Nil"]);
  expect(arms.get("東")).toEqual({local:"x",expr:t("x.name(1,2)")});
  expect(arms.get("西")?.expr).toEqual(t("F::wrap(z.read())"));
  expect(arms.get("Nil")?.expr).toEqual(t('unreachable!("閉鎖 🦀")'));
  for(const bad of ["Self::A => a, Self::A => b","Self::A(_) => 1","_=> 2","Self::A(x) if x=>2",
      "Self::A(a,b) => a","Self::A=>a Self::B=>b","Self::A=>{}"])
    expect(receiverMatch(t("match self {"+bad+"}"))).toBeUndefined();
  expect(receiverMatch([...row,";"])).toBeUndefined();
});

test("slice choices validate disjoint keys, qualified patterns, fallback and Unicode",()=>{
  const select=(text:string,panic=true)=>choiceRows({
    keys:["紅","綠"],arch:"裝置",variants:new Set(["甲","乙"]),params:["機種","啟用"],
    named:true,body:t(text),value:characters,panic
  });
  const source="match (self, 機種) { (Self::紅, 裝置::甲)=> &['🍊'], (Self::紅, _) => &[], "+
    "(Self::綠, _) => { if 啟用 { &['綠','\\u{1F980}'] } else { &[] } } }";
  const out=select(source);
  expect(out).toContain('[紅, 裝置.甲, ["🍊"]]');
  expect(out).toContain('[綠, true, ["綠", "🦀"]]');
  expect(select("match self { Self::紅 | Self::綠 => { if 機種 == 裝置::乙 { &['光'] } else { &[] } } }"))
    .toContain('[[紅, 綠], 裝置.乙, ["光"]]');
  expect(select("match self { Self::紅=>&[], _=>&['🌈'] }")).toContain('[綠]: ["🌈"]');
  const fallback=source.replace("(Self::紅, _) => &[], ","").replace(/ }$/,', _=>unreachable!("無效 🦀") }');
  expect(select(fallback)).toContain('"無效 🦀"');
  expect(()=>select(fallback,false)).toThrow();
  for(const [before,after] of [
    ["裝置::甲","裝置::丙"],["Self::綠","Self::藍"],["(Self::紅, _) => &[],",""],
    ["Self::紅, _","Self::紅, 裝置::甲"],["if 啟用","if 忽略"],["(self, 機種)","(self, 其他)"],
    ["裝置::甲","_"],["&['🍊']","&['🍊',unknown()]"],["if 啟用","side_effect(); if 啟用"]
  ])expect(()=>select(source.replace(before,after))).toThrow();
  for(const bad of ["_=>&[], Self::紅=>&[]","Self::紅| => &[]","Self::紅=>&[],Self::紅=>&[]"])
    expect(()=>select("match self { "+bad+" }")).toThrow();
});

test("proving an empty enum requires a concrete declaration without extra attributes",()=>{
  expect(emptyEnum(declaration(t("#[derive(Clone)] pub enum Missing {}")))).toBeTrue();
  for(const item of ["#[macro] enum Missing {}","pub enum One { A }","struct Nothing {}","enum Nothing<T> {}"])
    expect(emptyEnum(declaration(t(item)))).toBeFalse();
});

test("literal type compression never widens identifiers, leading zeroes or large integers",()=>{
  expect(literalKeys(["寄存器16","寄存器32","寄存器64"])).toBe("`寄存器${16 | 32 | 64}`");
  expect(literalKeys(["reg16","reg32","reg64"])).toBe("`reg${16 | 32 | 64}`");
  expect(literalKeys(["reg16","reg032","reg64"])).toBe('"reg16" | "reg032" | "reg64"');
  expect(literalKeys(["a16","b32","a64"])).toBe('"a16" | "b32" | "a64"');
  expect(literalKeys(["key1","key2","key99999999999999999"])).toContain('"key99999999999999999"');
  expect(literalKeys(["local"])).toBe('"local"');
});

const root=join(import.meta.dir,"..","compiler");
const dir=join(root,"rustc_target","src","asm");
const modules=moduleIndex(root,join(import.meta.dir,"..","output"));

function catalog(file:string){
  const source=join(dir,file),{scope}=modules.resolver(source,modules.target(source),()=>"",true).recordIndex!();
  const row=scope.source().tokens;
  function invoke(name:string){
    const i=row.indexOf(name)+2;
    return {name,macro:scope.macro([name])!,input:row.slice(i+1,groupEnd(row,i)-1)};
  }
  return {scope,first:invoke("def_reg_class"),second:invoke("def_regs")};
}

test("index every actual pair of enum expansions and retain aliases, extra classes, filters and errors",()=>{
  let count=0,categories=0,entries=0,errors=0;
  for(const file of readdirSync(dir)){
    if(!file.endsWith(".rs")||["mod.rs","amdgpu.rs"].includes(file))continue;
    const {scope,first,second}=catalog(file);
    const grammar=catalogRules(first.macro,second.macro);
    expect(pairedSlice(scope.macro(["types"])!)).toBe("InlineAsmType");
    const rows=catalogInput(scope,first,second,grammar.entry.invalid);
    count++;
    categories+=rows.classes.length;
    entries+=rows.entries.length;
    errors+=rows.errors.length;
    if(file==="m68k.rs"){
      expect(rows.entries[0]).toEqual({id:"d0",classes:["reg","reg_data"],names:["d0"],filters:[]});
      expect(rows.errors.at(-1)?.[0]).toContain("isp");
    }
    if(file==="x86.rs"){
      expect(rows.entries.find(row=>row.id==="bh")?.filters).toEqual(["rbx_reserved","high_byte"]);
    }
    if(file==="wasm.rs")expect(rows.entries).toHaveLength(0);
  }
  expect([count,categories,entries,errors]).toEqual([19,83,1243,74]);
},60_000);

test("bindings follow the macro and its template when names change, and changed behaviour is rejected",()=>{
  const {scope,first,second}=catalog("m68k.rs");
  function renamed(macro:Macro,changes:Record<string,string>){
    const rename=(row:string[])=>row.map(word=>Object.hasOwn(changes,word)?changes[word]:word);
    return {...macro,name:"名"+macro.name,rules:macro.rules.map(({pattern,expansion})=>({
      pattern:rename(pattern),expansion:rename(expansion)
    }))};
  }
  const change={name:"label",reg:"field",arch:"backend",InlineAsmArch:"Device",class:"category",
    InlineAsmReg:"Item",InlineAsmRegClass:"ItemClass",reg_class:"group",fill_reg_map:"populate"};
  const {entry}=catalogRules(renamed(first.macro,change),renamed(second.macro,change));
  expect([entry.name,entry.Arch,entry.Outer,entry.OuterClass,entry.category,entry.fill])
    .toEqual(["label","Device","Item","ItemClass","group","populate"]);
  expect(pairedSlice(renamed(scope.macro(["types"])!,{InlineAsmType:"Kind",ty2:"payload"}))).toBe("Kind");
  for(const [before,after] of [["false","true"],["insert","remove"],["is_ok","is_err"],["Ok","Err"],["get_mut","get"]]){
    expect(()=>catalogRules(first.macro,renamed(second.macro,{[before]:after}))).toThrow();
  }
  expect(()=>pairedSlice(renamed(scope.macro(["types"])!,{Some:"drop"}))).toThrow();
  for(const [before,after] of [['"d1"','"d0"'],["reg_data","other_class"],["reg_data","reg"]]){
    const input=second.input.map(word=>word===before?after:word);
    expect(()=>catalogInput(scope,first,{...second,input},"error")).toThrow();
  }
});

test("character symbol calls use the declaration's alphabet and UTF-8 fallback",()=>{
  const {scope}=catalog("riscv.rs");
  const fn=scope.find(["sym","character"])!.symbolCharacter!;
  for(const scalar of ["e","9","B","零","🦀","\u{10FFFF}"])expect(fn(scalar)).toBe(scalar);
  for(const invalid of ["","AB","👩‍💻","\uD800"])expect(fn(invalid)).toBeUndefined();
  expect(scope.find(["sym","ascii_letter_digit"])?.symbolCharacter).toBeUndefined();
  expect(scope.find(["sym","fp"])!.symbolValue).toBe("fp");
  expect(catalog("xtensa.rs").scope.find(["kw","Loop"])!.symbolValue).toBe("loop");
});

test("local receiver macros preserve every callback, including combined and repeated groups",()=>{
  const totals=[0,0,0,0];
  const plans=new Map<string,Map<string,string[]>>();
  for(const file of readdirSync(dir)){
    if(!file.endsWith(".rs")||["mod.rs","amdgpu.rs"].includes(file))continue;
    const {scope,first,second}=catalog(file);
    const row=scope.source().tokens;
    const at=row.indexOf("overlapping_regs");
    if(at<0)continue;
    const {item,entries}=catalogInput(scope,first,second,"error");
    const program=callbacks(row.slice(at-1,groupEnd(row,row.indexOf("{",at))),item,entries.map(e=>e.id));
    const replay=new Map<string,string[]>();
    for(const {positions,rows} of visitGroups(program)){
      for(const keys of rows){
        for(const [i,key] of keys.entries())replay.set(key,positions[i].map(j=>keys[j]));
      }
    }
    for(const [key,visits] of program.visits){
      expect(replay.get(key)??[key]).toEqual(visits);
      totals[3]+=visits.length;
    }
    plans.set(file,program.visits);
    totals[0]++;
    totals[1]+=program.passes.length;
    totals[2]+=entries.length;
  }
  expect(totals).toEqual([10,11,941,2081]);
  expect(plans.get("x86.rs")!.get("al")).toEqual(["ax","al"]);
  expect(plans.get("bpf.rs")!.get("w3")).toEqual(["w3","r3"]);
  expect(plans.get("hexagon.rs")!.get("v31_30")).toEqual(["v31_30","v31","v30"]);
  expect(plans.get("s390x.rs")!.get("f2")).toEqual(["v2","f2"]);
});

test("multiple callback invocations compose in source order and unsupported effects cannot disappear",()=>{
  const source=`fn 相關(self, mut 記錄: impl FnMut(顏色)) {
    記錄(self);
    macro_rules! 關係 {
      ($($a:ident : $b:ident),*) => {
        match self {
          $(Self::$a => { 記錄(Self::$b); 記錄(Self::$b); }
            Self::$b => 記錄(Self::$a),)*
          _ => {}
        }
      }
    }
    關係!{ 紅:綠 }
    關係!{ 藍:黃 }
  }`;
  const check=(s:string)=>callbacks(t(s),"顏色",["紅","綠","藍","黃","白"]);
  const p=check(source);
  expect(p.visits.get("紅")).toEqual(["紅","綠","綠"]);
  expect(p.visits.get("黃")).toEqual(["黃","藍"]);
  expect(p.visits.get("白")).toEqual(["白"]);
  expect(visitGroups(p)).toEqual([{positions:[[0,1,1],[1,0]],rows:[["紅","綠"],["藍","黃"]]}]);
  const overlap=check(source.replace("藍:黃","紅:黃"));
  expect(overlap.visits.get("紅")).toEqual(["紅","綠","綠","黃","黃"]);
  expect(()=>visitGroups(overlap)).toThrow("cross-row");
  const repeated=check(source.replace("藍:黃","紅:綠"));
  expect(()=>visitGroups(repeated)).toThrow("repeated");
  const cross=check(source.replace("記錄(Self::$a)","記錄(Self::白)"));
  expect(()=>visitGroups(cross)).toThrow("cross-row");
  for(const [before,after] of [
    ["mut 記錄","記錄"],["FnMut","FnOnce"],["顏色","別的"],["記錄(self);","記錄(self)"],
    ["記錄(self);","記錄(self); observe();"],["記錄(Self::$a)","skip(Self::$a)"],
    ["紅:綠","紅:紅"],["藍:黃","藍:紫"],["_ => {}",""],["match self","match other"],
    ["記錄(Self::$a)","記錄(Self::紫)"],["關係!{ 藍:黃 }","別的!{}"],
  ])expect(()=>check(source.replace(before,after))).toThrow();
});
