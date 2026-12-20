import {orderedKey,RecordSchema} from "../src/record-schema";
import {projections} from "../src/record-projection";
import {RecordFunctions,signature} from "../src/record-functions";
import {similarity,SimilarityError} from "../src/similarity";
import {mkdtempSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {moduleIndex} from "../src/modules";
import {BTreeMap} from "../src/compat";
import {expect,test} from "bun:test";
import {recordInitializer} from "../src/record-syntax";
import {rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {auditExample} from "./example-audit";

test("struct updates preserve statement order, ownership of scalar fields and UTF-8",()=>{
  const source=`
    #[derive(Copy, Clone)]
    struct Pair { a:i32, b:i32 }
    fn make() -> Pair { println!("後面 🍋"); Pair {a:0, b:1} }
    fn first() -> i32 { println!("前面 🌱"); 20 }
    fn main(){
      let a = 40;
      let mut old = Pair { a, b: 1 };
      old.b = 2;
      let next = Pair { a: first(), ..make() };
      let last = Pair { b: next.a, ..old };
      println!("{} {} {} {}", old.a, old.b, next.b, last.b);
    }`;
  const {ts,passed}=auditExample(source);
  expect(passed).toBeTrue();
  expect(ts).toContain("{a, b: 1}");
  expect(ts).toContain("{...old, b: next.a}");
  const run=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(ts)});
  expect(run.stderr.toString()).toBe("");
  expect(run.stdout.toString()).toBe("前面 🌱\n後面 🍋\n40 2 1 20\n");
});

test("flat initializers split at field boundaries and require defaults for bare ..",()=>{
  const names=["x","y","z"];
  const row=rustTokens("x: n < m, y: G::<A,B>::new(1,2), ..source()");
  const {base,fields,remaining}=recordInitializer(row,names);
  expect(base).toEqual(rustTokens("source()"));
  expect(fields.map(f=>f.value)).toEqual([["n","<","m"],rustTokens("G::<A,B>::new(1,2)")]);
  expect([...remaining]).toEqual(["z"]);
  expect(recordInitializer(["x",",",".."],names,new Set(["y","z"])).base).toEqual([]);
  expect(()=>recordInitializer(["x",",",".."],names,new Set(["y"]))).toThrow("missing field z");
  expect(()=>recordInitializer(rustTokens("..a, x"),names)).toThrow("last");
  expect(()=>recordInitializer(rustTokens("..a,"),names)).toThrow("comma");
});

test("invalid struct construction and assignment stop before TypeScript emission",()=>{
  const program=(stmt:string)=>translate("struct A {x:i32, y:i32} fn main(){ let a=A{x:0,y:0}; "+stmt+" }");
  for(const [stmt,message] of [
    ["let b=A{x:1};","missing field y"],
    ["let b=A{x:1,x:2,..a};","duplicate field x"],
    ["let b=A{x:1,z:2,..a};","unknown or duplicate field z"],
    ["let b=A{x:1,..};","update base"],
    ["let b=A{x:1,..0};","E0308"],
    ["let b=A{x,..a};","unknown local x"],
    ["a.x=9;","E0594"],
    ["let mut c=A{..a};c.z=9;","E0609"],
  ])expect(()=>program(stmt)).toThrow(message);
});

async function indexed<T>(lib:string,modules:Record<string,string>,
    run:(index:ReturnType<typeof moduleIndex>,path:(name:string)=>string)=>Promise<T>,macroEnv?:ReadonlyMap<string,string>){
  const root=mkdtempSync(join(tmpdir(),"rust-struct-"));
  const src=join(root,"src"),dst=join(root,"output"),path=(name:string)=>join(src,"data/src",name+".rs");
  try{
    await Bun.write(join(src,"data/Cargo.toml"),'[package]\nname="cart"\nedition="2021"\n');
    await Bun.write(path("lib"),lib);
    for(const [name,body] of Object.entries(modules))await Bun.write(path(name),body);
    return await run(moduleIndex(src,dst,undefined,undefined,undefined,undefined,undefined,undefined,macroEnv),path);
  }finally{rmSync(root,{recursive:true,force:true});}
}

test("enum-keyed collections retain order, duplicates, borrowed strings and private use bindings",async()=>{
  const source=`use std::borrow::Cow;
    use std::collections::BTreeMap;
    use crate::Day;
    pub type Schedule=BTreeMap<Day, Vec<Cow<'static,str>>>;
    pub(super) fn new(rows:&[(Day,&[&'static str])])->Schedule {
        rows.iter().map(|(day, line)| (*day, line.iter().map(|s| (*s).into()).collect())).collect()
    }
    pub fn weekdays()->Schedule {
        new(&[(Day::Friday, &["週末☕"]), (Day::Monday, &["早安"]), (Day::Friday, &["午餐🍱", "回家"])])
    }
    pub fn weekend()->Schedule { new(&[]) }
  `;
  await indexed("pub enum Day { Monday, Tuesday, Wednesday, Thursday, Friday } mod meals;",{meals:source},async(m,path)=>{
    const file=path("meals"),target=m.target(file);
    const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
    const ts=emit(source);
    expect(ts).toContain("rows.map(([day, line])");
    expect(ts).toContain("import { Day }");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect([...api.weekdays()]).toEqual([[0,["早安"]],[4,["午餐🍱","回家"]]]);
    expect(api.weekend().size).toBe(0);
    expect(()=>emit(source.replace("Day::Monday","Day::Yesterday"))).toThrow();
    expect(()=>emit(source.replace("(*s).into()","(*day).into()"))).toThrow();
  });
  expect([...BTreeMap.collect([[11,"上"],[2,"下"],[11,"左"]])]).toEqual([[2,"下"],[11,"左"]]);
});

test("small providers still need a passing projection even with verified constructors and macros",async()=>{
  const library=`use std::borrow::Cow;
    enum Kind { Small, Large }
    pub struct Limits {
      pub max_count: Option<u64> = None,
      pub enabled: bool = true,
      pub greeting: Cow<'static, str> = Cow::Borrowed("嗨 🐣"),
      pub names: Cow<'static,[Cow<'static,str>]> = words![],
      pub flags: u16 = 3,
    }
    pub struct Menu { pub choices: Cow<'static,[Kind]> }
    pub struct Output { pub limits: Limits, pub menu: Menu }
    impl Menu {
        pub fn choose(k: Kind) -> Menu {
            let choices: &[_] = match k {
              Kind::Small => &[Kind::Small],
              Kind::Large => &[Kind::Small, Kind::Large],
            };
            Menu { choices: Cow::Borrowed(choices) }
        }
    }
    macro_rules! words {
        () => { ::std::borrow::Cow::Borrowed(&[]) };
        ($($item:expr),+ $(,)?) => { ::std::borrow::Cow::Borrowed(&[$(::std::borrow::Cow::Borrowed($item),)*]) };
    }
    pub(crate) use words;
    mod seed; mod consumer;`;
  const seed=`use crate::{Limits, words};
    pub(crate) fn make() -> Limits {
      Limits { max_count: Some(18446744073709551615), names: words!["甲🦀","乙"], .. }
    }`;
  const consumer=`use crate::{Limits, Output, Menu, Kind as K, seed};
    pub fn build() -> Output {
      let mut config = seed::make();
      config.enabled = false;
      Output {
        limits: Limits { flags: 42, ..config },
        menu: Menu::choose(K::Large),
      }
    }`;
  await indexed(library,{seed,consumer},async(m,path)=>{
    const file=path("seed"),target=m.target(file);
    const resolve=m.resolver(file,target,()=>undefined,true);
    const {scope,env}=resolve.recordIndex!(),schema=new RecordSchema();
    const root=schema.connect(scope.find(["Limits"])!);
    const group=projections(schema,root,env).get(root.owner)!;
    expect(group.ts).toContain('Cow.Borrowed("嗨 🐣")');
    expect(group.ts).toContain("case Kind.Large: choices = [Kind.Small, Kind.Large]");
    expect(group.ts).toContain("export function words<T>");
    expect(similarity(group.source,group.ts)).toBeLessThan(0.6);
    expect(()=>translate(seed,target,resolve)).toThrow(SimilarityError);
  });
});

test("translated target factories use the upstream defaults, metadata and independent mutable bases",async()=>{
  const dir=join(import.meta.dir,"../output/rustc_target/src/spec");
  const {StdCrate,StdSupport,Arch,CfgAbi}=await import(join(dir,"index.ts"));
  const {target:riscv}=await import(join(dir,"targets/riscv32i_unknown_none_elf.ts"));
  const {target:thumb}=await import(join(dir,"targets/thumbv7em_none_eabi.ts"));
  const {target:arm}=await import(join(dir,"targets/aarch64_wrs_vxworks.ts"));
  const {opts}=await import(join(dir,"base/arm_none.ts"));
  const platform=riscv(),controller=thumb(),device=arm();
  expect(platform.arch).toBe(Arch.RiscV32);
  expect(platform.options.max_atomic_width).toBe(32n);
  expect(platform.options.eh_frame_header).toBe(false);
  expect(platform.options.default_address_space).toEqual([0]);
  expect(device.options.vendor).toBe("wrs");
  expect(device.options.max_atomic_width).toBe(128n);
  expect(device.options.families).toEqual(["unix"]);
  expect(controller.options.cfg_abi).toBe(CfgAbi.Eabi);
  expect(controller.options.c_enum_min_bits).toBe(8n);
  expect(controller.options.linker).toBe("rust-lld");
  expect(controller.options.max_atomic_width).toBe(32n);
  expect(opts().max_atomic_width).toBeNull();
  expect(StdSupport.from_crate(StdCrate.Std).default).toEqual([StdCrate.Core,StdCrate.Alloc,StdCrate.Std]);
  expect(StdSupport.from_crate(StdCrate.Core).default).toEqual([StdCrate.Core,StdCrate.Alloc]);
  expect(StdSupport.from_crate(StdCrate.Alloc).supported).toEqual([StdCrate.Core]);
  expect(StdSupport.empty().default).toEqual([]);
  const seed=opts();
  seed.pre_link_args.set(0,["example"]);
  expect(opts().pre_link_args.size).toBe(0);
});


test("a sibling impl resolves the receiver alias, visibility and build-time option presence",async()=>{
  const lib=`
  pub enum DeliveryStatus { Pending, InTransit(u32), Delivered }
  pub struct DeliveryOptions {
      pub delivery_status: DeliveryStatus,
      pub estimated_delivery_time: u32,
      pub allow_weekend_delivery: bool,
      pub require_recipient_signature: bool,
  }
  pub struct Shipment {
      pub tracking_number: u32,
      pub delivery_options: DeliveryOptions,
  }
  mod builder;
  mod factories;
  mod another;
  `;
  const factories=`use crate::DeliveryStatus as State;
    impl State {
      pub(super) fn in_transit(tracking_number:u32) -> Self {
         Self::InTransit(tracking_number)
      }
    }`;
  const another=`enum DeliveryStatus { Small(u32), Big }
    impl DeliveryStatus { pub fn in_transit(value:u32)->Self { Self::Small(value) } }`;
  const builder=`use crate::{DeliveryOptions, DeliveryStatus, Shipment};
  pub fn dispatch(tracking_number: u32) -> Shipment {
      let mut delivery_options = DeliveryOptions {
          delivery_status: DeliveryStatus::Pending,
          estimated_delivery_time: 48,
          allow_weekend_delivery: false,
          require_recipient_signature: true,
      };
      if option_env!("WEEKEND_DELIVERY").is_some() {
          delivery_options.delivery_status = DeliveryStatus::in_transit(tracking_number);
          delivery_options.allow_weekend_delivery = true;
      }
      Shipment { tracking_number, delivery_options }
  }`;
  const attempt=(implementation:string,setting?:string)=>indexed(lib,{factories:implementation,builder,another},async(m,path)=>{
    const file=path("builder"),target=m.target(file);
    const resolver=m.resolver(file,target,()=>undefined,true);
    const ctx=resolver.recordIndex!(),schema=new RecordSchema();
    const root=schema.connect(ctx.scope.find(["Shipment"])!);
    const group=projections(schema,root,ctx.env).get(root.owner)!;
    const ts=translate(builder,target,resolver);
    expect(similarity(group.source,group.ts)).toBeGreaterThanOrEqual(0.6);
    expect(similarity(builder,ts)).toBeGreaterThanOrEqual(0.6);
    expect(group.ts).toContain("DeliveryStatus.InTransit(tracking_number)");
    expect(group.ts).not.toContain("Small");
    expect(ts).toContain("DeliveryStatus.in_transit(tracking_number)");
    expect(ts).toContain("let delivery_options: DeliveryOptions =");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const mod=await import(target);
    return mod.dispatch(41).delivery_options;
  },setting===undefined?new Map():new Map([["WEEKEND_DELIVERY",setting]]));
  const absent=await attempt(factories);
  expect(absent.allow_weekend_delivery).toBeFalse();
  expect(absent.delivery_status).toBe(0);
  const present=await attempt(factories,"");
  expect(present.allow_weekend_delivery).toBeTrue();
  expect(present.delivery_status).toEqual({tag:1,v0:41});
  await expect(attempt(factories.replace("pub(super)",""))).rejects.toThrow("unsupported associated value");
  await expect(attempt(factories.replace("Self::InTransit","Self::Missing"))).rejects.toThrow();
  await expect(attempt(factories+" impl State { pub fn in_transit(x:u32)->Self { Self::InTransit(x) } }")).rejects.toThrow("duplicate factory");
});

test("Linux GNU defaults call the projected payload constructor only for a supplied option",async()=>{
  const dir=join(import.meta.dir,"../output/rustc_target/src/spec");
  const {Cc,LinkerFlavor,Lld,LinkSelfContainedDefault,LinkSelfContainedComponents}=await import(join(dir,"index.ts"));
  const {opts}=await import(join(dir,"base/linux_gnu.ts"));
  const {target}=await import(join(dir,"targets/aarch64_unknown_linux_gnu.ts"));
  expect(opts().linker_flavor).toEqual(LinkerFlavor.Gnu(Cc.Yes,Lld.No));
  expect(LinkSelfContainedDefault.with_linker()).toEqual(LinkSelfContainedDefault.WithComponents(LinkSelfContainedComponents.LINKER));
  expect(target().llvm_target).toBe("aarch64-unknown-linux-gnu");
});

test("ordered keys compare enum payloads and UTF-8, keep vector identity and isolate independent maps",async()=>{
  const {LinkerFlavor,Cc,Lld}=await import(join(import.meta.dir,"../output/rustc_target/src/spec/index.ts"));
  const values=BTreeMap.new<import("../output/rustc_target/src/spec/index").LinkerFlavor,string[]>();
  const key=LinkerFlavor.Gnu(Cc.Yes,Lld.No);
  values.set(LinkerFlavor.Bpf,["後"]);
  expect(Object.keys(LinkerFlavor.Bpf)).toEqual(Object.keys(key));
  expect(values.get({...LinkerFlavor.Bpf})).toEqual(["後"]);
  expect(values.has(LinkerFlavor.EmCc)).toBeFalse();
  values.entry(key).or_default().extend(["first"]);
  values.set(LinkerFlavor.Gnu(Cc.Yes,Lld.Yes),["前"]);
  values.set(LinkerFlavor.Gnu(Cc.No,Lld.No),["另一組"]);
  const borrowed=values.entry(LinkerFlavor.Gnu(Cc.Yes,Lld.No)).or_default();
  borrowed.extend(["📄"]);
  expect(values.size).toBe(4);
  expect(values.get(LinkerFlavor.Gnu(Cc.Yes,Lld.No))).toBe(borrowed.value);
  expect([...values.values()]).toEqual([["前"],["first","📄"],["另一組"],["後"]]);
  expect(values.has(LinkerFlavor.Gnu(Cc.Yes,Lld.No))).toBeTrue();
  values.set(LinkerFlavor.Gnu(Cc.Yes,Lld.No),["更新"]);
  expect(values.get(key)).toEqual(["更新"]);
  expect(values.delete(LinkerFlavor.Gnu(Cc.Yes,Lld.No))).toBeTrue();
  expect(values.get(key)).toBeUndefined();
  const names=BTreeMap.new<string,number>();
  const input=["🦀","\uE000","中","a","👩🏿‍🔬","e\u0301","é"];
  for(let i=0;i<input.length;i++)names.set(input[i],i);
  expect([...names.keys()]).toEqual(["a","e\u0301","é","中","\uE000","👩🏿‍🔬","🦀"]);
  expect([...BTreeMap.new<number,string>().set(9,"a").set(10,"b").set(1,"c").keys()]).toEqual([1,9,10]);
});

test("ordered entries require representable keys and derived ordering of every component",async()=>{
  const lib=`use std::collections::BTreeMap;
    #[derive(Ord)] enum Flag { On, Off }
    enum Custom { On, Off }
    #[derive(Ord)] enum Pair { All, Some(Flag, Flag) }
    #[derive(Ord)] enum Other { Some(Custom) }
    #[derive(Ord)] enum Named { Some { first: Flag } }
    #[derive(Ord)] enum Nested { Some(Pair) }
    #[derive(Ord)] enum Long { Some(Flag, Flag, Flag) }
    #[derive(Ord)] enum Scalar { Some(u32) }`;
  await indexed(lib,{},async(m,path)=>{
    const file=path("lib"),schema=new RecordSchema();
    const {scope}=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const key=(name:string)=>schema.type(scope,rustTokens("BTreeMap<"+name+", u16>")).args[0];
    expect(orderedKey(key("Pair"),true)).toBeTrue();
    expect(orderedKey(key("Other"),true)).toBeFalse();
    expect(orderedKey(key("Custom"),true)).toBeFalse();
    for(const name of ["Named","Nested","Long","Scalar"])expect(()=>key(name)).toThrow("unsupported ordered key");
  });
});

test("translated static and mutable methods share only the twin flavors specified by Rust",async()=>{
  const dir=join(import.meta.dir,"../output/rustc_target/src/spec");
  const {TargetOptionsClass:TargetOptions,LinkerFlavor:F,Cc,Lld,add_link_args}=await import(join(dir,"index.ts"));
  const {target:linux}=await import(join(dir,"targets/x86_64_unknown_linux_gnu.ts"));
  const {target:windows}=await import(join(dir,"targets/x86_64_pc_windows_gnu.ts"));
  const {target:vega}=await import(join(dir,"targets/aarch64_vega_linux_gnu.ts"));
  const {opts:uwp}=await import(join(dir,"base/windows_uwp_msvc.ts"));
  const cc=F.Gnu(Cc.Yes,Lld.No),lld=F.Gnu(Cc.Yes,Lld.Yes);
  const base=linux().options;
  expect(base.pre_link_args.get(cc)).toEqual(["-m64"]);
  base.add_pre_link_args(cc,["檔案📄"]);
  expect(base.pre_link_args.get(lld)).toEqual(["-m64","檔案📄"]);
  expect(base.pre_link_args.get(lld)).not.toBe(base.pre_link_args.get(cc));
  expect(linux().options.pre_link_args.get(cc)).toEqual(["-m64"]);
  const win=windows().options;
  expect(win.pre_link_args.get(lld)).toEqual(["-fno-use-linker-plugin","-Wl,--dynamicbase",
    "-Wl,--disable-auto-image-base","-m64","-Wl,--high-entropy-va"]);
  expect(win.late_link_args.get(cc).filter((s:string)=>s==="-lmsvcrt")).toHaveLength(2);
  expect(uwp().pre_link_args.get(F.Msvc(Lld.Yes))).toEqual(["/NOLOGO","/APPCONTAINER","mincore.lib"]);
  expect(vega().options.vendor).toBe("vega");
  expect(vega().metadata.description).toContain("Vega");
  const table=TargetOptions.link_args(F.Darwin(Cc.No,Lld.No),["🦀"]);
  add_link_args(table,F.Unix(Cc.Yes),["獨立"]);
  add_link_args(table,F.Bpf,["BPF"]);
  expect(table.size).toBe(4);
  expect(table.get(F.Darwin(Cc.No,Lld.Yes))).toEqual(["🦀"]);
  expect(table.get(F.Unix(Cc.No))).toBeUndefined();
  expect(table.get(F.Bpf)).toEqual(["BPF"]);
  expect(()=>TargetOptions.link_args(lld,["invalid"])).toThrow("assertion failed");
});

test("projected methods resolve renamed maps and reordered patterns in a vocabulary module",async()=>{
  const lib=`use std::borrow::Cow;
    use std::collections::BTreeMap;
    #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)] pub enum Script { Traditional, Simplified }
    #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)] pub enum Language {
        English, Cantonese(Script), Mandarin(Script), Japanese
    }
    pub type WordLists = BTreeMap<Language, Vec<Cow<'static, str>>>;
    pub struct Vocabulary {
        pub translations: WordLists = WordLists::new(),
        pub fallback_language: Language = Language::English,
        pub preserve_duplicates: bool = true,
    }
    fn append_words(table: &mut WordLists, language: Language, words: &[&'static str]) {
        save_translations(table, language, words.iter().copied().map(Cow::Borrowed))
    }
    fn save_translations(
        table: &mut WordLists,
        language: Language,
        words: impl Iterator<Item = Cow<'static, str>> + Clone,
    ) {
        let mut append = |key| table.entry(key).or_default().extend(words.clone());
        append(language);
        match language {
            Language::Mandarin(script) => {
                assert_eq!(script, Script::Traditional);
                append(Language::Cantonese(script));
            }
            Language::English | Language::Japanese | Language::Cantonese(..) => {}
        }
    }
    impl Vocabulary {
        pub fn initial_words(language: Language, words: &[&'static str]) -> WordLists {
            let mut translations = WordLists::new();
            append_words(&mut translations, language, words);
            translations
        }
        pub fn append_translations(&mut self, language: Language, words: &[&'static str]) {
            append_words(&mut self.translations, language, words);
        }
    }
    mod glossary;`;
  const caller=`use crate::{Language, Script, Vocabulary, append_words as store};
    pub fn glossary() -> Vocabulary {
        let mut translations = Vocabulary::initial_words(
            Language::Mandarin(Script::Traditional), &["你好👋"]
        );
        store(&mut translations, Language::Japanese, &["こんにちは"]);
        let mut glossary = Vocabulary { translations, .. };
        glossary.append_translations(Language::Cantonese(Script::Traditional), &["早晨"]);
        glossary
    }`;
  const attempt=(src:string,check?:(error:SyntaxError|undefined)=>void)=>indexed(src,{glossary:caller},async(m,path)=>{
    const file=path("glossary"),target=m.target(file);
    const resolve=m.resolver(file,target,()=>undefined,true);
    const ctx=resolve.recordIndex!(),schema=new RecordSchema();
    const root=schema.connect(ctx.scope.find(["Vocabulary"])!);
    const code=new RecordFunctions(schema,ctx.scope,ctx.env);
    const group=projections(schema,root,ctx.env,new Map(),code.methods).get(root.owner)!;
    if(check)return check(root.unavailable?.get("initial_words"));
    expect(group.ts).toContain("case 2:");
    expect(group.ts).toContain("append(Language.Cantonese(script))");
    expect(group.ts).toContain("English: { tag: 0, v0: undefined }");
    expect(group.ts).toContain("switch (language.tag)");
    expect(group.ts).not.toContain("typeof language");
    expect(group.ts).toContain("assert_eq(script, Script.Traditional)");
    expect(group.ts).not.toContain("case 1:");
    const binding=schema.find(ctx.scope,["store"])!;
    const helper=schema.procedures.get(binding.owner)!.get(binding.name)!;
    code.functions.set("store",{...helper,name:"store"});
    const emit=(body:string)=>{
      const row=rustTokens(body),start=row.indexOf("fn");
      const fn=signature(schema,ctx.scope,row.slice(start),0,"pub");
      code.functions.set(fn.name,fn);
      return code.emit(fn);
    };
    expect(emit(caller)).toContain('store(translations, Language.Japanese, ["こんにちは"])');
    expect(emit(caller)).toContain('glossary.append_translations(Language.Cantonese(Script.Traditional), ["早晨"])');
    expect(()=>emit(caller.replace("let mut glossary","let glossary"))).toThrow("immutable receiver");
    expect(()=>emit(caller.replace("&mut translations","translations"))).toThrow("mutable borrow");
    expect(()=>emit(caller.replace("let mut translations","let translations"))).toThrow("mutable borrow");
    // Small projections still need the same similarity as full source files.
    expect(similarity(group.source,group.ts)).toBeLessThan(0.6);
    expect(()=>translate(caller,target,resolve)).toThrow(SimilarityError);
    expect(await Bun.file(target).exists()).toBeFalse();
  });
  await attempt(lib);
  await attempt(lib.replace("Language::Japanese | ",""),err=>expect(err?.message).toContain("incomplete"));
  await attempt(lib.replace("Language::Japanese |","Language::English |"),err=>expect(err?.message).toContain("duplicate"));
  await attempt(lib.replace("map(Cow::Borrowed)","map(Cow::Owned)"),err=>expect(err?.message).toContain("Cow mapping"));
  await attempt(lib.replaceAll(", Ord)",")"),err=>expect(err?.message).toContain("ordered key"));
  await attempt(lib.replace("Script::Traditional);","Language::Japanese);"),err=>expect(err?.message).toContain("expected Script"));
});

test("field lookup follows only verified direct Deref and DerefMut projections",async()=>{
  const lib=`use std::ops::{Deref, DerefMut};
    pub struct Inner { pub count: u32, pub enabled: bool }
    pub struct Outer { pub other: Inner, pub nested: Inner, pub enabled: bool }
    pub struct Sibling { pub count: u32, pub enabled: bool }
    impl Deref for Outer {
        type Target = Inner;
        #[inline] fn deref(&self) -> &Self::Target { &self.nested }
    }
    impl DerefMut for Outer {
        #[inline] fn deref_mut(&mut self) -> &mut Self::Target { &mut self.nested }
    }
    mod user;`;
  const attempt=(source:string,write:boolean)=>indexed(source,{user:"use crate::Outer;"},async(m,path)=>{
    const file=path("user"),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const schema=new RecordSchema(),root=schema.connect(ctx.scope.find(["Outer"])!);
    const code=new RecordFunctions(schema,ctx.scope,ctx.env);
    code.locals.set("root",{code:"root",type:{name:"Outer",args:[],def:root},mutable:true});
    expect(code.expr(rustTokens("root.enabled")).code).toBe("root.enabled");
    return write?code.statement(rustTokens("root.count=7")):code.expr(rustTokens("root.count")).code;
  });
  expect(await attempt(lib,false)).toBe("root.nested.count");
  expect(await attempt(lib,true)).toBe("root.nested.count = 7;");
  const different=lib.replace("&mut self.nested","&mut self.other");
  expect(await attempt(different,false)).toBe("root.nested.count");
  await expect(attempt(different,true)).rejects.toThrow("immutable binding");
  await expect(attempt(lib.replace("pub count","count"),false)).resolves.toBe("root.nested.count");
  await expect(attempt(lib.replace("Target = Inner","Target = Sibling"),false)).rejects.toThrow("unknown or private field");
  await expect(attempt(lib.replace("&self.nested","get(self)"),false)).rejects.toThrow("unknown or private field");
  await expect(attempt(lib.replace("use std::ops::{Deref, DerefMut};","trait Deref {} trait DerefMut {}"),true))
    .rejects.toThrow("unknown or private field");
});

test("text includes keep UTF-8 bytes and reject invalid text and paths outside the source tree",async()=>{
  await indexed("mod data;",{data:""},async(m,path)=>{
    const file=path("data"),target=m.target(file);
    const ctx=m.resolver(file,target,()=>undefined,true).recordIndex!();
    const text="\uFEFF原文🦀\r\n\0 `\u0024{untrusted}\u2028末尾";
    const dir=dirname(file),outside=join(dir,"../../../outside.txt");
    await Bun.write(join(dir,"測試📄.txt"),text);
    await Bun.write(join(dir,"broken.txt"),new Uint8Array([0xf4,0x90,0x80,0x80]));
    await Bun.write(outside,"external");
    expect(()=>ctx.includeText("broken.txt")).toThrow("UTF-8");
    expect(()=>ctx.includeText("../../../outside.txt")).toThrow("include_str!");
    if(process.platform!=="win32"){
      symlinkSync(outside,join(dir,"link.txt"));
      expect(()=>ctx.includeText("link.txt")).toThrow("include_str!");
    }
    expect(()=>ctx.includeText(".")).toThrow("include_str!");
    const spec=ctx.includeText("./測試📄.txt");
    const generated=join(dirname(target),spec+".ts");
    expect(await Bun.file(generated).exists()).toBeFalse();
    await m.writePaths(new Map());
    expect(await Bun.file(generated).exists()).toBeFalse();
    await m.writePaths(new Map([[file,"export {};"]]));
    const literal=await import(generated);
    expect(Buffer.from(literal.default)).toEqual(Buffer.from(text));
    expect(await Bun.file(join(dirname(target),"broken.txt.data.ts")).exists()).toBeFalse();
  });
});

test("vendored linker scripts are read verbatim by the translated factories",async()=>{
  const root=join(import.meta.dir,".."),folder="rustc_target/src/spec/targets";
  for(const target of ["aarch64_nintendo_switch_freestanding","aarch64_unknown_qtee","mipsel_sony_psp","thumbv7a_vex_v5"]){
    const src=await Bun.file(join(root,"compiler",folder,target+"_linker_script.ld")).bytes();
    const mod=await import(join(root,"output",folder,target+".ts"));
    expect(Buffer.from(mod.target().options.link_script)).toEqual(Buffer.from(src));
  }
});

test("ordered map construction, borrowed string conversion and vector clones keep the Rust values",async()=>{
  const dir=join(import.meta.dir,"../output/rustc_target/src/spec");
  const {target:bpf}=await import(join(dir,"targets/bpfeb_unknown_none.ts"));
  const {target:hexagon}=await import(join(dir,"targets/hexagon_unknown_none_elf.ts"));
  const {target:sgx}=await import(join(dir,"targets/x86_64_fortanix_unknown_sgx.ts"));
  const {opts:qtee}=await import(join(dir,"base/qtee.ts"));
  const {Vec}=await import("../src/compat");
  expect([...bpf().options.per_cpu_atomic_widths.keys()]).toEqual(["generic","v1","v2","v3"]);
  expect(hexagon().data_layout).toBe("e-m:e-p:32:32:32-a:0-n16:32-i64:64:64-i32:32:32-i16:16:16-i1:8:8-f32:32:32-f64:64:64-v32:32:32-v64:64:64-v512:512:512-v1024:1024:1024-v2048:2048:2048");
  expect(sgx().options.override_export_symbols).toHaveLength(14);
  expect(qtee().entry_name).toBe("tz_app_init");
  expect(qtee().override_export_symbols.at(-1)).toBe("wrap_funcs_on_exit_ptr");
  const table=BTreeMap.from<string,string[]>([["🦀",["1"]],["a",["2"]],["🦀",["3"]]]);
  const cloned=table.clone();
  cloned.values_mut().for_each(v=>Vec.extend_from_slice(v,["新"]));
  expect([...table.values()]).toEqual([["2"],["3"]]);
  expect([...cloned.values()]).toEqual([["2","新"],["3","新"]]);
  const many=Array.from({length:150000},(_,i)=>i);
  const out:number[]=[];
  Vec.extend_from_slice(out,many);
  expect(out.length).toBe(many.length);
  expect(out.at(-1)).toBe(149999);
});

test("string macros preserve literal captures, UTF-8 comments and expression evaluation boundaries",async()=>{
  await indexed("mod builder;",{builder:""},async(m,path)=>{
    const file=path("builder"),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const emit=(body:string)=>{
      const code=new RecordFunctions(new RecordSchema(),ctx.scope,ctx.env);
      return code.body(rustTokens(body,true));
    };
    const source=`macro_rules! captions {
      ($lang:literal) => { &[
        // 國際化🌈
        concat!($lang, "：早安"), concat!("👋", $lang),
      ] };
    }
    let names=captions!("中文");
    let second=captions!(r#"原文"#);`;
    const result=emit(source);
    expect(result).toContain("const captions = (lang: str) => [");
    expect(result).toContain('// 國際化🌈\n    concat(lang, "：早安")');
    expect(result).toContain('const names = captions("中文")');
    expect(result).toContain('const second = captions("原文")');
    expect(()=>emit(source.replace('!("中文")','!(fetch())'))).toThrow("string literals");
    expect(()=>emit(source.replace('!("中文")','!("中文",)'))).toThrow("count");
    expect(()=>emit(source.replaceAll("concat!","renamed!"))).toThrow("concat!");
    expect(()=>emit(source.replace("($lang:literal)","($lang:expr)"))).toThrow("macro pattern");
    const repeat=`macro_rules! words {
        ($($text:expr),+) => {{
            let joined=&[$(concat!("✍️", $text)),+];
            joined
        }};
    }
    let test=words!("甲","乙");`;
    expect(emit(repeat)).toContain('text.map($item => concat("✍️", $item))');
    expect(()=>emit(repeat.replace('"乙"','side_effect()'))).toThrow("string literals");
    expect(()=>emit(repeat.replace(",$text",",$unknown").replace(", $text",", $unknown"))).toThrow("capture");
    expect(()=>emit(repeat.replace('"甲","乙"',""))).toThrow("count");
  });
});

test("Wasm and L4Re reuse local string builders with independent linker arguments",async()=>{
  const dir=join(import.meta.dir,"../output/rustc_target/src/spec");
  const {LinkerFlavor:F,Cc}=await import(join(dir,"index.ts"));
  const {target:wasi2}=await import(join(dir,"targets/wasm32_wasip2.ts"));
  const {target:wasi3}=await import(join(dir,"targets/wasm32_wasip3.ts"));
  const {opts:linux}=await import(join(dir,"base/linux_wasm.ts"));
  const {opts:l4re}=await import(join(dir,"base/l4re.ts"));
  const plain=["-z","stack-size=1048576","--stack-first","--no-demangle"];
  expect(wasi2().options.pre_link_args.get(F.WasmLld(Cc.No))).toEqual(plain);
  const latest=wasi3();
  expect(latest.llvm_target).toBe("wasm32-wasip3");
  expect(latest.options.pre_link_args.get(F.WasmLld(Cc.No))).toEqual([...plain,
    "--cooperative-threading","--export-if-defined=__wasm_task_hook"]);
  expect(latest.options.pre_link_args.get(F.WasmLld(Cc.Yes))).toEqual(plain.map(v=>"-Wl,"+v));
  expect(linux().pre_link_args.get(F.WasmLld(Cc.Yes))).toContain("-Wl,--allow-undefined");
  const flags=l4re();
  expect(flags.pre_link_args.get(F.Unix(Cc.No))).toEqual(["-nostdlib","-dynamic-linker=rom/libld-l4.so"]);
  expect(flags.late_link_args.get(F.Unix(Cc.Yes))).toEqual(["-Wl,-lc","-Wl,-lgcc_eh"]);
});

test("unit enum matches are exhaustive and check nominal identity, alternatives, tuples and laziness",async()=>{
  const declarations=`
    #[derive(Copy, Clone, PartialEq)]
    pub enum Fruit { Orange, Plum, Pear }
    enum Other { Orange, Plum }
    enum Data { Full(u8), Empty }
    fn label(item: Fruit) -> &'static str {
      let (en, emoji) = match item {
         Fruit::Orange => ("orange", "🍊"),
         Fruit::Plum => { ("plum", "🌸") }
         Fruit::Pear => ("pear", "🍐"),
      };
      match item {
         Fruit::Pear | Fruit::Orange => emoji,
         Fruit::Plum => en,
      }
    }`;
  await indexed("mod kitchen;",{kitchen:declarations},async(m,path)=>{
    const file=path("kitchen"),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const parent=new RecordSchema(),schema=parent.fork(),scope=ctx.scope;
    schema.sealed=true;
    const fruit=schema.unitEnum(scope,"Fruit");
    schema.unitEnum(scope,"Other");
    expect(parent.modules.size).toBe(0);
    expect(()=>schema.unitEnum(scope,"Data")).toThrow("unit variant");
    const decl=scope.source().items.get("label")!;
    const emit=(source:string)=>{
      const code=new RecordFunctions(schema,scope,ctx.env);
      const fn=signature(schema,scope,decl.row,decl.start,decl.vis);
      expect(fn.params[0].type.def).toBe(fruit);
      const input=rustTokens(source);
      fn.body=input.slice(input.indexOf("{",input.indexOf("fn"))+1,-1);
      return code.emit(fn);
    };
    const ts=emit(declarations);
    expect(ts).toContain("const [en, emoji]");
    expect(ts).toContain("case Fruit.Pear: case Fruit.Orange: return emoji;");
    const exec=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(
      'enum Fruit { Orange, Plum, Pear }\n'+ts+'\nconsole.log(label(0),label(1),label(2));')});
    expect(exec.stdout.toString()).toBe("🍊 plum 🍐\n");
    expect(()=>emit(declarations.replace("Fruit::Pear | ",""))).toThrow("non-exhaustive");
    expect(()=>emit(declarations.replace("Fruit::Pear | ","Fruit::Plum | "))).toThrow("duplicate");
    expect(()=>emit(declarations.replace("Fruit::Orange","Other::Orange"))).toThrow("pattern");
    expect(()=>emit(declarations.replace("en, emoji","en, emoji, extra"))).toThrow("arity");
    expect(()=>emit(declarations.replace("en, emoji","en, en"))).toThrow("duplicate");
    expect(()=>emit(declarations.replace('"pear", "🍐"','"pear", true'))).toThrow("expected str");
    const guarded=emit(declarations.replace('Fruit::Plum => en','_ => unreachable!("invalid fruit")'));
    expect(guarded).toContain('default: return unreachable("invalid fruit")');
    const conditional=emit(declarations.replace("let (en, emoji)", "let test=matches!(item,Fruit::Orange|Fruit::Pear); let (en, emoji)"));
    expect(conditional).toContain("item === Fruit.Orange || item === Fruit.Pear");
  });
});

test("captured string formatting escapes template syntax and validates the fallback provider",async()=>{
  await indexed("mod printer;",{printer:"fn var(key:&str) {}"},async(m,path)=>{
    const file=path("printer"),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const emit=(body:string)=>new RecordFunctions(new RecordSchema(),ctx.scope,ctx.env).body(rustTokens(body));
    const source='let label = "咖啡☕"; let line = format!(r#"{{{label}}} ` ${{1+1}} \\ 🍋"#);';
    const output=emit(source);
    const exec=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(output+"\nconsole.log(line);")});
    expect(exec.stdout.toString()).toBe('{咖啡☕} ` ${1+1} \\ 🍋\n');
    expect(()=>emit(source.replace("{label}","{label:?}"))).toThrow("capture");
    expect(()=>emit(source.replace("{label}","{other}"))).toThrow("capture");
    expect(()=>emit(source.replace("咖啡☕","").replace('""',"true"))).toThrow("capture");
    expect(()=>emit('let dir=var("BASE").unwrap_or_else(|_| "default".into());')).toThrow("std::env::var");
    expect(()=>emit('let dir="hello"; let result=dir.leak();')).toThrow("owned string");
  });
});

test("QNX linker paths use the current runtime environment, including empty values and Unicode",async()=>{
  const {env}=await import("../src/compat");
  const {target}=await import("../output/rustc_target/src/spec/targets/aarch64_unknown_nto_qnx710_iosock");
  const {target:plain}=await import("../output/rustc_target/src/spec/targets/aarch64_unknown_qnx");
  const {Arch,Cc,Lld,LinkerFlavor}=await import("../output/rustc_target/src/spec/index");
  const previous=Bun.env.QNX_TARGET,key=LinkerFlavor.Gnu(Cc.Yes,Lld.No);
  try{
    if(!Object.hasOwn(Bun.env,"toString"))expect(env.var("toString")).toBeUndefined();
    for(const dir of [undefined,"","/範例 🐾/✅"]){
      if(dir===undefined)delete Bun.env.QNX_TARGET;
      else Bun.env.QNX_TARGET=dir;
      const path=dir??"QNX_TARGET_not_set_please_source_qnxsdp-env.sh";
      expect(target().arch).toBe(Arch.AArch64);
      expect(target().options.pre_link_args.get(key)).toEqual(["-Vgcc_ntoaarch64le_cxx","-L"+path+"/aarch64le/io-sock/lib"]);
      expect(plain().options.pre_link_args.get(key)).toEqual(["-Vgcc_ntoaarch64le_cxx"]);
    }
  }finally{
    if(previous===undefined)delete Bun.env.QNX_TARGET;
    else Bun.env.QNX_TARGET=previous;
  }
});

test("projected record factories follow reachable methods, shared borrows and Rust shadowing",async()=>{
  const lib=`pub struct Description {
    pub allow_foreign_language: bool,
    pub accept_online_reservations: bool,
    pub require_payment_on_pickup: bool,
    pub reserve_child_seats: bool,
    pub display_departure_time: bool,
    pub collect_contact_information: bool,
    pub support_credit_cards: bool,
  }
  mod station;
  mod orders;`;
  const station=`use crate::Description;
    #[derive(Clone, Copy, PartialEq)]
    pub enum Destination { Mountain, Coast, City }
    impl Destination {
        fn arrival(self) -> &'static str {
            match self {
                Self::Mountain => "山 ⛰️",
                Self::Coast => "海 🌊",
                Self::City => "城 🏯",
            }
        }
        fn unrelated(self) { unimplemented!() }
    }
    fn weekend_only(destination: &Destination) -> bool {
        if *destination == Destination::Mountain { true } else { false }
    }
    pub fn ticket(destination: Destination) -> (Description, &'static str) {
        let weekend_only = weekend_only(&destination);
        let destination = destination.arrival();
        let description = Description {
            allow_foreign_language: true,
            accept_online_reservations: true,
            require_payment_on_pickup: false,
            reserve_child_seats: true,
            display_departure_time: weekend_only,
            collect_contact_information: false,
            support_credit_cards: true,
        };
        (description, destination)
    }
    fn excluded() -> usize { unimplemented!() }`;
  const orders="use crate::station::{Destination, ticket};";
  const project=(body:string)=>indexed(lib,{station:body,orders},async(m,path)=>{
    const file=path("orders"),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const schema=new RecordSchema(),binding=ctx.scope.find(["ticket"])!;
    schema.connect(binding.owner.find(["Description"])!);
    schema.sealed=true;
    const {factory}=await import("../src/record-factories");
    return factory(schema.fork(),binding,binding.owner.source().items.get("ticket")!,ctx.env,()=>"cart/@Description")!.group;
  });
  const {source,ts}=await project(station);
  expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.60);
  expect(source).not.toContain("unimplemented");
  expect(ts).toContain("DestinationImpl.arrival(destination)");
  expect(ts).toContain("v0: description, v1: $destination");
  const entry='\nfor(const d of [Destination.Mountain, Destination.Coast]){const x=ticket(d);console.log(x.v0.display_departure_time,x.v1)}';
  const exec=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(ts+entry)});
  expect(exec.stderr.toString()).toBe("");
  expect(exec.stdout.toString()).toBe("true 山 ⛰️\nfalse 海 🌊\n");
  await expect(project(station.replace("weekend_only(&destination)","weekend_only(destination)"))).rejects.toThrow("reference");
  await expect(project(station.replace("Clone, Copy,","Clone,"))).rejects.toThrow("copyable");
  await expect(project(station.replace(", PartialEq",""))).rejects.toThrow("equality");
  await expect(project(station.replace("destination.arrival()","destination.unrelated()"))).rejects.toThrow();
  await expect(project(station.replace("Self::City","Self::Coast"))).rejects.toThrow("duplicate");
});

test("all Apple target callers retain LLVM names, overrides and environment-dependent defaults",async()=>{
  const {Arch,Os,Env,RustcAbi,FloatAbi,StackProbeType}=await import("../output/rustc_target/src/spec/index");
  const apple=await import("../output/rustc_target/src/spec/base/apple/mod.base");
  const rows=[
    ["aarch64_apple_darwin","arm64-apple-macosx","apple-m1"],
    ["aarch64_apple_ios","arm64-apple-ios","apple-a7"],
    ["aarch64_apple_ios_macabi","arm64-apple-ios-macabi","apple-a12"],
    ["aarch64_apple_ios_sim","arm64-apple-ios-simulator","apple-a12"],
    ["aarch64_apple_tvos","arm64-apple-tvos","apple-a7"],
    ["aarch64_apple_tvos_sim","arm64-apple-tvos-simulator","apple-a12"],
    ["aarch64_apple_visionos","arm64-apple-xros","apple-a7"],
    ["aarch64_apple_visionos_sim","arm64-apple-xros-simulator","apple-a12"],
    ["aarch64_apple_watchos","arm64-apple-watchos","apple-a7"],
    ["aarch64_apple_watchos_sim","arm64-apple-watchos-simulator","apple-a12"],
    ["arm64_32_apple_watchos","arm64_32-apple-watchos","apple-s4"],
    ["arm64e_apple_darwin","arm64e-apple-macosx","apple-m1"],
    ["arm64e_apple_ios","arm64e-apple-ios","apple-a12"],
    ["arm64e_apple_tvos","arm64e-apple-tvos","apple-a12"],
    ["armv7k_apple_watchos","armv7k-apple-watchos","cortex-a8"],
    ["armv7s_apple_ios","armv7s-apple-ios","swift"],
    ["i386_apple_ios","i386-apple-ios-simulator","penryn"],
    ["i686_apple_darwin","i686-apple-macosx","penryn"],
    ["x86_64_apple_darwin","x86_64-apple-macosx","penryn"],
    ["x86_64_apple_ios","x86_64-apple-ios-simulator","penryn"],
    ["x86_64_apple_ios_macabi","x86_64-apple-ios-macabi","penryn"],
    ["x86_64_apple_tvos","x86_64-apple-tvos-simulator","penryn"],
    ["x86_64_apple_watchos_sim","x86_64-apple-watchos-simulator","penryn"],
    ["x86_64h_apple_darwin","x86_64h-apple-macosx","core-avx2"],
  ];
  for(const [name,llvm,cpu] of rows){
    const {target}=await import("../output/rustc_target/src/spec/targets/"+name+".ts");
    const {arch,options,llvm_target}=target();
    expect(llvm_target).toBe(llvm);
    expect(options.cpu).toBe(cpu);
    expect(options.env).toBe(llvm.endsWith("-macabi")?Env.MacAbi:llvm.endsWith("-simulator")?Env.Sim:Env.Unspecified);
    expect(options.llvm_floatabi).toBe(arch===Arch.Arm?FloatAbi.Hard:null);
    expect(options.stack_probes).toBe(arch===Arch.Arm?StackProbeType.None:StackProbeType.Inline);
    expect(options.rustc_abi).toBe(arch===Arch.X86?RustcAbi.X86Sse2:null);
    expect(options.link_env).toEqual([["ZERO_AR_DATE","1"]]);
    expect(options.link_env_remove).toEqual(options.os===Os.MacOs?
      ["IPHONEOS_DEPLOYMENT_TARGET","TVOS_DEPLOYMENT_TARGET","XROS_DEPLOYMENT_TARGET"]:["MACOSX_DEPLOYMENT_TARGET"]);
  }
  expect(()=>apple.base(Os.Linux,apple.Arch.I386,apple.TargetEnv.Normal)).toThrow("non-Apple platform");
});

test("fallible constructors resolve scalar methods and propagate errors without depending on upstream names",async()=>{
  const model=`
    #[derive(Clone, Copy)]
    pub struct Packages { pub number_of_boxes: u64 }
    impl Packages {
      pub const NONE: Packages = Packages { number_of_boxes: 0 };
      pub fn from_items(items: u64) -> Option<Self> {
         items.is_multiple_of(3).then_some(Packages { number_of_boxes: items / 3 })
      }
      pub fn count(self) -> u64 { self.number_of_boxes }
    }
    pub struct Delivery { pub number_of_packages: u64 }
    pub enum BookingError {
        IncompletePackage(u64),
        TooManyPackagesForDelivery(u64),
        EmptyDelivery(u64),
    }
    impl Delivery {
       pub const MAXIMUM: Delivery = Delivery { number_of_packages: 20 };
       pub const MINIMUM: Delivery = Delivery { number_of_packages: 1 };
       pub fn book(items:u64) -> Result<Delivery,BookingError> {
           Delivery::reserve(Packages::from_items(items).ok_or(BookingError::IncompletePackage(items))?.count())
       }
       pub const fn reserve(number_of_packages:u64) -> Result<Delivery,BookingError> {
           const fn full(number_of_packages:u64)->BookingError{
               BookingError::TooManyPackagesForDelivery(number_of_packages)
           }
           if number_of_packages > Self::MAXIMUM.number_of_packages {
               return Err(full(number_of_packages));
           }
           if number_of_packages < Self::MINIMUM.number_of_packages {
               return Err(BookingError::EmptyDelivery(number_of_packages));
           }
           Ok(Delivery { number_of_packages })
       }
    }`;
  const {checkedMethods}=await import("../src/record-checked");
  const {renderImports}=await import("../src/record-projection");
  const project=(input:string)=>indexed(input,{},async(m,path)=>{
    const file=path("lib"),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const schema=new RecordSchema(),root=schema.include(ctx.scope.find(["Delivery"])!);
    const code=new RecordFunctions(schema,ctx.scope,ctx.env);
    const item=checkedMethods(code,root)!;
    expect([...schema.modules.get(ctx.scope)!.keys()]).toEqual(["Delivery"]);
    const imports=renderImports(code.imports,s=>s.id);
    return {ts:[...imports,item.ts].join("\n"),source:item.source};
  });
  const {ts,source}=await project(model);
  expect(ts).toContain("then_some(u64.is_multiple_of(items, 3n)");
  expect(ts).toContain("Packages.count($value)");
  expect(ts).toContain("Delivery.MAXIMUM.number_of_packages");
  expect(source).toContain("EmptyDelivery");
  const run=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(ts.replace('"@rc2ts/compat"','"./src/compat"')+
    '\nfor(const n of [1n,0n,60n,63n]){const r=Delivery.book(n);if(r.ok)console.log(r.value.number_of_packages);else console.log(r.error.tag,r.error.v0);}')});
  expect(run.stderr.toString()).toBe("");
  expect(run.stdout.toString()).toBe("0 1n\n2 0n\n20n\n1 21n\n");
  await expect(project(model.replace("?.count()","?.missing()"))).rejects.toThrow();
  await expect(project(model.replace("IncompletePackage(items)","IncompletePackage(true)"))).rejects.toThrow();
  await expect(project(model.replace("Self::MAXIMUM","Self::UNDECLARED"))).rejects.toThrow();
  await expect(project(model.replace("items.is_multiple_of(3)", "items.is_multiple_of(false)"))).rejects.toThrow();
  await expect(project("struct NonZero {value:u64} "+model.replace("Ok(Delivery { number_of_packages })",
    "let Some(n) = NonZero::new(number_of_packages) else {return Err(full(number_of_packages));}; Ok(Delivery { number_of_packages })"))).rejects.toThrow();
});

test("u64 and NonZero operations preserve all bits; alignment keeps every upstream error and limit",async()=>{
  const {Align,Size,AlignFromBytesError:E}=await import("../output/rustc_abi/src/lib.records.Target");
  const {NonZero,u64,unwrap}=await import("../src/compat");
  expect(NonZero.new(0n)).toBeNull();
  expect(()=>NonZero.new(-1n)).toThrow();
  expect(()=>NonZero.new(1n<<64n)).toThrow();
  expect(u64.is_multiple_of(0n,0n)).toBeTrue();
  expect(u64.is_multiple_of(1n,0n)).toBeFalse();
  expect(u64.is_multiple_of(0n,4n)).toBeTrue();
  const max=0xffff_ffff_ffff_ffffn;
  for(let k=0;k<64;k++){
    const n=1n<<BigInt(k),mask=max-(n-1n);
    expect(NonZero.new(mask)?.get()).toBe(mask);
    expect(NonZero.new(mask)?.trailing_zeros()).toBe(k);
    expect(Align.from_bytes(n)).toEqual(k<=29?{ok:true,value:{pow2:k}}:{ok:false,error:E.TooLarge(n)});
  }
  expect(Align.from_bytes(0n)).toEqual({ok:false,error:E.NotPowerOfTwo(0n)});
  expect(Align.from_bytes(max)).toEqual({ok:false,error:E.NotPowerOfTwo(max)});
  expect(Align.from_bits(24n)).toEqual({ok:false,error:E.NotPowerOfTwo(3n)});
  expect(Align.from_bits(max)).toEqual({ok:false,error:E.NotWholeNumberOfBytes(max)});
  expect(Size.try_from_bits(7n)).toBeNull();
  expect(Size.bytes(Size.try_from_bits(max-7n)!)).toBe(max>>3n);
  expect(unwrap(Align.from_bits(8n))).toEqual(Align.ONE);
  expect(unwrap(Align.from_bits(32n))).toEqual(Align.FOUR);
  expect(unwrap(Align.from_bits(64n))).toEqual(Align.EIGHT);
  expect(unwrap(Align.from_bits(1n<<32n))).toEqual(Align.MAX);
  const failed=Align.from_bits(1n<<33n);
  expect(failed).toEqual({ok:false,error:E.TooLarge(1n<<30n)});
  let cause:unknown;
  try{unwrap(failed);}catch(error){cause=(error as Error).cause;}
  expect(cause).toEqual(E.TooLarge(1n<<30n));
});

test("projections resolve inherited macro_rules at the module declaration, separately from path imports",async()=>{
  const root=`
    mod before;
    macro_rules! entry { ($id:ident { $($key:ident: $($value:literal),+;)* }) => {
        pub enum $id { $($key,)* }
        fn names() { $(show($($value),+);)* }
    } }
    pub(crate) use entry as first_entry;
    mod child;
    macro_rules! entry { ($id:ident {}) => { pub struct $id; } }
    mod after;
  `;
  await indexed(root,{before:"",child:"mod inner;","child/inner":"","after":"use crate::first_entry as entry;"},async(index,path)=>{
    function scope(id:string){
      const file=path(id);
      return index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
    }
    const names=rustTokens('Fruit { Apple: "🍎", "蘋果"; Orange: "橘子"; }');
    const expected=rustTokens('pub enum Fruit { Apple, Orange, } fn names() { show("🍎", "蘋果"); show("橘子"); }');
    expect(scope("before").macro(["entry"])).toBeUndefined();
    for(const id of ["child","child/inner"]){
      const s=scope(id);
      expect(s.macro(["entry"])?.rules[0].expansion).toContain("enum");
      expect(s.expand(["entry"],names)).toEqual(expected);
      expect(s.expand(["entry"],rustTokens("Fruit { Apple: ; }"))).toBeUndefined();
      expect(s.expand(["crate","entry"],names)).toBeUndefined();
    }
    const after=scope("after");
    expect(after.expand(["entry"],rustTokens("Fruit {}"))).toEqual(rustTokens("pub struct Fruit;"));
    expect(after.expand(["entry"],names)).toBeUndefined();
    expect(after.expand(["crate","first_entry"],names)).toEqual(expected);
  });
});

test("a repeated record macro derives typed columns from the template, without a crate or name convention",async()=>{
  const source=`//! 畫廊 🖼️
    pub struct 標籤 { pub text: &'static str, pub order: u32, pub preview: Option<&'static str> }
    macro_rules! entries {
       ($( (row, $n:expr, $preview:expr, $text:expr), )+) => {
          pub static GALLERY: &[標籤] = &[
            $(標籤 { text:$text, order:$n, preview:$preview, }),+
          ];
       }
    }
    entries!(
        // 第一張 🐈
        (row, 0xFF_u32, Some("🍋"), r#"a"b"#),
        (row, 42, None, "森林"),
    );`;
  async function emit(text:string,run=false){
    return indexed("mod pictures;",{pictures:text},async(index,path)=>{
      const file=path("pictures"),dest=index.target(file);
      const ts=translate(text,dest,index.resolver(file,dest,()=>undefined,true));
      if(!run)return;
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      expect(ts).toContain("function entries(rows:");
      expect(ts).toContain('str<"static">');
      expect(ts).toContain("// 第一張 🐈");
      expect(ts).toContain("text: $text");
      expect((await import(dest)).GALLERY).toEqual([
        {text:'a"b',order:255,preview:"🍋"},
        {text:"森林",order:42,preview:null},
      ]);
    });
  }
  await emit(source,true);
  for(const other of [
    source.replace("row, 42","no, 42"),source.replace("0xFF_u32","0x100000000"),
    source.replace("order:$n","order:$text"),source.replace("text:$text","text:$missing"),
    source.replace("Some(\"🍋\")","Some(12)"),source.replace("None, \"森林\"","None"),
    source.replace("text:$text","order:$n"),source+" pub fn extra() {}",
  ])await expect(emit(other)).rejects.toThrow();
});

test("foreign declarations retain the selected link target, ABI and symbol through a glob",async()=>{
  const source=`
    pub mod bridge {
      #[cfg_attr(all(), link(name = "cart"))]
      #[cfg_attr(any(), link(name = "unused"))]
      unsafe extern "C" {
        #[link_name = "emit_bytes"]
        pub fn emit(text: *const u8, ...) -> i32;
        pub fn done(result: i32);
        fn secret();
      }
      #[link(name = "platform")]
      unsafe extern "system" {
        #[unsafe(link_name = "cancel_native")]
        pub fn cancel();
      }
      pub extern "C" fn local() -> i32 { 1 }
    }
    mod app;
  `;
  await indexed(source,{app:"use crate::bridge::*; use crate::bridge::emit as write;"},async(index,path)=>{
    const file=path("app");
    const scope=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
    const emit=scope.find(["emit"]);
    expect(emit?.foreignItem).toEqual({
      header:rustTokens('#[link(name = "cart")] unsafe extern "C"'),
      item:rustTokens('#[link_name = "emit_bytes"] pub fn emit(text: *const u8, ...) -> i32;')
    });
    expect(scope.find(["write"])?.foreignItem).toEqual(emit?.foreignItem);
    expect(scope.find(["done"])?.foreignItem).toEqual({
      header:emit!.foreignItem!.header,item:rustTokens("pub fn done(result: i32);")
    });
    expect(scope.find(["cancel"])?.foreignItem).toEqual({
      header:rustTokens('#[link(name = "platform")] unsafe extern "system"'),
      item:rustTokens('#[unsafe(link_name = "cancel_native")] pub fn cancel();')
    });
    expect(scope.find(["local"])?.kind).toBe("fn");
    expect(scope.find(["local"])?.foreignItem).toBeUndefined();
    expect(scope.find(["secret"])).toBeUndefined();
  });
});
