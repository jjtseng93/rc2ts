import {expect,test} from "bun:test";
import {readdirSync} from "node:fs";
import {join} from "node:path";
import {importRules} from "../src/macro-imports";
import {moduleIndex} from "../src/modules";
import {catalogInput,catalogRules,pairedSlice} from "../src/record-catalog";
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
