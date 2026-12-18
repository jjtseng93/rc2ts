import { genericParameterNames } from "../src/associated-functions";
import { associatedBinding, pathContext } from "../src/path-context";
import { guardedCall, matchesInner } from "../src/guarded-call";
import { builderActions } from "../src/field-method";
import { pairedRecord, recordMethods } from "../src/record-method";
import { u64, ArrayIter, type ExactSizeIterator, type Fixed, type Pair, type mut } from "../src/compat";
import { checkedConstructors, constructorObject } from "../src/record-constants";
import { literalMatch, enumWithMatches, numericEnum } from "../src/unit-enum";
import { indexType } from "../src/index-type";
import { translateItems } from "../src/items";
import { readDirective, type Directives } from "../src/use";
import { isSourceOption, sourceOptions } from "../src/source-options";
import { similarity } from "../src/similarity";
import { configure, CoreCfg, hostCfg, importHeader, rustTokens, targetTriple } from "../src/rust";
import type { AuditTargets } from "../src/audit-targets";
import { auditTree, lockedSources, lockedDependencies } from "../src/import-audit";
import { cacheSource } from "../src/cache-sources";
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { translateFile, translateTree } from "../src/main";
import { moduleIndex } from "../src/modules";
import { expandImports, importRules } from "../src/macro-imports";
import { translate } from "../src/translate";

test("crate names, module paths and the output root are independent", async () => {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-imports-"));
  const src = join(root, "upstream");
  const dest = join(root, "deep", "generated");
  try {
    await Bun.write(join(src, "consumer/Cargo.toml"), '[package]\nname="client"\nedition="2024"\n[dependencies]\ngeometry={path="../tools",package="something-else"}');
    await Bun.write(join(src, "tools/Cargo.toml"),
      '[package]\nname="something-else"\n[lib]\nname="geometry"\npath="code/root.rs"');
    await Bun.write(join(src, "tools/code/root.rs"),
      "pub mod types; pub enum Direction { North, East, South, West, NorthWest, NorthEast, SouthWest, SouthEast }");
    await Bun.write(join(src, "tools/code/types/mod.rs"),
      `pub enum DirectionCode { North, East, South, West }
pub struct Coordinate { pub direction: DirectionCode, pub previous: DirectionCode }`);
    const consumer = join(src, "consumer/src/lib.rs");
    await Bun.write(consumer, `use geometry::{Direction as Heading, types::Coordinate};
pub enum LocalClassification { Northward, OtherDirection, UnknownDirection }
pub fn classify_direction(direction: Heading, coordinate: Coordinate) -> LocalClassification {
    if direction == Heading::North {
        LocalClassification::Northward
    } else {
        LocalClassification::OtherDirection
    }
}`);
    expect(await translateTree(src, dest)).toEqual({written: 3, errors: []});
    const target = join(dest, "consumer/src/lib.ts");
    const result = await Bun.file(target).text();
    expect(result).toContain('import { Direction as Heading } from "geometry::Direction";');
    expect(result).toContain('import { type Coordinate } from "geometry::types::Coordinate";');
    const config = await Bun.file(join(dest,"tsconfig.json")).json();
    expect(config.compilerOptions.paths["geometry::Direction"]).toEqual(["./tools/code/root.ts"]);
    expect(config.compilerOptions.paths["geometry::types::Coordinate"]).toEqual(["./tools/code/types/mod.ts"]);
    const run = Bun.spawnSync([process.execPath, "-e",
      'import {classify_direction} from "./consumer/src/lib.ts"; console.log(classify_direction(0, {}))'],
      {cwd: dest});
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("0");
    const moved = join(dest, "other/client.ts");
    await translateFile(consumer, moved, {source: src, dest});
    expect(await Bun.file(moved).text()).toContain('from "../tools/code/root"');
    await Bun.write(join(dest, "tsconfig.json"), '{"compilerOptions":{"strict":true}}');
    expect((await translateTree(src, dest)).written).toBe(3);
    expect(await Bun.file(join(dest, "tsconfig.json")).text()).toBe('{"compilerOptions":{"strict":true}}');
    expect(await Bun.file(target).text()).toContain('from "../../tools/code/root"');
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("crate, self, super and group self imports resolve from the source file", async () => {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-local-"));
  try {
    const src = join(root, "src");
    await Bun.write(join(root, "Cargo.toml"), '[package]\nname="test-crate"\nedition="2021"');
    for (const file of ["lib.rs", "base.rs", "nested/child.rs"]) {
      await Bun.write(join(src, file), "pub enum Example { Orange, Purple }");
    }
    await Bun.write(join(src, "lib.rs"), "mod base; mod nested; pub enum Example { Orange, Purple }");
    await Bun.write(join(src, "nested/mod.rs"), "mod child;");
    const index = moduleIndex(root, join(root, "dest"));
    const file = join(src, "nested/mod.rs");
    const resolve = index.resolver(file, index.target(file), dep => translate(readFileSync(dep, "utf8").replace(/mod \w+;/g,"")));
    const ts = translate(`use crate::base::{self, Example};
use self::child::Example as Child;
use super::Example as Root;
use crate as outer;
pub enum Local { A, B }`, index.target(file), resolve);
    expect(ts).toContain('import * as base from "../base";');
    expect(ts).toContain('import { Example } from "../base";');
    expect(ts).toContain('import { Example as Child } from "./child";');
    expect(ts).toContain('import { Example as Root } from "../lib";');
    expect(ts).toContain('import * as outer from "../lib";');
    expect(() => translate("use crate::missing::Thing; pub enum A { B }", index.target(file), resolve)).toThrow("尚未解析");
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

async function fixture(files: Record<string,string>, run: (src: string, out: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-use-"));
  const src = join(root, "compiler");
  const out = join(root, "output");
  try {
    for (const [path, contents] of Object.entries(files)) await Bun.write(join(src, path), contents);
    await run(src, out);
  } finally {
    rmSync(root, {recursive:true, force:true});
  }
}

const manifest = '[package]\nname="demo"\nedition="2024"';
const client = manifest + '\n[dependencies]\nrenamed={package="library",path="../library"}';
const library = '[package]\nname="library"\nedition="2021"';

test("path modules, absolute dependency aliases, pub use, glob and as _", async () => {
  await fixture({
    "library/Cargo.toml": library,
    "library/src/lib.rs": `#[path = "hidden/source.rs"] mod implementation;
pub use implementation::{Direction as Orientation, Position};
pub enum PublicStatus { Available, Unavailable, WaitingForDirection }`,
    "library/src/hidden/source.rs": `pub enum Direction { North, East, South, West }
pub struct Position { pub facing: Direction, pub previous: Direction }`,
    "client/Cargo.toml": client,
    "client/src/lib.rs": `use ::renamed::*;
use renamed::Position as _;
pub enum Classification { MovingNorth, MovingElsewhere, CannotDetermineDirection }
pub fn classify_direction(orientation: Orientation, position: Position) -> Classification {
    if orientation == Orientation::North {
        Classification::MovingNorth
    } else {
        Classification::MovingElsewhere
    }
}`,
  }, async (src,out) => {
    const result = await translateTree(src,out);
    expect(result).toEqual({written:3,errors:[]});
    const text = readFileSync(join(out,"client/src/lib.ts"),"utf8");
    expect(text).not.toContain(" as _");
    expect(text).toContain("type Position");
    expect(text).not.toContain("implementation");
    expect(text).toContain('from "library::Orientation"');
    const cfg = join(out,"tsconfig.json");
    expect((await Bun.file(cfg).json()).compilerOptions.paths["library::Orientation"]).toEqual(["./library/src/lib.ts"]);
    await translateFile(join(src,"library/src/lib.rs"),undefined,{source:src,dest:out});
    expect((await Bun.file(cfg).json()).compilerOptions.paths["library::Orientation"]).toEqual(["./library/src/lib.ts"]);
    const lib = readFileSync(join(out,"library/src/lib.ts"),"utf8");
    expect(lib).toContain('from "./hidden/source"');
    expect(lib).toContain("Direction as Orientation");
    const exec = Bun.spawnSync([process.execPath, "-e",
      'import {classify_direction} from "./client/src/lib";console.log(classify_direction(0,{}),classify_direction(1,{}))'],{cwd:out});
    expect(exec.stderr.toString()).toBe("");
    expect(exec.stdout.toString().trim()).toBe("0 1");
  });
});

test("undeclared files, inaccessible paths and conflicts fail closed", async () => {
  const files = {
    "library/Cargo.toml": library,
    "library/src/lib.rs": "mod hidden; pub mod left; pub mod right; pub(crate) enum Limited { A, B }",
    "library/src/hidden.rs": "pub enum Secret { A, B }",
    "library/src/undeclared.rs": "pub enum Orphan { A, B }",
    "library/src/left.rs": "pub enum Shared { A, B }",
    "library/src/right.rs": "pub enum Shared { X, Y }",
    "client/Cargo.toml": client,
    "client/src/lib.rs": "pub enum Local { A, B } pub fn selected(value: Shared) -> Shared { value }",
  };
  await fixture(files, async (src,out) => {
    const index = moduleIndex(src,out);
    const file = join(src,"client/src/lib.rs");
    const resolver = index.resolver(file,index.target(file), () => "export enum Shared {}");
    const parse = (imports: string) => translate(imports+" pub enum Local { A, B }", index.target(file), resolver);
    expect(() => parse("use renamed::undeclared::Orphan;")).toThrow("尚未解析");
    expect(() => parse("use renamed::hidden::Secret;")).toThrow("不可見");
    expect(() => parse("use renamed::Limited;")).toThrow("不可見");
    expect(() => parse("use renamed::left::Shared as Local;")).toThrow("重複名稱");
    expect(() => parse("use renamed::left::*; use renamed::right::*;")).toThrow("衝突");
    expect(parse("use renamed::left::self;")).toEqual(parse("use renamed::left::{self};"));
    expect(() => parse("use renamed::self::left;")).toThrow("self");
    expect(() => parse("use super::Missing;")).toThrow("超出");
    expect(() => parse("use library::left::Shared;")).toThrow("尚未解析");
    expect(parse("use renamed::left::*; use renamed::right::Shared;")).toContain('from "../../library/src/right"');
  });
});

test("same-module enum glob initializes variants after enum declaration", async () => {
  await fixture({
    "Cargo.toml": manifest,
    "src/lib.rs": "use Direction::*; pub enum Direction { East, West } pub fn east() -> Direction { East }",
  }, async (src,out) => {
    const index = moduleIndex(src,out);
    const file = join(src,"src/lib.rs");
    const ts = translate(readFileSync(file,"utf8"),index.target(file),index.resolver(file,index.target(file),()=>undefined));
    const js = new Bun.Transpiler({loader:"ts"}).transformSync(ts);
    const api = await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
    expect(api.east()).toBe(api.Direction.East);
  });
});

test("mutual imports resolve declared names without recursive translation", async () => {
  await fixture({
    "Cargo.toml": manifest,
    "src/lib.rs": `pub mod left; pub mod right;
pub enum ExecutionState { StartingExecution, RunningExecution, CompletedExecution, FailedExecution }`,
    "src/left.rs": `use crate::right::RightDirection;
pub enum LeftDirection { TowardsWest, TowardsEast, TowardsNorth, TowardsSouth }
pub fn right_direction() -> RightDirection { RightDirection::TowardsSouth }`,
    "src/right.rs": `use crate::left::LeftDirection;
pub enum RightDirection { TowardsWest, TowardsEast, TowardsNorth, TowardsSouth }
pub fn left_direction() -> LeftDirection { LeftDirection::TowardsNorth }`,
  }, async (src,out) => {
    expect(await translateTree(src,out)).toEqual({written:3,errors:[]});
    const exec = Bun.spawnSync([process.execPath,"-e",
      'import {left,right} from "./src/lib"; console.log(left.right_direction(),right.left_direction())'],{cwd:out});
    expect(exec.stderr.toString()).toBe("");
    expect(exec.stdout.toString().trim()).toBe("3 2");
  });
});

test("nested super and restricted visibility use the declared parent, not the physical directory", async () => {
  await fixture({
    "Cargo.toml": manifest,
    "src/lib.rs": 'mod parent; mod sibling;',
    "src/parent.rs": '#[path = "elsewhere/child.rs"] mod inner; pub(in crate::parent) enum Local { A, B }',
    "src/elsewhere/child.rs": "pub enum Child { A, B }",
    "src/sibling.rs": "pub enum Sibling { A, B }",
  }, async (src,out) => {
    const index = moduleIndex(src,out);
    function check(name: string, rs: string) {
      const file = join(src,"src",name);
      return translate(rs+" pub enum More { X, Y }",index.target(file),
        index.resolver(file,index.target(file), () => "export enum Local {}"));
    }
    expect(check("elsewhere/child.rs","use super::Local;")).toContain('from "../parent"');
    expect(check("elsewhere/child.rs","use super::super::sibling::Sibling;")).toContain('from "../sibling"');
    expect(() => check("elsewhere/child.rs","pub use super::Local;")).toThrow("可見性");
    expect(() => check("sibling.rs","use crate::parent::Local;")).toThrow("不可見");
  });
});

test("mod rejects ambiguous files and recursive path declarations", async () => {
  for (const [decl,reason] of [["mod sub;","不唯一"],['#[path="lib.rs"] mod sub;',"循環 mod"]]) {
    await fixture({
      "Cargo.toml": manifest,
      "src/lib.rs": decl,
      "src/sub.rs": "pub enum One { A }",
      "src/sub/mod.rs": "pub enum Two { B }",
    }, async (src,out) => {
      const index = moduleIndex(src,out);
      const file = join(src,"src/lib.rs");
      expect(() => translate(decl,index.target(file),index.resolver(file,index.target(file),()=>undefined))).toThrow(reason);
    });
  }
});

test("compiler module paths follow inline, generated, and re-exported items", () => {
  const index = moduleIndex("compiler","output");
  const entry = "compiler/rustc_parse/src/lib.rs";
  const check = (path: string) => index.resolvePath(entry,path.split("::"));
  expect(check("rustc_ast::util::case::Case")?.file).toEndWith("/rustc_ast/src/util/case.rs");
  expect(check("rustc_ast::ast::Crate")?.kind).toBe("struct");
  expect(check("rustc_span::Symbol")?.file).toEndWith("/rustc_span/src/symbol.rs");
  expect(check("rustc_span::BytePos")?.kind).toBe("struct");
  expect(check("rustc_unicode::unicode_ident")?.external).toEqual(["unicode_ident"]);
  expect(index.resolvePath("compiler/rustc_target/src/lib.rs",["crate","spec","Arch"])?.kind).toBe("enum");
  expect(index.resolvePath("compiler/rustc_mir_transform/src/lib.rs",["crate","abort_unwinding_calls"])?.file)
    .toEndWith("src/abort_unwinding_calls.rs");
});

test("inline namespace and two block-local aliases preserve distinct enum identities", async () => {
  const rs = `pub mod util {
    pub mod case;
    pub enum Other { First, Second }
}
pub fn one() -> u32 {
    use crate::util::case::Case;
    Case::Insensitive
}
pub fn two() -> u32 {
    use crate::util::Other as Case;
    Case::First
}`;
  await fixture({
    "Cargo.toml": manifest,
    "src/lib.rs": rs,
    "src/util/case.rs": readFileSync("compiler/rustc_ast/src/util/case.rs","utf8"),
  },async (src,out) => {
    const index = moduleIndex(src,out);
    const file = join(src,"src/lib.rs");
    const child = join(src,"src/util/case.rs");
    const childTs = translate(readFileSync(child,"utf8"),index.target(child));
    const ts = translate(rs,index.target(file),index.resolver(file,index.target(file),dep=>dep===child?childTs:undefined));
    expect(ts).toContain("export namespace util");
    expect(ts).toContain("export import $case");
    // Fragment test only. Never write a low-similarity module into output/.
    const transpiler = new Bun.Transpiler({loader:"ts"});
    const url = (text: string) => "data:text/javascript;base64," +
      Buffer.from(transpiler.transformSync(text)).toString("base64");
    const loaded = await import(url(ts.replace("./util/case",url(childTs))));
    expect([loaded.one(),loaded.two()]).toEqual([1,0]);
    expect(loaded.util.$case.Case.Insensitive).toBe(1);
  });
});

test("cfg, cfg_attr, feature defaults and nested path select exactly one module", async () => {
  const rs = `#[cfg(not(feature="active"))] mod missing;
#[cfg(any(test,not(unix)))] use missing::Other;
#[cfg_attr(all(unix, feature="active"),path="folder/one.rs")] pub mod implementation;
#[cfg(all(unix,not(test)))] pub use implementation::Selected;`;
  await fixture({
    "Cargo.toml": manifest+'\n[features]\ndefault=["layer"]\nlayer=["active"]\nactive=[]',
    "src/lib.rs":rs,
    "src/folder/one.rs": "pub enum Selected { A, B }",
  }, async (src,out) => {
    const index = moduleIndex(src,out,new Set(["unix"]));
    const file = join(src,"src/lib.rs");
    expect(index.resolvePath(file,["crate","Selected"])?.file).toEndWith("folder/one.rs");
    const ts = translate(rs,index.target(file),index.resolver(file,index.target(file),()=> "export enum Selected { A, B }"));
    expect(ts).toContain('from "./folder/one"');
    expect(ts).not.toContain("missing");
  });
});

test("binary entry, extern aliases, target dependencies and include! share one module", async () => {
  const rs = 'extern crate platform as api; include!("bindings.rs");';
  await fixture({
    "library/Cargo.toml": library,
    "library/src/lib.rs": "pub enum State { Ready, Pending }",
    "program/Cargo.toml": manifest+'\n[target.\'cfg(unix)\'.dependencies]\nplatform={package="library",path="../library"}',
    "program/src/main.rs": rs,
    "program/src/bindings.rs": "pub use api::State as Current;",
    "other/Cargo.toml": '[package]\nname="other"\nedition="2024"',
    "other/src/main.rs": "extern crate self as this; pub mod nested { use this::Here; } pub struct Here;",
  }, async (src,out) => {
    const index = moduleIndex(src,out,new Set(["unix"]));
    const file = join(src,"program/src/main.rs");
    expect(index.resolvePath(file,["crate","Current"])?.name).toBe("State");
    expect(index.resolvePath(file,["library","State"])).toBeUndefined();
    const ts = translate(rs,index.target(file),index.resolver(file,index.target(file),()=>"export enum State {}"));
    expect(ts).toContain('import { State as Current } from "../../library/src/lib"');
    expect(index.audit().records.every(r=>r.status==="resolved")).toBe(true);
  });
});

test("disabled and circular includes never inject declared names", async () => {
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":'#[cfg(disabled)] include!("missing.rs"); include!("loop.rs");',
    "src/loop.rs":'include!("lib.rs");',
  }, async (src,out) => {
    expect(moduleIndex(src,out).audit().records[0].detail).toContain("循環 include!");
  });
});

test("macro source features, derive names and trait glob use separate namespaces", async () => {
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nhelper="1"',
    "src/lib.rs":`use helper::declare;
declare!([Show] => print::show);
mod types { pub trait Show {} }
pub mod inner { use crate::Show; pub use crate::types::*; }
#[macro_use] mod errors;
pub mod api { pub use super::fail; }
pub use fail as public_fail;`,
    "src/errors.rs":"#[macro_export] macro_rules! fail { () => {} }",
    "rules.rs":`#[cfg(feature="derive")]
#[macro_export] macro_rules! declare {
 ([$name:ident] => $code:path) => { #[proc_macro_derive($name)] pub fn generated() {} };
}`,
  },async (src,out)=>{
    const file = join(src,"src/lib.rs");
    const rules = join(src,"rules.rs");
    const index = moduleIndex(src,out,undefined,new Map([["helper",{file:rules,features:["derive"]}]]));
    expect(index.resolvePath(file,["crate","Show"])?.kind).toBe("macro");
    expect(index.resolvePath(file,["crate","inner","Show"])?.kind).toBe("trait");
    expect(index.resolvePath(file,["crate","public_fail"])?.kind).toBe("macro");
    expect(moduleIndex(src,out,undefined,new Map([["helper",{file:rules}]])).resolvePath(file,["crate","Show"])).toBeUndefined();
  });
});

test("rustc callbacks, lifetime captures, generic enum variants and module/function pairs", () => {
  const index = moduleIndex("compiler","output");
  function lookup(pkg:string,path:string) {
    return index.resolvePath("compiler/"+pkg+"/src/lib.rs",["crate",...path.split("::")]);
  }
  expect(lookup("rustc_ast","visit::Visitor")?.kind).toBe("trait");
  expect(lookup("rustc_lint","LateLintPass")?.kind).toBe("trait");
  expect(lookup("rustc_middle","ty::TypeFoldable")?.file).toEndWith("rustc_type_ir/src/fold.rs");
  expect(lookup("rustc_trait_selection","solve::normalize")?.kind).toBe("fn");
  expect(lookup("rustc_data_structures","sync::DynSend")?.kind).toBe("trait");
  expect(lookup("rustc_type_ir","TyKind::Infer")?.kind).toBe("enum");
});

test("cfg_select, build dependencies and lexical use aliases are independent", async () => {
  await fixture({
    "lib/Cargo.toml":library,
    "lib/src/lib.rs":"pub enum Flavor { Yes, No }",
    "bin/Cargo.toml":manifest+'\n[build-dependencies]\nlibrary={path="../lib"}',
    "bin/build.rs":"use library::Flavor; fn main() {}",
    "bin/src/lib.rs":`cfg_select! { unix => { pub mod host; } _ => { mod other; } }
fn yes() { use alias::Flavor; use crate::host as alias; }
fn no() { use alias::Flavor; }`,
    "bin/src/host.rs":"pub enum Flavor { Tea, Coffee }",
  },async(src,out)=>{
    const index=moduleIndex(src,out,new Set(["unix"]));
    expect(index.resolvePath(join(src,"bin/src/lib.rs"),["library","Flavor"])).toBeUndefined();
    const audit=index.audit();
    expect(audit.records.filter(r=>r.path==="alias::Flavor").map(r=>r.status)).toEqual(["resolved","unresolved"]);
    expect(audit.records.find(r=>r.file==="bin/build.rs")?.detail).toBe("lib/src/lib.rs");
    expect(audit.outside).toEqual([]);
  });
});

test("mirrored single files publish Rust item paths through inline modules and prune renamed items", async () => {
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":'pub mod util { #[path="other.rs"] pub mod case; }',
    "src/util/other.rs":readFileSync("compiler/rustc_ast/src/util/case.rs","utf8"),
  },async(src,out)=>{
    const input = join(src,"src/util/other.rs");
    const cfg = join(out,"tsconfig.json");
    await translateFile(input,undefined,{source:src,dest:out});
    const paths = (await Bun.file(cfg).json()).compilerOptions.paths;
    expect(paths["demo::util::case::Case"]).toEqual(["./src/util/other.ts"]);
    expect(paths["demo::util::case"]).toEqual(paths["demo::util::case::Case"]);
    const check = join(out,"main.ts");
    await Bun.write(check,'import { Case } from "demo::util::case::Case"; console.log(Case.Insensitive);');
    const run = Bun.spawnSync([process.execPath,check],{cwd:out});
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("1");
    await Bun.write(input,"pub enum Replacement { First, Second, Third, Fourth }");
    await translateFile(input,undefined,{source:src,dest:out});
    const updated = (await Bun.file(cfg).json()).compilerOptions.paths;
    expect(updated["demo::util::case::Case"]).toBeUndefined();
    expect(updated["demo::util::case::Replacement"]).toEqual(["./src/util/other.ts"]);
  });
});

test("batch regenerates the paths table using only successful outputs", async ()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"pub enum Original { Starting, Running, Completing, Completed }",
  }, async(src,out)=>{
    const cfg=join(out,"tsconfig.json");
    await translateTree(src,out);
    expect((await Bun.file(cfg).json()).compilerOptions.paths["demo::Original"]).toEqual(["./src/lib.ts"]);
    await Bun.write(join(src,"src/lib.rs"),"pub trait Unsupported {}");
    expect((await translateTree(src,out)).written).toBe(0);
    expect((await Bun.file(cfg).json()).compilerOptions.paths).toEqual({});
  });
});

test("block imports can precede an alias and can resolve through an enclosing block",async()=>{
  const rs=`pub mod palette;
pub fn pick(first: bool) -> u32 {
    let value = Tone::Dark;
    use shades::Shade as Tone;
    // This alias is visible throughout the block.
    use crate::palette as shades;
    if first {
        use shades::Shade as Color;
        Color::Light
    } else {
        value
    }
}`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs,
    "src/palette.rs":"pub enum Shade { Dark, Light }"}, async(src,out)=>{
    const index=moduleIndex(src,out);
    const file=join(src,"src/lib.rs");
    const child=join(src,"src/palette.rs");
    const dep=translate(readFileSync(child,"utf8"),index.target(child));
    const result=translate(rs,index.target(file),index.resolver(file,index.target(file),p=>p===child?dep:undefined));
    expect(result.indexOf("const Tone =")).toBeLessThan(result.indexOf("const value ="));
    expect(result).toContain("const Color =");
    const transpiler=new Bun.Transpiler({loader:"ts"});
    const url=(ts:string)=>"data:text/javascript;base64,"+Buffer.from(transpiler.transformSync(ts)).toString("base64");
    const loaded=await import(url(result.replaceAll("./palette",url(dep))));
    expect([loaded.pick(true),loaded.pick(false)]).toEqual([1,0]);
  });
});

test("macro_rules from another crate, local expressions and nested type arguments",async()=>{
  const index=moduleIndex("compiler","output");
  for (const [pkg,name,kind] of [
    ["rustc_span","def_id::DefIdMap","type"],["rustc_ast","node_id::NodeMap","type"],
    ["rustc_expand","expand::AstFragmentKind","enum"],["rustc_session","output::OutputType","enum"],
    ["rustc_ast","mut_visit::MutVisitor","trait"],["rustc_middle","thir::Thir","struct"],
    ["rustc_feature","ACCEPTED_LANG_FEATURES","static"],
  ]) {
    const item = index.resolvePath("compiler/"+pkg+"/src/lib.rs",["crate",...name.split("::")]);
    expect(item?.kind).toBe(kind);
    expect(item?.inferred).toBeUndefined();
  }
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod macros;",
    "library/src/macros.rs":'#[macro_export] macro_rules! declare { ($n:ident,$t:ty)=>{pub type $n = $t;}; }',
    "client/Cargo.toml":client,
    "client/src/lib.rs":"make!(ResultType,Result<u8,Vec<u32>>); use renamed::declare as make;",
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    expect(m.resolvePath(join(src,"client/src/lib.rs"),["crate","ResultType"])?.kind).toBe("type");
  });
});

test("expanded declarations retain their source but do not authorize TS emission",()=>{
  const index=moduleIndex("compiler","output");
  for (const [pkg,name,kind,origin] of [
    ["rustc_abi","FieldIdx","struct","rustc_index_macros::newtype_index"],
    ["rustc_abi","FIRST_VARIANT","const","rustc_index_macros::newtype_index"],
    ["rustc_infer","infer::TyCtxtInferExt","trait","rustc_macros::extension"],
  ]) {
    const item=index.resolvePath("compiler/"+pkg+"/src/lib.rs",["crate",...name.split("::")]);
    expect(item?.kind).toBe(kind);
    expect(item?.inferred).toBeUndefined();
    expect(item?.expansion?.origin).toBe(origin);
    expect(item?.expansion?.tokens).toContain(name.split("::").at(-1)!);
  }
  const file="compiler/rustc_abi/src/lib.rs";
  expect(()=>translate("use crate::FieldIdx as Id;",index.target(file),index.resolver(file,index.target(file),()=>"")))
    .toThrow("仍需翻譯 Rust 實作");
});

test("external macro helpers use the defining crate and local modules keep super in scope",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nflags="1"',
    "src/lib.rs":`flags::declare!(Flag);
fn one() { mod local { use super::*; pub struct Item; } use local::Item; }
fn two() { mod local { use super::Flag; } }
unknown!(pub struct Spurious {});`,
    "entry.rs":'#[macro_export] macro_rules! declare { ($id:ident)=>{ $crate::make! { pub struct $id } }; }',
    "helper.rs":'#[macro_export] macro_rules! make { ($v:vis struct $n:ident)=>{ $v struct $n; }; }',
  }, async(src,out)=>{
    const file=join(src,"src/lib.rs");
    const m=moduleIndex(src,out,undefined,new Map([["flags",{file:["entry.rs","helper.rs"].map(p=>join(src,p))}]]));
    expect(m.resolvePath(file,["crate","Flag"])?.kind).toBe("struct");
    expect(m.resolvePath(file,["crate","Spurious"])).toBeUndefined();
    expect(m.resolvePath(file,["crate","local"])).toBeUndefined();
    expect(m.audit().records.map(r=>r.status)).toEqual(["resolved","resolved","resolved"]);
    expect(moduleIndex(src,out).resolvePath(file,["crate","Flag"])).toBeUndefined();
  });
});

test("cross-crate macro use resolves $crate at the definition through a renamed dependency",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub enum Shared { FromLibrary }
mod nested;
`,
    "library/src/nested.rs":`#[macro_export]
macro_rules! expose { ($alias:ident) => { pub use $crate::Shared as $alias; }; }`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":`pub enum Shared { FromClient }
renamed::expose!(Imported);
use crate::Imported as Selected;`,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const file=join(src,"client/src/lib.rs");
    expect(m.resolvePath(file,["crate","Selected"])?.file).toBe(join(src,"library/src/lib.rs"));
    expect(m.resolvePath(file,["crate","Shared"])?.file).toBe(file);
    const audit=m.audit();
    expect(audit.records.find(r=>r.path==="library::Shared")?.status).toBe("resolved");
    expect(m.audit().records).toEqual(audit.records);
  });
});

test("proc macro sections, callback declarations and concatenated identifiers preserve their origin",()=>{
  const m=moduleIndex("compiler","output");
  const span="compiler/rustc_span/src/lib.rs";
  for (const [section,name] of [["kw","MacroRules"],["sym","main"]]) {
    const item=m.resolvePath(span,["crate","symbol",section,name]);
    expect(item?.inferred).toBe("rustc_macros::symbols");
    expect(item?.kind).toBe("const");
  }
  expect(m.resolvePath(span,["crate","symbol","kw","NotDefined"])).toBeUndefined();
  expect(()=>m.resolvePath(span,["crate","symbol","kw_generated"])).toThrow("不可見");
  const file="compiler/rustc_middle/src/lib.rs";
  expect(m.resolvePath(file,["crate","query","Providers"])?.expansion?.origin).toContain("define_query_api");
  const consumer="compiler/rustc_middle/src/util/mod.rs";
  const hooks=m.resolvePath(consumer,["crate","hooks","Providers"]);
  expect(hooks?.kind).toBe("struct");
  expect(hooks?.file).toBe(join(process.cwd(),"compiler/rustc_middle/src/hooks.rs"));
  expect(m.resolvePath(consumer,["crate","hooks","ExternProviders"])).toBeUndefined();
  expect(m.resolvePath("compiler/rustc_errors/src/lib.rs",["crate","E0309"])?.kind).toBe("const");
});

test("macro type captures stop at declaration and repetition semicolons",()=>{
  const declarations=importRules(rustTokens("($(hook $name:ident -> $V:ty;)*) => { $(pub type $name = $V;)* };"));
  const ret="Result<Box<dyn Fn(&[u8; 4]) -> io::Result<()>>, Error>";
  expect(expandImports(declarations,rustTokens(`hook First -> ${ret}; hook Next -> ();`)))
    .toEqual(rustTokens(`pub type First = ${ret}; pub type Next = ();`));
  for (const invalid of ["hook Empty -> ;","hook Extra -> u32, u64;","hook Missing -> Option<u8>"])
    expect(expandImports(declarations,rustTokens(invalid))).toBeUndefined();
  const list=importRules(rustTokens("($($T:ty);*) => { pub type Items = ($($T,)*); };"));
  expect(expandImports(list,rustTokens("std::io::Result<()>; [u8; 2]")))
    .toEqual(rustTokens("pub type Items = (std::io::Result<()>, [u8; 2],);"));
});

test("only exported macros enter the std prelude and qualified helpers retain their path",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`declare!(pub static First: Cell<u8> = const { value() }; pub static Second: Cell<u8> = value());
mod disabled { #![no_implicit_prelude] declare!(pub static Absent: u8 = 1); }
std::other::helper!([]; pub static Wrong: u8 = 0);`,
    "defs.rs":`#[macro_export] macro_rules! declare { ($($tt:tt)+)=>{ $crate::nested::helper!([]; $($tt)+); }; }
pub macro helper {
  ([]; $v:vis static $n:ident: $t:ty = const $init:block $(; $($rest:tt)+)?) => (
    $v const $n: Key<$t> = key!($init);
    $($crate::nested::helper!([]; $($rest)+);)?
  ),
  ([]; $v:vis static $n:ident: $t:ty = $init:expr $(;)?) => ($v const $n: Key<$t> = key!($init);),
}`,
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    const m=moduleIndex(src,out,undefined,new Map([["std::nested",{file:join(src,"defs.rs")}]]));
    for (const name of ["First","Second"]) expect(m.resolvePath(file,["crate",name])?.kind).toBe("const");
    expect(m.resolvePath(file,["crate","disabled","Absent"])).toBeUndefined();
    expect(m.resolvePath(file,["crate","Wrong"])).toBeUndefined();
  });
});

test("manifest library roots are opt-in, read-only and support include",async()=>{
  await fixture({
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::Value;",
    "library/Cargo.toml":library+'\n[lib]\npath="../../library/example/src/lib.rs"',
    "../sources/example/src/lib.rs":'include!("values.rs");',
    "../sources/example/src/values.rs":"pub struct Value;",
  },async(src,out)=>{
    const file=join(src,"client/src/lib.rs");
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sources"));
    expect(moduleIndex(src,out).audit().records[0].status).toBe("unresolved");
    expect(m.audit().records[0].status).toBe("dependency");
    expect(()=>translate("use renamed::Value;",m.target(file),m.resolver(file,m.target(file),()=>""))).toThrow("來源樹外");
  });
});

test("foreign ABI blocks expose types, functions and mutable statics only for resolution",async()=>{
  await fixture({"Cargo.toml":manifest,"src/lib.rs":'unsafe extern "C" { pub type Handle; pub safe fn read(); pub static mut STATE: u32; }'},async(src,out)=>{
    const m=moduleIndex(src,out);
    for (const name of ["Handle","read","STATE"]) expect(m.resolvePath(join(src,"src/lib.rs"),["crate",name])?.foreign).toBe(true);
  });
});

test("local feature requests propagate through renamed dependencies before cfg selection",async()=>{
  await fixture({
    "client/Cargo.toml":client.replace('path="../library"','path="../library",features=["direct"]')+
      '\n[features]\ndefault=["renamed/forwarded"]',
    "client/src/lib.rs":"use renamed::{Direct,Forwarded};",
    "library/Cargo.toml":library+'\n[features]\ndirect=[]\nforwarded=["inner"]\ninner=["forwarded"]',
    "library/src/lib.rs":'#[cfg(feature="direct")] pub struct Direct; #[cfg(feature="inner")] pub struct Forwarded;',
  },async(src,out)=>{
    expect(moduleIndex(src,out).audit().records.map(r=>r.status)).toEqual(["resolved","resolved"]);
  });
});

test("library imports follow std reexports, honor cfg and report absent and private names",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`use std::ops::Read;
use std::ops::Missing;
use std::ops::Private;
use std::generated::Value;
use std::generated::WIDTH;`,
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"\n[dependencies]\ncore={path="../core"}',
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/std/src/lib.rs":`pub use core::ops;
#[cfg(doc)] cfg_select! { _ => { pub mod generated {} } }
#[cfg(not(doc))] cfg_select! { _ => { pub mod generated; } }`,
    "../sys/core/src/lib.rs":'pub mod ops { pub impl(self) const unsafe trait Read {} trait Private {} }',
    "../sys/std/src/generated.rs":`macro_rules! def { ($condition:meta, $name:ident)=>{ #[cfg($condition)] pub type $name = u32; } }
#[cfg(doc)] def!(all(), Value);
def!(not(doc), Value);
pub const WIDTH: usize = cfg_select! { doc => 1, _ => 8 * 1024, };`,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const records=m.audit().records;
    expect(records.map(r=>r.status)).toEqual(["dependency","unresolved","resolution-error","dependency","dependency"]);
    expect(records[0].detail).toBe("library/core/src/lib.rs");
    expect(records[2].detail).toContain("不可見");
    expect(moduleIndex(src,out).audit().records.every(r=>r.status==="external")).toBe(true);
  });
});

test("registry lookup requires matching locked sources and a declared compatible dependency",async()=>{
  const pkg=(name:string,version:string)=>`[package]\nname="${name}"\nversion="${version}"\nedition="2024"`;
  const lock=(name:string)=>`[[package]]\nname="${name}"\nversion="1.2.3"\nsource="registry+https://example.invalid"\n`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nrenamed={package="my-package",version="1.1"}\nold={package="my-package",version="0.9"}',
    "src/lib.rs":'use renamed::Wrapped; use renamed::nested_macro; use old::Wrapped; use my_package::Wrapped;',
    "../registry/my-package-1.2.3/Cargo.toml":pkg("my-package","1.2.3"),
    "../registry/my-package-1.2.3/src/lib.rs":`mod inner;
macro_rules! wrap { ($item:item) => { $item }; }
wrap![pub struct Wrapped;];`,
    "../registry/my-package-1.2.3/src/inner.rs":"#[macro_export] macro_rules! nested_macro { () => {} }",
    "../registry/my-package-1.3.0/Cargo.toml":pkg("my-package","1.3.0"),
    "../registry/wrong-1.2.3/Cargo.toml":pkg("wrong","1.2.4"),
    "../Cargo.lock":lock("my-package")+lock("wrong")+lock("absent"),
  },async(src,out)=>{
    const dirs=lockedSources(join(src,"../registry"),join(src,"../Cargo.lock"));
    expect(dirs).toEqual([join(src,"../registry/my-package-1.2.3")]);
    const m=moduleIndex(src,out,undefined,undefined,undefined,dirs);
    const records=m.audit().records;
    expect(records.map(r=>r.status)).toEqual(["dependency","dependency","external","unresolved"]);
    expect(records[1].detail).toBe("my-package-1.2.3/src/inner.rs");
    const file=join(src,"src/lib.rs");
    expect(()=>translate("use renamed::Wrapped;",m.target(file),m.resolver(file,m.target(file),()=>""))).toThrow("來源樹外");
  });
});

test("no_std selects core declaration macros and respects explicit and local overrides",async()=>{
  const core="#[macro_export] macro_rules! declare { ($n:ident)=>{pub enum $n { On }} }";
  const std="#[macro_export] macro_rules! declare { ($n:ident)=>{pub struct $n;} }";
  const prelude="pub mod prelude { pub mod rust_2024 { pub use crate::declare; } }";
  await fixture({
    "bare/Cargo.toml":manifest,
    "bare/src/lib.rs":`#![no_std]
extern crate std;
declare!(Root);
mod nested;
mod disabled { #![no_implicit_prelude] declare!(Absent); }
mod local { declare!(Earlier); macro_rules! declare { ($n:ident)=>{pub struct $n;} } declare!(Local); }`,
    "bare/src/nested.rs":"declare!(Child);",
    "empty/Cargo.toml":'[package]\nname="empty"\nedition="2024"',
    "empty/src/lib.rs":"#![no_core] declare!(Absent);",
    "explicit/Cargo.toml":'[package]\nname="explicit"\nedition="2024"',
    "explicit/src/lib.rs":"#![no_std] #[macro_use(declare)] extern crate std; declare!(Explicit);",
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":prelude+core,
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"',
    "../sys/std/src/lib.rs":prelude+std,
    "core.rs":core, "std.rs":std,
  },async(src,out)=>{
    const files=new Map(["core","std"].map(name=>[name,{file:join(src,name+".rs")}]));
    for (const m of [moduleIndex(src,out,undefined,files),moduleIndex(src,out,undefined,undefined,join(src,"../sys"))]) {
      const file=join(src,"bare/src/lib.rs");
      expect(m.resolvePath(file,["crate","Root"])?.kind).toBe("enum");
      expect(m.resolvePath(file,["crate","nested","Child"])?.kind).toBe("enum");
      expect(m.resolvePath(file,["crate","local","Earlier"])?.kind).toBe("enum");
      expect(m.resolvePath(file,["crate","local","Local"])?.kind).toBe("struct");
      expect(m.resolvePath(file,["crate","disabled","Absent"])).toBeUndefined();
      expect(m.resolvePath(join(src,"empty/src/lib.rs"),["crate","Absent"])).toBeUndefined();
      expect(m.resolvePath(join(src,"explicit/src/lib.rs"),["crate","Explicit"])?.kind).toBe("struct");
    }
  });
});

test("macro_use extern crates apply before their declaration with edition-specific opt-outs",async()=>{
  const pkg=(name:string,edition="2024")=>'[package]\nname="'+name+'"\nedition="'+edition+'"';
  const defs=`#[macro_export] macro_rules! declare { ($n:ident)=>{pub enum $n { On, Off }} }
#[macro_export] macro_rules! other { ($n:ident)=>{pub struct $n;} }`;
  await fixture({
    "app/Cargo.toml":pkg("app"),
    "app/src/lib.rs":`#![no_std]
fn declare() {}
declare!(Before);
mod early { declare!(Early); }
#[macro_use(declare)] extern crate std as runtime;
declare!(After);
other!(Filtered);
mod child;
mod local { declare!(Earlier); macro_rules! declare { ($n:ident)=>{pub struct $n;} } declare!(Local); }`,
    "app/src/child.rs":`#![no_implicit_prelude]
declare!(Absent);
pub mod inner { declare!(AlsoAbsent); }`,
    "old/Cargo.toml":pkg("old","2015"),
    "old/src/lib.rs":"#![no_implicit_prelude] #[macro_use] extern crate std; declare!(Legacy);",
    "modern/Cargo.toml":pkg("modern","2018"),
    "modern/src/lib.rs":"#![no_implicit_prelude] #[macro_use] extern crate std; declare!(Disabled);",
    "minimal/Cargo.toml":pkg("minimal"),
    "minimal/src/lib.rs":"#![no_core] #[macro_use] extern crate std; declare!(Explicit);",
    "../sys/std/Cargo.toml":pkg("std"),
    "../sys/std/src/lib.rs":defs,
    "defs.rs":defs,
  },async(src,out)=>{
    const files=new Map([["std",{file:join(src,"defs.rs")}]]);
    for (const m of [moduleIndex(src,out,undefined,files),moduleIndex(src,out,undefined,undefined,join(src,"../sys"))]) {
      const find=(path:string,id="app")=>m.resolvePath(join(src,id,"src/lib.rs"),["crate",...path.split("::")])?.kind;
      for (const name of ["Before","early::Early","After"]) expect(find(name)).toBe("enum");
      for (const name of ["Filtered","child::Absent","child::inner::AlsoAbsent"]) expect(find(name)).toBeUndefined();
      expect(find("local::Earlier")).toBe("enum");
      expect(find("local::Local")).toBe("struct");
      expect(find("Legacy","old")).toBe("enum");
      expect(find("Disabled","modern")).toBeUndefined();
      expect(find("Explicit","minimal")).toBe("enum");
    }
  });
});

test("automatic macro discovery follows edition preludes and renamed package helpers",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nprovider={package="make-items",version="0.2"}',
    "src/lib.rs":`implicit!(First);
hidden!(Wrong);
provider::generate!(Second);
mod disabled { #![no_std] implicit!(Absent); }
use crate::{First as A,Second as B};`,
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"',
    "../sys/std/src/lib.rs":`pub mod prelude {
  pub mod rust_2024 { pub use super::v1::*; }
  pub mod v1 { pub use crate::implicit; }
}
#[macro_export] macro_rules! implicit { ($name:ident)=>{pub struct $name;} }
#[macro_export] macro_rules! hidden { ($name:ident)=>{pub struct $name;} }`,
    "../pkg/Cargo.toml":'[package]\nname="make-items"\nversion="0.2.9"\nedition="2024"',
    "../pkg/src/lib.rs":`mod helpers;
#[macro_export] macro_rules! generate { ($name:ident)=>{ $crate::helper!($name); } }`,
    "../pkg/src/helpers.rs":'#[macro_export] macro_rules! helper { ($name:ident)=>{pub enum $name { One }} }',
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"),[join(src,"../pkg")]);
    const file=join(src,"src/lib.rs");
    expect(m.resolvePath(file,["crate","A"])?.kind).toBe("struct");
    expect(m.resolvePath(file,["crate","B"])?.kind).toBe("enum");
    expect(m.resolvePath(file,["crate","Wrong"])).toBeUndefined();
    expect(m.resolvePath(file,["crate","disabled","Absent"])).toBeUndefined();
    expect(m.audit().records.map(r=>r.status)).toEqual(["resolved","resolved"]);
  });
});

test("build script evidence respects separate output streams and explicit files override it",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest+'\n[build-dependencies]\nwriter={path="../writer"}',
    "demo/src/lib.rs":'mod data; use data::Code; use data::Other;',
    "demo/src/data.rs":'include!(concat!(env!("OUT_DIR"), "/codes.rs"));',
    "demo/build.rs":'use writer as w; fn main(){let dir=env::var("OUT_DIR"); w::generate(dir);}',
    "writer/Cargo.toml":'[package]\nname="writer"\nedition="2024"',
    "writer/src/lib.rs":'mod output; pub fn generate(dir:Path){output::write("codes.rs","other.rs",dir);}',
    "writer/src/output.rs":`pub fn write(a:&str,b:&str,dir:Path){
let mut fmt=Formatter::new(); first(&mut fmt); fmt.write(a,dir);
let mut fmt=Formatter::new(); second(&mut fmt); fmt.write(b,dir);
}
fn first(f:&mut Formatter){f.add_block("pub enum Code",|f|{});}
fn second(f:&mut Formatter){f.add_block("pub trait Other",|f|{});}`,
    "../generated/codes.rs":"pub struct Other;",
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const file=join(src,"demo/src/lib.rs");
    expect(m.audit().records.filter(r=>r.file==="demo/src/lib.rs").map(r=>r.status)).toEqual(["inferred","unresolved"]);
    expect(()=>translate("use data::Code;",m.target(file),m.resolver(file,m.target(file),()=>""))).toThrow("需要建置產物");
    const actual=moduleIndex(src,out,undefined,undefined,undefined,[],undefined,new Map([["demo",join(src,"../generated")]]));
    expect(actual.audit().records.filter(r=>r.file==="demo/src/lib.rs").map(r=>r.status)).toEqual(["unresolved","dependency"]);
    expect(()=>translate("use data::Other;",actual.target(file),actual.resolver(file,actual.target(file),()=>""))).toThrow("生成檔");
  });
});

test("two workspace locks select distinct compatible versions and respect the local macro namespace",async()=>{
  const pkg=(name:string,version:string)=>`[package]\nname="${name}"\nversion="${version}"\nedition="2024"`;
  const lock=(name:string,version:string)=>`[[package]]\nname="${name}"\nversion="1.0.0"\ndependencies=["wrap"]\n[[package]]\nname="wrap"\nversion="${version}"`;
  const lib='pub struct Item; #[macro_export] macro_rules! wrap { ($n:ident)=>{pub struct $n;}; }';
  await fixture({
    "foo/Cargo.toml":pkg("foo","1.0.0")+'\n[dependencies]\nwrap="1"',
    "bar/Cargo.toml":pkg("bar","1.0.0")+'\n[dependencies]\nwrap="1"',
    "foo/src/lib.rs":"fn f(){ use wrap::{wrap,Item}; }",
    "bar/src/lib.rs":"#[macro_use] extern crate wrap; wrap!(Local); use crate::Local as Alias; use wrap::Item;",
    "../a/Cargo.toml":pkg("wrap","1.1.0"),"../a/src/lib.rs":lib,
    "../b/Cargo.toml":pkg("wrap","1.2.0"),"../b/src/lib.rs":lib,
    "foo/Cargo.lock":lock("foo","1.1.0"),"bar/Cargo.lock":lock("bar","1.2.0"),
  },async(src,out)=>{
    const pins=lockedDependencies(["foo","bar"].map(n=>join(src,n,"Cargo.lock")));
    const m=moduleIndex(src,out,undefined,undefined,undefined,["a","b"].map(n=>join(src,"..",n)),pins);
    const records=m.audit().records;
    expect(records.find(r=>r.file==="foo/src/lib.rs" && r.path==="wrap::Item")?.detail).toBe("wrap-1.1.0/src/lib.rs");
    expect(records.find(r=>r.file==="bar/src/lib.rs" && r.path==="wrap::Item")?.detail).toBe("wrap-1.2.0/src/lib.rs");
    expect(m.resolvePath(join(src,"bar/src/lib.rs"),["crate","Alias"])?.kind).toBe("struct");
  });
});

test("source cache checks the locked checksum before writing and keeps only Rust sources and manifest",async()=>{
  const pkg={name:"demo",version:"1.0.0",source:"registry+https://github.com/rust-lang/crates.io-index",checksum:"0".repeat(64)};
  const data=await new Bun.Archive({"demo-1.0.0/Cargo.toml":manifest+'\nversion="1.0.0"',
    "demo-1.0.0/src/lib.rs":"pub struct Test;", "demo-1.0.0/example.bin":"ignore"}).bytes();
  await fixture({},async(src,out)=>{
    const download=async()=>new Response(data);
    await expect(cacheSource(out,pkg,download)).rejects.toThrow("SHA-256");
    expect(await Bun.file(join(out,"demo-1.0.0/Cargo.toml")).exists()).toBe(false);
    pkg.checksum=new Bun.CryptoHasher("sha256").update(data).digest("hex");
    await cacheSource(out,pkg,download);
    expect(await Bun.file(join(out,"demo-1.0.0/src/lib.rs")).text()).toBe("pub struct Test;");
    expect(await Bun.file(join(out,"demo-1.0.0/example.bin")).exists()).toBe(false);
  });
});


const auditTargets=(src:string,opts:AuditTargets)=>
  auditTree(src,undefined,undefined,[],[],undefined,undefined,opts);

test("unit and integration tests have separate cfg, dev dependencies and shared file parents", async()=>{
  await fixture({
    "demo/Cargo.toml":manifest+'\n[dev-dependencies]\nhelper={path="../helper"}',
    "demo/src/lib.rs":"pub struct Public; #[cfg(test)] mod check;",
    "demo/src/check.rs":"use helper::Tool; use crate::Public;",
    "demo/tests/a.rs":"struct Local; mod common; use demo::Public;",
    "demo/tests/b/main.rs":'struct Local; #[path="../common/mod.rs"] mod common;',
    "demo/tests/common/mod.rs":"use super::Local; use helper::Tool;",
    "helper/Cargo.toml":'[package]\nname="helper"\nedition="2021"',
    "helper/src/lib.rs":"pub struct Tool;",
  },async src=>{
    expect((await auditTargets(src,{})).records).toEqual([]);
    const {records,outside}=await auditTargets(src,{tests:true});
    expect(outside).toEqual([]);
    expect(records.every(r=>r.status==="resolved")).toBe(true);
    expect(records.filter(r=>r.path==="super::Local").map(r=>r.detail).sort())
      .toEqual(["demo/tests/a.rs","demo/tests/b/main.rs"]);
    expect(records.filter(r=>r.path==="helper::Tool")).toHaveLength(3);
  });
});

test("lazy modules inherit macro_rules at the mod declaration, including macro_use shadowing",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod before;
macro_rules! declare { ($n:ident)=>{pub struct $n;} }
mod first;
mod inline { declare!(Inline); pub mod nested { declare!(Nested); } }
#[macro_use] mod definitions;
mod after;
mod last;
macro_rules! declare { ($n:ident)=>{pub const $n: bool = true;} }
declare!(Root);`,
    "src/before.rs":"declare!(Absent);",
    "src/first.rs":"declare!(First);",
    "src/definitions.rs":`declare!(Inherited);
#[macro_use] mod nested { macro_rules! declare { ($n:ident)=>{pub enum $n { One }} } }
pub macro named($n:ident) { pub struct $n; }`,
    "src/after.rs":"declare!(After); named!(NotTextual);",
    "src/last.rs":"macro_rules! declare { ($n:ident)=>{42} } declare!(NotAnItem);",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    for (const reverse of [false,true]) {
      const m=moduleIndex(src,out);
      const cases=[
        ["before::Absent",undefined],["first::First","struct"],["inline::Inline","struct"],
        ["inline::nested::Nested","struct"],["definitions::Inherited","struct"],["after::After","enum"],
        ["after::NotTextual",undefined],["last::NotAnItem",undefined],["Root","const"],
      ] as const;
      for (const [name,kind] of reverse ? [...cases].reverse() : cases)
        expect(m.resolvePath(file,["crate",...name.split("::")])?.kind).toBe(kind);
    }
  });
});

test("crate macro paths and chained use aliases retain their own macro definition",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod early;
second!(Forward);
macro_rules! hidden { ($id:ident)=>{pub struct $id;} }
macro_rules! declare { ($id:ident)=>{pub enum $id { On, Off }} }
use declare as expose;
use expose as first;
use first as second;
second!(Aliased);
macro_rules! declare { ($id:ident)=>{pub struct $id;} }
declare!(Local);
#[macro_export] macro_rules! exported { ($id:ident)=>{pub enum $id { One }} }
macro_rules! exported { ($id:ident)=>{pub struct $id;} }
mod late;`,
    "src/early.rs":"crate::expose!(Early); crate::hidden!(Wrong);",
    "src/late.rs":"crate::second!(Late); hidden!(Visible); crate::exported!(ByPath); exported!(ByText);",
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"src/lib.rs");
    const kind=(path:string)=>m.resolvePath(file,["crate",...path.split("::")])?.kind;
    expect(kind("early::Wrong")).toBeUndefined();
    for (const name of ["early::Early","Forward","Aliased","late::Late","late::ByPath"]) expect(kind(name)).toBe("enum");
    for (const name of ["Local","late::Visible","late::ByText"]) expect(kind(name)).toBe("struct");
  });
});

test("macro globs follow visible reexports independently of type and value names",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod defs {
  macro_rules! make { ($n:ident) => { pub enum $n { One, Two } } }
  pub(crate) use make as declare;
  use make as hidden;
}
mod mirror { pub(crate) use crate::defs::*; }
mod via { pub(crate) use crate::mirror::declare; }
mod client {
  fn declare() {}
  declare!(Generated);
  hidden!(Private);
  use crate::via::*;
  use crate::mirror::*;
}
mod different { pub macro declare($n:ident) { pub struct $n; } }
mod both {
  declare!(Before);
  pub trait declare {}
  pub macro declare($n:ident) { pub struct $n; }
}
mod typed { pub(crate) use crate::both::*; declare!(FromMacro); }
mod explicit_type {
  use crate::defs::*;
  pub(crate) use crate::typed::FromMacro as declare;
  declare!(FromGlob);
}
mod priority {
  use crate::different::*;
  use crate::defs::declare;
  declare!(Chosen);
}
mod cyclic { pub(crate) use crate::cycle::*; pub(crate) use crate::defs::*; }
mod cycle { pub(crate) use crate::cyclic::*; }
mod nested { use crate::cycle::*; declare!(Cycle); }
mod collision {
  use crate::different::*;
  use crate::defs::*;
  declare!(Ambiguous);
}`,
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),m=moduleIndex(src,out);
    const kind=(path:string)=>m.resolvePath(file,["crate",...path.split("::")])?.kind;
    expect(kind("client::Generated")).toBe("enum");
    expect(kind("client::Private")).toBeUndefined();
    expect(kind("typed::FromMacro")).toBe("struct");
    expect(kind("both::Before")).toBe("struct");
    expect(kind("typed::declare")).toBe("trait");
    expect(kind("explicit_type::FromGlob")).toBe("enum");
    expect(kind("explicit_type::declare")).toBe("struct");
    expect(kind("priority::Chosen")).toBe("enum");
    expect(kind("nested::Cycle")).toBe("enum");
    expect(()=>kind("collision::Ambiguous")).toThrow("萬用匯入名稱衝突 declare");
  });
});

test("a renamed dependency glob discovers nested macro_export before visiting its module",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod definitions; pub fn declare() {}",
    "library/src/definitions.rs":"#[macro_export] macro_rules! declare { ($n:ident)=>{pub struct $n;} }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":"use ::renamed::*; declare!(Generated);",
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"app/src/lib.rs");
    expect(m.resolvePath(file,["crate","Generated"])?.kind).toBe("struct");
    expect(m.resolvePath(file,["crate","declare"])?.kind).toBe("fn");
  });
});

test("rustc_target resolves crate::target_spec_enum through its root use after mod spec",()=>{
  const base=join(process.cwd(),"compiler/rustc_target/src");
  const spec=join(base,"spec/mod.rs");
  const calls=readFileSync(spec,"utf8").split(/^crate::target_spec_enum! \{/m).slice(1);
  expect(calls.length).toBeGreaterThanOrEqual(22);
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex("compiler","output",hostCfg(arch));
    for (const call of calls) {
      const name=call.split("\n}")[0].match(/pub enum (\w+)/)![1];
      const item=index.resolvePath(join(base,"lib.rs"),["crate","spec",name]);
      expect(item?.kind).toBe("enum");
      expect(item?.file).toBe(spec);
    }
  }
});

test("rustc_public inherits both crate_def macros through ty and reexports their structs",()=>{
  const base=join(process.cwd(),"compiler/rustc_public/src");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex("compiler","output",hostCfg(arch));
    for (const name of ["AdtDef","CoroutineClosureDef","FnDef","FieldDef"]) {
      const item=index.resolvePath(join(base,"lib.rs"),["crate","ty",name]);
      expect(item?.kind).toBe("struct");
      expect(item?.file).toBe(join(base,"ty/def.rs"));
    }
  }
});

test("explicit test features, include! and inner macro_use are scoped to their crate",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\nautotests=false\n[features]\nextra=[]\n[[test]]\nname="opt"\nrequired-features=["extra"]',
    "src/lib.rs":'mod definitions; mod generated; include!("body.rs");',
    "src/definitions.rs":'#![macro_use] macro_rules! declare { ($n:ident) => { pub struct $n; } }',
    "src/generated.rs":"declare!(Found);",
    "src/body.rs":"pub use generated::Found;",
    "tests/ignored.rs":"use missing::Ignored;",
    "tests/opt.rs":"use demo::Found;",
  },async src=>{
    const plain=await auditTargets(src,{tests:true});
    expect(plain.included).toEqual(["src/body.rs"]);
    expect(plain.outside).toEqual(["tests/ignored.rs","tests/opt.rs"]);
    const enabled=await auditTargets(src,{tests:true,features:["demo:extra"]});
    expect(enabled.outside).toEqual(["tests/ignored.rs"]);
    expect(enabled.records.find(r=>r.path==="demo::Found")?.status).toBe("resolved");
    await expect(auditTargets(src,{features:["missing:extra"]})).rejects.toThrow("未知 feature");
  });
});

test("standalone roots honor architecture, extern mappings, edition and joined fragments",async()=>{
  await fixture({
    "app/tool.rs":"#!/bin/sh\nextern crate util; struct Item; mod nested {use Item;} use util::Value;",
    "app/lib.rs":"pub struct Value;",
    "app/arch.rs":"//@ only-x86_64\nuse util::Value;",
    "head.rs":"struct Head;",
    "tail.rs":"mod sub {use super::Head;}",
  },async src=>{
    const opts={roots:["app/*.rs"],externs:["app:util=app/lib.rs"],editions:["app/tool.rs:2015"],fragments:["head.rs,tail.rs"]};
    const arm=await auditTargets(src,{...opts,arch:"aarch64"});
    expect(arm.outside).toEqual(["app/arch.rs"]);
    expect(arm.graph.counts).toEqual({resolved:4});
    const x86=await auditTargets(src,{...opts,arch:"x86_64"});
    expect(x86.outside).toEqual([]);
    expect(x86.graph.counts).toEqual({resolved:5});
    await expect(auditTargets(src,{roots:["../*.rs"]})).rejects.toThrow("超出來源樹");
    await expect(auditTargets(src,{externs:opts.externs})).rejects.toThrow("也必須列入入口");
  });
});

test("translation and use resolution honor both Bun and Rust architecture names",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "tests/arch.rs":'#[cfg(target_arch="aarch64")] use demo::ArchitectureArm; #[cfg(target_arch="x86_64")] use demo::ArchitectureX64;',
    "src/lib.rs":'#[cfg(target_arch="aarch64")] pub enum ArchitectureArm { First, Second }\n#[cfg(target_arch="x86_64")] pub enum ArchitectureX64 { First, Second }',
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    for (const arch of ["x64","x86_64","arm64","aarch64"]) {
      const target=join(out,arch+".ts");
      const audit=await auditTargets(src,{arch,tests:true});
      expect(audit.records.map(r=>[r.path,r.status])).toEqual([
        [arch.startsWith("x") ? "demo::ArchitectureX64" : "demo::ArchitectureArm","resolved"]
      ]);
      await expect(translateFile(file,target,{source:src,dest:out},arch)).rejects.toThrow("低於 60%");
      expect(await Bun.file(target).exists()).toBe(false);
    }
    await expect(auditTargets(src,{arch:"unknown"})).rejects.toThrow("未知架構");
  });
});

test("a public crate alias retains its Rust path across two reexports and incremental updates",async()=>{
  const pkg=(name:string,dep?:string)=>'[package]\nname="'+name+'"\nedition="2024"'+
    (dep?'\n[dependencies]\n'+dep+'={path="../'+dep+'"}':'');
  const upstream=readFileSync("compiler/rustc_middle/src/infer/canonical.rs","utf8")
    .split("\n").find(line=>line==="pub use rustc_type_ir as ir;");
  expect(upstream).toBeDefined();
  const model=`pub mod format;
mod hidden;
pub enum Direction { North, South, East, West, NorthEast, NorthWest, SouthEast, SouthWest }`;
  const canonical=upstream+"\npub enum CanonicalVariableKind { TypeVariable, RegionVariable, ConstVariable, PlaceholderType, PlaceholderRegion }";
  await fixture({
    "rustc_type_ir/Cargo.toml":pkg("rustc_type_ir"),
    "rustc_type_ir/src/lib.rs":model,
    "rustc_type_ir/src/format.rs":"pub enum DisplayStyle { DefaultStyle, DebugStyle, DetailedStyle }",
    "rustc_type_ir/src/hidden.rs":"pub enum InternalName { FirstInternalName, SecondInternalName }",
    "canonical/Cargo.toml":pkg("canonical","rustc_type_ir"),
    "canonical/src/lib.rs":canonical,
    "bridge/Cargo.toml":pkg("bridge","canonical"),
    "bridge/src/lib.rs":`pub use canonical::ir as types;
pub enum TypeVariableKind { GeneralTypeVariable, IntegralTypeVariable, FloatingPointTypeVariable, ConstVariable }`,
    "consumer/Cargo.toml":pkg("consumer","bridge"),
    "consumer/src/lib.rs":`use bridge::types::Direction;
pub enum Classification { MovingNorth, MovingElsewhere, CannotDetermineDirection }
pub fn classify_direction(value: Direction) -> Classification {
    if value == Direction::North { Classification::MovingNorth } else { Classification::MovingElsewhere }
}`,
  },async(src,out)=>{
    const config=async()=> (await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const update=(file:string)=>translateFile(join(src,file),undefined,{source:src,dest:out});
    expect(await translateTree(src,out)).toEqual({written:6,errors:[]});
    const paths=await config();
    expect(paths["bridge::types"]).toEqual(["./rustc_type_ir/src/lib.ts"]);
    expect(paths["bridge::types::Direction"]).toEqual(paths["canonical::ir::Direction"]);
    expect(paths["bridge::types::format::DisplayStyle"]).toEqual(["./rustc_type_ir/src/format.ts"]);
    expect(paths["bridge::types::hidden::InternalName"]).toBeUndefined();
    expect(await Bun.file(join(out,"bridge/src/lib.ts")).text()).toContain('from "canonical::ir"');
    expect(await Bun.file(join(out,"consumer/src/lib.ts")).text()).toContain('from "bridge::types::Direction"');
    const run=()=>Bun.spawnSync([process.execPath,"-e",`
      import { types } from "bridge";
      import { Direction } from "bridge::types::Direction";
      import { DisplayStyle } from "bridge::types::format::DisplayStyle";
      import { classify_direction } from "consumer";
      console.log(types.Direction===Direction,DisplayStyle.DebugStyle,classify_direction(Direction.North));
    `],{cwd:out});
    expect(run().stdout.toString().trim()).toBe("true 1 0");
    await update("rustc_type_ir/src/lib.rs");
    expect(await config()).toEqual(paths);
    expect(run().stdout.toString().trim()).toBe("true 1 0");
    await Bun.write(join(src,"canonical/src/lib.rs"),canonical.replace("as ir;","as model;"));
    await update("canonical/src/lib.rs");
    const changed=await config();
    expect(changed["canonical::model::Direction"]).toEqual(["./rustc_type_ir/src/lib.ts"]);
    expect(changed["canonical::ir"]).toBeUndefined();
    expect(changed["bridge::types::Direction"]).toBeUndefined();
    expect(changed["bridge::types"]).toBeUndefined();
    expect(changed["rustc_type_ir::Direction"]).toBeDefined();
  });
});

test("rustc_driver's full source can forward the verified public surface of a translated crate",async()=>{
  const upstream=(file:string)=>readFileSync("compiler/"+file,"utf8");
  const source=upstream("rustc_driver/src/lib.rs");
  // Only the provider is reduced. Both Rust inputs are copied verbatim.
  const implementation=upstream("rustc_driver_impl/src/lib.rs").match(/pub enum Compilation \{[^}]+\}/)![0];
  await fixture({
    "rustc_driver/Cargo.toml":upstream("rustc_driver/Cargo.toml"),
    "rustc_driver/src/lib.rs":source,
    "rustc_driver_impl/Cargo.toml":manifest.replace("demo","rustc_driver_impl"),
    "rustc_driver_impl/src/lib.rs":implementation,
  },async(src,out)=>{
    const input=join(src,"rustc_driver/src/lib.rs"), provider=join(src,"rustc_driver_impl/src/lib.rs");
    expect(await translateTree(src,out)).toEqual({written:2,errors:[]});
    const result=await Bun.file(join(out,"rustc_driver/src/lib.ts")).text();
    expect(result).toContain('export * from "rustc_driver_impl::";');
    const paths=async()=> (await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const before=await paths();
    expect(before["rustc_driver_impl::*"]).toBeUndefined();
    expect(before["rustc_driver_impl::"]).toEqual(["./rustc_driver_impl/src/lib.ts"]);
    expect(before["rustc_driver::Compilation"]).toEqual(["./rustc_driver/src/lib.ts"]);
    await translateFile(provider,undefined,{source:src,dest:out});
    expect(await paths()).toEqual(before);
    const run=Bun.spawnSync([process.execPath,"-e",`
      import { Compilation } from "rustc_driver::Compilation";
      import { Compilation as Direct } from "rustc_driver_impl";
      let missing=false;
      try { Bun.resolveSync("rustc_driver_impl::Missing",process.cwd()); } catch { missing=true; }
      console.log(Compilation===Direct,Compilation.Continue,missing);
    `],{cwd:out});
    expect(run.stdout.toString().trim()).toBe("true 1 true");
    const m=moduleIndex(src,out);
    const ts=readFileSync(m.target(provider),"utf8");
    const render=(extra:string)=>translate(source,m.target(input),m.resolver(input,m.target(input),()=>ts+extra,true));
    expect(render("\nexport const PrivateHelper=1;")).not.toContain("export *");
    expect(render("\nexport type Helper = number;")).not.toContain("export *");
    expect(()=>translate(source,m.target(input),m.resolver(input,m.target(input),()=>undefined,true))).toThrow("依賴未翻譯");
  });
});

test("enum variant identity survives renaming, glob diamonds and conflicts",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`pub enum Level { Allow, Warn, Deny }
pub mod first { pub use crate::Level::Allow as Policy; }
pub mod same { pub use crate::first::Policy; }
pub mod other { pub use crate::Level::Deny as Policy; }
pub mod diamond { pub use crate::first::*; pub use crate::same::*; }
pub mod conflict { pub use crate::first::*; pub use crate::other::*; }
pub mod preferred { pub use crate::first::*; pub use crate::other::Policy; }
use first::Policy::Warn;
use first::Policy::*;`,
  },async(src,out)=>{
    const index=moduleIndex(src,out);
    const lookup=(path:string)=>index.resolvePath(join(src,"src/lib.rs"),["crate",...path.split("::")]);
    expect(lookup("diamond::Policy")?.variant).toBe("Allow");
    expect(()=>lookup("conflict::Policy")).toThrow("萬用匯入名稱衝突");
    expect(lookup("preferred::Policy")?.variant).toBe("Deny");
    expect(lookup("first::Policy::Warn")).toBeUndefined();
    const records=index.audit().records;
    expect(records.find(r=>r.path==="first::Policy::Warn")?.status).toBe("unresolved");
    expect(records.find(r=>r.path==="first::Policy::*")?.status).toBe("resolution-error");
  });
  const index=moduleIndex("compiler","output");
  for(const name of ["Allow","Expect","Warn","ForceWarn","Deny","Forbid"]) {
    const found=index.resolvePath("compiler/rustc_lint_defs/src/lib.rs",["crate",name]);
    expect([found?.name,found?.variant]).toEqual(["Level",name]);
  }
});

test("short imports with two renamed enums keep the whole-file similarity gate",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod left;
mod right;
use left::Direction::{self as Vertical, North, South};
use right::Direction::{self as Horizontal, East};
pub enum Direction { Clockwise, Counterclockwise, Undetermined }
pub fn north_value() -> Vertical { North }
pub fn south_value() -> Vertical { South }
pub fn east_value() -> Horizontal { East }
pub fn original_direction() -> Direction { Direction::Counterclockwise }`,
    "src/left.rs":"pub enum Direction { North = 10, South = 11, NorthWest, SouthWest }",
    "src/right.rs":"pub enum Direction { East = 20, West = 21, NorthEast, SouthEast }",
  },async(src,out)=>{
    const entry=join(out,"src/lib.ts");
    await expect(translateTree(src,out)).rejects.toThrow("低於 60%");
    expect(await Bun.file(entry).exists()).toBe(false);
  });
});

test("unrelated enum variant imports do not shadow a same-named local enum",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod left;
mod right;
use left::{direction_on_vertical_axis, Direction::{North, South}};
use right::{direction_on_horizontal_axis, Direction::East};
pub enum Direction { NorthEast, NorthWest, SouthEast, SouthWest }
pub fn direction_of_travel(up: bool, rightward: bool) -> Direction {
    let vertical = direction_on_vertical_axis(up);
    let horizontal = direction_on_horizontal_axis(rightward);
    if vertical == North {
        if horizontal == East { Direction::NorthEast } else { Direction::NorthWest }
    } else {
        if vertical == South && horizontal == East { Direction::SouthEast } else { Direction::SouthWest }
    }
}`,
    "src/left.rs":`pub enum Direction { North = 10, South = 11 }
pub fn direction_on_vertical_axis(up: bool) -> Direction {
    if up { Direction::North } else { Direction::South }
}`,
    "src/right.rs":`pub enum Direction { East = 20, West = 21 }
pub fn direction_on_horizontal_axis(rightward: bool) -> Direction {
    if rightward { Direction::East } else { Direction::West }
}`,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:3,errors:[]});
    const entry=join(out,"src/lib.ts");
    expect((await Bun.file(entry).text()).match(/Direction as \$enum\d+/g)).toHaveLength(2);
    const {direction_of_travel:travel}=await import(entry);
    expect([travel(true,true),travel(true,false),travel(false,true),travel(false,false)]).toEqual([0,1,2,3]);
  });
});

test("external compatibility uses resolved declarations, respects aliases and rejects unknown members",async()=>{
  await fixture({
    "library/Cargo.toml":library+'\n[dependencies]\nunicode-ident="1"\nunicode-properties="0.1"',
    "library/src/lib.rs":"pub use unicode_ident as identifiers; pub use unicode_properties as properties;",
    "client/Cargo.toml":client,
    "client/src/lib.rs":`#![deny(unstable_features)]
use renamed::{identifiers as chars, properties};
use properties::UnicodeEmoji;
use std::str::Chars as Scalars;
pub fn first(c: char) -> bool { chars::is_xid_start(c) }
pub struct Reader { pub chars: Scalars<'static> }`,
  },async(src,out)=>{
    const file=join(src,"client/src/lib.rs"),index=moduleIndex(src,out);
    const target=index.target(file), resolver=index.resolver(file,target,()=>undefined);
    const ts=translate(readFileSync(file,"utf8"),target,resolver);
    expect(ts).toContain("unicode_ident as chars");
    expect(ts).toContain("unicode_properties as properties");
    expect(ts).toContain("type Chars as Scalars");
    expect(ts).toContain("chars: Scalars");
    expect(ts).toContain("UnicodeEmoji");
    expect(ts.match(/^import /gm)).toHaveLength(1);
    await Bun.write(target,ts);
    const api=await import(target);
    expect(api.first("中")).toBe(true);
    expect(api.first("🙂")).toBe(false);
    expect(()=>translate("use renamed::properties::Unknown;",target,resolver)).toThrow("需要外部模組");
    expect(()=>translate("pub use std::str::Chars;",target,resolver)).toThrow("需要外部模組");
  });
});

test("an ordinary module named unicode_ident wins over implicit compatibility imports",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"mod unicode_ident; pub fn first(c: char) -> bool { unicode_ident::is_xid_start(c) }",
    "src/unicode_ident.rs":"pub fn is_xid_start(c: char) -> bool { false }",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),m=moduleIndex(src,out);
    const ts=translate(readFileSync(file,"utf8"),m.target(file),m.resolver(file,m.target(file),()=>"export function is_xid_start() {}"));
    expect(ts).toContain('import * as unicode_ident from "./unicode_ident"');
    expect(ts).not.toContain("src/compat");
  });
});

test("CPU-specific imports select the correct runtime enum on x64 and ARM64",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest+`
[target.'cfg(target_feature="sse2")'.dependencies]
cpu={path="../intel",package="intel"}
[target.'cfg(target_feature="neon")'.dependencies]
cpu={path="../arm",package="arm"}`,
    "demo/src/lib.rs":`use cpu::Architecture;
pub enum Selection { ExpectedArchitecture, OtherArchitecture, UnknownArchitecture }
pub fn classify_architecture(architecture: Architecture) -> Selection {
    if architecture == Architecture::X86 {
        Selection::ExpectedArchitecture
    } else {
        Selection::OtherArchitecture
    }
}`,
    "intel/Cargo.toml":manifest.replace("demo","intel"),
    "arm/Cargo.toml":manifest.replace("demo","arm"),
    "intel/src/lib.rs":"pub enum Architecture { X86, Arm, OtherArchitecture, UnknownArchitecture }",
    "arm/src/lib.rs":"pub enum Architecture { Arm, X86, OtherArchitecture, UnknownArchitecture }",
  },async(src,out)=>{
    for (const arch of ["x64","arm64",undefined]) {
      const dest=join(out,arch ?? "native");
      const x64=(arch ?? process.arch)==="x64";
      expect(await translateTree(src,dest,arch)).toEqual({written:3,errors:[]});
      const config=await Bun.file(join(dest,"tsconfig.json")).json();
      expect(config.compilerOptions.paths[x64 ? "intel::Architecture" : "arm::Architecture"]).toEqual([x64 ? "./intel/src/lib.ts" : "./arm/src/lib.ts"]);
      const client=await import(join(dest,"demo/src/lib.ts"));
      expect(client.classify_architecture(0)).toBe(x64 ? 0 : 1);
    }
  });
});

test("CPU-specific dev and build dependencies are scoped to the right targets",async()=>{
  await fixture({
    "app/Cargo.toml":manifest+["x86_64","aarch64"].map(arch=>`
[target.'cfg(target_arch="${arch}")'.dev-dependencies]
helper={path="../${arch}",package="${arch}"}
[target.'cfg(target_arch="${arch}")'.build-dependencies]
generator={path="../${arch}",package="${arch}"}`).join(""),
    "app/src/lib.rs":"",
    "app/build.rs":'#[cfg(target_arch="x86_64")] use generator::Intel; #[cfg(target_arch="aarch64")] use generator::Arm;',
    "app/tests/check.rs":'#[cfg(target_arch="x86_64")] use helper::Intel; #[cfg(target_arch="aarch64")] use helper::Arm;',
    "x86_64/Cargo.toml":manifest.replace("demo","x86_64"),
    "aarch64/Cargo.toml":manifest.replace("demo","aarch64"),
    "x86_64/src/lib.rs":"pub struct Intel;",
    "aarch64/src/lib.rs":"pub struct Arm;",
  },async(src)=>{
    for (const arch of ["x64","arm64"]) {
      const audit=await auditTargets(src,{arch,tests:true});
      expect(audit.records.map(r=>r.status)).toEqual(["resolved","resolved"]);
    }
  });
});

test("optional imports require activation, weak forwarding waits and cache defaults stay isolated",async()=>{
  await fixture({
    "Cargo.toml":manifest+`
[dependencies]
my-lib={package="support",version="1",optional=true,default-features=false}
other="2"
[features]
weak=["my-lib?/extra"]
load=["dep:my-lib"]
strong=["my-lib/extra"]`,
    "src/lib.rs":'extern crate my_lib as alias; #[cfg(feature="my-lib")] pub struct Leaked;',
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\n[features]\ndefault=[]\nextra=[]',
    "../support/src/lib.rs":'pub struct Base; #[cfg(feature="default")] pub struct Default; #[cfg(feature="extra")] pub struct Extra;',
    "../unused/Cargo.toml":'[package]\nname="unused"\nversion="1.0.0"\n[dependencies]\nsupport="1"',
    "../unused/src/lib.rs":"",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    for (const features of [[],["weak"],["load"],["weak","load"],["load","weak"],["strong"]]) {
      const index=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../support"),join(src,"../unused")],
        undefined,undefined,undefined,{features:features.map(f=>"demo:"+f)});
      const enabled=features.includes("load") || features.includes("strong");
      const extra=enabled && (features.includes("weak") || features.includes("strong"));
      for (const name of ["alias","my_lib"]) {
        expect(index.resolvePath(file,[name,"Base"])?.kind).toBe(enabled ? "struct" : undefined);
        expect(index.resolvePath(file,[name,"Extra"])?.kind).toBe(extra ? "struct" : undefined);
        expect(index.resolvePath(file,[name,"Default"])).toBeUndefined();
      }
      expect(index.resolvePath(file,["crate","Leaked"])).toBeUndefined();
    }
  });
});

test("exact Linux target triples distinguish x64 and ARM64 with gnu and musl",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest+["x86_64","aarch64"].flatMap(arch=>["gnu","musl"].map(env=>
      `\n[target.${arch}-unknown-linux-${env}.dependencies]\n${arch}_${env}="1"`)).join(""),
    "demo/src/lib.rs":"",
  },async(src,out)=>{
    for (const arch of ["x86_64","aarch64"]) for (const env of ["gnu","musl"]) {
      const flags=new Set(["target_arch="+arch,"target_os=linux","target_env="+env]);
      expect(targetTriple(flags)).toBe(arch+"-unknown-linux-"+env);
      const index=moduleIndex(src,out,flags);
      for (const name of ["x86_64_gnu","x86_64_musl","aarch64_gnu","aarch64_musl"]) {
        expect(index.resolvePath(join(src,"demo/src/lib.rs"),[name])?.kind).toBe(name===arch+"_"+env ? "external" : undefined);
      }
    }
    expect(hostCfg()).toEqual(hostCfg(process.arch));
  });
});

test("optional imports expose implicit features and forward dependency defaults",async()=>{
  await fixture({
    "Cargo.toml":manifest+`
[dependencies]
helper-lib={package="support",version="1",optional=true}
[features]
load=["helper-lib/extra"]`,
    "src/lib.rs":'#[cfg(feature="helper-lib")] pub struct Enabled;',
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\n[features]\ndefault=[]\nextra=[]',
    "../support/src/lib.rs":'#[cfg(feature="default")] pub struct Default; #[cfg(feature="extra")] pub struct Extra;',
  },async(src,out)=>{
    for (const feature of ["","helper-lib","load"]) {
      const index=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../support")],
        undefined,undefined,undefined,{features:feature ? ["demo:"+feature] : []});
      const file=join(src,"src/lib.rs");
      expect(index.resolvePath(file,["crate","Enabled"])?.kind).toBe(feature ? "struct" : undefined);
      expect(index.resolvePath(file,["helper_lib","Default"])?.kind).toBe(feature ? "struct" : undefined);
      expect(index.resolvePath(file,["helper_lib","Extra"])?.kind).toBe(feature==="load" ? "struct" : undefined);
    }
  });
});

test("lexer payload types cross crate boundaries and public reexports alongside numeric tags",async()=>{
  const lexer=readFileSync("compiler/rustc_lexer/src/lib.rs","utf8");
  const literal=lexer.slice(lexer.indexOf("pub enum LiteralKind {"),lexer.indexOf("\n}",lexer.indexOf("pub enum Base {"))+2);
  const token=lexer.slice(lexer.indexOf("pub struct Token {"),lexer.indexOf("/// Enum representing the literal"));
  await fixture({
    "literal/Cargo.toml":manifest.replace("demo","literal"),
    "literal/src/lib.rs":literal,
    "token/Cargo.toml":manifest.replace("demo","token")+'\n[dependencies]\nliteral={path="../literal"}',
    "token/src/lib.rs":"pub use literal::LiteralKind;\n"+token,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:2,errors:[]});
    const file=join(out,"token/src/lib.ts");
    const ts=readFileSync(file,"utf8");
    expect(ts).toContain('import { LiteralKind, type LiteralKindValue } from "literal::LiteralKind"');
    expect(ts).toContain("export { type LiteralKindValue, LiteralKind }");
    expect(ts).toContain("kind: LiteralKindValue,");
    const api=await import(file);
    const kind={tag:api.LiteralKind.Str,terminated:true};
    const t=api.Token.new({tag:api.TokenKind.Literal,kind,suffix_start:6},6);
    expect(t.kind.kind).toEqual({tag:4,terminated:true});
    const cfg=join(out,"tsconfig.json");
    const paths=async()=>(await Bun.file(cfg).json()).compilerOptions.paths;
    expect(readFileSync(join(out,(await paths())["@rc2ts/compat"][0]),"utf8")).toEqual(readFileSync("src/compat.ts","utf8"));
    // The last incremental user owns the compatibility path.
    for (const name of ["token","literal"]) {
      const source=join(src,name,"src/lib.rs");
      await Bun.write(source,"pub enum Architecture { Arm, X86, OtherArchitecture, UnknownArchitecture }");
      await translateFile(source,join(out,name,"src/lib.ts"),{source:src,dest:out});
      expect(Boolean((await paths())["@rc2ts/compat"])).toBe(name==="token");
    }
  });
});

test("lexer payload aliases resolve through a facade and short matches still stop at the gate",async()=>{
  const lexer=readFileSync("compiler/rustc_lexer/src/lib.rs","utf8");
  const parser=`use token::LiteralKind as Literal;
pub fn is_terminated_string_literal(value: Literal) -> bool {
    match value {
        Literal::Str { terminated } => terminated,
        Literal::ByteStr { terminated } => terminated,
        Literal::CStr { terminated } => terminated,
        _ => false,
    }
}`;
  await fixture({
    "literal/Cargo.toml":manifest.replace("demo","literal"),
    "literal/src/lib.rs":lexer.slice(lexer.indexOf("pub enum LiteralKind {"),lexer.indexOf("\n}",lexer.indexOf("pub enum Base {"))+2),
    "token/Cargo.toml":manifest.replace("demo","token")+'\n[dependencies]\nliteral={path="../literal"}',
    "token/src/lib.rs":"pub use literal::LiteralKind;\n"+lexer.slice(lexer.indexOf("pub struct Token {"),lexer.indexOf("/// Enum representing the literal")),
    "parser/Cargo.toml":manifest+'\n[dependencies]\ntoken={path="../token"}',
    "parser/src/lib.rs":parser,
  },async(src,out)=>{
    const file=join(src,"parser/src/lib.rs");
    const index=moduleIndex(src,out),target=index.target(file);
    const ts=translate(parser,target,index.resolver(file,target,()=>"",true));
    expect(ts).toContain("type LiteralKindValue as LiteralValue");
    expect(ts).toContain("value: LiteralValue");
    expect(ts).toContain("switch (value.tag)");
    await expect(translateTree(src,out)).rejects.toThrow("parser/src/lib.rs 相似度");
    expect(await Bun.file(target).exists()).toBe(false);
  });
});

test("managed compatibility paths load Unicode and emoji functions at runtime",async()=>{
  const source=`use unicode_ident;
use unicode_properties::UnicodeEmoji;
pub fn is_identifier_start(character: char) -> bool { unicode_ident::is_xid_start(character) }
pub fn is_identifier_continue(character: char) -> bool { unicode_ident::is_xid_continue(character) }
pub fn is_emoji_character(character: char) -> bool { UnicodeEmoji::is_emoji_char(character) }`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nunicode-ident="1"\nunicode-properties="0.1"',
    "src/lib.rs":source,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:1,errors:[]});
    const file=join(out,"src/lib.ts");
    expect(readFileSync(file,"utf8")).toContain('from "@rc2ts/compat"');
    const api=await import(file);
    expect(api.is_identifier_start("中")).toBe(true);
    expect(api.is_identifier_continue("7")).toBe(true);
    expect(api.is_identifier_start("🙂")).toBe(false);
    expect(api.is_emoji_character("🙂")).toBe(true);
    await Bun.write(join(out,"tsconfig.json"),'{"compilerOptions":{"strict":true}}');
    const index=moduleIndex(src,out);
    const entry=join(src,"src/lib.rs");
    const ts=translate(source,file,index.resolver(entry,file,()=>undefined,true));
    expect(ts).not.toContain("@rc2ts/compat");
    expect(ts).toContain("src/compat");
  });
});

test("same-module enum aliases retain both the type and value under a public name",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`pub use self::Architecture as TargetArchitecture;
pub enum Architecture { X86, Arm, UnknownArchitecture }
pub fn select_architecture(architecture: TargetArchitecture) -> TargetArchitecture {
    if architecture == TargetArchitecture::X86 {
        TargetArchitecture::X86
    } else {
        TargetArchitecture::Arm
    }
}`,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:1,errors:[]});
    const file=join(out,"src/lib.ts");
    expect(readFileSync(file,"utf8")).toContain("export import TargetArchitecture = Architecture;");
    const api=await import(file);
    expect(api.TargetArchitecture).toBe(api.Architecture);
    expect(api.select_architecture(api.Architecture.UnknownArchitecture)).toBe(api.Architecture.Arm);
  });
});

test("grouped Token constructors keep type and runtime bindings through two aliases",async()=>{
  const ast=readFileSync("compiler/rustc_ast/src/token.rs","utf8");
  const start=ast.indexOf("pub struct Token {"),impl=ast.indexOf("impl Token {");
  expect(start).toBeGreaterThan(0);
  expect(impl).toBeGreaterThan(start);
  const decl=ast.slice(start,ast.indexOf("\n}",start)+2);
  const ctor=ast.slice(impl,ast.indexOf("\n    }",impl)+6)+"\n}";
  await fixture({
    "token/Cargo.toml":manifest.replace("demo","token"),
    "token/src/lib.rs":`${decl}
pub enum TokenKind { Question, Exclamation, Semicolon, EndOfFile }
pub struct Span { pub start: u32, pub end: u32 }
${ctor}`,
    "api/Cargo.toml":manifest.replace("demo","api")+'\n[dependencies]\ntoken={path="../token"}',
    "api/src/lib.rs":`pub use token::{Token as ParserToken, TokenKind, Span};
pub fn new_parser_token(kind: TokenKind, span: Span) -> ParserToken {
    ParserToken::new(kind, span)
}`,
    "parser/Cargo.toml":manifest+'\n[dependencies]\napi={path="../api"}',
    "parser/src/lib.rs":`use api::{ParserToken as Token, TokenKind, Span};
pub fn token_for_question_mark(span: Span) -> Token {
    Token::new(TokenKind::Question, span)
}
pub fn token_for_semicolon(span: Span) -> Token {
    Token::new(TokenKind::Semicolon, span)
}`,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:3,errors:[]});
    const client=join(out,"parser/src/lib.ts");
    expect(readFileSync(client,"utf8")).toContain('import { ParserToken as Token, TokenKind, type Span } from "api";');
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths.api).toEqual(["./api/src/lib.ts"]);
    expect(paths["api::ParserToken"]).toEqual(paths.api);
    const api=await import(join(out,"api/src/lib.ts"));
    const parser=await import(client);
    const span={start:2,end:6};
    expect(parser.token_for_semicolon(span)).toEqual({kind:api.TokenKind.Semicolon,span});
    expect(parser.token_for_question_mark(span).span).toBe(span);
    expect(api.new_parser_token(api.TokenKind.Exclamation,span)).toEqual(api.ParserToken.new(1,span));
  });
});

test("grouped runtime reexports retain constructors without creating local bindings",async()=>{
  await fixture({
    "model/Cargo.toml":manifest.replace("demo","model"),
    "model/src/lib.rs":`pub enum Architecture { X86, Arm, OtherArchitecture }
pub struct ArchitectureSelection { pub selected: Architecture, pub fallback: Architecture }
impl ArchitectureSelection {
    pub fn new(selected: Architecture, fallback: Architecture) -> Self {
        Self { selected, fallback }
    }
}`,
    "api/Cargo.toml":manifest.replace("demo","api")+'\n[dependencies]\nmodel={path="../model"}',
    "api/src/lib.rs":"pub use model::{ArchitectureSelection as TargetArchitectureSelection, Architecture};",
    "app/Cargo.toml":manifest+'\n[dependencies]\napi={path="../api"}',
    "app/src/lib.rs":`use api::{TargetArchitectureSelection, Architecture};
pub fn select_target_architecture(selected: Architecture, fallback: Architecture) -> TargetArchitectureSelection {
    TargetArchitectureSelection::new(selected, fallback)
}`,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:3,errors:[]});
    expect(readFileSync(join(out,"api/src/lib.ts"),"utf8")).toContain('export { ArchitectureSelection as TargetArchitectureSelection, Architecture } from "model";');
    const app=await import(join(out,"app/src/lib.ts"));
    expect(app.select_target_architecture(0,1)).toEqual({selected:0,fallback:1});
  });
});

test("upstream grouped enum reexport still stops when its whole file is below 60%",async()=>{
  const ast=readFileSync("compiler/rustc_ast/src/ast.rs","utf8");
  const ir=readFileSync("compiler/rustc_ast_ir/src/lib.rs","utf8");
  const line=ast.split("\n").find(x=>x.startsWith("pub use rustc_ast_ir::{FloatTy,"))!;
  const defs=line.split("{")[1].split("}")[0].split(", ").map(name=>{
    const start=ir.indexOf("pub enum "+name+" {");
    expect(start).toBeGreaterThan(0);
    return ir.slice(start,ir.indexOf("\n}",start)+2);
  }).join("\n");
  await fixture({
    "ir/Cargo.toml":manifest.replace("demo","rustc_ast_ir"),
    "ir/src/lib.rs":defs,
    "ast/Cargo.toml":manifest+'\n[dependencies]\nrustc_ast_ir={path="../ir"}',
    "ast/src/lib.rs":line,
  },async(src,out)=>{
    const file=join(src,"ast/src/lib.rs"),index=moduleIndex(src,out);
    const target=index.target(file);
    expect(translate(line,target,index.resolver(file,target,()=>"",true))).toContain('export { FloatTy, IntTy, Movability, Mutability, Pinnedness, UintTy } from "rustc_ast_ir"');
    await expect(translateTree(src,out)).rejects.toThrow("ast/src/lib.rs 相似度");
    expect(await Bun.file(target).exists()).toBe(false);
  });
});

test("rustc_parse grouped self imports resolve Token and Lit in signatures and expressions",async()=>{
  const ast=readFileSync("compiler/rustc_ast/src/token.rs","utf8");
  const diagnostics=readFileSync("compiler/rustc_parse/src/parser/diagnostics.rs","utf8")
    .split("\n").find(x=>x.startsWith("use rustc_ast::token::{self,"));
  expect(diagnostics).toBeDefined();
  function declaration(name:string) {
    const start=ast.indexOf("pub struct "+name+" {");
    const method=ast.indexOf("impl "+name+" {");
    expect(start).toBeGreaterThan(0);
    expect(method).toBeGreaterThan(start);
    return [ast.slice(start,ast.indexOf("\n}",start)+2),ast.slice(method,ast.indexOf("\n    }",method)+6)+"\n}"];
  }
  const [decl,impl]=declaration("Token");
  const lit=declaration("Lit").join("\n");
  const consumer=manifest+'\n[dependencies]\nrustc_ast={path="../ast"}';
  await fixture({
    "ast/Cargo.toml":manifest.replace("demo","rustc_ast"),
    "parser/Cargo.toml":consumer.replace("demo","parser"),
    "implicit/Cargo.toml":consumer,
    "ast/src/token.rs":`${decl}
pub enum TokenKind { Question, Exclamation, Semicolon, EndOfFile }
pub struct Span { pub start: u32, pub end: u32 }
${impl}
pub enum LitKind { Integer, Float, Character, ByteString }
pub struct Symbol { pub index: u32 }
${lit}`,
    "ast/src/lib.rs":`pub mod token;
pub fn make_parser_token(kind: token::TokenKind, span: token::Span) -> token::Token {
    token::Token::new(kind, span)
}`,
    "parser/src/lib.rs":`${diagnostics}
pub fn question_mark_token(span: token::Span) -> token::Token {
    Token::new(TokenKind::Question, span)
}
pub fn integer_literal(symbol: token::Symbol, suffix: Option<token::Symbol>) -> token::Lit {
    Lit::new(LitKind::Integer, symbol, suffix)
}
pub fn token_with_span(value: token::Token, span: token::Span) -> Token {
    token::Token::new(value.kind, span)
}`,
    "implicit/src/lib.rs":`pub fn end_of_file_token(span: rustc_ast::token::Span) -> rustc_ast::token::Token {
    rustc_ast::make_parser_token(rustc_ast::token::TokenKind::EndOfFile, span)
}`,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:4,errors:[]});
    const parser=join(out,"parser/src/lib.ts");
    const ts=readFileSync(parser,"utf8");
    expect(ts).toContain('import * as token from "rustc_ast::token";');
    expect(ts).toContain('import { Lit, LitKind, Token, TokenKind } from "rustc_ast::token";');
    expect(ts).toContain("suffix: Option<token.Symbol>");
    expect(ts).toContain("return token.Token.new(value.kind, span);");
    const generated=readFileSync(join(out,"ast/src/token.ts"),"utf8");
    expect(generated.match(/static new\(/g)).toHaveLength(2);
    const api=await import(parser);
    const implicit=await import(join(out,"implicit/src/lib.ts"));
    const {token}=await import(join(out,"ast/src/lib.ts"));
    const span={start:1,end:5},symbol={index:42};
    const eof=implicit.end_of_file_token(span);
    expect(eof.kind).toBe(token.TokenKind.EndOfFile);
    expect(api.question_mark_token(span)).toEqual({kind:token.TokenKind.Question,span});
    expect(api.integer_literal(symbol,null)).toEqual({kind:token.LitKind.Integer,symbol,suffix:null});
    expect(api.token_with_span(eof,span).span).toBe(span);
  });
});

test("qualified paths check privacy, type namespaces, leading :: and module renames",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub enum Direction { North, South }
pub(crate) enum Hidden { Other }
pub fn north() -> Direction { Direction::North }`,
    "app/Cargo.toml":client,
    "app/src/lib.rs":"use renamed as geometry;",
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out),target=index.target(file);
    const parse=(code:string)=>translate("use renamed as geometry; "+code,target,index.resolver(file,target,()=>"",true));
    const ts=parse("pub fn convert(value: geometry::Direction) -> ::renamed::Direction { geometry::north() }");
    expect(ts).toContain('import * as geometry from "library";');
    expect(ts).toContain('import * as $extern_renamed from "library";');
    expect(ts).toContain("value: geometry.Direction");
    expect(ts).toContain("): $extern_renamed.Direction");
    expect(()=>parse("pub fn hidden() -> geometry::Hidden { geometry::Hidden::Other }")).toThrow("項目不可見");
    expect(()=>parse("pub fn wrong() -> geometry::north { geometry::north() }")).toThrow("路徑不是型別");
    expect(()=>parse("pub fn unknown() -> geometry::Missing { geometry::north() }")).toThrow("無法解析路徑");
    expect(()=>parse("pub fn unknown() -> geometry::Direction { geometry::Direction::Missing }")).toThrow("無法解析路徑");
  });
});

test("qualified enum payloads use the exported value type and preserve match paths",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub enum Literal { Text { closed: bool }, Byte { closed: bool } }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":`use renamed as lex;
pub fn closed(value: lex::Literal) -> bool {
    match value {
        lex::Literal::Text { closed } => closed,
        _ => false,
    }
}`,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out),target=index.target(file);
    const ts=translate(readFileSync(file,"utf8"),target,index.resolver(file,target,()=>"",true));
    expect(ts).toContain("value: lex.LiteralValue");
    expect(ts).toContain("case lex.Literal.Text:");
    expect(ts).toContain("switch (value.tag)");
  });
});

test("qualified crate and super paths reach private siblings without reexporting them",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod internal;
pub mod client;
pub enum Architecture { X86, Arm, OtherArchitecture, UnknownArchitecture }`,
    "src/internal.rs":"pub enum Classification { SupportedArchitecture, UnsupportedArchitecture, UnknownArchitecture }",
    "src/client.rs":`pub fn classify_architecture(architecture: super::Architecture) -> crate::internal::Classification {
    if architecture == super::Architecture::X86 {
        crate::internal::Classification::SupportedArchitecture
    } else {
        crate::internal::Classification::UnsupportedArchitecture
    }
}`,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:3,errors:[]});
    const ts=readFileSync(join(out,"src/client.ts"),"utf8");
    const root=await import(join(out,"src/lib.ts"));
    expect(root.internal).toBeUndefined();
    expect(root.client.classify_architecture(root.Architecture.X86)).toBe(0);
    expect(root.client.classify_architecture(root.Architecture.Arm)).toBe(1);
    expect(ts).toContain('import * as $crate$internal from "./internal";');
    expect(ts).toContain('import * as $super from "./lib";');
    expect(ts).toContain("architecture: $super.Architecture");
    expect(ts).toContain("return $crate$internal.Classification.SupportedArchitecture");
    expect(ts.match(/from "\.\/internal"/g)).toHaveLength(1);
  });
});

test("complete compiler providers export sigpipe constants and solver language items",async()=>{
  const read=(name:string)=>readFileSync("compiler/"+name+".rs","utf8");
  const sigpipe=read("rustc_session/src/config/sigpipe");
  const lang=read("rustc_type_ir/src/lang_items");
  await fixture({
    "session/Cargo.toml":manifest.replace("demo","rustc_session")+'\n[lib]\npath="src/config/sigpipe.rs"',
    "session/src/config/sigpipe.rs":sigpipe,
    "solver/Cargo.toml":manifest.replace("demo","rustc_type_ir")+'\n[lib]\npath="src/lang_items.rs"',
    "solver/src/lang_items.rs":lang,
  },async(src,out)=>{
    expect(await translateTree(src,out)).toEqual({written:2,errors:[]});
    const pipe=join(out,"session/src/config/sigpipe.ts");
    const items=join(out,"solver/src/lang_items.ts");
    expect(similarity(sigpipe,readFileSync(pipe,"utf8"))).toBeGreaterThanOrEqual(0.6);
    expect(similarity(lang,readFileSync(items,"utf8"))).toBeGreaterThanOrEqual(0.6);
    const flags=await import(pipe),solver=await import(items);
    expect([flags.DEFAULT,flags.INHERIT,flags.SIG_IGN,flags.SIG_DFL]).toEqual([0,1,2,3]);
    expect(solver.SolverProjectionLangItem.Metadata).toBe(10);
    expect(solver.SolverAdtLangItem.Poll).toBe(3);
    expect(solver.SolverTraitLangItem.AsyncFnOnce).toBe(3);
    expect(readFileSync(items,"utf8").match(/tidy-alphabetical-end/g)).toHaveLength(3);
  });
  expect(()=>translate("pub const BAD: u8 = 256;")).toThrow("超出型別範圍");
  expect(()=>translate("pub const BAD: usize = 9007199254740992;")).toThrow("超出型別範圍");
  expect(()=>translate("pub const BAD: u32 = 4294967296;")).toThrow("超出型別範圍");
});

test("verified derive imports create erased type declarations and expire with their consumers",async()=>{
  const source=readFileSync("compiler/rustc_structures/src/collapse_macro_debug_info.rs","utf8");
  const provider=["Decodable_NoContext","Encodable_NoContext","StableHash"]
    .map(name=>"declare!(["+name+"] => code::derive);").join("\n");
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true\n[dependencies]\nhelper="1"',
    "macros/src/lib.rs":"use helper::declare;\n"+provider,
    "types/Cargo.toml":manifest+'\n[dependencies]\nrustc_macros={path="../macros"}\n[features]\ndefault=["nightly"]\nnightly=[]',
    "types/src/lib.rs":source,
    "../helper.rs":`#[cfg(feature="derive")]
#[macro_export] macro_rules! declare {
 ([$name:ident] => $code:path) => { #[proc_macro_derive($name)] pub fn generated() {} };
}`,
  },async(src,out)=>{
    const file=join(src,"types/src/lib.rs");
    const target=join(out,"types/src/lib.ts");
    const decl=join(out,"macros/src/lib.derive.d.ts");
    const options=sourceOptions(["--macro-source=helper:derive="+join(src,"../helper.rs")]);
    await expect(translateFile(file,target,{source:src,dest:out})).rejects.toThrow("derive");
    const update=()=>translateFile(file,target,{source:src,dest:out},undefined,options);
    await update();
    const ts=readFileSync(target,"utf8");
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type { Decodable_NoContext, Encodable_NoContext, StableHash } from "@rc2ts/derive/rustc_macros";');
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    expect(readFileSync(decl,"utf8")).toContain('readonly derive: "rustc_macros::StableHash"');
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect((await paths())["@rc2ts/derive/rustc_macros"]).toEqual(["./macros/src/lib.derive.d.ts"]);
    const {CollapseMacroDebuginfo:mode}=await import(target);
    expect([mode.No,mode.Unspecified,mode.External,mode.Yes]).toEqual([0,1,2,3]);
    await Bun.write(file,source.replaceAll("StableHash","Rename").replace("Rename};","StableHash as Rename};"));
    await update();
    expect(readFileSync(target,"utf8")).toContain("StableHash as Rename");
    await Bun.write(file,source+"\npub fn misuse() -> u32 { StableHash() }");
    await expect(update()).rejects.toThrow("需要巨集展開");
    await Bun.write(file,"pub enum Architecture { Aarch64, X86, OtherArchitecture, UnknownArchitecture }");
    await update();
    expect((await paths())["@rc2ts/derive/rustc_macros"]).toBeUndefined();
    await translateTree(src,out,undefined,options);
    expect(await Bun.file(decl).exists()).toBe(false);
    expect(()=>sourceOptions(["--registry=/missing"])).toThrow("lockfile");
    expect(()=>sourceOptions(["--macro-source=bad"])).toThrow("macro-source");
  });
});

test("a verified public reexport can use a translated private file while the facade is incomplete",async()=>{
  const facade=`mod implementation;
pub use implementation::CollapseMacroDebuginfo;
pub enum MetadataEncoding { UncompressedMetadata, CompressedMetadata, UnsupportedMetadata }`;
  const provider=`pub enum CollapseMacroDebuginfo { No, Unspecified, External, Yes }`;
  const client=`use rustc_structures::CollapseMacroDebuginfo;
pub fn should_collapse_macro_debuginfo(mode: CollapseMacroDebuginfo) -> bool {
    if mode == CollapseMacroDebuginfo::Yes {
        true
    } else {
        false
    }
}`;
  await fixture({
    "types/Cargo.toml":manifest.replace("demo","rustc_structures"),
    "types/src/lib.rs":facade+"\npub trait NotImplemented {}",
    "types/src/implementation.rs":provider,
    "consumer/Cargo.toml":manifest+'\n[dependencies]\nrustc_structures={path="../types"}',
    "consumer/src/lib.rs":client,
  },async(src,out)=>{
    const result=await translateTree(src,out);
    expect(result.written).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("types/src/lib.rs");
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const spec="rustc_structures::CollapseMacroDebuginfo";
    expect((await paths())[spec]).toEqual(["./types/src/implementation.ts"]);
    expect((await paths())["rustc_structures::implementation"]).toBeUndefined();
    const file=join(out,"consumer/src/lib.ts");
    expect(readFileSync(file,"utf8")).toContain('from "rustc_structures::CollapseMacroDebuginfo"');
    const api=await import(file);
    expect(api.should_collapse_macro_debuginfo(3)).toBe(true);
    expect(api.should_collapse_macro_debuginfo(2)).toBe(false);
    const index=moduleIndex(src,out),entry=join(src,"consumer/src/lib.rs");
    expect(()=>index.resolvePath(entry,["rustc_structures","implementation","CollapseMacroDebuginfo"])).toThrow("項目不可見");
    const resolver=index.resolver(entry,file,p=>p.endsWith("implementation.rs") ? "export enum Unrelated {}" : undefined,true);
    expect(()=>translate(client,file,resolver)).toThrow("依賴未翻譯");
    const root=join(src,"types/src/lib.rs");
    await Bun.write(root,facade);
    await translateFile(root,undefined,{source:src,dest:out});
    expect((await paths())[spec]).toEqual(["./types/src/lib.ts"]);
    expect((await Bun.file(join(out,"tsconfig.json")).json()).rc2ts?.fallbackOwners).toBeUndefined();
  });
});

test("typed declarations preserve provider identity, type parameters and erasure",async()=>{
  const types=`use renamed::items::{Collection as Sequence, Key};
pub type History<T> = Sequence<Key, T>;
pub type SelectedHistory = History<Key>;
pub enum SelectionMode { PreviousSelection, CurrentSelection, UnavailableSelection }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items;",
    "library/src/items.rs":`pub struct Collection<I: Index, T> { pub entries: T, pub key: I }
pub struct Key(pub u32);
pub trait Index {}`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":types,
  },async(src,out)=>{
    const file=join(src,"client/src/lib.rs"),target=join(out,"client/src/lib.ts");
    const update=()=>translateFile(file,target,{source:src,dest:out});
    await update();
    const ts=readFileSync(target,"utf8");
    expect(ts).toContain('import type { Collection as Sequence, Key } from "type:library::items";');
    expect(ts).toContain("export type History<T> = Sequence<Key, T>;");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    const api=await import(target);
    expect(api.SelectionMode.CurrentSelection).toBe(1);
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const config=await paths();
    expect(config["library::items::Collection"]).toBeUndefined();
    const decl=join(out,config["type:library::items"][0]);
    expect(readFileSync(decl,"utf8")).toContain('export type Collection<I, T> = { readonly [$rustType]: readonly ["library::items::Collection", I, T] };');
    await Bun.write(file,types.replace("Sequence<Key, T>","Sequence<T>"));
    await expect(update()).rejects.toThrow("無法確認型別參數");
    await Bun.write(file,types+"\npub fn misuse() -> Key { Key::new(1) }");
    await expect(update()).rejects.toThrow("依賴未翻譯");
    expect(readFileSync(target,"utf8")).toBe(ts);
    await Bun.write(file,"pub enum SelectionMode { PreviousSelection, CurrentSelection, UnavailableSelection }");
    await update();
    expect((await paths())["type:library::items"]).toBeUndefined();
    await translateTree(src,out);
    expect(await Bun.file(decl).exists()).toBe(false);
  });
});

test("type-only fallback rejects unsupported parameters, hidden items and functions",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Borrowed<'a> { pub name: &'a str }
pub struct Fixed<const N: usize> {}
pub struct Defaulted<T = u8> {}
pub(crate) struct Hidden;
pub fn compute() -> u32 { 1 }`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":"",
  },async(src,out)=>{
    const file=join(src,"client/src/lib.rs"),index=moduleIndex(src,out),dest=index.target(file);
    const type=(name:string)=>translate(`use renamed::${name}; pub type Imported = ${name};`,dest,index.resolver(file,dest,()=>undefined,true));
    for (const name of ["Borrowed","Fixed","Defaulted"]) expect(()=>type(name)).toThrow("無法確認型別參數");
    expect(()=>type("Hidden")).toThrow("項目不可見");
    expect(()=>type("compute")).toThrow("匯入項目不是型別");
    expect(()=>type("Missing")).toThrow("尚未解析匯入");
    expect(()=>translate("pub type Custom = Undeclared;")).toThrow("無法解析型別");
  });
});

test("grouped and single type imports share identities across incremental rebuilds",async()=>{
  const grouped=`use renamed::items::{Identifier, Mapping as Lookup};
pub type ExternalMapping<T> = Lookup<Identifier, T>;
pub type IdentifierTable = ExternalMapping<Identifier>;
pub enum LookupResult { MissingIdentifier, FailedLookup, SuccessfullyResolved }`;
  const singles=`use renamed::items::Identifier;
use renamed::items::Mapping;
pub type CurrentLookup<T> = Mapping<Identifier, T>;
pub type CurrentTable = CurrentLookup<Identifier>;
pub enum LookupState { MissingIdentifier, FailedLookup, SuccessfullyResolved }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items;",
    "library/src/items.rs":`pub struct Identifier(pub u32);
pub struct Mapping<K, V> { pub key: K, pub value: V }
struct Hidden;
pub struct Borrowed<'a>(&'a str);
pub fn helper() {}`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":"pub mod grouped; pub mod singles;",
    "client/src/grouped.rs":grouped,
    "client/src/singles.rs":singles,
  },async(src,out)=>{
    const build=(name:string)=>translateFile(join(src,"client/src/"+name+".rs"),undefined,{source:src,dest:out});
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    await build("singles");
    const single=readFileSync(join(out,"client/src/singles.ts"),"utf8");
    expect(single).toContain('import type { Mapping } from "type:library::items::Mapping";');
    const decl=join(out,(await paths())["type:library::items::Identifier"][0]);
    const before=readFileSync(decl,"utf8");
    expect(before).not.toMatch(/Hidden|helper/);
    expect(before).toContain('export type Borrowed<$L0 = unknown> = { readonly [$rustType]: readonly ["library::items::Borrowed", $L0] };');
    expect(before).not.toContain("str;");
    await build("grouped");
    const ts=readFileSync(join(out,"client/src/grouped.ts"),"utf8");
    expect(ts).toContain('import type { Identifier, Mapping as Lookup } from "type:library::items";');
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    const config=await paths();
    expect(config["type:library::items"]).toEqual(config["type:library::items::Identifier"]);
    expect(config["type:library::items"]).toEqual(config["type:library::items::Mapping"]);
    expect(readFileSync(decl,"utf8")).toBe(before);
    await Bun.write(join(src,"client/src/singles.rs"),"pub enum LookupState { MissingIdentifier, FailedLookup, SuccessfullyResolved }");
    await build("singles");
    expect((await paths())["type:library::items::Mapping"]).toBeUndefined();
    expect((await paths())["type:library::items"]).toEqual(config["type:library::items"]);
    expect(readFileSync(decl,"utf8")).toBe(before);
  });
});

test("a cold lookup finds macro_export in a later sibling on both architectures",()=>{
  for (const arch of ["x64","arm64"]) {
    const index=moduleIndex("compiler","output",hostCfg(arch));
    const file="compiler/rustc_attr_parsing/src/attributes/prelude.rs";
    const item=index.resolvePath(file,["crate","unstable"]);
    expect(item?.kind).toBe("macro");
    expect(item?.file).toEndWith("rustc_attr_parsing/src/stability.rs");
  }
});

test("upstream DefId and macro-generated DefIdMap share one erased import",()=>{
  const file="compiler/rustc_attr_ir/src/diagnostic_items.rs";
  const tokens=rustTokens(readFileSync(file,"utf8"));
  const parsed:Directives={uses:[],modules:[]};
  for (let i=0;tokens[i]==="use";) i=readDirective(tokens,i,parsed);
  const uses=parsed.uses.filter(u=>u.path[1]==="def_id");
  expect(uses.map(u=>u.local)).toEqual(["DefId","DefIdMap"]);
  const typeUses=new Map([["DefId",new Set([0])],["DefIdMap",new Set([1])]]);
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex("compiler","output",hostCfg(arch));
    const emit=index.resolver(file,index.target(file),()=>undefined,true);
    expect(emit({uses,modules:[],typeUses},[])).toEqual([
      'import type { DefId, DefIdMap } from "type:rustc_span::def_id";',
    ]);
  }
});

test("block globs can supply later and earlier enum imports across lexical scopes",async()=>{
  const rs=`pub mod palette;
pub fn shade(first: bool) -> u32 {
    use Shade::*;
    use crate::palette::*;
    if first { Light } else { Dark }
}
pub fn nested(first: bool) -> u32 {
    use crate::palette::*;
    if first { use Shade::Dark as Selected; Selected } else { Shade::Light }
}`;
  const palette="pub enum Shade { Light, Dark }";
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs,"src/palette.rs":palette},async(src,out)=>{
    const index=moduleIndex(src,out);
    const file=join(src,"src/lib.rs"),child=join(src,"src/palette.rs");
    expect(index.audit().records.map(r=>r.status)).toEqual(["resolved","resolved","resolved","resolved"]);
    const dep=translate(palette,index.target(child));
    const ts=translate(rs,index.target(file),index.resolver(file,index.target(file),p=>p===child?dep:undefined));
    const transpiler=new Bun.Transpiler({loader:"ts"});
    const url=(ts:string)=>"data:text/javascript;base64,"+Buffer.from(transpiler.transformSync(ts)).toString("base64");
    const api=await import(url(ts.replaceAll("./palette",url(dep))));
    expect([api.shade(true),api.shade(false),api.nested(true),api.nested(false)]).toEqual([0,1,1,0]);
  });
});

test("block globs reject ambiguous, hidden and non-enum sources without leaking to siblings",async()=>{
  await fixture({"Cargo.toml":manifest,"src/lib.rs":`
mod left { pub enum Shade { Light } enum Hidden { Secret } pub struct Plain; }
mod right { pub enum Shade { Dark } }
fn a() { use crate::left::*; use crate::right::*; use Shade::*; }
fn b() { use crate::left::*; use crate::right::*; use crate::left::Shade; use Shade::*; }
fn c() { use crate::left::*; use Hidden::*; use Plain::*; }
fn d() { use Shade::*; }
fn e() { use crate::left::*; { use crate::right::*; use Shade::Dark; } }
`},async(src,out)=>{
    const records=moduleIndex(src,out).audit().records;
    const results=(path:string)=>records.filter(r=>r.path===path).map(r=>r.status);
    expect(results("Shade::*")).toEqual(["resolution-error","resolved","unresolved"]);
    expect(records.find(r=>r.path==="Shade::*")?.detail).toContain("衝突");
    expect(results("Hidden::*")).toEqual(["unresolved"]);
    expect(results("Plain::*")).toEqual(["resolution-error"]);
    expect(results("Shade::Dark")).toEqual(["resolved"]);
  });
});

test("glob prefixes and grouped self choose the module over a same-named function through aliases",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod parse;
pub fn parse() {}
pub mod facade { pub use crate::parse as parser; }`,
    "library/src/parse.rs":"pub enum Kind { First, Second }",
    "client/Cargo.toml":client,
    "client/src/lib.rs":`use renamed::parse::*;
use renamed::parse::{self as reader};
use renamed::facade::parser as p;
use p::*;
fn read() { use renamed::parse as local; use local::*; use Kind::First; }
fn read_again() { use reader::*; }
`,
  },async(src,out)=>{
    const index=moduleIndex(src,out);
    const file=join(src,"client/src/lib.rs");
    expect(index.resolvePath(file,["renamed","parse"])?.kind).toBe("fn");
    expect(index.resolvePath(file,["renamed","parse","Kind"])?.kind).toBe("enum");
    expect(index.resolvePath(file,["renamed","parse"])?.kind).toBe("fn");
    const records=index.audit().records;
    for (const path of ["renamed::parse::*","p::*","local::*","reader::*","Kind::First"]) {
      const r=records.find(r=>r.path===path);
      expect(r?.status).toBe("resolved");
      expect(r?.detail).toBe("library/src/parse.rs");
    }
    expect(records.find(r=>r.path==="renamed::parse")?.detail).toBe("library/src/parse.rs");
  });
});

test("terminal self selects a module with or without braces and keeps its type namespace",async()=>{
  const rs=`pub mod api { pub mod inner { pub enum Kind { A } } pub fn inner() {} }
    pub mod child {
      use self as here;
      use {self as also_here};
      use self::self as again;
      use super::self as parent;
      use crate::self as root;
      use crate::api::inner::self;
      use crate::api::{inner::self as renamed};
      pub struct Local;
    }`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs},async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/lib.rs");
    expect(index.audit().records.map(r=>r.status)).toEqual(Array(7).fill("resolved"));
    for (const local of ["here","also_here","again","parent","root","inner","renamed"]) {
      const offset=local==="inner" ? rs.indexOf("inner::self;")+7 : rs.indexOf("as "+local)+3;
      const item=index.resolveImportAt(file,offset);
      expect(item?.local).toBe(local);
      expect(item?.kind).toBe("mod");
      expect(item?.name).toBe(["parent","root"].includes(local) ? "demo" :
        ["inner","renamed"].includes(local) ? "inner" : "child");
    }
  });
});

test("absolute self aliases select the crate root only in edition 2015",async()=>{
  const rs="mod child { use ::self as root; use ::{self as other}; }";
  for (const edition of ["2015","2018","2024"]) {
    await fixture({"Cargo.toml":manifest.replace("2024",edition),"src/lib.rs":rs},async(src,out)=>{
      const index=moduleIndex(src,out),records=index.audit().records;
      expect(records.map(r=>r.path)).toEqual(["::self","::self"]);
      expect(records.map(r=>r.status)).toEqual(Array(2).fill(edition==="2015" ? "resolved" : "resolution-error"));
      if (edition==="2015") {
        expect(index.resolveImportAt(join(src,"src/lib.rs"),rs.indexOf("root"))?.name).toBe("demo");
      } else expect(records.every(r=>r.detail.includes("extern prelude"))).toBeTrue();
    });
  }
});

test("empty use groups check type prefixes privately without introducing a name",async()=>{
  const rs=`mod api { pub mod visible {} mod hidden {} pub fn call() {} }
    mod internal {}
    use {};
    use ::{};
    pub use internal::{};
    use api::{visible::{}, missing::{}, call::{}, hidden::{}};
    fn f() { use crate::api::visible::{}; use crate::absent::{}; }`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs},async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/lib.rs");
    expect(index.audit().records.map(r=>[r.path,r.status])).toEqual([
      ["internal","resolved"],["api::visible","resolved"],["api::missing","unresolved"],
      ["api::call","unresolved"],["api::hidden","resolution-error"],
      ["crate::api::visible","resolved"],["crate::absent","unresolved"]
    ]);
    expect(index.resolvePath(file,["visible"])).toBeUndefined();
    expect(index.resolvePathAt(file,rs.indexOf("visible::"))?.kind).toBe("mod");
    expect(index.resolveImportAt(file,rs.indexOf("visible::"))).toBeUndefined();
  });
});

test("empty trait groups behave like private anonymous self imports",async()=>{
  const rs=`mod api {
      pub struct Item;
      pub trait Build { fn make() -> Self; }
      impl Build for Item { fn make() -> Self { Item } }
    }
    mod bridge {
      pub use crate::api::Build::{};
      use crate::api::Item;
      fn f() { let a = Item::make; }
    }
    use bridge::*;
    use api::Item;
    fn f() { let b = Item::make; }`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs},async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/lib.rs");
    expect(index.resolvePathAt(file,rs.indexOf("Item::make"))?.file).toBe(file);
    expect(index.resolvePathAt(file,rs.lastIndexOf("Item::make"))).toBeUndefined();
  });
});

test("grouped self only imports the type namespace (rust issue 38293)",async()=>{
  const rs=`mod foo { pub fn f() {} }
use foo::f::{self};
mod bar { pub fn baz() {} pub mod baz {} }
use bar::baz::{self};`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs},async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/lib.rs");
    expect(index.audit().records.map(r=>r.status)).toEqual(["unresolved","resolved"]);
    expect(index.resolvePath(file,["f"])).toBeUndefined();
    expect(index.resolvePath(file,["baz"])?.kind).toBe("mod");
    expect(index.resolvePath(file,["bar","baz"])?.kind).toBe("fn");
  });
});

test("external enums preserve defining names, explicit values and cfg through public aliases",async()=>{
  const consumer=`use comparisons::Condition as Relation;
pub fn compare_signed(is_equal: bool) -> Relation {
    if is_equal { Relation::Equal } else { Relation::NotEqual }
}
pub fn compare_ordered(is_less: bool) -> Relation {
    if is_less { Relation::LessThan } else { Relation::GreaterThan }
}`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\ncomparisons={package="conditions",version="1"}',
    "src/lib.rs":consumer,
    "../conditions/Cargo.toml":'[package]\nname="conditions"\nversion="1.0.0"\nedition="2024"',
    "../conditions/src/lib.rs":`mod internal {
      pub enum Predicate {
        Equal = -2, NotEqual,
        #[cfg(target_arch="x86_64")] NativeVector = 20,
        #[cfg_attr(target_arch="x86_64",cfg(any()))] NeonVector = 10,
        LessThan, GreaterThan
      }
      impl Predicate { pub fn all() {} }
    }
    pub use internal::Predicate as Condition;`,
  },async(src,out)=>{
    const options=sourceOptions(["--crate-source="+join(src,"../conditions")]);
    const file=join(src,"src/lib.rs");
    for (const arch of ["arm64","x64"]) {
      const dst=join(out,arch);
      expect(await translateTree(src,dst,arch,options)).toEqual({written:1,errors:[]});
      const path="dep:conditions-1.0.0::Condition";
      const ts=readFileSync(join(dst,"src/lib.ts"),"utf8");
      expect(ts).toContain('import { Predicate as Relation } from "'+path+'";');
      const config=await Bun.file(join(dst,"tsconfig.json")).json();
      const provider=join(dst,config.compilerOptions.paths[path][0]);
      const decl=readFileSync(provider,"utf8");
      const roots={source:relative(process.cwd(),src),dest:relative(process.cwd(),dst)};
      await translateFile(relative(process.cwd(),file),undefined,roots,arch,options);
      expect(readFileSync(join(dst,"src/lib.ts"),"utf8")).toBe(ts);
      expect(readFileSync(provider,"utf8")).toBe(decl);
      expect(await Bun.file(join(dst,"tsconfig.json")).json()).toEqual(config);
      expect(decl).toContain(arch==="arm64" ? "NeonVector = 10" : "NativeVector = 20");
      expect(decl).not.toContain(arch==="arm64" ? "NativeVector" : "NeonVector");
      const api=await import(join(dst,"src/lib.ts"));
      const base=arch==="arm64" ? 11 : 21;
      expect([api.compare_signed(true),api.compare_signed(false),api.compare_ordered(true),api.compare_ordered(false)])
        .toEqual([-2,-1,base,base+1]);
      const m=moduleIndex(src,dst,hostCfg(arch),undefined,undefined,options.crateSources);
      expect(m.resolvePath(file,["comparisons","Condition",arch==="arm64" ? "NativeVector" : "NeonVector"])).toBeUndefined();
      expect(()=>translate(consumer.replace("Relation::Equal","Relation::all()"),m.target(file),m.resolver(file,m.target(file),()=>undefined,true))).toThrow("外部列舉尚未實作");
    }
    await Bun.write(file,"pub enum Independent { Ready, Waiting, Unavailable }");
    expect((await translateTree(src,join(out,"arm64"),"arm64",options)).written).toBe(1);
    expect(await Bun.file(join(out,"arm64/@deps/conditions-1.0.0/internal/Predicate.ts")).exists()).toBe(false);
  });
});

test("external enums reject payloads, unsafe discriminants and unknown expressions",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nconstants="1"',
    "src/lib.rs":"use constants::Code;",
    "../constants/Cargo.toml":'[package]\nname="constants"\nversion="1.0.0"\nedition="2024"',
    "../constants/src/lib.rs":"pub enum Code { Success, Failure }",
  },async(src,out)=>{
    const options=sourceOptions(["--crate-source="+join(src,"../constants")]);
    for(const member of ["Tuple(u32)","Record { field: u32 }","Overflow = 9007199254740991, Next","Unknown = FIRST","Duplicate = 0"]) {
      await Bun.write(join(src,"../constants/src/lib.rs"),"pub enum Code { Success, "+member+" }");
      const result=await translateTree(src,out,undefined,options);
      expect(result.written).toBe(0);
      expect(result.errors[0]).toContain("外部列舉");
      expect(await Bun.file(join(out,"@deps/constants-1.0.0/Code.ts")).exists()).toBe(false);
    }
  });
});

test("upstream bin_op_to_intcc resolves two enum globs and nested signedness matches",async()=>{
  const file="compiler/rustc_codegen_cranelift/src/num.rs";
  const source=readFileSync(file,"utf8");
  const fn=source.slice(source.indexOf("fn bin_op_to_intcc"),source.indexOf("fn codegen_three_way_compare"));
  const decl=(path:string,name:string)=>{
    const text=readFileSync(path,"utf8"),start=text.indexOf("pub enum "+name+" {");
    return translate(text.slice(start,text.indexOf("\n}",start)+2));
  };
  // This test does not need a local registry. Vary the discriminants to
  // catch translations that bake in the upstream enum's ordinal values.
  const cc=`pub enum IntCC {
    Equal = 30, NotEqual, SignedLessThan, SignedGreaterThanOrEqual,
    SignedGreaterThan, SignedLessThanOrEqual, UnsignedLessThan,
    UnsignedGreaterThanOrEqual, UnsignedGreaterThan, UnsignedLessThanOrEqual
  }`;
  await fixture({
    "Cargo.toml":'[package]\nname="cranelift-codegen"\nversion="0.138.0"\nedition="2024"',
    "src/lib.rs":"pub mod ir { pub mod condcodes { "+cc+" } }",
  },async(pkg,out)=>{
    const index=moduleIndex("compiler",out,hostCfg(),undefined,undefined,[pkg]);
    const resolver=index.resolver(file,index.target(file),()=>undefined,true);
    const ts=translateItems(fn,"compat",resolver);
    expect(similarity(fn,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("const B = BinOp;");
    expect(ts).toContain("const I = IntCC;");
    expect(ts).not.toContain("const Add =");
    expect(ts).toContain("default: unreachable();");
    const entry=decl("compiler/rustc_middle/src/mir/syntax.rs","BinOp")+
      decl("compiler/rustc_abi/src/lib.rs","Signedness")+translate(cc)+ts+"\nexport { bin_op_to_intcc };";
    const js=new Bun.Transpiler({loader:"ts"}).transformSync(entry.replace("@rc2ts/compat",join(import.meta.dir,"../src/compat.ts")));
    const api=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
    const ops=["Eq","Ne","Lt","Le","Ge","Gt"];
    expect(ops.flatMap(op=>["Unsigned","Signed"].map(sign=>
      api.bin_op_to_intcc(api.BinOp[op],api.Signedness[sign])))).toEqual([30,30,31,31,36,32,39,35,37,33,38,34]);
    expect(()=>api.bin_op_to_intcc(api.BinOp.Add,api.Signedness.Signed)).toThrow("unreachable");
    // Exercise the actual prelude chain separately from the body similarity test.
    const input=join(process.cwd(),file),target=index.target(input);
    const fragment=translateItems("use crate::prelude::*;\n"+fn,"compat",
      index.resolver(input,target,()=>undefined,true));
    expect(fragment).toContain('import { BinOp, Signedness, IntCC, unreachable } from "rustc_codegen_cranelift/prelude";');
    expect(similarity("use crate::prelude::*;\n"+fn,fragment)).toBeGreaterThanOrEqual(0.6);
    expect(fragment).not.toContain("@rc2ts/compat");
    await index.writePaths(new Map([[input,fragment]]));
    await Bun.write(target,fragment+"\nexport {BinOp,Signedness,bin_op_to_intcc};");
    const linked=await import(target);
    expect(ops.flatMap(op=>["Unsigned","Signed"].map(sign=>
      linked.bin_op_to_intcc(linked.BinOp[op],linked.Signedness[sign])))).toEqual([30,30,31,31,36,32,39,35,37,33,38,34]);
    expect(()=>linked.bin_op_to_intcc(linked.BinOp.Add,linked.Signedness.Signed)).toThrow("unreachable");
  });
});

test("unit matches validate variant identities across renamed imports",async()=>{
  const rs=`pub mod palette;
use crate::palette::Shade as Color;
use crate::palette::Shade::Dark as Night;
pub fn classify(value: Color) -> u32 {
    match value { Night => 1, Color::Light => 2 }
}`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs,
    "src/palette.rs":"pub enum Shade { Dark, Light } pub enum Other { Dark, Light }"},async(src,out)=>{
    const file=join(src,"src/lib.rs");
    const render=async(text:string)=>{
      await Bun.write(file,text);
      const index=moduleIndex(src,out);
      return translate(text,index.target(file),index.resolver(file,index.target(file),()=> "export enum Shade { Dark, Light }"));
    };
    expect(await render(rs)).toContain("case Night: return 1;");
    await expect(render(rs.replace("Shade::Dark","Other::Dark"))).rejects.toThrow("不屬於");
    await expect(render(rs.replace("Color::Light","Color::Dark"))).rejects.toThrow("重複");
    await expect(render(rs.replace(", Color::Light => 2",""))).rejects.toThrow("缺少變體 Light");
  });
});

test("compact enum glob aliases avoid collisions and retain block scope",async()=>{
  const rs=`pub enum Mode { First, Second }
pub enum Message { Ready, Unavailable }
pub fn select(mode: Mode, M: bool) -> Message {
    use Mode::*;
    use Message::*;
    match mode { First => Ready, Second => Unavailable }
}
pub fn same_name(Ready: bool) -> bool { Ready }`;
  const ts=translate(rs);
  expect(ts).toContain("const $M = Mode;");
  expect(ts).toContain("const $$M = Message;");
  expect(ts).toContain("case $M.First: return $$M.Ready;");
  expect(ts).toContain("return Ready;");
  expect(()=>translate(rs.replace("Ready, Unavailable","First, Unavailable"))).toThrow("衝突");
});

test("external module constants support string matches, grouped aliases and incremental consumers",async()=>{
  const short=`use object::elf as codes;
pub fn architecture_for_processor(processor: &str) -> u32 {
    match processor {
        "avrone" => codes::FIRST_ARCHITECTURE,
        "avrtwo" => codes::SECOND_ARCHITECTURE,
        "中文👩‍💻" => codes::FIRST_ARCHITECTURE,
        _ => 0,
    }
}`;
  const moduleUse=readFileSync("compiler/rustc_target/src/spec/base/avr.rs","utf8");
  const entries=[...moduleUse.matchAll(/"([^"]+)" => elf::(\w+),/g)];
  const names=[...new Set(entries.map(m=>m[2]))];
  const changed=moduleUse.replaceAll("EF_AVR_ARCH_AVR1","EF_AVR_ARCH_AVR2");
  const groupedNames=names.slice(1).map(n=>n===names[1] ? n+" as SECOND" : n);
  const namedUse=changed.replace("use object::elf;","use object::elf::{"+groupedNames.join(", ")+"};")
    .replaceAll("=> elf::","=> ").replaceAll("=> EF_AVR_ARCH_AVR2,","=> SECOND,");
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nobject="0.39"',
    "src/lib.rs":"pub mod by_name; pub mod numbered;",
    "src/by_name.rs":short,
    "src/numbered.rs":namedUse,
    "../object/Cargo.toml":'[package]\nname="object"\nversion="0.39.1"\nedition="2024"',
    "../object/src/lib.rs":`pub mod elf {
        pub const FIRST_ARCHITECTURE: u32 = 10;
        pub const SECOND_ARCHITECTURE: u32 = 20;
        ${names.map((name,i)=>"pub const "+name+": u32 = "+(i+1)+";").join("\n")}
        pub const EXPRESSION: u32 = 1 + 2;
        pub const OVERFLOW: u8 = 300;
        const PRIVATE: u32 = 0;
    }`,
  },async(src,out)=>{
    const options=sourceOptions(["--crate-source="+join(src,"../object")]);
    const update=(name:string)=>translateFile(join(src,"src/"+name+".rs"),undefined,{source:src,dest:out},"arm64",options);
    await expect(update("by_name")).rejects.toThrow("低於 60%");
    expect(await Bun.file(join(out,"src/by_name.ts")).exists()).toBe(false);
    await Bun.write(join(src,"src/by_name.rs"),moduleUse);
    await update("by_name");
    await update("numbered");
    const loadConfig=()=>Bun.file(join(out,"tsconfig.json")).json();
    const config=await loadConfig();
    const [a]=config.rc2ts.dependencyUsers["./src/by_name.ts"];
    const [b]=config.rc2ts.dependencyUsers["./src/numbered.ts"];
    expect(a).not.toBe(b);
    const moduleA=readFileSync(join(out,config.compilerOptions.paths[a][0]),"utf8");
    expect(moduleA).not.toMatch(/FIRST_ARCHITECTURE|EXPRESSION|PRIVATE|OVERFLOW/);
    const byName=await import(join(out,"src/by_name.ts"));
    const grouped=await import(join(out,"src/numbered.ts"));
    expect(entries.length).toBe(380);
    for (const [,cpu,key] of entries) {
      const n=names.indexOf(key)+1;
      expect(byName.ef_avr_arch(cpu)).toBe(n);
      expect(grouped.ef_avr_arch(cpu)).toBe(n===1 ? 2 : n);
    }
    expect(byName.ef_avr_arch("中文👩‍💻")).toBe(0);
    for (const [name,error] of [["EXPRESSION","尚未實作"],["OVERFLOW","尚未實作"],["PRIVATE","不可見"]]) {
      await Bun.write(join(src,"src/by_name.rs"),moduleUse.replace(names[0],name));
      await expect(update("by_name")).rejects.toThrow(error);
    }
    expect(await loadConfig()).toEqual(config);
    await Bun.write(join(src,"src/by_name.rs"),changed);
    await update("by_name");
    const after=await loadConfig();
    expect(after.compilerOptions.paths[a]).toBeUndefined();
    expect(after.rc2ts.dependencyUsers["./src/by_name.ts"]).toEqual([b]);
    expect(after.compilerOptions.paths[b]).toEqual(config.compilerOptions.paths[b]);
  });
},30000);

test("string matches require a final wildcard and distinct literal keys",()=>{
  const input='pub fn lookup(s: &str) -> u32 { match s { "id" => 1, "name" => 2, _ => 0 } }';
  expect(()=>translate(input.replace('"name"','"id"'))).toThrow("重複");
  expect(()=>translate(input.replace(", _ => 0",""))).toThrow("萬用分支");
  expect(()=>translate(input.replace('"id"','_'))).toThrow("最後");
});

test("public ancestors verify deep reexports and glob visibility before any consumer is translated",async()=>{
  const named="mod hidden; pub use hidden::inner::architecture_code; pub trait Pending {}";
  const provider=`pub fn architecture_code(is_signed: bool) -> bool { is_signed }
pub fn other_operation(is_enabled: bool) -> bool { is_enabled }
pub(crate) fn restricted_operation(is_private: bool) -> bool { is_private }`;
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"pub mod api; pub use api::*; pub trait Incomplete {}",
    "src/api/mod.rs":named,
    "src/api/hidden/mod.rs":"pub(crate) mod inner; pub trait StillMissing {}",
    "src/api/hidden/inner.rs":provider,
  },async(src,out)=>{
    const file=join(src,"src/api/hidden/inner.rs");
    const target=join(out,"src/api/hidden/inner.ts");
    const update=()=>translateFile(file,undefined,{source:src,dest:out});
    const config=()=>Bun.file(join(out,"tsconfig.json")).json();
    await update();
    const path=["./src/api/hidden/inner.ts"];
    const first=await config();
    expect(first.compilerOptions.paths["demo::api::architecture_code"]).toEqual(path);
    expect(first.compilerOptions.paths["demo::architecture_code"]).toEqual(path);
    expect(first.compilerOptions.paths["demo::api::hidden::inner"]).toBeUndefined();
    expect(first.compilerOptions.paths["demo::api::other_operation"]).toBeUndefined();
    expect(first.rc2ts.fallbackOwners["demo::api::architecture_code"]).toBe("./src/api/mod.ts");
    const ts=readFileSync(target,"utf8");
    const api=join(src,"src/api/mod.rs");
    await Bun.write(api,named.replace("inner::architecture_code","inner::*"));
    await update();
    const expanded=await config();
    expect(expanded.compilerOptions.paths["demo::api::other_operation"]).toEqual(path);
    expect(expanded.compilerOptions.paths["demo::other_operation"]).toEqual(path);
    expect(expanded.compilerOptions.paths["demo::restricted_operation"]).toBeUndefined();
    expect(expanded.compilerOptions.paths["demo::api::restricted_operation"]).toBeUndefined();
    const index=moduleIndex(src,out);
    await index.writePaths(new Map([[file,"export type architecture_code = boolean;"]]),true);
    expect((await config()).compilerOptions.paths["demo::api::architecture_code"]).toBeUndefined();
    await Bun.write(api,named.replace("inner::architecture_code","inner::other_operation"));
    await update();
    const changed=await config();
    expect(changed.compilerOptions.paths["demo::architecture_code"]).toBeUndefined();
    expect(changed.compilerOptions.paths["demo::other_operation"]).toEqual(path);
    expect(readFileSync(target,"utf8")).toBe(ts);
  });
});

test("expanded compiler enums preserve numeric variants and string constructors",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/metadata.rs");
  const source=readFileSync(file,"utf8");
  const group=source.match(/use rustc_target::spec::\{[^}]+\};/)![0];
  const input=group.replace("Target, ","").replace(", ef_avr_arch","")+
    ' pub fn choose_operating_system() -> Os { Os::Other("外部🧑‍💻") }';
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-enums-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const translateProbe=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=translateProbe(input);
      expect(ts).toContain("Variant<typeof Os>");
      expect(ts).toContain('Os.Other("外部🧑‍💻")');
      await index.writePaths(new Map([[file,ts]]));
      const check=join(out,"check.ts");
      await Bun.write(check,ts+'\nexport { Os, CfgAbi, LlvmAbi, RelocModel };');
      const api=await import(check);
      expect(api.choose_operating_system()).toEqual({tag:54,v:"外部🧑‍💻"});
      expect([api.Os.Hermit,api.CfgAbi.AbiV2,api.LlvmAbi.Ilp32,api.RelocModel.Static,
        api.CfgAbi.Other("cfg").tag,api.LlvmAbi.Other("llvm").tag]).toEqual([12,1,0,0,21,17]);
      expect(()=>translateProbe(input.replace("Os::Other","Os::from_str"))).toThrow();
      expect(await Bun.file(join(out,"rustc_target/src/spec/mod.ts")).exists()).toBe(false);
      await moduleIndex("compiler",out,hostCfg(arch)).writePaths(new Map([[file,"export type Replacement = boolean;"]]),true);
      const config=await Bun.file(join(out,"tsconfig.json")).json();
      expect(config.compilerOptions.paths["enum:rustc_target::spec::Os"]).toBeUndefined();
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},30000);

test("borrowed imported Target exposes only verified public string fields",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/metadata.rs");
  const fn=readFileSync(file,"utf8").match(/fn macho_is_arm64e[^}]+}/)![0];
  // Isolate the type import and expose the private function to the test.
  const input="use rustc_target::spec::Target;\npub "+fn;
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-borrow-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(input);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
      await index.writePaths(new Map([[file,ts]]));
      const decl=readFileSync(join(out,"rustc_target/src/spec/mod.types.d.ts"),"utf8");
      expect(decl).toContain("readonly llvm_target: string;");
      await Bun.write(target,ts);
      const {macho_is_arm64e}=await import(target);
      expect(["arm64e-apple","x86_64","外部🧑‍💻"].map(llvm_target=>macho_is_arm64e({llvm_target}))).toEqual([true,false,false]);
      expect(()=>render(input.replace("llvm_target","missing"))).toThrow("無法確認公開欄位");
      expect(()=>render(input.replace("&Target","&mut Target"))).toThrow();
      expect(()=>render(input.replace('target.llvm_target.starts_with("arm64e")','Target()'))).toThrow("依賴未翻譯");
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},30000);

test("entry sigpipe resolves qualified unit patterns and the same-named imported module",async()=>{
  const file=join(process.cwd(),"compiler/rustc_passes/src/entry.rs");
  const sig=join(process.cwd(),"compiler/rustc_session/src/config/sigpipe.rs");
  const original=readFileSync(file,"utf8").match(/fn sigpipe[^]+?\n}/)![0];
  // Isolate the original match from the unimplemented TyCtxt object graph.
  const input="use rustc_session::config::sigpipe;\npub "+original
    .replace("tcx: TyCtxt<'_>","on_broken_pipe: rustc_target::spec::OnBrokenPipe")
    .replace("tcx.sess.opts.unstable_opts.","");
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-sigpipe-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const body=translate(readFileSync(sig,"utf8"),index.target(sig));
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,p=>p===sig?body:undefined,true));
      const ts=render(input);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import * as $sigpipe from "rustc_session::config::sigpipe";');
      expect(ts).toContain('import * as rustc_target__spec from "rustc_target/spec";');
      await index.writePaths(new Map([[file,ts],[sig,body]]));
      await Bun.write(target,ts);
      await Bun.write(index.target(sig),body);
      const {sigpipe}=await import(target);
      expect([0,1,2,3].map(sigpipe)).toEqual([0,3,2,1]);
      expect(()=>render(input.replace("OnBrokenPipe::Default","RelocModel::Static"))).toThrow("match 變體不屬於");
      expect(()=>render(input.replace("OnBrokenPipe::Default","OnBrokenPipe::Other"))).toThrow("match 變體不屬於");
      const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
      await moduleIndex("compiler",out,hostCfg(arch)).writePaths(new Map([[sig,body]]),true);
      expect((await paths())["rustc_target/spec"]).toEqual(["./rustc_target/src/spec/mod.enums.ts"]);
      await moduleIndex("compiler",out,hostCfg(arch)).writePaths(new Map([[file,"export type Other = number;"]]),true);
      expect((await paths())["rustc_target/spec"]).toBeUndefined();
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},90000);

test("macro enum reexports keep variant identity across aliases and globs",async()=>{
  const rs="use renamed::PublicMode as Mode; use renamed::PublicMode::*; pub fn selected() -> Mode { Enabled }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod inner; pub use inner::Operation as PublicMode;",
    "library/src/inner.rs":'macro_rules! declare { ($id:ident) => { pub enum $id { #[default] Enabled, Disabled, Automatic } } } declare!(Operation);',
    "app/Cargo.toml":client,
    "app/src/lib.rs":rs,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const target=index.target(file);
    const render=(text:string)=>translate(text,target,index.resolver(file,target,()=>undefined,true));
    const ts=render(rs);
    expect(ts).toContain('import { Operation as Mode } from "enum:library::inner::Operation";');
    expect(ts).toContain("Mode.Enabled");
    expect(()=>render(rs.replace("PublicMode as","inner::Operation as"))).toThrow("不可見");
  });
});

test("driver block imports the actual default and sibling SplitDebuginfo variants once",()=>{
  const file=join(process.cwd(),"compiler/rustc_driver_impl/src/lib.rs");
  const input=readFileSync(file,"utf8").match(/use rustc_target::spec::SplitDebuginfo::[^;]+;/)![0];
  const d:Directives={modules:[],uses:[]};
  readDirective(rustTokens(input),0,d);
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex("compiler","output",hostCfg(arch));
    const block:string[]=[],hoisted:string[]=[];
    const emit=index.resolver(file,index.target(file),()=>undefined,true);
    expect(emit(d,[],[],block,hoisted)).toEqual([]);
    expect(hoisted).toEqual(['import * as $use0 from "enum:rustc_target::spec::SplitDebuginfo";']);
    expect(block).toEqual(["Off","Packed","Unpacked"].map(id=>"const "+id+" = $use0.SplitDebuginfo."+id+";"));
  }
});

test("complete method_autoderef facade forwards only selected types to probe",async()=>{
  const src=join(process.cwd(),"compiler");
  const facade=join(src,"rustc_trait_selection/src/traits/query/method_autoderef.rs");
  const probe=join(src,"rustc_hir_typeck/src/method/probe.rs");
  const rs=readFileSync(facade,"utf8");
  const group=readFileSync(probe,"utf8").match(/use rustc_trait_selection::traits::query::method_autoderef::\{[^}]+\};/)![0];
  const selected=["CandidateStep","MethodAutoderefBadTy","MethodAutoderefStepsResult"];
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-projection-"));
    try {
      const index=moduleIndex(src,out,hostCfg(arch));
      const dest=index.target(facade);
      await translateFile(facade,dest,{source:src,dest:out},arch);
      const ts=readFileSync(dest,"utf8");
      const spec="type:rustc_middle::traits::query";
      const key=spec+"::{"+selected.join(",")+"}";
      expect(ts).toContain('export type * from "'+key+'";');
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      const config=await Bun.file(join(out,"tsconfig.json")).json();
      const paths=config.compilerOptions.paths;
      const declaration=(name:string)=>readFileSync(join(out,paths[name][0]),"utf8");
      expect(declaration(key)).toContain('export type { '+selected.join(", ")+' } from "'+spec+'";');
      expect(declaration(key)).not.toContain("DropckConstraint");
      expect(declaration(spec)).toContain("readonly steps: readonly CandidateStep[];");
      expect(declaration(spec)).toContain("readonly opt_bad_ty: MethodAutoderefBadTy | null;");
      expect(declaration(spec)).toContain("readonly autoderefs: number;");
      const scan=new Bun.Transpiler({loader:"ts"}).scan(ts);
      expect(scan.imports).toEqual([]);
      expect(scan.exports).toEqual([]);
      const client=group+`
pub fn reachable_via_deref(step: &CandidateStep<'_>) -> bool { step.reachable_via_deref }
pub fn reached_raw_pointer(bad: &MethodAutoderefBadTy<'_>) -> bool { bad.reached_raw_pointer }
pub fn reached_recursion_limit(result: &MethodAutoderefStepsResult<'_>) -> bool { result.reached_recursion_limit }
`;
      const target=index.target(probe);
      const render=(text:string,provider=ts)=>translate(text,target,index.resolver(probe,target,p=>p===facade?provider:undefined,true));
      const result=render(client);
      const path="rustc_trait_selection/traits/query/method_autoderef";
      expect(paths[path]).toEqual(paths[path.replaceAll("/","::")]);
      expect(result).toContain('import type { '+selected.join(", ")+' } from "'+path+'";');
      expect(similarity(client,result)).toBeGreaterThanOrEqual(0.6);
      expect(new Bun.Transpiler({loader:"ts"}).scan(result).imports).toEqual([]);
      await Bun.write(target,result);
      const api=await import(target);
      expect(api.reachable_via_deref({reachable_via_deref:true})).toBe(true);
      expect(api.reached_raw_pointer({reached_raw_pointer:false})).toBe(false);
      expect(api.reached_recursion_limit({reached_recursion_limit:true})).toBe(true);
      expect(()=>render(client.replace("step.reachable_via_deref","CandidateStep()"))).toThrow("只有型別");
      expect(()=>render(client.replace("step.reachable_via_deref","step.unavailable"))).toThrow("無法確認公開欄位");
      expect(()=>render(client,ts.replace("CandidateStep,","Other as CandidateStep,"))).toThrow("型別轉送與來源不符");
      expect(()=>render(client,ts.replace("rustc_middle","wrong"))).toThrow("型別轉送與來源不符");
      expect(()=>render(client,ts.replace("CandidateStep,",""))).toThrow("型別轉送與來源不符");
      const steps=render(client+"pub fn steps(result: &MethodAutoderefStepsResult<'_>) -> &[CandidateStep<'_>] { result.steps }");
      expect(steps).toContain("): readonly CandidateStep[] {");
      expect(()=>render(client+"pub fn steps(result: &MethodAutoderefStepsResult<'_>) -> &mut [CandidateStep<'_>] { result.steps }")).toThrow();
      expect(index.resolvePath(probe,["rustc_trait_selection","traits","query","method_autoderef","DropckConstraint"])).toBeUndefined();
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},120000);

test("type projections preserve aliases, reject value constructors and retire stale groups",async()=>{
  const input="pub use renamed::items::{CandidateStep as SelectedStep, MethodAutoderefStepsResult};";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items;",
    "library/src/items.rs":`pub struct CandidateStep<'a> { pub number: usize, hidden: bool }
pub struct MethodAutoderefStepsResult<'a> { pub steps: &'a [CandidateStep<'a>] }
pub struct AlternativeStepsResult<'a> { pub steps: &'a [CandidateStep<'a>] }
pub struct Tuple(pub usize);
pub struct Unit;
pub(crate) struct Hidden { pub name: bool }
pub fn compute() -> bool { true }`,
    "app/Cargo.toml":client,
    "app/src/lib.rs":input,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const dest=join(out,"app/src/lib.ts");
    const update=()=>translateFile(file,dest,{source:src,dest:out});
    await update();
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const initial=await paths();
    const old="type:library::items::{CandidateStep as SelectedStep,MethodAutoderefStepsResult}";
    expect(initial[old]).toBeDefined();
    expect(readFileSync(join(out,initial["type:library::items"][0]),"utf8")).not.toContain("hidden:");
    const index=moduleIndex(src,out);
    const render=(name:string)=>translate(input.replace("MethodAutoderefStepsResult",name),dest,index.resolver(file,dest,()=>undefined,true));
    for (const name of ["Unit","Tuple","Hidden","compute","MethodAutoderefStepsResult as SelectedStep"])
      expect(()=>render(name)).toThrow();
    await Bun.write(file,input.replace("MethodAutoderefStepsResult","AlternativeStepsResult"));
    await update();
    const next=await paths();
    expect(next[old]).toBeUndefined();
    expect(next[old.replace("MethodAutoderefStepsResult","AlternativeStepsResult")]).toBeDefined();
    expect(next["demo::SelectedStep"]).toBeDefined();
    expect(next["demo::MethodAutoderefStepsResult"]).toBeUndefined();
  });
});

test("external generic structs preserve the compiler aliases and separate versions",async()=>{
  const input=readFileSync("compiler/rustc_type_ir/src/data_structures/mod.rs","utf8")
    .split("\n").filter(line=>line.includes("use rustc_hash::") || line.startsWith("pub type ")).join("\n");
  const consumer=(name:string,version:string)=>`[package]
name="${name}"
edition="2024"
[dependencies]
indexmap="=${version}"
rustc-hash="2"`;
  const pkg=(name:string,v:string)=>`[package]\nname="${name}"\nversion="${v}"\nedition="2021"`;
  const files:Record<string,string>={
    "current/Cargo.toml":consumer("current","2.14.2"),
    "current/src/lib.rs":input,
    "earlier/Cargo.toml":consumer("earlier","2.14.0"),
    "earlier/src/lib.rs":input,
    "../hash/Cargo.toml":pkg("rustc-hash","2.1.4"),
    "../hash/src/lib.rs":"pub struct FxBuildHasher; pub type FxHashMap<K,V> = HashMap<K,V,FxBuildHasher>; pub type FxHashSet<V> = HashSet<V,FxBuildHasher>;",
  };
  for (const v of ["2.14.0","2.14.2"]) {
    files["../"+v+"/Cargo.toml"]=pkg("indexmap",v);
    files["../"+v+"/src/lib.rs"]="mod map; pub use map::{Stored as IndexMap, IndexSet};";
    files["../"+v+"/src/map.rs"]="pub struct Stored<K,V,S=RandomState> { key: K, value: V, hash: S } pub struct IndexSet<V,S=RandomState> { value: V, hash: S }";
  }
  await fixture(files,async(src,out)=>{
    const roots=["2.14.0","2.14.2","hash"].map(name=>join(src,"..",name));
    const options=sourceOptions(roots.map(path=>"--crate-source="+path));
    const file=join(src,"current/src/lib.rs");
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      expect(await translateTree(src,dest,arch,options)).toEqual({written:2,errors:[]});
      const paths=async()=>(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const config=await paths();
      for (const [name,v] of [["earlier","2.14.0"],["current","2.14.2"]]) {
        const ts=readFileSync(join(dest,name,"src/lib.ts"),"utf8");
        expect(ts).toContain('import type * as indexmap from "indexmap-'+v+'";');
        expect(ts).toContain('import type { FxBuildHasher } from "rustc_hash";');
        expect(ts).toContain('export type { FxHashMap as HashMap, FxHashSet as HashSet } from "rustc_hash";');
        expect(ts).toContain("indexmap.IndexMap<K, V, FxBuildHasher>");
        expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
        expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
        const spec="type:indexmap-"+v+"::map::Stored";
        expect(readFileSync(join(dest,config["indexmap-"+v][0]),"utf8")).toContain('export type { Stored as IndexMap } from "'+spec+'";');
        expect(readFileSync(join(dest,config[spec][0]),"utf8")).toContain("export type Stored<K, V, S>");
      }
      const index=moduleIndex(src,dest,hostCfg(arch),new Map(),undefined,roots);
      const render=(text:string)=>translate(text,index.target(file),index.resolver(file,index.target(file),()=>undefined,true));
      expect(()=>render(input.replace("K, V, FxBuildHasher","K, V"))).toThrow("套件型別參數");
      expect(()=>render(input.replace("indexmap::IndexMap","indexmap::map::Stored"))).toThrow("不可見");
      expect(()=>render(input.replace("indexmap::IndexMap","indexmap::Missing"))).toThrow("無法解析路徑");
      expect(()=>render(input+"\npub fn create() -> FxBuildHasher { FxBuildHasher() }")).toThrow();
      expect(()=>render(input+"\npub fn bad() -> bool { indexmap::IndexSet::new() }")).toThrow();
      expect(()=>render(input+"\npub fn bad() -> bool { HashMap() }")).toThrow();
      const update=()=>translateFile(file,undefined,{source:src,dest},arch,options);
      await update();
      expect(await paths()).toEqual(config);
      await Bun.write(file,"pub enum Replacement { FirstVariant, SecondVariant, FinalVariant }");
      await update();
      const next=await paths();
      expect(next["indexmap-2.14.2"]).toBeUndefined();
      expect(next["indexmap-2.14.0"]).toEqual(config["indexmap-2.14.0"]);
      expect(next.rustc_hash).toEqual(config.rustc_hash);
      await Bun.write(file,input);
    }
  });
});

test("qualified ELF paths load checked radix constants without a crate root import",async()=>{
  const metadata=readFileSync("compiler/rustc_codegen_ssa/src/back/metadata.rs","utf8");
  const refs=metadata.match(/object::elf::[A-Z_0-9]+/g)!;
  expect(refs).toHaveLength(3);
  const input=`pub fn gnu_property_note_type() -> u32 { ${refs[0]} }
pub fn gnu_property_feature_for_architecture(is_x86_64: bool) -> u32 {
    if is_x86_64 { ${refs[1]} } else { ${refs[2]} }
}`;
  const declarations=`pub mod elf {
    pub const NT_GNU_PROPERTY_TYPE_0:u32=5;
    pub const GNU_PROPERTY_X86_FEATURE_1_AND:u32=0xc000_0002;
    pub const GNU_PROPERTY_AARCH64_FEATURE_1_AND:u32=0xc0000000;
    pub const INVALID:u32=0x1_0000_0000;
    pub const MISMATCH:u32=0x_80u16;
    const HIDDEN:u32=0b111;
  }`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nobject="0.39"',
    "src/lib.rs":input,
    "../object/Cargo.toml":'[package]\nname="object"\nversion="0.39.1"\nedition="2024"',
    "../object/src/lib.rs":declarations,
  },async(src,out)=>{
    const options=sourceOptions(["--crate-source="+join(src,"../object")]);
    const file=join(src,"src/lib.rs");
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const target=join(dest,"src/lib.ts");
      const update=()=>translateFile(file,target,{source:src,dest},arch,options);
      await update();
      const ts=readFileSync(target,"utf8");
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toMatch(/import \* as object__elf from "object\/elf@[\w-]{11}";/);
      const config=async()=>Bun.file(join(dest,"tsconfig.json")).json();
      const before=await config();
      const [spec]=before.rc2ts.dependencyUsers["./src/lib.ts"];
      expect(before.compilerOptions.paths[spec][0]).toContain("/object-0.39.1/elf/constants.");
      expect(before.compilerOptions.paths.object).toBeUndefined();
      const api=await import(target);
      expect(api.gnu_property_note_type()).toBe(5);
      expect(api.gnu_property_feature_for_architecture(true)).toBe(0xc0000002);
      expect(api.gnu_property_feature_for_architecture(false)).toBe(0xc0000000);
      for (const id of ["INVALID","MISMATCH","HIDDEN"]) {
        await Bun.write(file,input.replace(refs[1],"object::elf::"+id));
        await expect(update()).rejects.toThrow(id==="HIDDEN" ? "不可見" : "尚未實作");
      }
      expect(await config()).toEqual(before);
      await Bun.write(file,input);
      await Bun.write(join(src,"../object/src/lib.rs"),declarations.replace("0xc000_0002","0xc000_0003"));
      await update();
      const after=await config();
      expect(after.compilerOptions.paths[spec]).toBeUndefined();
      expect(after.rc2ts.dependencyUsers["./src/lib.ts"][0]).not.toBe(spec);
      await Bun.write(join(src,"../object/src/lib.rs"),declarations);
    }
  });
});

test("Rust integer tokens preserve radix and separators and reject invalid widths",()=>{
  expect(rustTokens("0xFFFF_FF00 0b1010_0010 0o_700 42_000u32 0..=0xff")).toEqual([
    "0xFFFF_FF00","0b1010_0010","0o_700","42_000u32","0","..","=","0xff",
  ]);
  const ts=translate("pub const ID: u16 = 0x_ff__ff_u16; pub const MASK: u16 = 0b1010_0010; pub const MODE: u16 = 0o_700;");
  expect(ts).toContain("ID: u16 = 0xffff;");
  expect(ts).toContain("MASK: u16 = 0b1010_0010;");
  expect(ts).toContain("MODE: u16 = 0o700;");
  for (const value of ["0x1_0000","0b102","0xffu8","0x___","0 xFFFF","0xff_FFu64"])
    expect(()=>translate("pub const ID: u16 = "+value+";")).toThrow();
  const declaration=translate("pub enum Flag { Low=0b1, High=0x1_0000, Last }");
  expect(declaration).toContain("High = 0x1_0000,");
});

test("derive lookup preserves same-named trait bindings and renamed imports",async()=>{
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"#[proc_macro_derive(StableHash)] pub fn derive_hash() {}",
    "data/Cargo.toml":manifest.replace("demo","rustc_data_structures"),
    "data/src/lib.rs":"pub mod stable_hash { pub trait StableHash {} pub trait StableOrd {} }",
    "types/Cargo.toml":manifest+'\n[dependencies]\nrustc_macros={path="../macros"}\nrustc_data_structures={path="../data"}',
    "types/src/lib.rs":"",
  },async(src,out)=>{
    const file=join(src,"types/src/lib.rs");
    const macro="use rustc_macros::StableHash;";
    const trait="use rustc_data_structures::stable_hash::StableHash;";
    for (const [source,name] of [[macro+trait,"StableHash"],[trait+macro,"StableHash"],
      [(trait+macro).replaceAll("StableHash;","StableHash as HashAlias;"),"HashAlias"]]) {
      await Bun.write(file,source+"use rustc_data_structures::stable_hash::StableOrd;");
      const index=moduleIndex(src,out);
      const resolver=index.resolver(file,index.target(file),()=>undefined);
      expect(index.resolvePath(file,["self",name])?.kind).toBe("trait");
      expect(resolver.isDerive?.(name,[])).toBe(true);
      expect(resolver.isDerive?.("StableOrd",[])).toBe(false);
      const rs=source+"#[derive("+name+")] pub enum CollapseMacroDebuginfo { No=0, Unspecified=1, External=2, Yes=3, }";
      const ts=translate(rs,index.target(file),index.resolver(file,index.target(file),()=>undefined,true));
      expect(ts).toContain("StableHash as $"+name);
      expect(ts).toContain('from "type:rustc_data_structures::stable_hash::StableHash"');
      if (name==="StableHash") expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(()=>translate(rs+" pub fn read() -> u32 { "+name+"() }",index.target(file),
        index.resolver(file,index.target(file),()=>undefined,true))).toThrow();
      if (name==="HashAlias") expect(resolver.isDerive?.("StableHash",[])).toBe(false);
    }
  });
});

test("public CrateType reexport supplies the weak lang items match alternatives",async()=>{
  const file=join(process.cwd(),"compiler/rustc_resolve/src/late/weak_lang_items.rs");
  const rs=readFileSync(file,"utf8");
  const use=rs.match(/use rustc_structures::CrateType;/)![0];
  const arms=rs.match(/match \*kind \{[^}]+\}/)![0].replace("*kind","kind");
  const source=use+"\npub fn needs_check(kind: CrateType) -> bool { "+arms+" }";
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-crate-type-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const render=(input:string)=>translate(input,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      const spec="enum:rustc_structures::CrateType";
      expect(ts).toContain('import { CrateType } from "'+spec+'";');
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=await Bun.file(join(out,"tsconfig.json")).json();
      const [provider]=config.compilerOptions.paths[spec];
      expect(provider).toBe("./rustc_structures/src/crate_type.CrateType.enum.ts");
      const {CrateType:C}=await import(join(out,provider));
      const {needs_check}=await import(target);
      expect([C.Executable,C.Dylib,C.Rlib,C.StaticLib,C.Cdylib,C.ProcMacro,C.Sdylib].map(needs_check))
        .toEqual([true,true,false,true,true,true,true]);
      expect(()=>render(source.replace("structures::","structures::crate_type::"))).toThrow("不可見");
      expect(()=>render(source.replace("::ProcMacro","::Dylib"))).toThrow("重複的 match");
      expect(()=>render(source.replace("::ProcMacro","::Unknown"))).toThrow("match 變體不屬於");
      expect(()=>render(source.replace(/\| CrateType::ProcMacro/,""))).toThrow("match 缺少變體");
      expect(render(use+"pub fn default_type() -> CrateType { CrateType::default() }")).toContain("return CrateType$default();");
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
});

test("LLVM ordering imports preserve explicit values through crate-visible and public reexports",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_llvm/src/llvm/conversions.rs");
  const rust=readFileSync(file,"utf8");
  // Isolate the actual conversion body. Trait impl translation is separate.
  const source=rust.match(/use rustc_middle::ty::AtomicOrdering;/)![0]+
    "\nuse crate::llvm::AtomicOrdering as LlvmOrdering;\npub(crate) "+
    rust.match(/fn from_generic\(ordering: AtomicOrdering\)[^]+?\n    }/)![0].replaceAll("Self","LlvmOrdering");
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-ordering-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
      const original=paths["enum:rustc_middle::ty::AtomicOrdering"][0];
      const lowered=paths["enum:rustc_codegen_llvm::llvm::ffi::AtomicOrdering"][0];
      expect(lowered).not.toBe(original);
      const {AtomicOrdering:O}=await import(join(out,original));
      const {AtomicOrdering:L}=await import(join(out,lowered));
      const {from_generic}=await import(target);
      expect([O.Relaxed,O.Release,O.Acquire,O.AcqRel,O.SeqCst]).toEqual([0,1,2,3,4]);
      expect([0,1,2,3,4].map(from_generic)).toEqual([2,5,4,6,7]);
      expect(L[3]).toBeUndefined();
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
});

test("crate-only enum helpers respect visibility and reject invalid discriminants",async()=>{
  const source="use renamed::Code; pub fn start() -> Code { Code::Start }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod internal; pub(crate) use internal::*;",
    "library/src/internal.rs":"pub(crate) enum Code { Start = 1, End }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const target=index.target(file);
    expect(()=>translate(source,target,index.resolver(file,target,()=>undefined,true))).toThrow("不可見");
  });
  for (const body of ["First=0xA,Second=10","First=-1,Second,Third=0","First=9007199254740991,Second"])
    expect(()=>translate("pub enum State { "+body+" }")).toThrow("無效的列舉");
  const ts=translate("pub enum Status { Failure=-0x2, Retry, Success, Next=0b100, Last }");
  const js=new Bun.Transpiler({loader:"ts"}).transformSync(ts);
  const {Status:S}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
  expect([S.Failure,S.Retry,S.Success,S.Next,S.Last]).toEqual([-2,-1,0,4,5]);
});

test("LLVM Linkage keeps obsolete discriminants and deprecation notes",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_llvm/src/llvm/conversions.rs");
  const out=mkdtempSync(join(tmpdir(),"rc2ts-llvm-linkage-"));
  try {
    const index=moduleIndex("compiler",out);
    const target=index.target(file);
    const directives:Directives={uses:[],modules:[]};
    readDirective(rustTokens("use crate::llvm::Linkage::{ExternalLinkage,ExternalWeakLinkage,CommonLinkage};"),0,directives);
    const imports=index.resolver(file,target,()=>undefined,true)(directives,[]);
    expect(imports.join("\n")).toContain("Linkage.ExternalWeakLinkage");
    await index.writePaths(new Map([[file,imports.join("\n")]]));
    const provider=join(out,"rustc_codegen_llvm/src/llvm/ffi.Linkage.enum.ts");
    expect(readFileSync(provider,"utf8").match(/@deprecated marked obsolete by LLVM/g)).toHaveLength(4);
    const {Linkage}=await import(provider);
    expect([Linkage.ExternalLinkage,Linkage.DLLExportLinkage,Linkage.ExternalWeakLinkage,Linkage.CommonLinkage])
      .toEqual([0,11,12,14]);
  } finally {
    rmSync(out,{recursive:true,force:true});
  }
});

test("LLVM conversions resolve grouped, crate-local and nested enum imports from upstream",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_llvm/src/llvm/conversions.rs");
  const source=readFileSync(file,"utf8");
  const tokens=rustTokens(source);
  const d:Directives={uses:[],modules:[]};
  let pos=0;
  while (tokens[pos]==="use") pos=readDirective(tokens,pos,d);
  expect(d.uses).toHaveLength(7);
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-conversions-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true);
      const counts:number[]=[];
      for (const [,input,path] of source.matchAll(/impl FromGeneric<(\w+)> for ([\w:]+)/g)) {
        const type=resolver.qualified!(path.split("::"),[],true,[])!;
        counts.push(resolver.unitVariants!(input,[])!.length,resolver.unitVariants!(type.name,[])!.length);
      }
      expect(counts).toEqual([3,3,10,10,16,16,11,11,5,7,5,4]);
      const imports=resolver(d,[]);
      expect(imports).toHaveLength(6);
      expect(imports).toContain('import { AtomicRmwBinOp, IntPredicate, RealPredicate } from "rustc_codegen_ssa/common";');
      expect(imports).toContain('import * as llvm from "rustc_codegen_llvm/llvm/ffi";');
      expect(imports).toContain('import * as llvm__debuginfo from "rustc_codegen_llvm/llvm/ffi/debuginfo";');
      const ts=imports.join("\n")+"\nexport { AtomicRmwBinOp, IntPredicate, RealPredicate, AtomicOrdering, DebugInfo, SymbolVisibility, llvm, llvm__debuginfo };";
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      expect([api.IntPredicate.IntEQ,api.llvm.IntPredicate.IntEQ]).toEqual([0,32]);
      expect([api.AtomicOrdering.Release,api.llvm.AtomicOrdering.Release]).toEqual([1,5]);
      expect([api.DebugInfo.Full,api.llvm__debuginfo.DebugEmissionKind.FullDebug]).toEqual([4,1]);
      expect(Object.keys(api.llvm).sort()).toEqual(["AtomicOrdering","AtomicRmwBinOp","IntPredicate","RealPredicate","Visibility"]);
      expect(Object.keys(api.llvm__debuginfo)).toEqual(["DebugEmissionKind"]);
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},120000);

test("partial enum namespaces reject inaccessible and unimplemented module members",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod nested { pub enum Mode { Fast, Slow } pub(crate) enum Hidden { One, Two } pub fn compute() {} }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":"use renamed::nested as api;",
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const target=index.target(file);
    const render=(extra:string)=>translate("use renamed::nested as api; pub fn selected() -> api::Mode { api::Mode::Fast }"+extra,
      target,index.resolver(file,target,()=>undefined,true));
    expect(render("")).toContain('import * as api from "library/nested"');
    expect(()=>render("pub fn hidden() -> api::Hidden { api::Hidden::One }")).toThrow("不可見");
    expect(()=>render("pub fn more() -> api::Mode { api::compute() }")).toThrow("依賴未翻譯");
    expect(()=>render("pub fn missing() -> api::Mode { api::Mode::Missing }")).toThrow("無法解析路徑");
  });
});

test("SSA mir namespace combines variants from syntax, mir and rustc_ast_ir",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/mir/mod.rs");
  const source=readFileSync(file,"utf8");
  const d:Directives={modules:[],uses:[]};
  readDirective(rustTokens(source.match(/use rustc_middle::mir;/)![0]),0,d);
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-mir-view-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true);
      const paths=[source.match(/mir::CallSource::Use/)![0],source.match(/mir::Mutability::Not/)![0],
        "mir::UnOp::Neg","mir::LocalKind::Arg"];
      const names=paths.map(path=>resolver.qualified!(path.split("::"),[],false,[])!.name);
      expect(names).toEqual(paths.map(path=>path.replaceAll("::",".")));
      const imports=resolver(d,[]);
      expect(imports).toEqual(['import * as mir from "rustc_middle/mir";']);
      const ts=imports.join("\n")+"\nexport const values=["+names.join(",")+"];";
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const exports=readFileSync(join(out,"rustc_middle/src/mir/mod.enums.ts"),"utf8");
      expect(exports).toContain('export { Mutability } from "enum:rustc_ast_ir::Mutability";');
      expect(exports).toContain('export { CallSource } from "enum:rustc_middle::mir::syntax::CallSource";');
      expect((await import(target)).values).toEqual([3,0,1,1]);
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},120000);

test("renamed enum reexports share a namespace across incremental consumers",async()=>{
  const use="use renamed::api as view;";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod left; mod right; pub mod api { pub use crate::left::State as Mode; pub use crate::right::State as Status; }",
    "library/src/left.rs":"pub enum State { Ready=7, Waiting=8 }",
    "library/src/right.rs":"pub enum State { Ready=11, Waiting=12 }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":"mod other; "+use,
    "app/src/other.rs":use,
  },async(src,out)=>{
    async function update(name:string,paths:string[]) {
      const file=join(src,"app/src/"+name+".rs");
      const index=moduleIndex(src,out);
      const target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true);
      const d:Directives={modules:[],uses:[]};
      if (paths.length) readDirective(rustTokens(use),0,d);
      const names=paths.map(path=>resolver.qualified!(path.split("::"),[],false,[])!.name);
      const ts=resolver(d,[]).join("\n")+"\nexport const values=["+names.join(",")+"];";
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]),true);
      return target;
    }
    const entry=await update("lib",["view::Mode::Ready","view::Status::Waiting"]);
    await update("other",["view::Status::Ready"]);
    const view=join(out,"library/src/lib.api.enums.ts");
    expect(readFileSync(view,"utf8").match(/ as Status /g)).toHaveLength(1);
    expect((await import(entry)).values).toEqual([7,12]);
    await update("lib",[]);
    const remaining=readFileSync(view,"utf8");
    expect(remaining).not.toContain("Mode");
    expect(remaining).toContain("State as Status");
    await update("other",[]);
    const config=await Bun.file(join(out,"tsconfig.json")).json();
    expect(config.compilerOptions.paths["library/api"]).toBeUndefined();
  });
});

test("rustc_public operator conversions bind qualified MIR reexports independently of grouped inputs",async()=>{
  const file=join(process.cwd(),"compiler/rustc_public/src/unstable/convert/internal.rs");
  const rust=readFileSync(file,"utf8");
  // Isolate both upstream matches from the trait and the unused bridge parameters.
  const input="use crate::mir::{BinOp, UnOp};\n"+["BinOp","UnOp"].map(name=>{
    const impl=rust.split("impl RustcInternal for "+name+" {")[1];
    const body=impl.match(/match self \{[^}]+\}/)![0];
    return "pub fn internal_"+name.toLowerCase()+"(op: "+name+") -> rustc_middle::mir::"+name+
      " {\n    "+body.replace("match self","match op")+"\n}";
  }).join("\n");
  for (const arch of ["arm64","x64"]) {
    const out=mkdtempSync(join(tmpdir(),"rc2ts-mir-ops-"));
    try {
      const index=moduleIndex("compiler",out,hostCfg(arch));
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(input);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import { BinOp, UnOp } from "rustc_public/mir";');
      expect(ts.match(/import \* as rustc_middle__mir/g)).toHaveLength(1);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      expect(Array.from({length:23},(_,i)=>api.internal_binop(i))).toEqual(
        [0,1,3,4,6,7,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25]);
      expect([0,1,2].map(api.internal_unop)).toEqual([0,1,2]);
      expect(()=>render(input.replace("::mir::BinOp::Add,","::mir::BinOp::Nonexistent,"))).toThrow("無法解析路徑");
      expect(()=>render(input.replace("::mir::UnOp::Neg","::mir::syntax::UnOp::Neg"))).toThrow("不可見");
    } finally {
      rmSync(out,{recursive:true,force:true});
    }
  }
},120000);

test("qualified enum reexports preserve root, absolute and renamed group paths",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod left; mod right; pub use left::Value as First; pub use right::Value as Second;",
    "library/src/left.rs":"pub enum Value { Selected=13, Other }",
    "library/src/right.rs":"pub enum Value { Selected=23, Other }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":"use renamed::{First as A, Second as B};",
  },async(src,out)=>{
    const index=moduleIndex(src,out);
    const file=join(src,"app/src/lib.rs");
    const target=index.target(file);
    const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
    const source=readFileSync(file,"utf8")+`
      pub fn first() -> renamed::First { A::Selected }
      pub fn second() -> ::renamed::Second { B::Selected }
      pub fn other() -> B { renamed::Second::Other }`;
    const ts=render(source);
    expect(ts).toContain('import { First as A, Second as B } from "library";');
    expect(ts).toContain('import * as renamed from "library";');
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect([api.first(),api.second(),api.other()]).toEqual([13,23,24]);
    expect(()=>render(source.replace("other()","other(renamed: B)"))).toThrow("名稱衝突");
    expect(()=>render(source.replace("renamed::First","renamed::left::Value"))).toThrow("不可見");
  });
});

test("derive helper imports follow aliases and stay on the annotated struct",async()=>{
  const imports="use helper::{HashFields as Fingerprint, Encode};";
  const first=`#[derive(Fingerprint)]
pub struct First {
    #[stable_hash(ignore)]
    pub id_to_name: u32,
    #[metadata]
    pub name_to_id: u32,
}`;
  const second="#[derive(Encode)] pub struct Second { #[wire(skip)] pub code: u32 }";
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","helper")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`macro_rules! declare {
    ($id:ident, $helper:ident) => {
        #[proc_macro_derive($id, attributes($helper, metadata,))]
        pub fn hash_fields() {}
    };
}
declare!(HashFields, stable_hash);
#[proc_macro_derive(Encode, attributes(wire))]
pub fn encode() {}
#[proc_macro_derive(Unrelated)]
pub fn unrelated() {}`,
    "types/Cargo.toml":manifest+'\n[dependencies]\nhelper={path="../macros"}',
    "types/src/lib.rs":imports+first+second+"use helper::Unrelated;",
  },async(src,out)=>{
    const file=join(src,"types/src/lib.rs");
    const index=moduleIndex(src,out);
    const target=index.target(file);
    const resolve=index.resolver(file,target,()=>undefined,true);
    expect(resolve.isDerive?.("Fingerprint",[],"stable_hash")).toBe(true);
    expect(resolve.isDerive?.("Encode",[],"stable_hash")).toBe(false);
    expect(resolve.isDerive?.("Unrelated",[])).toBe(true);
    expect(resolve.isDerive?.("Unrelated",[],"wire")).toBe(false);
    const render=(body:string)=>translate(imports+body,target,index.resolver(file,target,()=>undefined,true));
    const ts=render(first+second);
    expect(ts).toContain("HashFields as Fingerprint");
    expect(ts).toContain("// #[stable_hash(ignore)]\n    id_to_name: u32,");
    expect(ts).toContain("// #[wire(skip)]");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    expect(()=>render(first+second.replace("wire","stable_hash"))).toThrow("未由目前 derive");
    expect(()=>render(first.replace("stable_hash","unregistered")+second)).toThrow("未由目前 derive");
    expect(()=>render(first.replace("#[derive(Fingerprint)]","")+second)).toThrow("未由目前 derive");
    expect(()=>render(first.replace("ignore","project(name)")+second)).toThrow("預期 )");
  });
});

test("private module globs only project visible unambiguous enum references",async()=>{
  const imports="use renamed::left::*; use renamed::right::*; ";
  await fixture({
    "app/Cargo.toml":client,
    "app/src/lib.rs":imports+"pub fn flavor() -> Flavor { Flavor::Sweet }",
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod left; pub mod right;",
    "library/src/left.rs":"pub enum State { Open } enum Hidden { Secret } pub enum Flavor { Sweet }",
    "library/src/right.rs":"pub enum State { Closed } pub fn unused() {}",
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs"),index=moduleIndex(src,out);
    const render=(body:string)=>translateItems(imports+body,"compat",
      index.resolver(file,index.target(file),()=>undefined,true));
    const rendered=render("pub fn flavor() -> Flavor { Flavor::Sweet }");
    expect(rendered).toContain("import { Flavor }");
    expect(rendered).not.toMatch(/State|Hidden|unused/);
    expect(()=>render("pub fn hidden() -> Hidden { Hidden::Secret }")).toThrow(/不可見/);
    expect(()=>render("pub fn state() -> State { State::Open }")).toThrow(/衝突/);
  });
});

test("private glob types use canonical declarations and check generic arguments and fields",async()=>{
  const prefix="use renamed::facade::*; ";
  const source=prefix+"pub type Collection<T> = Table<Key, T>;";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items; pub mod facade;",
    "library/src/items.rs":"pub struct Key(pub u32); pub struct Mapping<K,V> { pub key: K, value: V } pub fn unused() {}",
    "library/src/facade.rs":"pub use crate::items::{Mapping as Table, Key, unused};",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs"),index=moduleIndex(src,out),dest=index.target(file);
    const render=(rs:string)=>translateItems(rs,"compat",index.resolver(file,dest,()=>undefined,true));
    const ts=render(source);
    expect(ts).toContain("import type { Mapping as Table }");
    expect(ts).toContain("import type { Key }");
    expect(ts).not.toContain("unused");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["type:library::facade::Key"]).toEqual(paths["type:library::facade::Table"]);
    expect(paths["type:library::facade::Key"][0]).toContain("items.types.d.ts");
    expect(()=>render(prefix+"pub type Invalid = Table<Key>;")).toThrow("無法確認型別參數");
    expect(()=>render(prefix+"pub type Unknown = Missing;")).toThrow("無法解析型別");
    expect(()=>render(prefix+"pub fn read(t: &Table<Key, Key>) -> Key { t.value }")).toThrow("無法確認公開欄位");
  });
});

test("upstream debuginfo_locals signature resolves MIR glob types including macro-generated Local",async()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_dataflow/src/debuginfo.rs");
  const source=readFileSync(file,"utf8");
  // Isolate imports and the signature. The visitor implementation still needs
  // runtime DenseBitSet methods and must never use erased declarations.
  const signature=source.slice(0,source.indexOf("{"))+"{ unreachable!() }";
  await fixture({},async(_,out)=>{
    const index=moduleIndex("compiler",out),dest=index.target(file);
    const render=(input:string)=>translateItems(input,"compat",index.resolver(file,dest,()=>undefined,true));
    const ts=render(signature);
    expect(ts).toContain('import type { Body } from "type:rustc_middle::mir::Body";');
    expect(ts).toContain('import type { Local } from "type:rustc_middle::mir::Local";');
    expect(ts).toContain('import type { DenseBitSet } from "type:rustc_index::bit_set::DenseBitSet";');
    expect(ts).toContain("body: Body");
    expect(ts).toContain("): DenseBitSet<Local>");
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["type:rustc_middle::mir::Body"]).toEqual(paths["type:rustc_middle::mir::Local"]);
    expect(()=>render(signature.replace("unreachable!()","DenseBitSet::new_empty(0)"))).toThrow();
  });
});

test("upstream Cranelift namespace and bare Type share one dependency declaration",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_cranelift/src/common.rs");
  const source=readFileSync(file,"utf8");
  const signatures=source.match(/pub\(crate\) fn (?:pointer_ty|scalar_to_clif_type)\b[^{]+/g)!;
  expect(signatures).toHaveLength(2);
  const input="use crate::prelude::*;\n"+signatures.map(s=>s+"{ unreachable!() }").join("\n");
  await fixture({
    "Cargo.toml":'[package]\nname="cranelift-codegen"\nversion="0.138.0"\nedition="2024"',
    "src/lib.rs":"pub mod ir { pub mod types { pub struct Type(u16); } pub use crate::ir::types::Type; }",
  },async(pkg,out)=>{
    const index=moduleIndex("compiler",out,hostCfg(),undefined,undefined,[pkg]);
    const target=index.target(file);
    const ts=translateItems(input,"compat",index.resolver(file,target,()=>undefined,true));
    expect(ts).toContain('import type * as types from "cranelift_codegen/ir/types";');
    expect(ts).toContain('import type { Type } from "cranelift_codegen/ir/types";');
    expect(ts).toContain("): types.Type {");
    expect(ts).toContain("): Type {");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports.map(i=>i.path)).toEqual(["@rc2ts/compat"]);
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const module=readFileSync(join(out,paths["cranelift_codegen/ir/types"][0]),"utf8");
    expect(module.match(/export type/g)).toHaveLength(1);
    expect(module).toContain('from "type:cranelift-codegen-0.138.0::ir::types::Type"');
  });
});

test("renamed package modules check private paths, generic arity and runtime use before erasure",async()=>{
  const prefix="use engine::types as machine; ";
  const input=prefix+"pub type Pair<T> = machine::Pair<T,T>;";
  await fixture({
    "client/Cargo.toml":manifest+'\n[dependencies]\nengine="1"',
    "client/src/lib.rs":input,
    "../engine/Cargo.toml":'[package]\nname="engine"\nversion="1.0.0"\nedition="2021"',
    "../engine/src/lib.rs":"pub mod types { pub struct Pair<A,B>(A,B); struct Hidden; pub const WIDTH: u32 = 32; }",
  },async(src,out)=>{
    const file=join(src,"client/src/lib.rs");
    const index=moduleIndex(src,out,hostCfg(),undefined,undefined,[join(src,"../engine")]);
    const render=(rust:string)=>translateItems(rust,"compat",index.resolver(file,index.target(file),()=>undefined,true));
    const ts=render(input);
    expect(ts).toContain('import type * as machine from "engine/types";');
    expect(ts).toContain("machine.Pair<T, T>");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    expect(()=>render(input.replace("<T,T>","<T>"))).toThrow("套件型別參數");
    expect(()=>render(prefix+"pub type Bad = machine::Hidden;")).toThrow("不可見");
    expect(()=>render(prefix+"pub type Bad<machine> = machine::Pair<machine,machine>;")).toThrow("名稱衝突");
    expect(()=>render(input+" pub fn broken() -> u32 { machine }")).toThrow("命名空間衝突");
    const mixed=render(input+" pub fn width() -> u32 { machine::WIDTH }");
    const dest=index.target(file);
    await Bun.write(dest,mixed);
    await index.writePaths(new Map([[file,mixed]]));
    expect(mixed).toContain("machine.Pair<T, T>");
    expect(mixed).toContain("machine.WIDTH");
    expect((await import(dest)).width()).toBe(32);
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const spec=new Bun.Transpiler({loader:"ts"}).scan(mixed).imports[0].path;
    expect(readFileSync(join(out,paths[spec][0]),"utf8")).toContain('export type * from "engine/types";');
  });
});

test("external lifetime-only structs retain the 13 upstream derive signatures",async()=>{
  await fixture({
    "../syn/Cargo.toml":'[package]\nname="synstructure"\nversion="0.14.0"\nedition="2021"',
    "../syn/src/lib.rs":"pub struct Structure<'a> { data: &'a str }",
    "../tokens/Cargo.toml":'[package]\nname="proc-macro2"\nversion="1.0.107"\nedition="2021"',
    "../tokens/src/lib.rs":"pub struct TokenStream {}",
    "fixture.rs":"",
  },async(src,out)=>{
    const index=moduleIndex("compiler",out,hostCfg(),undefined,undefined,[join(src,"../syn"),join(src,"../tokens")]);
    const outputs=new Map<string,string>();
    let count=0;
    for (const name of ["lift","visitable","type_foldable","type_visitable","serialize"]) {
      const file=join(process.cwd(),"compiler/rustc_macros/src",name+".rs");
      const signatures=readFileSync(file,"utf8").match(/pub\(super\) fn \w+\([^{}]*?synstructure::Structure<'_>[^{}]*?\) -> proc_macro2::TokenStream\s*/g)!;
      count+=signatures.length;
      const render=(input:string)=>translateItems(input,"compat",index.resolver(file,index.target(file),()=>undefined,true));
      const input=signatures.map(s=>s+"{ unreachable!() }").join("\n");
      const ts=render(input);
      expect(ts.match(/s: synstructure\.Structure/g)).toHaveLength(signatures.length);
      expect(ts.match(/\): proc_macro2\.TokenStream/g)).toHaveLength(signatures.length);
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports.map(i=>i.path)).toEqual(["@rc2ts/compat"]);
      outputs.set(file,ts);
      if (name==="lift") {
        for (const replacement of ["","<T>","<'_, '_>"]) {
          expect(()=>render(input.replace("<'_>",replacement))).toThrow("生命週期參數");
        }
        const alias="use synstructure::Structure as Input; pub type Value = Input";
        expect(render(alias+"<'_>;")).toContain('import type { Structure as Input } from "synstructure";');
        expect(()=>render(alias+";")).toThrow("生命週期參數");
      }
    }
    expect(count).toBe(13);
    await index.writePaths(outputs);
  });
});

test("upstream GCC visibility functions keep the package enum distinct from both rustc inputs",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_gcc/src/base.rs");
  const source=readFileSync(file,"utf8");
  const input=source.match(/^use (?:rustc_middle::mono::Visibility|rustc_target::spec::SymbolVisibility);$/gm)!.join("\n")+"\n"+
    source.slice(source.indexOf("pub fn visibility_to_gcc"),source.indexOf("/// The kind of a global"));
  await fixture({
    "Cargo.toml":'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"\n[features]\nmaster=[]\ndlopen=[]',
    "src/lib.rs":'mod lvalue; #[cfg(feature="master")] pub use lvalue::Visibility;',
    "src/lvalue.rs":"pub enum Visibility { Default, Hidden, Internal, Protected }",
  },async(pkg,out)=>{
    const index=moduleIndex("compiler",out,hostCfg(),undefined,undefined,[pkg]);
    const target=index.target(file);
    const ts=translateItems(input,"compat",index.resolver(file,target,()=>undefined,true));
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts.match(/import \* as gccjit/g)).toHaveLength(1);
    expect(ts).toContain("case Visibility.Protected: return gccjit.Visibility.Protected;");
    await index.writePaths(new Map([[file,ts]]));
    await Bun.write(target,ts);
    const {visibility_to_gcc:v,symbol_visibility_to_gcc:s}=await import(target);
    const {Visibility:V}=await import(join(out,"rustc_middle/src/mono.Visibility.enum.ts"));
    const {SymbolVisibility:S}=await import(join(out,"rustc_target/src/spec/mod.SymbolVisibility.enum.ts"));
    expect([v(V.Default),v(V.Hidden),v(V.Protected),s(S.Hidden),s(S.Protected),s(S.Interposable)])
      .toEqual([0,1,3,1,3,0]);
  });
},120000);

test("external enum namespaces merge erased types and retain only live incremental consumers",async()=>{
  const a="pub fn bound(s: derive::Structure<'_>) -> derive::AddBounds { derive::AddBounds::Generics }";
  const b="pub fn style() -> derive::Style { derive::Style::Move }";
  await fixture({
    "app/Cargo.toml":manifest+'\n[dependencies]\nderive={package="synstructure",version="0.14"}',
    "app/src/lib.rs":"pub mod a; pub mod b;",
    "app/src/a.rs":a,
    "app/src/b.rs":b,
    "../syn/Cargo.toml":'[package]\nname="synstructure"\nversion="0.14.0"\nedition="2021"',
    "../syn/src/lib.rs":`pub struct Structure<'a> { value: &'a str }
      mod inner;
      pub use inner::BindStyle as Style;
      pub enum AddBounds { Both, Fields, Generics, None, #[doc(hidden)] __Nonexhaustive }
      pub enum Payload { Data(u32) }`,
    "../syn/src/inner.rs":"pub enum BindStyle { Move = 7, Ref }",
  },async(src,out)=>{
    const make=()=>moduleIndex(src,out,hostCfg(),undefined,undefined,[join(src,"../syn")]);
    const file=(name:string)=>join(src,"app/src/"+name+".rs");
    const render=(index:ReturnType<typeof make>,name:string,rs:string)=>
      translateItems(rs,"compat",index.resolver(file(name),index.target(file(name)),()=>undefined,true));
    const write=async(name:string,rs:string)=>{
      const index=make(),ts=render(index,name,rs),dest=index.target(file(name));
      await index.writePaths(new Map([[file(name),ts]]),true);
      await Bun.write(dest,ts);
      return dest;
    };
    const key="enum:synstructure-0.14.0";
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const first=await write("a",a);
    const second=await write("b",b);
    const ts=readFileSync(first,"utf8");
    expect(ts).toContain('import * as derive from "'+key+'";');
    expect(ts).not.toContain("import type * as derive");
    const helper=join(out,(await paths())[key][0]);
    expect(readFileSync(helper,"utf8")).toContain('export type * from "synstructure";');
    expect((await import(first)).bound({})).toBe(2);
    expect((await import(second)).style()).toBe(7);
    const index=make();
    expect(()=>render(index,"b",b.replaceAll("derive::Style","derive::inner::BindStyle"))).toThrow("不可見");
    expect(()=>render(index,"b",b.replace("::Move","::Missing"))).toThrow("無法解析路徑");
    expect(()=>render(index,"b",b.replaceAll("::Style","::Payload"))).toThrow("外部模組成員尚未實作");
    await write("a","pub enum Other { A, B }");
    expect(readFileSync(helper,"utf8")).not.toMatch(/AddBounds|export type/);
    expect(readFileSync(helper,"utf8")).toContain("BindStyle as Style");
    expect((await paths()).synstructure).toBeUndefined();
    await write("b","pub enum Other { C, D }");
    expect((await paths())[key]).toBeUndefined();
  });
});

test("no_std macro reexports preserve sysroot enum identity and visibility",async()=>{
  const rs=`use crate::exports::Ordering;
pub fn compare_signed(is_less: bool) -> Ordering {
    if is_less { Ordering::Less } else { Ordering::Greater }
}
pub fn compare_equal(is_equal: bool) -> Ordering {
    if is_equal { Ordering::Equal } else { Ordering::Less }
}`;
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"#![no_std]\nmod exports;\n"+rs,
    "src/exports.rs":"forward!(Ordering); pub use core::cmp::Ordering as Order; use core::cmp::Ordering as Hidden;",
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":`pub mod cmp { pub enum Ordering { Less = -1, Equal = 0, Greater = 1 } }
pub mod prelude { pub mod rust_2024 { pub use crate::forward; } }
#[macro_export] macro_rules! forward { ($n:ident)=>{pub use core::cmp::$n;} }`,
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    for (const arch of ["arm64","x64"]) {
      const index=moduleIndex(src,join(out,arch),hostCfg(arch),undefined,join(src,"../sys"));
      const target=index.target(file);
      const render=(s:string)=>translate(s,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import { Ordering } from "dep:sysroot-core::cmp::Ordering";');
      expect(render(rs.replace("exports::Ordering","exports::Order as Ordering"))).toBe(ts);
      expect(()=>render(rs.replace("exports::Ordering","exports::Hidden as Ordering"))).toThrow();
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      expect([api.compare_signed(true),api.compare_signed(false),api.compare_equal(true)]).toEqual([-1,1,0]);
    }
  });
});

test("sysroot variants share one value and type import directly and through a local reexport",async()=>{
  const body=`pub fn compare_signed(is_less: bool) -> Ordering {
    if is_less { Less } else { Greater }
}
pub fn compare_equal(is_equal: bool) -> Ordering {
    if is_equal { Equal } else { Less }
}`;
  const head="use crate::exports::Ordering; ";
  const prefix="use crate::exports::Ordering::";
  await fixture({
    "Cargo.toml":'[package]\nname="demo"\nedition="2024"',
    "src/lib.rs":"#![no_std] mod exports; mod glob; mod named; mod direct;",
    "src/exports.rs":"pub use core::cmp::Ordering; use core::cmp::Ordering as Hidden;",
    "src/glob.rs":head+prefix+"*;\n"+body,
    "src/named.rs":head+prefix+"{Less,Greater,Equal};\n"+body,
    "src/direct.rs":"use core::cmp::Ordering; use core::cmp::Ordering::*;\n"+body,
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":"pub mod cmp { pub enum Ordering { Less = -1, Equal = 0, Greater = 1 } }",
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),lib=join(src,"../sys");
      const index=moduleIndex(src,dest,hostCfg(arch),undefined,lib);
      const outputs=new Map<string,string>();
      for (const id of ["glob","named","direct"]) {
        const file=join(src,"src/"+id+".rs"),target=index.target(file);
        const rs=readFileSync(file,"utf8");
        const render=(s:string)=>translate(s,target,index.resolver(file,target,()=>undefined,true));
        const ts=render(rs);
        expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
        expect(ts.match(/^import /gm)).toHaveLength(1);
        expect(ts).toContain(id==="direct" ? 'Ordering } from "core::cmp::Ordering::";' :
          'Ordering } from "demo::exports::Ordering::";');
        expect(()=>render(rs.replace("Ordering::","Hidden::"))).toThrow();
        if (id==="named") {
          expect(()=>render(rs.replace("{Less,","{Missing,"))).toThrow();
          expect(render(rs.replaceAll("Less","Lower").replace("{Lower,","{Less as Lower,"))).toContain("Less as Lower");
        }
        outputs.set(file,ts);
        await Bun.write(target,ts);
      }
      await index.writePaths(outputs);
      const paths=async()=>(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const key="demo::exports::Ordering::";
      expect((await paths())[key]).toEqual(["./src/exports.Ordering.variants.ts"]);
      const direct="core::cmp::Ordering::";
      expect((await paths())[direct]).toEqual(["./@deps/sysroot-core/cmp/Ordering.variants.ts"]);
      for (const file of outputs.keys()) {
        const api=await import(index.target(file));
        expect([api.compare_signed(true),api.compare_signed(false),api.compare_equal(true)]).toEqual([-1,1,0]);
        await moduleIndex(src,dest,hostCfg(arch),undefined,lib).writePaths(new Map([[file,"export {};"]]),true);
        expect(!!(await paths())[key]).toBe(file.endsWith("glob.rs"));
        expect(!!(await paths())[direct]).toBe(!file.endsWith("direct.rs"));
      }
    }
  });
});

test("sysroot numeric enums share type and value identity through std, core and local uses",async()=>{
  const pkg=(name:string)=>'[package]\nname="'+name+'"\nedition="2024"';
  const rs=`use std::cmp::Ordering;
pub fn compare_signed(is_less: bool) -> Ordering {
    if is_less { Ordering::Less } else { Ordering::Greater }
}
pub fn compare_equal(is_equal: bool) -> Ordering {
    if is_equal { Ordering::Equal } else { Ordering::Greater }
}
pub fn compare_unsigned(is_greater: bool) -> Ordering {
    if is_greater { Ordering::Greater } else { Ordering::Less }
}`;
  const local=`pub fn compare_three_way(is_less:bool,is_equal:bool)->i8 {
    use core::cmp::Ordering;
    if is_less { Ordering::Less as i8 } else if is_equal {Ordering::Equal as i8} else {Ordering::Greater as i8}
}`;
  const qualified=rs.replaceAll("Ordering::","std::cmp::Ordering::").replace("use std::cmp::Ordering;","")
    .replaceAll("-> Ordering","-> std::cmp::Ordering");
  const input=rs+"\n"+local;
  const provider=`pub enum Ordering {
    #[stable(feature = "rust1", since = "1.0.0")]
    Less = -1, Equal = 0, Greater = 1,
  }`;
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"pub mod named; pub mod qualified;",
    "src/named.rs":input,
    "src/qualified.rs":qualified,
    "../sys/std/Cargo.toml":pkg("std")+'\n[dependencies]\ncore={path="../core"}',
    "../sys/core/Cargo.toml":pkg("core"),
    "../sys/std/src/lib.rs":"pub use core::cmp;",
    "../sys/core/src/lib.rs":"pub mod cmp { "+provider+" pub enum Wide { Big = 255, Small = -129 } }",
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex(src,dest,hostCfg(arch),undefined,join(src,"../sys"));
      const file=join(src,"src/named.rs"),second=join(src,"src/qualified.rs");
      const render=(f:string,s:string)=>translate(s,index.target(f),index.resolver(f,index.target(f),()=>undefined,true));
      const named=render(file,input),direct=render(second,qualified);
      expect(similarity(input,named)).toBeGreaterThanOrEqual(.6);
      expect(similarity(qualified,direct)).toBeGreaterThanOrEqual(.6);
      expect(named.match(/import \{ Ordering \}/g)).toHaveLength(1);
      expect(named).toContain("Ordering.Less as i8");
      await Bun.write(index.target(file),named);
      await Bun.write(index.target(second),direct);
      await index.writePaths(new Map([[file,named],[second,direct]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const key="dep:sysroot-core::cmp::Ordering";
      expect(similarity(provider,readFileSync(join(dest,paths[key][0]),"utf8"))).toBeGreaterThanOrEqual(.6);
      expect(readFileSync(join(dest,paths["sysroot-core/cmp"][0]),"utf8")).toContain('export type { Ordering } from "'+key+'"');
      const api=await import(index.target(file)),other=await import(index.target(second));
      for (const module of [api,other])
        expect([module.compare_signed(true),module.compare_equal(true),module.compare_unsigned(true)]).toEqual([-1,0,1]);
      expect([api.compare_three_way(true,false),api.compare_three_way(false,true),api.compare_three_way(false,false)])
        .toEqual([-1,0,1]);
      expect(render(file,local)).toContain('import { Ordering } from "'+key+'"');
      expect(render(file,'pub fn big() -> i8 { use core::cmp::Wide; Wide::Big as i8 }')).toContain("(Wide.Big << 24 >> 24)");
      expect(()=>render(file,local.replace("Ordering::Less","Ordering::Missing"))).toThrow();
      expect(()=>render(file,local.replace("use core","use missing"))).toThrow();
    }
  });
});

test("sysroot type paths share core declarations across std and alloc reexports",async()=>{
  const input=`use std::result;
pub type Result<T> = result::Result<T, std::fmt::Error>;
pub type Direct = core::fmt::Error;
pub type Input = proc_macro::TokenStream;`;
  const pkg=(name:string)=>'[package]\nname="'+name+'"\nedition="2024"';
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nproc_macro={path="../sys/proc_macro"}',
    "src/lib.rs":input,
    "../sys/std/Cargo.toml":pkg("std")+'\n[dependencies]\ncore={path="../core"}\nalloc={path="../alloc"}',
    "../sys/alloc/Cargo.toml":pkg("alloc")+'\n[dependencies]\ncore={path="../core"}',
    "../sys/core/Cargo.toml":pkg("core"),
    "../sys/proc_macro/Cargo.toml":pkg("proc_macro"),
    "../sys/std/src/lib.rs":"pub use core::result; pub use alloc::fmt;",
    "../sys/alloc/src/lib.rs":"pub mod fmt { pub use core::fmt::Error; }",
    "../sys/core/src/lib.rs":`pub mod fmt { pub struct Error; struct Hidden; }
pub mod result { pub enum Result<T,E> { Ok(T), Err(E) } }`,
    "../sys/proc_macro/src/lib.rs":"pub struct TokenStream(String);",
  },async(src,out)=>{
    const index=moduleIndex(src,out,hostCfg(),undefined,join(src,"../sys"));
    const file=join(src,"src/lib.rs");
    const render=(rs:string)=>translateItems(rs,"compat",index.resolver(file,index.target(file),()=>undefined,true));
    const ts=render(input);
    expect(ts).toContain("result.Result<T, std__fmt.Error>");
    expect(ts).toContain("export type Input = proc_macro.TokenStream;");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    for (const key of ["sysroot-alloc/fmt","sysroot-core/fmt"]) {
      expect(readFileSync(join(out,paths[key][0]),"utf8")).toContain('from "type:sysroot-core::fmt::Error";');
    }
    expect(()=>render(input.replace("core::fmt::Error","core::fmt::Hidden"))).toThrow("不可見");
    expect(()=>render(input.replace("<T, std::fmt::Error>","<T>"))).toThrow("套件型別參數");
    expect(()=>render(input+" pub fn make() -> Direct { std::fmt::Error }")).toThrow();
  });
});

test("library sources reach both tree and incremental translation",async()=>{
  const input=`pub struct MacroInvocation {
    pub attribute: proc_macro::TokenStream,
    pub input: proc_macro::TokenStream,
    pub expansion: proc_macro::TokenStream,
}`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nproc_macro={path="../sys/proc_macro"}',
    "src/lib.rs":input,
    "../sys/proc_macro/Cargo.toml":'[package]\nname="proc_macro"\nedition="2024"',
    "../sys/proc_macro/src/lib.rs":"pub struct TokenStream(String);",
  },async(src,out)=>{
    const options=sourceOptions(["--library="+join(src,"../sys")]);
    expect(()=>sourceOptions(["--library="])).toThrow("--library");
    expect(()=>sourceOptions(["--library=one","--library=two"])).toThrow("--library");
    const inputFile=join(src,"src/lib.rs"),target=join(out,"src/lib.ts");
    await translateFile(inputFile,undefined,{source:src,dest:out},undefined,options);
    const ts=readFileSync(target,"utf8");
    expect(ts).toContain('import type * as proc_macro from "proc_macro";');
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
    expect(await translateTree(src,out,undefined,options)).toEqual({written:1,errors:[]});
    expect(readFileSync(target,"utf8")).toBe(ts);
    expect(await Bun.file(join(out,"@deps/sysroot-proc_macro/TokenStream.types.d.ts")).exists()).toBe(true);
    const config=join(out,"tsconfig.json");
    const current=await Bun.file(config).json();
    current.compilerOptions.paths.proc_macro=["./reserved.ts"];
    await Bun.write(config,JSON.stringify(current,null,2));
    const conflict=moduleIndex(src,out,hostCfg(),undefined,options.library);
    expect(translate(input,target,conflict.resolver(inputFile,target,()=>undefined,true)))
      .toContain('from "sysroot-proc_macro"');
    expect(readFileSync(join(src,"../sys/proc_macro/src/lib.rs"),"utf8")).toBe("pub struct TokenStream(String);");
  });
});

test("upstream AtomicU64 cfg and nested reexports preserve shared counter identity",async()=>{
  const file=join(process.cwd(),"compiler/rustc_data_structures/src/sync.rs");
  const consumer=join(process.cwd(),"compiler/rustc_middle/src/mir/interpret/mod.rs");
  const source=readFileSync(file,"utf8");
  const selection=source.match(/^pub use self::atomic::AtomicU64;$/m)![0]+"\n"+
    source.slice(source.indexOf("mod atomic {"),source.indexOf("mod mode {"));
  const counter=`use rustc_data_structures::sync::AtomicU64;
use std::sync::atomic::Ordering;
pub fn counter() -> AtomicU64 { AtomicU64::new(1) }
pub fn increment(counter: &AtomicU64) -> u64 { counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed) }
pub fn read(counter: &AtomicU64) -> u64 { counter.load(Ordering::SeqCst) }`;
  await fixture({},async(_,out)=>{
    const index=moduleIndex("compiler",out);
    const render=(file:string,input:string)=>translateItems(input,"compat",index.resolver(file,index.target(file),()=>undefined,true));
    const sync=render(file,selection);
    expect(sync).toContain("export import AtomicU64 = atomic.AtomicU64;");
    expect(sync).not.toContain("portable_atomic");
    const ts=render(consumer,counter);
    expect(ts).toContain("counter.fetch_add(1,");
    const outputs=new Map([[file,sync],[consumer,ts]]);
    for (const [name,content] of outputs) await Bun.write(index.target(name),content);
    await index.writePaths(outputs);
    const {AtomicU64}=await import(index.target(file));
    const {counter:create,read,increment}=await import(index.target(consumer));
    const shared=create();
    expect(shared).toBeInstanceOf(AtomicU64);
    expect(increment(shared)).toBe(1n);
    expect(read(shared)).toBe(2n);
    const worker=join(out,"worker.ts");
    await Bun.write(worker,`
      import {AtomicU64} from "./rustc_data_structures/src/sync";
      import {increment} from "./rustc_middle/src/mir/interpret/mod";
      self.onmessage=({data})=>{
        const counter=AtomicU64.fromShared(data);
        for(let i=0;i<10000;i++) increment(counter);
        postMessage("done");
      };`);
    // QEMU x64 Bun occasionally failed to resolve the temporary Worker
    // entry in the full suite. Supply both workers the same in-memory code.
    const entry=await Bun.build({entrypoints:[worker],target:"bun"});
    expect(entry.success).toBe(true);
    const url=URL.createObjectURL(entry.outputs[0]);
    const workers=[new Worker(url),new Worker(url)];
    try {
      await Promise.all(workers.map(w=>new Promise<void>((resolve,reject)=>{
        w.onmessage=()=>resolve();
        w.onerror=e=>reject(new Error(e.message));
        w.postMessage(shared.sharedBuffer());
      })));
      expect(read(shared)).toBe(20002n);
    } finally {
      for (const w of workers) w.terminate();
      URL.revokeObjectURL(url);
    }
    expect(()=>render(consumer,counter.replace("fetch_add","unknown"))).toThrow("尚未實作 AtomicU64");
    expect(()=>render(consumer,counter.replace("::Relaxed","::Wrong"))).toThrow();
  });
},120000);

test("atomic compatibility bindings require a standard path and the selected target capability",async()=>{
  const input="use std::sync::atomic::AtomicU64 as Counter; pub fn fresh() -> Counter { Counter::from(1) }";
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":input,
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"\n[dependencies]\ncore={path="../core"}',
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/std/src/lib.rs":"pub mod sync { pub use core::sync::atomic; }",
    "../sys/core/src/lib.rs":'pub mod sync { pub mod atomic { #[cfg(target_has_atomic="64")] pub struct AtomicU64(u64); } }',
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    const render=(cfg:Set<string>)=>{
      const index=moduleIndex(src,out,cfg,undefined,join(src,"../sys"));
      return translateItems(input,"compat",index.resolver(file,index.target(file),()=>undefined,true));
    };
    for (const arch of ["x64","arm64"]) expect(render(hostCfg(arch))).toContain("AtomicU64 as Counter");
    const cfg=hostCfg();
    cfg.delete("target_has_atomic=64");
    expect(()=>render(cfg)).toThrow();
    const local="mod std { pub mod sync { pub mod atomic { pub enum AtomicU64 { Other } } } } "+input;
    await Bun.write(file,local);
    expect(render(hostCfg())).not.toContain("@rc2ts/compat");
  });
});

test("atomic ordering variants support direct, renamed and block glob imports",async()=>{
  const direct=readFileSync("compiler/rustc_const_eval/src/const_eval/eval_queries.rs","utf8").split("\n")[0];
  const input=direct+`
use std::sync::atomic::Ordering::Release as Publish;
use std::sync::atomic::Ordering;
pub fn relaxed() -> Ordering { Relaxed }
pub fn publish() -> Ordering { Publish }
pub fn acquire() -> Ordering { use std::sync::atomic::Ordering::*; Acquire }`;
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":input,
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"',
    "../sys/std/src/lib.rs":"pub mod sync { pub mod atomic { pub enum Ordering { Relaxed, Release, Acquire, AcqRel, SeqCst } } }",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    for (const library of [undefined,join(src,"../sys")]) {
      const index=moduleIndex(src,join(out,library?"library":"external"),hostCfg(),undefined,library);
      const dest=index.target(file);
      const ts=translateItems(input,"compat",index.resolver(file,dest,()=>undefined,true));
      await index.writePaths(new Map([[file,ts]]));
      await Bun.write(dest,ts);
      const api=await import(dest);
      expect([api.relaxed(),api.publish(),api.acquire()]).toEqual([0,1,2]);
    }
  });
});

test("imported u64 constants reach atomic methods without number rounding",async()=>{
  const input=`use limits::MAX;
use std::sync::atomic::{AtomicU64, Ordering};
pub fn maximum(counter: &AtomicU64) -> u64 { counter.fetch_max(MAX, Ordering::SeqCst) }
pub fn fresh() -> AtomicU64 { AtomicU64::new(0x8000_0000_0000_0001u64) }`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nlimits="1"',
    "src/lib.rs":input,
    "../limits/Cargo.toml":'[package]\nname="limits"\nversion="1.0.0"\nedition="2024"',
    "../limits/src/lib.rs":"pub const MAX: u64 = 18_446_744_073_709_551_615u64;",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),index=moduleIndex(src,out,hostCfg(),undefined,undefined,[join(src,"../limits")]);
    const target=index.target(file);
    const render=(code:string)=>translateItems(code,"compat",index.resolver(file,target,()=>undefined,true));
    const ts=render(input);
    expect(ts).toContain("0x8000_0000_0000_0001n");
    await index.writePaths(new Map([[file,ts]]));
    await Bun.write(target,ts);
    const api=await import(target);
    const counter=api.fresh();
    expect(api.maximum(counter)).toBe(0x8000_0000_0000_0001n);
    expect(api.maximum(counter)).toBe(0xffff_ffff_ffff_ffffn);
    expect(()=>render(input.replace("0x8000_0000_0000_0001u64","18446744073709551616u64"))).toThrow("整數常值");
  });
});

test("translation picks test-only owners without exposing dev dependencies in the library",async()=>{
  const input=`use helper::Outcome;
#[cfg(test)]
pub fn test_outcome_is_successful(outcome: Outcome) -> bool {
    if outcome == Outcome::Successful { true } else { false }
}`;
  await fixture({
    "demo/Cargo.toml":manifest+'\n[dev-dependencies]\nhelper={path="../helper"}\n[features]\njit=[]',
    "demo/src/lib.rs":'#[cfg(test)] mod checks; #[cfg(feature="jit")] mod optimize; pub enum CompilationMode { StandardCompilation, ExperimentalCompilation }',
    "demo/src/checks.rs":input,
    "demo/src/optimize.rs":'#[cfg(feature="jit")] pub enum OptimizationLevel { Disabled, Performance, MinimumSize }',
    "demo/tests/validation.rs":input,
    "helper/Cargo.toml":'[package]\nname="helper"\nedition="2024"',
    "helper/src/lib.rs":"pub enum Outcome { Successful, Aborted, MissingInput }",
  },async(src,out)=>{
    const options=sourceOptions(["--tests","--feature=demo:jit"]);
    const index=moduleIndex(src,out,hostCfg(),undefined,undefined,undefined,undefined,undefined,undefined,options.targets);
    const lib=join(src,"demo/src/lib.rs"),unit=join(src,"demo/src/checks.rs"),testRoot=join(src,"demo/tests/validation.rs");
    expect(index.resolvePath(lib,["helper","Outcome"])).toBeUndefined();
    expect(index.resolvePath(unit,["crate"])?.file).toBe(lib);
    expect(index.resolvePath(testRoot,["crate"])?.file).toBe(testRoot);
    expect(index.resolvePath(testRoot,["demo","CompilationMode"])?.file).toBe(lib);
    expect(index.resolvePath(lib,["optimize","OptimizationLevel"])?.file).toBe(join(src,"demo/src/optimize.rs"));
    expect(index.resolver(lib,index.target(lib),()=>undefined,true).cfg?.has("test")).toBe(false);
    for (const file of [unit,testRoot]) {
      expect(index.resolver(file,index.target(file),()=>undefined,true).cfg?.has("test")).toBe(true);
      expect(index.resolvePath(file,["helper","Outcome"])?.file).toBe(join(src,"helper/src/lib.rs"));
    }
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      expect(await translateTree(src,dest,arch,options)).toEqual({written:5,errors:[]});
      for (const file of [unit,testRoot]) {
        const target=join(dest,relative(src,file).replace(/\.rs$/,".ts"));
        const before=readFileSync(target,"utf8");
        await translateFile(file,undefined,{source:src,dest},arch,options);
        expect(readFileSync(target,"utf8")).toBe(before);
        const api=await import(target);
        expect([0,1,2].map(api.test_outcome_is_successful)).toEqual([true,false,false]);
      }
    }
  });
});

test("shared integration modules keep their selected crate and super paths",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"pub enum State { Ready, Pending }",
    "tests/a.rs":"pub struct First; mod shared;",
    "tests/b/main.rs":'pub struct Second; #[path="../shared/mod.rs"] mod shared;',
    "tests/shared/mod.rs":"use super::*;",
  },async(src,out)=>{
    const index=(...options:string[])=>moduleIndex(src,out,hostCfg(),undefined,undefined,undefined,undefined,undefined,undefined,sourceOptions(options).targets);
    const shared=join(src,"tests/shared/mod.rs");
    expect(()=>index("--tests").resolvePath(shared,["super"])).toThrow("多個測試入口");
    for (const [entry,name] of [["tests/a.rs","First"],["tests/b/main.rs","Second"]]) {
      const chosen=index("--test-entry="+entry);
      expect(chosen.resolvePath(shared,["super",name])?.file).toBe(join(src,entry));
      expect(chosen.resolvePath(shared,["crate"])?.file).toBe(join(src,entry));
    }
    expect(()=>index("--test-entry=missing.rs")).toThrow("找不到已啟用的測試入口");
    expect(()=>sourceOptions(["--test-entry=a.rs","--test-entry=b.rs"])).toThrow("單一");
    const unit=index("--test-entry=src/lib.rs");
    const lib=join(src,"src/lib.rs");
    expect(unit.resolver(lib,unit.target(lib),()=>undefined).cfg?.has("test")).toBe(true);
  });
});

test("upstream unit, integration and JIT module paths resolve in translation profiles",()=>{
  const root=join(process.cwd(),"compiler"),out=mkdtempSync(join(tmpdir(),"rc2ts-profiles-"));
  try {
    const tests=[
      "rustc_span/src/source_map/tests.rs","rustc_serialize/src/opaque/tests.rs",
      "rustc_resolve/src/rustdoc/tests.rs","rustc_parse/src/parser/tests.rs",
      "rustc_parse/src/parser/tokenstream/tests.rs","rustc_ast_pretty/src/pprust/tests.rs",
      "rustc_data_structures/src/graph/vec_graph/tests.rs","rustc_errors/src/json/tests.rs",
      "rustc_lexer/src/tests.rs","rustc_middle/src/dep_graph/serialized/tests.rs",
      "rustc_mir_transform/src/coverage/tests.rs","rustc_transmute/src/layout/dfa/tests.rs",
    ];
    const suite="rustc_pattern_analysis/tests/";
    const cases=["complexity","exhaustiveness","intersection"].map(name=>suite+name+".rs");
    const options=sourceOptions(["--compiler-targets","--test-entry="+cases[2],"--feature=rustc_codegen_cranelift:jit"]);
    const index=moduleIndex(root,out,hostCfg(),undefined,undefined,undefined,undefined,undefined,undefined,options.targets);
    for (const path of [...tests,...cases]) {
      const file=join(root,path);
      const entry=cases.includes(path) ? file : join(root,path.split("/")[0],"src/lib.rs");
      expect(index.resolvePath(file,["self"])?.file).toBe(file);
      expect(index.resolvePath(file,["crate"])?.file).toBe(entry);
      expect(index.resolver(file,index.target(file),()=>undefined,true).cfg?.has("test")).toBe(true);
    }
    expect(index.resolvePath(join(root,suite,"common/mod.rs"),["super","check"])?.file).toBe(join(root,cases[2]));
    const jit=join(root,"rustc_codegen_cranelift/src/driver/jit.rs");
    expect(index.resolvePath(jit,["super"])?.file).toBe(join(root,"rustc_codegen_cranelift/src/driver/mod.rs"));
    expect(index.resolver(jit,index.target(jit),()=>undefined,true).cfg?.has("feature=jit")).toBe(true);
    const clif=join(root,"rustc_codegen_cranelift");
    const script=join(clif,"scripts/cargo-clif.rs");
    expect(index.resolvePath(script,["crate"])?.file).toBe(script);
    expect(index.resolvePath(script,["self","rustflags_from_env"])?.kind).toBe("fn");
    expect(index.resolvePath(join(clif,"example/example.rs"),["mini_core","Option"])?.file)
      .toBe(join(clif,"example/mini_core.rs"));
    const hello=join(clif,"example/mini_core_hello_world.rs");
    expect(index.resolvePath(hello,["mini_core","Option"])?.file).toBe(join(clif,"example/mini_core.rs"));
    expect(index.resolvePath(hello,["global_asm"])?.kind).toBe("macro");
    expect(index.resolvePath(hello,["global_asm"])?.file).toBe(join(clif,"example/mini_core.rs"));
    for (const name of ["core","std","alloc"]) expect(index.resolvePath(hello,["",name])).toBeUndefined();
    const allocExample=join(root,"rustc_codegen_gcc/example/alloc_example.rs");
    expect(index.resolvePath(allocExample,["alloc","boxed","Box"])?.external).toEqual(["alloc","boxed","Box"]);
    expect(index.resolvePath(allocExample,["core"])?.external).toEqual(["core"]);
    expect(index.resolvePath(allocExample,["std"])).toBeUndefined();
    const program=join(root,"rustc_codegen_gcc/build_system/src/unwinding_difftest/program");
    expect(index.resolvePath(join(program,"main.rs"),["self","print_log"])?.file).toBe(join(program,"prelude.rs"));
    expect(index.resolvePath(join(program,"prelude.rs"),["self","main"])?.kind).toBe("fn");
  } finally {
    rmSync(out,{recursive:true,force:true});
  }
},120000);

test("joined source fragments share one crate scope during translation",async()=>{
  expect(isSourceOption("--compiler-targets")).toBe(true);
  expect(isSourceOption("--fragments=head.rs,tail.rs")).toBe(true);
  await fixture({
    "head.rs":"mod data; use data::Point as Position; use data::*;",
    "tail.rs":"pub type CurrentPosition = Position; pub type PreviousPosition = Position; pub type Location = Point;",
    "data.rs":"pub struct Point { pub coordinate: u32 }",
    "other.rs":"pub struct Other;",
  },async(src,out)=>{
    const make=(...args:string[])=>moduleIndex(src,out,hostCfg(),undefined,undefined,undefined,undefined,
      undefined,undefined,sourceOptions(["--fragments=head.rs,tail.rs",...args]).targets);
    const m=make(),file=join(src,"tail.rs"),data=join(src,"data.rs");
    expect(m.resolvePath(file,["crate"])?.file).toBe(join(src,"head.rs"));
    expect(m.resolvePath(file,["self","Position"])?.file).toBe(data);
    expect(m.resolvePath(data,["super","CurrentPosition"])?.kind).toBe("type");
    const ts=translateItems(readFileSync(file,"utf8"),"compat",m.resolver(file,m.target(file),()=>undefined,true));
    expect(ts).toContain("export type CurrentPosition = Position;");
    expect(ts).toContain("export type PreviousPosition = Position;");
    expect(ts).toContain("Point as Position");
    expect(ts).toContain("import type { Point as Position, Point }");
    expect(()=>make("--fragments=other.rs,tail.rs")).toThrow("入口重複");
    expect(()=>make("--root=tail.rs")).toThrow("入口重複");
    expect(()=>make("--fragments=other.rs,../outside.rs")).toThrow("需要 --fragments");
  });
});

test("disabled test features and architecture restrictions cannot fall back to library bindings",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[features]\nextra=[]\n[[test]]\nname="optional"\nrequired-features=["extra"]',
    "src/lib.rs":"pub enum State { Pending, Done }",
    "tests/optional.rs":"pub enum FeatureCase { Pending, Done }",
    "tools/check.rs":"//@ only-x86_64\nmod detail;",
    "tools/detail.rs":"use super::*;",
  },async(src,out)=>{
    const options=sourceOptions(["--tests","--root=tools/check.rs"]);
    const index=(arch:string)=>moduleIndex(src,out,hostCfg(arch),undefined,undefined,undefined,undefined,undefined,undefined,options.targets);
    const arm=index("arm64"),x64=index("x64");
    const testFile=join(src,"tests/optional.rs"),tool=join(src,"tools/check.rs");
    await expect(translateFile(testFile,undefined,{source:src,dest:out},"arm64",options)).rejects.toThrow("缺少 feature extra");
    expect(()=>arm.resolvePath(tool,["crate"])).toThrow("僅支援 x86_64");
    expect(x64.resolvePath(join(src,"tools/detail.rs"),["super"])?.file).toBe(tool);
  });
});

test("supplied lexer dependencies keep their compatibility bindings through Rust reexports",async()=>{
  const source=`use std::str::Chars as Scalars;
use renamed::{identifiers as chars, properties};
use properties::UnicodeEmoji;
pub struct Reader { pub chars: Scalars<'static> }
pub fn first(c: char) -> bool { chars::is_xid_start(c) }
pub fn rest(c: char) -> bool { chars::is_xid_continue(c) }
pub fn find(s: &str) -> Option<usize> { search::memchr(0xE2, s.as_bytes()) }`;
  const pkg=(name:string)=>'[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2024"';
  await fixture({
    "library/Cargo.toml":library+'\n[dependencies]\nunicode-ident="1"\nunicode-properties="1"',
    "library/src/lib.rs":"pub use unicode_ident as identifiers; pub use unicode_properties as properties;",
    "client/Cargo.toml":client+'\nsearch={package="memchr",version="1"}',
    "client/src/lib.rs":source,
    "../sys/core/Cargo.toml":pkg("core"),
    "../sys/core/src/lib.rs":"pub mod str { mod iter { pub struct Chars<'a> {} } pub use iter::Chars; }",
    "../sys/std/Cargo.toml":pkg("std"),
    "../sys/std/src/lib.rs":"pub use core::str;",
    "../registry/id/Cargo.toml":pkg("unicode-ident"),
    "../registry/id/src/lib.rs":"pub fn is_xid_start() {} pub fn is_xid_continue() {} pub fn extra() {} fn hidden() {}",
    "../registry/props/Cargo.toml":pkg("unicode-properties"),
    "../registry/props/src/lib.rs":"pub mod emoji { pub trait UnicodeEmoji {} } pub use emoji::UnicodeEmoji;",
    "../registry/search/Cargo.toml":pkg("memchr"),
    "../registry/search/src/lib.rs":"mod inner { pub fn memchr() {} } pub use inner::memchr;",
  },async(src,out)=>{
    const dirs=["id","props","search"].map(name=>join(src,"../registry",name));
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(src,join(out,arch),hostCfg(arch),undefined,join(src,"../sys"),dirs);
      const file=join(src,"client/src/lib.rs"),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined));
      const ts=run(source);
      for (const name of ["type Chars as Scalars","unicode_ident as chars","unicode_properties as properties","UnicodeEmoji","memchr as search"])
        expect(ts).toContain(name);
      expect(ts.match(/^import /gm)).toHaveLength(1);
      await Bun.write(target,ts);
      const api=await import(target);
      expect(api.first("中")).toBe(true);
      expect(api.first("🙂")).toBe(false);
      expect(api.rest("1")).toBe(true);
      expect(api.find("中🙂→")).toBe(7);
      expect(api.find("中🙂")).toBeNull();
      expect(run("use search;\n"+source).match(/memchr as search/g)).toHaveLength(1);
      expect(()=>run(source.replace("is_xid_start","extra"))).toThrow("外部模組成員尚未實作");
      expect(()=>run(source.replace("is_xid_start","hidden"))).toThrow("不可見");
      expect(()=>run(source.replace("is_xid_start","missing"))).toThrow("無法解析路徑");
    }
  });
});

test("edition type preludes respect no_std, opt-outs, shadowing and verified default parameters",async()=>{
  const pkg=(name:string,edition="2024")=>'[package]\nname="'+name+'"\nedition="'+edition+'"';
  const types=`pub type Values<T> = Vec<T>;
pub type Explicit<T> = Vec<T, std::alloc::Global>;
pub type Outcome<T> = Result<T, String>;`;
  await fixture({
    "modern/Cargo.toml":pkg("modern"),
    "modern/src/lib.rs":types,
    "old/Cargo.toml":pkg("old","2018"),
    "old/src/lib.rs":"pub type Old = Result<u8, u8>;",
    "bare/Cargo.toml":pkg("bare"),
    "bare/src/lib.rs":"#![no_std] mod inner;",
    "bare/src/inner.rs":"pub type Bare = Result<u8, u8>;",
    "off/Cargo.toml":pkg("off"),
    "off/src/lib.rs":"#![no_implicit_prelude] mod inner;",
    "off/src/inner.rs":"pub type Off = Result<u8, u8>;",
    "local/Cargo.toml":pkg("local"),
    "local/src/lib.rs":"pub struct String { pub n: u8 } pub type Local = String;",
    "../sys/std/Cargo.toml":pkg("std"),
    "../sys/core/Cargo.toml":pkg("core"),
    "../sys/core/src/lib.rs":`pub enum Result<T,E> { Ok(T), Err(E) }
pub mod prelude { pub mod rust_2024 { pub use crate::Result; } }`,
    "../sys/std/src/lib.rs":`pub mod alloc { pub struct Global; }
pub mod vec {
    use crate::alloc::Global;
    pub struct Vec<T, #[stable(feature="test")] A: Allocator = Global> {}
}
pub struct String;
pub mod prelude {
    pub mod rust_2018 { pub use core::Result; }
    pub mod rust_2024 { pub use core::Result; pub use crate::{String, vec::Vec}; }
}`,
  },async(src,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch);
      const index=moduleIndex(src,dest,hostCfg(arch),undefined,join(src,"../sys"));
      const render=(id:string,input?:string)=>{
        const file=join(src,id+".rs");
        return translateItems(input ?? readFileSync(file,"utf8"),"compat",index.resolver(file,index.target(file),()=>undefined,true));
      };
      const ts=render("modern/src/lib");
      expect(ts).toContain('from "sysroot-std/prelude/rust_2024"');
      expect(ts).toContain("export type Values<T> = Vec<T>");
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
      await index.writePaths(new Map([[join(src,"modern/src/lib.rs"),ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(readFileSync(join(dest,paths["type:sysroot-std::vec::Vec"][0]),"utf8")).toContain('A = import("type:sysroot-std::alloc::Global").Global');
      expect(paths["type:sysroot-std::alloc::Global"]).toBeDefined();
      expect(render("old/src/lib")).toContain("sysroot-std/prelude/rust_2018");
      expect(render("bare/src/inner")).toContain("sysroot-core/prelude/rust_2024");
      expect(render("local/src/lib")).not.toContain("prelude");
      expect(render("modern/src/lib","pub type Same<String> = String;")).not.toContain("prelude");
      for (const id of ["old/src/lib","bare/src/inner","off/src/inner"])
        expect(()=>render(id,"pub type Bad = String;")).toThrow("無法解析型別");
      expect(()=>render("off/src/inner")).toThrow("無法解析型別");
      for (const ty of ["Vec","Vec<u8,u8,u8>","Result<u8>","std::vec::Vec"])
        expect(()=>render("modern/src/lib","pub type Bad = "+ty+";")).toThrow("套件型別參數");
    }
  });
});

test("imported types count leading lifetimes separately from nested type arguments",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"use std::borrow::Cow;",
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod borrow { pub enum Cow<'a, B: ?Sized + 'a> { Owned(B) } pub struct Pair<'a, 'b, T> { inner: T } }",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),m=moduleIndex(src,out,hostCfg(),undefined,join(src,"../sys"));
    const run=(ty:string)=>translateItems("use std::borrow::Cow; pub type Value = "+ty+";","compat",
      m.resolver(file,m.target(file),()=>undefined,true));
    expect(run("Cow<'static, str>")).toContain("export type Value = Cow<unknown, str>;");
    expect(run("std::borrow::Pair<'_, '_, Cow<'static, str>>")).toContain('import("sysroot-std/borrow").Pair<unknown, unknown, Cow<unknown, str>>');
    for (const invalid of ["Cow<str>","Cow<'_, '_, str>","Cow<str, '_>","std::borrow::Pair<'_, Cow<'_, str>>"])
      expect(()=>run(invalid)).toThrow("生命週期參數");
  });
});

test("UTF-8 triple patterns preserve upstream control characters and emoji on both targets",async()=>{
  const file=join(process.cwd(),"compiler/rustc_ast/src/util/unicode.rs");
  const rs=readFileSync(file,"utf8");
  await fixture({"placeholder.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex("compiler",join(out,arch),hostCfg(arch)),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(()=>run(rs.replace("0xE2, bytes","0xF0, bytes"))).toThrow("起始位元組");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const {TEXT_FLOW_CONTROL_CHARS:chars,contains_text_flow_control_chars:has}=await import(target);
      expect(chars.join("")).toBe("\u202a\u202b\u202d\u202e\u2066\u2067\u2068\u202c\u2069");
      const hits:number[]=[];
      for (let cp=0x2000;cp<=0x2fff;cp++) if (has("中👩🏽‍💻€→\0"+String.fromCodePoint(cp)+"👨‍👩‍👧‍👦")) hits.push(cp);
      expect(hits).toEqual([0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069]);
      expect(has("")).toBe(false);
      expect(has("→".repeat(5000)+"\u2066")).toBe(true);
    }
  });
});

test("complete LLVM trait conversion namespaces execute every upstream conversion",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_llvm/src/llvm/conversions.rs");
  const rs=readFileSync(file,"utf8");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex("compiler",join(out,arch),hostCfg(arch)),target=m.target(file);
      const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("import Self = llvm__debuginfo.DebugEmissionKind;");
      expect(()=>render(rs.replace("Self::Hidden","Self::Bad"))).toThrow("Self");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      for (const [name,values] of Object.entries({
        Visibility:[1,2,0],IntPredicate:Array.from({length:10},(_,i)=>i+32),
        RealPredicate:Array.from({length:16},(_,i)=>i),AtomicRmwBinOp:Array.from({length:11},(_,i)=>i),
        AtomicOrdering:[2,5,4,6,7],DebugEmissionKind:[0,3,2,1,1],
      })) expect(values.map((_,i)=>api[name+"FromGeneric"].from_generic(i))).toEqual(values);
    }
  });
},60000);

test("constant MIR projections use arrows only without early references",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/mir/mod.rs");
  const rs=`use rustc_middle::mir;
pub fn call_source() -> mir::CallSource { mir::CallSource::Use }
pub fn shared_borrow() -> mir::Mutability { mir::Mutability::Not }
pub fn negate() -> mir::UnOp { mir::UnOp::Neg }
pub fn argument() -> mir::LocalKind { mir::LocalKind::Arg }`;
  await fixture({"empty.rs":""},async(_,out)=>{
    const m=moduleIndex("compiler",out),target=m.target(file);
    const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts.match(/=> mir\./g)).toHaveLength(4);
    expect(render(rs.replace("pub fn call_source","pub fn before() -> mir::CallSource { call_source() } pub fn call_source")))
      .toContain("function call_source()");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect([api.call_source(),api.shared_borrow(),api.negate(),api.argument()]).toEqual([3,0,1,1]);
  });
});

test("metadata forwards verified functions, types and enums through one module",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/metadata.rs");
  const avr=join(process.cwd(),"compiler/rustc_target/src/spec/base/avr.rs");
  const source=readFileSync(file,"utf8");
  const input=source.match(/use rustc_target::spec::\{[^}]+\};/)![0]+"\n"+source.match(/fn macho_is_arm64e[^}]+}/)![0];
  const body="export function ef_avr_arch(cpu:string) { return cpu.length; }";
  await fixture({"empty.rs":""},async(_,out)=>{
    const m=moduleIndex("compiler",out),target=m.target(file);
    const ts=translate(input,target,m.resolver(file,target,p=>p===avr ? body : undefined,true));
    expect(ts).toContain('import { CfgAbi, LlvmAbi, Os, RelocModel, type Target, ef_avr_arch } from "rustc_target/spec";');
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
    await Bun.write(m.target(avr),body);
    await Bun.write(target,ts+"\nexport { macho_is_arm64e, ef_avr_arch };");
    await m.writePaths(new Map([[file,ts],[avr,body]]));
    const api=await import(target);
    expect(api.macho_is_arm64e({llvm_target:"arm64e-apple"})).toBe(true);
    expect(api.macho_is_arm64e({llvm_target:"x86_64"})).toBe(false);
    expect(api.ef_avr_arch("cpu")).toBe(3);
    const paths=async()=> (await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const config=await paths();
    expect(readFileSync(join(out,config["rustc_target/spec"][0]),"utf8")).toContain("export type { Target }");
    const next=moduleIndex("compiler",out);
    await next.writePaths(new Map([[file,"export type Other = number;"]]),true);
    expect((await paths())["rustc_target/spec"]).toBeUndefined();
  });
},30000);

test("lexer group imports resolve char slices through rustc_ast on both targets",async()=>{
  const root=join(process.cwd(),"compiler");
  const lib=join(root,"rustc_ast/src/util/unicode.rs"),file=join(root,"rustc_parse/src/lexer/mod.rs");
  const lexer=readFileSync(file,"utf8");
  const rs=lexer.match(/^use rustc_ast::util::unicode::.*$/m)![0]+
    "\npub fn lint_unicode_text_flow(content: &str) -> bool { "+lexer.match(/contains_text_flow_control_chars\(content\)/)![0]+" }"+
    "\npub fn is_text_flow_control_char(c: char) -> bool { "+lexer.match(/TEXT_FLOW_CONTROL_CHARS\.contains\(&c\)/)![0]+" }";
  await fixture({"placeholder.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex(root,join(out,arch),hostCfg(arch)),target=m.target(file);
      const provider=translate(readFileSync(lib,"utf8"),m.target(lib),m.resolver(lib,m.target(lib),()=>undefined,true));
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===lib ? provider : undefined,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).not.toContain("@rc2ts/compat");
      expect(ts).toContain("TEXT_FLOW_CONTROL_CHARS.includes(c)");
      expect(run(rs.replace("CHARS,","CHARS as Controls,").replace("TEXT_FLOW_CONTROL_CHARS.","Controls."))).toContain("Controls.includes(c)");
      expect(()=>run(rs.replace("c: char","c: bool"))).toThrow("需要 char");
      expect(()=>run(rs.replace("{ TEXT_FLOW","{ let c = true; TEXT_FLOW"))).toThrow("需要 char");
      expect(()=>run(rs.replace("{ TEXT_FLOW","{ let TEXT_FLOW_CONTROL_CHARS = true; TEXT_FLOW"))).toThrow("字元切片");
      await Bun.write(m.target(lib),provider);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[lib,provider],[file,ts]]));
      const api=await import(target);
      const hits:string[]=[];
      for (let cp=0x2000;cp<=0x2fff;cp++) {
        const c=String.fromCodePoint(cp);
        if (api.is_text_flow_control_char(c)) hits.push(c);
        expect(api.lint_unicode_text_flow("中文👩🏽‍💻"+c)).toBe(api.is_text_flow_control_char(c));
      }
      expect(hits.join("")).toBe("\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069");
      expect(api.is_text_flow_control_char("🙂")).toBe(false);
    }
  });
});

test("public use forwards constant enum projections but rejects non-function exports",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"mod hidden; pub use hidden::{call_source, other};",
    "src/hidden.rs":"pub fn other() -> bool { true } pub fn call_source() -> mir::CallSource { mir::CallSource::Use }",
  },async(src,out)=>{
    const file=join(src,"src/hidden.rs");
    const path=async(ts:string)=>{
      const m=moduleIndex(src,out);
      await m.writePaths(new Map([[file,ts+"\nexport function other() { return true; }"]]));
      const config=await Bun.file(join(out,"tsconfig.json")).json();
      return config.compilerOptions.paths["demo::call_source"];
    };
    const arrow="export const call_source = (): mir.CallSource => mir.CallSource.Use;";
    expect(await path(arrow)).toEqual(["./src/hidden.ts"]);
    expect(await path(arrow.replace("mir.CallSource.Use","mir.Other.Use"))).toBeUndefined();
    expect(await path("export const call_source = 3;")).toBeUndefined();
    expect(await path("export type call_source = () => mir.CallSource;")).toBeUndefined();
  });
});

test("static slice fields retain the imported Symbol and only need type imports",async()=>{
  const file=join(process.cwd(),"compiler/rustc_attr_parsing/src/template.rs");
  const source=readFileSync(file,"utf8");
  const rs=source.match(/^use rustc_span::Symbol;/m)![0]+"\n"+
    source.slice(source.indexOf("/// A template"),source.indexOf("impl AttributeTemplate"));
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex("compiler",join(out,arch),hostCfg(arch)),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("export declare class AttributeTemplate");
      expect(ts).toContain("public list: Option<$static<[$static<str>]>>");
      expect(ts).toContain("public one_of: $static<[Symbol]>");
      expect(ts).toContain("public docs: Option<$static<str>>");
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
      expect(()=>run(rs.replace("[Symbol]","[Missing]"))).toThrow("無法解析型別 Missing");
      expect(run(rs.replace("&'static [Symbol]","&[Symbol]"))).toContain("one_of: readonly Symbol[]");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(out,arch,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["@rc2ts/compat"][0]).toEndWith("/src/compat.ts");
      expect(paths["rustc_attr_parsing::AttributeTemplate"]).toEqual(["./rustc_attr_parsing/src/template.ts"]);
    }
  });
});

test("tuple slices resolve imported names and keep both levels read-only",()=>{
  const source=`use rustc_span::Symbol;
pub struct Features {
    pub feature_pairs: &[(Symbol, Symbol)],
    pub feature_names: &[&str],
    pub feature_bytes: &[u8],
}`;
  const ts=translateItems(source,"./compat");
  expect(ts).toContain("feature_pairs: readonly (readonly [Symbol, Symbol])[]");
  expect(ts).toContain("feature_names: readonly str[]");
  expect(ts).toContain("feature_bytes: readonly u8[]");
  expect(()=>translateItems(source.replace(", Symbol)",", Missing)"),"./compat")).toThrow("無法解析型別 Missing");
});

test("rustc_ast namespace forwards cross-crate AttrId alongside AttrStyle values",async()=>{
  const file=join(process.cwd(),"compiler/rustc_builtin_macros/src/autodiff.rs");
  const rs=`pub fn outer_normal_attr(
    kind: rustc_ast::NormalAttr,
    id: rustc_ast::AttrId,
    attribute: rustc_ast::Attribute,
) -> rustc_ast::AttrStyle {
    let style = rustc_ast::AttrStyle::Outer;
    style
}`;
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex("compiler",dest,hostCfg(arch)),target=m.target(file);
      const ts=translate(rs,target,m.resolver(file,target,()=>undefined,true));
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts.match(/^import .*$/gm)).toEqual(['import * as rustc_ast from "rustc_ast";']);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const body=(key:string)=>readFileSync(join(dest,paths[key][0]),"utf8");
      expect(body("rustc_ast")).toContain('export type * from "types/rustc_ast";');
      expect(body("types/rustc_ast")).toContain('export type { AttrId } from "type:rustc_span::AttrId";');
      expect(body("types/rustc_ast")).toContain('export type { Attribute } from "type:rustc_ast::ast::Attribute";');
      expect((await import(target)).outer_normal_attr({},{},{})).toBe(0);
    }
  });
});

test("mixed type and enum module aliases respect visibility, arity and incremental erasure",async()=>{
  const source=`use renamed as geometry;
pub fn select_direction(value: geometry::Coordinate<'_, bool>) -> geometry::Direction {
    geometry::Direction::North
}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod hidden; pub use hidden::{Point as Coordinate, Direction}; pub(crate) use hidden::Secret;",
    "library/src/hidden.rs":"pub struct Point<'a, T> { pub x: &'a T } pub enum Direction { North, South } pub struct Secret {}",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const config=()=>Bun.file(join(out,"tsconfig.json")).json();
    async function emit(code:string) {
      await Bun.write(file,code);
      const m=moduleIndex(src,out),target=m.target(file);
      const ts=translate(code,target,m.resolver(file,target,()=>undefined,true));
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]),true);
      return ts;
    }
    expect(await emit(source)).toContain('import * as geometry from "library";');
    const paths=(await config()).compilerOptions.paths;
    expect(readFileSync(join(out,paths["types/library"][0]),"utf8")).toContain("Point as Coordinate");
    expect((await import(join(out,"app/src/lib.ts"))).select_direction({})).toBe(0);
    await expect(emit(source.replace("Coordinate<'_, bool>","Secret"))).rejects.toThrow("項目不可見");
    await expect(emit(source.replace("<'_, bool>","<'_>"))).rejects.toThrow("型別參數");
    await expect(emit(source.replace("<'_, bool>","<bool>"))).rejects.toThrow("生命週期");
    await emit(source.replace("value: geometry::Coordinate<'_, bool>",""));
    const next=(await config()).compilerOptions.paths;
    expect(next["types/library"]).toBeUndefined();
    expect(next["type:library::hidden::Point"]).toBeUndefined();
  });
});

test("incremental compiler type namespaces retain only live consumers",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub struct Left {} pub struct Right {} pub enum Choice { First, Second }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":"pub mod left; pub mod right;",
    "app/src/left.rs":"",
    "app/src/right.rs":"",
  },async(src,out)=>{
    const update=async(side:string,type?:string)=>{
      const file=join(src,"app/src/"+side+".rs");
      const rs=type ? `pub fn choose_${side}(value: renamed::${type}) -> renamed::Choice { renamed::Choice::First }`
        : "pub fn done(value: bool) -> bool { value }";
      await Bun.write(file,rs);
      const m=moduleIndex(src,out),target=m.target(file);
      const ts=translate(rs,target,m.resolver(file,target,()=>undefined,true));
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]),true);
      return (await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    };
    await update("left","Left");
    const both=await update("right","Right");
    const body=()=>readFileSync(join(out,both["types/library"][0]),"utf8");
    expect(body()).toContain("Left");
    expect(body()).toContain("Right");
    const one=await update("left");
    expect(one["type:library::Left"]).toBeUndefined();
    expect(body()).not.toContain("Left");
    expect(body()).toContain("Right");
    expect(readFileSync(join(out,one.library[0]),"utf8")).toContain('export type * from "types/library";');
    const empty=await update("right");
    expect(empty["types/library"]).toBeUndefined();
    expect(empty.library).toBeUndefined();
  });
});

test("an imported parent type remains bound when only a child needs an enum value",async()=>{
  const rs=`use renamed as geometry;
pub fn orientation(origin: geometry::Point) -> geometry::axis::Direction {
    geometry::axis::Direction::South
}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub struct Point {} pub mod axis;",
    "library/src/axis.rs":"pub enum Direction { North, South }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":rs,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    const m=moduleIndex(src,out),target=m.target(file);
    const ts=translate(rs,target,m.resolver(file,target,()=>undefined,true));
    expect(ts).toContain('import type * as geometry from "types/library";');
    expect(ts).toContain('import * as geometry__axis from "library/axis";');
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    expect((await import(target)).orientation({})).toBe(1);
  });
});

test("rustc target feature slices reach SSA despite an unrelated enum glob",async()=>{
  const root=join(process.cwd(),"compiler");
  const lib=join(root,"rustc_target/src/target_features.rs"),file=join(root,"rustc_codegen_ssa/src/target_features.rs");
  const input=readFileSync(lib,"utf8").match(/^pub const RUSTC_SPECIFIC_FEATURES:.*$/m)![0];
  const call=readFileSync(file,"utf8").match(/RUSTC_SPECIFIC_FEATURES\.contains\(&base_feature\)/)![0];
  const rs="use rustc_target::target_features::RUSTC_SPECIFIC_FEATURES;\npub fn is_rustc_specific_feature(base_feature: &str) -> bool { "+call+" }";
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex(root,join(out,arch),hostCfg(arch)),target=m.target(file);
      const provider=translate(input,m.target(lib),m.resolver(lib,m.target(lib),()=>undefined,true));
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===lib ? provider : undefined,true));
      const ts=run(rs);
      expect(similarity(input,provider)).toBeGreaterThanOrEqual(0.6);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(provider).toContain('readonly string[] = ["crt-static"]');
      expect(ts).toContain("RUSTC_SPECIFIC_FEATURES.includes(base_feature)");
      expect(()=>run(rs.replace("&str","char"))).toThrow("需要 &str");
      await Bun.write(m.target(lib),provider);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[lib,provider],[file,ts]]));
      const api=await import(target);
      expect(["crt-static","neon","sse","中文👩🏽‍💻"].map(api.is_rustc_specific_feature)).toEqual([true,false,false,false]);
    }
  });
});

test("string slices preserve raw Unicode literals and reject a glob shadowing str",async()=>{
  const constant=`pub const FEATURES: &'static [&'static str] = &["中👩🏽‍💻", r#"a"b"#, "x\\n",];`;
  const source="use renamed::FEATURES; pub fn has_feature(value: &str) -> bool { FEATURES.contains(&value) }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":constant,
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const lib=join(src,"library/src/lib.rs"),file=join(src,"app/src/lib.rs");
    const m=moduleIndex(src,out),target=m.target(file);
    const provider=translate(constant,m.target(lib),m.resolver(lib,m.target(lib),()=>undefined,true));
    const run=(index:ReturnType<typeof moduleIndex>)=>translate(source,target,index.resolver(file,target,p=>p===lib ? provider : undefined,true));
    const ts=run(m);
    await Bun.write(m.target(lib),provider);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[lib,provider],[file,ts]]));
    const api=await import(target);
    expect(["中👩🏽‍💻",'a"b',"x\n","x"].map(api.has_feature)).toEqual([true,true,true,false]);
    await Bun.write(lib,"mod shadow { pub struct str {} } use shadow::*; "+constant);
    expect(()=>run(moduleIndex(src,out))).toThrow("字串切片");
  });
});

test("target feature group retains unit, tuple and record variants through a single runtime import",async()=>{
  const targetSource=readFileSync("compiler/rustc_target/src/target_features.rs","utf8");
  const consumer=readFileSync("compiler/rustc_codegen_ssa/src/target_features.rs","utf8");
  const input="use rustc_macros::StableHash;\nuse rustc_span::Symbol;\n"+
    targetSource.slice(targetSource.indexOf("pub const RUSTC_SPECIFIC_FEATURES:"),targetSource.indexOf("use Stability::*;"));
  const group=consumer.match(/^use rustc_target::target_features::.*$/m)![0];
  const call=consumer.match(/RUSTC_SPECIFIC_FEATURES\.contains\(&base_feature\)/)![0];
  const source=`use rustc_span::Symbol;
${group}
pub fn is_rustc_specific_feature(base_feature: &str) -> bool { ${call} }
pub fn stable_feature() -> Stability { Stability::Stable }
pub fn unstable_feature(feature: Symbol) -> Stability { Stability::Unstable(feature) }
pub fn cfg_stable_feature(feature: Symbol) -> Stability { Stability::CfgStableToggleUnstable(feature) }
pub fn internal_feature(reason: &str, target_modifier: bool, hard_error: bool) -> Stability {
    Stability::InternalOnly { reason, target_modifier, hard_error }
}`;
  const span='\n[dependencies]\nrustc_span={path="../span"}\n';
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"#[proc_macro_derive(StableHash)] pub fn stable_hash() {}",
    "span/Cargo.toml":manifest.replace("demo","rustc_span"),
    "span/src/lib.rs":"pub struct Symbol {}",
    "target_crate/Cargo.toml":manifest.replace("demo","rustc_target")+span+'rustc_macros={path="../macros"}',
    "target_crate/src/lib.rs":"pub mod target_features;",
    "target_crate/src/target_features.rs":input,
    "ssa/Cargo.toml":manifest+span+'rustc_target={path="../target_crate"}',
    "ssa/src/lib.rs":source,
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(src,dest,hostCfg(arch));
      const file=join(src,"ssa/src/lib.rs"),lib=join(src,"target_crate/src/target_features.rs");
      const target=m.target(file);
      const ts=translate(input,m.target(lib),m.resolver(lib,m.target(lib),()=>undefined,true));
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===lib ? ts : undefined,true));
      const result=run(source);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
      expect(similarity(source,result)).toBeGreaterThanOrEqual(0.6);
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
      expect(result).toContain('import { RUSTC_SPECIFIC_FEATURES, Stability } from "rustc_target::target_features";');
      expect(()=>run(source.replace("reason, target_modifier","reason, reason, target_modifier"))).toThrow("變體欄位");
      await Bun.write(m.target(lib),ts);
      await Bun.write(target,result);
      await m.writePaths(new Map([[lib,ts],[file,result]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["rustc_macros::StableHash"]).toEqual(["./macros/src/lib.derive.d.ts"]);
      const api=await import(target);
      expect(api.is_rustc_specific_feature("crt-static")).toBe(true);
      expect(api.is_rustc_specific_feature("neon")).toBe(false);
      expect(api.stable_feature()).toBe(0);
      expect(api.cfg_stable_feature("中文")).toEqual({v1:"中文"});
      expect(api.unstable_feature("👩🏽‍💻")).toEqual({v2:"👩🏽‍💻"});
      expect(api.internal_feature("測試",true,false)).toEqual({v3:{reason:"測試",target_modifier:true,hard_error:false}});
    }
  });
});

test("tuple type-only use does not request typeof an unavailable runtime object",async()=>{
  const source="use renamed::State; pub fn keep(state: State) -> State { state }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub enum State { Idle, Running(bool), Tagged { active: bool } }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const file=join(src,"app/src/lib.rs"),target=m.target(file);
    const ts=translate(source,target,m.resolver(file,target,()=>undefined,true));
    expect(ts).toContain('import type { State } from "type:library::State"');
    expect(ts).not.toContain("typeof State");
    expect(()=>translate("pub enum State { Idle, Pair(bool, bool) }")).toThrow();
    expect(()=>translate("pub enum State { Idle = 1, Running(bool) }")).toThrow();
  });
});

test("full borrowck def_use translates nested MIR imports and all 23 combinations",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_borrowck/src/def_use.rs");
  const src=readFileSync(file,"utf8");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===file ? "" : undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("context: PlaceContext");
      expect(()=>run(src.replace("MutatingUseContext::Store","MutatingUseContext::Drop"))).toThrow("重複");
      expect(()=>run(src.replace("PlaceContext::MutatingUse(MutatingUseContext::Store) |",""))).toThrow("缺少變體");
      expect(()=>run(src.replace("MutatingUseContext::Store","NonMutatingUseContext::Copy"))).toThrow("MutatingUseContext");
      const alias=src.replace("NonUseContext, PlaceContext,","NonUseContext as Other, PlaceContext,")
        .replaceAll("NonUseContext::","Other::");
      expect(run(alias)).toContain("Other.StorageLive");
      await translateFile(file,undefined,{source:root,dest},arch);
      const first=readFileSync(target,"utf8");
      expect(first).toBe("// Generated by rc2ts.\n"+ts);
      await translateFile(file,undefined,{source:root,dest},arch);
      expect(readFileSync(target,"utf8")).toBe(first);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const dep=join(dest,paths["enum:rustc_middle::mir::visit::PlaceContext"][0]);
      const {categorize,DefUse}=await import(target);
      const {MutatingUseContext:M,NonMutatingUseContext:N,NonUseContext:U,PlaceContext:P}=await import(dep);
      const {Variance}=await import(join(dest,paths["enum:rustc_type_ir::Variance"][0]));
      for (const value of [M.Store,M.Call,M.AsmOutput,M.Yield]) expect(categorize(P.MutatingUse(value))).toBe(DefUse.Def);
      for (const value of [U.StorageLive,U.StorageDead]) expect(categorize(P.NonUse(value))).toBe(DefUse.Def);
      for (const value of [M.Projection,M.Borrow,M.RawBorrow]) expect(categorize(P.MutatingUse(value))).toBe(DefUse.Use);
      for (const value of [N.Projection,N.SharedBorrow,N.FakeBorrow,N.PlaceMention,N.RawBorrow,N.Inspect,N.Copy,N.Move])
        expect(categorize(P.NonMutatingUse(value))).toBe(DefUse.Use);
      for (const value of [Variance.Covariant,Variance.Invariant,Variance.Contravariant,Variance.Bivariant])
        expect(categorize(P.NonUse(U.AscribeUserTy(value)))).toBe(DefUse.Use);
      expect(categorize(P.MutatingUse(M.Drop))).toBe(DefUse.Drop);
      for (const value of [U.VarDebugInfo,U.BackwardIncompatibleDropHint]) expect(categorize(P.NonUse(value))).toBeNull();
      for (const value of [P.NonUse(U.StorageAlloc),P.MutatingUse(M.SetDiscriminant)])
        expect(()=>categorize(value)).toThrow("These statements are not allowed in this MIR phase");
    }
  });
},30000);

test("SSA method traits share erased imports and resolve through public reexports",async()=>{
  const root=join(process.cwd(),"compiler");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch));
      const outputs=new Map<string,string>();
      const traits={coverageinfo:"CoverageInfoBuilderMethods",declare:"PreDefineCodegenMethods"};
      for (const [name,trait] of Object.entries(traits)) {
        const file=join(root,"rustc_codegen_ssa/src/traits/"+name+".rs"),target=m.target(file);
        const run=(src:string)=>translate(src,target,m.resolver(file,target,()=>undefined,true));
        const src=readFileSync(file,"utf8"),ts=run(src);
        expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
        expect(ts).toContain("export interface "+trait);
        expect(ts).toContain("(this: this, ");
        expect(ts).toContain(trait+"<$tcx = unknown>");
        expect(ts).toContain("instance: Instance<$tcx>");
        expect(()=>run(src.replace("Instance<'tcx>","Instance<'missing>"))).toThrow("未宣告的生命週期");
        expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
        expect(()=>run(src.replace("Instance<'tcx>","Instance"))).toThrow();
        expect(()=>run(src.replace(");",") {}"))).toThrow();
        await Bun.write(target,ts);
        outputs.set(file,ts);
      }
      await m.writePaths(outputs);
      const {compilerOptions:{paths},rc2ts:{typeUsers}}=await Bun.file(join(dest,"tsconfig.json")).json();
      expect(paths["rustc_middle::ty::Instance"]).toEqual(["./rustc_middle/src/ty/instance.types.d.ts"]);
      for (const [name,trait] of Object.entries(traits)) {
        const target="./rustc_codegen_ssa/src/traits/"+name+".ts";
        expect(paths["rustc_codegen_ssa::traits::"+trait]).toEqual([target]);
        expect(typeUsers[target]).toContain("rustc_middle::ty::Instance");
      }
      const consumer=join(root,"rustc_codegen_gcc/src/coverageinfo.rs");
      const target=m.target(consumer);
      const ts=translate("pub use rustc_codegen_ssa::traits::CoverageInfoBuilderMethods;",target,
        m.resolver(consumer,target,p=>outputs.get(p),true));
      expect(ts).toContain("type CoverageInfoBuilderMethods");
    }
  });
},30000);

test("non-generic impl paths use the defining module and the local enum receiver",async()=>{
  const methods=["clear_dbg_loc","insert_reference_to_gdb_debug_scripts_section_global","abort_immediate","ret_void","unreachable"];
  const trait="pub trait BuilderMethods {\n"+methods.map(m=>"    fn "+m+"(&mut self);").join("\n")+"\n}";
  const input="pub enum Backend { Llvm, Gcc, Cranelift }\nimpl crate::traits::BuilderMethods for Backend {\n"+
    methods.map(m=>"    fn "+m+"(&mut self) {}").join("\n")+"\n}";
  await fixture({
    "Cargo.toml":manifest,"src/lib.rs":"pub mod traits; pub mod backend;",
    "src/traits.rs":trait,"src/backend.rs":input,
  },async(root,out)=>{
    const provider=join(root,"src/traits.rs"),file=join(root,"src/backend.rs");
    const m=moduleIndex(root,out),target=m.target(file);
    const api=translate(trait,m.target(provider),m.resolver(provider,m.target(provider),()=>undefined,true));
    const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===provider ? api : undefined,true));
    const ts=run(input);
    expect(similarity(trait,api)).toBeGreaterThanOrEqual(0.6);
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import("./traits").BuilderMethods & ThisType<Backend>');
    expect(run(input.replace("impl ","/// Methods\nimpl "))).toContain("/// Methods\nexport const impl");
    expect(()=>run(input.replace("crate::traits","crate::unknown"))).toThrow();
    expect(()=>run(input.replace("ret_void","wrong_method"))).toThrow("trait 方法");
    await Bun.write(target,ts);
    const {impl}=await import(target);
    expect(impl().ret_void()).toBeUndefined();
  });
});

test("qualified impl headers resolve public traits and crate-relative receivers without runtime imports",async()=>{
  const root=join(process.cwd(),"compiler");
  const provider=join(root,"rustc_codegen_ssa/src/traits/coverageinfo.rs");
  const file=join(root,"rustc_codegen_gcc/src/coverageinfo.rs");
  const src=readFileSync(file,"utf8")
    .replace("use rustc_codegen_ssa::traits::CoverageInfoBuilderMethods;","")
    .replace("use crate::builder::Builder;","")
    .replace(" CoverageInfoBuilderMethods<"," rustc_codegen_ssa::traits::CoverageInfoBuilderMethods<")
    .replace("for Builder<","for crate::builder::Builder<");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const trait=translate(readFileSync(provider,"utf8"),m.target(provider),m.resolver(provider,m.target(provider),()=>undefined,true));
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===provider ? trait : undefined,true));
      for (const prefix of ["crate","super"]) {
        const input=src.replace("crate::",prefix+"::"),ts=run(input);
        expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
        expect(ts).toContain('import("traits/rustc_codegen_ssa/traits").CoverageInfoBuilderMethods<$tcx>');
        expect(ts).toContain('ThisType<import("rustc_codegen_gcc::builder::Builder").Builder<$a, $gcc, $tcx>>');
        const js=new Bun.Transpiler({loader:"ts",trimUnusedImports:true}).transformSync(ts);
        expect(new Bun.Transpiler({loader:"js"}).scan(js).imports).toEqual([]);
      }
      expect(()=>run(src.replace("traits::","traits::coverageinfo::"))).toThrow();
      expect(()=>run(src.replace("rustc_codegen_ssa::traits::CoverageInfoBuilderMethods","crate::builder::Builder"))).toThrow("trait");
      expect(()=>run(src.replace("Builder<'a, 'gcc, 'tcx>","Builder<'a, 'gcc>"))).toThrow("型別參數");
      expect(()=>run(src.replace("add_coverage","wrong_method"))).toThrow("trait 方法");
      expect(()=>run(src.replace(" for crate::builder::Builder<'a, 'gcc, 'tcx>",""))).toThrow("本 crate 型別");
      for (const path of ["rustc_borrowck/src/borrowck_errors.rs","rustc_attr_parsing/src/attributes/diagnostic/mod.rs"]) {
        const f=join(root,path);
        expect(()=>translate(readFileSync(f,"utf8"),m.target(f),m.resolver(f,m.target(f),()=>undefined,true)))
          .toThrow("跨模組固有實作");
      }
      const alias=join(root,"rustc_public/src/unstable/convert/stable/ty.rs");
      expect(m.resolver(alias,m.target(alias),()=>undefined,true).implPath!(["ty","AliasTyKind"],[],"receiver"))
        .toEqual({arity:0,lifetimes:1,local:false});
      const ts=run(src);
      await m.writePaths(new Map([[provider,trait],[file,ts]]),true);
      const {compilerOptions:{paths}}=await Bun.file(join(dest,"tsconfig.json")).json();
      expect(paths["rustc_codegen_ssa::traits::CoverageInfoBuilderMethods"]).toEqual(["./rustc_codegen_ssa/src/traits/coverageinfo.ts"]);
      const forward=readFileSync(join(dest,paths["traits/rustc_codegen_ssa/traits"][0]),"utf8");
      expect(forward).toContain('export type { CoverageInfoBuilderMethods } from "rustc_codegen_ssa::traits::CoverageInfoBuilderMethods";');
      const facade=join(root,"rustc_codegen_ssa/src/traits/mod.rs");
      const next=moduleIndex(root,dest,hostCfg(arch));
      const outputs=new Map([[provider,trait]]);
      const render=(f:string,input:string)=>translate(input,next.target(f),next.resolver(f,next.target(f),p=>outputs.get(p),true));
      const route=render(facade,"mod coverageinfo;\npub use self::coverageinfo::CoverageInfoBuilderMethods;");
      outputs.set(facade,route.replace("./coverageinfo","./other"));
      expect(()=>render(file,src)).toThrow("trait 轉送");
      outputs.set(facade,route);
      outputs.set(provider,trait.replace("export interface","// export interface"));
      expect(()=>render(file,src)).toThrow("未翻譯的 trait");
      outputs.set(provider,trait.replace("add_coverage","other"));
      expect(()=>render(file,src)).toThrow("trait 方法");
      outputs.set(provider,trait);
      expect(render(file,src)).toBe(ts);
      const named=readFileSync(file,"utf8");
      expect(render(file,named)).toBe(run(named));
      outputs.set(file,render(file,src));
      await next.writePaths(outputs,true);
      const updated=await Bun.file(join(dest,"tsconfig.json")).json();
      expect(updated.compilerOptions.paths["rustc_codegen_ssa::traits::CoverageInfoBuilderMethods"])
        .toEqual(["./rustc_codegen_ssa/src/traits/mod.ts"]);
      for (const [path,name] of [
        ["rustc_mir_transform/src/instsimplify.rs","crate::MirPass"],
        ["rustc_trait_selection/src/traits/query/type_op/prove_predicate.rs","super::QueryTypeOp"],
        ["rustc_codegen_llvm/src/builder.rs","ty::layout::HasTyCtxt"],
      ]) {
        const f=join(root,path);
        expect(m.resolver(f,m.target(f),()=>undefined,true).implPath!(name.split("::"),[],"trait"))
          .toEqual({arity:0,lifetimes:1,local:false});
      }
    }
  });
},30000);

test("GCC coverage impl consumes the SSA trait through its public path",async()=>{
  const root=join(process.cwd(),"compiler");
  const provider=join(root,"rustc_codegen_ssa/src/traits/coverageinfo.rs");
  const file=join(root,"rustc_codegen_gcc/src/coverageinfo.rs");
  const src=readFileSync(file,"utf8");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      await translateFile(provider,undefined,{source:root,dest},arch);
      const trait=readFileSync(m.target(provider),"utf8");
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>p===provider ? trait : undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('from "rustc_codegen_ssa::traits::CoverageInfoBuilderMethods"');
      expect(ts).toContain("ThisType<Builder<$a, $gcc, $tcx>>");
      const js=new Bun.Transpiler({loader:"ts",trimUnusedImports:true}).transformSync(ts);
      expect(new Bun.Transpiler({loader:"js"}).scan(js).imports).toEqual([]);
      expect(()=>run(src.replace("add_coverage","wrong_method"))).toThrow("trait 方法");
      expect(()=>run(src.replace(", _kind: &CoverageKind",""))).toThrow("trait 方法");
      expect(()=>run(src.replace("Builder<'a, 'gcc, 'tcx>","Builder<'a, 'gcc>"))).toThrow("型別參數");
      expect(()=>run(src.replace("// FIXME(antoyo)","unimplemented!();"))).toThrow();
      for (let i=0;i<2;i++) {
        await translateFile(file,undefined,{source:root,dest},arch);
        expect(readFileSync(target,"utf8")).toBe("// Generated by rc2ts.\n"+ts);
      }
      const {compilerOptions:{paths}}=await Bun.file(join(dest,"tsconfig.json")).json();
      expect(paths["rustc_codegen_gcc::builder::Builder"]).toEqual(["./rustc_codegen_gcc/src/builder.types.d.ts"]);
      const {impl}=await import(target);
      const backend=impl();
      expect(backend.add_coverage.length).toBe(2);
      expect(backend.add_coverage({},{})).toBeUndefined();
    }
  });
},30000);

test("qualified compiler types retain lifetime arguments through reexported tuple structs",async()=>{
  const root=join(process.cwd(),"compiler");
  const files=["rustc_public/src/unstable/internal_cx/helpers.rs","rustc_public_bridge/src/context/helpers.rs"];
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch));
      const outputs=new Map<string,string>();
      for (const path of files) {
        const file=join(root,path),target=m.target(file),src=readFileSync(file,"utf8");
        const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
        const ts=run(src);
        expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
        if (src.includes("ty::GenericArgs")) {
          expect(ts).toContain("args: ty.GenericArgs<$tcx>");
          expect(ts).toContain("): ty.TraitRef<$tcx>");
          expect(()=>run(src.replace("ty::GenericArgs<'tcx>","ty::GenericArgs<'other>"))).toThrow("未宣告");
          expect(()=>run(src.replace("ty::GenericArgs<'tcx>","ty::GenericArgs"))).toThrow("生命週期參數");
        } else {
          expect(ts).toContain("): Ty<$tcx>");
          expect(ts).toContain("offset: rustc_abi.Size, size: rustc_abi.Size");
        }
        await Bun.write(target,ts);
        outputs.set(file,ts);
        expect(Object.keys(await import(target))).toEqual([]);
      }
      await m.writePaths(outputs);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["types/rustc_middle/ty"]).toBeDefined();
      expect(paths["types/rustc_abi"]).toBeDefined();
      const predicate=join(dest,paths["type:rustc_middle::ty::predicate::TraitRef"][0]);
      expect(readFileSync(predicate,"utf8")).toContain("export type TraitRef<$L0 = unknown>");
    }
  });
},30000);

test("SSA supertraits project shared associated types from private backend modules",async()=>{
  const root=join(process.cwd(),"compiler"),dir="rustc_codegen_ssa/src/traits";
  const backend=readFileSync(join(root,dir,"backend.rs"),"utf8");
  const source=backend.slice(backend.indexOf("pub trait BackendTypes"),backend.indexOf("pub trait CodegenBackend"));
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch));
      for (const name of ["statics","abi"]) {
        const file=join(root,dir,name+".rs"),target=m.target(file),src=readFileSync(file,"utf8");
        const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
        const ts=run(src);
        expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
        expect(ts).toContain('): Self["Value"]');
        expect(ts).toContain('from "./BackendTypes"');
        expect(()=>run(src.replace("Self::Value","Self::Unknown"))).toThrow("未知的關聯型別");
        const alias=src.replace("use super::BackendTypes;","use super::BackendTypes as Base;").replaceAll(": BackendTypes",": Base");
        expect(run(alias)).toBe(ts);
        await translateFile(file,undefined,{source:root,dest},arch);
        expect(readFileSync(target,"utf8")).toBe("// Generated by rc2ts.\n"+ts);
        expect(Object.keys(await import(target))).toEqual([]);
      }
      const config=await Bun.file(join(dest,"tsconfig.json")).json();
      const paths=config.compilerOptions.paths;
      const key="type:rustc_codegen_ssa::traits::backend::BackendTypes";
      for (const name of ["abi","statics"]) expect(config.rc2ts.typeUsers["./"+dir+"/"+name+".ts"]).toContain(key);
      expect(paths["rustc_codegen_ssa::traits::AbiBuilderMethods"]).toEqual(["./"+dir+"/abi.ts"]);
      expect(paths["rustc_codegen_ssa::traits::StaticBuilderMethods"]).toEqual(["./"+dir+"/statics.ts"]);
      const types=readFileSync(join(dest,paths[key][0]),"utf8");
      expect(similarity(source,types)).toBeGreaterThanOrEqual(0.6);
      expect(types).toContain("Value: CodegenObject & PartialEq;");
      expect(types).toContain("DIScope: Copy & Hash & PartialEq & Eq;");
      expect(types).not.toContain("CodegenBackend");
    }
  });
},30000);

test("SSA constant defaults forward MIR Scalar and abi::Scalar without merging their identities",async()=>{
  const root=join(process.cwd(),"compiler"),dir="rustc_codegen_ssa/src/traits";
  const file=join(root,dir,"consts.rs"),src=readFileSync(file,"utf8");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import type * as abi from "types/rustc_abi"');
      expect(ts).toContain("cv: Scalar, layout: abi.Scalar");
      expect(ts).toContain('readonly [Self["Value"], Self["Value"]]');
      expect(ts).toContain('readonly Self["Value"][]');
      const renamed=src.replace("::Scalar;","::Scalar as MirScalar;").replaceAll("cv: Scalar,","cv: MirScalar,");
      expect(run(renamed)).toContain("cv: MirScalar, layout: abi.Scalar");
      expect(()=>run(src.replace("self.scalar_to_backend_with_pac","self.missing"))).toThrow("轉送方法");
      expect(()=>run(src.replace("llty, None)","llty)"))).toThrow("轉送方法");
      expect(()=>run(src.replace("llty, None)","None, llty)"))).toThrow("轉送方法");
      expect(()=>run(src.replace("cv: Scalar,","cv: Scalar<u8, u8>,"))).toThrow("泛型宣告");
      await translateFile(file,undefined,{source:root,dest},arch);
      expect(readFileSync(target,"utf8")).toBe("// Generated by rc2ts.\n"+ts);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const mir=paths["rustc_middle::mir::interpret::Scalar"][0];
      expect(mir).not.toBe(paths["type:rustc_abi::Scalar"][0]);
      const def="type:rustc_middle::mir::interpret::pointer::CtfeProvenance";
      expect(readFileSync(join(dest,mir),"utf8")).toContain('Scalar<Prov = import("'+def+'").CtfeProvenance>');
      expect(readFileSync(join(dest,paths[def][0]),"utf8")).toContain("export type CtfeProvenance");
      expect(paths["rustc_codegen_ssa::traits::ConstCodegenMethods"]).toEqual(["./"+dir+"/consts.ts"]);
      const {ConstCodegenMethods}=await import(target);
      class Backend extends ConstCodegenMethods {
        scalar_to_backend_with_pac(...args:unknown[]) {return args;}
      }
      const backend=new Backend(),cv={},layout={};
      const result=backend.scalar_to_backend(cv,layout,"常數📦");
      expect(result[0]).toBe(cv);
      expect(result[1]).toBe(layout);
      expect(result.slice(2)).toEqual(["常數📦",null]);
    }
  });
},30000);

test("type namespaces resolve generic defaults in their defining module despite a consumer shadow",async()=>{
  const src=`use renamed as layout_abi;
use renamed::Wrapper;
pub type Inferred = layout_abi::Wrapper;
pub type Explicit = Wrapper<layout_abi::Origin>;`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod origin; mod value; pub use origin::Origin; pub use value::Wrapper;",
    "library/src/origin.rs":"pub struct Origin;",
    "library/src/value.rs":"use super::Origin as DefaultItem; pub enum Wrapper<T = DefaultItem> { Raw(T) }",
    "client/Cargo.toml":client,
    "client/src/lib.rs":src+"\nstruct DefaultItem;",
  },async(root,out)=>{
    const file=join(root,"client/src/lib.rs"),m=moduleIndex(root,out),target=m.target(file);
    const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=run(src);
    expect(ts).toContain('import type * as layout_abi from "types/library"');
    expect(ts).toContain("export type Inferred = layout_abi.Wrapper;");
    expect(ts).toContain("export type Explicit = Wrapper<layout_abi.Origin>;");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const config=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const decl=(key:string)=>readFileSync(join(out,config[key][0]),"utf8");
    expect(decl("type:library::value::Wrapper")).toContain('T = import("type:library::origin::Origin").Origin');
    expect(decl("types/library")).toContain('export type { Wrapper } from "type:library::value::Wrapper"');
    expect(()=>run(src.replace("layout_abi::Wrapper;","layout_abi::Wrapper<u8, u8>;"))).toThrow("型別參數");
  });
});

test("SSA intrinsic signatures retain nested ty paths and mixed lifetime arguments",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/intrinsic.rs");
  const src=readFileSync(file,"utf8");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('readonly OperandRef<$tcx, Self["Value"]>[]');
      expect(ts).toContain('result_layout: ty.layout.TyAndLayout<$tcx>');
      expect(ts).toContain('IntrinsicResult<$tcx, Self["Value"]>');
      expect(()=>run(src.replace("OperandRef<'tcx,","OperandRef<'other,"))).toThrow("未宣告");
      expect(()=>run(src.replace("layout::TyAndLayout","layout::Missing"))).toThrow("無法解析");
      await translateFile(file,undefined,{source:root,dest},arch);
      expect(readFileSync(target,"utf8")).toBe("// Generated by rc2ts.\n"+ts);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const decl=(spec:string)=>readFileSync(join(dest,paths[spec][0]),"utf8");
      expect(decl("types/rustc_middle/ty")).toContain('export type * as layout from "types/rustc_middle/ty/layout"');
      expect(decl("types/rustc_middle/ty/layout")).toContain("export type { TyAndLayout }");
      expect(decl("rustc_codegen_ssa::mir::operand::OperandRef")).toContain("OperandRef<$L0, V>");
      expect(paths["rustc_codegen_ssa::traits::IntrinsicCallBuilderMethods"]).toBeDefined();
      expect(Object.keys(await import(target))).toEqual([]);
    }
  });
},30000);

test("nested type namespaces follow renamed modules and prune only unused branches",async()=>{
  const source="use renamed as api; pub type Output = api::view::inner::Item; pub type Base = api::Root;";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod outer; pub use outer as view; pub struct Root;",
    "library/src/outer.rs":"pub mod inner; mod hidden;",
    "library/src/outer/inner.rs":"pub struct Item;",
    "library/src/outer/hidden.rs":"pub struct Secret;",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(root,out)=>{
    const file=join(root,"app/src/lib.rs");
    async function emit(code:string) {
      await Bun.write(file,code);
      const m=moduleIndex(root,out),target=m.target(file);
      const ts=translate(code,target,m.resolver(file,target,()=>undefined,true));
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]),true);
      return ts;
    }
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(await emit(source)).toContain("api.view.inner.Item");
    const p=await paths();
    expect(readFileSync(join(out,p["types/library"][0]),"utf8")).toContain('export type * as view from "types/library/outer"');
    expect(readFileSync(join(out,p["types/library/outer"][0]),"utf8")).toContain('export type * as inner from "types/library/outer/inner"');
    await expect(emit(source.replace("inner::Item","hidden::Secret"))).rejects.toThrow("不可見");
    await emit("use renamed as api; pub type Base = api::Root;");
    const next=await paths();
    expect(next["types/library/outer"]).toBeUndefined();
    expect(next["types/library/outer/inner"]).toBeUndefined();
    expect(readFileSync(join(out,next["types/library"][0]),"utf8")).not.toContain("view");
  });
});

const miscSources={
    "../hash/Cargo.toml":'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"',
    "../hash/src/lib.rs":"pub type FxHashMap<K,V> = HashMap<K,V,FxBuildHasher>;",
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"\n[dependencies]\ncore={path="../core"}',
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":"pub mod cell { pub struct RefCell<T> { value: T } }",
    "../sys/std/src/lib.rs":"pub use core::cell;",
};

test("SSA miscellaneous methods share grouped types with self and inherit empty defaults",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/misc.rs");
  const src=readFileSync(file,"utf8");
  await fixture(miscSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import type { Instance, Intrinsic, Ty } from "types/rustc_middle/ty"');
      expect(ts).toContain('import type * as ty from "types/rustc_middle/ty"');
      expect(ts).toContain('import type { PointerAuthSchema, Session } from "types/rustc_session"');
      expect(ts).toContain('RefCell<FxHashMap<readonly [Ty<$tcx>, Option<ty.ExistentialTraitRef<$tcx>>]');
      expect(()=>run(src.replace("Self::Function) {}","Self::Function) -> bool {}"))).toThrow();
      expect(()=>run(src.replace("Self::Function) {}","Self::Function) { panic!(); }"))).toThrow();
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const ty=readFileSync(join(dest,paths["types/rustc_middle/ty"][0]),"utf8");
      expect(ty).toContain('export type { Instance } from "type:rustc_middle::ty::instance::Instance"');
      expect(ty).toContain('export type { Intrinsic } from "type:rustc_middle::ty::intrinsic::Intrinsic"');
      expect(ty).toContain('export type { Ty } from "type:rustc_middle::ty::Ty"');
      const {MiscCodegenMethods}=await import(target);
      class Backend extends MiscCodegenMethods {}
      class Derived extends Backend { apply_default_optimisation_attrs(f:string) {return f;} }
      const b=new Backend();
      expect(b.apply_vcall_visibility_metadata([],0n)).toBeUndefined();
      expect(b.apply_default_optimisation_attrs("unused")).toBeUndefined();
      expect(new Derived().apply_default_optimisation_attrs("覆寫🦀")).toBe("覆寫🦀");
    }
  });
},30000);

test("SSA debug hooks forward FnOnce and preserve imported ranges and parameter comments",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/debuginfo.rs");
  const src=readFileSync(file,"utf8");
  await fixture({
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"\n[dependencies]\ncore={path="../core"}',
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":"pub mod ops { mod range { pub struct Range<T> { pub start:T, pub end:T } } pub use range::Range; }",
    "../sys/std/src/lib.rs":"pub use core::ops;",
  },async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys")),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import type { Range } from "sysroot-core/ops"');
      expect(ts).toContain('fn_abi: FnAbi<$tcx, Ty<$tcx>>');
      expect(ts).toContain('fragment: Option<Range<Size>>');
      expect(ts.match(/each offset implies a deref/g)).toHaveLength(2);
      expect(ts).toContain('with_move_annotation<R>(this: Self, _instance: Instance<$tcx>, f: (self: Self) => R): R');
      expect(()=>run(src.replace("f(self)","f(self); f(self)"))).toThrow();
      expect(()=>run(src.replace("f(self)","f(_instance)"))).toThrow();
      expect(()=>run(src.replace("FnOnce(&mut Self) -> R","FnOnce(&mut Self) -> bool"))).toThrow();
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["rustc_codegen_ssa::traits::DebugInfoBuilderMethods"]).toBeDefined();
      expect(readFileSync(join(dest,paths["types/rustc_span"][0]),"utf8")).toContain("export type { BytePos }");
      const {DebugInfoBuilderMethods}=await import(target);
      class Backend extends DebugInfoBuilderMethods {}
      const b=new Backend(),value={name:"變數📦"};
      let count=0;
      expect(b.with_move_annotation({},(self:unknown)=>{count++;expect(self).toBe(b);return value;})).toBe(value);
      expect(count).toBe(1);
      expect(()=>b.with_move_annotation({},()=>{throw new Error("callback");})).toThrow("callback");
    }
  });
},30000);

test("SSA trait glob resolves GCC predefine signatures without loading the unfinished traits module",async()=>{
  const root=join(process.cwd(),"compiler");
  const provider=join(root,"rustc_codegen_ssa/src/traits/declare.rs");
  const file=join(root,"rustc_codegen_gcc/src/mono_item.rs");
  const gcc=readFileSync(file,"utf8");
  const llvm=readFileSync(join(root,"rustc_codegen_llvm/src/mono_item.rs"),"utf8");
  // Use LLVM's glob with the GCC receiver. Only signatures are translated.
  const signatures=[...gcc.matchAll(/fn predefine_(?:static|fn)\([^)]*\) \{/g)];
  expect(signatures).toHaveLength(2);
  const src=`use rustc_attr_ir::Linkage;
${llvm.match(/use rustc_codegen_ssa::traits::\*;/)![0]}
use rustc_hir::def_id::DefId;
use rustc_middle::mono::Visibility;
use rustc_middle::ty::Instance;
use crate::context::CodegenCx;
${gcc.match(/impl.*PreDefineCodegenMethods.*\{/)![0]}
${signatures.map(m=>m[0]+"}").join("\n")}
}`;
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const pt=m.target(provider);
      const trait=translate(readFileSync(provider,"utf8"),pt,m.resolver(provider,pt,()=>undefined,true));
      const run=(text:string,body=trait)=>translate(text,target,
        m.resolver(file,target,p=>p===provider ? body : undefined,true));
      expect(()=>run(src,"export interface Other {}")).toThrow("依賴未翻譯");
      expect(()=>run(src.replace("predefine_static","unknown"))).toThrow("trait 方法");
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      const spec="rustc_codegen_ssa::traits::PreDefineCodegenMethods";
      expect(ts).toContain('import { type PreDefineCodegenMethods } from "'+spec+'"');
      expect(ts).not.toContain("enum:");
      await Bun.write(pt,trait);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[provider,trait],[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths[spec]).toEqual(["./rustc_codegen_ssa/src/traits/declare.ts"]);
      const {impl}=await import(target);
      expect(impl().predefine_static.length).toBe(4);
      expect(impl().predefine_fn.length).toBe(4);
    }
  });
},30000);

test("SSA assembly operands retain backend value and block types through the traits glob",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/asm.rs");
  const consumer=join(root,"rustc_codegen_llvm/src/asm.rs");
  const src=readFileSync(file,"utf8");
  await fixture({
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"',
    "../sys/std/src/lib.rs":"pub struct String {} pub mod prelude { pub mod rust_2024 { pub use crate::String; } }",
  },async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"));
      const target=m.target(file),client=m.target(consumer);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('OperandRef<$tcx, B["Value"]>');
      expect(ts).toContain('label: B["BasicBlock"]');
      expect(ts).toContain('readonly InlineAsmOperandRefValue<$tcx, Self>[]');
      expect(ts).toContain('readonly GlobalAsmOperandRefValue<$tcx>[]');
      expect(ts).toContain('catch_funclet: Option<readonly [Self["BasicBlock"], Option<Self["Funclet"]>]>');
      expect(()=>run(src.replace("B::BasicBlock","B::Missing"))).toThrow();
      expect(()=>run(src.replace("InlineAsmOperandRef<'tcx, Self>","InlineAsmOperandRef<'tcx>"))).toThrow("泛型參數");
      expect(()=>run(src.replace("Ty<'tcx>","Ty<'missing>"))).toThrow("生命週期");
      const js=new Bun.Transpiler({loader:"ts",trimUnusedImports:true}).transformSync(ts);
      expect(new Bun.Transpiler({loader:"js"}).scan(js).imports).toEqual([]);
      const read=(s:string,body=ts)=>translate(s,client,m.resolver(consumer,client,p=>p===file ? body : undefined,true));
      const signature=`use rustc_codegen_ssa::traits::*;
pub trait Consumer<'tcx> {
    fn operands(&self, operands: &[GlobalAsmOperandRef<'tcx>]);
}`;
      expect(()=>read(signature,ts.replace("export type GlobalAsmOperandRefValue","type GlobalAsmOperandRefValue"))).toThrow("未匯出列舉資料型別");
      const imported=read(signature);
      expect(imported).toContain("type GlobalAsmOperandRefValue");
      expect(imported).toContain("readonly GlobalAsmOperandRefValue<$tcx>[]");
      expect(()=>read(signature.replace("GlobalAsmOperandRef","InlineAsmOperandRef"))).toThrow("型別參數");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts],[consumer,imported]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      for (const name of ["GlobalAsmOperandRef","InlineAsmOperandRef","AsmBuilderMethods","AsmCodegenMethods"])
        expect(paths["rustc_codegen_ssa::traits::"+name]).toEqual(["./rustc_codegen_ssa/src/traits/asm.ts"]);
      const {InlineAsmOperandRef:i,GlobalAsmOperandRef:g}=await import(target);
      expect([i.In,i.Out,i.InOut,i.Const,i.SymThreadLocalStatic,i.Label,g.Const,g.SymThreadLocalStatic]).toEqual([0,1,2,3,4,5,0,1]);
    }
  });
},30000);

test("session crate type list calls the derived default through the public reexport",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_session/src/config.rs");
  const original=readFileSync(file,"utf8");
  const src=original.match(/use rustc_structures::CrateType;/)![0]+"\n"+
    original.match(/pub fn parse_crate_types_from_list[^]+?\n}/)![0];
  const definition=readFileSync(join(root,"rustc_structures/src/crate_type.rs"),"utf8")
    .match(/pub enum CrateType[^]+?\n}/)![0];
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=render(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import CrateType$default, { CrateType } from "enum:rustc_structures::CrateType"');
      expect(ts).toContain('part === "lib" ? CrateType$default()');
      expect(ts).toContain("Result<Vec<CrateType>, string>");
      const wildcard=src.replace("::CrateType;","::*;");
      const fromGlob=render(wildcard);
      expect(fromGlob).toBe(ts);
      expect(similarity(wildcard,fromGlob)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const provider=join(dest,paths["enum:rustc_structures::CrateType"][0]);
      expect(similarity(definition,readFileSync(provider,"utf8"))).toBeGreaterThanOrEqual(0.6);
      const {CrateType:C,default:make}=await import(provider);
      expect(make()).toBe(C.Rlib);
      const {parse_crate_types_from_list:parse}=await import(target);
      expect(parse(["lib,rlib,staticlib,dylib","cdylib,bin,proc-macro,sdylib,lib"])).toEqual({
        ok:true,value:[C.Rlib,C.StaticLib,C.Dylib,C.Cdylib,C.Executable,C.ProcMacro,C.Sdylib],
      });
      expect(parse([])).toEqual({ok:true,value:[]});
      for (const part of ["","錯誤🦀"," bin","constructor","__proto__"]) {
        expect(parse(["bin,"+part,"other"])).toEqual({ok:false,error:
          "unknown crate type: `"+part+"`, expected one of: `lib`, `rlib`, `staticlib`, `dylib`, `cdylib`, `bin`, `proc-macro`"});
      }
      expect(()=>render(src.replace("CrateType::default()","CrateType::default(3)"))).toThrow();
      expect(()=>render(src.replace('"rlib" =>','"lib" =>'))).toThrow("重複");
      expect(()=>render(src.replace("CrateType::Dylib","CrateType::Other"))).toThrow();
      expect(()=>render(src.replace("{part}","{other}"))).toThrow("格式字串");
      expect(()=>render(src.replace("Vec::new()","Vec::with_capacity(10)"))).toThrow();
    }
  });
},30000);

test("only an active derived Default with one marked unit variant supplies the method",async()=>{
  const client='use renamed::Kind as K; pub fn pick() -> K { K::default() }';
  const kind="pub enum Kind { FirstVariant, #[default] MiddleVariant = 12, FinalVariant, AnotherVariant }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"#[cfg_attr(target_arch=\"x86_64\",derive(Clone,Default,))] "+kind,
    "app/Cargo.toml":manifest+'\n[dependencies]\nrenamed={package="library",path="../library"}',
    "app/src/lib.rs":client,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs");
    function run(arch:string) {
      const m=moduleIndex(src,out,hostCfg(arch)),target=m.target(file);
      return translate(client,target,m.resolver(file,target,()=>undefined,true));
    }
    expect(run("x64")).toContain("K$default()");
    expect(()=>run("arm64")).toThrow("預設方法");
    const lib=join(src,"library/src/lib.rs");
    for (const prefix of ["#[derive(other::Default)]","#[derive(Default)] pub struct Previous;","#[derive(Clone)]"]) {
      await Bun.write(lib,prefix+" "+kind);
      expect(()=>run("x64")).toThrow("預設方法");
    }
    await Bun.write(lib,"#[derive(Default)] "+kind.replace("#[default]",""));
    expect(()=>run("x64")).toThrow("預設方法");
    await Bun.write(lib,"#[derive(Default)] "+kind.replace("FirstVariant","#[default] FirstVariant"));
    expect(()=>run("x64")).toThrow("重複");
  });
});

test("session option parsers inherit private config enums through a restricted super glob",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_session/src/options.rs");
  const rs=readFileSync(file,"utf8");
  const fns=[...rs.matchAll(/    pub\(crate\) fn parse_(?:polonius|strip|debuginfo|debuginfo_compression|mir_strip_debuginfo|function_return|mir_include_spans)\([^]+?\n    }/g)];
  expect(fns).toHaveLength(7);
  const source=[rs.match(/use crate::config::\*;/)![0],rs.match(/pub mod parse \{/)![0],
    rs.match(/pub\(crate\) use super::\*;/)![0],...fns.map(m=>m[0]),"}"].join("\n");
  const cases:Record<string,(string|null)[][]>={
    polonius:[["off","no"],["legacy",null],["next"]],
    strip:[["none"],["debuginfo"],["symbols"]],
    debuginfo:[["0","none"],["line-directives-only"],["line-tables-only"],["1","limited"],["2","full"]],
    debuginfo_compression:[["none"],["zlib"],["zstd"]],
    mir_strip_debuginfo:[["none"],["locals-in-tiny-functions"],["all-locals"]],
    function_return:[["keep"],["thunk-extern"]],
    mir_include_spans:[["off","no","n","false"],["on","yes","y","true",null],["nll"]],
  };
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const render=(input:string)=>translate(input,target,m.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts.match(/from "rustc_session\/config"/g)).toHaveLength(1);
      const path=["crate","options","parse","FunctionReturn"];
      expect(m.resolvePath(file,path)?.name).toBe("FunctionReturn");
      expect(()=>m.resolvePath(join(root,"rustc_session/src/session.rs"),path)).toThrow("不可見");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const config=await import(join(dest,paths["rustc_session/config"][0]));
      expect(Object.keys(config).sort()).toEqual(["DebugInfo","DebugInfoCompression","FunctionReturn",
        "MirIncludeSpans","MirStripDebugInfo","Polonius","Strip"]);
      const {parse}=await import(target);
      expect(parse.FunctionReturn).toBeUndefined();
      for (const [name,values] of Object.entries(cases)) {
        const fn=parse["parse_"+name];
        for (const [index,keys] of values.entries()) for (const key of keys) {
          const slot={value:-1};
          expect(fn(slot,key)).toBe(true);
          expect(slot.value).toBe(index);
        }
        for (const key of ["","未知🚀","constructor",null]) {
          if (values.flat().includes(key)) continue;
          const slot={value:1};
          expect(fn(slot,key)).toBe(false);
          expect(slot.value).toBe(1);
        }
      }
      expect(()=>render(source.replace("FunctionReturn::Keep","FunctionReturn::Missing"))).toThrow("變體");
      expect(()=>render(source.replace('"thunk-extern"','"keep"'))).toThrow("重複");
      expect(()=>render(source.replace("use crate::config::*;",""))).toThrow();
      expect(()=>render(source.replace("pub(crate) use super::*;",""))).toThrow();
    }
  });
},30000);

test("short default enums preserve member identity through globs, grouped aliases and derive_const",async()=>{
  const root=join(process.cwd(),"compiler");
  const options=join(root,"rustc_session/src/options.rs");
  const session=join(root,"rustc_session/src/session.rs");
  const attrs=join(root,"rustc_middle/src/middle/codegen_fn_attrs.rs");
  const methods=`pub fn function_return() -> FunctionReturn { FunctionReturn::default() }
pub fn mir_include_spans() -> MirIncludeSpans { MirIncludeSpans::default() }`;
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),outputs=new Map<string,string>();
      const examples=[
        [options,"use crate::config::*;\n"+methods],
        [session,"use crate::config::{FunctionReturn as Return, MirIncludeSpans as Spans};\n"+
          methods.replaceAll("FunctionReturn","Return").replaceAll("MirIncludeSpans","Spans")],
        [attrs,"use rustc_attr_ir::RtsanSetting; pub fn rtsan_setting() -> RtsanSetting { RtsanSetting::default() }"],
      ];
      for (const [file,src] of examples) {
        const target=m.target(file);
        const ts=translate(src,target,m.resolver(file,target,()=>undefined,true));
        outputs.set(file,ts);
        await Bun.write(target,ts);
      }
      expect(outputs.get(options)).toContain("() => MirIncludeSpans.Nll;");
      expect(outputs.get(session)).toContain("() => Return.Keep;");
      expect(outputs.get(attrs)).toContain("() => RtsanSetting.Caller;");
      await m.writePaths(outputs);
      for (const file of [options,session]) {
        const api=await import(m.target(file));
        expect(api.function_return()).toBe(0);
        expect(api.mir_include_spans()).toBe(2);
      }
      expect((await import(m.target(attrs))).rtsan_setting()).toBe(2);
    }
  });
},30000);

test("derived defaults respect private glob ambiguity, explicit precedence and prelude shadowing",async()=>{
  const method="pub fn pick() -> Kind { Kind::default() }";
  const source="use crate::a::*; use crate::b::*; "+method;
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":"mod a; mod b; mod caller;",
    "demo/src/a.rs":"#[derive(Default)] pub enum Kind { First, #[default] Second = 9 }",
    "demo/src/b.rs":"#[derive(Default)] pub enum Kind { #[default] First, Second } pub struct Vec;",
    "demo/src/caller.rs":source,
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"demo/src/caller.rs"),target=m.target(file);
    const render=(text:string)=>translate(text,target,m.resolver(file,target,()=>undefined,true));
    expect(()=>render(source)).toThrow("萬用匯入名稱衝突");
    expect(()=>render("use crate::b::*; pub fn parse(v: Vec<String>) -> Result<Vec<Kind>, String> {}")).toThrow("標準前導");
    const selected=render("use crate::a::Kind; "+source);
    expect(selected).toContain("Kind.Second");
    await Bun.write(target,selected);
    await m.writePaths(new Map([[file,selected]]));
    expect((await import(target)).pick()).toBe(9);
  });
});

test("same-module proc macro types share declarations with external type imports in def_id",async()=>{
  const file=join(process.cwd(),"compiler/rustc_span/src/def_id.rs");
  const rs=readFileSync(file,"utf8");
  // Keep the two imports used by this excerpt. Hash and Hasher belong to other impls.
  const source=[
    "use std::hash::BuildHasherDefault;",
    rs.match(/use rustc_data_structures::unhash::Unhasher;/)![0],
    rs.match(/pub type StableCrateIdMap[^;]+;/)![0],
    rs.match(/pub struct DefId \{[^]+?\n}/)![0],
    rs.match(/pub struct LocalDefId \{[^]+?\n}/)![0],
  ].join("\n");
  await fixture({
    "sys/std/Cargo.toml":manifest.replace("demo","std"),
    "sys/std/src/lib.rs":"pub mod hash { pub struct BuildHasherDefault<T>(T); }",
    "map/Cargo.toml":manifest.replace("demo","indexmap")+'\nversion="2.14.2"',
    "map/src/lib.rs":"pub struct IndexMap<K,V,S> { key: K, value: V, hash: S }",
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const index=moduleIndex("compiler",dest,hostCfg(arch),new Map(),join(src,"sys"),[join(src,"map")]);
      const target=index.target(file);
      const render=(text:string)=>translate(text,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('from "./@def_id"');
      expect(ts.match(/index: DefIndex,/g)).toHaveLength(2);
      expect(ts).toContain('import("indexmap").IndexMap');
      await index.writePaths(new Map([[file,ts]]));
      const dir=join(dest,"rustc_span/src");
      const group=readFileSync(join(dir,"@def_id.d.ts"),"utf8");
      expect(group).toContain('export type { StableCrateId, CrateNum, DefIndex } from "./def_id.types"');
      const types=readFileSync(join(dir,"def_id.types.d.ts"),"utf8");
      for (const id of ["CrateNum","DefIndex"]) expect(types).toContain('"rustc_span/def_id/'+id+'"');
      expect(()=>render("pub type Bad = CrateNum<u32>;")).toThrow("型別參數");
      expect(()=>render("pub type Bad = MadeUpId;")).toThrow("無法解析型別");
      expect(()=>render("pub fn wrong() -> CrateNum { CrateNum }")).toThrow("不能當作值");
    }
  });
});

test("struct field cfg skips an entire inactive generic type before import resolution",()=>{
  const ts=translate("pub struct Field { #[cfg(target_endian = \"big\")] pub data: Missing<A, B>, #[cfg(target_endian = \"little\")] pub data: bool, }");
  expect(ts).toContain("data: bool,");
  expect(ts).not.toContain("Missing");
  expect(ts.match(/data:/g)).toHaveLength(1);
});

test("newtype_index public groups and aliased constructors share numeric identity and bounds",async()=>{
  const ast=join(process.cwd(),"compiler/rustc_ast/src/ast.rs");
  const query=join(process.cwd(),"compiler/rustc_query_impl/src/execution.rs");
  const group=readFileSync(ast,"utf8").match(/pub use crate::node_id::\{[^}]+\};/)![0];
  const input=`use rustc_span::def_id::{CrateNum as NumberOfCrate, LOCAL_CRATE, DefIndex, CRATE_DEF_INDEX};
pub fn initial_crate_number() -> NumberOfCrate { LOCAL_CRATE }
pub fn initial_definition_index() -> DefIndex { CRATE_DEF_INDEX }
pub fn crate_number_from_usize(value: usize) -> NumberOfCrate { NumberOfCrate::from_usize(value) }
pub fn definition_index_from_usize(value: usize) -> DefIndex { DefIndex::from_usize(value) }
pub fn maximum_definition_index() -> DefIndex { DefIndex::MAX }
pub fn minimum_definition_index() -> DefIndex { DefIndex::ZERO }
pub fn maximum_crate_number() -> NumberOfCrate { NumberOfCrate::MAX }
pub fn minimum_crate_number() -> NumberOfCrate { NumberOfCrate::ZERO }
pub fn crate_number_as_usize(value: NumberOfCrate) -> usize { value.as_usize() }
pub fn definition_index_as_usize(value: DefIndex) -> usize { value.index() }`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex("compiler",dest,hostCfg(arch));
      const render=(file:string,rs:string)=>{
        const target=index.target(file);
        return translate(rs,target,index.resolver(file,target,()=>undefined,true));
      };
      const outputs=new Map<string,string>();
      for (const [file,rs] of [[ast,group],[query,input]]) {
        const ts=render(file,rs);
        expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
        outputs.set(file,ts);
        await Bun.write(index.target(file),ts);
      }
      expect(outputs.get(ast)).toContain('export * from "dep:rustc_ast::node_id::{CRATE_NODE_ID, DUMMY_NODE_ID, NodeId}"');
      expect(outputs.get(query)).toContain("NumberOfCrate.as_usize(value)");
      expect(outputs.get(query)).toContain("DefIndex.index(value)");
      await index.writePaths(outputs);
      const check=join(dest,"check.ts");
      await Bun.write(check,`import * as ast from "./rustc_ast/src/ast";
import * as q from "./rustc_query_impl/src/execution";
const {NodeId, CRATE_NODE_ID, DUMMY_NODE_ID}=ast;
const ids=new Map([[NodeId.from_usize(42),"🦀"]]);
let rejected=0;
for (const value of [-1,0.5,NaN,Infinity,0xffff_ff01,0x100000000]) {
  for (const build of [NodeId.from_u32,NodeId.from_u16,NodeId.from_usize]) {
    try { build(value); } catch (e) { if (e instanceof RangeError) rejected++; }
  }
}
try { NodeId.from_u16(65536); } catch { rejected++; }
console.log(Object.keys(ast).sort().join(","),ids.get(NodeId.from_u16(42)),rejected,
 CRATE_NODE_ID,DUMMY_NODE_ID,NodeId.MAX_AS_U32,NodeId.from_u16(65535),
 q.crate_number_as_usize(q.crate_number_from_usize(35)),q.definition_index_as_usize(q.definition_index_from_usize(18)),
 q.initial_crate_number(),q.initial_definition_index(),q.maximum_definition_index(),q.minimum_crate_number());`);
      const run=Bun.spawnSync([process.execPath,check],{cwd:dest});
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("CRATE_NODE_ID,DUMMY_NODE_ID,NodeId 🦀 19 0 4294967040 4294967040 65535 35 18 0 0 4294967040 0");
      expect(()=>render(query,input.replace("::from_usize","::from_u32_unchecked"))).toThrow("索引成員");
      expect(()=>render(query,input.replace("::MAX","::NOT_DEFINED"))).toThrow("索引成員");
      expect(render(ast,group.replace("CRATE_NODE_ID, ",""))).not.toContain("export *");
    }
  });
});

test("index declarations honor per-type maxima and reject a changed macro implementation",()=>{
  const m=moduleIndex("compiler","output");
  for (const [file,name,max] of [
    ["rustc_span/src/hygiene","SyntaxContext","0x1FFF_FFFF"],
    ["rustc_errors/src/codes","ErrCode","9999"],
  ]) {
    const expansion=m.resolvePath("compiler/"+file+".rs",["self",name])!.expansion!;
    expect(indexType(name,expansion)?.max).toBe(max);
    expect(indexType(name,{...expansion,origin:"other::newtype_index"})).toBeUndefined();
    const tokens=expansion.tokens.slice();
    tokens[tokens.indexOf("assert")]="debug_assert";
    expect(indexType(name,{...expansion,tokens})).toBeUndefined();
  }
});

test("local index invocations match their original expansion and reuse the reexport provider",async()=>{
  const base=join(process.cwd(),"compiler");
  const node=join(base,"rustc_ast/src/node_id.rs");
  const ast=join(base,"rustc_ast/src/ast.rs");
  const span=join(base,"rustc_span/src/def_id.rs");
  const excerpt=(file:string,id:string)=>{
    const rs=readFileSync(file,"utf8");
    const macro=rs.match(/rustc_index::newtype_index! \{[^]+?\n}/)![0];
    const constant=rs.match(new RegExp("pub const "+id+"[^;]+;"))![0];
    return {macro,constant};
  };
  const {macro,constant}=excerpt(node,"DUMMY_NODE_ID");
  const krate=excerpt(span,"LOCAL_CRATE");
  const astUse=readFileSync(ast,"utf8").match(/pub use crate::node_id::\{[^}]+\};/)![0];
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const index=moduleIndex(base,dest,hostCfg(arch));
      const outputs=new Map<string,string>();
      const render=(file:string,source:string)=>{
        const target=index.target(file);
        return translate(source,target,index.resolver(file,target,dep=>outputs.get(dep),true));
      };
      const entries=[[node,macro+"\n"+constant],[ast,astUse],[span,krate.macro+"\n"+krate.constant]];
      for (const [file,source] of arch==="arm64" ? entries : entries.reverse()) {
        const ts=render(file,source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        outputs.set(file,ts);
        await Bun.write(index.target(file),ts);
      }
      await index.writePaths(outputs);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["rustc_index::newtype_index::NodeId"]).toEqual(["./rustc_ast/src/node_id.NodeId.index.ts"]);
      expect(paths["dep:rustc_ast::node_id::{CRATE_NODE_ID, DUMMY_NODE_ID, NodeId}"]).toEqual(paths["rustc_index::newtype_index::NodeId"]);
      const script=join(dest,"test.ts");
      await Bun.write(script,`import {NodeId, DUMMY_NODE_ID, CRATE_NODE_ID} from "./rustc_ast/src/node_id";
import * as ast from "./rustc_ast/src/ast";
import {CrateNum, LOCAL_CRATE} from "./rustc_span/src/def_id";
console.log(NodeId===ast.NodeId,CRATE_NODE_ID===ast.CRATE_NODE_ID,DUMMY_NODE_ID===ast.DUMMY_NODE_ID,CrateNum.from_usize(0)===LOCAL_CRATE);`);
      const run=Bun.spawnSync([process.execPath,script],{cwd:dest});
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("true true true true");
      expect(render(node,constant+"\n"+macro)).toContain("DUMMY_NODE_ID: NodeId = NodeId.MAX");
      expect(render(node,"pub fn convert(x: NodeId) -> usize { x.index() }\n"+macro)).toContain("NodeId.index(x)");
      expect(()=>render(node,macro.replace("rustc_index","different"))).toThrow();
      expect(()=>render(node,macro.replace("CRATE_NODE_ID = 0","CRATE_NODE_ID = 5"))).toThrow();
      expect(()=>render(node,macro+"\n"+macro)).toThrow("重複名稱");
    }
  });
});

test("inherent index constants follow public Rust paths and do not leak private or trait members",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/mir/retag.rs");
  const cases=[
    ["rustc_abi","FieldIdx","ONE"],
    ["rustc_hir","ItemLocalId","INVALID"],
    ["rustc_middle::dep_graph","DepNodeIndex","FOREVER_RED_NODE"],
    ["rustc_middle::ty","UniverseIndex","ROOT"],
    ["rustc_span","LocalExpnId","ROOT"],
  ];
  const source=cases.map(([mod,name])=>"use "+mod+"::"+name+";\n").join("")+
    cases.map(([,name,c])=>`pub fn get_${name}() -> ${name} { ${name}::${c} }\n`).join("");
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex("compiler",dest,hostCfg(arch));
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      for (const [mod,name,c] of cases) {
        expect(ts).toContain('from "'+mod.replaceAll("::","/")+'/'+name+'"');
        expect(ts).toContain("=> "+name+"."+c+";");
      }
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const check=join(dest,"check.ts");
      await Bun.write(check,`import * as ids from "./rustc_codegen_ssa/src/mir/retag";
console.log(ids.get_FieldIdx(),ids.get_ItemLocalId(),ids.get_DepNodeIndex(),ids.get_UniverseIndex(),ids.get_LocalExpnId());`);
      const run=Bun.spawnSync([process.execPath,check],{cwd:dest});
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("1 4294967040 1 0 0");
      const alias=render("use rustc_abi::FieldIdx as Slot; pub const SECOND: Slot = Slot::ONE;");
      expect(alias).toContain('import { FieldIdx as Slot } from "rustc_abi/FieldIdx"');
      expect(alias).toContain("SECOND: Slot = Slot.ONE");
      for (const bad of [
        source.replace("FOREVER_RED_NODE","SINGLETON_ZERO_DEPS_ANON_NODE"),
        source.replace("INVALID","CAN_USE_UNSTABLE_SORT"),
        source.replace("FieldIdx::ONE","FieldIdx::ROOT"),
        source.replace("FieldIdx::ONE","FieldIdx::ONE()"),
      ]) expect(()=>render(bad)).toThrow("索引成員");
      expect(()=>render("use rustc_abi::FieldIdx::ONE;")).toThrow();
    }
  });
});

test("local index impl must match every constant in its shared provider",async()=>{
  const file=join(process.cwd(),"compiler/rustc_abi/src/layout.rs");
  const original=readFileSync(file,"utf8").match(/rustc_index::newtype_index! \{[^]+?\n\}\n\nimpl FieldIdx \{[^]+?\n\}/)![0];
  await fixture({},async(_,out)=>{
    const index=moduleIndex("compiler",out);
    const target=index.target(file);
    const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
    const ts=render(original+"\npub fn second() -> FieldIdx { FieldIdx::ONE }");
    expect(ts).toContain("return FieldIdx.ONE;");
    await index.writePaths(new Map([[file,ts]]));
    const provider=readFileSync(join(out,"rustc_abi/src/layout.FieldIdx.index.ts"),"utf8");
    expect(provider.match(/export const ONE: FieldIdx = FieldIdx.from_u32\(1\);/g)).toHaveLength(1);
    expect(()=>render(original.replace("from_u32(1)","from_u32(2)"))).toThrow("索引實作");
    expect(()=>render(original.slice(0,-1)+"pub fn extra() {} }")).toThrow("索引實作");
    expect(()=>render(original+"\nimpl FieldIdx { pub const ONE: FieldIdx = FieldIdx::from_u32(1); }")).toThrow("索引實作");
  });
});

test("private MIR globs share index providers after resolving shadowing and visibility",async()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_build/src/builder/custom/parse.rs");
  const source=`use rustc_middle::mir::*;
use rustc_middle::thir::*;
pub fn basic_block(i: usize) -> BasicBlock { BasicBlock::from_usize(i) }
pub fn return_local() -> Local { Local::ZERO }
pub fn local_index(local: Local) -> usize { local.as_usize() }
pub const TEMP_BLOCK: BasicBlock = BasicBlock::MAX;
`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex("compiler",dest,hostCfg(arch));
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import { BasicBlock, Local } from "rustc_middle/mir";');
      expect(ts).not.toContain("thir");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const check=join(dest,"check.ts");
      await Bun.write(check,`import * as ids from "./rustc_mir_build/src/builder/custom/parse";
console.log(ids.basic_block(42),ids.local_index(ids.return_local()),ids.TEMP_BLOCK);`);
      const run=Bun.spawnSync([process.execPath,check],{cwd:dest});
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("42 0 4294967040");
      expect(render("use rustc_middle::mir::*; pub fn max() -> u32 { BasicBlock::MAX_AS_U32 }"))
        .toContain('import { BasicBlock } from "rustc_middle/mir"');
      expect(render("use rustc_middle::mir::*; pub fn index(local: Local) -> usize { local.as_usize() }"))
        .toContain('import { Local } from "rustc_middle/mir"');
      expect(render("use rustc_middle::mir::*; use rustc_abi::FieldIdx as Local; pub fn slot() -> Local { Local::ONE }"))
        .toContain('import { FieldIdx as Local } from "rustc_abi/FieldIdx"');
      expect(()=>render(source.replace("Local::ZERO","Local::ONE"))).toThrow("索引成員");
    }
  });
});

test("coverage test constants use MIR glob values without becoming public",async()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_transform/src/coverage/tests.rs");
  const original=readFileSync(file,"utf8");
  const source=original.match(/^use rustc_middle::mir::\*;/m)![0]+"\n"+
    original.match(/^const TEMP_BLOCK:.*;/m)![0];
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const index=moduleIndex("compiler",dest,hostCfg(arch),undefined,undefined,undefined,undefined,
        undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const constant=render(source);
      expect(similarity(source,constant)).toBeGreaterThanOrEqual(0.6);
      expect(constant).toContain('import { BasicBlock } from "rustc_middle/mir"');
      expect(constant).toContain("\nconst TEMP_BLOCK: BasicBlock = BasicBlock.MAX;");
      const probe=source+"\npub fn temporary_block() -> BasicBlock { TEMP_BLOCK }";
      const ts=render(probe);
      expect(similarity(probe,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      expect(api.temporary_block()).toBe(0xFFFF_FF00);
      expect("TEMP_BLOCK" in api).toBe(false);
      expect(()=>render(source.replace("::MAX","::INVALID"))).toThrow();
    }
  });
  expect(translate("const PRIVATE: u32 = 1;")).toContain("const PRIVATE: u32 = 1;\n\nexport {};");
  expect(()=>translate("const BAD: u8 = 256;")).toThrow("超出型別範圍");
});

test("grouped self keeps the sibling index reexport without requiring an unused module",async()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_transform/src/coverage/tests.rs");
  const original=readFileSync(file,"utf8");
  const source=original.match(/^use rustc_middle::mir::\*;/m)![0]+"\n"+
    original.slice(original.indexOf("use super::graph"),original.indexOf("struct MockBlocks"));
  const probe=source+"\npub fn probe(index: u32) -> BasicCoverageBlock { bcb(index) }"+
    "\npub fn temporary_block() -> BasicBlock { TEMP_BLOCK }";
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const index=moduleIndex("compiler",dest,hostCfg(arch),undefined,undefined,undefined,undefined,
        undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const excerpt=render(source);
      expect(similarity(source,excerpt)).toBeGreaterThanOrEqual(0.6);
      expect(excerpt).toContain('import { type u32, BasicCoverageBlock } from "./graph.enums";');
      const ts=render(probe);
      expect(similarity(probe,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      expect(api.probe(37)).toBe(37);
      expect(api.temporary_block()).toBe(0xFFFF_FF00);
      expect(()=>api.probe(0xFFFF_FF01)).toThrow();
      const renamed=source.replaceAll("BasicCoverageBlock","BlockId")
        .replace("{self, BlockId}","{self as cfg_graph, BasicCoverageBlock as BlockId}");
      expect(render(renamed)).toContain('BasicCoverageBlock as BlockId } from "./graph.enums"');
      expect(()=>render(source+"\nuse super::graph as graph;")).toThrow();
      expect(()=>render(source.replace("self,","self, Missing,"))).toThrow("尚未解析匯入");
      expect(()=>render(source.replace("use super::graph","pub use super::graph"))).toThrow();
      expect(()=>render(source+"\nfn read(v: graph::BasicCoverageBlock) -> BasicCoverageBlock { v }")).toThrow();
      expect(()=>render(renamed+"\nfn read(v: cfg_graph::BasicCoverageBlock) -> BlockId { v }")).toThrow();
    }
  });
});

test("grouped graph imports carry a crate-local type namespace and a runtime index",async()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_transform/src/coverage/tests.rs");
  const original=readFileSync(file,"utf8");
  const source=original.match(/^use rustc_middle::mir::\*;/m)![0]+"\n"+
    original.slice(original.indexOf("use super::graph"),original.indexOf("struct MockBlocks"))+
    "\npub fn borrow_graph(v: &graph::CoverageGraph) -> &graph::CoverageGraph { v }";
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const index=moduleIndex("compiler",dest,hostCfg(arch),undefined,undefined,undefined,undefined,
        undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import { type graph, type u32, BasicCoverageBlock } from "./graph.crate.enums"');
      expect(ts).toContain("v: graph.CoverageGraph");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      const value={};
      expect(api.borrow_graph(value)).toBe(value);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const key="rustc_mir_transform/coverage/graph";
      expect(paths["types/"+key]).toBeUndefined();
      const types=readFileSync(join(dest,paths["crate-types/"+key][0]),"utf8");
      expect(types).toContain("export type { CoverageGraph }");
      expect(types).not.toContain("BasicCoverageBlockData");
      expect(()=>render(source.replace("v: &graph::CoverageGraph","v: &graph::CoverageGraph<u32>"))).toThrow("型別參數");
      expect(()=>render(source.replace("{ v }","{ graph::CoverageGraph::from_mir(v) }"))).toThrow();
    }
  });
});

test("crate types share identity across named and qualified imports but stay out of public routes",async()=>{
  const local=`use crate::items;
use crate::items::Hidden as Local;
pub fn identity(v: items::Hidden) -> Local { v }`;
  const external="use renamed::items; pub fn identity(v: items::Public) -> items::Public { v }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items; mod consumer;",
    "library/src/items.rs":"pub(crate) struct Hidden; pub struct Public; struct Private;",
    "library/src/consumer.rs":local,
    "app/Cargo.toml":client,
    "app/src/lib.rs":external,
  },async(src,out)=>{
    const own=join(src,"library/src/consumer.rs"),other=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const render=(file:string,rs:string)=>translate(rs,index.target(file),index.resolver(file,index.target(file),()=>undefined,true));
    const first=render(own,local),second=render(other,external);
    expect(first).toContain('import type { Hidden as Local } from "crate-types/library/items"');
    expect(first).toContain('import type * as items from "crate-types/library/items"');
    await index.writePaths(new Map([[own,first],[other,second]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const read=(spec:string)=>readFileSync(join(out,paths[spec][0]),"utf8");
    expect(read("types/library/items")).not.toContain("Hidden");
    expect(read("type:library::items::Public")).not.toContain("Hidden");
    expect(read("type:library::items::Hidden")).not.toContain("Private");
    expect(()=>render(other,external.replaceAll("Public","Hidden"))).toThrow("不可見");
    expect(()=>render(own,local.replaceAll("Hidden","Private"))).toThrow("不可見");
    expect(()=>render(own,local.replace("use crate::items::Hidden","pub use crate::items::Hidden"))).toThrow();
  });
});

test("mixed same-crate enum and type imports use a separate namespace from public consumers",async()=>{
  const ownSource="use crate::items; pub fn get(v: items::Hidden) -> items::Kind { items::Kind::First }";
  const appSource="use renamed::items; pub fn get(v: items::Public) -> items::Kind { items::Kind::First }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items; mod consumer;",
    "library/src/items.rs":"pub enum Kind { First, Second } pub(crate) struct Hidden; pub struct Public;",
    "library/src/consumer.rs":ownSource,
    "app/Cargo.toml":client,
    "app/src/lib.rs":appSource,
  },async(src,out)=>{
    const own=join(src,"library/src/consumer.rs"),app=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const outputs=new Map<string,string>();
    for (const [file,rs] of [[own,ownSource],[app,appSource]]) {
      const target=index.target(file);
      const ts=translate(rs,target,index.resolver(file,target,()=>undefined,true));
      outputs.set(file,ts);
      await Bun.write(target,ts);
    }
    await index.writePaths(outputs);
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const read=(spec:string)=>readFileSync(join(out,paths[spec][0]),"utf8");
    expect(read("crate/library/items")).toContain('export type * from "crate-types/library/items"');
    expect(read("library/items")).toContain('export type * from "types/library/items"');
    expect(read("library/items")).not.toContain("crate-types");
    expect(read("types/library/items")).not.toContain("Hidden");
    for (const file of [own,app]) expect((await import(index.target(file))).get({})).toBe(0);
  });
});

test("SSA base types group imported declarations and project the two vector defaults",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/traits/type_.rs");
  const original=readFileSync(file,"utf8");
  const source="use rustc_abi::{AddressSpace, Float};\nuse super::BackendTypes;\n"+
    original.slice(original.indexOf("pub trait Base"),original.indexOf("pub trait Derived"));
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex("compiler",dest,hostCfg(arch));
      const target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import type { AddressSpace, Float, Option, Types, u64 } from "./@type_"');
      expect(ts).toContain('args: readonly Self["Type"][]');
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]),true);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const group=readFileSync(join(dest,paths["type:rustc_codegen_ssa::traits::type_::@use"][0]),"utf8");
      expect(group).toContain('export type { Types } from "./BackendTypes"');
      expect(group).toContain('export type { AddressSpace, Float } from "type:rustc_abi"');
      expect(group).toContain('export type { u64, Option } from "@rc2ts/compat"');
      expect(paths["@rc2ts/compat"]).toBeDefined();
      const {BaseTypeCodegenMethods}=await import(target);
      let calls=0;
      class Backend extends BaseTypeCodegenMethods {
        vector_element_type_and_length(ty:number) {
          calls++;
          return ty<0 ? null : [ty,BigInt(ty)];
        }
      }
      const backend=new Backend();
      for (const ty of [7,0,-1]) {
        expect(backend.vector_element_type(ty)).toBe(ty<0 ? null : ty);
        expect(backend.vector_length(ty)).toBe(ty<0 ? null : BigInt(ty));
      }
      expect(calls).toBe(6);
      for (const invalid of [
        source.replace("(elem, _)| elem","(_, elem)| elem"),
        source.replace("(elem, _)| elem","(elem, _, _)| elem"),
        source.replace("(elem, _)| elem","(elem, _)| missing"),
        source.replace("Option<(Self::Type, u64)>","(Self::Type, u64)"),
        source.replace("and_length(&self, ty: Self::Type)","and_length(&self, ty: u64)"),
      ]) expect(()=>render(invalid)).toThrow("tuple 投影");
      expect(()=>render(source.replace("Self::FunctionSignature","Self::Missing"))).toThrow("未知的關聯型別");
    }
  });
});

test("numeric enum methods require complete disjoint literal arms and preserve source order",()=>{
  const source=readFileSync("compiler/rustc_abi/src/lib.rs","utf8");
  const start=source.indexOf("pub enum Float {");
  const declaration=source.slice(start,source.indexOf("\n}",start)+2);
  const methods=source.slice(source.indexOf("pub fn ty_str(self)",start),source.indexOf("\n}",source.indexOf("pub fn is_ieee(self)",start)));
  const body=rustTokens(declaration).slice(4,-1);
  const {ts,variants}=numericEnum("Float",body,"Float");
  function render(source:string) {
    const tokens=rustTokens(source);
    const matches=[0,tokens.lastIndexOf("pub")].map(i=>literalMatch(tokens,i,"Float")!);
    return enumWithMatches("Float",body,ts,variants!,matches,"@rc2ts/compat");
  }
  const output=render(methods);
  expect(output).toContain('export const is_ieee = cases(Float,');
  expect(similarity(declaration+"impl Float {"+methods+"}",output)).toBeGreaterThanOrEqual(.6);
  for (const pattern of ["F16","F16 | F16","F16 | F32 | Other","F16 | F32 | F16B"])
    expect(render(methods.replace("F16 | F32",pattern))).toBe(ts);
  const predicate=methods.slice(methods.indexOf("pub fn is_ieee"));
  for (const invalid of ["use Other::*","use Float::*; let x = 0","use Float::F16"])
    expect(literalMatch(rustTokens(predicate.replace("use Float::*",invalid)),0,"Float")).toBeUndefined();
  expect(literalMatch(rustTokens(predicate.replace("=> true","=> test()")),0,"Float")).toBeUndefined();
});

test("SSA derived methods verify local and imported parents before dispatching ABI variants",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/type_.rs");
  const misc=join(root,"rustc_codegen_ssa/src/traits/misc.rs");
  const src=readFileSync(file,"utf8");
  const rs=`use rustc_abi::{AddressSpace, Float, Integer, Reg};
use rustc_middle::ty::Ty;
use rustc_middle::ty::layout::{HasTyCtxt, HasTypingEnv, TyAndLayout};
use rustc_target::callconv::{CastTarget, FnAbi};
use super::BackendTypes;
use super::misc::MiscCodegenMethods;
`+src.slice(src.indexOf("pub trait Base"),src.indexOf("    fn type_int("))+
    src.slice(src.indexOf("    fn type_from_integer"),src.indexOf("    fn type_needs_drop"))+"}\n"+
    src.slice(src.indexOf("pub trait Layout"),src.indexOf("pub trait ArgAbi"));
  await fixture(miscSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const parent=translate(readFileSync(misc,"utf8"),m.target(misc),m.resolver(misc,m.target(misc),()=>undefined,true));
      const target=m.target(file);
      const render=(code:string,provider=parent)=>translate(code,target,m.resolver(file,target,p=>p===misc ? provider : undefined,true));
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("MiscCodegenMethods<$tcx, Self> & HasTyCtxt<$tcx> & HasTypingEnv<$tcx>");
      expect(ts).toContain("extends BaseTypeCodegenMethods<Self>");
      await Bun.write(m.target(misc),parent);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts],[misc,parent]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const decl=(spec:string)=>readFileSync(join(dest,paths[spec][0]),"utf8");
      expect(decl("type:rustc_middle::ty::layout::HasTyCtxt")).toContain('import("type:rustc_abi::HasDataLayout").HasDataLayout');
      expect(decl("type:rustc_abi::HasDataLayout")).toContain("TargetDataLayout");
      expect(decl("type:rustc_middle::ty::layout::HasTypingEnv")).toContain("TypingEnv<$tcx>");
      const {DerivedTypeCodegenMethods}=await import(target);
      class Backend extends DerivedTypeCodegenMethods {
        type_i8(){return 8} type_i16(){return 16} type_i32(){return 32} type_i64(){return 64} type_i128(){return 128}
        type_f16(){return 16} type_f16b(){return 17} type_f32(){return 32} type_f64(){return 64}
        type_x87_f80(){return 80} type_f128(){return 128} type_ppcf128(){return 129}
      }
      const b=new Backend();
      const {Integer,Float}=await import(join(dest,paths.rustc_abi[0]));
      const {ty_str,is_ieee}=await import(join(dest,paths["enum:rustc_abi::Float"][0]));
      const variants=[Float.F16,Float.F16B,Float.F32,Float.F64,Float.X87F80,Float.F128,Float.PpcF128];
      expect(variants.map(ty_str)).toEqual(["f16","f16b","f32","f64","x87_f80","f128","ppcf128"]);
      expect(variants.map(is_ieee)).toEqual([true,false,true,true,false,true,false]);
      expect(()=>is_ieee(-1)).toThrow(RangeError);
      expect(["I8","I16","I32","I64","I128"].map(id=>b.type_from_integer(Integer[id]))).toEqual([8,16,32,64,128]);
      expect(["F16","F16B","F32","F64","X87F80","F128","PpcF128"].map(id=>b.type_from_float(Float[id])))
        .toEqual([16,17,32,64,80,128,129]);
      expect(()=>render(rs,"")).toThrow("父 trait");
      expect(()=>render(rs.replace("HasTyCtxt<'tcx>","HasTyCtxt<'bad>"))).toThrow("生命週期");
      expect(()=>render(rs.replace("HasTypingEnv<'tcx>","HasTypingEnv"))).toThrow("型別參數");
      expect(()=>render(rs.replace("self.type_i8()","self.type_ptr_ext()"))).toThrow("父 trait 方法");
      expect(()=>render(rs.replace("I16 =>","I8 =>"))).toThrow("重複");
      expect(()=>render(rs.replace("I16 => self.type_i16(),",""))).toThrow("缺少變體");
    }
  });
},30000);

test("SSA field match follows both Deref impls and verifies imported predicate arguments",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/type_.rs");
  const misc=join(root,"rustc_codegen_ssa/src/traits/misc.rs");
  const src=readFileSync(file,"utf8");
  const rs=src.slice(0,src.indexOf("    fn type_from_primitive"))
    .replace("Integer, Primitive, Reg, Scalar","Integer, Reg").replace("ArgAbi, ","")
    .replace("use crate::mir::place::PlaceRef;","")+"}\n"+
    src.slice(src.indexOf("pub trait Layout"),src.indexOf("pub trait ArgAbi"));
  await fixture(miscSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const parent=translate(readFileSync(misc,"utf8"),m.target(misc),m.resolver(misc,m.target(misc),()=>undefined,true));
      const target=m.target(file);
      const render=(code:string)=>translate(code,target,m.resolver(file,target,p=>p===misc ? parent : undefined,true));
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain(".early_sess.target.options.c_int");
      await Bun.write(m.target(misc),parent);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts],[misc,parent]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const {Integer}=await import(join(dest,paths.rustc_abi[0]));
      const {DerivedTypeCodegenMethods}=await import(target);
      const ctx={},env={};
      let reads=0;
      const options={c_int:Integer.I16};
      class Backend extends DerivedTypeCodegenMethods {
        sess(){reads++;return {early_sess:{target:{options}}}}
        type_i16(){return 16}
        type_i32(){return 32}
        tcx(){return ctx}
        typing_env(){return env}
      }
      const b=new Backend();
      expect(b.type_int()).toBe(16);
      options.c_int=Integer.I32;
      expect(b.type_int()).toBe(32);
      for (const name of ["I8","I64","I128"]) {
        options.c_int=Integer[name];
        expect(()=>b.type_int()).toThrow("Unsupported c_int: "+name);
      }
      expect(reads).toBe(5);
      const ty={
        needs_drop:(a:unknown,b:unknown)=>a===ctx && b===env,
        is_sized:()=>false,
        is_freeze:()=>true,
      };
      expect([b.type_needs_drop(ty),b.type_is_sized(ty),b.type_is_freeze(ty)]).toEqual([true,false,true]);
      expect(()=>render(rs.replace(".target.c_int",".target.missing"))).toThrow("欄位路徑");
      expect(()=>render(rs.replace("self.sess()","self.tcx()"))).toThrow("欄位路徑");
      expect(()=>render(rs.replace("Integer::I16","Float::F16"))).toThrow("欄位路徑");
      expect(()=>render(rs.replace("ty.is_sized","ty.not_a_method"))).toThrow("查詢方法");
      expect(()=>render(rs.replace("self.tcx(), self.typing_env()","self.typing_env(), self.tcx()"))).toThrow("查詢方法");
    }
  });
},30000);

test("SSA tuple globs retain ignored fields and verify scalar accessor return types",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/type_.rs");
  const misc=join(root,"rustc_codegen_ssa/src/traits/misc.rs");
  const src=readFileSync(file,"utf8");
  const rs=src.slice(0,src.indexOf("impl<'tcx, T>")).replace("ArgAbi, ","")
    .replace("use crate::mir::place::PlaceRef;","")+
    src.slice(src.indexOf("pub trait Layout"),src.indexOf("pub trait ArgAbi"));
  await fixture(miscSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const parent=translate(readFileSync(misc,"utf8"),m.target(misc),m.resolver(misc,m.target(misc),()=>undefined,true));
      const target=m.target(file);
      const render=(code:string)=>translate(code,target,m.resolver(file,target,p=>p===misc ? parent : undefined,true));
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("this.type_from_primitive(s.primitive())");
      await Bun.write(m.target(misc),parent);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts],[misc,parent]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const decl=(spec:string)=>readFileSync(join(dest,paths[spec][0]),"utf8");
      const tuple=decl("type:rustc_abi::Primitive::@tuple");
      expect(tuple).toContain('["Int", Integer, Signedness]');
      expect(tuple).toContain('["Pointer", AddressSpace]');
      expect(decl("type:rustc_codegen_ssa::traits::type_::@ScalarMethods")).toContain('primitive(): import("type:rustc_abi::Primitive::@tuple").Primitive');
      const {Integer,Float}=await import(join(dest,paths.rustc_abi[0]));
      const {Signedness}=await import(join(dest,paths["enum:rustc_abi::Signedness"][0]));
      const {DerivedTypeCodegenMethods}=await import(target);
      class Backend extends DerivedTypeCodegenMethods {
        type_i8(){return 8}
        type_i32(){return 32}
        type_f64(){return 64}
        type_ptr_ext(address:unknown){return address}
      }
      const b=new Backend(),address={id:7};
      expect(b.type_from_primitive(["Bool"])).toBe(8);
      expect(b.type_from_primitive(["Float",Float.F64])).toBe(64);
      expect(b.type_from_primitive(["Pointer",address])).toBe(address);
      for (const sign of [Signedness.Unsigned,Signedness.Signed]) {
        const value=["Int",Integer.I32,sign];
        expect(b.type_from_scalar({primitive:()=>value})).toBe(32);
        expect(value[2]).toBe(sign);
      }
      expect(()=>render(rs.replace("Int(i, _)","Int(_, i)"))).toThrow("欄位型別");
      expect(()=>render(rs.replace("Float(f) =>","Int(f, _) =>"))).toThrow("重複");
      expect(()=>render(rs.replace("Bool => self.type_i8(),",""))).toThrow("缺少變體");
      expect(()=>render(rs.replace("s.primitive()","s.is_bool()"))).toThrow("列舉方法");
      expect(()=>render(rs.replace("use Primitive::*;","use Integer::*;"))).toThrow();
    }
  });
},30000);

test("complete SSA type traits enforce blanket bounds and preserve x87 defaults",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_codegen_ssa/src/traits");
  const file=join(dir,"type_.rs"),misc=join(dir,"misc.rs");
  const source=readFileSync(file,"utf8");
  await fixture(miscSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const parent=translate(readFileSync(misc,"utf8"),m.target(misc),m.resolver(misc,m.target(misc),()=>undefined,true));
      const target=m.target(file);
      const render=(code:string)=>translate(code,target,m.resolver(file,target,p=>p===misc ? parent : undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("DerivedTypeCodegenMethodsBounds<$tcx, T extends Types> = BaseTypeCodegenMethods<T> & MiscCodegenMethods<$tcx, T> & HasTyCtxt<$tcx> & HasTypingEnv<$tcx>");
      expect(ts).toContain("idx: mut<usize>");
      expect(ts).toContain('dst: PlaceRef<$tcx, Self["Value"]>');
      expect(ts).toContain("DerivedTypeCodegenMethods<$tcx, Self> & LayoutTypeCodegenMethods<$tcx, Self> & TypeMembershipCodegenMethods<$tcx, Self>");
      await Bun.write(m.target(misc),parent);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts],[misc,parent]]));
      const {ArgAbiBuilderMethods}=await import(target);
      class Builder extends ArgAbiBuilderMethods {}
      const builder=new Builder();
      const value={bits:0x7f800001};
      expect(builder.x87_lossless_float_to_fp_stack(value,true)).toBe(value);
      expect(builder.x87_lossless_fp_stack_to_float(value,{},false)).toBe(value);
      expect(Object.is(builder.x87_lossless_fp_stack_to_float(-0,{},true),-0)).toBe(true);
      expect(()=>render(source.replace("Self: BaseTypeCodegenMethods + ","Self: "))).toThrow("缺少父 trait");
      expect(()=>render(source.replace("Self: BaseTypeCodegenMethods","Self: HasTypingEnv<'tcx>"))).toThrow("重複的父 trait");
      expect(()=>render(source.replace("for T where","for U where"))).toThrow();
      expect(()=>render(source.replace("+ TypeMembershipCodegenMethods<'tcx>;","+ Unknown<'tcx>;"))).toThrow("別名成員");
      expect(()=>render(source.replace("let _ = float_type;","let _ = missing;"))).toThrow("忽略的參數");
      expect(()=>render(source.replace("        value\n    }","        no_undef\n    }"))).toThrow("回傳型別");
    }
  });
},30000);

test("SSA public trait groups preserve erased aliases before and after the facade is translated",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_codegen_ssa/src/traits");
  const file=join(dir,"type_.rs"),misc=join(dir,"misc.rs"),facade=join(dir,"mod.rs");
  const consumer=join(root,"rustc_codegen_llvm/src/type_.rs");
  const group=readFileSync(facade,"utf8").match(/pub use self::type_::\{[^}]+\};/s)![0];
  const local="mod type_;\n"+group;
  const external=group.replace("self::type_","rustc_codegen_ssa::traits");
  await fixture(miscSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const index=()=>moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      let m=index();
      const outputs=new Map<string,string>();
      const render=(path:string,src:string)=>translate(src,m.target(path),m.resolver(path,m.target(path),p=>outputs.get(p),true));
      const emit=async(path:string,src=readFileSync(path,"utf8"))=>{
        const ts=render(path,src);
        expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
        await Bun.write(m.target(path),ts);
        outputs.set(path,ts);
        return ts;
      };
      await emit(misc);
      const body=await emit(file);
      outputs.set(file,body.replace("export abstract class ArgAbiBuilderMethods","abstract class ArgAbiBuilderMethods"));
      expect(()=>render(facade,local)).toThrow("未匯出 trait");
      outputs.set(file,body.replace(" & TypeMembershipCodegenMethods<$tcx, Self>;",";"));
      expect(()=>render(facade,local)).toThrow("trait 別名");
      expect(()=>render(consumer,external)).toThrow("依賴未翻譯");
      outputs.set(file,body);
      expect(()=>render(consumer,external.replace("::traits::","::traits::type_::"))).toThrow();
      const fallback=await emit(consumer,external);
      const key="rustc_codegen_ssa/traits/@type_",alias="rustc_codegen_ssa::traits::TypeCodegenMethods";
      expect(fallback).toContain('from "'+key+'"');
      await m.writePaths(outputs);
      const config=()=>Bun.file(join(dest,"tsconfig.json")).json();
      const first=await config();
      expect(first.compilerOptions.paths[alias]).toEqual(["./rustc_codegen_ssa/src/traits/type_.ts"]);
      expect(first.compilerOptions.paths[key]).toEqual(first.compilerOptions.paths[alias]);
      expect(first.compilerOptions.paths["rustc_codegen_ssa::traits::type_"]).toBeUndefined();
      expect(first.rc2ts.fallbackOwners[alias]).toBe("./rustc_codegen_ssa/src/traits/mod.ts");
      const api=await import(m.target(consumer));
      expect(Object.keys(api).sort()).toEqual(["ArgAbiBuilderMethods","BaseTypeCodegenMethods","DerivedTypeCodegenMethods","TypeMembershipCodegenMethods"]);
      expect(api.DerivedTypeCodegenMethods).toBe((await import(m.target(file))).DerivedTypeCodegenMethods);
      m=index();
      const forwarded=await emit(facade,local);
      await m.writePaths(new Map([[facade,forwarded]]),true);
      const intermediate=await config();
      expect(intermediate.compilerOptions.paths[key]).toEqual(["./rustc_codegen_ssa/src/traits/mod.ts"]);
      expect(intermediate.rc2ts.traitGroupUsers["./rustc_codegen_llvm/src/type_.ts"]).toBe(key);
      m=index();
      const via=await emit(consumer,external);
      for (const ts of [fallback,forwarded,via]) {
        expect(ts).toContain("type LayoutTypeCodegenMethods, type TypeCodegenMethods");
        expect(ts).not.toContain("DerivedTypeCodegenMethodsBounds");
      }
      expect(via).toContain('from "rustc_codegen_ssa::traits"');
      await m.writePaths(new Map([[consumer,via]]),true);
      const second=await config();
      expect(second.compilerOptions.paths[key]).toBeUndefined();
      expect(second.rc2ts.traitGroupUsers).toBeUndefined();
      expect(second.compilerOptions.paths[alias]).toEqual(["./rustc_codegen_ssa/src/traits/mod.ts"]);
      expect(second.rc2ts.fallbackOwners?.[alias]).toBeUndefined();
    }
  });
},30000);

test("standard trait aliases resolve a prelude trait and a renamed module across macro collisions",async()=>{
  const sys={
    ...miscSources,
    "../sys/core/src/lib.rs":`
      pub mod marker { pub trait Copy {} pub macro Copy($item:item) {} }
      pub mod fmt { pub macro Debug($item:item) {} pub trait Debug {} pub trait Generic<T> {} pub struct Plain {} }
    `,
    "../sys/std/src/lib.rs":`
      pub use core::fmt;
      pub mod prelude { pub mod rust_2024 { pub use core::marker::Copy; } }
    `,
    "app/Cargo.toml":manifest,
    "app/src/lib.rs":"pub mod enabled; pub mod disabled;",
    "app/src/enabled.rs":"use std::fmt as display; pub trait PrintableObject = Copy + display::Debug;",
    "app/src/disabled.rs":"#![no_implicit_prelude] use ::std::fmt as display; pub trait PrintableObject = Copy + display::Debug;",
  };
  await fixture(sys,async(src,out)=>{
    const m=moduleIndex(src,out,hostCfg("arm64"),undefined,join(out,"../sys"));
    const file=join(src,"app/src/enabled.rs"),disabled=join(src,"app/src/disabled.rs");
    const source=readFileSync(file,"utf8");
    const render=(text:string,f=file)=>translate(text,m.target(f),m.resolver(f,m.target(f),()=>undefined,true));
    expect(m.resolvePath(file,["std","prelude","rust_2024","Copy"])?.kind).toBe("trait");
    expect(m.resolvePath(file,["display","Debug"])?.kind).toBe("trait");
    const ts=render(source);
    expect(ts).toContain("export type PrintableObject = Copy & display.Debug;");
    expect(ts).toContain('import type * as display from "traits/std/fmt";');
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    expect(()=>render(source.replace("Debug","Generic"))).toThrow("trait 約束");
    expect(()=>render(source.replace("Debug","Plain"))).toThrow("trait 約束");
    expect(()=>render(source.replace("Debug","Missing"))).toThrow("trait 約束");
    expect(render(source.replace("Copy +","Copy + Copy +"))).toContain("Copy & Copy & display.Debug");
    expect(()=>render(source,disabled)).toThrow("trait 約束");
    expect(render("use std::fmt::Debug as Print; pub trait PrintableObject = Copy + Print;"))
      .toContain("import type { Debug as Print }");
  });
});

const codegenSources={
  ...miscSources,
  "../sys/core/src/lib.rs":miscSources["../sys/core/src/lib.rs"]+`
    pub mod iter {
      pub trait Iterator {}
      pub trait ExactSizeIterator: Iterator { fn len(&self) -> usize { 0 } }
    }
    pub mod ops {
      pub const trait Deref { type Target: ?Sized; fn deref(&self) -> &Self::Target; }
      mod range { pub struct Range<T> { pub start:T, pub end:T } } pub use range::Range; }
    pub mod marker { pub trait Sized {} pub trait Copy {} pub macro Copy($item:item) {} }
    pub mod fmt { pub trait Debug {} }
  `,
  "../sys/std/src/lib.rs":`
    pub struct String {}
    pub use core::{cell, ops, fmt, iter};
    pub mod prelude { pub mod rust_2024 { pub use crate::String; pub use core::marker::{Copy, Sized}; pub use crate::iter::ExactSizeIterator; } }
  `,
};

const writeSources={
  ...codegenSources,
  "../sys/alloc/Cargo.toml":manifest.replace("demo","alloc"),
  "../sys/alloc/src/lib.rs":"pub mod boxed { pub struct Box<T>(T); }",
  "../sys/core/src/lib.rs":codegenSources["../sys/core/src/lib.rs"].replace("pub trait Copy {}",
    "pub trait Copy {} pub unsafe auto trait Send {} pub unsafe auto trait Sync {}")+ `
    pub mod any { pub trait Any: 'static {} }
    pub mod convert { pub type Infallible = !; }
    pub mod clone { pub trait Clone {} }`,
  "../sys/std/Cargo.toml":codegenSources["../sys/std/Cargo.toml"]+'\nalloc={path="../alloc"}',
  "../sys/std/src/lib.rs":codegenSources["../sys/std/src/lib.rs"].replace("pub use crate::String;",
    "pub use crate::String; pub use core::marker::{Send,Sync}; pub use core::clone::Clone; pub use alloc::boxed::Box;")+`
    pub use core::{any,convert};
    pub mod path { pub struct PathBuf {} }`,
};

test("SSA write backend resolves static signatures and only eliminates a verified empty match",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/traits/write.rs");
  const src=readFileSync(file,"utf8");
  await fixture(writeSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),lib=join(out,"../sys");
      const m=moduleIndex("compiler",dest,hostCfg(arch),undefined,lib);
      const target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("abstract class WriteBackendMethods extends Clone");
      expect(ts).toContain("export namespace WriteBackendMethods {");
      expect(ts).toContain("interface Static<Self extends WriteBackendMethods>");
      expect(ts).toContain('mut<ModuleCodegen<Self["Module"]>>');
      expect(ts).toContain('abstract ModuleBuffer: ModuleBufferMethods;');
      expect(ts).toContain('Vec<ThinModule<Self>>');
      expect(ts).toContain("type Infallible = never;");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const read=(id:string)=>readFileSync(join(dest,paths[id][0]),"utf8");
      expect(read("traits/std/prelude/rust_2024")).toContain("export abstract class Clone");
      expect(read("traits/std/prelude/rust_2024")).toContain("core::marker::Send");
      expect(read("type:rustc_codegen_ssa::back::write")).toContain("type ThinLtoInput<B>");
      const {WriteBackendMethods}=await import(target);
      class Backend extends WriteBackendMethods {}
      expect(new Backend().supports_parallel()).toBe(true);
      expect(Backend.thread_profiler()).toBeNull();
      expect(run(src.replaceAll("Infallible","Empty").replace("convert::Empty","convert::Infallible as Empty"))).toContain("type Empty = never;");
      expect(()=>run(src.replace("std::convert::Infallible","std::path::PathBuf as Infallible"))).toThrow("空型別");
      expect(()=>run(src.replace("std::any::Any","std::marker::Send as Any"))).toThrow("裝箱型別");
      expect(()=>run(src.replace("Box::new(())","Box::new(true)"))).toThrow();
      expect(()=>run(src.replace("match *self {}","match *self { _ => panic!() }"))).toThrow();
      expect(()=>run(src.replace("Self::ModuleBuffer;","Self::Other;"))).toThrow("關聯型別");
      expect(()=>run(src.replace("type ModuleBuffer: ModuleBufferMethods","type ModuleBuffer: Unknown"))).toThrow();
      expect(()=>run(src.replace("fn data(&self) -> &[u8] {","fn data(&self) -> &[u32] {"))).toThrow("簽名不符");
    }
  });
},30000);

test("SSA CodegenObject preserves standard bounds with six private modules and public reexports",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_codegen_ssa/src/traits"),file=join(dir,"mod.rs");
  const src=readFileSync(file,"utf8");
  const rs=src.slice(0,src.indexOf("pub trait CodegenMethods"))
    .replace(/^(?:pub use self::|mod )(?:builder|backend|abi|asm|coverageinfo|declare|intrinsic)\b[^;]*;\n/gm,"")
    .replace(/^use rustc_.*\n/gm,"");
  await fixture(writeSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const outputs=new Map<string,string>();
      for (const name of ["consts","debuginfo","misc","statics","type_","write","mod"]) {
        const f=join(dir,name+".rs"),target=m.target(f),source=f===file ? rs : readFileSync(f,"utf8");
        const ts=translate(source,target,m.resolver(f,target,p=>outputs.get(p),true));
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        outputs.set(f,ts);
        await Bun.write(target,ts);
      }
      const ts=outputs.get(file)!;
      expect(ts).toContain("export type CodegenObject = Copy & fmt.Debug;");
      expect(ts).toContain('export { type StaticBuilderMethods, type StaticCodegenMethods } from "./statics";');
      await m.writePaths(outputs);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["rustc_codegen_ssa::traits::CodegenObject"]).toEqual(["./rustc_codegen_ssa/src/traits/mod.ts"]);
      const read=(key:string)=>readFileSync(join(dest,paths[key][0]),"utf8");
      expect(read("traits/std/fmt")).toContain("type:trait:core::fmt::Debug");
      expect(read("traits/std/prelude/rust_2024")).toContain("type:trait:core::marker::Copy");
      const api=await import(m.target(file));
      expect(api.WriteBackendMethods.thread_profiler()).toBeNull();
      expect(api.ModuleBufferMethods).toBeUndefined();
      expect(api.CodegenObject).toBeUndefined();
      expect(api.DerivedTypeCodegenMethods).toBe((await import(m.target(join(dir,"type_.rs")))).DerivedTypeCodegenMethods);
    }
  });
},30000);

test("SSA CodegenMethods checks inherited results against imports and projects query methods",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_codegen_ssa/src/traits"),file=join(dir,"mod.rs");
  const rs=readFileSync(file,"utf8")
    .replace(/^(?:pub use self::|mod )(?:builder|backend)\b[^;]*;\n/gm,"");
  await fixture(writeSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const builder=join(dir,"builder.rs"),client=join(root,"rustc_codegen_llvm/src/type_.rs");
      const builderSource=readFileSync(builder,"utf8");
      const excerpt=builderSource.match(/^use super::.*;/gm)!.join("\n")+"\n"+
        builderSource.match(/pub enum OverflowOp[^}]+}/s)![0];
      const outputs=new Map<string,string>();
      const render=(f:string,src:string)=>translate(src,m.target(f),m.resolver(f,m.target(f),p=>{
        if (p===file && f!==file && !outputs.has(file)) throw new Error("type-only import loaded unfinished parent "+f);
        return outputs.get(p);
      },true));
      for (const name of ["abi","asm","consts","coverageinfo","debuginfo","declare","intrinsic","misc","statics","type_","write","mod"]) {
        const f=join(dir,name+".rs"),source=f===file ? rs : readFileSync(f,"utf8");
        if (f===file) {
          const project=(src:string)=>translate(src,m.target(builder),m.resolver(builder,m.target(builder),(p,probe)=>{
            if (p===file && probe!=="type-only") throw new Error("unexpected parent dependency");
            return outputs.get(p);
          },true));
          const statics=join(dir,"statics.rs"),provider=outputs.get(statics)!;
          outputs.set(statics,provider.replace("export type StaticCodegenMethods","type StaticCodegenMethods"));
          expect(()=>project(excerpt)).toThrow("StaticCodegenMethods");
          outputs.set(statics,provider);
          const projected=project(excerpt);
          expect(similarity(excerpt,projected)).toBeGreaterThanOrEqual(0.6);
          expect(projected).toContain('import type { CodegenMethods, StaticBuilderMethods } from "./@mod"');
          expect(project(excerpt.replace("CodegenMethods, Static","CodegenMethods as Methods, Static")))
            .toContain("CodegenMethods as Methods");
          outputs.set(builder,projected);
          await Bun.write(m.target(builder),projected);
          await m.writePaths(outputs);
          const before=await Bun.file(join(dest,"tsconfig.json")).json();
          const user="./rustc_codegen_ssa/src/traits/builder.ts";
          expect(before.rc2ts.typeUsers[user]).toContain("type:rustc_codegen_ssa::traits::@bounds");
          expect(before.rc2ts.typeUsers[user]).toContain("type:rustc_middle::ty::layout::FnAbiOf");
          const view=readFileSync(join(dest,"rustc_codegen_ssa/src/traits/@mod.d.ts"),"utf8");
          expect(view).toContain("export type CodegenMethods<$tcx, T extends Backend<$tcx, T>>");
          expect(view).toContain('export type { StaticBuilderMethods } from "./statics";');
          expect(view).not.toContain('from "./mod"');
          expect(view).not.toContain("GlobalAsmOperandRef");
          expect(await Bun.file(m.target(file)).exists()).toBe(false);
        }
        const ts=render(f,source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        outputs.set(f,ts);
        await Bun.write(m.target(f),ts);
      }
      const ts=outputs.get(file)!;
      expect(ts).toContain("LayoutOf<$tcx, { LayoutOfResult: TyAndLayout<$tcx> }>");
      expect(ts).toContain("FnAbiOf<$tcx, { FnAbiOfResult: FnAbi<$tcx, Ty<$tcx>> }>");
      expect(ts).toContain('export type * from "./@mod.exports";');
      expect(ts).toContain('import type { FnAbiOf, LayoutOf, TyAndLayout } from "rustc_middle/ty/layout";');
      const subset=rs.replace(/^(?:pub use self::|mod )(?:abi|coverageinfo|intrinsic|misc)\b[^;]*;\n/gm,"");
      expect(similarity(subset,render(file,subset))).toBeGreaterThanOrEqual(0.6);
      await m.writePaths(outputs);
      // Exercise a fresh index too. Consumers must validate providers
      // from disk, without relying on a previous in-memory alias render.
      const group=rs.match(/pub use self::type_::\{[^}]+/s)![0].replace("self::type_","rustc_codegen_ssa::traits");
      const forward=group+"    CodegenMethods,\n};";
      const index=moduleIndex(root,dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const consume=(f:string,src:string,override?:string)=>translate(src,index.target(f),index.resolver(f,index.target(f),p=>{
        if (p===file && override!==undefined) return override;
        return outputs.has(p) ? readFileSync(index.target(p),"utf8") : undefined;
      },true));
      for (const invalid of [ts.replace(" & s.AsmCodegenMethods<$tcx>",""),
                             ts.replace('from "rustc_middle/ty/layout"','from "other/layout"'),
                             ts.replace("FnAbiOfResult: FnAbi","FnAbiOfResult: Never")]) {
        expect(()=>consume(builder,excerpt,invalid)).toThrow("trait 別名");
        expect(()=>consume(client,forward,invalid)).toThrow("trait 別名");
      }
      const gcc=join(root,"rustc_codegen_gcc/src/coverageinfo.rs");
      const original=readFileSync(gcc,"utf8");
      const coverage=consume(gcc,original);
      expect(similarity(original,coverage)).toBeGreaterThanOrEqual(0.6);
      expect(coverage).toContain('from "rustc_codegen_ssa::traits::CoverageInfoBuilderMethods"');
      expect(()=>consume(gcc,original,ts.replace('from "./coverageinfo"', 'from "./declare"'))).toThrow("trait 轉送");
      const built=consume(builder,excerpt),via=consume(client,forward);
      expect(similarity(excerpt,built)).toBeGreaterThanOrEqual(0.6);
      expect(similarity(forward,via)).toBeGreaterThanOrEqual(0.6);
      expect(built).toContain('import type { CodegenMethods, StaticBuilderMethods } from "./mod"');
      expect(new Bun.Transpiler({loader:"ts",trimUnusedImports:true}).transformSync(built)).not.toContain("import ");
      expect(via).toContain('type CodegenMethods } from "rustc_codegen_ssa::traits"');
      await Bun.write(index.target(builder),built);
      await Bun.write(index.target(client),via);
      await index.writePaths(new Map([[builder,built],[client,via]]),true);
      expect((await import(index.target(builder))).OverflowOp.Mul).toBe(2);
      const forwarded=await import(index.target(client));
      expect(forwarded.CodegenMethods).toBeUndefined();
      expect(forwarded.DerivedTypeCodegenMethods).toBe((await import(index.target(file))).DerivedTypeCodegenMethods);
      const config=await Bun.file(join(dest,"tsconfig.json")).json();
      expect(config.rc2ts.typeUsers["./rustc_codegen_ssa/src/traits/builder.ts"]).toBeUndefined();
      expect(config.rc2ts.typeUsers["./rustc_codegen_ssa/src/traits/mod.ts"]).toContain("type:rustc_codegen_ssa::traits::@bounds");
      const paths=config.compilerOptions.paths;
      for (const key of ["rustc_middle/ty","rustc_middle/ty/layout","rustc_target/callconv"])
        expect(paths[key]).toEqual(["./@deps/compiler/"+key+".exports.d.ts"]);
      const extra=readFileSync(join(dest,"rustc_codegen_ssa/src/traits","@mod.exports.d.ts"),"utf8");
      expect(extra.split("\n").filter(line=>line.startsWith("export "))).toEqual([
        'export type { GlobalAsmOperandRefValue, InlineAsmOperandRefValue } from "./asm";',
      ]);
      const read=(name:string)=>readFileSync(join(dest,"rustc_middle/src/ty/layout."+name+".trait.d.ts"),"utf8");
      expect(read("LayoutOf")).toContain("spanned_layout_of(ty:");
      expect(read("FnAbiOf").match(/R\["FnAbiOfResult"\]/g)).toHaveLength(3);
      const api=await import(m.target(file));
      expect(api.CodegenMethods).toBeUndefined();
      expect(api.GlobalAsmOperandRef).toBe((await import(m.target(join(dir,"asm.rs")))).GlobalAsmOperandRef);
      const asm=join(dir,"asm.rs"),provider=outputs.get(asm)!;
      outputs.set(asm,provider.replace("export type InlineAsmOperandRefValue","type InlineAsmOperandRefValue"));
      expect(()=>render(file,rs)).toThrow("未匯出列舉資料型別");
      outputs.set(asm,provider);
      expect(()=>render(file,rs.replace("&'tcx FnAbi","FnAbi"))).toThrow("不符合父 trait");
      expect(()=>render(file,rs.replace("&'tcx FnAbi","&'other FnAbi"))).toThrow("需要 tcx");
      expect(()=>render(file,rs.replace("Ty<'tcx>","TyAndLayout<'tcx>"))).toThrow("不符合父 trait");
      expect(()=>render(file,rs.replace("LayoutOfResult","Unknown"))).toThrow("需要 Unknown");
    }
  });
},30000);

test("fixed array inference keeps one literal length for a shared const parameter",()=>{
  function length<const N extends number>(a:Fixed<number,N>, b:Fixed<number,N>):N {
    expect(a.length).toBe(b.length);
    return a.length;
  }
  const empty:0=length([],[]);
  const two:2=length([1,2],[3,4]);
  expect([empty,two]).toEqual([0,2]);
  type Reject<T extends never>=T;
  type Union=Reject<Fixed<number,1|2>>;
  type Dynamic=Reject<Fixed<number,number>>;
});

// Minimal declarative macros exercise the same forwarding chain as the
// supplied bitflags package without requiring a registry for unit tests.
const flagSources={
  "../flags/Cargo.toml":'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"',
  "../flags/src/lib.rs":`
pub trait Bits { const EMPTY: Self; }
macro_rules! impl_bits { ($t:ty, $i:ty,) => { impl Bits for $t { const EMPTY: $t = 0; } } }
impl_bits!(u8,i8,);
#[macro_export] macro_rules! bitflags {
  ($(#[$attr:meta])* pub struct $name:ident : $ty:ty { $($fields:tt)* }) => {
    $crate::__declare_public_bitflags! { $name }
    $crate::__impl_public_bitflags_consts! { $name $($fields)* }
    $crate::__impl_public_bitflags_forward! { $name }
    $crate::__impl_internal_bitflags! { $ty }
  }
}
#[macro_export] macro_rules! __declare_public_bitflags {
  ($name:ident) => { pub struct $name(<$name as $crate::__private::PublicFlags>::Internal); }
}
#[macro_export] macro_rules! __impl_public_bitflags_consts {
  ($name:ident $(const $id:ident = $value:expr;)*) => {
    impl $name { $(pub const $id: Self = Self::from_bits_retain($value);)* }
  }
}
#[macro_export] macro_rules! __impl_public_bitflags_forward {
  ($name:ident) => { $crate::__impl_bitflags! { $name { Self(InternalBitFlags::empty()) } { self.0.contains(other.0) } } }
}
#[macro_export] macro_rules! __impl_internal_bitflags {
  ($ty:ty) => { $crate::__impl_public_bitflags! { $ty } }
}
#[macro_export] macro_rules! __impl_public_bitflags {
  ($ty:ty) => { $crate::__impl_bitflags! { InternalBitFlags { Self(<$ty as $crate::Bits>::EMPTY) } { self.0 & other.0 == other.0 } } }
}
#[macro_export] macro_rules! __impl_bitflags {
  ($name:ident $body:block $contains:block) => { impl $name {
    pub const fn empty() -> Self $body
    pub const fn contains(&self, other: Self) -> bool $contains
  } }
}`
};

test("checked constructors require the complete inherent conversion and matching local",()=>{
  const source=`impl Length {
    pub fn new_units(input: impl TryInto<u64>) -> Length {
      let input: u64 = input.try_into().ok().unwrap();
      Length { units: input }
    }
  }`;
  const scan=(s:string)=>{
    const tokens=rustTokens(s);
    return checkedConstructors(tokens,0,tokens.length-1);
  };
  const ts=constructorObject("Length",scan(source));
  expect(ts).toContain("new_units($input: TryInto<u64>): Length");
  expect(ts).toContain("{ units: input }");
  for (const bad of [source.replace("unwrap()","unwrap_or(0)"),source.replace("units: input","units: 1"),
                     source.replace("pub fn","fn"),source.replace("TryInto<u64>","TryInto<u32>")])
    expect(scan(bad).size).toBe(0);
});

test("integer TryInto preserves exact u64 bounds and rejects lossy numbers",()=>{
  const unwrap=(n:number|bigint)=>u64.try_into(n).ok().unwrap();
  expect(unwrap(0)).toBe(0n);
  expect(unwrap(0xffff_ffff_ffff_ffffn)).toBe(0xffff_ffff_ffff_ffffn);
  for (const n of [-1,-1n,0.25,2**53,1n<<64n]) expect(()=>unwrap(n)).toThrow(RangeError);
});

test("SSA comparison helpers project imported match arms and keep the actual enum types",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_codegen_ssa/src");
  const base=join(dir,"base.rs"),client=join(dir,"traits/builder.rs"),source=readFileSync(base,"utf8");
  const imports="use rustc_abi::Signedness;\nuse rustc_middle::mir::BinOp;\nuse rustc_span::bug;\nuse crate::common::{IntPredicate, RealPredicate};\n";
  const start=source.indexOf("pub(crate) fn bin_op_to_icmp"),end=source.indexOf("pub fn compare_simd_types");
  const rs=imports+source.slice(start,end);
  const consumer=`use rustc_abi::Signedness;
use rustc_middle::mir::BinOp;
use crate::common::{IntPredicate, RealPredicate};
use crate::base::bin_op_to_fcmp_predicate;
pub fn integer(op: BinOp, signedness: Signedness) -> IntPredicate {
    crate::base::bin_op_to_icmp_predicate(op, signedness)
}
pub fn float(op: BinOp) -> RealPredicate {
    bin_op_to_fcmp_predicate(op)
}`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex(root,dest,hostCfg(arch));
      const render=(file:string,s:string)=>translate(s,index.target(file),index.resolver(file,index.target(file),()=>undefined,true));
      const ts=render(base,rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("[BinOp.Eq, null, IntPredicate.IntEQ]");
      expect(ts).toContain("[BinOp.Le, Signedness.Unsigned, IntPredicate.IntULE]");
      for (const invalid of [
        rs.replace("BinOp::Ne, _","BinOp::Eq, Signedness::Signed"),
        rs.replace("BinOp::Lt, Signedness::Unsigned","BinOp::Lt, Signedness::Signed"),
        rs.replace("IntPredicate::IntEQ","IntPredicate::NotAPredicate"),
        rs.replace("BinOp::Ne =>","BinOp::Invalid =>"),
        rs.replace("Signedness::Signed","Signedness::Missing"),
        rs.replace("rustc_span::bug","rustc_span::span_bug as bug"),
        rs.replace("found {:?}","found {}"),
      ]) expect(()=>render(base,invalid)).toThrow();

      // Keep the synthetic caller in memory. Only the checked projections
      // are written. Loading base.rs in full would be a false dependency.
      const calls=render(client,consumer);
      expect(calls).toContain('from "rustc_codegen_ssa/base/bin_op_to_icmp_predicate"');
      expect(calls).toContain('from "rustc_codegen_ssa/base/bin_op_to_fcmp_predicate"');
      expect(calls).toContain('import { IntPredicate, RealPredicate } from "rustc_codegen_ssa/common"');
      await index.writePaths(new Map([[client,calls]]));
      expect(await Bun.file(index.target(base)).exists()).toBe(false);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const load=async(key:string)=>import(join(dest,paths[key][0]));
      const key="rustc_codegen_ssa/base/bin_op_to_";
      const {bin_op_to_icmp_predicate:int}=await load(key+"icmp_predicate");
      const {bin_op_to_fcmp_predicate:float}=await load(key+"fcmp_predicate");
      const {BinOp}=await load("enum:rustc_middle::mir::BinOp");
      const {Signedness}=await load("enum:rustc_abi::Signedness");
      const {IntPredicate:I,RealPredicate:F}=await load("rustc_codegen_ssa/common");
      const names=["Eq","Ne","Lt","Le","Gt","Ge"];
      expect(names.map(n=>int(BinOp[n],Signedness.Signed))).toEqual([I.IntEQ,I.IntNE,I.IntSLT,I.IntSLE,I.IntSGT,I.IntSGE]);
      expect(names.map(n=>int(BinOp[n],Signedness.Unsigned))).toEqual([I.IntEQ,I.IntNE,I.IntULT,I.IntULE,I.IntUGT,I.IntUGE]);
      expect(names.map(n=>float(BinOp[n]))).toEqual([F.RealOEQ,F.RealUNE,F.RealOLT,F.RealOLE,F.RealOGT,F.RealOGE]);
      expect(()=>int(BinOp.Add,Signedness.Unsigned)).toThrow("found (Add, Unsigned)");
      expect(()=>float(BinOp.Cmp)).toThrow("found Cmp");
      const foreign=join(root,"rustc_codegen_llvm/src/builder.rs");
      expect(()=>render(foreign,consumer.replaceAll("crate::","rustc_codegen_ssa::"))).toThrow();
      const icmpPath=join(dest,paths[key+"icmp_predicate"][0]);
      const fcmpPath=join(dest,paths[key+"fcmp_predicate"][0]);
      for (const [kind,path] of [["icmp",icmpPath],["fcmp",fcmpPath]]) {
        const begin=source.indexOf("pub(crate) fn bin_op_to_"+kind);
        const fn=source.slice(begin,source.indexOf("\n}",begin)+2);
        const prefix=kind==="icmp" ? imports.replace("{IntPredicate, RealPredicate}","IntPredicate") :
          imports.replace("use rustc_abi::Signedness;","").replace("{IntPredicate, RealPredicate}","RealPredicate");
        expect(similarity(prefix+fn,readFileSync(path,"utf8"))).toBeGreaterThanOrEqual(.6);
      }
      const next=moduleIndex(root,dest,hostCfg(arch));
      const one=consumer.replace("use rustc_abi::Signedness;","").replace("{IntPredicate, RealPredicate}","RealPredicate")
        .replace(/pub fn integer[^}]*}/,"");
      const updated=translate(one,next.target(client),next.resolver(client,next.target(client),()=>undefined,true));
      await next.writePaths(new Map([[client,updated]]),true);
      // Incremental builds drop aliases. Only translateTree prunes files.
      const live=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(live[key+"icmp_predicate"]).toBeUndefined();
      expect(live[key+"fcmp_predicate"]).toEqual(paths[key+"fcmp_predicate"]);
      expect(live["enum:rustc_abi::Signedness"]).toBeUndefined();
      expect(live["enum:rustc_middle::mir::syntax::BinOp"]).toBeDefined();
      expect(await Bun.file(fcmpPath).exists()).toBe(true);
    }
  });
},30000);

test("crate-visible field calls keep the builder equality and mutable receiver",()=>{
  const source=readFileSync("compiler/rustc_codegen_ssa/src/mir/operand.rs","utf8");
  const start=source.indexOf("impl<'a, 'tcx, V: CodegenObject> OperandValue<V>");
  const method=source.indexOf("    pub(crate) fn store_with_flags",start);
  const impl=source.slice(start,source.indexOf("{",start)+1)+source.slice(method,source.indexOf("debug!",method))+" } }";
  const actions=(src:string)=>{
    const tokens=rustTokens(src);
    return builderActions(tokens,0,tokens.length);
  };
  expect(actions(impl)).toEqual([{name:"store_with_flags",owner:"OperandValue",bound:"CodegenObject",
    trait:"BuilderMethods",slot:"Value",dest:"PlaceRef",flags:"MemFlags"}]);
  for (const bad of [
    impl.replace("pub(crate)","pub(super)"),impl.replace("Value = V","Value = Other"),
    impl.replace("&mut Bx","&Bx"),impl.replace("PlaceRef<'tcx, V>","PlaceRef<'a, V>"),
    impl.replace("flags: MemFlags","flags: &MemFlags"),
  ]) expect(actions(bad)).toHaveLength(0);
});

test("projected record methods retain the original assertion and both result fields",()=>{
  const src=readFileSync("compiler/rustc_codegen_ssa/src/mir/place.rs","utf8");
  const impl=src.slice(src.indexOf("impl<V: CodegenObject> PlaceValue"),src.indexOf("    /// Gets the pointer"))+"}";
  const methods=(source:string)=>{
    const tokens=rustTokens(source);
    return recordMethods(tokens,0,tokens.length);
  };
  expect(methods(impl)[0]?.predicates).toEqual(["is_unsized","is_uninhabited"]);
  for (const bad of [
    impl.replace("|| layout.is_uninhabited()","&& layout.is_uninhabited()"),
    impl.replace("self.llextra.is_none()","self.llextra.is_some()"),
    impl.replace("self.llextra,","self.llval,"),
    impl.replace("val: self, layout","val: self, other"),
    impl.replace("layout:?","other:?"),
  ]) expect(methods(bad)).toHaveLength(0);
  const pair=src.slice(src.indexOf("pub struct PlaceRef"),src.indexOf("impl<'a, 'tcx, V: CodegenObject> PlaceRef"));
  expect(pairedRecord(rustTokens(pair),3)?.field).toBe("val");
  expect(pairedRecord(rustTokens(pair.replace("pub layout:","layout:")),3)).toBeUndefined();
});

test("borrowed targets resolve both alias paths and respect inherent method precedence",async()=>{
  const provider=`use std::ops::Deref;
pub struct Index;
pub enum Mode { A, B }
impl Mode { pub fn active(&self) -> bool { true } }
pub struct Data<I: Copy> { pub value: I, pub mode: Mode, pub masked: Mode, hidden: Mode }
impl<I: Copy> Data<I> {
    pub fn ready(&self) -> bool { true }
    pub fn hidden(&self) -> bool { true }
    fn private(&self) -> bool { true }
    pub fn needs_arg(&self, x: bool) -> bool { x }
}
pub struct Wrapped<'a, T> { pub data: &'a Data<Index>, pub value: T, pub masked: Option<T> }
impl<'a, T> Deref for Wrapped<'a, T> {
    type Target = &'a Data<Index>;
    fn deref(&self) -> &Self::Target { &self.data }
}
impl<'a, T> Wrapped<'a, T> { pub fn hidden(&self) -> u32 { 0 } }`;
  const source=`pub mod provider;
pub mod user;
pub use provider::Wrapped as Outer;
pub struct Item<'a>(pub &'a str);
pub type View<'a> = crate::Outer<'a, Item<'a>>;`;
  for (const change of ["none","trait","index","argument","bounds"]) {
    await fixture({
      "Cargo.toml":manifest,
      "src/lib.rs":change==="argument" ? source.replace(", Item<'a>",", Missing<'a>") : source,
      "src/provider.rs":provider.replace("std::ops",change==="trait" ? "other::ops" : "std::ops")
        .replace("Data<Index>;",change==="index" ? "Data<Missing>;" : "Data<Index>;")
        .replace("impl<I: Copy>",change==="bounds" ? "impl<I: Other>" : "impl<I: Copy>"),
      "src/user.rs":"use crate::View as Local;",
    },async(src,out)=>{
      const m=moduleIndex(src,out),file=join(src,"src/user.rs");
      const scope=m.resolver(file,m.target(file),()=>undefined,true);
      const use={path:["crate","View"],local:"Local",glob:false,vis:"" as const};
      expect(scope.borrowedPredicate?.(use,"ready")).toBe(change==="none");
      expect(scope.borrowedPredicate?.(use,"active","mode")).toBe(change==="none" || change==="bounds");
      for (const field of ["masked","hidden","value"])
        expect(scope.borrowedPredicate?.(use,"active",field)).toBe(false);
      for (const name of ["hidden","private","needs_arg","unknown"])
        expect(scope.borrowedPredicate?.(use,name)).toBe(false);
    });
  }
});

test("SSA builder context resolves all backend slots, shared query bounds and Deref through the parent alias",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_codegen_ssa/src/traits");
  const file=join(dir,"builder.rs"),parent=join(dir,"mod.rs"),upstream=readFileSync(file,"utf8");
  const imports=upstream.split("\n").filter(line=>
    /^use (std::ops::Deref|rustc_attr_ir|rustc_middle::middle::codegen_fn_attrs|rustc_middle::ty::layout|rustc_middle::ty::\{|rustc_target::callconv|super::|rustc_span::Span)/.test(line));
  const rs=imports.join("\n").replace("{AtomicOrdering, Instance, Ty}","{Instance, Ty}")+"\n"+
    upstream.slice(upstream.indexOf("#[derive(Copy, Clone, Debug, PartialEq"),upstream.indexOf("    /// Like [`Self::unreachable`]"))+"}";
  const client=join(root,"rustc_codegen_llvm/src/builder.rs");
  const useSlot=`use rustc_codegen_ssa::traits::ReturnSlot;
pub fn direct() -> ReturnSlot<u32> { ReturnSlot::Direct }
pub fn indirect(value: u32) -> ReturnSlot<u32> { ReturnSlot::Indirect(value) }
pub fn is_indirect(return_slot: ReturnSlot<u32>) -> bool { return_slot.is_indirect() }`;
  await fixture({...codegenSources,...flagSources,
    "../synstructure.rs":`#[macro_export] macro_rules! decl_derive {
      ([$name:ident $($extra:tt)*] => $inner:path) => {
        #[proc_macro_derive($name $($extra)*)] pub fn $name() {}
      };
    }`,
    "../sys/core/src/lib.rs":codegenSources["../sys/core/src/lib.rs"].replace("pub trait Debug {}",
      "pub trait Debug {} pub trait Display {} pub struct Formatter; pub type Result = ();")+
      "pub mod cmp { pub enum Ordering { Less = -1, Equal = 0, Greater = 1 } }",
    "../sys/std/src/lib.rs":codegenSources["../sys/std/src/lib.rs"]
      .replace("pub use crate::String;", "pub use crate::String; pub use crate::vec::Vec;")+
      "pub use core::cmp; pub mod string { pub use crate::String; } pub mod vec { pub struct Vec<T> {} }",
  },async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const macros=new Map([["synstructure",{file:join(out,"../synstructure.rs")}]]);
      const index=moduleIndex(root,dest,hostCfg(arch),macros,join(out,"../sys"),[join(out,"../hash"),join(out,"../flags")]);
      const scope=index.resolver(file,index.target(file),()=>undefined,true);
      const binding=(path:string)=>({path:path.split("::"),local:path.split("::").at(-1)!,vis:"" as const,glob:false});
      const parents=[binding("super::misc::MiscCodegenMethods")];
      const level=binding("rustc_session::config::OptLevel");
      const options=scope.fieldPath?.(parents,"sess",["opts","optimize"],level);
      expect(options?.path).toEqual(["early_sess","opts","optimize"]);
      expect(options?.type).toContain('readonly optimize: import("enum:rustc_session::config::OptLevel").OptLevel');
      expect(scope.fieldPath?.(parents,"sess",["opts","unknown"],level)).toBeUndefined();
      expect(scope.fieldPath?.(parents,"sess",["opts","optimize"],binding("rustc_abi::Signedness"))).toBeUndefined();
      const outputs=new Map<string,string>();
      const render=(f:string,src:string)=>translate(src,index.target(f),index.resolver(f,index.target(f),(p,probe)=>{
        if (p===parent && f!==client && !probe) throw new Error("unexpected parent cycle");
        return outputs.get(p);
      },true));
      for (const name of ["abi","asm","consts","coverageinfo","debuginfo","declare","intrinsic","misc","statics","type_","builder"]) {
        const f=join(dir,name+".rs"),source=f===file ? rs : readFileSync(f,"utf8");
        const ts=render(f,source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        outputs.set(f,ts);
        await Bun.write(index.target(f),ts);
      }
      const ts=outputs.get(file)!;
      expect(ts).toContain('Deref<{ Target: Self["CodegenCx"] }>');
      expect(ts).toContain('build(cx: Self["CodegenCx"], llbb: Self["BasicBlock"]): Self;');
      expect(ts).toContain('cx(this: Self): Self["CodegenCx"];');
      expect(ts).toContain('br(this: Self, dest: Self["BasicBlock"]): void;');
      expect(ts).toContain('CodegenCx: CodegenMethods<$tcx, Self["CodegenCx"]> & {');
      const slots=[...rs.matchAll(/(\w+) = Self::\1,/g)].map(m=>m[1]);
      expect(slots).toHaveLength(10);
      for (const key of slots) expect(ts).toContain(key+': Self["'+key+'"];');
      const consumer=render(client,useSlot);
      expect(similarity(useSlot,consumer)).toBeGreaterThanOrEqual(0.6);
      expect(consumer).toContain('import { ReturnSlot } from "rustc_codegen_ssa::traits::ReturnSlot"');
      const renamed=useSlot.replaceAll("ReturnSlot","Slot").replace("traits::Slot","traits::ReturnSlot as Slot");
      expect(render(client,renamed)).toContain("Slot.Indirect(value)");
      expect(()=>render(client,useSlot.replace("ReturnSlot<u32>","ReturnSlot<u32, u32>"))).toThrow("型別參數");
      expect(()=>render(client,useSlot.replace("return_slot.is_indirect","return_slot.other"))).toThrow("公開欄位");
      outputs.set(file,ts.replace("return this.tag","return false"));
      expect(()=>render(client,useSlot)).toThrow("未匯出泛型列舉");
      outputs.set(file,ts);
      outputs.set(client,consumer);
      await Bun.write(index.target(client),consumer);
      await index.writePaths(outputs);
      const api=await import(index.target(file));
      expect(Object.keys(api).sort()).toEqual(["Base","OverflowOp","ReturnSlot"]);
      class Branch extends api.Base {
        branches:number[]=[];
        hints:boolean[]=[];
        cases?:ExactSizeIterator<readonly [bigint,number]>;
        switch(v:number,other:number,cases:ExactSizeIterator<readonly [bigint,number]>) {
          this.cases=cases;
          this.br(v || other);
        }
        expect(cond:number,expected:boolean) {
          this.hints.push(expected);
          return expected ? cond : 0;
        }
        br(dest:number) { this.branches.push(dest); }
        br_with_phi<const N extends number>(dest:number, inputs:Fixed<Pair<mut<number>,number>,N>) {
          for (const {first:phi,second:value} of inputs) phi.value=value;
          this.br(dest);
        }
        cond_br(cond:number,yes:number,no:number) { this.br(cond ? yes : no); }
      }
      const branch=new Branch();
      branch.br_with_attrs(0,[]);
      branch.br_with_attrs(42,[]);
      const x={value:0},y={value:0};
      branch.br_with_phi(1,[]);
      branch.br_with_phi(3,[{first:x,second:7},{first:y,second:9}]);
      branch.cond_br(0,8,10);
      branch.cond_br_with_expect(1,11,12,null);
      expect(branch.hints).toEqual([]);
      branch.cond_br_with_expect(1,11,12,false);
      branch.cond_br_with_expect(1,11,12,true);
      expect(branch.hints).toEqual([false,true]);
      const high=(1n<<120n)+2n;
      const cases=new ArrayIter<[bigint,number,boolean]>([[1n,10,false],[high,20,true]]);
      branch.switch_with_weights(0,13,false,cases);
      expect(branch.branches).toEqual([0,42,1,3,10,11,12,11,13]);
      expect(cases.len()).toBe(2);
      expect(branch.cases!.len()).toBe(2);
      expect(branch.cases!.next()).toEqual([1n,10]);
      expect(cases.len()).toBe(1);
      expect([...branch.cases!]).toEqual([[high,20]]);
      expect(branch.cases!.len()).toBe(0);
      expect(cases.next()).toBeNull();
      expect(ts).toContain('abstract expect(this: Self, cond: Self["Value"], expected: bool): Self["Value"];');
      const renamedHint=rs.replace("Some(expect)","Some(flag)").replace("self.expect(cond, expect)","self.expect(cond, flag)");
      expect(render(file,renamedHint)).toContain("cond = this.expect(cond, expect);");
      expect(()=>render(file,rs.replace("mut cond: Self::Value","cond: Self::Value"))).toThrow("Option 轉送");
      expect(()=>render(file,rs.replace("expect: Option<bool>","expect: Option<Self::Value>"))).toThrow("Option 轉送");
      expect(()=>render(file,rs.replace("self.expect(cond, expect)","self.other(cond, expect)"))).toThrow("唯一父方法");
      expect(()=>render(file,rs.replace("self.expect(cond, expect)","self.expect(cond, cond)"))).toThrow();
      expect(()=>render(file,rs.replace("+ IntrinsicCallBuilderMethods<'tcx>",""))).toThrow("唯一父方法");
      const intrinsic=join(dir,"intrinsic.rs"),provider=outputs.get(intrinsic)!;
      outputs.set(intrinsic,provider.replace("expected: bool","expected: string"));
      expect(()=>render(file,rs)).toThrow("父方法匯出不符");
      outputs.set(intrinsic,provider);
      expect([x.value,y.value]).toEqual([7,9]);
      expect(ts).toContain('abstract br_with_phi<const N extends usize>(this: Self, dest: Self["BasicBlock"], phi_builders: Fixed<Pair<mut<Self["PhiBuilder"]>, Self["Value"]>, N>): void;');
      expect(ts).toContain('abstract cond_br(this: Self, cond: Self["Value"]');
      expect(ts).toContain('} & Base<Self, $tcx>');
      expect(ts).toContain('class Base<Self extends Types, $tcx = unknown>');
      expect(ts).toContain('fn_attrs: Option<CodegenFnAttrs>, fn_abi: Option<FnAbi<$tcx, Ty<$tcx>>>');
      expect(ts).toContain('then: Self["BasicBlock"], $catch: Self["BasicBlock"]');
      expect(ts).toContain('instance: Option<Instance<$tcx>>): Self["Value"];');
      expect(ts.indexOf("abstract invoke(")).toBeGreaterThan(ts.indexOf("switch_with_weights("));
      expect(ts.indexOf("abstract invoke(")).toBeLessThan(ts.indexOf("abstract unreachable("));
      expect(render(file,rs.replace("instance: Option<Instance<'tcx>>","instance: Option<Instance<'a>>"))).toContain("Base<Self, $a, $tcx>");
      expect(render(file,rs.replace("br_with_attrs(&mut self, dest:", "br_with_attrs(&mut self, catch:").replace("self.br(dest)","self.br(catch)"))).toContain("this.br($catch)");
      expect(()=>render(file,rs.replace("fn_abi: Option<&FnAbi<'tcx, Ty<'tcx>>>","fn_abi: Option<&FnAbi<'tcx>>"))).toThrow("父 trait 匯入型別參數");
      expect(()=>render(file,rs.replace("fn_abi: Option<&FnAbi<'tcx, Ty<'tcx>>>","fn_abi: Option<&FnAbi<'tcx, Ty>>"))).toThrow("父 trait 匯入型別參數");
      expect(()=>render(file,rs.replace("instance: Option<Instance<'tcx>>","instance: Option<Instance<'other>>"))).toThrow("未宣告的生命週期");
      expect(ts.indexOf("br_with_attrs(")).toBeLessThan(ts.indexOf("br_with_phi<"));
      const extra=rs.slice(0,-1)+"fn fallback(&mut self, cond: Self::Value, a: Self::BasicBlock, b: Self::BasicBlock) { self.cond_br(cond, a, b) }}";
      expect(render(file,extra)).toContain("this.cond_br(cond, a, b);");
      expect(readFileSync(join(dest,"rustc_codegen_ssa/src/traits/@builder.d.ts"),"utf8")).toContain('export type { usize, mut, Pair, Fixed, Option, bool, u128 } from "@rc2ts/compat"');
      expect(render(file,rs.replace("const N: usize","const COUNT: usize").replace("; N]","; COUNT]"))).toContain("const COUNT extends usize");
      expect(()=>render(file,rs.replace("; N]","; M]"))).toThrow("陣列長度");
      expect(()=>render(file,rs.replace("const N: usize","const N: u32"))).toThrow("usize");
      expect(()=>render(file,rs.replace("Self::Value); N]","N); N]"))).toThrow("常數不可用作型別");
      expect(()=>render(file,rs.replace("Self::PhiBuilder,","Self::Missing,"))).toThrow("需要 PhiBuilder");
      expect(()=>render(file,rs.replace("&mut Self::PhiBuilder","&mut Self::Missing"))).toThrow("未知的關聯型別");
      expect(()=>render(file,rs.replace("[(&mut Self::PhiBuilder, Self::Value); N]","Self::Value"))).toThrow("未使用的陣列長度");
      expect(readFileSync(join(dest,"rustc_codegen_ssa/src/traits/@builder.d.ts"),"utf8")).toContain('export type { Sized } from "traits/std/prelude/rust_2024"');
      expect(ts).toContain('import type { UnrollAttr } from "rustc_attr_ir::UnrollAttr"');
      expect(ts).toContain('_loop_hint_attrs: readonly UnrollAttr[]');
      expect(()=>render(file,rs.replace("self.br(dest)","self.br(_loop_hint_attrs)"))).toThrow("無法確認轉送方法");
      expect(()=>render(file,rs.replace("self.br(dest)","self.unknown(dest)"))).toThrow("無法確認轉送方法");
      expect(()=>render(file,rs.replace("br_with_attrs(&mut self","br_with_attrs(&self"))).toThrow("無法確認轉送方法");
      expect(()=>render(file,rs.replace("self.br(dest)","self.br(dest, dest)"))).toThrow("無法確認轉送方法");
      expect(()=>render(file,rs.replace("self.br(dest)","self.br(dest); self.br(dest)"))).toThrow();
      const use=await import(index.target(client));
      expect(use.is_indirect(use.direct())).toBe(false);
      expect(use.is_indirect(use.indirect(0))).toBe(true);
      expect(use.indirect(42).v).toBe(42);
      expect(use.direct()).toBeInstanceOf(api.ReturnSlot);
      for (const value of [null,undefined,false,0,"🦀",{}]) {
        const slot=api.ReturnSlot.Indirect(value);
        expect(slot.is_indirect()).toBe(true);
        expect(slot.v).toBe(value);
      }
      expect(()=>render(file,rs.replace("matches!(self, ReturnSlot::Indirect(_))","matches!(self, ReturnSlot::Direct(_))"))).toThrow();
      expect(()=>render(file,rs.replace("Indirect(V)","Indirect(V, V)"))).toThrow();
      expect(api.OverflowOp.Mul).toBe(2);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["@rc2ts/compat"][0]).toEndWith("/src/compat.ts");
      expect(paths["rustc_middle::ty::Instance"]).toEqual(["./rustc_middle/src/ty/instance.types.d.ts"]);
      expect(paths["rustc_middle::middle::codegen_fn_attrs::CodegenFnAttrs"]).toEqual(["./rustc_middle/src/middle/codegen_fn_attrs.types.d.ts"]);
      expect(paths["rustc_attr_ir::UnrollAttr"]).toEqual(["./rustc_attr_ir/src/data_structures.types.d.ts"]);
      expect(paths["rustc_codegen_ssa::traits::ReturnSlot"]).toEqual(["./rustc_codegen_ssa/src/traits/builder.ts"]);
      const read=(key:string)=>readFileSync(join(dest,paths[key][0]),"utf8");
      expect(read("traits/std/ops")).toContain("type:target:core::ops::Deref");
      expect(read("traits/std/prelude/rust_2024")).toContain("type:trait:core::iter::ExactSizeIterator");
      expect(read("type:trait:core::iter::ExactSizeIterator")).toContain('export type { ExactSizeIterator } from "@rc2ts/compat"');
      const renamedIter="use std::iter::ExactSizeIterator as SizedCases;\n"+rs.replaceAll("ExactSizeIterator","SizedCases");
      expect(render(file,renamedIter)).toContain('ExactSizeIterator as SizedCases } from "traits/std/iter"');
      const moduleIter="use std::iter as it;\n"+rs.replaceAll("impl ExactSizeIterator","impl it::ExactSizeIterator");
      expect(render(file,moduleIter)).toContain('import type * as it from "traits/std/iter"');
      expect(()=>render(file,"use rustc_span::Span as ExactSizeIterator;\n"+rs)).toThrow("定長迭代器");
      expect(()=>render(file,rs.replace("| (val, bb)","| (bb, val)"))).toThrow("投影型別不符");
      expect(()=>render(file,rs.replace("(val, bb, _)","(val, bb)"))).toThrow("投影欄位數不符");
      expect(()=>render(file,rs.replace("(val, bb, _)","(val, val, _)"))).toThrow("迭代器綁定");
      expect(()=>render(file,rs.replace("| (val, bb)","| (val, _)"))).toThrow("投影型別不符");
      expect(read("type:rustc_codegen_ssa::traits::@bounds")).toContain("[K in keyof Types]");
      expect(()=>render(file,rs.replace("Value = Self::Value,",""))).toThrow("關聯型別清單");
      expect(()=>render(file,rs.replace("Value = Self::Value","Value = Self::Function"))).toThrow("需要 Value");
      expect(()=>render(file,rs.replace("Funclet = Self::Funclet","Type = Self::Type"))).toThrow("重複關聯型別");
      expect(()=>render(file,rs.replace("Target = Self::CodegenCx","Target = Self::Value"))).toThrow("需要 CodegenCx");
      expect(()=>render(file,rs.replace("&'tcx FnAbi","FnAbi"))).toThrow("回傳型別不符");
      expect(()=>render(file,rs.replace("fn build(cx: &'a","fn build(cx: &'other"))).toThrow("未宣告的生命週期");
      expect(()=>render(file,rs.replace("fn llbb(&self) -> Self::BasicBlock","fn llbb(&self) -> Self::Missing"))).toThrow("未知的關聯型別");
      // The store body depends on bitflags. Keep its upstream signature
      // and exercise the preceding default against an overriding backend.
      const store=upstream.indexOf("    fn store(");
      const more="use rustc_abi::Align;\n"+rs.slice(0,-1)+
        upstream.slice(upstream.indexOf("    /// Like [`Self::unreachable`]"),upstream.indexOf("    fn add("))+
        upstream.slice(store,upstream.indexOf(" {",store))+";\n}";
      const next=render(file,more);
      expect(similarity(more,next)).toBeGreaterThanOrEqual(.6);
      expect(next).toContain('this.deref().const_poison(this.cx().type_ptr())');
      expect(next).toContain('this.store(const_true, poison_ptr, Align.ONE)');
      expect(render(file,more.replace("ConstCodegenMethods;","ConstCodegenMethods as Constants;")
        .replaceAll("const_poison","const_null"))).toContain("this.deref().const_null(");
      expect(()=>render(file,more.replace("use super::consts::ConstCodegenMethods;",""))).toThrow("唯一上下文方法");
      expect(()=>render(file,more.replace("BaseTypeCodegenMethods, ",""))).toThrow("唯一上下文方法");
      expect(()=>render(file,more.replace("const_bool(true)","const_bool(self.cx().type_ptr())"))).toThrow("引數型別");
      expect(()=>render(file,more.replace("self.cx().const_bool","self.llbb().const_bool"))).toThrow("上下文存取");
      expect(()=>render(file,more.replace("fn store(","fn const_poison(&self); fn store("))).toThrow("遮蔽解參照");
      expect(()=>render(file,more.replace("align: Align","align: Self::Type"))).toThrow("後續方法");
      expect(()=>render(file,more.replace("Align::ONE","Align::UNKNOWN"))).toThrow();
      const consts=join(dir,"consts.rs"),declarations=outputs.get(consts)!;
      outputs.set(consts,declarations.replace("const_bool(this: Self, val: bool)","const_bool(this: Self, val: string)"));
      expect(()=>render(file,more)).toThrow("上下文方法匯出不符");
      outputs.set(consts,declarations);
      const extended=more.replace("use rustc_abi::Align;","use rustc_abi::{Align, Scalar, Size};")
        .replace("{Instance, Ty}","{AtomicOrdering, Instance, Ty}")
        .replace("    fn store(",upstream.slice(upstream.indexOf("    fn add("),upstream.indexOf("    fn load_from_place("))+"    fn store(");
      const extendedTs=render(file,extended);
      expect(similarity(extended,extendedTs)).toBeGreaterThanOrEqual(.6);
      expect(extendedTs).toContain('import { Align } from "rustc_abi/Align"');
      expect(extendedTs).toContain('import type { Scalar, Size } from "type:rustc_abi"');
      expect(extendedTs).toContain('import type { AtomicOrdering } from "rustc_middle::ty::AtomicOrdering"');
      expect(extendedTs).toContain("return this.unchecked_sadd(lhs, rhs);");
      expect(()=>render(file,extended.replace("unchecked_suadd(&mut self","unchecked_suadd(&self"))).toThrow("轉送方法");
      expect(()=>render(file,extended.replace("self.unchecked_sadd(lhs, rhs)","self.unchecked_sadd(rhs)"))).toThrow("轉送方法");
      const withFields="use crate::mir::place::{PlaceRef, PlaceValue};\nuse crate::mir::operand::OperandRef;\n"+
        extended.replace("    fn store(",upstream.slice(upstream.indexOf("    fn load_from_place("),
          upstream.indexOf("    /// Emits an `assume`"))+"    fn store(");
      const withFieldsTs=render(file,withFields);
      expect(similarity(withFields,withFieldsTs)).toBeGreaterThanOrEqual(.6);
      expect(withFieldsTs).toContain("assert_eq(place.llextra, null);");
      expect(withFieldsTs).toContain("return this.load(ty, place.llval, place.align);");
      expect(()=>render(file,withFields.replace("place.llextra","place.llval"))).toThrow("泛型欄位");
      expect(()=>render(file,withFields.replace("place.llval","place.llextra"))).toThrow("泛型欄位");
      expect(()=>render(file,withFields.replace("place.align","place.bad"))).toThrow("泛型欄位");
      expect(()=>render(file,withFields.replace("fn load(&mut self, ty: Self::Type, ptr: Self::Value, align: Align)",
        "fn load(&mut self, ty: Self::Type, ptr: Self::Value, align: Size)"))).toThrow("泛型欄位");
      expect(()=>render(file,withFields.replace("place.align","place.llval"))).toThrow("泛型欄位");
      expect(()=>render(file,withFields.replace("PlaceValue<Self::Value>","PlaceValue<Self::Type>"))).toThrow("泛型欄位");
      expect(()=>render(file,"use rustc_span::Span as None;\n"+withFields)).toThrow("Option 斷言");
      expect(render(file,withFields.replaceAll("PlaceValue","Location").replace("PlaceRef, Location","PlaceRef, PlaceValue as Location")))
        .toContain("place.align");
      const ranges="use crate::common::IntPredicate;\n"+withFields.replace("Scalar, Size};","Scalar, Size, WrappingRange};")
        .replace("    fn store(",upstream.slice(upstream.indexOf("    /// Emits an `assume`"),store)+
          upstream.match(/    fn icmp[^;]+;/)![0]+"\n    fn store(");
      const rangeTs=render(file,ranges);
      expect(similarity(ranges,rangeTs)).toBeGreaterThanOrEqual(.6);
      expect(rangeTs).toContain('import type { Scalar, Size, WrappingRange } from "types/rustc_abi"');
      expect(rangeTs).toContain("this.icmp(IntPredicate.IntULE, shifted, width)");
      expect(rangeTs).toContain("u128.wrapping_sub(end, start)");
      expect(rangeTs).toContain("let $null = this.deref().const_null(this.deref().type_ptr());");
      expect(render(file,ranges.replaceAll("WrappingRange","Bounds").replace("Size, Bounds","Size, WrappingRange as Bounds")))
        .toContain("let { start, end } = range;");
      expect(()=>render(file,ranges.replace("{ start, end }","{ start }"))).toThrow("整數結構解構");
      expect(()=>render(file,ranges.replace("{ start, end }","{ start, start }"))).toThrow("整數結構解構");
      expect(()=>render(file,ranges.replace("wrapping_sub(end, start)","wrapping_sub(imm, start)"))).toThrow("wrapping_sub");
      expect(()=>render(file,ranges.replace("const_uint_big(ty, start)","const_uint_big(ty, imm)"))).toThrow("上下文引數");
      expect(()=>render(file,ranges.replace("IntPredicate::IntULE","IntPredicate::Bad"))).toThrow();
      expect(()=>render(file,ranges.replace("self.icmp(IntPredicate::IntULE, shifted","self.icmp(IntPredicate::IntULE, ty"))).toThrow("後續方法");
      expect(()=>render(file,ranges.replace("self.assume(cmp)","self.assume(ty)"))).toThrow();
      expect(()=>render(file,ranges.replace("self.sub(imm, low)","ty"))).toThrow("條件分支型別");
      expect(()=>render(file,ranges.replace("shifted, width","low, width"))).toThrow();
      const stores="use crate::MemFlags;\n"+ranges.slice(0,ranges.indexOf("    fn icmp("))+
        upstream.slice(store,upstream.indexOf("    fn ptradd("))+upstream.match(/    fn icmp[^;]+;/)![0]+"\n}";
      const storeTs=render(file,stores);
      expect(similarity(stores,storeTs)).toBeGreaterThanOrEqual(.6);
      expect(storeTs).toContain('import * as MemFlags from "rustc_codegen_ssa/MemFlags"');
      expect(storeTs).toContain("this.store_with_flags(val, ptr, align, MemFlags.empty());");
      expect(render(file,stores.replaceAll("MemFlags","Options").replace("crate::Options","crate::MemFlags as Options")))
        .toContain("Options.empty()");
      expect(render(file,stores.replace("MemFlags::empty()","MemFlags::VOLATILE"))).toContain("align, MemFlags.VOLATILE)");
      expect(()=>render(file,stores.replace("MemFlags::empty()","MemFlags::MISSING"))).toThrow("未匯出旗標");
      expect(()=>render(file,stores.replaceAll("flags: MemFlags","flags: Size"))).toThrow("後續方法");
      const pointers=stores.replace("Scalar, Size,","Scalar, Signedness, Size,")
        .replace("    fn icmp(",upstream.slice(upstream.indexOf("    fn ptradd("),upstream.indexOf("    fn cast_float_to_int("))+"    fn icmp(");
      const pointerTs=render(file,pointers);
      expect(similarity(pointers,pointerTs)).toBeGreaterThanOrEqual(.6);
      expect(pointerTs).toContain("this.gep(Size.from_bytes(1), ptr, offset)");
      expect(pointerTs.match(/const Size =/g)).toHaveLength(1);
      expect(render(file,pointers.replace("from_bytes(1)","from_bytes(18446744073709551615u64)")))
        .toContain("Size.from_bytes(18446744073709551615n)");
      for (const bad of ["from_bits(1)","from_bytes(18446744073709551616u64)","from_bytes(2147483648)","from_bytes(ptr)"])
        expect(()=>render(file,pointers.replace("from_bytes(1)",bad))).toThrow();
      const cast=upstream.slice(upstream.indexOf("    fn cast_float_to_int("),upstream.indexOf("    fn icmp("));
      const casts=pointers.slice(0,pointers.indexOf("    fn icmp("))
        .replace("use crate::common::IntPredicate;","use crate::common::{IntPredicate, RealPredicate};")+
        upstream.slice(upstream.indexOf("    fn cast_float_to_int("),upstream.indexOf("    /// Returns `-1`"))+"\n}";
      const castTs=render(file,casts);
      expect(similarity(casts,castTs)).toBeGreaterThanOrEqual(.6);
      expect(similarity(cast,castTs.slice(castTs.indexOf("    cast_float_to_int("),castTs.indexOf("    abstract icmp("))))
        .toBeGreaterThanOrEqual(.6);
      expect(castTs).toContain("abstract fcmp(this: Self, op: RealPredicate");
      expect(castTs).toContain('import { is_ieee } from "enum:rustc_abi::Float"');
      for (const bad of [
        cast.replace("vector_element_type(dest_ty)","vector_element_type(x)"),
        cast.replace("vector_element_type(in_ty)","vector_element_type(dest_ty)"),
        cast.replace("Some(in_ty)","Some(dest_ty)"),
        cast.replace("(in_ty, dest_ty)","(x, dest_ty)"),
        cast.replace("f.is_ieee()","f.ty_str()"),
        cast.replace("f.is_ieee()","f.unknown()"),
        cast.replace("float_type(float_ty)","int_width(float_ty)"),
        cast.replace("Signedness::Signed","Signedness::Unsigned"),
        cast.replace("self.fptosi_sat(x, dest_ty)","self.fptosi_sat(dest_ty, x)"),
      ]) expect(()=>render(file,casts.replace(cast,bad))).toThrow();
      const compare=upstream.slice(upstream.indexOf("    fn three_way_compare("),upstream.indexOf("    fn memcpy("));
      const comparison="use rustc_middle::mir;\nuse rustc_session::config::OptLevel;\n"+casts.slice(0,-2)+compare+
        upstream.match(/    fn select\([^;]+;/)![0]+"\n"+upstream.match(/    fn zext\([^;]+;/)![0]+"\n}";
      const compareTs=render(file,comparison);
      expect(similarity(comparison,compareTs)).toBeGreaterThanOrEqual(.6);
      expect(similarity(compare,compareTs.slice(compareTs.indexOf("    three_way_compare("),compareTs.indexOf("    abstract select("))))
        .toBeGreaterThanOrEqual(.6);
      expect(compareTs).toContain("base.bin_op_to_icmp_predicate(op, ty.signedness())");
      expect(compareTs).toContain(".early_sess.opts.optimize === OptLevel.No");
      for (const bad of [
        compare.replace("ty.signedness()","ty.unknown()"),
        compare.replace("mir::BinOp::Gt","mir::BinOp::Unknown"),
        compare.replace("opts.optimize","opts.unknown"),
        compare.replace("OptLevel::No","OptLevel::Unknown"),
        compare.replace("Ordering::Less","Ordering::Invalid"),
        compare.replace("self.unchecked_ssub(gtext, ltext)","self.type_i8()"),
      ]) expect(()=>render(file,comparison.replace(compare,bad))).toThrow();
      // Stop before the first copy branch. Only the argument checks run here.
      const prefix=upstream.slice(upstream.indexOf("    fn memcpy("),upstream.indexOf("        if flags.contains(MemFlags::NONTEMPORAL)"));
      const ast=join(root,"rustc_ast/src/expand/typetree.rs");
      const trees=readFileSync(ast,"utf8"),treeTs=render(ast,trees);
      expect(similarity(trees,treeTs)).toBeGreaterThanOrEqual(.6);
      outputs.set(ast,treeTs);
      await Bun.write(index.target(ast),treeTs);
      const guards=upstream.match(/^use rustc_ast::expand::typetree::.*$/m)![0]+"\n"+comparison.replace(compare,compare+prefix+"    }\n");
      const guardTs=render(file,guards);
      expect(similarity(guards,guardTs)).toBeGreaterThanOrEqual(.6);
      expect(similarity(prefix.slice(prefix.indexOf("    fn typed_place_copy("))+"}",
        guardTs.slice(guardTs.indexOf("    typed_place_copy("),guardTs.indexOf("    abstract select(")))).toBeGreaterThanOrEqual(.6);
      expect(guardTs).toContain("typed_place_copy(this: Self & BuilderMethods<");
      expect(guardTs).toContain("assert(layout.is_sized(),");
      expect(guardTs).toContain("assert(dst.llextra === null,");
      expect(()=>render(file,guards.replace("layout.is_sized()","layout.unknown()"))).toThrow("解參照方法");
      expect(()=>render(file,guards.replace("src.llextra.is_none()","src.llval.is_none()"))).toThrow("Option 欄位");
      expect(()=>render(file,guards.replace("dst.llextra.is_none()","dst.llextra.is_some()"))).toThrow("is_none");
      const copyBranch=upstream.slice(upstream.indexOf("        if flags.contains(MemFlags::NONTEMPORAL)"),
        upstream.indexOf("        } else if self.sess().opts.optimize"))+"        }\n";
      const copy=guards.replace(prefix,prefix+copyBranch);
      const copyTs=render(file,copy);
      expect(similarity(copy,copyTs)).toBeGreaterThanOrEqual(.6);
      expect(similarity(copyBranch,copyTs.slice(copyTs.indexOf("        if (Flags.contains("),
        copyTs.indexOf("\n    }",copyTs.indexOf("        if (Flags.contains("))))).toBeGreaterThanOrEqual(.6);
      expect(copyTs).toContain("this.deref().backend_type(layout)");
      for (const bad of [
        copyBranch.replace("backend_type(layout)","backend_type(src)"),
        copyBranch.replace("backend_type(layout)","backend_type(flags)"),
        copyBranch.replace("NONTEMPORAL","MISSING"),
        copyBranch.replace("val, dst, flags","val, src, layout"),
        copyBranch.replace("load_from_place(ty, src)","load_from_place(ty, dst, src)"),
      ]) expect(()=>render(file,copy.replace(copyBranch,bad))).toThrow();
      const layoutProvider=join(dir,"type_.rs"),layoutTs=outputs.get(layoutProvider)!;
      outputs.set(layoutProvider,layoutTs.replace("backend_type(this: Self, layout: TyAndLayout","backend_type(this: Self, layout: Ty"));
      expect(()=>render(file,copy)).toThrow("上下文方法匯出不符 backend_type");
      outputs.set(layoutProvider,layoutTs);
      const condition=upstream.slice(upstream.indexOf("else if self.sess().opts.optimize"),
        upstream.indexOf("            let temp = self.load_operand(src.with_type(layout));"))+"        }";
      const conditional=copy.replace(copyBranch,copyBranch.trimEnd()+" "+condition+"\n");
      const condTs=render(file,conditional);
      const start=condTs.indexOf("else if ((this.deref().sess()");
      expect(start).toBeGreaterThan(0);
      expect(similarity(condition,condTs.slice(start,condTs.indexOf("\n    }",start)))).toBeGreaterThanOrEqual(.6);
      expect(similarity(conditional,condTs)).toBeGreaterThanOrEqual(.6);
      for (const bad of [
        condition.replace("backend_repr","unknown"),
        condition.replace("is_scalar_or_simd","signedness"),
        condition.replace("layout.backend_repr","src.backend_repr"),
      ]) expect(()=>render(file,conditional.replace(condition,bad))).toThrow("欄位判斷方法");
      const loadStatement=upstream.match(/let temp = self\.load_operand\(src\.with_type\(layout\)\);/)![0];
      const withLoad=conditional.replace(condition,condition.slice(0,-1)+loadStatement+"\n        }");
      const loaded=render(file,withLoad);
      expect(similarity(withLoad,loaded)).toBeGreaterThanOrEqual(.6);
      expect(loaded).toContain("let temp = this.load_operand(with_type(src, layout));");
      for (const bad of ["src.unknown(layout)","src.with_type(flags)","layout.with_type(src)"])
        expect(()=>render(file,withLoad.replace("src.with_type(layout)",bad))).toThrow("結構方法");
      const scalarBranch=upstream.slice(upstream.indexOf("else if self.sess().opts.optimize"),
        upstream.indexOf(" else if !layout.is_zst()"));
      const withStore=conditional.replace(condition,scalarBranch);
      const stored=render(file,withStore);
      expect(similarity(withStore,stored)).toBeGreaterThanOrEqual(.6);
      const scalarStart=stored.indexOf("else if ((this.deref().sess()");
      expect(similarity(scalarBranch,stored.slice(scalarStart,stored.indexOf("\n    }",scalarStart)))).toBeGreaterThanOrEqual(.6);
      expect(stored).toContain('abstract load_operand(this: Self, place: PlaceRef<$tcx, Self["Value"]>): OperandRefView<$tcx, Self>');
      expect(stored).toContain("temp.val.store_with_flags(this, with_type(dst, layout), flags);");
      for (const bad of [
        scalarBranch.replace("temp.val.","temp.layout."),
        scalarBranch.replace("temp.val.store_with_flags","temp.val.store"),
        scalarBranch.replace("dst.with_type(layout)","dst"),
        scalarBranch.replace("dst.with_type(layout), flags","dst.with_type(layout), layout"),
      ]) expect(()=>render(file,withStore.replace(scalarBranch,bad))).toThrow("欄位方法");
      const guard=upstream.slice(upstream.indexOf("else if !layout.is_zst()"),
        upstream.indexOf("            let tt = typetree_from_ty(self.tcx(), layout.ty);"))+"        }";
      const withGuard=withStore.replace(scalarBranch,scalarBranch+" "+guard);
      const guarded=render(file,withGuard);
      expect(similarity(withGuard,guarded)).toBeGreaterThanOrEqual(.6);
      expect(guarded).toContain("else if (!layout.is_zst()) {");
      expect(guarded).toContain('import { type FncTree, TypeTree } from "rustc_ast::expand::typetree";');
      for (const bad of ["layout.unknown()","layout.ty()","src.is_zst()"])
        expect(()=>render(file,withGuard.replace("layout.is_zst()",bad))).toThrow("欄位判斷方法");
      outputs.set(file,guarded);
      await Bun.write(index.target(file),guarded);
      const functions=index.resolver(file,index.target(file),p=>outputs.get(p),true);
      const call=binding(upstream.match(/^use (rustc_middle::ty::typetree::typetree_from_ty);/m)![1]);
      expect(scope.guardedCall?.(call)).toBeUndefined(); // no translated constructor
      expect(functions.guardedCall?.(binding("rustc_middle::ty::typetree::fnc_typetrees"))).toBeUndefined();
      const helper=functions.guardedCall!(call)!;
      expect(helper).toBeDefined();
      expect(similarity(helper.source,helper.code)).toBeGreaterThanOrEqual(.6);
      expect(helper.code).toContain("tcx.gcx.sess.early_sess.opts.unstable_opts.autodiff.includes(");
      expect(helper.code).toContain("typetree_from_ty_impl_inner: Recur<$tcx>");
      await index.writePaths(outputs);
      const probe=join(dest,"guarded.ts");
      await Bun.write(probe,`
        import { typetree_from_ty } from "${helper.spec}";
        import { AutoDiff } from "rustc_session/config";
        import { TypeTree } from "rustc_ast::expand::typetree::TypeTree";
        const ty={};
        let calls=0;
        function run(autodiff) {
          const ctx={gcx:{sess:{early_sess:{opts:{unstable_opts:{autodiff}}}}}};
          return typetree_from_ty(ctx,ty,(c,t,d,v,b)=>{
            if (c!==ctx || ty!==t || d!==0 || v.length || b) throw Error("arguments");
            calls++;
            v.push(t);
            return TypeTree.int(2);
          }).v.length;
        }
        console.log(run([]),run([AutoDiff.PrintTAFn("中文👩🏽‍💻"),AutoDiff.Enable]),
          run([AutoDiff.Enable,AutoDiff.NoTT]),run([AutoDiff.Enable]),calls);
      `);
      const result=Bun.spawnSync([process.execPath,probe]);
      expect(result.stderr.toString()).toBe("");
      expect(result.stdout.toString().trim()).toBe("0 2 0 2 2");
      const placeSource=readFileSync(join(dir,"../mir/place.rs"),"utf8");
      const withType=placeSource.slice(placeSource.indexOf("    pub fn with_type"),placeSource.indexOf("    /// Gets the pointer"));
      const withTypeProvider=readFileSync(join(dest,"rustc_codegen_ssa/src/mir/@place.PlaceValue/with_type.ts"),"utf8");
      expect(similarity(withType,withTypeProvider.slice(withTypeProvider.indexOf("export function with_type")))).toBeGreaterThanOrEqual(.6);
      expect(similarity("use rustc_middle::ty::layout::TyAndLayout;impl<V: CodegenObject> PlaceValue<V> {"+withType+"}",withTypeProvider))
        .toBeGreaterThanOrEqual(.6);
      const flagSource=readFileSync(join(dir,"../lib.rs"),"utf8");
      const begin=flagSource.indexOf("bitflags::bitflags! {");
      const flags=readFileSync(join(dest,"rustc_codegen_ssa/src/lib.MemFlags.flags.ts"),"utf8");
      expect(similarity(flagSource.slice(begin,flagSource.indexOf("\n}",begin)+2),flags)).toBeGreaterThanOrEqual(.6);
      expect(readFileSync(join(dest,"rustc_codegen_ssa/src/lib.types.d.ts"),"utf8")).toContain("export type MemFlags = number;");
      expect(readFileSync(join(dest,"rustc_abi/src/wrapping_range.types.d.ts"),"utf8"))
        .toContain("readonly start: bigint; readonly end: bigint;");
      const placeTypes=readFileSync(join(dest,"rustc_codegen_ssa/src/mir/place.types.d.ts"),"utf8");
      expect(placeTypes).toContain("readonly llval: V; readonly llextra: V | null;");
      expect(placeTypes).toContain('readonly align: import("../../../rustc_abi/src/lib.types").Align;');
      // A fresh runtime picks up the updated tsconfig paths.
      const run=Bun.spawnSync([process.execPath,"-e",`
      import * as updated from "./rustc_codegen_ssa/src/traits/builder";
      const calls:string[]=[];
      class ContextBranch extends updated.Base {
        gep(size:{raw:bigint},ptr:number,offset:number){ calls.push(String(size.raw)); return ptr+offset; }
        inbounds_gep(size:{raw:bigint},ptr:number,offset:number){ calls.push(String(size.raw)); return ptr+offset; }
        cx() {
          calls.push("cx");
          return {const_bool:(v:boolean)=>Number(v),type_ptr:()=>64};
        }
        deref() {
          calls.push("deref");
          return {const_poison:(t:number)=>-t};
        }
        store_with_flags(v:number,ptr:number,align:{pow2:number},flags:number) { calls.push([v,ptr,align.pow2,flags].join(",")); }
      }
      import {Float} from "enum:rustc_abi::Float";
      import {Signedness} from "enum:rustc_abi::Signedness";
      class Cast extends updated.Base {
        cx(){return this}
        val_ty(x:number){return x}
        vector_element_type(ty:number){calls.push(ty);return ty>=100 ? ty-100 : null}
        float_type(ty:number){return ty===32 ? Float.F32 : ty===16 ? Float.F16B : null}
        int_width(ty:number){return ty===64 ? 64n : null}
        fptosi_sat(x:number,ty:number){return ["signed",x,ty]}
        fptoui_sat(x:number,ty:number){return ["unsigned",x,ty]}
      }
      const caster=new Cast();
      calls.push(caster.cast_float_to_int(Signedness.Signed,32,64));
      calls.push(caster.cast_float_to_int(Signedness.Unsigned,132,164));
      for (const [x,ty] of [[16,64],[12,64],[32,12],[32,164],[132,64]]) {
        try { caster.cast_float_to_int(Signedness.Signed,x,ty); }
        catch (e) { calls.push(e.message); }
      }
      new ContextBranch().unreachable_nonterminator();
      class Reader extends updated.Base {
        load(ty:number,ptr:number,align:{pow2:number}) { calls.push(ty+ptr+align.pow2); }
      }
      const reader=new Reader();
      const place={llval:40,llextra:null,align:{pow2:2}};
      import * as F from "rustc_codegen_ssa/MemFlags";
      const writer=new ContextBranch();
      calls.push(writer.ptradd(7,4),writer.inbounds_ptradd(11,5));
      writer.store_to_place(7,place);
      writer.store_to_place_with_flags(8,place,F.VOLATILE | F.NONTEMPORAL);
      writer.store_to_place_with_flags(9,place,F.CAPTURES_READ_ONLY);
      reader.load_from_place(1,place);
      try { reader.load_from_place(1,{...place,llextra:0}); }
      catch (e) { calls.push(e.message); }
      class Arithmetic extends updated.Base {
        add(a:number,b:number){return a+b}
        sub(a:number,b:number){return a-b}
        mul(a:number,b:number){return a*b}
      }
      class Overridden extends Arithmetic {
        unchecked_sadd(a:number,b:number){return a+b+100}
      }
      const arithmetic=new Arithmetic();
      calls.push(arithmetic.unchecked_suadd(10,3),arithmetic.unchecked_susub(10,3),
        arithmetic.unchecked_sumul(10,3),new Overridden().unchecked_suadd(10,3));
      class RangeBuilder extends updated.Base {
        deref(){return this}
        const_uint_big(_ty:number,n:bigint){calls.push(String(n));return n}
        type_ptr(){return 64}
        const_null(){return 0n}
        sub(a:bigint,b:bigint){return BigInt.asUintN(128,a-b)}
        icmp(op:number,a:bigint,b:bigint) {
          if(op===5) return a<=b;
          if(op===1) return a!==b;
          throw new Error("unexpected predicate");
        }
        assume(v:boolean){calls.push(v)}
      }
      const r=new RangeBuilder(),max=(1n<<128n)-1n;
      r.assume_integer_range(11n,128,{start:0n,end:10n});
      r.assume_integer_range(1n,128,{start:max,end:2n});
      r.assume_integer_range(3n,128,{start:max,end:2n});
      r.assume_integer_range(0n,128,{start:1n,end:0n});
      r.assume_nonnull(1n);
      r.assume_nonnull(0n);
      import {OptLevel} from "enum:rustc_session::config::OptLevel";
      import {IntPredicate as P} from "enum:rustc_codegen_ssa::common::IntPredicate";
      for (const optimize of [OptLevel.No,OptLevel.Aggressive]) {
        class Compare extends updated.Base {
          cx(){return this}
          deref(){return this}
          sess(){return {early_sess:{opts:{optimize}}}}
          type_i8(){return 8}
          const_i8(n){return n}
          select(c,a,b){return c?a:b}
          sub(a,b){return a-b}
          zext(a,t){return Number(a)}
          icmp(op,a,b){
            switch(op){
              case P.IntNE: return a!==b;
              case P.IntUGT: return (a>>>0)>(b>>>0);
              case P.IntULT: return (a>>>0)<(b>>>0);
              case P.IntSGT: return a>b;
              case P.IntSLT: return a<b;
              default: throw new Error("unexpected predicate");
            }
          }
        }
        const cmp=new Compare();
        for (const sign of [Signedness.Signed,Signedness.Unsigned]) {
          let reads=0;
          const ty={signedness(){reads++;return sign}};
          calls.push(cmp.three_way_compare(ty,-1,1),cmp.three_way_compare(ty,1,1),cmp.three_way_compare(ty,1,-1),reads);
        }
      }
      import {with_type} from "rustc_codegen_ssa/mir/place/PlaceValue/with_type";
      let optimize=OptLevel.Aggressive;
      class Copy extends updated.Base {
        deref(){return this}
        sess(){calls.push("sess");return {early_sess:{opts:{optimize}}}}
        backend_type(layout){calls.push("backend_type");return 10}
        load_operand(p){
          calls.push(["operand",p.val===place,p.layout===layout]);
          return {val:{store_with_flags(bx,dest,flags){
            calls.push(["store",bx===copier,dest.layout===p.layout,dest.val.llval,flags]);
          }}};
        }
        load(ty,ptr,align){calls.push("load");return ty+ptr+align.pow2}
        store_with_flags(value,ptr,align,flags){calls.push([value,ptr,align.pow2,flags])}
      }
      const copier=new Copy();
      const wide={...place,llextra:0};
      let sized=true;
      let uninhabited=false;
      const layout={is_zst(){calls.push("zst");return false},is_sized(){return sized},is_unsized(){return !sized},is_uninhabited(){return uninhabited},backend_repr:{is_scalar_or_simd(){calls.push("repr");return true}}};
      copier.typed_place_copy(place,place,layout);
      optimize=OptLevel.No;
      copier.typed_place_copy_with_flags({...place,llval:80},place,layout,3);
      copier.typed_place_copy(place,place,layout);
      copier.typed_place_copy_with_flags({...place,llval:90},place,layout,1);
      try {with_type(wide,layout)} catch(e){calls.push(String(e))}
      uninhabited=true;
      calls.push(with_type(wide,layout).val===wide);
      uninhabited=false;
      sized=false;
      calls.push(with_type(wide,layout).layout===layout);
      for (const [dst,src,valid] of [[place,wide,true],[wide,place,true],[wide,wide,false]]) {
        sized=valid;
        try { copier.typed_place_copy(dst,src,layout); } catch (e) { calls.push(String(e)); }
      }
      console.log(JSON.stringify(calls));
      `],{cwd:dest});
      expect(run.stderr.toString()).toBe("");
      const calls=JSON.parse(run.stdout.toString());
      const max=String((1n<<128n)-1n);
      expect(calls).toEqual([64,["signed",32,64],164,132,["unsigned",132,164],
        64,"assertion failed",64,"assertion failed",12,"assertion failed",164,32,"assertion failed",64,"assertion failed",
        "cx","deref","cx","1,-64,0,0","1","1",11,16,"7,40,2,0","8,40,2,3","9,40,2,8",43,"assertion failed: expected None",13,7,30,113,
        "10",false,max,"3",true,max,"3",false,"1",max,true,true,false,
        -1,0,1,6,1,0,-1,6,-1,0,1,6,1,0,-1,6,
        "sess","zst","backend_type","load",[52,80,2,3],"sess","repr",["operand",true,true],["store",true,true,40,0],
        "sess","repr",["operand",true,true],["store",true,true,90,1],
        'RangeError: Had pointer metadata 0 for sized type {"backend_repr":{}}',true,true,
        "RangeError: cannot directly copy from unsized values","RangeError: cannot directly copy into unsized values",
        "RangeError: cannot typed-copy an unsigned type"]);
    }
  });
},30000);

test("generic enum predicates follow the declared variant and parameter even when reordered",()=>{
  const src=`pub enum Lookup<Item> { Found(Item), Absent }
impl<Item> Lookup<Item> {
    pub fn has_item(&self) -> bool { matches!(self, Self::Found(_)) }
}
pub fn new_item(item: u32) -> Lookup<u32> { Lookup::Found(item) }`;
  const ts=translate(src);
  expect(ts).toContain("export class Lookup<Item>");
  expect(ts).toContain("static get Absent()");
  expect(ts).toContain("static Found<Item>(v: Item)");
  expect(ts).toContain("has_item(): this is { v: Item }");
  expect(ts).toContain("return Lookup.Found(item)");
  expect(()=>translate(src.replace("Lookup<u32>","Lookup<u32, u32>"))).toThrow("泛型列舉參數");
  expect(()=>translate(src.replace("Self::Found","Other::Found"))).toThrow();
  expect(()=>translate(src.replace("Found(Item)","Found(u32)"))).toThrow();
  expect(()=>translate(src.replace("pub fn has_item","pub fn ignored() {} pub fn has_item"))).toThrow();
});

test("imported Align constants preserve the upstream representation and declaration", async () => {
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/traits/builder.rs");
  const ids=["ONE","FOUR","EIGHT","MAX"];
  const rs="use rustc_abi::Align;\n"+ids.map(id=>"pub const ALIGN_"+id+": Align = Align::"+id+";").join("\n");
  const abi=readFileSync(join(root,"rustc_abi/src/lib.rs"),"utf8");
  const start=abi.indexOf("pub struct Align {");
  const provider=abi.slice(start,abi.indexOf("}",start)+1)+abi.slice(abi.indexOf("impl Align {"),
    abi.indexOf(";",abi.indexOf("pub const MAX: Align"))+1)+"}";
  await fixture({},async (_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const render=(source:string)=>translate(source,target,m.resolver(file,target,()=>undefined,true));
      expect(()=>render(rs.replace("Align::ONE","Align::MISSING"))).toThrow();
      expect(()=>render(rs.replace("Align::ONE","Align::ONE.pow2"))).toThrow();
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const source=readFileSync(join(dest,paths["rustc_abi/Align"][0]),"utf8");
      expect(similarity(provider,source)).toBeGreaterThanOrEqual(.6);
      const values=await import(target);
      expect(ids.map(id=>values["ALIGN_"+id].pow2)).toEqual([0,2,3,29]);
    }
  });
},30000);

test("record constants follow public aliases and validate unsigned storage",async ()=>{
  for (const literal of ["255","256"]) {
    const members=["ONE","FOUR","EIGHT","MAX"].map((id,i)=>
      "pub const "+id+": Scale = Scale { pow2: "+(i===3 ? literal : i)+" };").join("\n");
    await fixture({"demo/Cargo.toml":client,"demo/src/lib.rs":"","library/Cargo.toml":library,
      "library/src/lib.rs":"mod def; pub use def::Scale as Wire;",
      "library/src/def.rs":"impl Scale { "+members+" } pub struct Scale { pow2: u8, }"
    },async (src,out)=>{
      const file=join(src,"demo/src/lib.rs"),m=moduleIndex(src,out),target=m.target(file);
      const render=()=>translate("use renamed::Wire as Unit; pub const LIMIT: Unit = Unit::MAX;",
        target,m.resolver(file,target,()=>undefined,true));
      if (literal==="256") { expect(render).toThrow(); return; }
      const ts=render();
      expect(ts).toContain("Scale as Unit");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      expect((await import(target)).LIMIT.pow2).toBe(255);
    });
  }
});

test("generic record declarations retain transitive imports across incremental consumers",async()=>{
  const consumer=`use renamed::items::Packet;
pub type ExternalPacket<T> = Packet<T>;
pub enum PacketState { MissingPacket, PartialPacket, SuccessfullyResolved }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items; pub mod ids;",
    "library/src/ids.rs":"pub struct Identifier { value: u32 }",
    "library/src/items.rs":`use crate::ids::Identifier as Key;
pub struct Packet<T> { pub key: Key, pub body: T, pub previous: Option<T>, private: T }`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":"pub mod first; pub mod second;",
    "client/src/first.rs":consumer,
    "client/src/second.rs":consumer,
  },async(src,out)=>{
    const build=(name:string)=>translateFile(join(src,"client/src/"+name+".rs"),undefined,{source:src,dest:out});
    const paths=async()=>(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    await build("first");
    await build("second");
    const packet=await Bun.file(join(out,"library/src/items.types.d.ts")).text();
    expect(packet).toContain('readonly key: import("./ids.types").Identifier;');
    expect(packet).toContain("readonly body: T; readonly previous: T | null;");
    expect(packet).not.toContain("private");
    expect(await Bun.file(join(out,"library/src/ids.types.d.ts")).text()).toContain("export type Identifier");
    for (const id of ["first","second"]) {
      await Bun.write(join(src,"client/src/"+id+".rs"),"pub enum PacketState { MissingPacket, PartialPacket, SuccessfullyResolved }");
      await build(id);
      expect(!!(await paths())["type:library::ids::Identifier"]).toBe(id==="first");
    }
  });
});

test("LLVM memory operations resolve SSA flags in assertions and preserve error messages",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_llvm/src/builder.rs");
  const src=readFileSync(file,"utf8"),names=["memcpy","memmove","memset"];
  // Isolate the two upstream statements from the FFI calls that follow.
  const rs=src.match(/use rustc_codegen_ssa::MemFlags;/)![0]+"\n"+names.map(name=>{
    const method=src.slice(src.indexOf("    fn "+name+"(")).split("\n    }")[0];
    const guard=method.match(/assert!\(!flags.contains\([^;]+;/)![0];
    const check=method.match(/let is_volatile = flags.contains\([^;]+;/)![0];
    return "pub fn "+name+"(flags: MemFlags) -> bool {\n"+guard+"\n"+check+"\nis_volatile\n}";
  }).join("\n");
  await fixture(flagSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex(root,join(out,arch),hostCfg(arch),undefined,undefined,[join(out,"../flags")]);
      const target=m.target(file),render=(src:string)=>translate(src,target,m.resolver(file,target,()=>undefined,true));
      expect(()=>render(rs.replace("non-temporal","{}"))).toThrow("格式化");
      expect(()=>render(rs.replace("flags: MemFlags","flags: MemFlags, assert: bool"))).toThrow("assert");
      expect(()=>render(rs.replace("::NONTEMPORAL","::UNKNOWN"))).toThrow("未匯出旗標");
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      for (const name of names) {
        expect(api[name](0)).toBe(false);
        expect(api[name](9)).toBe(true);
        expect(()=>api[name](3)).toThrow("non-temporal "+name+" not supported");
      }
    }
  });
},30000);

test("flag values require verified package rules, widths and constants",async()=>{
  const flags=`bits::bitflags! { pub struct MemFlags: u8 {
    const VOLATILE = 1 << 0;
    const NONTEMPORAL = 1 << 1;
    const CAPTURES_READ_ONLY = 1 << 3;
  }}`;
  const consumer=`use crate::MemFlags as Options;
pub fn default_flags_for_memory_operations() -> Options { Options::empty() }
pub fn volatile_memory_operations() -> Options { Options::VOLATILE }
pub fn nontemporal_memory_operations() -> Options { Options::NONTEMPORAL }
pub fn is_volatile_memory_operation(flags: Options) -> bool { flags.contains(Options::VOLATILE) }
pub fn is_temporal_memory_operation(flags: Options) -> bool { !flags.contains(Options::NONTEMPORAL) }
pub fn contains_empty_mask(flags: Options) -> bool { flags.contains(Options::empty()) }`;
  for (const change of ["none","macroUse","width","empty","missing","unknown","local","shortAlias","subset","forward","wrongMask","shadow"]) {
    const dep=change==="shortAlias" ? "bits" : "bitflags";
    await fixture({...flagSources,
      "../flags/src/lib.rs":flagSources["../flags/src/lib.rs"].replace("impl_bits!(u8,i8,);",change==="missing" ? "" : "impl_bits!(u8,i8,);")
        .replace("EMPTY: $t = 0","EMPTY: $t = "+(change==="empty" ? "1" : "0"))
        .replace("self.0 & other.0",change==="subset" ? "self.0 | other.0" : "self.0 & other.0")
        .replace("contains(other.0)",change==="forward" ? "contains(self.0)" : "contains(other.0)"),
      "demo/Cargo.toml":manifest+'\n[dependencies]\n'+dep+'={package="bitflags",version="2"}',
      "demo/src/lib.rs":"pub mod use_flags; "+(change==="local" ? "pub struct MemFlags;" :
        change==="macroUse" ? flags.replace("bits::","")+" #[macro_use] extern crate bitflags;" :
        flags.replace("bits::",dep+"::").replace("1 << 3",change==="width" ? "1 << 8" : "1 << 3")),
      "demo/src/use_flags.rs":consumer,
    },async(src,out)=>{
      const m=moduleIndex(src,out,hostCfg(),undefined,undefined,[join(out,"../flags")]);
      const file=join(src,"demo/src/use_flags.rs"),target=m.target(file);
      const run=()=>translate(change==="unknown" ? consumer.replace("::VOLATILE","::INVALID") :
        change==="wrongMask" ? consumer.replace("contains(Options::VOLATILE)","contains(Other::VOLATILE)") :
        change==="shadow" ? consumer.replace("flags: Options","flags: Options, Flags: Options") : consumer,
        target,m.resolver(file,target,()=>undefined,true));
      if (change==="shortAlias") { expect(run).toThrow("低於 60%"); return; }
      if (change!=="none" && change!=="macroUse") { expect(run).toThrow(); return; }
      const ts=run();
      expect(similarity(consumer,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      expect(api.default_flags_for_memory_operations()).toBe(0);
      expect(api.volatile_memory_operations()).toBe(1);
      expect(api.nontemporal_memory_operations()).toBe(2);
      for (let flags=0;flags<256;flags++) {
        expect(api.is_volatile_memory_operation(flags)).toBe(Boolean(flags&1));
        expect(api.is_temporal_memory_operation(flags)).toBe(!(flags&2));
        expect(api.contains_empty_mask(flags)).toBe(true);
      }
    });
  }
});

test("AST vector constructors retain their nested record types and cross-crate runtime binding",async()=>{
  const raw=readFileSync("compiler/rustc_ast/src/expand/typetree.rs","utf8");
  const input=raw.slice(raw.indexOf("use crate::expand"),raw.indexOf("impl Type {"));
  const extended=raw.slice(raw.indexOf("use crate::expand"),raw.lastIndexOf("impl Type {"));
  const group=readFileSync("compiler/rustc_middle/src/ty/typetree.rs","utf8").split("\n")[0];
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":["Decodable","Encodable","StableHash"].map(n=>"#[proc_macro_derive("+n+")] pub fn derive_"+n+"() {}").join("\n"),
    "ast/Cargo.toml":manifest.replace("demo","rustc_ast")+'\n[dependencies]\nrustc_macros={path="../macros"}',
    "ast/src/lib.rs":"pub mod expand;",
    "ast/src/expand/mod.rs":"use rustc_macros::{Decodable, Encodable, StableHash}; pub mod typetree;",
    "ast/src/expand/typetree.rs":extended,
    "middle/Cargo.toml":manifest+'\n[dependencies]\nrustc_ast={path="../ast"}',
    "middle/src/lib.rs":group,
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(src,dest,hostCfg(arch));
      const lib=join(src,"ast/src/expand/typetree.rs"),file=join(src,"middle/src/lib.rs");
      const render=(s:string)=>translate(s,m.target(lib),m.resolver(lib,m.target(lib),()=>undefined,true));
      const ts=render(input);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('from "derive:rustc_macros"');
      expect(ts).toContain("constructor(public v: Vec<Type>)");
      const renamed=input.replaceAll("TypeTree","LayoutList").replaceAll("Kind","Category").replaceAll("offset","position");
      expect(render(renamed)).toContain("return new LayoutList([{ position: -1, size: 1, kind: Category.Integer");
      for (const [before,after] of [
        ["Kind::Integer","Kind::Missing"],["size: 1","size: -1"],["Kind::Integer","TypeTree::new()"],
        ["child: TypeTree::new()","child: self"],["offset: -1","offset: 1, offset: 2"],
        ["size: 1, ",""],["let mut ints","let mut size"],
      ]) expect(()=>render(input.replace(before,after))).toThrow();
      expect(()=>render(input.replace("0..size","1..size"))).toThrow();
      expect(()=>render("pub type Vec = usize;\n"+input)).toThrow();
      const consumer=(module:string)=>translate(group,m.target(file),
        m.resolver(file,m.target(file),p=>p===lib ? module : undefined,true));
      expect(consumer(ts)).toContain('import { type FncTree, Kind, type Type, TypeTree } from "rustc_ast::expand::typetree"');
      const copied=render(extended);
      expect(similarity(extended,copied)).toBeGreaterThanOrEqual(.6);
      expect(copied).toContain("return this.map(TypeTree, t => Type.from_ty(t.offset, t));");
      expect(render(extended.replaceAll("offset","position").replaceAll("from_ty","with_position")))
        .toContain("Type.with_position(t.position, t)");
      for (const [before,after] of [
        ["other.child.clone()","other.child"],["other.kind","other.size"],["offset, size:","other.offset, size:"],
        ["other: &Type","other: &FncTree"],["Clone, Copy","Clone"],["Clone, Eq","Eq"],
      ]) expect(()=>render(extended.replace(before,after))).toThrow();
      const client=consumer(copied);
      expect(client).toContain('import { type FncTree, Kind, Type, TypeTree } from "rustc_ast::expand::typetree"');
      await Bun.write(m.target(lib),copied);
      await m.writePaths(new Map([[lib,copied],[file,client]]),true);
      const probe=join(dest,"probe.ts");
      await Bun.write(probe,client+`
        const tree:FncTree={args:[TypeTree.int(3).add_indirection(),TypeTree.all_ints()],ret:TypeTree.new()};
        const item:Type=tree.args[0].v[0];
        console.log(item.kind===Kind.Pointer,item.child.v[2].offset,tree.args[1].v[0].offset,tree.ret.v.length);
        console.log(item.child.v[0].child!==item.child.v[1].child,TypeTree.int(0).v.length);
        const copy=Type.from_ty(18,item);
        copy.child.v[0].offset=9;
        console.log(copy.offset,copy.child.v[0].offset,item.child.v[0].offset,copy.child!==item.child,
          copy.child.v[0].child!==item.child.v[0].child,copy.child.add_indirection().v[0].kind===Kind.Pointer);
      `);
      const run=Bun.spawnSync([process.execPath,probe]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("true 2 -1 0\ntrue 0\n18 9 0 true true true");
    }
  });
});

test("public definitions take over only their own opaque trait imports during incremental translation",async()=>{
  const source="pub struct Record { pub id: usize, }\npub struct Deferred { pub index: usize, }";
  const use=`use data::Record;
use data::Deferred;
pub trait Reader<'tcx> {
    fn read(&mut self, value: Record, extra: &Deferred);
}`;
  await fixture({
    "data/Cargo.toml":manifest.replace("demo","data"),
    "data/src/lib.rs":source,
    "reader/Cargo.toml":manifest+'\n[dependencies]\ndata={path="../data"}',
    "reader/src/lib.rs":use,
  },async(src,out)=>{
    const lib=join(src,"data/src/lib.rs"),reader=join(src,"reader/src/lib.rs");
    for (const incremental of [true,false]) {
      const dest=join(out,String(incremental)),config=join(dest,"tsconfig.json");
      const start=moduleIndex(src,dest);
      const consumer=translate(use,start.target(reader),start.resolver(reader,start.target(reader),()=>undefined,true));
      await Bun.write(start.target(reader),consumer);
      const paths=async()=>await Bun.file(config).json();
      const decl=["./data/src/lib.types.d.ts"];
      if (incremental) {
        await start.writePaths(new Map([[reader,consumer]]));
        expect((await paths()).compilerOptions.paths["data::Record"]).toEqual(decl);
      }
      const next=incremental ? moduleIndex(src,dest) : start;
      const ts=translate(source.split("\n")[0],next.target(lib),next.resolver(lib,next.target(lib),()=>undefined,true));
      await Bun.write(next.target(lib),ts);
      const outputs=new Map([[lib,ts]]);
      if (!incremental) outputs.set(reader,consumer);
      else {
        const path=join(dest,decl[0]),original=readFileSync(path,"utf8");
        await Bun.write(path,"export interface Record {}");
        await expect(next.writePaths(outputs,true)).rejects.toThrow("Rust 路徑衝突");
        expect(readFileSync(path,"utf8")).toBe("export interface Record {}");
        await Bun.write(path,original);
      }
      await next.writePaths(outputs,incremental);
      const result=await paths();
      expect(result.compilerOptions.paths["data::Record"]).toEqual(["./data/src/lib.ts"]);
      expect(result.compilerOptions.paths["data::Deferred"]).toEqual(decl);
      expect(result.rc2ts.typeUsers["./reader/src/lib.ts"]).toEqual(["data::Deferred"]);
      const last=moduleIndex(src,dest);
      await last.writePaths(new Map(),true);
      expect((await paths()).compilerOptions.paths).toEqual(result.compilerOptions.paths);
    }
  });
});

test("whole AST typetree implements Display and remains usable through grouped and aliased imports",async()=>{
  const raw=readFileSync("compiler/rustc_ast/src/expand/typetree.rs","utf8");
  const group=readFileSync("compiler/rustc_middle/src/ty/typetree.rs","utf8").split("\n")[0];
  const alias=readFileSync("compiler/rustc_codegen_llvm/src/typetree.rs","utf8").match(/^use rustc_ast::.*$/m)![0];
  await fixture({
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod fmt { pub struct Formatter; pub type Result = (); pub trait Debug {} pub trait Display {} }",
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":["Decodable","Encodable","StableHash"].map(n=>"#[proc_macro_derive("+n+")] pub fn derive_"+n+"() {}").join("\n"),
    "ast/Cargo.toml":manifest.replace("demo","rustc_ast")+'\n[dependencies]\nrustc_macros={path="../macros"}',
    "ast/src/lib.rs":"pub mod expand;",
    "ast/src/expand/mod.rs":"use rustc_macros::{Decodable, Encodable, StableHash}; pub mod typetree; pub mod fmt {}",
    "ast/src/expand/typetree.rs":raw,
    "middle/Cargo.toml":manifest+'\n[dependencies]\nrustc_ast={path="../ast"}',
    "middle/src/lib.rs":group,
  },async(src,out)=>{
    const lib=join(src,"ast/src/expand/typetree.rs"),file=join(src,"middle/src/lib.rs");
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(src,dest,hostCfg(arch),undefined,join(src,"../sys"));
      const render=(s:string)=>translate(s,m.target(lib),m.resolver(lib,m.target(lib),()=>undefined,true));
      for (const [before,after] of [
        ["std::fmt","crate::expand::fmt"],["-1 => add","0 => add"],["add + x","add - x"],
        ["self.size","self.offset"],["fmt::Debug>::fmt","fmt::Display>::fmt"],
        ["::fmt(self, f)","::fmt(self, other)"],["Decodable, Debug","Decodable"],
      ]) expect(()=>render(raw.replace(before,after))).toThrow();
      const ts=render(raw);
      expect(similarity(raw,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import * as fmt from "./typetree.derive";');
      expect(ts).toContain("add_offset(add: isize): Type");
      const consume=(source:string,provider=ts)=>translate(source,m.target(file),m.resolver(file,m.target(file),p=>p===lib ? provider : undefined,true));
      expect(consume(alias)).toContain("TypeTree as RustTypeTree");
      const calls=`use rustc_ast::expand::typetree::{Type, TypeTree};
pub fn integer_type_tree(size: usize) -> TypeTree {
    TypeTree::int(size)
}
pub fn copy_type_with_offset(offset: isize, other: &Type) -> Type {
    Type::from_ty(offset, other)
}
pub fn all_integers() -> TypeTree {
    TypeTree::all_ints()
}`;
      const runtime=consume(calls);
      expect(similarity(calls,runtime)).toBeGreaterThanOrEqual(.6);
      expect(consume(calls.replace("Type, TypeTree","Type, TypeTree as Tree")
        .replaceAll("-> TypeTree","-> Tree").replaceAll("TypeTree::","Tree::"))).toContain("Tree.int(size)");
      expect(()=>consume(calls.replace("int(size)","int()"))).toThrow("關聯函式引數數量");
      expect(()=>consume(calls.replace("offset, other)","offset, other, other)"))).toThrow("關聯函式引數數量");
      expect(()=>consume(calls,ts.replace("static int(size: usize)","static int()"))).toThrow("缺少靜態方法");
      expect(()=>consume(calls,ts.replace("static from_ty(","from_ty("))).toThrow("缺少靜態方法");
      await Bun.write(m.target(file),runtime);
      await Bun.write(m.target(lib),ts);
      await m.writePaths(new Map([[lib,ts],[file,runtime]]),true);
      const api=await import(m.target(file));
      const sample=api.integer_type_tree(3).v[2];
      expect([sample.offset,api.copy_type_with_offset(7,sample).offset,api.all_integers().v[0].offset]).toEqual([2,7,-1]);
      const client=consume(group);
      await Bun.write(m.target(lib),ts);
      await m.writePaths(new Map([[lib,ts],[file,client]]),true);
      const probe=join(dest,"probe.ts");
      // Load the generated base classes first to catch static import cycles.
      await Bun.write(probe,'import "./ast/src/expand/typetree.derive";\n'+client+`
        const ints=TypeTree.int(2), pointer=ints.add_indirection().v[0];
        const copied=Type.from_ty(7,pointer);
        copied.child.v[0].offset=5;
        const moved=copied.add_offset(-2);
        console.log(moved.offset,copied.offset,moved.child===copied.child,ints.v[0].offset);
        console.log(moved.toString());
        console.log(String(TypeTree.all_ints().v[0].add_offset(4)));
        for (let kind=Kind.Anything;kind<=Kind.Unknown;kind++) {
          const item=new Type({size:1,offset:0,kind,child:TypeTree.new()});
          if (!item.toString().includes("kind: "+Kind[kind]+",")) throw Error("kind");
        }
      `);
      const run=Bun.spawnSync([process.execPath,probe]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe([
        "5 7 true 0",
        "Type { offset: 5, size: 1, kind: Pointer, child: TypeTree([Type { offset: 5, size: 1, kind: Integer, child: TypeTree([]) }, Type { offset: 1, size: 1, kind: Integer, child: TypeTree([]) }]) }",
        "Type { offset: 4, size: 1, kind: Integer, child: TypeTree([]) }",
      ].join("\n"));
    }
  });
});

test("AutoDiff paths share a runtime enum without shifting flags after a String variant",async()=>{
  const config=readFileSync("compiler/rustc_session/src/config.rs","utf8");
  const declaration=config.match(/pub enum AutoDiff \{[^}]+\}/)![0];
  const source=readFileSync("compiler/rustc_middle/src/ty/typetree.rs","utf8");
  const [enable,noTT]=source.slice(source.indexOf("pub fn typetree_from_ty")).match(/rustc_session::config::AutoDiff::\w+/g)!;
  const qualified=`pub fn enabled() -> rustc_session::config::AutoDiff { ${enable} }
pub fn no_tt() -> rustc_session::config::AutoDiff { ${noTT} }`;
  const named=`use rustc_session::config::AutoDiff as Mode;
pub fn selected() -> Mode { Mode::PrintModAfter }`;
  const local=`use rustc_session::config;
pub fn selected() -> config::AutoDiff { config::AutoDiff::PrintTA }`;
  await fixture({
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":`pub mod string { pub struct String {} }
      pub mod prelude { pub mod rust_2024 { pub use crate::string::String; } }`,
    "session/Cargo.toml":manifest.replace("demo","rustc_session"),
    "session/src/lib.rs":"pub mod config;",
    "session/src/config.rs":declaration,
    "consumer/Cargo.toml":manifest+'\n[dependencies]\nrustc_session={path="../session"}',
    "consumer/src/lib.rs":"pub mod named; pub mod local;\n"+qualified,
    "consumer/src/named.rs":named,
    "consumer/src/local.rs":local,
  },async(src,out)=>{
    const root=join(src,"consumer/src"),config=join(src,"session/src/config.rs");
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(src,dest,hostCfg(arch),undefined,join(src,"../sys"));
      const outputs=new Map<string,string>();
      for (const [id,input] of [["lib",qualified],["named",named],["local",local]]) {
        const f=join(root,id+".rs");
        const ts=translate(input,m.target(f),m.resolver(f,m.target(f),()=>undefined,true));
        expect(ts).toContain("Variant<typeof ");
        outputs.set(f,ts);
        await Bun.write(m.target(f),ts);
      }
      await m.writePaths(outputs);
      const provider=readFileSync(join(dest,"session/src/config.AutoDiff.enum.ts"),"utf8");
      expect(similarity(declaration,provider)).toBeGreaterThanOrEqual(.6);
      expect(provider).toContain("PrintTAFn: (v: string) => ({ v2: v })");
      expect(provider).toContain("PrintAA: 3,");
      const probe=join(dest,"probe.ts");
      await Bun.write(probe,`import {AutoDiff} from "rustc_session/config";
        import {enabled,no_tt} from "./consumer/src/lib";
        import {selected as named} from "./consumer/src/named";
        import {selected as local} from "./consumer/src/local";
        console.log(enabled(),no_tt(),named(),local(),AutoDiff.PrintTAFn("中文👩🏽‍💻").v2);`);
      const run=Bun.spawnSync([process.execPath,probe]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("0 13 7 1 中文👩🏽‍💻");
    }
    const file=join(root,"lib.rs");
    for (const source of [
      "pub struct String {}\n"+declaration,
      "#![no_implicit_prelude]\n"+declaration,
      "#![no_std]\n"+declaration,
      declaration.replace("PrintTAFn(String)","PrintTAFn(String, String)"),
      declaration.replace("PrintTAFn(String)","PrintTAFn(u32)"),
      declaration.replace("Enable,","Enable = 42,"),
    ]) {
      await Bun.write(config,source);
      const m=moduleIndex(src,out,hostCfg(),undefined,join(src,"../sys"));
      expect(()=>translate(qualified,m.target(file),m.resolver(file,m.target(file),()=>undefined,true))).toThrow();
    }
  });
});

test("guarded wrappers require the same receiver, vector, result and private continuation signature",()=>{
  const source=readFileSync("compiler/rustc_middle/src/ty/typetree.rs","utf8");
  const raw=source.slice(source.indexOf("pub fn typetree_from_ty"),source.indexOf("/// Maximum"));
  const parse=(rs:string)=>guardedCall(rustTokens(rs),1);
  const fn=parse(raw)!;
  const inner=source.slice(source.indexOf("fn typetree_from_ty_impl_inner")).split("{")[0];
  expect(matchesInner(fn,rustTokens(inner).join(" "))).toBe(true);
  for (const bad of ["&Vec<Ty<'tcx>>","&mut Vec<TyCtxt<'tcx>>","&mut Vec<Ty<'other>>"])
    expect(matchesInner(fn,rustTokens(inner.replace("&mut Vec<Ty<'tcx>>",bad)).join(" "))).toBe(false);
  for (const bad of [raw.replace("tcx.sess","ty.sess"),raw.replace("opts.autodiff","opts.other"),
    raw.replace("TypeTree::new","Other::new"),raw.replace("0, &mut visited","1, &mut visited"),
    raw.replace("let mut visited","other(); let mut visited"),raw.replace("visited, false","visited, true")])
    expect(parse(bad)).toBeUndefined();
});

test("module paths preserve reexported enum variants in exhaustive single and pair matches",async()=>{
  const raw=readFileSync("compiler/rustc_hir_analysis/src/variance/solve.rs","utf8");
  const src=raw.match(/^use rustc_middle::ty;$/m)![0]+"\n"+raw.slice(raw.indexOf("fn glb("),raw.indexOf("struct SolveContext"));
  const ir=readFileSync("compiler/rustc_type_ir/src/lib.rs","utf8");
  const declaration=ir.match(/pub enum Variance \{[^}]+\}/)![0];
  const alias=`use rustc_middle::ty as types;
    pub fn flip(v: types::Variance) -> types::Variance {
        match v {
            types::Positive => types::Contravariant,
            types::Contravariant => types::Positive,
            types::Invariant => types::Invariant,
            types::Bivariant => types::Bivariant,
        }
    }`;
  const full=`pub fn bottom() -> rustc_middle::ty::Variance { rustc_middle::ty::Invariant }`;
  await fixture({
    "ir/Cargo.toml":manifest.replace("demo","rustc_type_ir"),
    "ir/src/lib.rs":declaration+" pub use Variance::*; pub enum Other { Covariant }",
    "middle/Cargo.toml":manifest.replace("demo","rustc_middle")+'\n[dependencies]\nrustc_type_ir={path="../ir"}',
    "middle/src/lib.rs":"pub mod ty;",
    "middle/src/ty.rs":`pub use rustc_type_ir::*; pub use rustc_type_ir::Covariant as Positive;
      use rustc_type_ir::Bivariant as Hidden; pub use rustc_type_ir::Other::Covariant as Different;`,
    "consumer/Cargo.toml":manifest+'\n[dependencies]\nrustc_middle={path="../middle"}',
    "consumer/src/lib.rs":"pub mod alias; pub mod full;\n"+src,
    "consumer/src/alias.rs":alias,
    "consumer/src/full.rs":full,
  },async(root,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex(root,dest,hostCfg(arch));
      const file=(id:string)=>join(root,"consumer/src/"+id+".rs");
      const render=(id:string,input:string)=>translate(input,index.target(file(id)),
        index.resolver(file(id),index.target(file(id)),()=>undefined,true));
      const ts=render("lib",src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import * as ty from "rustc_middle/ty"');
      expect(ts).toContain("v1 == ty.Covariant && v2 == ty.Contravariant");
      const outputs=new Map([[file("lib"),ts],[file("alias"),render("alias",alias)],[file("full"),render("full",full)]]);
      for (const [f,code] of outputs) await Bun.write(index.target(f),code);
      await index.writePaths(outputs);
      const probe=join(dest,"consumer/src/probe.ts");
      await Bun.write(probe,ts+`
        import { flip } from "./alias";
        import { bottom } from "./full";
        const all=[ty.Covariant,ty.Invariant,ty.Contravariant,ty.Bivariant];
        console.log(all.flatMap(a=>all.map(b=>glb(a,b))).join(""),all.map(flip).join(""),bottom());
      `);
      const result=Bun.spawnSync([process.execPath,probe]);
      expect(result.stderr.toString()).toBe("");
      expect(result.stdout.toString().trim()).toBe("0110111111220123 2103 1");
      for (const bad of [src.replace("ty::Invariant","ty::Hidden"),src.replace("ty::Invariant","ty::Different"),
        src.replace("ty::Invariant","ty::Unknown"),src.replace("(ty::Bivariant, x)","(ty::Bivariant, y)"),
        src.replace("(ty::Covariant, ty::Covariant) => ty::Covariant,",""),
        src.replace("(ty::Covariant, ty::Covariant)","(ty::Invariant, ty::Invariant)")])
        expect(()=>render("lib",bad)).toThrow();
    }
  });
});

test("InferTy preserves six index and u32 constructors across glob reexports and aliases",async()=>{
  const root=join(process.cwd(),"compiler"),ty=join(root,"rustc_middle/src/ty");
  const raw=readFileSync(join(root,"rustc_type_ir/src/ty_kind.rs"),"utf8");
  const declaration=raw.match(/pub enum InferTy \{[^]+?\n\}/)![0];
  const data=join(ty,"typetree.rs"),named=join(ty,"sty.rs"),direct=join(ty,"cast.rs");
  const moduleUse=`use crate::ty;
    pub fn ty_var(n: ty::TyVid) -> ty::InferTy { ty::TyVar(n) }
    pub fn int_var(n: ty::IntVid) -> ty::InferTy { ty::IntVar(n) }
    pub fn float_var(n: ty::FloatVid) -> ty::InferTy { ty::FloatVar(n) }
    pub fn fresh(n: u32) -> ty::InferTy { ty::FreshTy(n) }`;
  const aliasUse=`use rustc_type_ir::{InferTy as State, FreshIntTy as Fresh};
    pub fn fresh(n: u32) -> State { Fresh(n) }`;
  const full=`pub fn fresh(n: u32) -> rustc_type_ir::InferTy { rustc_type_ir::FreshFloatTy(n) }`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch));
      const outputs=new Map<string,string>();
      for (const [file,src] of [[data,moduleUse],[named,aliasUse],[direct,full]]) {
        const ts=translate(src,m.target(file),m.resolver(file,m.target(file),()=>undefined,true));
        outputs.set(file,ts);
        await Bun.write(m.target(file),ts);
      }
      expect(outputs.get(data)).toContain("return ty.IntVar(n);");
      expect(outputs.get(named)).toContain("const Fresh = State.FreshIntTy;");
      expect(outputs.get(direct)).toContain("return rustc_type_ir.FreshFloatTy(n);");
      await m.writePaths(outputs);
      const paths=JSON.parse(readFileSync(join(dest,"tsconfig.json"),"utf8")).compilerOptions.paths;
      const provider=join(dest,paths["enum:rustc_type_ir::ty_kind::InferTy"][0]);
      expect(similarity(declaration,readFileSync(provider,"utf8"))).toBeGreaterThanOrEqual(.6);
      const probe=join(dest,"probe.ts");
      await Bun.write(probe,`import * as ty from "crate/rustc_middle/ty";
        import { InferTy } from "rustc_type_ir";
        import { ty_var, int_var, float_var, fresh } from "./rustc_middle/src/ty/typetree";
        import { fresh as integer } from "./rustc_middle/src/ty/sty";
        import { fresh as float } from "./rustc_middle/src/ty/cast";
        console.log(ty.InferTy === InferTy, ty.IntVar === InferTy.IntVar);
        console.log(JSON.stringify([ty_var(7),int_var(7),float_var(7),fresh(7),integer(7),float(7)]));`);
      const run=Bun.spawnSync([process.execPath,probe]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe('true true\n[{"v0":7},{"v1":7},{"v2":7},{"v3":7},{"v4":7},{"v5":7}]');
    }
  });
});

test("TyKind imports keep generic fields, fixed tuple arities and nested InferTy identity",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/ty/typetree.rs");
  const raw=readFileSync(join(root,"rustc_type_ir/src/ty_kind.rs"),"utf8");
  const declaration=raw.match(/pub enum TyKind<I: Interner> \{[^]+?\n\}/)![0];
  const names=Array.from(declaration.matchAll(/^    (\w+)(?:\(.*\))?,/gm),m=>m[1]);
  expect(names).toHaveLength(30);
  const explicit=["Alias","Placeholder"];
  const src="use crate::ty::{"+names.filter(n=>!explicit.includes(n)).join(", ")+", IntVar};\n"+
    "use rustc_type_ir::TyKind::{"+explicit.join(", ")+"};";
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch));
      const r=m.resolver(file,m.target(file),()=>undefined,true);
      const ts=translate(src,m.target(file),r);
      expect(ts).toContain("const Slice = TyKind.Slice;");
      expect(ts).toContain("const IntVar = InferTy.IntVar;");
      await Bun.write(m.target(file),ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=JSON.parse(readFileSync(join(dest,"tsconfig.json"),"utf8")).compilerOptions.paths;
      const code=readFileSync(join(dest,paths["enum:rustc_type_ir::ty_kind::TyKind"][0]),"utf8");
      expect(similarity(declaration,code)).toBeGreaterThanOrEqual(.6);
      expect(code).toContain('Slice: [I["Ty"]]');
      expect(code).toContain('FnDef: [I["FunctionId"], ty.Binder<I, I["GenericArgs"]>]');
      expect(code).toContain('Ref: [ty.Region<I>, I["Ty"], ty.Mutability]');
      const probe=join(dest,"probe.ts");
      await Bun.write(probe,ts+`
        const constructors={${names.join(", ")}};
        const arities=[0,0,1,1,1,2,1,0,2,2,1,2,3,2,2,1,2,2,2,2,2,0,1,3,2,1,2,1,1,1];
        for (const [i,fn] of Object.values(constructors).entries()) {
          const n=arities[i];
          if (!n) { if(fn!==i) throw globalThis.Error("unit "+i); continue; }
          const args=globalThis.Array.from({length:n},(_,j)=>i*10+j);
          if (fn.length!==n || JSON.stringify(fn(...args))!==JSON.stringify({["v"+i]:n===1?args[0]:args}))
            throw globalThis.Error("payload "+i);
        }
        console.log(Slice("中文👩🏽‍💻").v10,Infer(IntVar(42)).v28.v1);
      `);
      const run=Bun.spawnSync([process.execPath,probe]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("中文👩🏽‍💻 42");
    }
  });
});

test("generic enum imports verify associated types and nested argument arities at the definition",async()=>{
  const cases=[
    "T::Missing", "T::Private", "Wrapper<T, T::Item>", "Wrapper", "T::Item<u32>",
    "T::Item = 2", "T::Item, Missing", "T::Item, T::Other", "T::Item, other::Hidden",
  ];
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`
      pub trait Context: Copy {
        type Item;
        fn unrelated() { type Private = (); }
        type Other<'a>;
      }
      pub struct Wrapper<T>(T);
      mod other { struct Hidden; }
      ${cases.map((field,i)=>"pub enum Bad"+i+"<T: Context> { Good(T::Item), Bad("+field+") }").join("\n")}
    `,
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::Wrapper;",
  },async(root,out)=>{
    const m=moduleIndex(root,out),file=join(root,"client/src/lib.rs");
    for (const [i] of cases.entries())
      expect(()=>translate("use renamed::Bad"+i+"::Good;",m.target(file),
        m.resolver(file,m.target(file),()=>undefined,true))).toThrow();
  });
});

test("constructor paths survive explicit aliases and braced structs in the type namespace",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`
      pub enum Choice { Present, Missing }
      pub use Choice::*;
      pub type Present = u32;
      pub struct Missing { pub field: u32 }
      pub mod api { pub use crate::*; }
    `,
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::api;",
  },async(root,out)=>{
    const m=moduleIndex(root,out),file=join(root,"client/src/lib.rs"),target=m.target(file);
    const src=`use renamed::api;
      pub fn first() -> api::Choice { api::Present }
      pub fn second() -> api::Choice { api::Missing }`;
    const ts=translate(src,target,m.resolver(file,target,()=>undefined,true));
    expect(m.resolvePath(file,["api","Present"])?.kind).toBe("type");
    expect(m.resolvePath(file,["api","Missing"])?.kind).toBe("struct");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect([api.first(),api.second()]).toEqual([0,1]);
  });
});

test("same-name type declarations do not grant visibility or resolve ambiguous variant globs",async()=>{
  for (const [uses,why] of [["use First::*;","不可見"],["pub use First::*; pub use Second::*;","值名稱衝突"]]) {
    await fixture({
      "library/Cargo.toml":library,
      "library/src/lib.rs":`pub enum First { Shared, Left } pub enum Second { Shared, Right }
        pub type Shared = usize; ${uses}`,
      "client/Cargo.toml":client,
      "client/src/lib.rs":"use renamed as api;",
    },async(root,out)=>{
      const m=moduleIndex(root,out),file=join(root,"client/src/lib.rs"),target=m.target(file);
      expect(()=>translate("use renamed as api; pub fn first() -> api::First { api::Shared }",target,
        m.resolver(file,target,()=>undefined,true))).toThrow(why);
    });
  }
});

test("all TyKind constructors resolve through the original ty module in value position",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/ty/typetree.rs");
  const raw=readFileSync(join(root,"rustc_type_ir/src/ty_kind.rs"),"utf8");
  const declaration=raw.match(/pub enum TyKind<I: Interner> \{[^]+?\n\}/)![0];
  const names=Array.from(declaration.matchAll(/^    (\w+)(?:\(.*\))?,/gm),m=>m[1]);
  await fixture({},async(_,out)=>{
    const m=moduleIndex(root,out),target=m.target(file),r=m.resolver(file,target,()=>undefined,true);
    for (const name of names) {
      const value=r.qualified!(["ty",name],[],false,[]);
      expect(value?.name).toBe("ty."+name);
      expect(value?.generic).toBe(true);
    }
    const ts=translate("use crate::ty;",target,r);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const probe=join(out,"probe.ts");
    await Bun.write(probe,ts+`
      import { TyKind } from "enum:rustc_type_ir::ty_kind::TyKind";
      console.log(Object.keys(TyKind).length,Object.keys(TyKind).every(k=>ty[k]===TyKind[k]));
    `);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("30 true");
  });
});

test("TyKind alias binds the Interner slots for module and renamed imports",async()=>{
  const root=join(process.cwd(),"compiler"),dir="rustc_middle/src/ty";
  const alias=readFileSync(join(root,dir,"sty.rs"),"utf8").match(/^pub type TyKind.*$/m)![0];
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch));
      const outputs=new Map<string,string>();
      for (const [name,src] of [
        ["typetree.rs",`use crate::ty;
          pub fn slice(value: ty::Ty<'_>) -> ty::TyKind<'_> { ty::Slice(value) }
          pub fn integer(id: ty::IntVid) -> ty::TyKind<'static> { ty::Infer(ty::IntVar(id)) }`],
        ["cast.rs",`use crate::ty::{TyKind as Kind, Ty, Slice};
          pub fn renamed(value: Ty<'_>) -> Kind<'_> { Slice(value) }`],
      ]) {
        const file=join(root,dir,name),target=m.target(file);
        const ts=translate(src,target,m.resolver(file,target,()=>undefined,true));
        await Bun.write(target,ts);
        outputs.set(file,ts);
      }
      await m.writePaths(outputs);
      const decl=readFileSync(join(dest,dir,"sty.TyKind.applied.d.ts"),"utf8");
      expect(decl.match(/readonly /g)).toHaveLength(13);
      expect(decl).toContain('readonly Ty: import("type:rustc_middle::ty::Ty").Ty<$tcx>;');
      expect(decl).toContain('readonly Tys: import("type:rustc_middle::ty::list::List").List<import("type:rustc_middle::ty::Ty").Ty<$tcx>>;');
      expect(similarity(alias,decl.match(/^export type TyKind.*$/m)![0])).toBeGreaterThanOrEqual(.6);
      const probe=join(dest,"probe.ts");
      await Bun.write(probe,`import {slice,integer} from "./rustc_middle/src/ty/typetree";
        import {renamed} from "./rustc_middle/src/ty/cast";
        const value={};
        console.log(slice(value).v10===value,renamed(value).v10===value,integer(42).v28.v1);`);
      const run=Bun.spawnSync([process.execPath,probe]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe("true true 42");
    }
  });
}, 20000);

test("applied enum aliases qualify values without adding a module to Rust use resolution",async()=>{
  const root=join(process.cwd(),"compiler");
  const external=join(root,"rustc_public/src/unstable/convert/internal.rs");
  const original=readFileSync(external,"utf8");
  const named=join(root,"rustc_middle/src/ty/generics.rs");
  await fixture({},async(_,out)=>{
    const m=moduleIndex(root,out),outputs=new Map<string,string>();
    const render=(file:string,src:string)=>{
      const target=m.target(file);
      return translate(src,target,m.resolver(file,target,()=>undefined,true));
    };
    const source=`use rustc_middle::ty::{self as rustc_ty};
      pub fn boolean() -> rustc_ty::TyKind<'static> { rustc_ty::TyKind::Bool }
      pub fn slice(value: rustc_ty::Ty<'_>) -> rustc_ty::TyKind<'_> { rustc_ty::TyKind::Slice(value) }`;
    const ts=render(external,source);
    const resolver=m.resolver(external,m.target(external),()=>undefined,true);
    const paths=new Set(original.match(/rustc_ty::TyKind::\w+/g));
    expect(paths.size).toBeGreaterThan(20);
    for (const path of paths) {
      const ref=resolver.qualified!(path.split("::"),[],false,[]);
      expect(ref?.name).toBe(path.replaceAll("::","."));
      expect(similarity(path,ref!.name)).toBeGreaterThanOrEqual(.6);
    }
    for (const variant of ["Bool","Slice"]) {
      const path="rustc_ty::TyKind::"+variant;
      expect(original).toContain(path);
      const translated=path.replaceAll("::",".");
      expect(ts).toContain(translated);
    }
    outputs.set(external,ts);
    outputs.set(named,render(named,`use crate::ty::{TyKind as Kind, Ty};
      pub fn renamed(value: Ty<'_>) -> Kind<'_> { Kind::Slice(value) }`));
    for (const [file,body] of outputs) await Bun.write(m.target(file),body);
    await m.writePaths(outputs);
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import {boolean,slice} from "./rustc_public/src/unstable/convert/internal";
      import {renamed} from "./rustc_middle/src/ty/generics";
      import {TyKind} from "enum:rustc_type_ir::ty_kind::TyKind";
      import * as ty from "rustc_middle/ty";
      const value={};
      console.log(ty.TyKind===TyKind,boolean()===TyKind.Bool,slice(value).v10===value,renamed(value).v10===value);`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("true true true true");
    expect(m.resolvePath(named,["crate","ty","TyKind","Slice"])).toBeUndefined();
    expect(()=>render(named,"use crate::ty::TyKind as Kind; pub fn bad() -> Kind<'static> { Kind::Missing }")).toThrow("無法解析列舉別名變體");
  });
}, 20000);

test("LLVM backend reuses the qualified OptLevel enum for self and module block globs",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_llvm/src/back/write.rs");
  const source=readFileSync(file,"utf8");
  const functions=source.match(/^fn to_(?:llvm|pass_builder)_opt_level[^]+?^}/gm)!;
  expect(functions).toHaveLength(2);
  const input="use rustc_session::config;\nuse crate::llvm;\n"+functions.join("\n");
  await fixture({},async(_,out)=>{
    const m=moduleIndex(root,out),target=m.target(file);
    const render=(src:string)=>translate(src,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(input);
    expect(ts.match(/const O = config\.OptLevel;/g)).toHaveLength(2);
    expect(ts).not.toContain("$use");
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(.6);
    for (const fn of functions) {
      const single=render(input.slice(0,input.indexOf("fn "))+fn);
      expect(similarity(fn,single.slice(single.indexOf("function ")))).toBeGreaterThanOrEqual(.6);
    }
    const code=ts+"\nexport { to_llvm_opt_level, to_pass_builder_opt_level };";
    await Bun.write(target,code);
    await m.writePaths(new Map([[file,code]]));
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import {to_llvm_opt_level,to_pass_builder_opt_level} from "./rustc_codegen_llvm/src/back/write";
      import {OptLevel} from "rustc_session/config";
      for (const key of ["No","Less","More","Aggressive","Size","SizeMin"]) {
        const cfg=OptLevel[key];
        console.log(to_llvm_opt_level(cfg),to_pass_builder_opt_level(cfg));
      }`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("0 0\n1 1\n2 2\n3 3\n2 4\n2 5");
    expect(render(input.replaceAll("cfg","O"))).toContain("const $O = config.OptLevel;");
    expect(()=>render(input.replace("self::config::OptLevel::*","llvm::CodeGenOptLevel::*"))).toThrow();
  });
}, 20000);

test("MIR operator globs retain exhaustive boolean groups and validate the imported enum",async()=>{
  const root=join(process.cwd(),"compiler");
  await fixture({},async(_,out)=>{
    const m=moduleIndex(root,out),outputs=new Map<string,string>();
    for (const [path,pattern] of [
      ["rustc_const_eval/src/util/mod.rs",/^pub fn binop_\w+_homogeneous[^]+?^}/gm],
      ["rustc_ty_utils/src/consts.rs",/^fn check_\w+op\b[^]+?^}/gm],
    ] as const) {
      const file=join(root,path),target=m.target(file);
      const parts=readFileSync(file,"utf8").match(pattern)!;
      expect(parts).toHaveLength(2);
      const input="use rustc_middle::mir;\n"+parts.join("\n");
      const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=render(input);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(.6);
      const items=ts.match(/^(?:export )?const \w+: [^]+?^}\);/gm)!;
      expect(items).toHaveLength(2);
      for (const [i,fn] of parts.entries()) expect(similarity(fn,items[i])).toBeGreaterThanOrEqual(.6);
      if (input.includes("check_unop")) {
        expect(()=>render(input.replace("Not | Neg","Not | Not | Neg"))).toThrow("重複");
        expect(()=>render(input.replace("Not | Neg","Not"))).toThrow("缺少變體");
        expect(()=>render(input.replace("use mir::UnOp::*","use mir::BinOp::*"))).toThrow();
      }
      const code=ts+(input.includes("check_unop") ? "\nexport {check_binop,check_unop};" : "");
      await Bun.write(target,code);
      outputs.set(file,code);
    }
    await m.writePaths(outputs);
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import {check_binop,check_unop} from "./rustc_ty_utils/src/consts";
      import {binop_left_homogeneous,binop_right_homogeneous} from "./rustc_const_eval/src/util/mod";
      import * as mir from "rustc_middle/mir/syntax";
      for (const [key,op] of Object.entries(mir.BinOp)) if (typeof op==="number")
        console.log(key,binop_left_homogeneous(op),binop_right_homogeneous(op),check_binop(op));
      for (const [key,op] of Object.entries(mir.UnOp)) if (typeof op==="number") console.log(key,check_unop(op));`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    const rows=run.stdout.toString().trim().split("\n");
    expect(rows).toHaveLength(29);
    for (const row of rows) {
      const [name,...answers]=row.split(" ");
      if (["Not","Neg","PtrMetadata"].includes(name)) expect(answers).toEqual(["true"]);
      else expect(answers).toEqual([
        String(!/WithOverflow$|^(Eq|Ne|Lt|Le|Gt|Ge|Cmp)$/.test(name)),
        String(!/^(Offset|Shl|Shr)/.test(name)),String(name!=="Offset"),
      ]);
    }
  });
}, 20000);

const parentSources={
  ...miscSources,
  "../sys/core/src/lib.rs":`
    pub mod marker { pub trait Sized {} pub trait Copy: Clone {} }
    pub mod clone { pub trait Clone { fn clone(&self) -> Self; } }
    pub mod cmp { pub trait Eq {} }
    pub mod fmt { pub trait Debug {} }
    pub mod hash { pub trait Hash {} }
    pub mod prelude { pub mod rust_2024 { pub use crate::marker::{Copy,Sized}; pub use crate::clone::Clone; pub use crate::cmp::Eq; } }
  `,
  "../sys/std/src/lib.rs":`
    pub use core::{fmt,hash,marker};
    pub mod prelude { pub mod rust_2024 { pub use core::prelude::rust_2024::*; } }
  `,
};

test("standard supertraits preserve the upstream receiver and associated type projections",async()=>{
  const root=join(process.cwd(),"compiler");
  await fixture(parentSources,async(_,out)=>{
    const m=moduleIndex(root,out,hostCfg("arm64"),undefined,join(out,"../sys"));
    const outputs=new Map<string,string>();
    for (const [path,name,pre,expected] of [
      ["rustc_mir_dataflow/src/framework/lattice.rs","JoinSemiLattice","","join(this: Self, other: Self): bool;"],
      ["rustc_middle/src/ptrauth/discriminator.rs","FnPtrDiscriminatorSource","use rustc_middle::ty::TyCtxt;","discriminator_input(tcx: TyCtxt<$tcx>): Option<FnPtrTypeDiscriminatorInput<$tcx>>;"],
      ["rustc_middle/src/query/erase.rs","Erasable","","Storage: Copy;"],
      ["rustc_const_eval/src/interpret/machine.rs","MayLeak","","may_leak(): bool;"],
      ["rustc_data_structures/src/obligation_forest/mod.rs","ForestObligation","use std::fmt::Debug; use std::hash;",'as_cache_key(): this["CacheKey"];'],
    ]) {
      const file=join(root,path),target=m.target(file);
      const source=readFileSync(file,"utf8").match(new RegExp("^pub trait "+name+"[^]+?^}","m"))![0];
      const ts=translate(pre+"\n"+source,target,m.resolver(file,target,()=>undefined,true));
      expect(ts).toContain(expected);
      expect(ts).toContain('"traits/std/prelude/rust_2024"');
      expect(similarity(source,ts.slice(ts.indexOf("export ")))).toBeGreaterThanOrEqual(.6);
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
      outputs.set(file,ts);
      await Bun.write(target,ts);
    }
    await m.writePaths(outputs);
    const prelude=readFileSync(join(out,"@deps/sysroot-std/traits/std/prelude/rust_2024.exports.d.ts"),"utf8");
    for (const id of ["Copy","Clone","Sized","Eq"]) expect(prelude).toContain(id);
  });
}, 20000);

test("supertraits respect renamed imports, shadowing, disabled prelude and missing slots",async()=>{
  await fixture({...parentSources,"app/Cargo.toml":manifest,
    "app/src/lib.rs":"pub mod plain; pub mod disabled; pub mod shadow; pub mod hidden;",
    "app/src/plain.rs":"pub trait Plain: Copy { fn test(self) -> bool; }",
    "app/src/disabled.rs":"#![no_implicit_prelude] pub trait Plain: Copy { fn test(self) -> bool; }",
    "app/src/shadow.rs":"pub trait Copy {} pub trait Plain: Copy { fn test(self) -> bool; }",
    "app/src/hidden.rs":"mod m { pub struct Copy; } use m::*; pub trait Plain: Copy { fn test(self) -> bool; }",
  },async(root,out)=>{
    const m=moduleIndex(root,out,hostCfg("arm64"),undefined,join(out,"../sys"));
    const render=(module:string,s="pub trait Plain: Copy { fn test(self) -> bool; }")=>{
      const file=join(root,"app/src/"+module+".rs"),target=m.target(file);
      return translate(s,target,m.resolver(file,target,()=>undefined,true));
    };
    expect(render("plain")).toContain("Plain = Copy &");
    expect(render("plain","use std::marker::Copy as Duplicate; pub trait Plain: Duplicate { fn test(self) -> bool; }"))
      .toContain('import type { Copy as Duplicate } from "traits/std/marker";');
    for (const module of ["disabled","shadow","hidden"]) expect(()=>render(module)).toThrow();
    expect(()=>render("plain","pub trait Plain: Copy { fn test(&self) -> Self::Missing; }")).toThrow("未知的關聯型別");
  });
});

test("qualified standard bounds share a type-only root and keep the defining trait identity",async()=>{
  const source=readFileSync("compiler/rustc_type_ir/src/region_constraint.rs","utf8")
    .match(/^pub trait ConstraintSpan: .*$/m)![0];
  await fixture({...parentSources,"app/Cargo.toml":manifest,
    "app/src/lib.rs":"pub mod plain; pub mod shadow; pub mod disabled; pub mod renamed;",
    "app/src/plain.rs":source,
    "app/src/renamed.rs":"use std as lib; pub trait View: lib::fmt::Debug {}",
    "app/src/shadow.rs":"mod std { pub mod fmt { pub trait Debug {} } } pub trait View: std::fmt::Debug {}",
    "app/src/disabled.rs":"#![no_implicit_prelude] pub trait View: std::fmt::Debug {}",
  },async(root,out)=>{
    const m=moduleIndex(root,out,hostCfg("arm64"),undefined,join(out,"../sys"));
    const outputs=new Map<string,string>();
    const render=(id:string,input?:string)=>{
      const file=join(root,"app/src/"+id+".rs"),target=m.target(file);
      const ts=translate(input??readFileSync(file,"utf8"),target,m.resolver(file,target,()=>undefined,true));
      outputs.set(file,ts);
      return ts;
    };
    const ts=render("plain");
    expect(ts.match(/import type \* as std from "traits\/std";/g)).toHaveLength(1);
    expect(ts).toContain("export type ConstraintSpan = Clone & std.fmt.Debug & Eq & std.hash.Hash;");
    expect(similarity(source,ts.slice(ts.indexOf("export ")))).toBeGreaterThanOrEqual(.6);
    expect(render("renamed")).toContain('import type * as lib from "traits/std";');
    for (const id of ["shadow","disabled"]) expect(()=>render(id,"pub trait View: std::fmt::Debug {}")).toThrow();
    for (const [file,body] of outputs) await Bun.write(m.target(file),body);
    await m.writePaths(outputs);
    const read=(part:string)=>readFileSync(join(out,"@deps/sysroot-std/traits/std"+part+".exports.d.ts"),"utf8");
    expect(read("")).toContain('export type * as fmt from "traits/std/fmt";');
    expect(read("")).toContain('export type * as hash from "traits/std/hash";');
    expect(read("/fmt")).toContain("type:trait:core::fmt::Debug");
    expect(read("/hash")).toContain("type:trait:core::hash::Hash");
  });
});

test("NonConstOp imports a runtime base and uses the upstream enum defaults",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_const_eval/src/check_consts/ops.rs");
  const src=readFileSync(file,"utf8");
  const body=src.slice(src.indexOf("#[derive"),src.indexOf("/// A function call where"));
  const input="use rustc_errors::Diag;\nuse rustc_span::{Span, Symbol};\nuse super::ConstCx;\n"+body;
  await fixture(parentSources,async(_,out)=>{
    const m=moduleIndex(root,out,hostCfg("arm64"),undefined,join(out,"../sys")),target=m.target(file);
    const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(input);
    expect(ts).toContain('import * as std from "traits/std";');
    expect(ts).toContain("export abstract class NonConstOp<$tcx> extends std.fmt.Debug {");
    expect(ts).toContain("abstract build_error(");
    expect(similarity(body,ts.slice(ts.indexOf("export ")))).toBeGreaterThanOrEqual(.6);
    expect(similarity(body.slice(body.indexOf("pub trait")),ts.slice(ts.indexOf("export abstract class")))).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import {NonConstOp,Status,DiagImportance} from "./rustc_const_eval/src/check_consts/ops";
      class Concrete extends NonConstOp { build_error(){throw new Error("unused")} }
      class Specialized extends Concrete { importance(){return DiagImportance.Secondary} }
      const a=new Concrete(),b=new Specialized();
      console.log(a.status_in_item({})===Status.Forbidden,a.importance()===DiagImportance.Primary,
        b.importance()===DiagImportance.Secondary);`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("true true true");
    for (const invalid of ["Status::Unstable","DiagImportance::Primary","Status::Missing"])
      expect(()=>render(input.replace("Status::Forbidden",invalid))).toThrow("無法確認預設方法列舉變體");
  });
},20000);

test("only active standard trait bases require runtime namespace exports",async()=>{
  const plain="pub trait Plain: std::fmt::Debug { fn test(&self) -> bool; }";
  const active="pub enum State { Ready, Waiting } pub trait Active: std::fmt::Debug { fn state(&self) -> State { State::Ready } }";
  await fixture({...parentSources,"app/Cargo.toml":manifest,
    "app/src/lib.rs":"pub mod plain; pub mod active;",
    "app/src/plain.rs":plain,"app/src/active.rs":active,
  },async(root,out)=>{
    async function write(id:string,src:string) {
      const m=moduleIndex(root,out,hostCfg("arm64"),undefined,join(out,"../sys"));
      const f=join(root,"app/src/"+id+".rs"),t=m.target(f);
      const ts=translate(src,t,m.resolver(f,t,()=>undefined,true));
      await Bun.write(t,ts);
      await m.writePaths(new Map([[f,ts]]),true);
      const paths=JSON.parse(readFileSync(join(out,"tsconfig.json"),"utf8")).compilerOptions.paths;
      return ["traits/std","traits/std/fmt"].map(spec=>paths[spec][0].split("/").at(-1));
    }
    expect(await write("plain",plain)).toEqual(["std.exports.d.ts","fmt.exports.d.ts"]);
    expect(await write("active",active)).toEqual(["std.exports.ts","fmt.exports.ts"]);
    expect(await write("plain",plain)).toEqual(["std.exports.ts","fmt.exports.ts"]);
    expect(await write("active",active.replace("{ State::Ready }",";"))).toEqual(["std.exports.d.ts","fmt.exports.d.ts"]);
  });
});

test("JoinSemiLattice reexports validate the original type-only signature through both module levels",async()=>{
  const root=join(process.cwd(),"compiler"),base=join(root,"rustc_mir_dataflow/src");
  const file=join(base,"framework/lattice.rs"),framework=join(base,"framework/mod.rs");
  const lib=join(base,"lib.rs"),consumer=join(root,"rustc_borrowck/src/dataflow.rs");
  const source=readFileSync(file,"utf8").match(/^pub trait JoinSemiLattice[^]+?^}/m)![0];
  await fixture(parentSources,async(_,out)=>{
    const outputs=new Map<string,string>();
    const index=()=>moduleIndex(root,out,hostCfg("arm64"),undefined,join(out,"../sys"));
    let m=index();
    const render=(f:string,s:string)=>translate(s,m.target(f),m.resolver(f,m.target(f),dep=>outputs.get(dep),true));
    const provider=render(file,source);
    const inner="mod lattice; pub use self::lattice::{JoinSemiLattice};";
    const outer="mod framework; pub use self::framework::{JoinSemiLattice};";
    const renamed="pub use rustc_mir_dataflow::{JoinSemiLattice as Lattice};";
    for (const stale of [
      provider.replace("other: Self","other: bool"),
      provider.replace(" = Eq &"," = Copy &"),
      provider.replace("traits/std/prelude/rust_2024","traits/nonexistent"),
    ]) {
      outputs.set(file,stale);
      expect(()=>render(framework,inner)).toThrow("未匯出 trait");
    }
    outputs.set(file,provider);
    await Bun.write(m.target(file),provider);
    await m.writePaths(outputs);
    const route=async()=> (await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths["rustc_mir_dataflow::JoinSemiLattice"];
    expect(await route()).toEqual(["./rustc_mir_dataflow/src/framework/lattice.ts"]);
    m=index();
    for (const [f,s] of [[framework,inner],[lib,outer],[consumer,renamed]]) {
      const ts=render(f,s);
      expect(ts).toContain("export { type JoinSemiLattice");
      expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
      outputs.set(f,ts);
      await Bun.write(m.target(f),ts);
    }
    expect(outputs.get(consumer)).toContain("JoinSemiLattice as Lattice");
    await m.writePaths(new Map([...outputs].filter(([f])=>f!==file)),true);
    expect(await route()).toEqual(["./rustc_mir_dataflow/src/lib.ts"]);
  });
},20000);

test("crate-relative record fields keep same-named query and hook providers distinct",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/util/mod.rs");
  const src=readFileSync(file,"utf8"),child=join(root,"rustc_middle/src/util/bug.rs");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const outputs=new Map([[child,"export function provide() {}"]]);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,p=>outputs.get(p),true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("public queries: crate.queries.Providers;");
      expect(ts).toContain("public hooks: crate.hooks.Providers;");
      const js=new Bun.Transpiler({loader:"ts",trimUnusedImports:true}).transformSync(ts);
      expect(new Bun.Transpiler({loader:"js"}).scan(js).imports.map(i=>i.path)).toEqual(["./bug"]);
      outputs.set(file,ts);
      await m.writePaths(outputs,true);
      const types=readFileSync(join(dest,"rustc_middle/src/util/@mod.d.ts"),"utf8");
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      for (const mod of ["queries","hooks"]) {
        const key="crate-types/rustc_middle/"+mod;
        expect(types).toContain('export type * as '+mod+' from "'+key+'";');
        expect(readFileSync(join(dest,paths[key][0]),"utf8")).toContain('"type:rustc_middle::'+mod+'::Providers"');
      }
      expect(()=>run(src.replace("hooks::Providers","hooks::Missing"))).toThrow();
      expect(()=>run(src.replace("hooks::Providers","hooks::Providers<bool>"))).toThrow("型別參數");
      outputs.delete(child);
      expect(()=>run(src)).toThrow("依賴未翻譯");
    }
  });
},30000);

test("query provider updates resolve the expanded table, key, context, and diagnostic receiver",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/util/bug.rs");
  const src=readFileSync(file,"utf8"),parent=join(root,"rustc_middle/src/util/mod.rs");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("providers.trigger_delayed_bug = trigger_delayed_bug;");
      expect(ts).toContain("tcx.dcx().span_delayed_bug(");
      expect(run(src.replaceAll("TyCtxt","Context").replace("::Context;","::TyCtxt as Context;"))).toContain("tcx: Context");
      expect(run(src.replace("delayed bug triggered","延遲錯誤 🧑🏽‍💻"))).toContain("延遲錯誤 🧑🏽‍💻");
      expect(()=>run(src.replaceAll("trigger_delayed_bug","unknown_provider"))).toThrow("查詢欄位");
      expect(()=>run(src.replaceAll("trigger_delayed_bug","def_span"))).toThrow("查詢提供者簽名");
      expect(()=>run(src.replace("::DefId","::LocalDefId"))).toThrow();
      expect(()=>run(src.replace("tcx.def_span","tcx.unknown_query"))).toThrow("查詢參數");
      expect(()=>run(src.replace("tcx.dcx()","tcx.missing()"))).toThrow("上下文方法");
      expect(()=>run(src.replace("span_delayed_bug","missing_sink"))).toThrow("診斷方法");
      expect(()=>run(src.replace("..*providers","..*other"))).toThrow();
      expect(()=>run(src.replaceAll("query::Providers","query::ExternProviders"))).toThrow();
      await translateFile(file,undefined,{source:root,dest},arch);
      await translateFile(parent,undefined,{source:root,dest},arch);
      expect(readFileSync(target,"utf8")).toBe("// Generated by rc2ts.\n"+ts);
      const view=readFileSync(join(dest,"rustc_middle/src/util/@bug.d.ts"),"utf8");
      expect(view).toContain('import("type:rustc_span::def_id::DefId").DefId');
      expect(view).toContain('import("type:rustc_middle::queries::Providers").Providers');
      const {bug}=await import(m.target(parent));
      const key={},span={},other=()=>42;
      const table={other,trigger_delayed_bug:()=>{throw Error("missing provider")}};
      bug.provide(table);
      expect(table.other).toBe(other);
      const events:unknown[]=[];
      const tcx={
        dcx(){events.push("dcx");return {span_delayed_bug(s:unknown,msg:string){events.push(s,msg)}}},
        def_span(k:unknown){events.push(k);return span},
      };
      bug.trigger_delayed_bug(tcx,key);
      expect(table.trigger_delayed_bug).toBe(bug.trigger_delayed_bug);
      expect(events).toEqual(["dcx",key,span,"delayed bug triggered by #[rustc_delayed_bug_from_inside_query]"]);
    }
  });
},30000);

test("span symbol namespaces resolve macro literals, aliases, and deferred environment values",async()=>{
  const file=join(process.cwd(),"compiler/rustc_ast/src/entry.rs"),src=readFileSync(file,"utf8");
  await fixture({"empty.rs":""},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const index=(env?:Map<string,string>)=>moduleIndex("compiler",out,hostCfg(arch),undefined,undefined,[],undefined,undefined,env);
      const m=index();
      const run=(s:string,n=m)=>translate(s,n.target(file),n.resolver(file,n.target(file),()=>undefined,true));
      expect(run(src)).toBe(translate(src));
      const renamed=src.replace("Symbol, sym","Symbol, sym as renamed").replace("sym::main","renamed::proc_dash_macro");
      expect(similarity(renamed,run(renamed))).toBeGreaterThanOrEqual(0.6);
      expect(run(renamed)).toContain('const renamed = { proc_dash_macro: "proc-macro" } as const;');
      const key="use rustc_span::{Symbol as Id, kw as keys}; pub const MATCH: Id = keys::Match;";
      expect(run(key)).toContain('const keys = { Match: "match" } as const;');
      const expanded=index(new Map([["CFG_RELEASE","測試🦀"]]));
      for (const id of ["C","f","d","macro_rules"]) {
        const input=renamed.replace("proc_dash_macro",id);
        for (const index of [m,expanded]) {
          const ts=run(input,index);
          expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
          expect(ts).toContain('const renamed = { '+id+': "'+id+'" } as const;');
        }
      }
      expect(()=>run(src.replace("sym::main","sym::Z"))).toThrow("符號常數");
      expect(()=>run(key.replace(": Id =",": bool ="))).toThrow("符號型別不符");
      expect(()=>run(src.replace("sym::main","sym::missing_name"))).toThrow("符號常數");
      const release=src.replace("sym::main","sym::env_CFG_RELEASE");
      expect(()=>run(release)).toThrow("符號常數");
      expect(run(release,index(new Map([["CFG_RELEASE","測試🦀"]])))).toContain('env_CFG_RELEASE: "測試🦀"');
    }
  });
},30000);

test("allocator symbols feed nested frozen static records and backend import groups",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_ast/src/expand/allocator.rs");
  const src=readFileSync(file,"utf8");
  await fixture({"../syn.rs":`#[macro_export] macro_rules! decl_derive {
    ([$name:ident $($extra:tt)*] => $inner:path) => {
      #[proc_macro_derive($name $($extra)*)] pub fn $name() {}
    };
  }`},async(_,out)=>{
    const macros=new Map([["synstructure",{file:join(out,"../syn.rs")}]]);
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch),macros),target=m.target(file);
      const outputs=new Map<string,string>();
      const render=(f:string,s:string)=>translate(s,m.target(f),m.resolver(f,m.target(f),p=>outputs.get(p),true));
      const run=(s:string)=>render(file,s);
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(run(src.replaceAll("sym::","names::").replace("Symbol, sym","Symbol, sym as names")))
        .toContain("name: names.alloc_zeroed");
      expect(()=>run(src.replace("sym::alloc,","sym::bad_member,"))).toThrow("符號常數");
      expect(()=>run(src.replace('name: "ptr",','name: "ptr", name: "ptr",'))).toThrow("靜態欄位");
      expect(()=>run(src.replace('name: "ptr",',''))).toThrow("缺少靜態欄位");
      expect(()=>run(src.replace("AllocatorTy::Layout","AllocatorTy::Bad"))).toThrow("靜態列舉");
      expect(()=>run(src.replace("Some(SpecialAllocatorMethod::Alloc)","Some(AllocatorTy::Unit)"))).toThrow();
      expect(()=>run(src.replace("{base}","{unknown}"))).toThrow("格式化參數");
      expect(()=>run(src.replace("{base}","{base:?}"))).toThrow("格式化欄位");
      expect(()=>run(src.replace("pub static","pub static mut"))).toThrow();
      outputs.set(file,ts);
      await Bun.write(target,ts);
      const consumer=join(root,"rustc_attr_ir/src/diagnostic_items.rs");
      const rs=readFileSync(consumer,"utf8"),types=render(consumer,rs);
      expect(similarity(rs,types)).toBeGreaterThanOrEqual(0.6);
      expect(types).toContain('import type { Symbol } from "rustc_span::{Symbol}"');
      outputs.set(consumer,types);
      await Bun.write(m.target(consumer),types);
      for (const backend of ["llvm","gcc"]) {
        const f=join(root,"rustc_codegen_"+backend+"/src/allocator.rs");
        const group=readFileSync(f,"utf8").match(/use rustc_ast::expand::allocator::\{[^}]+\};/)![0];
        const imports=render(f,group);
        expect(imports).toContain("type AllocatorMethod, AllocatorTy, NO_ALLOC_SHIM_IS_UNSTABLE");
        expect(imports).toContain('from "rustc_ast::expand::allocator"');
        outputs.set(f,imports);
      }
      await m.writePaths(outputs,true);
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["rustc_ast::expand::allocator"]).toEqual(["./rustc_ast/src/expand/allocator.ts"]);
      const span=readFileSync(join(dest,paths["rustc_span::{Symbol}"][0]),"utf8");
      expect(span).toContain("export type Symbol = string;");
      expect(span).toContain("export type ByteSymbol = { readonly [$rustType]");
      const api=await import(target);
      expect(api.global_fn_name("配置🦀")).toBe("__rust_配置🦀");
      expect(api.default_fn_name("🧑🏽‍💻")).toBe("__rdl_🧑🏽‍💻");
      expect(api.ALLOC_ERROR_HANDLER).toBe("alloc_error_handler");
      expect(api.NO_ALLOC_SHIM_IS_UNSTABLE).toBe("__rust_no_alloc_shim_is_unstable_v2");
      const methods=api.ALLOCATOR_METHODS;
      expect(Object.isFrozen(methods)).toBe(true);
      expect(methods.map((v:any)=>[v.name,v.special,v.output,v.inputs.map((i:any)=>[i.name,i.ty])])).toEqual([
        ["alloc",0,3,[["layout",0]]],["dealloc",2,4,[["ptr",2],["layout",0]]],
        ["realloc",3,3,[["ptr",2],["layout",0],["new_size",5]]],["alloc_zeroed",1,3,[["layout",0]]],
      ]);
      for (const method of methods) {
        expect(Object.isFrozen(method)).toBe(true);
        expect(Object.isFrozen(method.inputs)).toBe(true);
        for (const input of method.inputs) expect(Object.isFrozen(input)).toBe(true);
      }
    }
  });
},30000);

test("autodiff record impls share constructor and type imports across grouped enum paths",async()=>{
  const file=join(process.cwd(),"compiler/rustc_attr_ir/src/data_structures.rs");
  const raw=readFileSync(file,"utf8");
  const imports=raw.match(/^use rustc_ast::expand::.*;/gm)!;
  const derives=raw.match(/use rustc_macros::\{[^}]+\};/)![0].replace(/\w+_NoContext, /g,"");
  const input=[...imports,derives,"use thin_vec::ThinVec;",raw.slice(
    raw.lastIndexOf("#[derive(Clone",raw.indexOf("pub struct RustcAutodiff {")),
    raw.indexOf("impl fmt::Display for AutoDiffItem"))].join("\n");
  await fixture({
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod fmt { pub struct Formatter; pub type Result = (); pub trait Debug {} pub trait Display {} }",
    "../syn.rs":`#[macro_export] macro_rules! decl_derive {
      ([$name:ident $($extra:tt)*] => $inner:path) => {
        #[proc_macro_derive($name $($extra)*)] pub fn $name() {}
      };
    }`,
    "../thin/Cargo.toml":manifest.replace("demo","thin-vec")+'\nversion="0.2.21"',
    "../thin/src/lib.rs":"pub struct ThinVec<T> { data: T } impl<T> ThinVec<T> { pub const fn new() -> ThinVec<T> { todo!() } }",
  },async(_,out)=>{
    const macros=new Map([["synstructure",{file:join(out,"../syn.rs")}]]);
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex("compiler",dest,hostCfg(arch),macros,join(out,"../sys"),[join(out,"../thin")]);
      const target=m.target(file);
      const tree=join(process.cwd(),"compiler/rustc_ast/src/expand/typetree.rs");
      const provider=translate(readFileSync(tree,"utf8"),m.target(tree),m.resolver(tree,m.target(tree),()=>undefined,true));
      await Bun.write(m.target(tree),provider);
      const run=(rs:string)=>translate(rs,target,m.resolver(file,target,p=>p===tree ? provider : undefined,true));
      const ts=run(input);
      expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import { DiffActivity, DiffMode } from "rustc_ast/expand/autodiff_attrs"');
      expect(ts).toContain("public ret_activity!: DiffActivity;");
      expect(ts).toContain("public input_activity!: ThinVec<DiffActivity>;");
      await Bun.write(target,ts);
      const outputs=new Map([[file,ts],[tree,provider]]);
      for (const direct of [true,false]) {
        const consumer=join(process.cwd(),"compiler/rustc_attr_ir/src",direct ? "lang_items.rs" : "diagnostic.rs");
        const owner=direct ? "crate::data_structures::RustcAutodiff" : "RustcAutodiff";
        const source=(direct ? "" : "use crate::data_structures::RustcAutodiff;\n")+
          ["source","error"].map(id=>"pub fn autodiff_"+id+"() -> "+owner+" { "+owner+"::"+id+"() }").join("\n");
        const path=m.target(consumer);
        const emit=(provider:string)=>translate(source,path,m.resolver(consumer,path,
          dep=>dep===file ? provider : outputs.get(dep),true));
        const code=emit(ts);
        expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
        expect(()=>emit(ts.replace("public static source()","public source()"))).toThrow("缺少靜態方法");
        expect(()=>emit(ts.replace("public static source()","private static source()"))).toThrow("缺少靜態方法");
        await Bun.write(path,code);
        outputs.set(consumer,code);
      }
      await m.writePaths(outputs,true);
      const config=await Bun.file(join(dest,"tsconfig.json")).json();
      const paths=config.compilerOptions.paths;
      const group=join(dest,paths["rustc_ast/expand/autodiff_attrs"][0]);
      expect(readFileSync(group,"utf8")).toContain("export type DiffActivity =");
      const {RustcAutodiff}=await import(target);
      for (const consumer of ["lang_items","diagnostic"]) {
        const api=await import(join(dest,"rustc_attr_ir/src/"+consumer+".ts"));
        expect(api.autodiff_source().is_source()).toBe(true);
        expect(api.autodiff_error().is_active()).toBe(false);
      }
      const {DiffMode,DiffActivity}=await import(group);
      const {TypeTree}=await import(m.target(tree));
      const s=RustcAutodiff.source(),e=RustcAutodiff.error();
      expect([e.is_active(),s.is_source(),s.apply_autodiff(),e.has_ret_activity()]).toEqual([false,true,false,false]);
      s.mode=DiffMode.Forward;
      s.input_activity.push(DiffActivity.FakeActivitySize(0),DiffActivity.FakeActivitySize(null));
      expect(s.input_activity).toEqual([{v10:0},{v10:null}]);
      expect(e.input_activity).toEqual([]);
      expect(s.apply_autodiff()).toBe(true);
      for (const [key,value] of Object.entries(DiffActivity)) {
        if (typeof value!=="number") continue;
        s.ret_activity=value;
        expect(s.has_primal_ret()).toBe(key==="Active" || key==="Dual");
        expect(s.has_active_only_ret()).toBe(key==="ActiveOnly");
        expect(s.has_ret_activity()).toBe(key!=="None");
      }
      const inputs=[TypeTree.new()],output=TypeTree.all_ints();
      const item=s.into_item("中文","🦀",inputs,output);
      expect(item).toEqual({source:"中文",target:"🦀",inputs,output,attrs:s});
      expect(item.attrs).toBe(s);
      expect(item.output).toBe(output);
      const incremental=moduleIndex("compiler",dest,hostCfg(arch),macros,join(out,"../sys"),[join(out,"../thin")]);
      await incremental.writePaths(new Map(),true);
      expect(readFileSync(group,"utf8")).toContain("export type DiffActivity =");
      const renamed=input.replaceAll("DiffActivity","Activity").replace("{Activity,","{DiffActivity as Activity,")
        .replaceAll("ThinVec","List").replace("thin_vec::List","thin_vec::ThinVec as List");
      expect(run(renamed)).toContain("public input_activity!: List<Activity>;");
      expect(()=>run(input.replace("use thin_vec::ThinVec;","use rustc_span::Symbol as ThinVec;"))).toThrow("空向量");
      expect(()=>run(input.replace("DiffActivity::Dual","DiffActivity::FakeActivitySize"))).toThrow("單元變體");
      expect(()=>run(input.replace("DiffMode::Error","DiffActivity::None"))).toThrow("單元變體");
      expect(()=>run(input.replace("width: 0,",""))).toThrow("缺少建構欄位");
      expect(()=>run(input.replace("attrs: self","bad: self"))).toThrow("轉換欄位");
    }
  });
},30000);

test("no_std resolves SSA associated type bounds in the inherited core prelude",async()=>{
  const raw=readFileSync("compiler/rustc_codegen_ssa/src/traits/backend.rs","utf8");
  const rs="use core::hash::Hash;\nuse super::CodegenObject;\n"+
    raw.slice(raw.indexOf("pub trait BackendTypes"),raw.indexOf("pub trait CodegenBackend"));
  await fixture({
    ...parentSources,
    "../sys/core/src/lib.rs":parentSources["../sys/core/src/lib.rs"]
      .replace("pub trait Eq {}","pub trait PartialEq<Rhs = Self> {} pub trait Eq {}")
      .replace("pub use crate::cmp::Eq;","pub use crate::cmp::{Eq,PartialEq};"),
    "app/Cargo.toml":manifest,
    "app/src/lib.rs":"#![no_std] pub trait CodegenObject = Copy + core::fmt::Debug; mod backend; mod disabled; mod shadow;",
    "app/src/backend.rs":rs,
    "app/src/disabled.rs":"#![no_implicit_prelude]\n"+rs,
    "app/src/shadow.rs":"pub struct Copy;\n"+rs,
  },async(root,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex(root,join(out,arch),hostCfg(arch),undefined,join(out,"../sys"));
      const render=(id:string,source=rs)=>{
        const file=join(root,"app/src/"+id+".rs"),target=m.target(file);
        return translate(source,target,m.resolver(file,target,()=>undefined,true));
      };
      const ts=render("backend");
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("DIScope: Copy & Hash & PartialEq & Eq;");
      expect(new Bun.Transpiler({loader:"ts"}).transformSync(ts).trim()).toBe("");
      for (const id of ["disabled","shadow"])
        expect(()=>render(id)).toThrow("無法確認關聯型別約束 Copy");
      expect(()=>render("backend",rs.replace("core::hash","std::hash"))).toThrow();
    }
  });
});

test("direct SSA BackendTypes resolves imported and prelude bounds, including defaulted trait arguments",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/traits/backend.rs");
  const raw=readFileSync(file,"utf8");
  const src=raw.match(/use std::hash::Hash;/)![0]+"\n"+raw.match(/use super::CodegenObject;/)![0]+"\n"+
    raw.slice(raw.indexOf("pub trait BackendTypes"),raw.indexOf("pub trait CodegenBackend"));
  await fixture({
    ...codegenSources,
    "../sys/core/src/lib.rs":codegenSources["../sys/core/src/lib.rs"]+`
      pub mod cmp { pub const trait PartialEq<Rhs: PointeeSized = Self> {} pub const trait Eq {} }
      pub mod hash { pub trait Hash {} pub trait Requires<T> {} pub struct Record; }`,
    "../sys/std/src/lib.rs":codegenSources["../sys/std/src/lib.rs"].replace("pub use crate::String;",
      "pub use crate::String; pub use core::cmp::{PartialEq,Eq};")+"pub use core::hash;",
  },async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex("compiler",join(out,arch),hostCfg(arch),undefined,join(out,"../sys"));
      const target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("export interface BackendTypes<T = unknown, CodegenObject = T");
      expect(ts).toContain("DIScope: Copy & Hash & PartialEq & Eq;");
      expect(run(src.replace("::Hash;","::Hash as H;").replace("+ Hash","+ H"))).toContain("Copy & H & PartialEq");
      for (const id of ["Requires","Record","Missing"])
        expect(()=>run(src.replace("::Hash;","::"+id+" as Hash;"))).toThrow();
      expect(()=>run(src.replace(" + Eq"," + Missing"))).toThrow("無法確認關聯型別約束");
      expect(()=>run(src.replace("type Value","type Function"))).toThrow("無效的關聯型別");
    }
  });
},30000);

test("SSA extra backend methods retain glob-reexported auto traits and method-local lifetimes",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/traits/backend.rs");
  const raw=readFileSync(file,"utf8");
  const src=raw.split("\n").filter(line=>/^use .*\b(AllocatorMethod|DynSend|TyCtxt|Symbol)\b/.test(line)).join("\n")+
    "\nuse crate::ModuleCodegen;\n"+raw.slice(raw.indexOf("pub trait ExtraBackendMethods"));
  await fixture(writeSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),lib=join(out,"../sys");
      const m=moduleIndex("compiler",dest,hostCfg(arch),undefined,lib);
      const target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      const route="rustc_data_structures::sync::{DynSend, DynSync}";
      expect(ts).toContain('import { DynSend, DynSync } from "'+route+'";');
      expect(ts).toContain("codegen_allocator<$tcx>(tcx: TyCtxt<$tcx>");
      expect(ts).toContain('ModuleCodegen<this["Module"]>');
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const markers=readFileSync(join(dest,paths[route][0]),"utf8");
      for (const id of ["DynSend","DynSync"]) {
        const key="type:trait:rustc_data_structures::marker::"+id;
        expect(markers).toContain('export type { '+id+' } from "'+key+'";');
        expect(readFileSync(join(dest,paths[key][0]),"utf8")).toContain("unique symbol");
      }
      expect(Object.keys(await import(target))).toEqual([]);
      expect(()=>run(src.replace("TyCtxt<'_>","TyCtxt<'tcx>"))).toThrow("未宣告的生命週期");
      expect(()=>run(src.replace("<'tcx>","<'tcx,'tcx>"))).toThrow("無效的生命週期");
      expect(()=>run(src.replace("DynSync}","Lock as DynSync}"))).toThrow("無法確認 trait 約束 DynSync");
      expect(()=>run(src.replace("DynSend,","Missing as DynSend,"))).toThrow();
    }
  });
},30000);

const initSources={
  ...writeSources,
  "../hash/src/lib.rs":"pub type FxHashSet<V> = HashSet<V, FxBuildHasher>; pub struct FxBuildHasher;",
  "../sys/core/src/lib.rs":writeSources["../sys/core/src/lib.rs"]+"pub mod default { pub trait Default {} }",
  "../sys/alloc/src/lib.rs":writeSources["../sys/alloc/src/lib.rs"]+
    "pub mod vec { pub struct Vec<T>(T); } pub mod string { pub struct String {} }",
  "../sys/std/src/lib.rs":writeSources["../sys/std/src/lib.rs"].replace("pub use crate::String;",
    "pub use alloc::string::String; pub use alloc::vec::Vec; pub use core::default::Default;"),
};

test("SSA backend default records resolve field initializers and reexported enum vectors",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/traits/backend.rs");
  const raw=readFileSync(file,"utf8");
  const src="use rustc_session::config::PrintRequest;\nuse rustc_session::{CodegenBackendInit, EarlySession, Session};\n"+
    "use rustc_structures::CrateType;\nuse crate::TargetConfig;\n"+
    raw.slice(raw.indexOf("pub trait CodegenBackend"),raw.indexOf("    /// The metadata loader"))+"}\n";
  await fixture(initSources,async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex("compiler",dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("Pair<CodegenBackendInit, TargetConfig>");
      expect(ts).toContain('from "enum:rustc_structures::CrateType"');
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const {CodegenBackend}=await import(target);
      const backend=new CodegenBackend();
      const {first:init,second:targetConfig}=backend.init({});
      const {first:other,second:secondConfig}=backend.init({});
      init.backend_target_features.push("🦀");
      targetConfig.rust_target_features.add("🦀");
      expect(other).toEqual({backend_target_features:[],replaced_rustc_intrinsics:[],fallback_rustc_intrinsics:[],thin_lto_supported:true});
      expect(secondConfig.rust_target_features.size).toBe(0);
      expect(secondConfig.has_reliable_f16b).toBe(true);
      expect(backend.supported_crate_types({})).toEqual([0,1,2,3,4,5,6]);
      expect(backend.has_zstd()).toBe(false);
      expect(backend.has_mnemonic({},"測試")).toBe(false);
      expect(()=>run(src.replace("has_reliable_f16: true,",""))).toThrow("缺少初始欄位");
      expect(()=>run(src.replace("has_reliable_f16b:","has_reliable_f16:"))).toThrow("重複的初始欄位");
      expect(()=>run(src.replace("CrateType::Rlib","CrateType::Missing"))).toThrow("無效的列舉變體");
      expect(()=>run(src.replace("CodegenBackendInit, EarlySession","Session as CodegenBackendInit, EarlySession"))).toThrow("結構初始值");
    }
  });
},30000);

test("dyn loader aliases preserve the defining scope, Result signatures and named auto traits",async()=>{
  const root=join(process.cwd(),"compiler"),reader=join(root,"rustc_metadata/src/creader.rs");
  const backend=join(root,"rustc_codegen_ssa/src/traits/backend.rs");
  const raw=readFileSync(reader,"utf8"),methods=readFileSync(backend,"utf8");
  const decl="use std::path::Path;\nuse rustc_data_structures::owned_slice::OwnedSlice;\n"+
    "use rustc_data_structures::sync::{self};\nuse rustc_target::spec::Target;\n"+
    raw.slice(raw.indexOf("pub trait MetadataLoader"),raw.indexOf("pub struct CStore"));
  const withBody=methods.split("\n").filter(l=>/^use .*\b(Any|MetadataLoaderDyn|IncrCompSession|TyCtxt|Providers|OutputFilenames|CodegenBackendInit|CrateType|CompiledModules)\b/.test(l))
    .join("\n").replace("CrateInfo, ModuleCodegen,","CrateInfo,")+"\n"+
    methods.slice(methods.indexOf("pub trait CodegenBackend"),methods.indexOf("    /// This is called on the returned [`CompiledModules`]"))
    +"}\n";
  const client=withBody.replace(/Box<MetadataLoaderDyn> \{[^}]+\}/,"Box<MetadataLoaderDyn>;");
  await fixture({
    ...initSources,
    "../sys/core/src/lib.rs":initSources["../sys/core/src/lib.rs"]+"pub mod result { pub enum Result<T,E> {Ok(T),Err(E)} }",
    "../sys/std/src/lib.rs":initSources["../sys/std/src/lib.rs"].replace("pub struct PathBuf","pub struct Path {} pub struct PathBuf")
      .replace("pub use core::default::Default;","pub use core::default::Default; pub use core::result::Result;"),
  },async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const m=moduleIndex("compiler",dest,hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const run=(file:string,s:string)=>translate(s,m.target(file),m.resolver(file,m.target(file),()=>undefined,true));
      const ts=run(backend,client);
      expect(similarity(client,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("abstract metadata_loader(): Box<MetadataLoaderDyn>;");
      expect(ts).toContain("join_codegen(ongoing_codegen: Box<Any>");
      expect(ts).toContain("incr_comp_session: Option<mut<IncrCompSession>>");
      await Bun.write(m.target(backend),ts);
      await m.writePaths(new Map([[backend,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const key="type:rustc_metadata::creader::MetadataLoaderDyn";
      const emitted=readFileSync(join(dest,paths[key][0]),"utf8");
      const direct=run(reader,decl);
      expect(emitted).toBe("// Generated by rc2ts.\n"+direct);
      expect(similarity(decl,direct)).toBeGreaterThanOrEqual(0.6);
      expect(direct).toContain("MetadataLoader & Send & Sync & sync.DynSend & sync.DynSync");
      expect(direct).toContain("filename: Path): Result<OwnedSlice, string>");
      const forwarded=readFileSync(join(dest,paths["traits/rustc_data_structures/sync"][0]),"utf8");
      expect(forwarded).toContain("type:trait:rustc_data_structures::marker::DynSend");
      expect(forwarded).toContain("type:trait:rustc_data_structures::marker::DynSync");
      expect(()=>run(reader,decl.replace("+ Send","+ Clone"))).toThrow("無法確認 trait 約束");
      expect(()=>run(reader,decl.replace("sync::DynSync","sync::DynSend"))).toThrow("重複的動態 trait");
      expect(()=>run(reader,decl.replace("dyn MetadataLoader","dyn Target"))).toThrow("無法確認動態 trait");
      expect(()=>run(backend,client.replace("Box<MetadataLoaderDyn>","Box<Session>"))).toThrow("裝箱型別");
      const metadata=join(root,"rustc_codegen_ssa/src/back/metadata.rs");
      const provider=`export class DefaultMetadataLoader {
        get_rlib_metadata(_target:unknown,_path:unknown){return {ok:false,error:"🦀"};}
        get_dylib_metadata(_target:unknown,_path:unknown){return {ok:false,error:"測試"};}
      }`;
      const linked=moduleIndex("compiler",join(dest,"linked"),hostCfg(arch),undefined,join(out,"../sys"),[join(out,"../hash")]);
      const target=linked.target(backend);
      const construct=(source:string)=>translate(withBody,target,linked.resolver(backend,target,dep=>dep===metadata ? source : undefined,true));
      expect(()=>run(backend,withBody)).toThrow("依賴未翻譯 rustc_codegen_ssa/src/back/metadata.rs");
      expect(()=>construct("export declare class DefaultMetadataLoader {}")).toThrow("裝箱建構式");
      expect(()=>construct(translate("pub struct DefaultMetadataLoader;"))).toThrow("裝箱建構式");
      expect(()=>construct(provider.replace("get_rlib","static get_rlib"))).toThrow("裝箱建構式");
      expect(()=>construct(provider.replace("_target:unknown,",""))).toThrow("裝箱建構式");
      expect(()=>construct(provider.replace("get_dylib","missing"))).toThrow("裝箱建構式");
      const concrete=construct(provider);
      expect(similarity(withBody,concrete)).toBeGreaterThanOrEqual(0.6);
      expect(concrete).toContain("return Box.new(new crate.back.metadata.DefaultMetadataLoader());");
      await Bun.write(target,concrete);
      await Bun.write(linked.target(metadata),provider);
      await linked.writePaths(new Map([[backend,concrete],[metadata,provider]]));
      const {CodegenBackend}=await import(target);
      const instance=new CodegenBackend(),loader=instance.metadata_loader();
      expect(loader).not.toBe(instance.metadata_loader());
      expect(loader.get_rlib_metadata({},{}).error).toBe("🦀");
      expect(loader.get_dylib_metadata({},{}).error).toBe("測試");
    }
  });
},30000);

test("unit structs retain their class identity across aliases, globs and qualified values",async()=>{
  const back=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back");
  const loader=readFileSync(join(back,"metadata.rs"),"utf8").match(/#\[derive\(Debug\)\]\npub struct DefaultMetadataLoader;/)![0];
  const archive=readFileSync(join(back,"archive.rs"),"utf8").match(/pub struct ArArchiveBuilderBuilder;/)![0];
  for (const decl of [loader,archive]) expect(similarity(decl,translate(decl))).toBeGreaterThanOrEqual(0.6);
  const source=`use demo::DefaultMetadataLoader as SelectedMetadataLoader;
use demo::*;
pub fn make_metadata_loader() -> SelectedMetadataLoader { SelectedMetadataLoader }
pub fn make_archive_builder() -> ArArchiveBuilderBuilder { ArArchiveBuilderBuilder }
pub fn make_default_loader() -> SelectedMetadataLoader { demo::DefaultMetadataLoader }`;
  await fixture({
    "demo/Cargo.toml":manifest,"demo/src/lib.rs":loader+"\n"+archive,
    "client/Cargo.toml":'[package]\nname="client"\nedition="2024"\n[dependencies]\ndemo={path="../demo"}',
    "client/src/lib.rs":source,
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      expect(await translateTree(src,dest,arch)).toEqual({written:2,errors:[]});
      const target=join(dest,"client/src/lib.ts"),ts=readFileSync(target,"utf8");
      expect(ts).toContain('import { DefaultMetadataLoader as SelectedMetadataLoader, ArArchiveBuilderBuilder } from "demo";');
      expect(ts).toContain("new demo.DefaultMetadataLoader()");
      const {DefaultMetadataLoader,ArArchiveBuilderBuilder}=await import(join(dest,"demo/src/lib.ts"));
      const api=await import(target),first=api.make_metadata_loader(),second=api.make_default_loader();
      expect(first).toBeInstanceOf(DefaultMetadataLoader);
      expect(second).toBeInstanceOf(DefaultMetadataLoader);
      expect(first).not.toBe(second);
      expect(api.make_archive_builder()).toBeInstanceOf(ArArchiveBuilderBuilder);
      const file=join(src,"client/src/lib.rs"),m=moduleIndex(src,dest,hostCfg(arch));
      const ambient=m.resolver(file,target,()=>"export declare class DefaultMetadataLoader {}",true);
      expect(()=>translate(source,target,ambient)).toThrow("缺少無欄位結構建構式");
    }
  });
  expect(()=>translate("pub(crate) struct PrivateMarker;")).toThrow("限制可見性");
  expect(translate("pub fn make() -> DefaultMetadataLoader { DefaultMetadataLoader } "+loader)).toContain("return new DefaultMetadataLoader();");
  expect(()=>translate(loader+" pub fn bad() -> DefaultMetadataLoader { DefaultMetadataLoader() }")).toThrow("無欄位結構不接受呼叫");
});

test("SSA metadata imports the literal filename from an unfinished crate and keeps private statics local",async()=>{
  const root=join(process.cwd(),"compiler"),provider=join(root,"rustc_metadata/src/fs.rs");
  const file=join(root,"rustc_codegen_ssa/src/back/metadata.rs");
  const raw=readFileSync(file,"utf8"),decl=raw.slice(raw.indexOf("#[derive(Debug)]"),raw.indexOf("fn load_metadata_with"));
  const filename=readFileSync(provider,"utf8").match(/^pub const METADATA_FILENAME: .*;/m)![0];
  const source=raw.match(/^use .*METADATA_FILENAME;/m)![0]+"\n"+decl+`
pub fn metadata_filename_size() -> usize { METADATA_FILENAME.as_bytes().len() }
pub fn aix_metadata_symbol_size() -> usize { AIX_METADATA_SYMBOL_NAME.as_bytes().len() }`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const run=(code:string,loaded?:string)=>translate(code,target,m.resolver(file,target,dep=>dep===provider ? loaded : undefined,true));
      const ts=run(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(similarity(decl,translate(decl))).toBeGreaterThanOrEqual(0.6);
      expect(similarity(filename,translate(filename))).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("str(METADATA_FILENAME).as_bytes_len()");
      expect(ts).not.toContain("export const AIX_METADATA_SYMBOL_NAME");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const spec="dep:rustc_metadata::fs::METADATA_FILENAME";
      const projected=readFileSync(join(dest,paths[spec][0]),"utf8");
      expect(projected).toBe("// Generated by rc2ts.\n"+translate(filename));
      const api=await import(target);
      expect(api.metadata_filename_size()).toBe(9);
      expect(api.aix_metadata_symbol_size()).toBe(19);
      expect(api.AIX_METADATA_SYMBOL_NAME).toBeUndefined();
      expect(()=>run(source,"export declare const METADATA_FILENAME:string;")).toThrow("缺少字串值匯出");
      const complete=run(source,translate(filename));
      expect(complete).not.toContain(spec);
      expect(complete).toContain('from "rustc_metadata::fs::METADATA_FILENAME"');
    }
  });
},30000);

test("projected string aliases preserve UTF-8 and reject private or computed constants",async()=>{
  const source=`use renamed::PUBLIC_FILENAME as METADATA_FILENAME;
pub fn metadata_filename_size() -> usize { METADATA_FILENAME.as_bytes().len() }
pub fn emoji_start() -> Option<usize> { memchr::memchr(0xF0, METADATA_FILENAME.as_bytes()) }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod names; pub use names::SOURCE_FILENAME as PUBLIC_FILENAME;",
    "library/src/names.rs":`pub static SOURCE_FILENAME: &str = r#"路徑🦀"#;
pub static EXPLICIT_STATIC: &'static str = r#"路徑🦀"#;
pub const COMPUTED: &str = concat!("a","b");
const PRIVATE: &str = "secret";`,
    "client/Cargo.toml":client,"client/src/lib.rs":source,
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"client/src/lib.rs"),target=m.target(file);
    const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=run(source);
    expect(ts).toContain("SOURCE_FILENAME as METADATA_FILENAME");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect(api.metadata_filename_size()).toBe(10);
    expect(api.emoji_start()).toBe(6);
    expect(()=>run(source.replace("PUBLIC_FILENAME","names::EXPLICIT_STATIC"))).toThrow("低於 60%");
    expect(()=>run(source.replace("PUBLIC_FILENAME","names::PRIVATE"))).toThrow("不可見");
    expect(()=>run(source.replace("PUBLIC_FILENAME","names::COMPUTED"))).toThrow("依賴未翻譯");
    expect(()=>run(source.replace("metadata_filename_size()","metadata_filename_size(str: usize)"))).toThrow("遮蔽");
  });
});

test("string items allow module paths named str but reject shadowing types",async()=>{
  const decl=readFileSync("compiler/rustc_codegen_ssa/src/back/write.rs","utf8").match(/^const PRE_LTO_BC_EXT: .*;/m)![0];
  const source="use crate::text as str; "+decl;
  await fixture({"demo/Cargo.toml":manifest,"demo/src/lib.rs":"pub mod text; "+source,
    "demo/src/text.rs":"pub struct Character {}"},async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"demo/src/lib.rs"),target=m.target(file);
    const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>"export interface Character {}",true));
    expect(run(source)).toContain('const PRE_LTO_BC_EXT: string = "pre-lto.bc";');
    expect(()=>run(source.replace("text as","text::Character as"))).toThrow("無法確認字串宣告");
    expect(()=>run("pub type str = u8; "+decl)).toThrow("無法確認字串宣告");
  });
});

test("link metadata names keep crate-qualified visibility and UTF-8 byte operations",async()=>{
  const root=join(process.cwd(),"compiler"),back=join(root,"rustc_codegen_ssa/src/back");
  const file=join(back,"link.rs"),raw=readFileSync(file,"utf8"),provider=join(back,"rmeta_link.rs");
  const cond=raw.match(/if (fname == METADATA_FILENAME .*rmeta_link::FILENAME) \{/)![1];
  const source=`use rustc_metadata::fs::METADATA_FILENAME;
use super::rmeta_link;
pub fn is_metadata_filename(fname: &str) -> bool {
    if ${cond} { true } else { false }
}
pub fn metadata_section_name() -> String { rmeta_link::SECTION.to_string() }
pub fn metadata_link_filename_size() -> usize { rmeta_link::FILENAME.as_bytes().len() }`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),m=moduleIndex(root,dest,hostCfg(arch)),target=m.target(file);
      const run=(s:string,loaded?:string)=>translate(s,target,m.resolver(file,target,dep=>dep===provider ? loaded : undefined,true));
      const ts=run(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("fname === rmeta_link.FILENAME");
      expect(ts).toContain("return rmeta_link.SECTION;");
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      for (const name of ["lib.rmeta","lib.rmeta-link"]) expect(api.is_metadata_filename(name)).toBe(true);
      expect(api.is_metadata_filename("lib.rmeta🦀")).toBe(false);
      expect(api.metadata_section_name()).toBe(".rmeta-link");
      expect(api.metadata_link_filename_size()).toBe(14);
      const fields=readFileSync(provider,"utf8").match(/^pub\(crate\) const .*;/gm)!;
      for (const field of fields) expect(similarity(field,translate(field))).toBeGreaterThanOrEqual(0.6);
      const direct=run(source,translate(fields.join("\n")));
      expect(direct).toContain('import * as rmeta_link from "./rmeta_link";');
      expect(direct).toContain("return rmeta_link.SECTION;");
      expect(()=>run(source+"pub fn read() -> bool { rmeta_link::read() }")).toThrow("依賴未翻譯");
    }
  });
},30000);

test("projecting renamed string modules never widens pub(crate) or leaks siblings",async()=>{
  const user="use crate::names as internal; pub fn name() -> String { internal::INTERNAL_FILENAME.to_string() }";
  const outside="use renamed::names as public_names; pub fn name() -> String { public_names::PUBLIC_FILENAME.to_string() }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod names; pub mod user;",
    "library/src/names.rs":`pub(crate) const INTERNAL_FILENAME: &str = "內部🦀";
pub const PUBLIC_FILENAME: &str = "visible";
pub fn incomplete() {}`,
    "library/src/user.rs":user,
    "client/Cargo.toml":client,"client/src/lib.rs":outside,
  },async(src,out)=>{
    const m=moduleIndex(src,out),inside=join(src,"library/src/user.rs"),file=join(src,"client/src/lib.rs");
    const run=(f:string,s:string)=>translate(s,m.target(f),m.resolver(f,m.target(f),()=>undefined,true));
    const built=new Map([[inside,run(inside,user)],[file,run(file,outside)]]);
    for(const [f,code] of built) await Bun.write(m.target(f),code);
    await m.writePaths(built);
    expect((await import(m.target(inside))).name()).toBe("內部🦀");
    expect((await import(m.target(file))).name()).toBe("visible");
    expect(readFileSync(join(out,"client/src/@lib.str.ts"),"utf8")).not.toContain("INTERNAL_FILENAME");
    expect(()=>run(file,outside.replace("PUBLIC_FILENAME","INTERNAL_FILENAME"))).toThrow("不可見");
    expect(()=>run(file,"use renamed::names::INTERNAL_FILENAME;")).toThrow("不可見");
    expect(()=>run(inside,"pub use crate::names::INTERNAL_FILENAME;")).toThrow("可見性");
    expect(run(inside,"use crate::names::INTERNAL_FILENAME as ITEM; pub fn value() -> String { ITEM.to_string() }")).toContain("return ITEM;");
  });
});

test("shared byte records resolve Arc reexports and preserve data when erasing paths",async()=>{
  const file=join(process.cwd(),"compiler/rustc_middle/src/middle/debugger_visualizer.rs");
  const src=readFileSync(file,"utf8");
  await fixture({
    ...writeSources,
    "../syn.rs":`#[macro_export] macro_rules! decl_derive {
      ([$name:ident $($extra:tt)*] => $inner:path) => {
        #[proc_macro_derive($name $($extra)*)] pub fn $name() {}
      };
    }`,
    "../sys/alloc/src/lib.rs":"mod storage { pub struct Arc<T>(T); } pub mod sync { pub use crate::storage::Arc; }",
    "../sys/std/src/lib.rs":writeSources["../sys/std/src/lib.rs"]+
      "pub mod sync { pub use alloc::sync::Arc; } pub mod fake { pub struct Arc<T>(T); }",
  },async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const m=moduleIndex("compiler",join(out,arch),hostCfg(arch),new Map([["synstructure",{file:join(out,"../syn.rs")}]]),join(out,"../sys"));
      const target=m.target(file);
      const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
      expect(()=>run(src.replace("std::sync","std::fake"))).toThrow();
      expect(()=>run(src.replace("path: None,",""))).toThrow();
      expect(()=>run(src.replace("Arc::clone(&self.src)","self.src"))).toThrow();
      const alias=src.replaceAll("Arc","Shared").replace("sync::Shared","sync::Arc as Shared");
      expect(run(alias)).toContain("Shared.clone(this.src)");
      const ts=run(src);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const {DebuggerVisualizerFile}=await import(target);
      const bytes=new Uint8Array([0,255,32]);
      const original=DebuggerVisualizerFile.new(bytes,1,"目錄/🦀");
      const erased=original.path_erased();
      expect(erased).not.toBe(original);
      expect(erased.src).toBe(bytes);
      expect(erased.visualizer_type).toBe(1);
      expect(erased.path).toBeNull();
      expect(original.path).toBe("目錄/🦀");
    }
  });
});

test("glob diamonds retain the widest effective visibility across crates in either order",async()=>{
  const upstream=readFileSync("compiler/rustc_structures/src/crate_type.rs","utf8");
  const start=upstream.indexOf("pub enum CrateType {");
  const declaration=upstream.slice(start,upstream.indexOf("\n}",start)+2);
  const check=readFileSync("compiler/rustc_resolve/src/late/weak_lang_items.rs","utf8");
  const arms=check.match(/match \*kind \{[^}]+\}/)![0].replace("*kind","kind");
  const consumer="use rustc_structures::api::CrateType;\npub fn needs_check(kind: CrateType) -> bool { "+arms+" }";
  for (const arch of ["arm64","x64"]) for (const reverse of [false,true]) {
    const routes=["pub use crate::wide::*;","pub use crate::limited::*;","use crate::wide::*;"];
    if (reverse) routes.reverse();
    await fixture({
      "library/Cargo.toml":library.replace("library","rustc_structures"),
      "library/src/lib.rs":`${declaration}
pub mod wide { pub use crate::CrateType; pub use crate::CrateType::*; }
pub mod limited { pub(crate) use crate::CrateType; pub(crate) use crate::CrateType::*; }
pub mod api;
pub mod internal { pub use crate::limited::*; use crate::wide::*; }`,
      "demo/Cargo.toml":manifest+'\n[dependencies]\nrustc_structures={path="../library"}',
      "library/src/api.rs":routes.join("\n"),
      "demo/src/lib.rs":consumer,
    },async(src,out)=>{
      const m=moduleIndex(src,out,hostCfg(arch));
      const file=join(src,"demo/src/lib.rs"),provider=join(src,"library/src/lib.rs");
      expect(m.resolvePath(file,["rustc_structures","api","CrateType"])?.name).toBe("CrateType");
      expect(m.resolvePath(file,["rustc_structures","api","ProcMacro"])?.variant).toBe("ProcMacro");
      expect(m.resolvePath(provider,["crate","internal","Executable"])?.variant).toBe("Executable");
      expect(()=>m.resolvePath(file,["rustc_structures","internal","CrateType"])).toThrow("不可見");
      const target=m.target(file),ts=translate(consumer,target,m.resolver(file,target,()=>undefined,true));
      expect(similarity(consumer,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const config=await Bun.file(join(out,"tsconfig.json")).json();
      const paths=config.compilerOptions.paths;
      expect(paths["enum:rustc_structures::api::CrateType"]).toEqual(["./library/src/lib.CrateType.enum.ts"]);
      expect(paths["enum:rustc_structures::internal::CrateType"]).toBeUndefined();
      const {needs_check}=await import(target);
      expect(needs_check(5)).toBe(true);
      expect(needs_check(2)).toBe(false);
    });
  }
});

test("audit checks explicit reexport visibility even if no consumer references it",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod source {
    pub(crate) enum Restricted { Ready }
    pub enum Public { Ready }
}
pub mod api {
    pub use crate::source::Restricted as Leak;
    pub use crate::source::Restricted::Ready as LeakedVariant;
    pub(crate) use crate::source::Restricted as Internal;
    pub use crate::source::Public;
    pub use crate::source::*;
    mod private { pub(super) struct Local; }
    pub(crate) use self::private::Local as TooWide;
    pub(self) use self::private::Local as Here;
}`,
  },async(src,out)=>{
    const records=moduleIndex(src,out).audit().records.filter(r=>r.scope==="api");
    const errors=records.filter(r=>r.status==="resolution-error");
    expect(errors.map(r=>r.detail)).toEqual(["匯出超過原始可見性 Leak","匯出超過原始可見性 LeakedVariant","匯出超過原始可見性 TooWide"]);
    expect(records.filter(r=>r.status==="resolved").map(r=>r.path)).toEqual([
      "crate::source::Restricted","crate::source::Public","crate::source::*","self::private::Local",
    ]);
  });
});

test("sibling globs share cyclic module prefixes and recheck visibility before reuse",async()=>{
  const names=Array.from({length:12},(_,i)=>"branch"+i);
  const branches=names.map((name,i)=>`pub mod ${name} { pub mod inner { pub struct Item${i}; } }`).join("\n");
  const globs=names.map(name=>"pub use "+name+"::inner::*;").join("\n");
  const source=`pub mod definitions { ${branches} }
    mod internal { pub(crate) use crate::definitions::*; }
    pub mod bridge { pub use crate::api::*; pub use crate::definitions::*; }
    pub mod api { use crate::internal::*; ${globs} pub use crate::bridge::*; }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,
    "demo/Cargo.toml":client,"demo/src/lib.rs":"use renamed::api::{Item0, Item11, branch7};"
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const path=(name:string)=>idx.resolvePath(file,["renamed","api",name]);
    expect(path("Missing")).toBeUndefined();
    for (const [i,name] of names.entries()) {
      expect(path("Item"+i)?.inline).toEqual(["definitions",name,"inner"]);
      expect(path(name)?.kind).toBe("mod");
    }
    expect(idx.audit().records.every(r=>r.status==="resolved")).toBeTrue();
  });
});

test("a competing prefix found through another glob still makes a cyclic import ambiguous",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod left { pub mod branch { pub struct Item; } }
      mod right { pub mod branch { pub struct Item; } }
      mod relay { pub use crate::api::*; pub use crate::right::*; }
      mod api {
        pub use crate::left::*;
        pub use branch::*;
        pub use crate::relay::*;
      }`,
  },async(root,out)=>{
    const file=join(root,"src/lib.rs");
    for (const order of [["Item","branch"],["branch","Item"]]) {
      const idx=moduleIndex(root,out);
      for (const name of order)
        expect(()=>idx.resolvePath(file,["api",name])).toThrow("萬用匯入名稱衝突 branch");
    }
  });
});

test("cyclic glob lookups never cache a partial route or hide an ambiguity",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod source { pub enum Choice { First, Second } }
pub mod bridge { pub use crate::api::*; pub use crate::source::*; }
pub mod api { pub use crate::relay::*; use crate::source::*; }
pub mod relay { pub use crate::bridge::*; }
pub mod left { pub use crate::right::*; pub use crate::source::Choice::*; }
pub mod right { pub use crate::left::*; pub use crate::other::*; }
pub mod other { pub enum Another { First } pub use self::Another::*; }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"use renamed::bridge::Choice as Direct; use renamed::api::Choice;",
  },async(src,out)=>{
    const file=join(src,"demo/src/lib.rs");
    for (const order of [["bridge","api","relay"],["api","relay","bridge"]]) {
      const index=moduleIndex(src,out);
      for (const via of order) {
        expect(index.resolvePath(file,["renamed",via,"Choice"])?.name).toBe("Choice");
        expect(index.resolvePath(file,["renamed",via,"Choice","Second"])?.variant).toBe("Second");
        expect(index.resolvePath(file,["renamed",via,"Missing"])).toBeUndefined();
      }
      for (const side of ["left","right","left"])
        expect(()=>index.resolvePath(file,["renamed",side,"First"])).toThrow("萬用匯入名稱衝突");
    }
    const records=moduleIndex(src,out).audit().records.filter(r=>r.file==="demo/src/lib.rs");
    expect(records.map(r=>r.status)).toEqual(["resolved","resolved"]);
  });
});

test("imported lint levels share qualified literal methods with their numeric enum",async()=>{
  const upstream=readFileSync("compiler/rustc_lint_defs/src/lib.rs","utf8");
  const declaration=upstream.match(/pub enum Level \{[\s\S]*?\n\}/)![0];
  const methods=["as_str","is_error"].map(name=>
    upstream.match(new RegExp("pub fn "+name+"\\(self\\) [^}]+\\}\\s*\\}"))![0]);
  const projected=declaration+"impl Level {"+methods.join("\n")+"}";
  const file=join(process.cwd(),"compiler/rustc_lint/src/levels.rs");
  // The two checks in insert_spec exempt Deny inside Forbid.
  const source=`use rustc_lint_defs::Level;
pub fn lowers_forbidden_lint_level(lint_added_lints: bool, level: Level, old_level: Level) -> bool {
    lint_added_lints && old_level == Level::Forbid && !level.is_error()
}`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex("compiler",dest,hostCfg(arch));
      const target=index.target(file);
      const run=(input:string)=>translate(input,target,index.resolver(file,target,()=>undefined,true));
      expect(()=>run(source.replace("is_error()","missing()"))).toThrow("未知的列舉方法");
      expect(()=>run(source.replace("    lint_added_lints","    let level = old_level; lint_added_lints"))).toThrow("遮蔽");
      const ts=run(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import { Level, is_error as Level$is_error } from "enum:rustc_lint_defs::Level"');
      const glob=source.replace("::Level;","::*;");
      expect(run(glob)).toBe(ts);
      expect(similarity(glob,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);

      // rustc_lint forwards the type via pub use rustc_lint_defs::Level::{self, *}.
      const driver=join(process.cwd(),"compiler/rustc_driver_impl/src/lib.rs");
      const alias=source.replaceAll("Level","LintLevel").replace("rustc_lint_defs::LintLevel","rustc_lint::Level as LintLevel");
      const entry=index.target(driver);
      const fromDriver=(input:string)=>translate(input,entry,index.resolver(driver,entry,()=>undefined,true));
      const wildcard=glob.replace("rustc_lint_defs","rustc_lint");
      const both="use rustc_errors::*; "+wildcard;
      expect(()=>fromDriver(both)).toThrow("萬用匯入名稱衝突 Level");
      expect(fromDriver("use rustc_lint_defs::Level; "+both)).toBe(ts);
      const viaGlob=fromDriver(wildcard);
      expect(similarity(wildcard,viaGlob)).toBeGreaterThanOrEqual(.6);
      expect(viaGlob).toBe(ts.replace("enum:rustc_lint_defs::","enum:rustc_lint::"));
      expect(fromDriver("use rustc_lint_defs::*; "+wildcard)).toBe(ts);
      const forwarded=fromDriver(alias);
      expect(similarity(alias,forwarded)).toBeGreaterThanOrEqual(.6);
      expect(forwarded).toContain('is_error as LintLevel$is_error } from "enum:rustc_lint::Level"');
      await Bun.write(entry,forwarded);
      await index.writePaths(new Map([[file,ts],[driver,forwarded]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["enum:rustc_lint::Level"]).toEqual(paths["enum:rustc_lint_defs::Level"]);
      const provider=join(dest,paths["enum:rustc_lint_defs::Level"][0]);
      expect(similarity(projected,readFileSync(provider,"utf8"))).toBeGreaterThanOrEqual(.6);
      const {Level,as_str,is_error}=await import(provider);
      const {lowers_forbidden_lint_level:lowers}=await import(target);
      const levels=[Level.Allow,Level.Expect,Level.Warn,Level.ForceWarn,Level.Deny,Level.Forbid];
      expect(levels.map(as_str)).toEqual(["allow","expect","warn","force-warn","deny","forbid"]);
      expect(levels.map(is_error)).toEqual([false,false,false,false,true,true]);
      expect(levels.map(level=>lowers(true,level,Level.Forbid))).toEqual([true,true,true,true,false,false]);
      expect(lowers(false,Level.Warn,Level.Forbid)).toBe(false);
      expect(lowers(true,Level.Warn,Level.Deny)).toBe(false);
      expect(()=>is_error(6)).toThrow("unknown enum variant");
      expect((await import(entry)).lowers_forbidden_lint_level(true,Level.Warn,Level.Forbid)).toBe(true);
    }
  });
  const predicate=methods[1];
  expect(literalMatch(rustTokens(predicate.replaceAll("Level::","Self::")),0,"Level")?.qualified).toBe(true);
  for (const pattern of ["Other::Warn","Warn","Level::Warn if enabled"])
    expect(literalMatch(rustTokens(predicate.replace("Level::Warn",pattern)),0,"Level")).toBeUndefined();
});

test("qualified enum methods follow public routes and expire independently of their variants",async()=>{
  const file=join(process.cwd(),"compiler/rustc_lint/src/levels.rs");
  const driver=join(process.cwd(),"compiler/rustc_driver_impl/src/lib.rs");
  const source=`pub fn lowers_forbidden_lint_level(lint_added_lints: bool, level: rustc_lint_defs::Level, old_level: rustc_lint_defs::Level) -> bool {
    lint_added_lints && old_level == rustc_lint_defs::Level::Forbid && !level.is_error()
}`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch);
      const build=async(inputs:Map<string,string>,incremental=false)=>{
        const m=moduleIndex("compiler",dest,hostCfg(arch)),outputs=new Map<string,string>();
        for (const [file,rs] of inputs) {
          const target=m.target(file);
          const ts=translate(rs,target,m.resolver(file,target,()=>undefined,true));
          expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
          outputs.set(file,ts);
          await Bun.write(target,ts);
        }
        await m.writePaths(outputs,incremental);
        return m;
      };
      const forwarded=source.replaceAll("rustc_lint_defs","rustc_lint");
      const m=await build(new Map([[file,source],[driver,forwarded]]));
      const namespace=(crate:string)=>readFileSync(join(dest,crate,"src/lib.enums.ts"),"utf8");
      for (const [entry,crate] of [[file,"rustc_lint_defs"],[driver,"rustc_lint"]]) {
        expect(namespace(crate)).toContain('export { is_error as Level$is_error } from "enum:rustc_lint_defs::Level"');
        const api=await import(m.target(entry));
        expect(api.lowers_forbidden_lint_level(true,2,5)).toBe(true);
        expect(api.lowers_forbidden_lint_level(true,4,5)).toBe(false);
      }
      const plain=source.replace("!level.is_error()","level != rustc_lint_defs::Level::Deny && level != rustc_lint_defs::Level::Forbid");
      await build(new Map([[file,plain]]),true);
      expect(namespace("rustc_lint_defs")).not.toContain("is_error");
      expect(namespace("rustc_lint_defs")).toContain("export { Level }");
      expect(namespace("rustc_lint")).toContain("Level$is_error");
    }
  });
},30000);

test("a module alias keeps the enum method separate from a same-named Rust function",async()=>{
  const upstream=readFileSync("compiler/rustc_lint_defs/src/lib.rs","utf8");
  const source=`use renamed as lint_defs;
pub fn lowers_forbidden_lint_level(lint_added_lints: bool, level: lint_defs::Level, old_level: lint_defs::Level) -> bool {
    lint_added_lints && old_level == lint_defs::Level::Forbid && !level.is_error()
}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":upstream.slice(upstream.indexOf("pub enum Level {"),upstream.indexOf("impl IntoDiagArg for Level"))+
      "pub fn is_error() -> bool { false }",
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":source,
  },async(src,out)=>{
    const file=join(src,"demo/src/lib.rs"),m=moduleIndex(src,out),target=m.target(file);
    const run=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
    expect(()=>run(source.replace("level.is_error()","level.unknown()"))).toThrow("未知的列舉方法");
    expect(()=>run(source.replace("    lint_added_lints","    let lint_defs = false; lint_added_lints"))).toThrow("遮蔽");
    const ts=run(source);
    expect(ts).toContain("lint_defs.Level$is_error(level)");
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const {lowers_forbidden_lint_level:lowers}=await import(target);
    expect(lowers(true,4,5)).toBe(false);
    expect(lowers(true,3,5)).toBe(true);
  });
});

test("extern prelude honors crate attributes, explicit sysroot aliases and proc macro targets",async()=>{
  const pkg=(id:string)=>manifest.replace("demo",id);
  await fixture({
    "regular/Cargo.toml":pkg("regular"),
    "regular/src/lib.rs":"use std::Item; use core::Item as Base; use alloc::Item as Heap; use test::Item as Test; use proc_macro::Item as Token;",
    "bare/Cargo.toml":pkg("bare"),
    "bare/src/lib.rs":"#![no_std] extern crate alloc as heap; mod child;",
    "bare/src/child.rs":"use ::core::Item; use heap::Item as Owned; use std::Item as Std; use alloc::Item as Unnamed;",
    "minimal/Cargo.toml":pkg("minimal"),
    "minimal/src/lib.rs":"#![no_core] mod child; extern crate std as runtime;",
    "minimal/src/child.rs":"use ::runtime::Item; use ::std::Item as Std; use ::core::Item as Core;",
    "derive/Cargo.toml":pkg("derive")+'\n[lib]\nproc-macro=true',
    "derive/src/lib.rs":"use proc_macro::Item;",
    "derive/build.rs":"use proc_macro::Item;",
    "derive/tests/client.rs":"use proc_macro::Item;",
    "manual/Cargo.toml":pkg("manual"),
    "manual/src/lib.rs":"#![no_std] extern crate std; extern crate test; mod child;",
    "manual/src/child.rs":"use std::Item; use test::Item as Bench;",
    ...Object.fromEntries(["core","std","alloc","test","proc_macro"].flatMap(id=>[
      ["../sys/"+id+"/Cargo.toml",pkg(id)],["../sys/"+id+"/src/lib.rs","pub struct Item;"],
    ])),
  },async(src,out)=>{
    const m=moduleIndex(src,out,hostCfg(),undefined,join(out,"../sys"),[],undefined,undefined,undefined,{tests:true});
    const path=(file:string,name:string)=>m.resolvePath(join(src,file),[name,"Item"])?.file;
    const sys=(id:string)=>join(out,"../sys",id,"src/lib.rs");
    expect(path("regular/src/lib.rs","std")).toBe(sys("std"));
    expect(path("regular/src/lib.rs","core")).toBe(sys("core"));
    for (const id of ["alloc","test","proc_macro"]) expect(path("regular/src/lib.rs",id)).toBeUndefined();
    expect(path("bare/src/child.rs","heap")).toBe(sys("alloc"));
    expect(path("bare/src/child.rs","core")).toBe(sys("core"));
    expect(path("bare/src/child.rs","std")).toBeUndefined();
    expect(path("bare/src/child.rs","alloc")).toBeUndefined();
    expect(path("minimal/src/child.rs","runtime")).toBe(sys("std"));
    expect(path("minimal/src/child.rs","core")).toBeUndefined();
    expect(path("minimal/src/child.rs","std")).toBeUndefined();
    expect(m.resolvePath(join(src,"minimal/src/child.rs"),["","std"])).toBeUndefined();
    expect(m.resolvePath(join(src,"minimal/src/child.rs"),["","runtime"])?.file).toBe(sys("std"));
    expect(path("manual/src/child.rs","std")).toBe(sys("std"));
    expect(path("manual/src/child.rs","test")).toBe(sys("test"));
    expect(path("derive/src/lib.rs","proc_macro")).toBe(sys("proc_macro"));
    for (const file of ["derive/build.rs","derive/tests/client.rs"])
      expect(path(file,"proc_macro")).toBeUndefined();
    const records=m.audit().records;
    expect(records.filter(r=>r.file==="minimal/src/child.rs" && !r.target && r.status==="unresolved")
      .map(r=>r.path)).toEqual(["::std::Item","::core::Item"]);
  });
});

test("reexported macros keep the defining package for $crate helpers and imports",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nsupplier={package="make-items",version="0.2"}',
    "src/lib.rs":`mod gateway { pub use supplier::generate as make; }
mod client {
  use crate::gateway::*;
  macro_rules! helper { ($n:ident)=>{pub struct $n;} }
  make!(Generated);
}`,
    "../pkg/Cargo.toml":'[package]\nname="make-items"\nversion="0.2.9"\nedition="2024"',
    "../pkg/src/lib.rs":`mod helpers;
pub struct Shared;
macro_rules! private { () => { pub struct Hidden; } }
pub(crate) use private as internal;
#[macro_export] macro_rules! generate { ($n:ident)=>{ $crate::helper!($n); $crate::internal!(); } }`,
    "../pkg/src/helpers.rs":`#[macro_export] macro_rules! helper {
  ($n:ident)=>{pub enum $n { One } pub use $crate::Shared as Alias; }
}`,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../pkg")]);
    const file=join(src,"src/lib.rs");
    expect(m.resolvePath(file,["crate","client","Generated"])?.kind).toBe("enum");
    expect(m.resolvePath(file,["crate","client","Hidden"])).toBeUndefined();
    expect(m.resolvePath(file,["crate","client","Alias"])?.file).toBe(join(src,"../pkg/src/lib.rs"));
  });
});

test("macro_use and direct package macros bind $crate independently of caller modules",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nsupplier={package="make-items",version="0.2"}',
    "src/lib.rs":`#[macro_use(expose)] extern crate supplier as renamed;
mod client {
  mod supplier { pub struct Shared; }
  expose!(FromPrelude);
}
supplier::expose!(Direct);
use supplier::expose as make;
make!(Named);`,
    "../pkg/Cargo.toml":'[package]\nname="make-items"\nversion="0.2.9"\nedition="2024"',
    "../pkg/src/lib.rs":`pub enum Shared { Real }
#[macro_export] macro_rules! expose { ($n:ident)=>{ $crate::helper!($n); } }
#[macro_export] macro_rules! helper { ($n:ident)=>{ pub use $crate::Shared as $n; } }`,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../pkg")]);
    const file=join(src,"src/lib.rs");
    for (const path of [["client","FromPrelude"],["Direct"],["Named"]]) {
      expect(m.resolvePath(file,["crate",...path])?.file).toBe(join(src,"../pkg/src/lib.rs"));
    }
  });
});

test("named type imports cannot mask a macro import or macro_use prelude",async()=>{
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nsupplier={package="make-items",version="0.2"}',
    "src/lib.rs":`#[macro_use(declare)] extern crate supplier;
mod types { pub trait declare {} }
mod macros {
  macro_rules! generate { ($n:ident)=>{ pub enum $n { One, Two } } }
  pub(crate) use generate as declare;
}
mod first {
  pub(crate) use crate::types::declare;
  pub(crate) use crate::macros::declare;
  declare!(One);
}
mod last {
  pub(crate) use crate::macros::declare;
  pub(crate) use crate::types::declare;
  declare!(Two);
}
mod implicit {
  pub(crate) use crate::types::declare;
  declare!(Three);
}`,
    "../pkg/Cargo.toml":'[package]\nname="make-items"\nversion="0.2.9"\nedition="2024"',
    "../pkg/src/lib.rs":'#[macro_export] macro_rules! declare { ($n:ident)=>{pub struct $n;} }',
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../pkg")]);
    const file=join(src,"src/lib.rs");
    const kind=(mod:string,name:string)=>m.resolvePath(file,["crate",mod,name])?.kind;
    for (const mod of ["first","last","implicit"]) expect(kind(mod,"declare")).toBe("trait");
    expect(kind("first","One")).toBe("enum");
    expect(kind("last","Two")).toBe("enum");
    expect(kind("implicit","Three")).toBe("struct");
  });
});

test("rustc_session imports AllVariants as both a trait and a derive macro",()=>{
  const m=moduleIndex("compiler","output");
  const file="compiler/rustc_session/src/config/print_request.rs";
  expect(m.resolvePath(file,["AllVariants"])).toMatchObject({kind:"trait",name:"AllVariants"});
  for (const path of [["AllVariants"],["crate","macros","AllVariants"]]) {
    expect(m.resolvePath(file,path,"macro")).toMatchObject({
      kind:"macro",name:"AllVariantsDerive",file:join(process.cwd(),"compiler/rustc_session/src/macros.rs")
    });
  }
});

test("impl signatures follow renamed trait reexports through multiple translated modules",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod relay; pub use self::relay::Via as Api;",
    "library/src/relay.rs":"mod inner; pub use self::inner::Source as Via;",
    "library/src/relay/inner.rs":"pub trait Source { fn call(&self); }",
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::Api; pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }",
  },async(src,out)=>{
    const m=moduleIndex(src,out),outputs=new Map<string,string>();
    const inner=join(src,"library/src/relay/inner.rs"),relay=join(src,"library/src/relay.rs");
    const facade=join(src,"library/src/lib.rs"),file=join(src,"client/src/lib.rs");
    const render=(f:string)=>translate(readFileSync(f,"utf8"),m.target(f),
      m.resolver(f,m.target(f),p=>outputs.get(p),true));
    for (const f of [inner,relay,facade]) outputs.set(f,render(f));
    expect(render(file)).toContain("ThisType<Target>");
    const route=outputs.get(relay)!;
    const split='import { type Source as Via } from "./relay/inner";\nexport { type Via };';
    outputs.set(relay,"// `Source`\n/* a comment */\n"+split);
    expect(render(file)).toContain("ThisType<Target>");
    for (const invalid of [split.split("\n")[0],split.split("\n")[1],route.replace("./relay/inner","./other"),route.replace("Source as Via","Other as Via"),"// "+route,"/*\n"+route+"*/"]) {
      outputs.set(relay,invalid);
      expect(()=>render(file)).toThrow("trait 轉送");
    }
    outputs.set(relay,route);
    outputs.set(inner,outputs.get(inner)!.replace("call(","other("));
    expect(()=>render(file)).toThrow("trait 方法");
  });
});

test("trait impl follows a renamed cross-crate reexport in fresh and incremental outputs",async()=>{
  for (const grouped of [false,true]) await fixture({
    "base/Cargo.toml":manifest.replace("demo","base"),
    "base/src/lib.rs":"pub trait Source { fn call(&self); } pub trait Other { fn other(&self); }",
    "library/Cargo.toml":library+'\n[dependencies]\nupstream={package="base",path="../base"}',
    "library/src/lib.rs":grouped ? "pub use upstream::{Source as Api, Other};" : "pub use upstream::Source as Api;",
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::Api; pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }",
  },async(src,out)=>{
    const m=moduleIndex(src,out),outputs=new Map<string,string>();
    const [base,facade,file]=["base","library","client"].map(dir=>join(src,dir,"src/lib.rs"));
    const render=(f:string,index=m)=>translate(readFileSync(f,"utf8"),index.target(f),
      index.resolver(f,index.target(f),p=>outputs.get(p),true));
    const spec=grouped ? "base" : "base::Source";
    for (const f of [base,facade,file]) {
      const ts=render(f);
      outputs.set(f,ts);
      await Bun.write(m.target(f),ts);
    }
    expect(outputs.get(file)).toContain("ThisType<Target>");
    const route=outputs.get(facade)!;
    expect(route).toContain('from "'+spec+'"');
    await m.writePaths(outputs);
    const config=await Bun.file(join(out,"tsconfig.json")).json();
    expect(config.compilerOptions.paths[spec]).toEqual(["./base/src/lib.ts"]);
    const next=moduleIndex(src,out);
    expect(render(file,next)).toBe(outputs.get(file)!);
    for (const bad of ["upstream","base::Other","fake::Source"]) {
      outputs.set(facade,route.replace('"'+spec+'"','"'+bad+'"'));
      expect(()=>render(file,next)).toThrow("trait 轉送");
    }
    outputs.set(facade,route);
    config.compilerOptions.paths[spec]=["./library/src/lib.ts"];
    await Bun.write(join(out,"tsconfig.json"),JSON.stringify(config,null,2)+"\n");
    expect(()=>render(file,moduleIndex(src,out))).toThrow("trait 轉送");
    const relativeIndex=moduleIndex(src,join(out,"relative"));
    const relativeRender=(f:string)=>translate(readFileSync(f,"utf8"),relativeIndex.target(f),
      relativeIndex.resolver(f,relativeIndex.target(f),p=>outputs.get(p)));
    outputs.set(facade,relativeRender(facade));
    expect(relativeRender(file)).toContain("ThisType<Target>");
    outputs.set(facade,route);
    outputs.set(base,outputs.get(base)!.replace("call(","wrong("));
    expect(()=>render(file,next)).toThrow("trait 方法");
  });
});

test("cross-crate glob trait reexports preserve type erasure and validate the exporting module",async()=>{
  for (const star of [false,true]) await fixture({
    "base/Cargo.toml":manifest.replace("demo","base"),
    "base/src/lib.rs":"pub trait Source { fn call(&self); }",
    "bridge/Cargo.toml":manifest.replace("demo","bridge")+'\n[dependencies]\nupstream={package="base",path="../base"}',
    "bridge/src/lib.rs":(star ? "" : "pub enum Another { A, B } ")+"pub use upstream::*;",
    "library/Cargo.toml":library+'\n[dependencies]\nbridge={path="../bridge"}',
    "library/src/lib.rs":"pub use bridge::Source as Api;",
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::Api; pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }",
  },async(src,out)=>{
    const m=moduleIndex(src,out),outputs=new Map<string,string>();
    const [base,bridge,facade,file]=["base","bridge","library","client"].map(dir=>join(src,dir,"src/lib.rs"));
    const render=(f:string,index=m)=>translate(readFileSync(f,"utf8"),index.target(f),
      index.resolver(f,index.target(f),p=>outputs.get(p),true));
    for (const f of [base,bridge,facade,file]) {
      const ts=render(f);
      outputs.set(f,ts);
      await Bun.write(m.target(f),ts);
    }
    const route=outputs.get(bridge)!;
    expect(route.includes("export *")).toBe(star);
    expect(outputs.get(facade)).toContain("type Source as Api");
    expect(outputs.get(file)).toContain("type Api");
    expect(outputs.get(file)).toContain("ThisType<Target>");
    await m.writePaths(outputs);
    const next=moduleIndex(src,out);
    expect(render(file,next)).toBe(outputs.get(file)!);
    for (const bad of [route.replace("base::","other::"),"/*\n"+route+"*/"]) {
      outputs.set(bridge,bad);
      expect(()=>render(file,next)).toThrow("trait 轉送");
    }
    outputs.set(bridge,route);
    if (star) {
      const original=outputs.get(base)!;
      outputs.set(base,original+"\nexport const Unrelated = 1;\n");
      expect(()=>render(file,next)).toThrow("trait 轉送");
      outputs.set(base,original);
    }
    outputs.set(base,outputs.get(base)!.replace("call(","wrong("));
    expect(()=>render(file,next)).toThrow("trait 方法");
  });
});

test("trait impl checks the actual emitted branch of a glob diamond",async()=>{
  for (const first of ["left","right"]) {
    const second=first==="left" ? "right" : "left";
    await fixture({
      "library/Cargo.toml":library,
      "library/src/lib.rs":`mod base; mod left; mod right;
pub use self::${first}::*;
pub use self::${second}::*;`,
      "library/src/base.rs":"pub trait Source { fn call(&self); }",
      "library/src/left.rs":"pub use super::base::Source as Api;",
      "library/src/right.rs":"pub use super::base::Source as Api;",
      "client/Cargo.toml":client,
      "client/src/lib.rs":"use renamed::Api; pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }",
    },async(src,out)=>{
      const m=moduleIndex(src,out),outputs=new Map<string,string>();
      const [base,left,right,facade]=["base","left","right","lib"].map(name=>join(src,"library/src",name+".rs"));
      const file=join(src,"client/src/lib.rs");
      const render=(f:string)=>translate(readFileSync(f,"utf8"),m.target(f),
        m.resolver(f,m.target(f),p=>outputs.get(p),true));
      for (const f of [base,left,right,facade]) outputs.set(f,render(f));
      const route=outputs.get(facade)!;
      expect(route).toContain('from "./'+first+'"');
      const ts=render(file);
      expect(ts).toContain("ThisType<Target>");
      outputs.set(facade,route.replace("./"+first,"./"+second));
      expect(render(file)).toBe(ts);
      outputs.set(first==="left" ? right : left,"");
      expect(()=>render(file)).toThrow("trait 轉送");
      outputs.set(facade,route);
      expect(render(file)).toBe(ts);
      outputs.set(facade,route.replace("./"+first,"./base"));
      expect(()=>render(file)).toThrow("trait 轉送");
      outputs.set(facade,route+route.replace("./"+first,"./"+second));
      expect(()=>render(file)).toThrow("trait 轉送");
    });
  }
});

test("an emitted trait route cannot override Rust glob ambiguity or an explicit import",async()=>{
  for (const named of [false,true]) await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod left; mod right; pub use self::left::*; pub use self::right::*;"+
      (named ? " pub use self::right::Api;" : ""),
    "library/src/left.rs":"pub trait Api { fn call(&self); }",
    "library/src/right.rs":"pub trait Api { fn call(&self); }",
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed::Api; pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }",
  },async(src,out)=>{
    const m=moduleIndex(src,out),outputs=new Map<string,string>();
    const [left,right,facade]=["left","right","lib"].map(name=>join(src,"library/src",name+".rs"));
    const file=join(src,"client/src/lib.rs");
    const render=(f:string)=>translate(readFileSync(f,"utf8"),m.target(f),
      m.resolver(f,m.target(f),p=>outputs.get(p),true));
    for (const f of [left,right]) outputs.set(f,render(f));
    outputs.set(facade,'export { type Api } from "./left";');
    expect(()=>render(file)).toThrow(named ? "trait 轉送" : "萬用匯入名稱衝突");
    if (named) {
      outputs.set(facade,render(facade));
      expect(render(file)).toContain("ThisType<Target>");
    }
  });
});

test("driver-style function calls validate the runtime export through a crate glob",async()=>{
  const upstream=(file:string)=>readFileSync("compiler/"+file,"utf8");
  const driver=upstream("rustc_driver/src/lib.rs");
  const compilation=upstream("rustc_driver_impl/src/lib.rs").match(/pub enum Compilation \{[^}]+\}/)![0];
  const implementation=compilation+`
pub fn main() -> Compilation { Compilation::Continue }
pub fn check(success: bool) -> Compilation { if success { Compilation::Continue } else { Compilation::Stop } }`;
  const consumer=`pub fn run_compiler(should_continue: bool) -> rustc_driver::Compilation {
    if should_continue { rustc_driver::main() } else { rustc_driver::Compilation::Stop }
}
pub fn check_compiler(success: bool) -> rustc_driver::Compilation { rustc_driver::check(success) }`;
  await fixture({
    "rustc_driver/Cargo.toml":upstream("rustc_driver/Cargo.toml"),
    "rustc_driver/src/lib.rs":driver,
    "rustc_driver_impl/Cargo.toml":manifest.replace("demo","rustc_driver_impl"),
    "rustc_driver_impl/src/lib.rs":implementation,
    "client/Cargo.toml":manifest+'\n[dependencies]\nrustc_driver={path="../rustc_driver"}',
    "client/src/lib.rs":consumer,
  },async(src,out)=>{
    const [provider,facade,file]=["rustc_driver_impl","rustc_driver","client"].map(dir=>join(src,dir,"src/lib.rs"));
    expect(await translateTree(src,out)).toEqual({written:3,errors:[]});
    const m=moduleIndex(src,out);
    const body=readFileSync(m.target(provider),"utf8"),route=readFileSync(m.target(facade),"utf8");
    const render=(base:string,bridge:string,source=consumer)=>translate(source,m.target(file),
      m.resolver(file,m.target(file),p=>p===provider ? base : p===facade ? bridge : undefined,true));
    expect(render(body,route)).toContain("return rustc_driver.main();");
    const api=await import(m.target(file));
    expect([api.run_compiler(true),api.run_compiler(false),api.check_compiler(true),api.check_compiler(false)]).toEqual([1,0,1,0]);
    for (const source of [consumer,"use rustc_driver::main; pub fn start() -> rustc_driver::Compilation { main() }"]) {
      expect(()=>render(body,route.replace("rustc_driver_impl::","wrong::"),source)).toThrow("函式轉送");
      expect(()=>render(body.replace("export function main","function main"),route,source)).toThrow("函式轉送");
      expect(()=>render(body.replace("export function main","export type main = number; function hidden"),route,source)).toThrow("函式轉送");
      expect(()=>render(body,"/*\n"+route+"*/",source)).toThrow("函式轉送");
    }
  });
});

test("qualified calls follow renamed function exports without accepting type-only bindings",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod inner; pub use self::inner::run as start;",
    "library/src/inner.rs":"pub fn run(success: bool) -> bool { success }",
    "client/Cargo.toml":client,
    "client/src/lib.rs":"use renamed as driver; pub fn execute(success: bool) -> bool { driver::start(success) }",
  },async(src,out)=>{
    const m=moduleIndex(src,out),outputs=new Map<string,string>();
    const [base,facade,file]=["library/src/inner.rs","library/src/lib.rs","client/src/lib.rs"].map(p=>join(src,p));
    const render=(f:string)=>translate(readFileSync(f,"utf8"),m.target(f),
      m.resolver(f,m.target(f),p=>outputs.get(p),true));
    for (const f of [base,facade]) outputs.set(f,render(f));
    const ts=render(file);
    expect(ts).toContain("return driver.start(success);");
    const route=outputs.get(facade)!;
    for (const bad of [route.replace("run as start","type run as start"),route.replace("./inner","./fake"),
                       route.replace("run as start","other as start")]) {
      outputs.set(facade,bad);
      expect(()=>render(file)).toThrow("函式轉送");
    }
    outputs.set(facade,'import { run as start } from "./inner";\nexport { start };');
    expect(render(file)).toBe(ts);
    outputs.set(base,"export type run = boolean;");
    expect(()=>render(file)).toThrow("函式轉送");
  });
});

test("block macro imports stay in the expansion and resolve at the invocation",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Shared;
#[macro_export] macro_rules! within {
    ($name:ident) => {{ use $crate::Shared as $name; use super::Parent; }}
}
#[macro_export] macro_rules! delegate {
    ($name:ident) => { $crate::within!($name) }
}`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":`pub struct Parent;
macro_rules! bind { ($n:ident) => {{ use super::$n; }} }
mod child;`,
    "client/src/child.rs":`fn run() {
    bind!(Parent);
    renamed::delegate!(Alias);
    renamed::within!(Other);
}
fn untouched() { use self::Alias; }`,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const rows=m.audit().records.filter(r=>r.file==="client/src/child.rs");
    expect(rows.filter(r=>r.path==="super::Parent" && r.status==="resolved")).toHaveLength(3);
    expect(rows.filter(r=>r.detail==="library/src/lib.rs" && r.path==="library::Shared")).toHaveLength(2);
    expect(rows.filter(r=>r.status==="unresolved").map(r=>r.path)).toEqual(["self::Alias"]);
    expect(m.resolvePath(join(src,"client/src/child.rs"),["self","Other"])).toBeUndefined();
    expect(m.audit().records.filter(r=>r.file==="client/src/child.rs")).toEqual(rows);
  });
});

test("asm types macro expands nested expression lists and audits its block use",async()=>{
  const asm=readFileSync("compiler/rustc_target/src/asm/mod.rs","utf8");
  const definition=asm.match(/macro_rules! types \{[^]+?\n\}/)![0];
  const rules=importRules(rustTokens(definition).slice(4,-1));
  const expanded=expandImports(rules,rustTokens("_: I8, I16; neon: VecI8(8), I64; sve: SveVecI8;"));
  expect(expanded).toEqual(rustTokens(`{ use super::InlineAsmType::*;
    &[(I8,None),(I16,None),(VecI8(8),Some(rustc_span::sym::neon)),
    (I64,Some(rustc_span::sym::neon)),(SveVecI8,Some(rustc_span::sym::sve)),] }`));
  const files:Record<string,string>={"Cargo.toml":manifest,"src/lib.rs":`pub enum InlineAsmType { I8, I16 }
${definition}
mod x86; mod aarch64;`};
  for (const arch of ["x86","aarch64"]) {
    const rs=readFileSync("compiler/rustc_target/src/asm/"+arch+".rs","utf8");
    files["src/"+arch+".rs"]="fn supported() {"+rs.match(/types! \{[^}]*\}/g)!.join(";")+"}";
  }
  await fixture(files,async(src,out)=>{
    const rows=moduleIndex(src,out).audit().records;
    for (const [arch,count] of [["x86",7],["aarch64",4]] as const)
      expect(rows.filter(r=>r.file==="src/"+arch+".rs" && r.path==="super::InlineAsmType::*" && r.status==="resolved")).toHaveLength(count);
  });
});

test("rustc_public run and run_with_tcx import driver names in the caller's block",async()=>{
  const original=readFileSync("compiler/rustc_public/src/rustc_internal/mod.rs","utf8");
  const sources:Record<string,string>={
    "rustc_public/src/lib.rs":"pub mod rustc_internal; pub enum CompilerError { Skipped }",
    "rustc_public/src/rustc_internal.rs":original.slice(original.indexOf("#[macro_export]\nmacro_rules! run {")),
    "rustc_driver/src/lib.rs":"pub trait Callbacks {} pub enum Compilation { Stop, Continue } pub fn compiler_entrypoint() {}",
    "rustc_middle/src/lib.rs":"pub mod ty { pub struct TyCtxt; }",
    "rustc_interface/src/lib.rs":"pub mod interface {}",
    "client/src/lib.rs":`fn one() { start!(args, callback); use rustc_public::run as start; }
fn two() { rustc_public::run_with_tcx!(args, callback); }`,
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod ops { pub enum ControlFlow { Break, Continue } }",
  };
  const deps=["rustc_driver","rustc_middle","rustc_interface","rustc_public"];
  for (const name of deps) sources[name+"/Cargo.toml"]=manifest.replace("demo",name);
  sources["client/Cargo.toml"]=manifest+"\n[dependencies]\n"+deps.map(n=>n+'={path="../'+n+'"}').join("\n");
  await fixture(sources,async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const rows=m.audit().records.filter(r=>r.file==="client/src/lib.rs");
    expect(rows.filter(r=>r.status!=="resolved" && r.status!=="dependency")).toEqual([]);
    for (const path of ["rustc_driver::Callbacks","rustc_driver::Compilation","rustc_driver::compiler_entrypoint",
        "rustc_middle::ty::TyCtxt","rustc_interface::interface","rustc_public::rustc_internal",
        "rustc_public::CompilerError","std::ops::ControlFlow"])
      expect(rows.filter(r=>r.path===path)).toHaveLength(2);
    expect(m.audit().records.filter(r=>r.file==="client/src/lib.rs")).toEqual(rows);
  });
});

test("block macro uses keep enclosing aliases, skip unused definitions and stay repeatable",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod source { pub struct Value; }
macro_rules! inner { () => {{ use imported::Value; }} }
macro_rules! outer { () => {{ use crate::source as imported; inner!(); }} }
fn example() {
    macro_rules! unused { () => {{ use missing::Wrong; }} }
    stringify!({ use missing::NotAnImport; });
    { macro_rules! inner { () => {{ use crate::source::Value as Local; }} } inner!(); }
    outer!();
}`,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const rows=m.audit().records;
    expect(rows.map(r=>r.path).sort()).toEqual(["crate::source","crate::source::Value","imported::Value"]);
    expect(rows.every(r=>r.status==="resolved")).toBe(true);
    expect(m.audit().records).toEqual(rows);
  });
});

test("expression wrappers can share a name with a function and forward a block with imports",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod source { pub struct Value; }
mod print {
    mod pretty {
        macro_rules! define_helper {
            ($name:ident) => {
                pub macro $name($e:expr) {{ let _guard = (); $e }}
                pub fn $name() -> bool { true }
            }
        }
        define_helper!(guard);
    }
    pub use self::pretty::*;
}
fn example() {
    print::guard!({ use crate::source::Value; });
}`,
  },async(src,out)=>{
    const rows=moduleIndex(src,out).audit().records;
    expect(rows.filter(r=>r.path==="crate::source::Value").map(r=>r.status)).toEqual(["resolved"]);
  });
});

test("rustc_attr_ir find_attr delegates guarded patterns and imports variants from its defining crate",async()=>{
  const original=readFileSync("compiler/rustc_attr_ir/src/lib.rs","utf8");
  const macro=original.slice(original.indexOf("#[macro_export]\nmacro_rules! find_attr"),original.indexOf('include!("attribute_docs.rs")'));
  await fixture({
    "rustc_attr_ir/Cargo.toml":manifest.replace("demo","rustc_attr_ir"),
    "rustc_attr_ir/src/lib.rs":macro+"\npub enum AttributeKind { NoCore, NoStd, Doc(bool), Inline(bool, bool) }",
    "client/Cargo.toml":manifest+'\n[dependencies]\nrustc_attr_ir={path="../rustc_attr_ir"}',
    "client/src/lib.rs":`use rustc_attr_ir::find_attr as find;
fn example() {
    find!(cx.tcx, crate, NoCore);
    find!(cx.tcx, crate, NoStd => 1);
    find!(tcx, def_id, Doc(doc) if doc.hidden.is_none());
    find!(tcx, def_id, Doc(doc) => doc);
    find!(attrs, NoCore | NoStd);
    find!(attrs, Inline(i, span) if !matches!(i, InlineAttr::Force{..}) => *span);
}`,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const rows=m.audit().records.filter(r=>r.file==="client/src/lib.rs" && r.path.endsWith("AttributeKind::*"));
    expect(rows.map(r=>[r.status,r.detail])).toEqual(Array(6).fill(["resolved","rustc_attr_ir/src/lib.rs"]));
  });
});

test("local expression wrappers scan only forwarded arguments and preserve helper imports",async()=>{
  const original=readFileSync("compiler/rustc_metadata/src/rmeta/encoder.rs","utf8");
  const stat=original.slice(original.indexOf("macro_rules! stat {"),original.indexOf("// We have already encoded"));
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod source { pub struct Value; }
macro_rules! nested { () => {{ use crate::source::Value; }} }
fn example() {
    ${stat}
    macro_rules! discard { ($e:expr) => {{ true }} }
    macro_rules! fetch { ($id:ident) => {{ nested!() }} }
    stat!("root", || (nested!(), nested!()));
    discard!(nested!());
    fetch!(Name);
}`,
  },async(src,out)=>{
    const rows=moduleIndex(src,out).audit().records;
    expect(rows.map(r=>[r.path,r.status])).toEqual(Array(3).fill(["crate::source::Value","resolved"]));
  });
});

test("validation macros split pat_param alternatives while keeping nested patterns grouped",async()=>{
  const original=readFileSync("compiler/rustc_const_eval/src/interpret/validity.rs","utf8");
  const start=original.indexOf("macro_rules! err_validation_failure");
  const macros=original.slice(start,original.indexOf("#[derive(",start));
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`enum ValidationErrorKind { Invalid, Missing }
${macros}
fn example() {
    try_validation!(read(), path, Ub(A | B) | Unsup(C) => Invalid, Ub(D) => Missing,);
    throw_validation_failure!(path, Invalid);
}`,
  },async(src,out)=>{
    const rows=moduleIndex(src,out).audit().records;
    expect(rows.map(r=>[r.path,r.status])).toEqual(Array(3).fill(["ValidationErrorKind::*","resolved"]));
  });
});

test("edition preludes forward nested imports through core match guards and builtin assertions",async()=>{
  const core=`
mod builtin {
    #[rustc_builtin_macro]
    #[macro_export]
    macro_rules! assert { ($cond:expr $(,)?) => {{}} }
}
#[macro_export]
macro_rules! debug_assert {
    ($($arg:tt)*) => { if $crate::cfg!(debug_assertions) { $crate::assert!($($arg)*); } };
}
#[macro_export]
macro_rules! matches {
    ($expression:expr, $pattern:pat $(if $guard:expr)? $(,)?) => {
        match $expression { $pattern $(if $guard)? => true, _ => false }
    };
}
pub mod prelude { pub mod rust_2024 { pub use crate::{assert, debug_assert, matches}; } }`;
  const nested=`mod source { pub struct Mark; }
macro_rules! nested { () => {{ use crate::source::Mark; true }} }`;
  await fixture({
    "../sys/core/Cargo.toml":manifest.replace("demo","core"),
    "../sys/core/src/lib.rs":core,
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod prelude { pub mod rust_2024 { pub use core::prelude::rust_2024::*; } }",
    "normal/Cargo.toml":manifest,
    "normal/src/lib.rs":nested+`
fn run() {
    matches!(value, A | B if nested!());
    debug_assert!(nested!());
    assert!(nested!());
    stringify!(nested!());
    macro_rules! assert { ($cond:expr) => {{ true }} }
    assert!(nested!());
    macro_rules! matches { ($($arg:tt)*) => {{ false }} }
    matches!(value, A if nested!());
    core::matches!(value, A if nested!());
}`,
    "bare/Cargo.toml":manifest.replace("demo","bare"),
    "bare/src/lib.rs":"#![no_std] "+nested+" fn run() { debug_assert!(nested!()); }",
    "shadow/Cargo.toml":manifest.replace("demo","shadow")+'\n[dependencies]\ncustom={path="../custom"}',
    "custom/Cargo.toml":manifest.replace("demo","custom"),
    "custom/src/lib.rs":"#[macro_export] macro_rules! debug_assert { ($cond:expr) => {{ false }} }",
    "shadow/src/lib.rs":"#[macro_use] extern crate custom; "+nested+" fn run() { debug_assert!(nested!()); }",
    "disabled/Cargo.toml":manifest.replace("demo","disabled"),
    "disabled/src/lib.rs":"#![no_implicit_prelude] "+nested+" fn run() { debug_assert!(nested!()); }",
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const rows=m.audit().records.filter(r=>r.path==="crate::source::Mark");
    expect(rows.map(r=>r.file).sort()).toEqual(["bare/src/lib.rs",...Array(4).fill("normal/src/lib.rs")]);
    expect(rows.every(r=>r.status==="resolved")).toBe(true);
  });
});

test("a module and reexported inline macro keep independent bindings like std::env",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`mod builtin {
    #[macro_export] macro_rules! env { () => {{ true }} }
    #[macro_export] macro_rules! helper { () => {{ true }} }
    #[macro_export] macro_rules! exported { () => {{ false }} }
}
mod helper {}
pub mod env;
pub mod facade {
    mod implementation {}
    pub use crate::exported as implementation;
    pub mod env;
    pub use crate::exported as env;
    pub use crate::env as env_name;
}`,
    "src/env.rs":"pub struct Value;",
    "src/facade/env.rs":"pub struct Other;",
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"src/lib.rs");
    expect(m.resolvePath(file,["crate","helper"])?.kind).toBe("macro");
    expect(m.resolvePath(file,["crate","facade","implementation"])?.kind).toBe("macro");
    expect(m.resolvePath(file,["crate","env"])?.file).toBe(join(src,"src/env.rs"));
    expect(m.resolvePath(file,["crate","env"],"macro")?.inline).toEqual(["builtin"]);
    expect(m.resolvePath(file,["crate","facade","env"])?.file).toBe(join(src,"src/facade/env.rs"));
    expect(m.resolvePath(file,["crate","facade","env"],"macro")?.name).toBe("exported");
    expect(m.resolvePath(file,["crate","facade","env_name"],"macro")?.inline).toEqual(["builtin"]);
    expect(m.resolvePath(file,["crate","facade","env_name","Value"])?.kind).toBe("struct");
  });
});

test("named imports retain both public module and macro routes while grouped self stays type-only",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`mod definitions;
pub mod instrument;
pub mod api { pub use crate::instrument as track; }`,
    "library/src/definitions.rs":"#[macro_export] macro_rules! instrument { () => {{ true }} }",
    "library/src/instrument.rs":"pub struct Span;",
    "client/Cargo.toml":client,
    "client/src/lib.rs":`use renamed::api::track as trace;
use renamed::instrument::{self as module_only};
use renamed::instrument::*;
fn check() { use renamed::instrument as local; }`,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const rows=m.audit().records.filter(r=>r.file==="client/src/lib.rs");
    const details=(path:string)=>rows.filter(r=>r.path===path).map(r=>r.detail).sort();
    const mod="library/src/instrument.rs",macro="library/src/definitions.rs";
    expect(details("renamed::api::track")).toEqual([macro,mod]);
    expect(details("renamed::instrument")).toEqual([macro,mod,mod]);
    expect(details("renamed::instrument::*")).toEqual([mod]);
    expect(rows.every(r=>r.status==="resolved")).toBe(true);
    expect(m.audit().records.filter(r=>r.file==="client/src/lib.rs")).toEqual(rows);
  });
});

test("rustc_metadata provider macros import DepKind in every generated local function",async()=>{
  const source=readFileSync("compiler/rustc_metadata/src/rmeta/decoder/cstore_impl.rs","utf8");
  const macros=source.slice(source.indexOf("macro_rules! provide_one"),source.indexOf("// small trait"));
  const start=source.indexOf("provide! { tcx");
  const calls=source.slice(start,source.indexOf("\n}",start)+2);
  const count=calls.match(/^    \w+ => \{/gm)?.length;
  expect(count).toBe(118);
  await fixture({
    "middle/Cargo.toml":manifest.replace("demo","rustc_middle"),
    "middle/src/lib.rs":"pub mod dep_graph { pub enum DepKind { crate_hash } }",
    "metadata/Cargo.toml":manifest+'\n[dependencies]\nrustc_middle={path="../middle"}',
    "metadata/src/lib.rs":macros+calls,
  },async(src,out)=>{
    const m=moduleIndex(src,out);
    const deps=m.audit().records.filter(r=>r.path==="rustc_middle::dep_graph::DepKind");
    expect(deps).toHaveLength(count!);
    expect(deps.every(r=>r.status==="resolved" && r.detail==="middle/src/lib.rs")).toBe(true);
    expect(m.audit().records.filter(r=>r.path==="rustc_middle::dep_graph::DepKind")).toEqual(deps);
  });
});

test("declare_arena keeps the generated methods' OsStr and Path imports in their own blocks",async()=>{
  const source=readFileSync("compiler/rustc_arena/src/lib.rs","utf8");
  const start=source.indexOf("pub macro declare_arena(");
  const macro=source.slice(start,source.indexOf("\n}",start)+2);
  const files:Record<string,string>={
    "arena/Cargo.toml":manifest.replace("demo","rustc_arena"),
    "arena/src/lib.rs":macro,
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod ffi { pub struct OsStr; } pub mod path { pub struct Path; }",
  };
  for (const name of ["rustc_hir","rustc_middle"]) {
    const src=readFileSync("compiler/"+name+"/src/arena.rs","utf8");
    const at=src.indexOf("rustc_arena::declare_arena!");
    files[name+"/Cargo.toml"]=manifest.replace("demo",name)+'\n[dependencies]\nrustc_arena={path="../arena"}';
    files[name+"/src/lib.rs"]=src.slice(at,src.indexOf("\n}",at)+2);
  }
  await fixture(files,async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const rows=m.audit().records;
    for (const name of ["rustc_hir","rustc_middle"]) {
      const file=name+"/src/lib.rs";
      expect(rows.filter(r=>r.file===file && r.status==="dependency").map(r=>r.path).sort())
        .toEqual(["::std::ffi::OsStr","::std::path::Path"]);
      expect(m.resolvePath(join(src,file),["crate","OsStr"])).toBeUndefined();
      expect(m.resolvePath(join(src,file),["crate","Path"])).toBeUndefined();
    }
  });
});

test("diagnostic records preserve registered string helpers and import reexported Span by its public path",async()=>{
  const source=readFileSync("compiler/rustc_infer/src/diagnostics.rs","utf8");
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`#[proc_macro_derive(Diagnostic, attributes(diag, primary_span, note, label))]
pub fn diagnostic() {}`,
    "span/Cargo.toml":manifest.replace("demo","rustc_span"),
    "span/src/lib.rs":"mod encoding; pub use encoding::Span;",
    "span/src/encoding.rs":"pub struct Span(u64);",
    "infer/Cargo.toml":manifest+'\n[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}',
    "infer/src/lib.rs":"mod diagnostics;",
    "infer/src/diagnostics.rs":source,
  },async(src,out)=>{
    const file=join(src,"infer/src/diagnostics.rs");
    const m=moduleIndex(src,out),target=m.target(file);
    const render=(body:string)=>translate(body,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import { Diagnostic } from "rustc_macros::Diagnostic";');
    expect(ts).toContain('import { Span } from "rustc_span::Span";');
    expect(ts).toContain('export interface OpaqueHiddenTypeDiag');
    expect(ts).toContain('// #[primary_span]');
    expect(ts).toContain('// #[note("opaque type being used as hidden type")]');
    const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
    expect(bun.scan(ts).imports).toEqual([]);
    expect(bun.transformSync(ts)).toBe(bun.transformSync(ts.replaceAll("import {","import type {")));
    await m.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["rustc_span::Span"]).toEqual(["./span/src/encoding.types.d.ts"]);
    expect(paths["rustc_macros::Diagnostic"]).toEqual(["./macros/src/lib.derive.d.ts"]);
    const unicode=render(source.replace("opaque type's hidden type","🦀 中文\u2028續行"));
    expect(unicode).toContain("🦀 中文\\u{2028}續行");
    const raw=render(source.replace(/#\[diag\(.*?\)\]/,'#[diag(r#"first\nexport const extra = 1;"#)]'));
    expect(raw).toContain('first\n// export const extra = 1;');
    expect(bun.transformSync(raw)).toBe(bun.transformSync(ts));
    expect(()=>render(source.replace("#[diag(","#[bogus("))).toThrow("未由目前 derive");
    expect(()=>render(source.replace("#[label(","#[bogus("))).toThrow("未由目前 derive");
    expect(()=>render(source.replace("#[derive(Diagnostic)]",""))).toThrow();
  });
});

test("derived crate unit structs keep their constructor in mixed rustc_peek imports",async()=>{
  const dir="compiler/rustc_mir_dataflow/src/";
  const diagnostics=readFileSync(dir+"diagnostics.rs","utf8");
  const imports=readFileSync(dir+"rustc_peek.rs","utf8").match(/use crate::diagnostics::\{[^}]+\};/)![0];
  const source=imports+`
pub struct PeekDiagnostics {
    pub local: PeekArgumentNotALocal,
    pub untracked: PeekArgumentUntracked,
    pub bit: PeekBitNotSet,
    pub temporary: PeekMustBeNotTemporary,
    pub place: PeekMustBePlaceOrRefPlace,
}
pub fn stop_after_dataflow() -> StopAfterDataFlowEndedCompilation {
    StopAfterDataFlowEndedCompilation
}`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"#[proc_macro_derive(Diagnostic, attributes(diag, primary_span))] pub fn derive_diag() {}",
    "span/Cargo.toml":manifest.replace("demo","rustc_span"),
    "span/src/lib.rs":"pub struct Span(u64);",
    "flow/Cargo.toml":manifest+'\n[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}',
    "flow/src/lib.rs":"pub mod diagnostics; mod rustc_peek;",
    "flow/src/diagnostics.rs":diagnostics,
    "flow/src/rustc_peek.rs":source,
    "client/Cargo.toml":manifest.replace("demo","client")+'\n[dependencies]\ndemo={path="../flow"}',
    "client/src/lib.rs":"use demo::diagnostics::StopAfterDataFlowEndedCompilation;",
  },async(src,out)=>{
    const index=moduleIndex(src,out);
    const def=join(src,"flow/src/diagnostics.rs"),file=join(src,"flow/src/rustc_peek.rs");
    const provider=translate(diagnostics,index.target(def),index.resolver(def,index.target(def),()=>undefined,true));
    const resolver=index.resolver(file,index.target(file),dep=>dep===def ? provider : undefined,true);
    const ts=translate(source,index.target(file),resolver);
    expect(similarity(diagnostics,provider)).toBeGreaterThanOrEqual(0.6);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("type PeekBitNotSet");
    expect(ts).toContain("return new StopAfterDataFlowEndedCompilation();");
    await Bun.write(index.target(def),provider);
    await Bun.write(index.target(file),ts);
    const api=await import(index.target(file));
    const {StopAfterDataFlowEndedCompilation}=await import(index.target(def));
    const value=api.stop_after_dataflow();
    expect(value).toBeInstanceOf(StopAfterDataFlowEndedCompilation);
    expect(api.stop_after_dataflow()).not.toBe(value);
    expect(()=>translate("pub use crate::diagnostics::StopAfterDataFlowEndedCompilation;",index.target(file),resolver))
      .toThrow("可見性");
    expect(()=>index.resolvePath(join(src,"client/src/lib.rs"),["demo","diagnostics","StopAfterDataFlowEndedCompilation"]))
      .toThrow("不可見");
  });
});

test("derive helper constants follow public reexports and aliases without erasing runtime references",async()=>{
  const rs=readFileSync("compiler/rustc_hir_analysis/src/diagnostics/precise_captures.rs","utf8");
  await fixture({
    "errors/Cargo.toml":manifest.replace("demo","rustc_errors"),
    "errors/src/lib.rs":"mod codes; pub use codes::*;",
    "errors/src/codes.rs":"pub const E0799: u32 = 799; pub struct Other; const Hidden: u32 = 0;",
    "macros/Cargo.toml":manifest.replace("demo","rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"#[proc_macro_derive(Diagnostic, attributes(diag, primary_span, label, note))] pub fn derive_diag() {}",
    "span/Cargo.toml":manifest.replace("demo","rustc_span"),
    "span/src/lib.rs":"mod encoding; pub use encoding::Span; pub struct Symbol(u32);",
    "span/src/encoding.rs":"pub struct Span(u64);",
    "../sys/alloc/Cargo.toml":manifest.replace("demo","alloc"),
    "../sys/alloc/src/lib.rs":"pub mod string { pub struct String {} }",
    "../sys/std/Cargo.toml":manifest.replace("demo","std")+'\n[dependencies]\nalloc={path="../alloc"}',
    "../sys/std/src/lib.rs":"pub mod prelude { pub mod rust_2024 { pub use alloc::string::String; } }",
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}\nrustc_errors={path="../errors"}',
    "app/src/lib.rs":rs,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const f=join(src,"app/src/lib.rs"),target=m.target(f);
    const render=(body:string)=>translate(body,target,m.resolver(f,target,()=>undefined,true));
    const ts=render(rs);
    expect(ts).toContain('import type { E0799 } from "rustc_errors::E0799";');
    expect(ts).toContain("found: string,");
    expect(ts).toContain("code=E0799)]");
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    await m.writePaths(new Map([[f,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const decl=readFileSync(join(out,paths["rustc_errors::E0799"][0]),"utf8");
    expect(decl).toContain('export type E0799 = "rustc_errors::codes::E0799";');
    expect(render(rs.replace("rustc_errors::E0799","rustc_errors::*")).startsWith('import type { E0799 } from "rustc_errors::E0799";')).toBe(true);
    expect(()=>render(rs.replace("rustc_errors::E0799","rustc_errors::*").replace("code = E0799","code = Missing"))).toThrow("缺少屬性常數匯入");
    expect(render(rs.replace("E0799;","E0799 as Code;").replace("= E0799","= Code"))).toContain("E0799 as Code");
    expect(()=>render(rs.replaceAll("E0799","Other"))).toThrow("常數");
    expect(()=>render(rs.replaceAll("E0799","Hidden"))).toThrow();
    expect(()=>render(rs.replace("code = E0799","code = Missing"))).toThrow("缺少屬性常數匯入");
    expect(()=>render(rs+"\npub fn number() -> u32 { E0799 }")).toThrow("常數");
  });
});

test("standalone feature flags select imports only for the requested file and CPU",async()=>{
  const header=readFileSync("compiler/rustc_codegen_gcc/example/std_example.rs","utf8").split("\n").slice(3,6).join("\n");
  expect(header).toContain("use std::arch::x86_64::*;");
  await fixture({
    "tools/stdlib.rs":"pub mod arch { pub mod x86_64 { pub struct Vector; } }",
    "tools/demo.rs":header,
    "tools/other.rs":header,
    "tools/x86.rs":"//@ only-x86_64\n"+header,
  },async(src,out)=>{
    const args=["--root=tools/*.rs","--extern=tools:std=tools/stdlib.rs"];
    const options=sourceOptions([...args,"--feature=tools/demo.rs:master","--feature=tools/demo.rs:extra","--feature=tools/x86.rs:master"]);
    for (const arch of ["arm64","x64"]) {
      const report=await auditTargets(src,{...options.targets,arch});
      expect(report.records.map(r=>[r.file,r.path,r.status])).toEqual(arch==="arm64" ? [] :
        ["demo","x86"].map(name=>["tools/"+name+".rs","std::arch::x86_64::*","resolved"]));
      const index=moduleIndex(src,out,hostCfg(arch),undefined,undefined,undefined,undefined,undefined,undefined,options.targets);
      const flags=(file:string)=>index.resolver(join(src,file),join(out,file+".ts"),()=>undefined,true).cfg!;
      expect(flags("tools/demo.rs").has("feature=extra")).toBe(true);
      expect(flags("tools/other.rs").has("feature=master")).toBe(false);
    }
    await expect(auditTargets(src,{...options.targets,features:["tools/missing.rs:extra"]})).rejects.toThrow("未知 feature 目標");
  });
});

test("disabling root defaults switches imports before optional dependency activation",async()=>{
  const flag="--no-default-features=demo";
  expect(isSourceOption(flag)).toBe(true);
  await fixture({
    "Cargo.toml":manifest+`
[dependencies]
support={version="1",optional=true}
[features]
default=["master"]
master=["dep:support","support/modern"]`,
    "src/lib.rs":`mod context { pub fn new_array_type() {} }
      #[cfg(not(feature="master"))] fn extract() { use crate::context::new_array_type; }
      #[cfg(feature="master")] use support::Modern;
      #[cfg(feature="default")] pub struct Default;`,
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\n[features]\nmodern=[]',
    "../support/src/lib.rs":'#[cfg(feature="modern")] pub struct Modern;',
  },async(src,out)=>{
    const file=join(src,"src/lib.rs");
    const make=(...args:string[])=>moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../support")],
      undefined,undefined,undefined,sourceOptions(args).targets);
    for (const args of [[],[flag],[flag,"--feature=demo:master"],["--feature=demo:default",flag]]) {
      const index=make(...args),modern=args.length!==1;
      expect(index.audit().records.map(r=>r.path)).toEqual([modern ? "support::Modern" : "crate::context::new_array_type"]);
      expect(index.resolvePath(file,["support","Modern"])?.kind).toBe(modern ? "struct" : undefined);
      expect(index.resolvePath(file,["crate","Default"])?.kind).toBe(!args.length || args.includes("--feature=demo:default") ? "struct" : undefined);
    }
    expect(()=>make("--no-default-features=support")).toThrow("未知 --no-default-features 目標");
  });
});

test("another crate can request default features disabled at the root",async()=>{
  await fixture({
    "base/Cargo.toml":manifest.replace("demo","base")+'\n[features]\ndefault=["modern"]\nmodern=[]',
    "base/src/lib.rs":'#[cfg(feature="modern")] pub struct Modern;',
    "demo/Cargo.toml":manifest+'\n[dependencies]\nbase={path="../base"}',
    "demo/src/lib.rs":"use base::Modern;",
  },async(src)=>{
    const report=await auditTargets(src,{noDefaultFeatures:["demo","base"]});
    expect(report.records.map(r=>[r.path,r.status])).toEqual([["base::Modern","resolved"]]);
  });
});

test("cfg removes the GCC SIMD statement and its local Signedness glob together",async()=>{
  const simd=readFileSync("compiler/rustc_codegen_gcc/src/intrinsic/simd.rs","utf8");
  const header=simd.match(/#\[cfg\(feature = "master"\)\]\s+use rustc_abi::Signedness;/)![0];
  const branch=simd.match(/#\[cfg\(feature = "master"\)\]\s+if name == sym::simd_cast [\s\S]*?\n    \}/)![0];
  expect(branch).toContain("use Signedness::*;");
  await fixture({
    "abi/Cargo.toml":manifest.replace("demo","rustc_abi"),
    "abi/src/lib.rs":"pub enum Signedness { Unsigned, Signed }",
    "gcc/Cargo.toml":manifest+'\n[dependencies]\nrustc_abi={path="../abi"}\n[features]\ndefault=["master"]\nmaster=[]',
    "gcc/src/lib.rs":header+"\nfn simd() { "+branch+"\nuse rustc_abi::Signedness as Kept; }",
  },async src=>{
    for (const enabled of [false,true]) {
      const audit=await auditTargets(src,{noDefaultFeatures:enabled ? [] : ["demo"]});
      expect(audit.records.map(r=>r.path)).toEqual(enabled ?
        ["rustc_abi::Signedness","Signedness::*","rustc_abi::Signedness"] : ["rustc_abi::Signedness"]);
      expect(audit.records.every(r=>r.status==="resolved")).toBe(true);
    }
  });
});

test("cfg controls the entire if chain while preserving following imports",()=>{
  const rs=`fn test() {
    #[cfg_attr(unix, cfg(feature="on"))]
    if test!{value} { use a::First; }
    // conditional
    else if let Item { field } = next() { use b::Second; }
    else { use c::Third; }
    use d::Last;
  }`;
  for (const discovery of [false,true]) {
    const tokens=rustTokens(rs,!discovery);
    expect(configure(tokens,new Set(["unix"]),discovery)).toEqual(rustTokens("fn test() { use d::Last; }"));
    expect(configure(tokens,new Set(["unix","feature=on"]),discovery).filter(t=>t==="use")).toHaveLength(4);
  }
});

test("isolated solver roots keep transitive defaults off until another selected crate requests them",async()=>{
  const imports=readFileSync("compiler/rustc_next_trait_solver/src/solve/eval_ctxt/solver_region_constraints.rs","utf8")
    .split("\n").slice(2,7).filter(line=>!line.includes("inherent")).join("\n");
  const solver="rustc_next_trait_solver",ir="rustc_type_ir",data="rustc_data_structures";
  const pkg=(name:string)=>manifest.replace("demo",name);
  const nightly='\n[features]\ndefault=["nightly"]\nnightly=[]';
  await fixture({
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_next_trait_solver={path="../solver"}',
    "app/src/lib.rs":"pub struct Other;",
    "app/build.rs":"use crate::Missing;",
    "solver/Cargo.toml":pkg(solver)+`
[dependencies]
rustc_type_ir={path="../ir",default-features=false}
rustc_data_structures={path="../data",optional=true}
[features]
default=["nightly"]
nightly=["dep:rustc_data_structures","rustc_type_ir/nightly"]`,
    "solver/src/lib.rs":imports,
    "ir/Cargo.toml":pkg(ir)+nightly,
    "ir/src/lib.rs":'#[cfg(not(feature="nightly"))] pub mod region_constraint { pub struct TransitiveRelationBuilder; }',
    "data/Cargo.toml":pkg(data),
    "data/src/lib.rs":"pub mod transitive_relation { pub struct TransitiveRelationBuilder; }",
  },async(src,out)=>{
    const root="--crate-root="+solver,noDefault="--no-default-features="+solver;
    expect(isSourceOption(root)).toBe(true);
    const options=sourceOptions([root,noDefault]);
    const report=await auditTargets(src,options.targets);
    expect(report.records.map(r=>[r.path,r.status,r.detail])).toEqual([
      ["rustc_type_ir::region_constraint::TransitiveRelationBuilder","resolved","ir/src/lib.rs"]]);
    expect(report.outside.sort()).toEqual(["app/build.rs","app/src/lib.rs","data/src/lib.rs"]);
    const index=moduleIndex(src,out,undefined,undefined,undefined,[],undefined,undefined,undefined,options.targets);
    expect(()=>index.resolvePath(join(src,"app/src/lib.rs"),["Other"])).toThrow("依賴");
    for (const args of [[root],[root,noDefault,"--crate-root=demo"]]) {
      const enabled=await auditTargets(src,sourceOptions(args).targets);
      expect(enabled.records.filter(r=>r.file==="solver/src/lib.rs").map(r=>r.detail)).toEqual(["data/src/lib.rs"]);
    }
    await expect(auditTargets(src,{crateRoots:["missing"]})).rejects.toThrow("未知 --crate-root");
  });
});

test("scoped translation preserves unrelated generated files and excludes inactive crates",async()=>{
  const body="pub struct Measurement { pub measurement_name: bool, pub measurement_enabled: bool, pub measurement_verified: bool }";
  await fixture({
    "one/Cargo.toml":manifest,
    "one/src/lib.rs":body,
    "two/Cargo.toml":manifest.replace("demo","other"),
    "two/src/lib.rs":"invalid",
  },async(src,out)=>{
    const other=join(out,"two/src/lib.ts");
    const keep="// Generated by rc2ts.\nexport const keep = true;\n";
    await Bun.write(other,keep);
    const result=await translateTree(src,out,"arm64",sourceOptions(["--crate-root=demo"]));
    expect(result.errors).toEqual([]);
    expect(result.written).toBe(1);
    expect(await Bun.file(other).text()).toBe(keep);
  });
});

test("cfg on a block controls its imports independently of cfg! in the outer expression",()=>{
  const rs=readFileSync("compiler/rustc_abi/src/layout.rs","utf8");
  const block=rs.match(/#\[cfg\(feature = "randomize"\)\]\s+\{\s+use rand::SeedableRng;[\s\S]*?optimizing\.shuffle\(&mut rng\);\s+\}/)![0];
  const tokens=rustTokens('fn layout() { if cfg!(feature="randomize") { '+block+' } use other::Kept; }');
  for (const discovery of [false,true]) {
    expect(configure(tokens,new Set(),discovery)).toEqual(rustTokens('fn layout() { if cfg!(feature="randomize") {} use other::Kept; }'));
    expect(configure(tokens,new Set(["feature=randomize"]),discovery).filter(t=>t==="use")).toHaveLength(3);
  }
});

test("diagnostic tuple variants validate derive helpers and preserve imported field lifetimes",async()=>{
  const rs=readFileSync("compiler/rustc_ty_utils/src/diagnostics.rs","utf8");
  const group=readFileSync("compiler/rustc_ty_utils/src/consts.rs","utf8").split("\n")
    .find(line=>line.startsWith("use crate::diagnostics::{"))!;
  const examples=["BorrowNotSupported","BlockNotSupported","ArrayNotSupported","OperationNotSupported"];
  const consumer=["use rustc_span::Span;",group,"pub struct SharedDiagnostic { pub diagnostic: GenericConstantTooComplex }",
    ...examples.map(v=>`pub fn build_${v}(span: Span) -> GenericConstantTooComplexSub { GenericConstantTooComplexSub::${v}(span) }`)].join("\n");
  const pkg=(name:string)=>manifest.replace("demo",name);
  await fixture({
    "errors/Cargo.toml":pkg("rustc_errors"),
    "errors/src/lib.rs":"pub mod codes;",
    "errors/src/codes.rs":"pub const E0792: u32 = 792;",
    "macros/Cargo.toml":pkg("rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`#[proc_macro_derive(Diagnostic, attributes(diag, primary_span, label, note, help, subdiagnostic))]
pub fn derive_diag() {}
#[proc_macro_derive(Subdiagnostic, attributes(label, primary_span))]
pub fn derive_sub() {}`,
    "span/Cargo.toml":pkg("rustc_span"),
    "span/src/lib.rs":"pub struct Span(u64);",
    "middle/Cargo.toml":pkg("rustc_middle"),
    "middle/src/lib.rs":"pub mod ty;",
    "middle/src/ty.rs":"pub struct Ty<'tcx>(&'tcx str); pub struct GenericArg<'tcx>(&'tcx str);",
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}\nrustc_errors={path="../errors"}\nrustc_middle={path="../middle"}',
    "app/src/lib.rs":"mod diagnostics; mod consts;",
    "app/src/consts.rs":consumer,
    "app/src/diagnostics.rs":rs,
  },async(src,out)=>{
    const m=moduleIndex(src,out),f=join(src,"app/src/diagnostics.rs"),target=m.target(f);
    const render=(body:string)=>translate(body,target,m.resolver(f,target,()=>undefined,true));
    const ts=render(rs);
    expect(ts).toContain("query_ty: Ty<$tcx>");
    expect(ts).toContain("arg: GenericArg<$tcx>");
    expect(ts).toContain('// #[label("borrowing is not supported in generic constants")]');
    expect(ts).toContain("// #[primary_span]\n    BorrowNotSupported: (v: Span) => ({ v0: v })");
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    await Bun.write(target,ts);
    const variants=(await import(target)).GenericConstantTooComplexSub;
    const span={text:"型別 🧑🏽‍💻"};
    const names=[...rs.matchAll(/(\w+)\(#\[primary_span\] Span\)/g)].map(m=>m[1]);
    expect(Object.keys(variants)).toEqual(names);
    for (const [i,name] of names.entries()) expect(variants[name](span)).toEqual({["v"+i]:span});
    const file=join(src,"app/src/consts.rs"),dest=m.target(file);
    const body=translate(consumer,dest,m.resolver(file,dest,dep=>dep===f ? ts : undefined,true));
    expect(body).toContain('import { type GenericConstantTooComplex, GenericConstantTooComplexSub } from "./diagnostics";');
    expect(similarity(consumer,body)).toBeGreaterThanOrEqual(0.6);
    await Bun.write(dest,body);
    const api=await import(dest);
    for (const name of examples) expect(api["build_"+name](span)).toEqual(variants[name](span));
    expect(()=>render(rs.replace('#[label("borrowing','#[help("borrowing'))).toThrow("欄位屬性");
    expect(()=>render(rs.replace("Supported(#[primary_span]","Supported(#[missing]"))).toThrow("欄位屬性");
    expect(()=>render(rs.replace("query_ty: Ty<'tcx>","query_ty: Ty<'other>"))).toThrow("未宣告的生命週期");
    expect(()=>render(rs.replace("query_ty: Ty<'tcx>","query_ty: &'tcx str"))).toThrow("未保留生命週期");
  });
});

test("grouped derive imports preserve multiline enum helpers, unit fields and standard vectors",async()=>{
  const rs=readFileSync("compiler/rustc_query_impl/src/diagnostics.rs","utf8");
  const pkg=(name:string)=>manifest.replace("demo",name);
  await fixture({
    "errors/Cargo.toml":pkg("rustc_errors"),
    "errors/src/lib.rs":"pub mod codes;",
    "errors/src/codes.rs":"pub const E0391: u32 = 391;",
    "macros/Cargo.toml":pkg("rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`#[proc_macro_derive(Diagnostic, attributes(diag, primary_span, note, help, subdiagnostic))]
pub fn derive_diag() {}
#[proc_macro_derive(Subdiagnostic, attributes(help, note, primary_span))]
pub fn derive_sub() {}`,
    "span/Cargo.toml":pkg("rustc_span"),
    "span/src/lib.rs":"pub struct Span(u64); pub struct Symbol(u32);",
    "structures/Cargo.toml":pkg("rustc_structures"),
    "structures/src/lib.rs":"pub struct Limit(pub usize);",
    "../sys/alloc/Cargo.toml":pkg("alloc"),
    "../sys/alloc/src/lib.rs":"pub mod string { pub struct String {} } pub mod vec { pub struct Vec<T>(T); }",
    "../sys/std/Cargo.toml":pkg("std")+'\n[dependencies]\nalloc={path="../alloc"}',
    "../sys/std/src/lib.rs":"pub mod prelude { pub mod rust_2024 { pub use alloc::string::String; pub use alloc::vec::Vec; } }",
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}\nrustc_errors={path="../errors"}\nrustc_structures={path="../structures"}',
    "app/src/lib.rs":"mod diagnostics;",
    "app/src/diagnostics.rs":rs,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const file=join(src,"app/src/diagnostics.rs"),target=m.target(file);
    const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type { Diagnostic, Subdiagnostic } from "derive:rustc_macros";');
    expect(ts).toContain("cycle_stack: Vec<CycleStack>");
    expect(ts).toContain("stack_count: StackCountValue");
    expect(ts).toContain("note_span: undefined");
    expect(ts).toContain("//          and <https://rustc-dev-guide");
    expect(()=>render(rs.replace('#[note("type aliases','#[diag("type aliases'))).toThrow("欄位屬性");
    expect(()=>render(rs.replace("Vec<CycleStack>","Unknown<CycleStack>"))).toThrow("泛型");
    expect(()=>render(rs.replace('diag("queries overflow the depth limit!")','diag(missing)'))).toThrow("屬性字串");
    const unicode=render(rs.replace("type aliases cannot be recursive","多行\n🧑🏽‍💻\u2028alert(1)"));
    expect(unicode).toContain("// 🧑🏽‍💻\\u{2028}alert(1)");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect([api.Alias.Ty,api.Alias.Trait,api.StackCount.Single,api.StackCount.Multiple]).toEqual([0,1,0,1]);
  });
});

test("borrowed strings share regions with imported types and sibling fields",async()=>{
  const rs=readFileSync("compiler/rustc_monomorphize/src/diagnostics.rs","utf8");
  const consumer=`use crate::diagnostics::{AbiErrorDisabledVectorType, StaticInitializerCyclic};
pub struct ItemDiagnostics<'a> {
    pub first: AbiErrorDisabledVectorType<'a>,
    pub second: StaticInitializerCyclic<'a>,
}`;
  const qualified=consumer.replace("diagnostics::{AbiErrorDisabledVectorType, StaticInitializerCyclic}","diagnostics")
    .replace("first: AbiError","first: diagnostics::AbiError").replace("second: Static","second: diagnostics::Static");
  const pkg=(name:string)=>manifest.replace("demo",name);
  await fixture({
    "macros/Cargo.toml":pkg("rustc_macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`#[proc_macro_derive(Diagnostic, attributes(diag, primary_span, note, help, label))]
pub fn derive_diag() {}`,
    "span/Cargo.toml":pkg("rustc_span"),
    "span/src/lib.rs":"pub struct Span(u64); pub struct Symbol(u32);",
    "middle/Cargo.toml":pkg("rustc_middle"),
    "middle/src/lib.rs":"pub mod ty;",
    "middle/src/ty.rs":"pub struct Ty<'tcx>(&'tcx str); pub struct Instance<'tcx>(&'tcx str);",
    "../sys/alloc/Cargo.toml":pkg("alloc"),
    "../sys/alloc/src/lib.rs":"pub mod string { pub struct String {} } pub mod vec { pub struct Vec<T>(T); }",
    "../sys/std/Cargo.toml":pkg("std")+'\n[dependencies]\nalloc={path="../alloc"}',
    "../sys/std/src/lib.rs":"pub mod prelude { pub mod rust_2024 { pub use alloc::string::String; pub use alloc::vec::Vec; } }",
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_span={path="../span"}\nrustc_macros={path="../macros"}\nrustc_middle={path="../middle"}',
    "app/src/lib.rs":"mod diagnostics; mod consumer; mod qualified;",
    "app/src/qualified.rs":qualified,
    "app/src/consumer.rs":consumer,
    "app/src/diagnostics.rs":rs,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const file=join(src,"app/src/diagnostics.rs"),target=m.target(file);
    const render=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("required_feature: str<$a>");
    expect(ts).toContain("ty: Ty<$a>");
    expect(ts).toContain("head: str<$a>,\n    target: str<$a>");
    expect(()=>render(rs.replace("head: &'a str","head: &'other str"))).toThrow("未宣告的生命週期");
    expect(()=>render(rs.replace("head: &'a str","head: String"))).toThrow("未保留生命週期");
    expect(()=>render("use rustc_span::Span as str;\n"+rs)).toThrow("借用字串");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const other=join(src,"app/src/consumer.rs");
    const body=translate(consumer,m.target(other),m.resolver(other,m.target(other),dep=>dep===file ? ts : undefined,true));
    expect(similarity(consumer,body)).toBeGreaterThanOrEqual(0.6);
    expect(body).toContain("first: AbiErrorDisabledVectorType<$a>");
    const q=join(src,"app/src/qualified.rs");
    const project=(s:string)=>translate(s,m.target(q),m.resolver(q,m.target(q),dep=>dep===file ? ts : undefined,true));
    const projected=project(qualified);
    expect(similarity(qualified,projected)).toBeGreaterThanOrEqual(0.6);
    expect(projected).toContain("second: diagnostics.StaticInitializerCyclic<$a>");
    const mutable=qualified.replace("ItemDiagnostics<'a>","ItemDiagnostics<'slot, 'a>")
      .replaceAll(": diagnostics::",": &'slot mut diagnostics::");
    const slots=project(mutable);
    expect(slots).toContain("first: mut<diagnostics.AbiErrorDisabledVectorType<$a>, $slot>");
    expect(slots).toContain("second: mut<diagnostics.StaticInitializerCyclic<$a>, $slot>");
    expect(slots).toContain('import type { mut } from "@rc2ts/compat"');
    expect(()=>project(mutable.replace("Cyclic<'a>","Cyclic<'other>"))).toThrow("未宣告的生命週期");
    expect(()=>project(qualified.replace("Cyclic<'a>","Cyclic<'a, 'a>"))).toThrow("結構生命週期");
    expect(()=>project(qualified.replace("Cyclic<'a>","Cyclic<'other>"))).toThrow("未宣告的生命週期");
    const {StartNotFound}=await import(target);
    expect(new StartNotFound()).not.toBe(new StartNotFound());
  });
});

test("renamed record imports verify forwarded lifetime order and reject stale providers",async()=>{
  const source=`pub struct RelatedBorrowedStrings<'left, 'right> {
    pub left_head: &'left str,
    pub left_tail: &'left str,
    pub right_head: &'right str,
    pub right_tail: &'right str,
}`;
  const facade="pub use crate::source::RelatedBorrowedStrings as BorrowedPair;";
  const consumer=`use crate::facade::BorrowedPair as Pair;
pub struct SharedBorrowedStrings<'a, 'b> {
    pub first: Pair<'a, 'b>,
    pub second: Pair<'b, 'a>,
    pub fixed: Pair<'static, 'b>,
}`;
  const glob=consumer.replace("BorrowedPair as Pair","*").replaceAll("Pair<","BorrowedPair<");
  await fixture({
    "app/Cargo.toml":manifest,
    "app/src/lib.rs":"mod source; mod facade; mod consumer; mod glob;",
    "app/src/source.rs":source,
    "app/src/facade.rs":facade,
    "app/src/consumer.rs":consumer,
    "app/src/glob.rs":glob,
  },async(src,out)=>{
    const m=moduleIndex(src,out),files=new Map<string,string>();
    const path=(name:string)=>join(src,"app/src/"+name+".rs");
    function render(name:string,rs:string) {
      const file=path(name),target=m.target(file);
      return translate(rs,target,m.resolver(file,target,dep=>files.get(dep),true));
    }
    const ts=render("source",source);
    files.set(path("source"),ts);
    const forwarded=render("facade",facade);
    files.set(path("facade"),forwarded);
    const result=render("consumer",consumer);
    expect(result).toContain("first: Pair<$a, $b>");
    expect(result).toContain("second: Pair<$b, $a>");
    expect(result).toContain("fixed: Pair<unknown, $b>");
    expect(render("glob",glob)).toContain("first: BorrowedPair<$a, $b>");
    expect(()=>render("consumer",consumer.replace("Pair<'a, 'b>","Pair<'a>"))).toThrow("結構生命週期");
    files.set(path("source"),"/*\n"+ts+"\n*/");
    expect(()=>render("consumer",consumer)).toThrow("結構生命週期");
    files.set(path("source"),ts.replace("$left = unknown, $right = unknown","$right = unknown, $left = unknown"));
    expect(()=>render("consumer",consumer)).toThrow("結構生命週期");
    files.set(path("source"),ts);
    files.set(path("facade"),forwarded.replace("./source","./unrelated"));
    expect(()=>render("consumer",consumer)).toThrow("結構轉送");
  });
});

function mirSignatures(grouped:boolean) {
  const rs=readFileSync("compiler/rustc_mir_transform/src/pass_manager.rs","utf8");
  const signatures=["MirPass","MirLint"].map(name=>{
    const head=rs.match(new RegExp("^pub\\(super\\) trait "+name+".*$","m"))![0];
    const method=rs.slice(rs.indexOf(head)).match(/^    fn run_\w+\(.*;$/m)![0];
    return head+"\n"+method+"\n}";
  });
  const uses=grouped ? rs.match(/^use rustc_middle::mir::.*\nuse rustc_middle::ty::TyCtxt;/m)![0]
    : "use rustc_middle::mir::Body;\nuse rustc_middle::ty::TyCtxt;";
  return [uses,...signatures].join("\n");
}

test("MIR pass and lint imports distinguish mutable slots from shared bodies",async()=>{
  const input=mirSignatures(false);
  await fixture({
    "middle/Cargo.toml":manifest.replace("demo","rustc_middle"),
    "middle/src/lib.rs":"pub mod mir; pub mod ty;",
    "middle/src/mir.rs":"pub struct Body<'tcx>(&'tcx str);",
    "middle/src/ty.rs":"pub struct TyCtxt<'tcx>(&'tcx str);",
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_middle={path="../middle"}',
    "app/src/lib.rs":"mod pass_manager;",
    "app/src/pass_manager.rs":input,
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"app/src/pass_manager.rs"),target=m.target(file);
    const render=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(input);
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("body: { value: Body<$tcx> }");
    expect(ts).toContain("body: Body<$tcx>");
    expect(ts).not.toContain("@rc2ts/compat");
    expect(()=>render(input.replace("&mut Body","&mut Missing"))).toThrow();
    expect(()=>render(input.replace("&mut Body","&'other mut Body"))).toThrow("未宣告的生命週期");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    expect(Object.keys(await import(target))).toEqual([]);
  });
});

test("MIR signature imports keep the complete mixed group and type-only companion",async()=>{
  const input=mirSignatures(true);
  await fixture({
    "middle/Cargo.toml":manifest.replace("demo","rustc_middle"),
    "middle/src/lib.rs":"pub mod mir; pub mod ty;",
    "middle/src/mir/mod.rs":"mod syntax; mod pretty; pub use syntax::*; pub use pretty::MirDumper; pub struct Body<'tcx>(&'tcx str);",
    "middle/src/mir/syntax.rs":"pub enum AnalysisPhase { Initial = 0, PostCleanup = 1 } pub enum RuntimePhase { Initial = 0, Optimized = 1 } pub enum MirPhase { Analysis(AnalysisPhase), Runtime(RuntimePhase) }",
    "middle/src/mir/pretty.rs":"pub struct MirDumper<'a,'tcx>(&'a str,&'tcx str);",
    "middle/src/ty.rs":"pub struct TyCtxt<'tcx>(&'tcx str);",
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_middle={path="../middle"}',
    "app/src/lib.rs":"mod pass_manager;",
    "app/src/pass_manager.rs":input,
  },async(src,out)=>{
    const m=moduleIndex(src,out),file=join(src,"app/src/pass_manager.rs"),target=m.target(file);
    const ts=translate(input,target,m.resolver(file,target,()=>undefined,true));
    expect(ts).toContain('import type { AnalysisPhase, Body, MirDumper, MirPhase, RuntimePhase } from "rustc_middle/mir"');
    expect(ts).toContain("body: mut<Body<$tcx>>");
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(0.6);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const config=join(out,"tsconfig.json");
    const paths=()=>JSON.parse(readFileSync(config,"utf8")).compilerOptions.paths;
    const moduleText=(name:string)=>readFileSync(join(out,paths()[name][0]),"utf8");
    expect(moduleText("rustc_middle/mir")).toContain('export type * from "types/rustc_middle/mir"');
    expect(moduleText("types/rustc_middle/mir")).toContain("MirDumper");
    const companion=join(out,"app/src",ts.match(/from "(\.\/@[a-f0-9]+)"/)![1]+".d.ts");
    expect(readFileSync(companion,"utf8")).toContain('export type { mut } from "@rc2ts/compat"');
    const rebuild=async()=>{
      const next=moduleIndex(src,out);
      const output=translate(input,target,next.resolver(file,target,()=>undefined,true));
      await Bun.write(target,output);
      await next.writePaths(new Map([[file,output]]),true);
      return output;
    };
    expect(await rebuild()).toBe(ts);
    await Bun.write(companion,"// manually maintained");
    const collision=moduleIndex(src,out);
    const alternate=translate(input,target,collision.resolver(file,target,()=>undefined,true));
    expect(alternate).not.toBe(ts);
    expect(readFileSync(companion,"utf8")).toBe("// manually maintained");
    expect(()=>translate(input.replace("Body<'tcx>","Body<'tcx, 'tcx>"),target,
      m.resolver(file,target,()=>undefined,true))).toThrow("型別參數");
    expect(Object.keys(await import(target))).toEqual([]);
  });
});

test("transparent integer tables verify expanded constants and restricted glob reexports",async()=>{
  const rs=readFileSync("compiler/rustc_codegen_llvm/src/llvm/metadata_kind.rs","utf8");
  const rows=[...rs.matchAll(/FIXED_MD_KIND\((\w+), (\d+)\)/g)];
  const wrapper=readFileSync("compiler/rustc_llvm/llvm-wrapper/RustWrapper.cpp","utf8");
  expect(rows.map(row=>row[0])).toEqual(wrapper.match(/^FIXED_MD_KIND\(MD_\w+, \d+\)/gm)!);
  const ids=["MD_dbg","MD_kcfi_type","MD_alias_scope","MD_noalias_addrspace"];
  const client="use crate::llvm;\n"+ids.map(id=>
    "pub fn get_"+id+"() -> llvm::MetadataKindId { llvm::"+id+" }").join("\n");
  const mixed=client.replace("llvm;","llvm::{self, *};").replaceAll("{ llvm::","{ ");
  const aliased=mixed.replace("{self,","{self as ll,").replaceAll("-> llvm::","-> ll::");
  const direct="use crate::llvm::{MetadataKindId, MD_dbg as DebugKind, MD_type};\n"+
    "pub fn debug_kind() -> MetadataKindId { DebugKind }\npub fn type_kind() -> MetadataKindId { MD_type }";
  await fixture({
    "../sys/core/Cargo.toml":manifest.replace("demo","core"),
    "../sys/core/src/lib.rs":"pub mod ffi;",
    "../sys/core/src/ffi/mod.rs":"mod primitives; pub use primitives::*;",
    "../sys/core/src/ffi/primitives.rs":"pub type c_uint = u32;",
    "libc/Cargo.toml":manifest.replace("demo","libc"),
    "libc/src/lib.rs":"pub use core::ffi::c_uint; pub type Other = u32;",
    "app/Cargo.toml":manifest+'\n[dependencies]\nlibc={path="../libc"}',
    "app/src/lib.rs":"pub mod llvm; mod client; mod direct; mod other; mod mixed; mod aliased;",
    "foreign/Cargo.toml":manifest.replace("demo","foreign")+'\n[dependencies]\ndemo={path="../app"}',
    "foreign/src/lib.rs":"use demo::llvm::MD_dbg;",
    "app/src/other.rs":rs.replaceAll("MetadataKindId","OtherId").replaceAll("fixed_kinds","values")
      .replaceAll("declare_fixed_metadata_kinds","constants").replaceAll("FIXED_MD_KIND","ROW")
      .replace("MD_dbg, 0","First, 4294967295").replace("libc::c_uint","libc::c_uint as Scalar").replace("(c_uint)","(Scalar)"),
    "app/src/llvm/mod.rs":"mod metadata_kind; pub(crate) use self::metadata_kind::*;",
    "app/src/llvm/metadata_kind.rs":rs,
    "app/src/client.rs":client,
    "app/src/mixed.rs":mixed,
    "app/src/aliased.rs":aliased,
    "app/src/direct.rs":direct,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const file=join(src,"app/src/llvm/metadata_kind.rs"),target=m.target(file);
    const emit=(source:string)=>translate(source,target,m.resolver(file,target,()=>undefined,true));
    const ts=emit(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("MD_tbaa = FIXED_MD_KIND(1)");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect(Object.keys(api).length).toBe(rows.length);
    for (const [,id,n] of rows) expect(api[id]).toBe(Number(n));
    const consumer=(name:string,body:string,provider=ts)=>{
      const f=join(src,"app/src/"+name+".rs");
      return translate(body,m.target(f),m.resolver(f,m.target(f),dep=>dep===file ? provider : undefined,true));
    };
    const other=join(src,"app/src/other.rs");
    const renamed=translate(readFileSync(other,"utf8"),m.target(other),m.resolver(other,m.target(other),()=>undefined,true));
    expect(renamed).toContain("export const First = ROW(4294967295)");
    expect(renamed).toContain("export type OtherId = Scalar");
    const foreign=join(src,"foreign/src/lib.rs");
    expect(()=>translate(readFileSync(foreign,"utf8"),m.target(foreign),
      m.resolver(foreign,m.target(foreign),dep=>dep===file ? ts : undefined,true))).toThrow("不可見");
    const linked=consumer("client",client);
    expect(linked).toContain('import * as llvm from "./llvm/metadata_kind"');
    expect(similarity(client,linked)).toBeGreaterThanOrEqual(0.6);
    const named=consumer("direct",direct);
    expect(named).toContain("MD_dbg as DebugKind");
    for (const [name,source,alias] of [["mixed",mixed,"llvm"],["aliased",aliased,"ll"]]) {
      const projected=consumer(name,source);
      expect(projected.match(/^import .*$/gm)).toEqual(['import * as '+alias+' from "./llvm/metadata_kind";']);
      expect(similarity(source,projected)).toBeGreaterThanOrEqual(0.6);
      const path=join(out,"app/src/"+name+".ts");
      await Bun.write(path,projected);
      const getters=await import(path);
      for (const id of ids) expect(getters["get_"+id]()).toBe(api[id]);
    }
    expect(consumer("mixed",mixed.replace("self, *","self, *, MD_type as MD_dbg"))).toContain("return MD_dbg;");
    expect(()=>consumer("mixed","use crate::other::*;\n"+mixed)).toThrow("萬用匯入名稱衝突");
    expect(()=>consumer("mixed",mixed,ts.replace("FIXED_MD_KIND(0)","FIXED_MD_KIND(1)"))).toThrow("常數表與來源不符");
    for (const [name,text] of [["client",linked],["direct",named]]) await Bun.write(join(out,"app/src/"+name+".ts"),text);
    const calls=await import(join(out,"app/src/client.ts"));
    for (const id of ids) expect(calls["get_"+id]()).toBe(api[id]);
    const methods=await import(join(out,"app/src/direct.ts"));
    expect([methods.debug_kind(),methods.type_kind()]).toEqual([0,19]);
    expect(()=>consumer("client",client,ts.replace("FIXED_MD_KIND(0)","FIXED_MD_KIND(1)"))).toThrow("常數表與來源不符");
    const narrowFlags=hostCfg();
    narrowFlags.delete("target_c_int=i32");
    narrowFlags.add("target_c_int=i16");
    const narrow=moduleIndex(src,out,narrowFlags,undefined,join(src,"../sys"));
    expect(()=>translate(rs,target,narrow.resolver(file,target,()=>undefined,true))).toThrow("無號整數來源");
    expect(()=>emit(rs.replace("libc::c_uint","libc::Other as c_uint"))).toThrow("無號整數來源");
    expect(()=>emit(rs.replace("MD_dbg, 0","MD_dbg, 4294967296"))).toThrow();
    expect(()=>emit(rs.replace("MD_dbg, 0","MD_prof, 0"))).toThrow();
    expect(()=>emit(rs.replace("MetadataKindId($value)","MetadataKindId(1)"))).toThrow();
    expect(()=>emit(rs+"\nfn hidden() {}")).toThrow();
  });
});

test("crate-local named and qualified LLVM handles follow two restricted reexports",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_llvm/src/value.rs");
  const names=["Value","Type","Module","Context","Attribute","FunctionSignature"];
  const rs="use crate::llvm::{self, "+names.join(", ")+"};\n"+names.map(id=>
    "pub fn identity_"+id+"(handle: "+id+"<'_>) -> llvm::"+id+"<'_> { handle }").join("\n");
  await fixture({},async(_,out)=>{
    const index=moduleIndex("compiler",out,hostCfg("arm64"),undefined,undefined,undefined,undefined,
      undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
    const target=index.target(file);
    const render=(source:string)=>translate(source,target,index.resolver(file,target,()=>undefined,true));
    const ts=render(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("import type { llvm, "+names.join(", ")+" }");
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const read=(key:string)=>readFileSync(join(out,paths[key][0]),"utf8");
    const exports=read("crate-types/rustc_codegen_llvm/llvm");
    const api=await import(target);
    for (const id of names) {
      const key="rustc_codegen_llvm::llvm::ffi::branded::"+id;
      expect(exports).toContain('export type { '+id+' } from "type:'+key+'"');
      expect(read("type:"+key)).toContain('["'+key+'", $L0]');
      const handle={};
      expect(api["identity_"+id](handle)).toBe(handle);
    }
    expect(paths["types/rustc_codegen_llvm/llvm"]).toBeUndefined();
    expect(()=>render(rs.replace("handle: Value<'_>","handle: Value"))).toThrow("型別參數");
    expect(()=>render(rs.replace("llvm::Value<'_>","llvm::Value"))).toThrow("生命週期");
    expect(()=>render(rs.replace("use crate","pub use crate"))).toThrow();
  });
});

test("a restricted facade forwards renamed types without leaking siblings or constructors",async()=>{
  const source="use crate::facade::Alias as Local; pub fn identity(v: Local) -> Local { v }";
  const other="use renamed::facade::Alias; pub fn identity(v: Alias) -> Alias { v }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod facade; mod consumer;",
    "library/src/facade/mod.rs":"mod inner; pub(crate) use inner::Hidden as Alias;",
    "library/src/facade/inner.rs":"pub(crate) struct Hidden; pub(crate) struct Secret;",
    "library/src/consumer.rs":source,
    "app/Cargo.toml":client,
    "app/src/lib.rs":other,
  },async(src,out)=>{
    const index=moduleIndex(src,out);
    const file=join(src,"library/src/consumer.rs");
    const render=(rs:string,f=file)=>translate(rs,index.target(f),index.resolver(f,index.target(f),()=>undefined,true));
    const ts=render(source);
    expect(ts).toContain('import type { Alias as Local } from "crate-types/library/facade"');
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const exports=readFileSync(join(out,paths["crate-types/library/facade"][0]),"utf8");
    expect(exports).toContain('export type { Hidden as Alias } from "type:library::facade::inner::Hidden"');
    expect(exports).not.toContain("Secret");
    expect(()=>render(other,join(src,"app/src/lib.rs"))).toThrow("不可見");
    expect(()=>render(source.replace("Alias","Secret"))).toThrow();
    expect(()=>render(source.replace("{ v }","{ Local }"))).toThrow();
  });
});

test("SCx keeps its original grouped import across foreign types, structures and a translated table",async()=>{
  const llvm=(file:string)=>readFileSync("compiler/rustc_codegen_llvm/src/"+file+".rs","utf8");
  const context=llvm("context");
  const source=context.match(/^use crate::llvm::.*;$/m)![0]+"\n"+context.match(/pub\(crate\) struct SCx[^}]*}/)![0];
  const table=llvm("llvm/metadata_kind");
  await fixture({
    "../sys/core/Cargo.toml":manifest.replace("demo","core"),
    "../sys/core/src/lib.rs":"pub mod ffi;",
    "../sys/core/src/ffi/mod.rs":"mod primitives; pub use primitives::*;",
    "../sys/core/src/ffi/primitives.rs":"pub type c_uint = u32;",
    "libc/Cargo.toml":manifest.replace("demo","libc"),
    "libc/src/lib.rs":"pub use core::ffi::c_uint;",
    "app/Cargo.toml":manifest+'\n[dependencies]\nlibc={path="../libc"}',
    "app/src/lib.rs":"mod llvm; mod context;",
    "app/src/llvm/mod.rs":"mod ffi; mod metadata_kind; pub(crate) use self::ffi::*; pub(crate) use self::metadata_kind::*;",
    "app/src/llvm/ffi.rs":llvm("llvm/ffi"),
    "app/src/llvm/ffi/branded.rs":llvm("llvm/ffi/branded"),
    "app/src/llvm/metadata_kind.rs":table,
    "app/src/context.rs":source,
  },async(src,out)=>{
    const file=join(src,"app/src/context.rs"),provider=join(src,"app/src/llvm/metadata_kind.rs");
    const index=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const target=index.target(file);
    const ts=translate(table,index.target(provider),index.resolver(provider,index.target(provider),()=>undefined,true));
    const render=(rs:string,body=ts)=>translate(rs,target,index.resolver(file,target,dep=>dep===provider ? body : undefined,true));
    expect(()=>render(source,"")).toThrow("依賴未翻譯");
    expect(()=>render(source,ts.replace("FIXED_MD_KIND(0)","FIXED_MD_KIND(1)"))).toThrow("常數表與來源不符");
    const scx=render(source);
    expect(similarity(source,scx)).toBeGreaterThanOrEqual(0.6);
    expect(scx).toContain("import type { llvm, FunctionSignature, Metadata, MetadataKindId, Module, Type, Value }");
    expect(scx).toContain("llmod: llvm.Module<$ll>");
    expect(scx).toContain("llcx: llvm.Context<$ll>");
    expect(scx).toContain("isize_ty: Type<$ll>");
    await Bun.write(index.target(provider),ts);
    await Bun.write(target,scx);
    await index.writePaths(new Map([[file,scx],[provider,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const read=(spec:string)=>readFileSync(join(out,paths[spec][0]),"utf8");
    const exports=read("crate-types/demo/llvm");
    expect(exports).toContain('export type { Metadata } from "type:demo::llvm::ffi::Metadata"');
    expect(exports).not.toContain("BasicBlock");
    expect(exports).toContain('export type { MetadataKindId } from "demo::llvm::metadata_kind::MetadataKindId"');
    expect(read("demo::llvm::metadata_kind::MetadataKindId")).toContain("unique symbol");
    expect(paths["type:demo::llvm::metadata_kind::MetadataKindId"]).toBeUndefined();
    expect(Object.keys(await import(target))).toEqual([]);
  });
});

test("extern type imports never supply a function, static, hidden type or runtime constructor",async()=>{
  const rs="use crate::api::Node; pub fn borrow(node: &Node) -> &Node { node }";
  const external="use renamed::api::Handle; pub fn borrow(handle: &Handle) -> &Handle { handle }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod api; mod local;",
    "library/src/api.rs":'unsafe extern "C" { pub type Handle; pub(crate) type Node; type Hidden; pub fn read(); pub static STATUS: u32; }',
    "library/src/local.rs":rs,
    "app/Cargo.toml":client,
    "app/src/lib.rs":external,
  },async(src,out)=>{
    const own=join(src,"library/src/local.rs"),app=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const render=(f:string,s:string)=>translate(s,index.target(f),index.resolver(f,index.target(f),()=>undefined,true));
    const local=render(own,rs),foreign=render(app,external);
    expect(local).toContain('import type { Node } from "crate-types/library/api"');
    expect(foreign).toContain("import type { Handle }");
    await index.writePaths(new Map([[own,local],[app,foreign]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const types=readFileSync(join(out,paths["type:library::api::Handle"][0]),"utf8");
    expect(types).toContain("library::api::Handle");
    expect(types).not.toContain("Node");
    expect(types).not.toContain("Hidden");
    expect(()=>render(app,external.replaceAll("Handle","Node"))).toThrow("不可見");
    expect(()=>render(own,rs.replaceAll("Node","Hidden"))).toThrow("不可見");
    expect(()=>render(own,rs.replace("&Node","&Node<u32>"))).toThrow("型別參數");
    expect(()=>render(own,rs.replace("{ node }","{ Node }"))).toThrow("ABI");
    for (const id of ["read","STATUS"]) expect(()=>render(own,"use crate::api::"+id+";")).toThrow("ABI");
  });
});

test("LLVM foreign types with different defining visibility share one restricted namespace",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_llvm/src/back/owned_target_machine.rs");
  const names=["TargetMachine","MCSubtargetInfo","DiagnosticInfo","DiagnosticHandler","SMDiagnostic","Metadata"];
  const rs="use crate::llvm;\n"+names.map(id=>
    "pub fn borrow_"+id+"(value: &llvm::"+id+") -> &llvm::"+id+" { value }").join("\n");
  await fixture({},async(_,out)=>{
    const index=moduleIndex("compiler",out,hostCfg("x64"),undefined,undefined,undefined,undefined,
      undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
    const target=index.target(file);
    const ts=translate(rs,target,index.resolver(file,target,()=>undefined,true));
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type * as llvm from "crate-types/rustc_codegen_llvm/llvm"');
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["types/rustc_codegen_llvm/llvm"]).toBeUndefined();
    const key="type:rustc_codegen_llvm::llvm::ffi::";
    expect(paths[key+"TargetMachine"][0]).toEndWith("/ffi.types.d.ts");
    expect(paths[key+"Metadata"][0]).toEndWith("/ffi.crate.types.d.ts");
    const api=await import(target);
    for (const id of names) {
      const handle={};
      expect(api["borrow_"+id](handle)).toBe(handle);
    }
  });
});

test("a restricted reexport shares a public type identity without publishing the restricted alias",async()=>{
  const local="use crate::facade::{self, Alias}; pub fn identity(value: &Alias) -> &facade::Alias { value }";
  const external="use renamed::api::Handle; pub fn identity(value: &Handle) -> &Handle { value }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod api; pub mod facade; mod consumer;",
    "library/src/api.rs":'unsafe extern "C" { pub type Handle; }',
    "library/src/facade.rs":"pub(crate) use crate::api::Handle as Alias;",
    "library/src/consumer.rs":local,
    "app/Cargo.toml":client,
    "app/src/lib.rs":external,
  },async(src,out)=>{
    const own=join(src,"library/src/consumer.rs"),app=join(src,"app/src/lib.rs");
    const index=moduleIndex(src,out);
    const render=(f:string,s:string)=>translate(s,index.target(f),index.resolver(f,index.target(f),()=>undefined,true));
    const ts=render(own,local),other=render(app,external);
    expect(ts).toContain('import type { Alias } from "crate-types/library/facade"');
    expect(ts).toContain('import type * as facade from "crate-types/library/facade"');
    await index.writePaths(new Map([[own,ts],[app,other]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const spec="type:library::api::Handle";
    const facade=readFileSync(join(out,paths["crate-types/library/facade"][0]),"utf8");
    expect(facade).toContain('export type { Handle as Alias } from "'+spec+'"');
    expect(paths["types/library/facade"]).toBeUndefined();
    expect(paths["type:library::facade::Alias"]).toBeUndefined();
    expect(()=>render(app,external.replace("api::Handle","facade::Alias as Handle"))).toThrow("不可見");
    expect(()=>render(own,local.replace("use crate","pub use crate"))).toThrow();
  });
});

test("checked tuple constants expand both macros and preserve exact unsigned casts",async()=>{
  const rs=readFileSync("compiler/rustc_codegen_llvm/src/debuginfo/dwarf_const.rs","utf8");
  const entries=[
    ["DW_TAG_const_type","0x26"],["DW_LANG_Rust","0x001c"],["DW_ATE_boolean","0x02"],
    ["DW_ATE_float","0x04"],["DW_ATE_signed_char","0x06"],["DW_ATE_signed","0x05"],
    ["DW_ATE_unsigned","0x07"],["DW_ATE_UTF","0x10"],["DW_OP_deref","0x06"],["DW_OP_plus_uconst","0x23"],
  ];
  const dependency=`macro_rules! rows {
    ($ty:ident($width:ty) { $($id:ident = $n:expr),+ }) => {
      pub struct $ty(pub $width);
      $(pub const $id: $ty = $ty($n);)+
    };
  }
  rows!(Code(u16) { ${entries.map(([name,n])=>name+" = "+n).join(", ")} });`;
  const consumer="use crate::codes::{DW_LANG_Rust as Language, DW_OP_deref};\n"+
    "pub fn language() -> u32 { Language }\npub fn operation() -> u64 { DW_OP_deref }";
  await fixture({
    "../sys/core/Cargo.toml":manifest.replace("demo","core"),
    "../sys/core/src/lib.rs":"pub mod ffi;",
    "../sys/core/src/ffi/mod.rs":"mod primitives; pub use primitives::*;",
    "../sys/core/src/ffi/primitives.rs":"pub type c_uint = u32;",
    "libc/Cargo.toml":manifest.replace("demo","libc"),
    "libc/src/lib.rs":"pub use core::ffi::c_uint;",
    "app/Cargo.toml":manifest+'\n[dependencies]\nlibc={path="../libc"}\ngimli={package="codes",version="1"}',
    "app/src/lib.rs":"mod codes; mod client;",
    "app/src/codes.rs":rs,
    "app/src/client.rs":consumer,
    "../pkg/Cargo.toml":manifest.replace("demo","codes")+'\nversion="1.0.0"',
    "../pkg/src/lib.rs":"pub mod constants;",
    "../pkg/src/constants.rs":dependency,
  },async(src,out)=>{
    const file=join(src,"app/src/codes.rs"),client=join(src,"app/src/client.rs");
    const make=()=>moduleIndex(src,out,undefined,undefined,join(src,"../sys"),[join(src,"../pkg")]);
    const index=make(),target=index.target(file);
    const render=(body:string,m=index)=>translate(body,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect(Object.keys(api).length).toBe(16);
    for (const [id,n] of entries) expect(api[id]).toBe(id.startsWith("DW_OP_") ? BigInt(n) : Number(n));
    expect(api.DW_OP_LLVM_fragment).toBe(4096n);
    expect(api.DW_OP_stack_value).toBe(159n);
    const linked=translate(consumer,index.target(client),index.resolver(client,index.target(client),f=>f===file ? ts : undefined,true));
    await Bun.write(index.target(client),linked);
    const calls=await import(index.target(client));
    expect(calls.language()).toBe(28);
    expect(calls.operation()).toBe(6n);
    expect(render(rs.replaceAll("declare_constant","import_code"))).toContain("import_code(0x001c)");
    expect(()=>render(rs.replace("==","!="))).toThrow();
    expect(()=>render(rs.replace("::$name.0","::$name.1"))).toThrow();
    expect(()=>render(rs.replace("0x1000","18446744073709551616"))).toThrow();
    expect(()=>render(rs+"\nfn hidden() {}")).toThrow();
    const replace=async(body:string)=>{
      await Bun.write(join(src,"../pkg/src/constants.rs"),body);
      return make();
    };
    for (const bad of [dependency.replace("pub $width","$width"),dependency.replace("0x001c","65536"),
        dependency.replace("Code(u16)","Code(u64)").replace("0x001c","4294967296"),
        dependency.replace("$ty($n)","$ty($n + 1)")]) {
      const m=await replace(bad);
      expect(()=>render(rs,m)).toThrow();
    }
    const large=await replace(dependency.replace("Code(u16)","Code(u64)").replace("0x23","18446744073709551615u64"));
    expect(render(rs,large)).toContain("declare_constant(18446744073709551615n)");
  });
});

test("LLVM block imports share the module but destructure only their own constants",async()=>{
  const dir="compiler/rustc_codegen_llvm/src/debuginfo/";
  const input=readFileSync(dir+"mod.rs","utf8");
  const uses=[...input.matchAll(/use dwarf_const::\{DW_OP_LLVM_fragment,.*?\};/g)].map(m=>m[0]);
  expect(uses.length).toBe(2);
  const rs=uses.map((u,i)=>"pub fn "+(i?"fragment_op":"indirect_op")+"(direct: bool, offset: bool"+
    (i?", stack: bool":"")+") -> u64 {\n    "+u+
    "\n    if direct { DW_OP_LLVM_fragment } else if offset { DW_OP_plus_uconst } "+
    (i?"else if stack { DW_OP_stack_value } ":"")+"else { DW_OP_deref }\n}").join("\n");
  await fixture({
    "src/lib.rs":"mod dwarf_const;\n"+rs,
    "src/dwarf_const.rs":readFileSync(dir+"dwarf_const.rs","utf8"),
    "Cargo.toml":manifest,
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),dep=join(src,"src/dwarf_const.rs");
    const index=moduleIndex(src,out),target=index.target(file);
    const provider="export const DW_OP_deref=6n, DW_OP_plus_uconst=35n, DW_OP_LLVM_fragment=4096n, DW_OP_stack_value=159n;";
    const render=(body:string,ts=provider)=>translate(body,target,index.resolver(file,target,f=>f===dep ? ts : undefined,true));
    const ts=render(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts.match(/import \* as /g)).toHaveLength(1);
    expect(ts.match(/const \{ DW_OP_LLVM_fragment, /g)).toHaveLength(2);
    expect(ts.split("export function fragment_op")[0]).not.toContain("DW_OP_stack_value");
    await Bun.write(index.target(dep),provider);
    await Bun.write(target,ts);
    const api=await import(target);
    expect([api.indirect_op(true,false),api.indirect_op(false,true),api.indirect_op(false,false)]).toEqual([4096n,35n,6n]);
    expect(api.fragment_op(false,false,true)).toBe(159n);
    const stale=provider.replace("DW_OP_deref=6n, ","");
    for (const suffix of ["","export type DW_OP_deref=bigint;","export declare const DW_OP_deref: bigint;"])
      expect(()=>render(rs,stale+suffix)).toThrow("常數尚未匯出 DW_OP_deref");
  });
});

test("sibling blocks can rename different constant pairs to the same local names",async()=>{
  const rs=`pub fn select(first: bool, direct: bool) -> u32 {
    if first {
        use crate::values::{Start as Code, Next as Other};
        if direct { Code } else { Other }
    } else {
        use crate::values::{Next as Code, Start as Other};
        if direct { Code } else { Other }
    }
}`;
  await fixture({
    "Cargo.toml":manifest,"src/lib.rs":"mod values;\n"+rs,
    "src/values.rs":"pub(crate) const Start: u32 = 1; pub(crate) const Next: u32 = 2; const Hidden: u32 = 3;",
  },async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/lib.rs"),dep=join(src,"src/values.rs");
    const values="export const Start=1, Next=2, Hidden=3;";
    const render=(body:string)=>translate(body,index.target(file),index.resolver(file,index.target(file),f=>f===dep ? values : undefined,true));
    const ts=render(rs);
    expect(ts).toContain("const { Start: Code, Next: Other }");
    expect(ts).toContain("const { Next: Code, Start: Other }");
    await Bun.write(index.target(dep),values);
    await Bun.write(index.target(file),ts);
    const {select}=await import(index.target(file));
    expect([select(true,true),select(true,false),select(false,true),select(false,false)]).toEqual([1,2,2,1]);
    expect(()=>render(rs.replace("Start as Code","Hidden as Code"))).toThrow("不可見");
    expect(()=>render(rs.replace("Next as Other","Next as Code"))).toThrow();
  });
});

test("DWARF block imports can reuse a file namespace without hoisting local constant names",async()=>{
  const dir="compiler/rustc_codegen_llvm/src/debuginfo/";
  const source=readFileSync(dir+"metadata.rs","utf8");
  const ops=source.match(/use dwarf_const::\{DW_OP_bregx,.*?\};/)![0];
  const attrs=source.match(/use dwarf_const::\{\s+DW_ATE_UTF,[^}]+\};/)![0];
  const rs=`use crate::debuginfo::dwarf_const;
pub fn language() -> u32 { dwarf_const::DW_LANG_Rust }
pub fn address_op(reg: bool, literal: bool, minus: bool) -> u64 {
    ${ops}
    if reg { DW_OP_bregx } else if literal { DW_OP_constu } else if minus { DW_OP_minus } else { DW_OP_mul }
}
pub fn encoding(utf: bool, flag: bool, float: bool, signed: bool, byte: bool) -> u32 {
    ${attrs}
    if utf { DW_ATE_UTF } else if flag { DW_ATE_boolean } else if float { DW_ATE_float } else if signed { DW_ATE_signed } else if byte { DW_ATE_signed_char } else { DW_ATE_unsigned }
}`;
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"mod debuginfo;",
    "src/debuginfo/mod.rs":"mod dwarf_const; mod metadata;",
    "src/debuginfo/metadata.rs":rs,
    "src/debuginfo/dwarf_const.rs":readFileSync(dir+"dwarf_const.rs","utf8"),
  },async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/debuginfo/metadata.rs"),dep=join(src,"src/debuginfo/dwarf_const.rs");
    const provider="export const DW_LANG_Rust=28, DW_OP_bregx=146n, DW_OP_constu=16n, DW_OP_minus=28n, DW_OP_mul=30n, "+
      "DW_ATE_UTF=16, DW_ATE_boolean=2, DW_ATE_float=4, DW_ATE_signed=5, DW_ATE_signed_char=6, DW_ATE_unsigned=7;";
    const ts=translate(rs,index.target(file),index.resolver(file,index.target(file),f=>f===dep ? provider : undefined,true));
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts.match(/^import \* as .*$/gm)).toEqual(['import * as dwarf_const from "./dwarf_const";']);
    expect(ts.match(/\} = dwarf_const;/g)).toHaveLength(2);
    await Bun.write(index.target(dep),provider);
    await Bun.write(index.target(file),ts);
    const api=await import(index.target(file));
    expect(api.language()).toBe(28);
    expect(api.address_op(false,false,true)).toBe(28n);
    expect(api.encoding(false,false,false,false,true)).toBe(6);
  });
});

test("a namespace renamed at file scope remains safe around parameter, let and import shadows",async()=>{
  const rs=`use crate::numbers as data;
pub fn outer() -> u32 { data::First }
pub fn plain() -> u32 { use data::{First, Second}; Second }
pub fn param(data: u32) -> u32 { use data::{First, Second}; data::First }
pub fn later() -> u32 { use data::{First, Second}; let data = Second; data }
pub fn inner() -> u32 { use crate::other as data; use data::{First, Second}; Second }
pub fn renamed() -> u32 { use data::{First as data, Second}; data::First }`;
  await fixture({
    "Cargo.toml":manifest,"src/lib.rs":"mod numbers; mod other; mod client;",
    "src/client.rs":rs,
    "src/numbers.rs":"pub const First: u32 = 1; pub const Second: u32 = 2;",
    "src/other.rs":"pub const First: u32 = 3; pub const Second: u32 = 4;",
  },async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"src/client.rs");
    const sources=new Map([[join(src,"src/numbers.rs"),"export const First=1, Second=2;"],
      [join(src,"src/other.rs"),"export const First=3, Second=4;"]]);
    const ts=translate(rs,index.target(file),index.resolver(file,index.target(file),f=>sources.get(f),true));
    expect(ts.match(/\} = data;/g)).toHaveLength(1);
    for (const [f,body] of sources) await Bun.write(index.target(f),body);
    await Bun.write(index.target(file),ts);
    const api=await import(index.target(file));
    expect([api.outer(),api.plain(),api.param(999),api.later(),api.inner(),api.renamed()]).toEqual([1,2,1,2,4,1]);
  });
});

test("MIR local predicate providers check the query key conversion and lazy borrowed result",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_mir_transform/src/body_is_nounwind.rs");
  const rs=readFileSync(file,"utf8");
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),index=moduleIndex(root,dest,hostCfg(arch)),target=index.target(file);
      const render=(body:string)=>translate(body,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("providers.body_is_nounwind = body_is_nounwind;");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const types=readFileSync(join(dest,"rustc_mir_transform/src/@body_is_nounwind.d.ts"),"utf8");
      expect(types).toContain('import("type:rustc_span::def_id::LocalDefId").LocalDefId');
      expect(types).toContain('import("type:rustc_middle::queries::Providers").Providers');
      expect(types).toContain('import("type:rustc_middle::mir::Body").Body & { can_unwind(): bool }');
      const api=await import(target);
      expect(Object.keys(api)).toEqual(["provide"]);
      const untouched=()=>42;
      const table={untouched,body_is_nounwind:(_tcx:unknown,_key:unknown):boolean=>{throw Error("unregistered")}};
      api.provide(table);
      expect(table.untouched).toBe(untouched);
      const missing={},unwinds={},normal={},reads:unknown[]=[];
      const context={
        is_mir_available(key:unknown){return key!==missing;},
        optimized_mir(key:unknown){reads.push(key);return {can_unwind(){return key===unwinds;}};},
      };
      expect(table.body_is_nounwind(context,missing)).toBe(false);
      expect(reads).toHaveLength(0);
      expect(table.body_is_nounwind(context,unwinds)).toBe(false);
      expect(table.body_is_nounwind(context,normal)).toBe(true);
      expect(reads).toEqual([unwinds,normal]);
      if (arch==="x64") continue;
      const renamed=rs.replaceAll("LocalDefId","Key").replace("def_id::Key;","def_id::LocalDefId as Key;")
        .replaceAll("TyCtxt","Context").replace("ty::Context;","ty::TyCtxt as Context;")
        .replace("= body_is_nounwind;","= check;").replace("fn body_is_nounwind(","fn check(");
      expect(render(renamed)).toContain("function check(tcx: Context, def_id: Key)");
      expect(()=>render(rs.replaceAll("LocalDefId","DefId"))).toThrow("區域鍵");
      expect(()=>render(rs.replace("providers.body_is_nounwind","providers.missing"))).toThrow("提供者簽名");
      expect(()=>render(rs.replace("tcx.is_mir_available","tcx.optimized_mir"))).toThrow("布林值");
      expect(()=>render(rs.replace("tcx.optimized_mir","tcx.is_mir_available"))).toThrow("借用結果");
      expect(()=>render(rs.replace(".can_unwind()",".nonexistent()"))).toThrow("結果方法");
      expect(()=>render(rs.replace("tcx.optimized_mir(def_id)","tcx.optimized_mir(other)"))).toThrow();
      expect(()=>render(rs.replace("query::Providers","query::ExternProviders"))).toThrow();
      expect(()=>render(rs+"\nfn hidden() {}")).toThrow();
    }
  });
});

test("MIR parent imports forward the actual query table to a visible child function",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_mir_transform/src");
  const file=join(dir,"lib.rs"),sub=join(dir,"body_is_nounwind.rs");
  const parent=readFileSync(file,"utf8").split("\n");
  const source=["use rustc_middle::util::Providers;","mod body_is_nounwind;",
    "pub fn provide(providers: &mut Providers) {","    body_is_nounwind::provide(&mut providers.queries);","}"]
    .map(line=>{expect(parent).toContain(line);return line;}).join("\n");
  await fixture({},async(_,out)=>{
    const index=moduleIndex(root,out),target=index.target(file);
    const child=translate(readFileSync(sub,"utf8"),index.target(sub),index.resolver(sub,index.target(sub),()=>undefined,true));
    const util=join(root,"rustc_middle/src/util/mod.rs");
    const table=readFileSync("output/rustc_middle/src/util/mod.ts","utf8");
    const render=(rs:string,impl=child)=>translate(rs,target,index.resolver(file,target,
      dep=>dep===sub ? impl : dep===util ? table : undefined,true));
    const ts=render(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type { Providers } from "rustc_middle::util::Providers";');
    expect(ts).toContain('import * as body_is_nounwind from "./body_is_nounwind";');
    expect(render(source.replace("::Providers;","::Providers as Tables;").replace("mut Providers","mut Tables")))
      .toContain("providers: Tables");
    await Bun.write(target,ts);
    await Bun.write(index.target(sub),child);
    await index.writePaths(new Map([[file,ts],[sub,child],[util,table]]));
    expect(readFileSync(join(out,"tsconfig.json"),"utf8")).toContain('"rustc_middle::util::Providers"');
    const api=await import(target);
    const queries={body_is_nounwind:undefined},tables={queries,hooks:{}};
    api.provide(tables);
    expect(tables.queries).toBe(queries);
    expect(typeof queries.body_is_nounwind).toBe("function");
    expect(tables.hooks).toEqual({});
    for (const field of ["hooks","extern_queries","missing"])
      expect(()=>render(source.replace(".queries","."+field))).toThrow("可變參照型別不符");
    expect(()=>render(source.replace("::provide(","::missing("))).toThrow("可變參照函式");
    expect(()=>render(source,child.replace("providers: Providers","providers: Other"))).toThrow("簽名不符");
    expect(()=>render(source.replace("&mut providers.queries","providers.queries"))).toThrow();
    expect(()=>render(source+"\nmod unrelated;")).toThrow();
  });
});

test("ty_utils resolves every Rust child signature before loading implementations in module order",async()=>{
  const root=join(process.cwd(),"compiler"),dir=join(root,"rustc_ty_utils/src");
  const file=join(dir,"lib.rs"),rs=readFileSync(file,"utf8");
  const modules=[...rs.matchAll(/^mod (\w+);/gm)].map(m=>m[1]);
  const calls=[...rs.matchAll(/(\w+)::provide\(providers\)/g)].map(m=>m[1]);
  expect(calls.length).toBe(13);
  expect(modules.filter(m=>!calls.includes(m))).toEqual(["diagnostics"]);
  await fixture({},async(_,out)=>{
    const index=moduleIndex(root,out),target=index.target(file);
    const entries=new Map(modules.map(name=>[join(dir,name+".rs"),name]));
    const render=(text:string,load:(path:string)=>string|undefined)=>
      translate(text,target,index.resolver(file,target,load,true));
    expect(()=>render(rs,()=>undefined)).toThrow("子模組尚未翻譯 "+modules.join(", "));
    let reads=0;
    expect(()=>render(rs.replace("nested_bodies::provide(","nested_bodies::missing("),
      ()=>{ reads++; return undefined; })).toThrow("可變參照函式");
    expect(reads).toBe(0);
    // Only the child implementations are stand-ins. Visibility, parameter
    // identity and the parent's entire source come from the compiler tree.
    const outputs=new Map<string,string>();
    for (const [path,name] of entries) {
      outputs.set(path,name==="diagnostics" ? readFileSync("output/rustc_ty_utils/src/diagnostics.ts","utf8") :
        'export function provide(providers: Providers) { providers.calls.push("'+name+'"); }');
    }
    expect(()=>render(rs,path=>path.endsWith("/diagnostics.rs") ? undefined : outputs.get(path)))
      .toThrow("子模組尚未翻譯 diagnostics");
    expect(()=>render(rs,path=>path.endsWith("/ty.rs") ? "export {};" : outputs.get(path)))
      .toThrow("簽名不符 ty::provide");
    const ts=render(rs,path=>outputs.get(path));
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type { Providers } from "type:rustc_middle::queries::Providers";');
    outputs.set(file,ts);
    for (const [path,code] of outputs) await Bun.write(index.target(path),code);
    await index.writePaths(outputs);
    const helper=readFileSync(index.target(join(dir,"@lib.modules.rs")),"utf8");
    expect([...helper.matchAll(/"\.\/(\w+)"/g)].map(m=>m[1])).toEqual(modules);
    expect(helper).toContain('import "./diagnostics";');
    const api=await import(target);
    const table={calls:[] as string[]};
    api.provide(table);
    expect(table.calls).toEqual(calls);
    expect(()=>render(rs.replace("feature(deref_patterns)","feature(deref_patterns = false)"),
      path=>outputs.get(path))).toThrow();
  });
});

test("reexported macros resolve anonymous and named extern crates at the invocation site",async()=>{
  const pkg=(name:string)=>manifest.replace("demo",name);
  const allocator=readFileSync("compiler/rustc_driver_impl/src/allocator.rs","utf8");
  const driver=readFileSync("compiler/rustc_driver/src/lib.rs","utf8");
  const call=readFileSync("compiler/rustc/src/main.rs","utf8").match(/^rustc_driver::override_c_allocator_in_binary!\(\);/m)![0];
  await fixture({
    "sys/Cargo.toml":pkg("tikv-jemalloc-sys"),
    "sys/src/lib.rs":"pub struct Marker;",
    "inner/Cargo.toml":pkg("rustc_driver_impl")+'\n[features]\njemalloc=[]',
    "inner/src/lib.rs":`mod allocator;
#[macro_export]
macro_rules! alias { ($name:ident) => { extern crate tikv_jemalloc_sys as $name; } }
#[macro_export]
macro_rules! ignored { () => { #[cfg(any())] extern crate absent as _; } }`,
    "inner/src/allocator.rs":allocator,
    "driver/Cargo.toml":pkg("rustc_driver")+'\n[dependencies]\nrustc_driver_impl={path="../inner"}',
    "driver/src/lib.rs":driver,
    "app/Cargo.toml":manifest+'\n[dependencies]\nrustc_driver={path="../driver"}\ntikv-jemalloc-sys={path="../sys"}',
    "app/src/lib.rs":call+'\nrustc_driver::ignored!();\nrustc_driver::alias!(heap);\nmod nested;',
    "app/src/nested.rs":"use heap::Marker;",
  },async(src,out)=>{
    for (const arch of ["arm64","x64"]) for (const enabled of [true,false]) {
      const index=moduleIndex(src,out,hostCfg(arch),undefined,undefined,[],undefined,undefined,undefined,
        {features:enabled ? ["rustc_driver_impl:jemalloc"] : []});
      const root=join(src,"app/src/lib.rs"),nested=join(src,"app/src/nested.rs");
      const calls=index.resolveMacroPathsAt(join(src,"inner/src/allocator.rs"),allocator.indexOf("as _;")+3);
      expect(calls.map(c=>[c.caller,c.item?.file])).toEqual(enabled ? [[root,join(src,"sys/src/lib.rs")]] : []);
      expect(index.resolvePath(nested,["heap","Marker"])?.file).toBe(join(src,"sys/src/lib.rs"));
      expect(index.resolvePath(root,["_"])).toBeUndefined();
      const records=index.audit().records;
      const edges=records.filter(r=>r.file==="app/src/lib.rs" && r.path==="::tikv_jemalloc_sys");
      expect(edges.length).toBe(enabled ? 2 : 1);
      expect(edges.every(r=>r.status==="resolved" && r.detail==="sys/src/lib.rs")).toBe(true);
      expect(records.some(r=>r.path.includes("absent"))).toBe(false);
      expect(index.audit().records).toEqual(records);
    }
  });
});

test("macro_use driver wrappers expand plain callbacks and nested generic arguments in caller blocks",async()=>{
  const rs=readFileSync("compiler/rustc_public/src/rustc_internal/mod.rs","utf8");
  const macros=rs.slice(rs.indexOf("#[macro_export]",rs.indexOf("/// Instantiate and run")));
  expect(macros).toContain("macro_rules! run {");
  const pkg=(name:string)=>manifest.replace("demo",name);
  await fixture({
    "public/Cargo.toml":pkg("rustc_public"),
    "public/src/lib.rs":"pub mod rustc_internal; pub enum CompilerError { Failed }",
    "public/src/rustc_internal.rs":macros,
    "driver/Cargo.toml":pkg("rustc_driver"),
    "driver/src/lib.rs":"pub trait Callbacks {} pub enum Compilation { Stop } pub fn compiler_entrypoint() {}",
    "middle/Cargo.toml":pkg("rustc_middle"),
    "middle/src/lib.rs":"pub mod ty { pub struct TyCtxt; }",
    "interface/Cargo.toml":pkg("rustc_interface"),
    "interface/src/lib.rs":"pub mod interface {}",
    "../sys/std/Cargo.toml":pkg("std"),
    "../sys/std/src/lib.rs":"pub mod ops { pub enum ControlFlow { Continue } }",
    "app/Cargo.toml":manifest+`\n[dependencies]
rustc_public={path="../public"}
rustc_driver={path="../driver"}
rustc_middle={path="../middle"}
rustc_interface={path="../interface"}`,
    "app/src/lib.rs":`mod before;
#[macro_use(run,run_with_tcx)] extern crate rustc_public as api;
fn direct() { run_with_tcx!(args, test_translation); }
fn filtered() { run_driver!(args, callback); }
mod disabled { #![no_implicit_prelude] fn check() { run!(args, callback); } }
mod shadow { macro_rules! run { ($a:expr, $b:expr) => {{}} } fn f() { run!(args, callback); } }`,
    "app/src/before.rs":`fn call() {
      run!(args, test_stable_mir);
      run!(args, || ControlFlow::Continue::<(), bool>(true));
      run_with_tcx!(&args, |tcx| f::<Result<A, B>, C>(tcx));
    }`,
  },async(src,out)=>{
    const m=moduleIndex(src,out,undefined,undefined,join(src,"../sys"));
    const rows=m.audit().records.filter(r=>r.file.startsWith("app/"));
    expect(rows.filter(r=>r.status!=="resolved" && r.status!=="dependency")).toEqual([]);
    for (const path of ["rustc_driver::Callbacks","rustc_driver::Compilation","rustc_driver::compiler_entrypoint",
          "rustc_middle::ty::TyCtxt","rustc_interface::interface","rustc_public::rustc_internal",
          "rustc_public::CompilerError","std::ops::ControlFlow"]) {
      expect(rows.filter(r=>r.file==="app/src/lib.rs" && r.path===path)).toHaveLength(1);
      expect(rows.filter(r=>r.file==="app/src/before.rs" && r.path===path)).toHaveLength(3);
    }
    expect(m.resolvePath(join(src,"app/src/before.rs"),["self","Callbacks"])).toBeUndefined();
  });
});

test("separator-free expression repetitions keep each cfg value with its own identifier",()=>{
  const rules=importRules(rustTokens(`($($name:ident $size:expr)*) => {
    $(#[cfg(any(fallback, target_has_atomic = $size))] use crate::$name;)*
  }`));
  const output=expandImports(rules,rustTokens('Byte "8" Wide "64" Word "ptr"'))!;
  expect(configure(output,new Set(["target_has_atomic=8","target_has_atomic=ptr"])))
    .toEqual(rustTokens("use crate::Byte; use crate::Word;"));
  expect(configure(output,new Set(["fallback"])))
    .toEqual(rustTokens("use crate::Byte; use crate::Wide; use crate::Word;"));
  const expressions=importRules(rustTokens("($($name:ident $e:expr)+) => { $(const $name: u8 = $e;)+ }"));
  expect(expandImports(expressions,rustTokens("A f::<X, Y>(a, b) B 1 + 2 C x as u8")))
    .toEqual(rustTokens("const A: u8 = f::<X, Y>(a, b); const B: u8 = 1 + 2; const C: u8 = x as u8;"));
  expect(expandImports(expressions,rustTokens("A 1 B"))).toBeUndefined();
});

test("expression captures separate turbofish arguments from comparisons and macro separators",()=>{
  const rules=importRules(rustTokens("($a:expr, $b:ident) => { use crate::$b; };"));
  for (const arg of ["x < y", "x > y", "foo::<A, B>()", "foo::<A, fn(B, C) -> D, Vec<E>>()",
      "foo::<{ if x < y { 1 } else { 2 } }, T>()"]) {
    expect(expandImports(rules,rustTokens(arg+", Item"))).toEqual(rustTokens("use crate::Item;"));
  }
  expect(expandImports(rules,rustTokens("foo::<A, Item"))).toBeUndefined();
});

test("cfg on let selects imports from the active query provider initializer",async()=>{
  const source=readFileSync("compiler/rustc_middle/src/query/query_api.rs","utf8");
  const body=source.slice(source.indexOf("pub fn provided_to_erased"),source.indexOf("// Ensure that keys grow"));
  expect(body).toContain("use $crate::query::arena_cached::ArenaCached;");
  const queries=readFileSync("compiler/rustc_middle/src/queries.rs","utf8");
  const entries=[...queries.matchAll(/^    query (\w+)\([\s\S]*?^    \}/gm)];
  const names=entries.map(m=>m[1]);
  const cached=entries.filter(m=>/^        arena_cache$/m.test(m[0])).map(m=>m[1]);
  expect(cached).toContain("registered_attr_tools");
  expect(cached).not.toContain("derive_macro_expansion");
  const inputs=names.map(name=>name+", "+cached.includes(name));
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":`pub mod query { pub mod arena_cached { pub trait ArenaCached {} } }
      macro_rules! declare {
        ($name:ident, $arena_cache:literal) => { pub mod $name { use super::*; ${body} } };
      }
      ${inputs.map(args=>"declare!("+args+");").join("\n")}`,
  },async(src,out)=>{
    const records=moduleIndex(src,out).audit().records;
    expect(records.filter(r=>r.path==="super::*").map(r=>r.scope))
      .toEqual(names);
    expect(records.filter(r=>r.path==="crate::query::arena_cached::ArenaCached").map(r=>[r.scope,r.status]))
      .toEqual(cached.map(name=>[name,"resolved"]));
  });
});

test("disabled let skips the whole pattern, initializer and else block but keeps the next use",()=>{
  const rs=`fn example() {
    #[cfg_attr(unix, cfg(feature="active"))]
    let Some(Item { field }) = (make!({ use a::First; 1; }) + {
      use b::Second;
      [value; 3]
    }) else { use c::Third; return; };
    #[cfg(false)] let _ = || { use d::Disabled; };
    use e::Last;
  }`;
  for (const discovery of [false,true]) {
    const tokens=rustTokens(rs);
    expect(configure(tokens,new Set(["unix"]),discovery)).toEqual(rustTokens("fn example() { use e::Last; }"));
    const active=configure(tokens,new Set(["unix","feature=active"]),discovery);
    expect(active.filter(t=>t==="use")).toHaveLength(4);
    expect(active).not.toContain("Disabled");
    expect(active).not.toContain("cfg_attr");
  }
});

test("cfg_select splices block imports in place and preserves the selected local scope",async()=>{
  const rs=`pub mod arm { pub struct Chosen; }
pub mod x86 { pub struct Chosen; }
fn local() {
    cfg_select! {
        target_arch = "aarch64" => { use crate::arm as arch; }
        target_arch = "x86_64" => { use crate::x86 as arch; }
        _ => { use missing::Bad; }
    }
    use arch::Chosen;
    cfg_select!(true => {
        #[cfg(false)] let _ = { use missing::Other; };
        cfg_select![true => { use arch::Chosen as Second; } _ => { use missing::Bad; }];
    });
    #[cfg(false)] cfg_select! { true => { use missing::Bad; } }
}
fn sibling() { use arch::Chosen; }`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rs},async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const index=moduleIndex(src,out,hostCfg(arch));
      const chosen=arch==="arm64" ? "arm" : "x86";
      const rows=index.audit().records;
      expect(rows.map(r=>[r.path,r.status])).toEqual([
        ["crate::"+chosen,"resolved"],["arch::Chosen","resolved"],["arch::Chosen","resolved"],["arch::Chosen","unresolved"],
      ]);
      expect(index.resolvePath(join(src,"src/lib.rs"),["self","Second"])).toBeUndefined();
    }
  });
});

test("cfg_select inside compiler methods follows the package feature and debug settings",()=>{
  const gcc=readFileSync("compiler/rustc_codegen_gcc/src/context.rs","utf8");
  const sharded=readFileSync("compiler/rustc_data_structures/src/sharded.rs","utf8");
  const delegation=readFileSync("compiler/rustc_ast_lowering/src/delegation/mod.rs","utf8");
  for (const discovery of [true,false]) for (const enabled of [true,false]) {
    const flags=new Set(enabled ? ["feature=master","debug_assertions"] : []);
    const select=(text:string)=>configure(rustTokens(text),flags,discovery).join(" ");
    const ctx=select(gcc);
    expect(ctx.includes("let conv = conv_to_fn_attribute")).toBe(enabled);
    expect(ctx.includes("let conv = None ;")).toBe(!enabled);
    const body=select(sharded.slice(sharded.indexOf("pub fn insert_unique"),sharded.indexOf("pub fn intern_ref")));
    expect(body.includes("Entry :: Occupied")).toBe(enabled);
    expect(body.includes("shard . insert_unique")).toBe(!enabled);
    expect(select(delegation).includes("let block = crate :: re_lowering :: ReloweringChecker")).toBe(enabled);
  }
});

test("cfg_select distinguishes generic commas, shadowing, qualified macros and deferred templates",()=>{
  const rs=`macro choose($flag:meta) { #[cfg($flag)] use crate::Selected; }
fn local() { macro_rules! cfg_select { () => {{}} } cfg_select!(); }
fn other() { custom::cfg_select!(arg); let x = cfg_select!(false => f::<T, U>(), _ => 2); }`;
  const result=configure(rustTokens(rs),new Set(),true);
  expect(result).toEqual(rustTokens(rs.replace("cfg_select!(false => f::<T, U>(), _ => 2)","2")));
  expect(()=>configure(rustTokens("fn f() { cfg_select! { false => { use crate::Bad; } } }"),new Set()))
    .toThrow("沒有符合的分支");
});

test("only sysroot core expands crate::cfg_select when importing target-specific definitions",async()=>{
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"use core::ffi::Arm; use core::ffi::Intel;",
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":"pub mod ffi;",
    "../sys/core/src/ffi.rs":`crate::cfg_select! {
      target_arch = "aarch64" => { pub struct Arm; }
      target_arch = "x86_64" => { pub struct Intel; }
    }`,
  },async(src,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(src,out,hostCfg(arch),undefined,join(src,"../sys"));
      expect(m.audit().records.map(r=>r.status)).toEqual(arch==="arm64" ?
        ["dependency","unresolved"] : ["unresolved","dependency"]);
    }
  });
  const custom=rustTokens("crate::cfg_select!(custom);");
  expect(configure(custom,hostCfg(),true)).toEqual(custom);
});

test("core C aliases follow the target ABI even under a local cfg_select macro",()=>{
  const rs=rustTokens(`macro_rules! cfg_select { () => {} }
    type c_char = crate::cfg_select! { target_c_char="i8"=>i8, target_c_char="u8"=>u8 };
    type c_long = crate::cfg_select! { target_c_long="i32"=>i32, target_c_long="i64"=>i64 };
    fn f() {
      #[cfg(false)] crate::cfg_select! { false => { use missing::Bad; } }
      crate::cfg_select! { target_c_int="i32" => { use crate::Integer; } }
      cfg_select!();
    }`);
  for (const arch of ["arm64","x64"]) {
    const char=arch==="arm64" && !["win32","darwin"].includes(process.platform) ? "u8" : "i8";
    const long=process.platform==="win32" ? "i32" : "i64";
    const result=configure(rs,new CoreCfg(hostCfg(arch)),true).join(" ");
    expect(result).toContain("type c_char = "+char+" ; type c_long = "+long+" ;");
    expect(result).toContain("fn f ( ) { use crate :: Integer ; cfg_select ! ( ) ; }");
  }
});

test("compiler crate headers reach the first import across comments, cfg_attr and tool declarations",()=>{
  for (const [pkg,first] of [
    ["rustc_codegen_llvm","pub use crate :: back :: llvm_backend"],
    ["rustc_codegen_gcc","extern crate rustc_abi"],
    ["rustc_hir_analysis","pub mod check"],
    ["rustc_type_ir","extern crate self as rustc_type_ir"],
    ["rustc_mir_transform","use hir :: ConstContext"],
    ["rustc_serialize","extern crate self as rustc_serialize"],
  ]) {
    const tokens=rustTokens(readFileSync("compiler/"+pkg+"/src/lib.rs","utf8"),true);
    for (const nightly of [false,true]) {
      const flags=hostCfg();
      if (nightly) flags.add("feature=nightly");
      if (pkg==="rustc_serialize") flags.add("test");
      const body=configure(importHeader(tokens,flags),flags).filter(t=>!t.startsWith("//"));
      expect(body.slice(0,first.split(" ").length).join(" ")).toBe(first);
    }
  }
  const flags=hostCfg();
  for (const source of [
    "#![feature(deref_patterns = false)] use crate::Item;",
    "#![feature(foo)] #![no_implicit_prelude] mod lib;",
    "#![cfg_attr(true,no_std)] pub use crate::Item;",
    "#![feature(foo)] pub trait T {}",
    "#![recursion_limit = x] extern crate library;",
  ]) {
    const tokens=rustTokens(source);
    expect(importHeader(tokens,flags)).toBe(tokens);
  }
});

test("mixed inner attributes keep comments and outer cfg on the actual use statement",async()=>{
  const rs=`/* leading /* nested */ comment */
    //! 中文 🦀
    # ! [feature(a, /* comment */ b,)]
    #![cfg_attr(all(true,not(false)), feature(c), allow(dead_code))]
    #![cfg_attr(false, no_std)]
    #![doc = "bracket ]"]
    #![recursion_limit = "128"]
    // preserve me
    #[cfg(false)] use missing::Direction;
    use crate::types::Direction;
    pub fn choose() -> Direction { Direction::North }`;
  const types="pub enum Direction { North, South, East, West }";
  await fixture({"Cargo.toml":manifest,"src/lib.rs":"mod types; mod client;","src/types.rs":types,"src/client.rs":rs},async(src,out)=>{
    const m=moduleIndex(src,out);
    const f=join(src,"src/client.rs"),provider=join(src,"src/types.rs");
    const code=translate(types,m.target(provider));
    const ts=translate(rs,m.target(f),m.resolver(f,m.target(f),p=>p===provider ? code : undefined,true));
    expect(ts).toContain("//! 中文 🦀");
    expect(ts).toContain("// preserve me");
    expect(ts).toContain('from "./types"');
    expect(ts).not.toContain("missing");
    expect(ts).toContain("return Direction.North");
  });
});

test("rustc_middle ty forwards the List type aliases without loading list implementations",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/ty/mod.rs");
  const client=join(root,"rustc_codegen_llvm/src/debuginfo/metadata.rs");
  const source=readFileSync(file,"utf8").match(/pub use self::list::\{[^}]+\};/)![0];
  const consumer=`use rustc_middle::ty::{List, ListWithCachedTypeInfo};
pub fn borrow_list_for_codegen(values: &List<bool>) -> &List<bool> { values }
pub fn borrow_list_with_cached_type_info(values: &ListWithCachedTypeInfo<bool>) -> &ListWithCachedTypeInfo<bool> { values }`;
  await fixture({},async(_,out)=>{
    const index=moduleIndex(root,out);
    const target=index.target(file),dest=index.target(client);
    const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
    expect(ts).toContain('export type * from "./list.{List,ListWithCachedTypeInfo}";');
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    const render=(input:string,provider=ts)=>translate(input,dest,
      index.resolver(client,dest,p=>p===file ? provider : undefined,true));
    const result=render(consumer);
    expect(result).toContain('import type { List, ListWithCachedTypeInfo } from "rustc_middle/ty";');
    expect(similarity(consumer,result)).toBeGreaterThanOrEqual(0.6);
    expect(new Bun.Transpiler({loader:"ts"}).scan(result).imports).toEqual([]);
    await Bun.write(target,ts);
    await Bun.write(dest,result);
    await index.writePaths(new Map([[file,ts],[client,result]]));
    const projection=readFileSync(join(out,"rustc_middle/src/ty/list.{List,ListWithCachedTypeInfo}.d.ts"),"utf8");
    expect(projection).toContain('export type { List, ListWithCachedTypeInfo } from "type:rustc_middle::ty::list";');
    expect(projection).not.toContain("RawList");
    const api=await import(dest),list={},cached={};
    expect(api.borrow_list_for_codegen(list)).toBe(list);
    expect(api.borrow_list_with_cached_type_info(cached)).toBe(cached);
    expect(()=>render(consumer.replace("List<bool>","List<bool,bool>"))).toThrow("型別參數");
    expect(()=>render(consumer.replace("{ values }","{ List() }"))).toThrow();
    expect(()=>render(consumer,ts.replace("./list.","./other."))).toThrow("型別轉送與來源不符");
    expect(()=>render(consumer,ts.replace("List,","RawList,"))).toThrow("型別轉送與來源不符");
  });
},30000);

test("alias groups preserve renamed types and refuse same-name value exports in either order",async()=>{
  const source="pub use renamed::items::{GenericCollection as SelectedCollection, CachedCollection};";
  const def="pub type GenericCollection<T> = Vec<T>;";
  const value="pub const GenericCollection: bool = true;";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod items;",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const file=join(src,"app/src/lib.rs"),provider=join(src,"library/src/items.rs");
    const render=async (declaration:string)=>{
      await Bun.write(provider,declaration+" pub type CachedCollection<T> = Vec<T>;");
      const m=moduleIndex(src,out);
      return translate(source,m.target(file),m.resolver(file,m.target(file),()=>undefined,true));
    };
    const ts=await render(def);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('export type * from "type:library::items::{GenericCollection as SelectedCollection,CachedCollection}";');
    for (const declaration of [def+value,value+def,def+" pub fn GenericCollection() {}",
      "pub fn GenericCollection() {}"+def,def+" macro_rules! GenericCollection { () => {} }",
      "pub type GenericCollection = dyn Send;","pub struct GenericCollection(bool);"])
      await expect(render(declaration)).rejects.toThrow();
  });
});

test("mixed query reexports expose QueryMode at runtime and keep the two generic records erased",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/query/mod.rs");
  const client=join(root,"rustc_query_impl/src/query_vtables.rs");
  const source=readFileSync(file,"utf8").match(/pub use self::system::\{[^}]+\};/)![0];
  const consumer=`use rustc_middle::query::{QueryMode, QuerySystem};
pub fn query_mode_for_execution(ensure: bool) -> QueryMode {
    if ensure { QueryMode::EnsureOk } else { QueryMode::Get }
}
pub fn query_system_for_execution(system: &QuerySystem<'_>) -> &QuerySystem<'_> { system }`;
  await fixture({},async(_,out)=>{
    const index=moduleIndex(root,out),target=index.target(file),dest=index.target(client);
    const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    const render=(input:string,provider=ts)=>translate(input,dest,
      index.resolver(client,dest,p=>p===file ? provider : undefined,true));
    const result=render(consumer);
    expect(result).toContain('import { QueryMode, type QuerySystem } from "rustc_middle::query";');
    expect(similarity(consumer,result)).toBeGreaterThanOrEqual(0.6);
    await Bun.write(target,ts);
    await Bun.write(dest,result);
    await index.writePaths(new Map([[file,ts],[client,result]]));
    const group=readFileSync(join(out,"rustc_middle/src/query/system.{QueryMode,QuerySystem,QueryVTable}.exports.ts"),"utf8");
    expect(group).toContain('export { QueryMode } from "enum:rustc_middle::query::system::QueryMode";');
    expect(group).toContain('export type { QuerySystem, QueryVTable } from "type:rustc_middle::query::system";');
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import * as query from "rustc_middle::query";
import {query_mode_for_execution as mode,query_system_for_execution as pass} from "./rustc_query_impl/src/query_vtables";
const system={};
console.log(Object.keys(query).join(","),mode(false),mode(true),mode(true)===query.QueryMode.EnsureOk,pass(system)===system);`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("QueryMode 0 1 true true");
    expect(()=>render(consumer,ts.replace("./system.","./other."))).toThrow("型別轉送與來源不符");
    expect(()=>render(consumer,ts.replace("QueryMode,",""))).toThrow("型別轉送與來源不符");
    expect(()=>render(consumer.replace("{ system }","{ QuerySystem() }"))).toThrow();
  });
},30000);

test("projected generic records retain lifetime slots through renamed imports",async()=>{
  const source="pub use self::system::{QueryMode, QuerySystem, QueryVTable};";
  const input=`use renamed::{QueryMode, QueryVTable as Table};
pub fn mode_for_cache() -> QueryMode { QueryMode::Get }
pub fn borrow_table(table: &Table<'_,bool>) -> &Table<'_,bool> { table }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"mod system; "+source,
    "library/src/system.rs":`pub enum QueryMode { Get, EnsureOk }
pub struct QuerySystem<'a> { name: &'a str }
pub struct QueryVTable<'a, T> { value: &'a T }`,
    "app/Cargo.toml":client,"app/src/lib.rs":input,
  },async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"library/src/lib.rs"),consumer=join(src,"app/src/lib.rs");
    const ts=translate(source,index.target(file),index.resolver(file,index.target(file),()=>undefined,true));
    const render=(body:string)=>translate(body,index.target(consumer),
      index.resolver(consumer,index.target(consumer),p=>p===file ? ts : undefined,true));
    expect(render(input)).toContain("Table<unknown, bool>");
    expect(()=>render(input.replaceAll("Table<'_,bool>","Table<bool>"))).toThrow("型別參數");
    expect(()=>render(input.replaceAll("Table<'_,bool>","Table<'_,bool,bool>"))).toThrow("型別參數");
  });
});

test("session code_stats mixed exports reach layout through a private module and public glob",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_session/src/session.rs");
  const client=join(root,"rustc_ty_utils/src/layout.rs");
  const source=readFileSync(file,"utf8").match(/pub use crate::code_stats::\{[^}]+\};/)![0];
  const rs=readFileSync(client,"utf8").match(/use rustc_session::\{DataTypeKind,[^}]+\};/)![0]+`
pub fn data_type_kind(coroutine: bool) -> DataTypeKind {
    if coroutine { DataTypeKind::Coroutine } else { DataTypeKind::Closure }
}
pub fn field_kind(local: bool) -> FieldKind {
    if local { FieldKind::CoroutineLocal } else { FieldKind::Upvar }
}
pub fn size_kind(unsized_layout: bool) -> SizeKind {
    if unsized_layout { SizeKind::Min } else { SizeKind::Exact }
}
pub fn field_information(field: &FieldInfo) -> &FieldInfo { field }
pub fn variant_information(variant: &VariantInfo) -> &VariantInfo { variant }`;
  await fixture({},async(_,out)=>{
    const m=moduleIndex(root,out),target=m.target(file),dest=m.target(client);
    const ts=translate(source,target,m.resolver(file,target,()=>undefined,true));
    const render=(input:string,provider=ts)=>translate(input,dest,m.resolver(client,dest,p=>p===file ? provider : undefined,true));
    const body=render(rs);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(similarity(rs,body)).toBeGreaterThanOrEqual(0.6);
    expect(body).toContain('import { DataTypeKind, type FieldInfo, FieldKind, SizeKind, type VariantInfo } from "rustc_session/@session";');
    await Bun.write(target,ts);
    await Bun.write(dest,body);
    await m.writePaths(new Map([[file,ts],[client,body]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["rustc_session/@session"]).toEqual(["./rustc_session/src/session.ts"]);
    expect(paths["rustc_session::session"]).toBeUndefined();
    expect(paths["rustc_session"]).toBeUndefined();
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import * as api from "./rustc_ty_utils/src/layout";
const field={},variant={};
console.log(api.data_type_kind(true),api.data_type_kind(false),api.field_kind(true),api.field_kind(false),
  api.size_kind(true),api.size_kind(false),api.field_information(field)===field,api.variant_information(variant)===variant);`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("4 3 2 1 1 0 true true");
    expect(()=>render(rs,ts.replace("code_stats","other"))).toThrow("群組轉送與來源不符");
    expect(()=>render(rs,ts.replace("FieldInfo,",""))).toThrow("群組轉送與來源不符");
    const extra=render(rs,ts.replace("FieldInfo,","FieldInfo,TypeSizeInfo,"));
    expect(extra).not.toContain("rustc_session/@session");
    expect(()=>render(rs.replace("rustc_session::","rustc_session::session::"))).toThrow();
  });
},30000);

test("renamed mixed groups retain multiple private child routes across incremental builds",async()=>{
  const source=(id:string)=>`pub use crate::definitions::{${id}Choice as ${id}Mode, ${id}Record as ${id}Info};`;
  const defs=(id:string)=>`pub enum ${id}Choice { First, Second }
pub struct ${id}Record { pub enabled: bool }`;
  const use=(id:string)=>`use renamed::{${id}Mode, ${id}Info};`;
  const methods=(id:string)=>`pub fn get_${id}_mode() -> ${id}Mode { ${id}Mode::Second }
pub fn pass_${id}_info(input: &${id}Info) -> &${id}Info { input }`;
  const consumer=use("First")+use("Second")+methods("First")+methods("Second");
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"mod definitions; mod first; mod second; pub use first::*; pub use second::*;",
    "library/src/definitions.rs":defs("First")+defs("Second"),
    "library/src/first.rs":source("First"),"library/src/second.rs":source("Second"),
    "app/Cargo.toml":client,"app/src/lib.rs":consumer,
  },async(src,out)=>{
    let m=moduleIndex(src,out);
    const app=join(src,"app/src/lib.rs"),outputs=new Map<string,string>();
    const emit=async(f:string,rs:string)=>{
      const target=m.target(f),ts=translate(rs,target,m.resolver(f,target,p=>outputs.get(p),true));
      await Bun.write(target,ts);
      outputs.set(f,ts);
      return ts;
    };
    for (const id of ["First","Second"]) {
      const ts=await emit(join(src,"library/src/"+id.toLowerCase()+".rs"),source(id));
      expect(similarity(source(id),ts)).toBeGreaterThanOrEqual(0.6);
    }
    const body=await emit(app,consumer);
    expect(similarity(consumer,body)).toBeGreaterThanOrEqual(0.6);
    expect(body).toContain('from "library/@first"');
    expect(body).toContain('from "library/@second"');
    await m.writePaths(outputs);
    const config=()=>Bun.file(join(out,"tsconfig.json")).json();
    expect((await config()).rc2ts.traitGroupUsers["./app/src/lib.ts"]).toEqual(["library/@first","library/@second"]);
    const probe=join(out,"probe.ts");
    await Bun.write(probe,`import * as api from "./app/src/lib";
const x={};
console.log(api.get_First_mode(),api.get_Second_mode(),api.pass_First_info(x)===x,api.pass_Second_info(x)===x);`);
    const run=Bun.spawnSync([process.execPath,probe]);
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("1 1 true true");
    m=moduleIndex(src,out);
    await m.writePaths(new Map(),true);
    for (const key of ["library/@first","library/@second"]) expect((await config()).compilerOptions.paths[key]).toBeDefined();
    m=moduleIndex(src,out);
    const next=await emit(app,use("Second")+methods("Second"));
    await m.writePaths(new Map([[app,next]]),true);
    const last=await config();
    expect(last.compilerOptions.paths["library/@first"]).toBeUndefined();
    expect(last.compilerOptions.paths["library/@second"]).toBeDefined();
  });
});

test("LLVM coverage records support both module and named associated constants", async () => {
  const base="rustc_codegen_llvm/src/coverageinfo/";
  const rs=readFileSync("compiler/"+base+"ffi.rs","utf8");
  const use=`use crate::coverageinfo::ffi;
pub fn counter_for_unreachable_region() -> ffi::Counter { ffi::Counter::ZERO }
pub fn kind_for_counter_expression() -> ffi::CounterKind { ffi::CounterKind::Expression }
pub fn preserve_counter_expression(expr: ffi::CounterExpression) -> ffi::CounterExpression { expr }
`;
  const named=use.replace("ffi;","ffi::{Counter, CounterExpression, CounterKind};").replaceAll("ffi::Counter","Counter");
  await fixture({},async (_,out)=>{
    const f=join(process.cwd(),"compiler",base,"ffi.rs");
    const c=join(process.cwd(),"compiler",base,"mapgen/covfun.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex("compiler",join(out,arch),hostCfg(arch));
      const ts=translate(rs,m.target(f),m.resolver(f,m.target(f),()=>undefined,true));
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(m.target(f),ts);
      const emit=(source:string,provider=ts)=>translate(source,m.target(c),
        m.resolver(c,m.target(c),file=>file===f ? provider : undefined,true));
      for (const source of [use,named]) {
        expect(()=>emit(source.replace("ZERO","UNKNOWN"))).toThrow();
        expect(()=>emit(source,ts.replace("id: 0","id: 1"))).toThrow();
        expect(()=>emit(source,"export interface Counter {}")).toThrow();
        const body=emit(source);
        expect(similarity(source,body)).toBeGreaterThanOrEqual(0.6);
        await Bun.write(m.target(c),body);
        await m.writePaths(new Map([[f,ts],[c,body]]));
        const config=await Bun.file(join(out,arch,"tsconfig.json")).json();
        expect(Object.keys(config.compilerOptions.paths).some(key=>key.includes("coverageinfo"))).toBe(false);
        const probe=join(out,arch,"probe.ts");
        await Bun.write(probe,`import * as api from "./${base}mapgen/covfun";
const lhs=api.counter_for_unreachable_region();
lhs.id=7;
const rhs=api.counter_for_unreachable_region();
const expr=api.preserve_counter_expression({kind:1,lhs,rhs});
console.log(expr.lhs.id,expr.rhs.id,expr.rhs.kind,api.kind_for_counter_expression());`);
        const run=Bun.spawnSync([process.execPath,probe]);
        expect(run.stderr.toString()).toBe("");
        expect(run.stdout.toString().trim()).toBe("7 0 0 2");
      }
    }
  });
});

test("repr(C) records reject unsupported layouts and invalid const literals",()=>{
  const rs=readFileSync("compiler/rustc_codegen_llvm/src/coverageinfo/ffi.rs","utf8");
  for (const bad of ["kind: CounterKind::Missing, id: 0","id: 4294967296, kind: CounterKind::Zero",
      "id: 0, id: 0","kind: CounterKind::Zero","kind: CounterKind::Zero, id: 0, extra: 1"])
    expect(()=>translate(rs.replace("kind: CounterKind::Zero, id: 0",bad))).toThrow();
  expect(()=>translate(rs.replace("pub(crate) id: u32","id: u32"))).toThrow();
  expect(()=>translate(rs.replace("repr(C)","repr(C, packed)"))).toThrow();
});

test("a public module cannot expose crate-only coverage records to another crate",async ()=>{
  const rs=readFileSync("compiler/rustc_codegen_llvm/src/coverageinfo/ffi.rs","utf8");
  const consumer="use renamed::ffi::Counter; pub fn zero_counter() -> Counter { Counter::ZERO }";
  await fixture({"library/Cargo.toml":library,"library/src/lib.rs":"pub mod ffi;",
    "library/src/ffi.rs":rs,"demo/Cargo.toml":client,"demo/src/lib.rs":consumer},async(src,out)=>{
    const m=moduleIndex(src,out),f=join(src,"library/src/ffi.rs"),c=join(src,"demo/src/lib.rs");
    const ts=translate(rs,m.target(f),m.resolver(f,m.target(f),()=>undefined,true));
    expect(()=>translate(consumer,m.target(c),m.resolver(c,m.target(c),p=>p===f ? ts : undefined,true)))
      .toThrow(/不可見/);
  });
});

test("coverage record literals follow module and renamed imports with nested checked fields",async()=>{
  const base="rustc_codegen_llvm/src/coverageinfo/";
  const f=join(process.cwd(),"compiler",base,"ffi.rs"),c=join(process.cwd(),"compiler",base,"mapgen/covfun.rs");
  const rs=readFileSync(f,"utf8");
  const spans=readFileSync(join(process.cwd(),"compiler",base,"mapgen/spans.rs"),"utf8");
  const covfun=readFileSync(c,"utf8");
  const literal=(source:string,name:string)=>source.match(new RegExp("ffi::"+name+" \\{ [a-z_, ]+ \\}"))![0];
  const use=`use crate::coverageinfo::ffi;
pub fn make_coverage_span(file_id: u32, start_line: u32, start_col: u32, end_line: u32, end_col: u32) -> ffi::CoverageSpan {
    ${literal(spans,"CoverageSpan")}
}
pub fn make_code_region(cov_span: ffi::CoverageSpan, counter: ffi::Counter) -> ffi::CodeRegion {
    ${literal(covfun,"CodeRegion")}
}
pub fn make_branch_region(cov_span: ffi::CoverageSpan, true_counter: ffi::Counter, false_counter: ffi::Counter) -> ffi::BranchRegion {
    ${literal(covfun,"BranchRegion")}
}
pub fn make_counter_expression(id: u32) -> ffi::CounterExpression {
    ffi::CounterExpression {
        lhs: ffi::Counter { kind: ffi::CounterKind::Expression, id },
        kind: ffi::ExprKind::Add,
        rhs: ffi::Counter::ZERO,
    }
}
`;
  const named=use.replaceAll("ffi::","").replace(/\bCounter\b/g,"C")
    .replace("ffi;","ffi::{CoverageSpan, CodeRegion, BranchRegion, CounterExpression, ExprKind, CounterKind, Counter as C};");
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch),m=moduleIndex("compiler",dest,hostCfg(arch));
      const ts=translate(rs,m.target(f),m.resolver(f,m.target(f),()=>undefined,true));
      await Bun.write(m.target(f),ts);
      const emit=(source:string,provider=ts)=>translate(source,m.target(c),
        m.resolver(c,m.target(c),p=>p===f ? provider : undefined,true));
      const alias=use.replaceAll("ffi::","cov::").replace("ffi;","ffi as cov;");
      for (const source of [use,named,alias]) {
        for (const invalid of ["","id, id","missing","id: 4294967296","id: -1"])
          expect(()=>emit(source.replace(", id }",", "+invalid+" }"))).toThrow();
        expect(()=>emit(source.replace("::Expression,","::Unknown,"))).toThrow();
        expect(()=>emit(source.replace("id: u32) ->","other: u32) ->"))).toThrow();
        expect(()=>emit(source,ts.replace("declare id: u32","declare id: u16"))).toThrow();
        const body=emit(source);
        expect(similarity(source,body)).toBeGreaterThanOrEqual(0.6);
        expect(body).toContain("return { cov_span, true_counter, false_counter };");
        expect(body).toContain(source===use ? "satisfies ffi.Counter" : source===alias ? "satisfies cov.Counter" : "satisfies C");
        await Bun.write(m.target(c),body);
        await m.writePaths(new Map([[f,ts],[c,body]]));
        const probe=join(dest,"probe.ts");
        await Bun.write(probe,`import * as api from "./${base}mapgen/covfun";
const span=api.make_coverage_span(4,1,2,3,5);
const expr=api.make_counter_expression(17);
const branch=api.make_branch_region(span,expr.lhs,expr.rhs);
const code=api.make_code_region(span,branch.true_counter);
console.log(branch.cov_span.file_id,code.cov_span.end_col,code.counter.id,code.counter.kind,branch.false_counter.id,expr.kind);`);
        const run=Bun.spawnSync([process.execPath,probe]);
        expect(run.stderr.toString()).toBe("");
        expect(run.stdout.toString().trim()).toBe("4 5 17 2 0 1");
      }
    }
  });
});

test("explicit excerpt aliases override indexed modules but yield to nearer block imports",async()=>{
  await fixture({"Cargo.toml":manifest,"src/lib.rs":"pub mod previous; pub mod current; pub mod consumer;",
    "src/previous.rs":"pub enum Choice { Previous, Other }","src/current.rs":"pub enum Selection { Default, Current }",
    "src/consumer.rs":"use crate::previous as values;"},async(src,out)=>{
    const m=moduleIndex(src,out),c=join(src,"src/consumer.rs");
    const r=m.resolver(c,m.target(c),()=>undefined,true);
    const binding=(id:string)=>({path:["crate",id],local:"values",vis:"" as const,glob:false});
    const current=binding("current"),previous=binding("previous");
    const choice=["values","Choice"],selection=["values","Selection"];
    expect(m.resolver(c,m.target(c),()=>undefined,true).qualified!(choice,[],true,[])?.name).toBe("values.Choice");
    expect(r.qualified!(selection,[],true,[],current)?.name).toBe("values.Selection");
    expect(()=>r.qualified!(choice,[],true,[],current)).toThrow();
    expect(r.qualified!(choice,[],true,[[previous]],current)?.name).toBe("values.Choice");
    expect(()=>r.qualified!(selection,[],true,[[previous]],current)).toThrow();
  });
});

test("block module shadows an outer alias and shares its import with a crate-relative signature",async()=>{
  const rs=`use crate::current as values;
pub fn current_selected_value() -> values::Selection {
    values::Selection::Current
}
pub fn locally_selected_value(keep_previous: bool) -> crate::previous::Choice {
    use crate::previous as values;
    if keep_previous { values::Choice::Previous } else { values::Choice::Other }
}`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":"pub mod previous; pub mod current; pub mod consumer;",
    "src/previous.rs":"pub enum Choice { Previous, Other }","src/current.rs":"pub enum Selection { Default, Current }",
    "src/consumer.rs":rs},async(src,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(src,join(out,arch),hostCfg(arch)),outputs=new Map<string,string>();
      for (const id of ["previous","current","consumer"]) {
        const file=join(src,"src/"+id+".rs"),source=readFileSync(file,"utf8");
        const ts=translate(source,m.target(file),m.resolver(file,m.target(file),p=>outputs.get(p),true));
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        outputs.set(file,ts);
        await Bun.write(m.target(file),ts);
      }
      await m.writePaths(outputs);
      const file=join(src,"src/consumer.rs"),ts=outputs.get(file)!;
      expect(ts.match(/from "\.\/previous"/g)).toHaveLength(1);
      expect(ts).toContain('import * as values from "./current";');
      expect(ts).toContain('const values = $crate$previous;');
      const api=await import(m.target(file));
      expect(api.current_selected_value()).toBe(1);
      expect(api.locally_selected_value(true)).toBe(0);
      expect(api.locally_selected_value(false)).toBe(1);
    }
  });
});

test("a renamed MIR module in an excerpt projects only its verified enum members",async()=>{
  const f=join(process.cwd(),"compiler/rustc_codegen_ssa/src/mir/mod.rs");
  const source=`use rustc_middle::mir as body;
pub fn direct_call_source() -> body::CallSource { body::CallSource::Use }
pub fn immutable_place_mutability() -> body::Mutability { body::Mutability::Not }
pub fn negate_unary_operation() -> body::UnOp { body::UnOp::Neg }
pub fn argument_local_kind() -> body::LocalKind { body::LocalKind::Arg }
`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch);
      const m=moduleIndex("compiler",dest,hostCfg(arch)),target=m.target(f);
      const emit=(rs:string)=>translate(rs,target,m.resolver(f,target,()=>undefined,true));
      expect(()=>emit(source.replace("::Arg","::Missing"))).toThrow("無法解析路徑");
      expect(()=>emit(source.replace("use ","pub use "))).toThrow();
      const body=emit(source);
      expect(similarity(source,body)).toBeGreaterThanOrEqual(0.6);
      expect(body).toContain('import * as body from "rustc_middle/mir";');
      await Bun.write(target,body);
      await m.writePaths(new Map([[f,body]]));
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["rustc_middle/mir"]).toEqual(["./rustc_middle/src/mir/mod.enums.ts"]);
      expect(paths["body"]).toBeUndefined();
      const api=await import(target);
      expect([api.direct_call_source(),api.immutable_place_mutability(),api.negate_unary_operation(),
        api.argument_local_kind()]).toEqual([3,0,1,1]);
    }
  });
},120000);

test("a target module alias keeps macro enum types and string constructors in one namespace",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/metadata.rs");
  const source=`use rustc_target::spec as target;
pub fn choose_operating_system() -> target::Os { target::Os::Other("外部🧑‍💻") }
pub fn choose_target_architecture() -> target::Arch { target::Arch::AArch64 }
pub fn choose_configuration_abi() -> target::CfgAbi { target::CfgAbi::AbiV2 }
pub fn choose_llvm_architecture_abi() -> target::LlvmAbi { target::LlvmAbi::Ilp32 }
pub fn choose_relocation_model() -> target::RelocModel { target::RelocModel::Static }
`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch),m=moduleIndex("compiler",dest,hostCfg(arch)),entry=m.target(file);
      const render=(rs:string)=>translate(rs,entry,m.resolver(file,entry,()=>undefined,true));
      expect(()=>render(source.replace("::AArch64","::Missing"))).toThrow();
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain('import * as target from "rustc_target/spec";');
      expect(ts).toContain("choose_operating_system(): target.Os");
      expect(ts).not.toContain("Variant<typeof");
      await Bun.write(entry,ts);
      await m.writePaths(new Map([[file,ts]]));
      const config=async()=>(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      const paths=await config();
      const module=join(dest,paths["rustc_target/spec"][0]);
      expect(readFileSync(module,"utf8")).toContain('export type Arch = import("@rc2ts/compat").Variant<typeof Arch>;');
      const api=await import(entry),spec=await import(module);
      expect(api.choose_operating_system()).toEqual({tag:54,v:"外部🧑‍💻"});
      expect([api.choose_target_architecture(),api.choose_configuration_abi(),
        api.choose_llvm_architecture_abi(),api.choose_relocation_model(),spec.Arch.X86_64]).toEqual([0,1,0,0,28]);
      expect(spec.Arch.Other("新🦀")).toEqual({tag:30,v:"新🦀"});
      await moduleIndex("compiler",dest,hostCfg(arch)).writePaths(new Map(),true);
      expect((await config())["rustc_target/spec"]).toEqual(paths["rustc_target/spec"]);
      await moduleIndex("compiler",dest,hostCfg(arch)).writePaths(new Map([[file,"export {};"]]),true);
      const after=await config();
      expect(after["rustc_target/spec"]).toBeUndefined();
      expect(after["enum:rustc_target::spec::Arch"]).toBeUndefined();
    }
  });
},120000);

test("unsupported macro enum constructors do not prevent a private type-only namespace",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/metadata.rs");
  const source=`use rustc_target::spec as target;
pub fn preserve_target_environment(environment: target::Env) -> target::Env { environment }`;
  await fixture({},async(_,out)=>{
    const m=moduleIndex("compiler",out),target=m.target(file);
    const ts=translate(source,target,m.resolver(file,target,()=>undefined,true));
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type * as target from "types/rustc_target/spec";');
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    await m.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["enum:rustc_target::spec::Env"]).toBeUndefined();
    expect(paths["rustc_target/spec"]).toBeUndefined();
  });
});

test("target consistency patterns verify the imported enum before matching a string payload",async()=>{
  const file=join(process.cwd(),"compiler/rustc_target/src/spec/consistency.rs");
  const upstream=readFileSync(file,"utf8");
  const builtin=(field:string)=>[...upstream.matchAll(/!matches!\(self\.(\w+), \w+::Other\(_\)\)/g)]
    .find(match=>match[1]===field)![0].replace("self.","");
  const alternatives=upstream.match(/CfgAbi::SoftFloat \| CfgAbi::Unspecified \| CfgAbi::Other\(_\)/)![0];
  const body=`pub fn builtin_target_architecture(arch: Arch) -> bool {
    ${builtin("arch")}
}
pub fn builtin_operating_system(os: Os) -> bool {
    ${builtin("os")}
}
pub fn supported_configuration_abi(cfg_abi: CfgAbi) -> bool {
    matches!(cfg_abi, ${alternatives})
}
pub fn builtin_llvm_abi(llvm_abiname: LlvmAbi) -> bool {
    ${builtin("llvm_abiname")}
}`;
  const named="use crate::spec::{Arch, CfgAbi, LlvmAbi, Os};\n"+body;
  const alias="use crate::spec as spec;\n"+body.replace(/\b(Arch|CfgAbi|LlvmAbi|Os)\b/g,"spec::$1");
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      for (const [kind,source] of [["named",named],["alias",alias]]) {
        const dest=join(out,arch,kind),m=moduleIndex("compiler",dest,hostCfg(arch)),target=m.target(file);
        const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
        expect(()=>emit(source.replace("Arch::Other","Os::Other"))).toThrow("模式不屬於");
        expect(()=>emit(source.replace("Arch::Other(_)","Arch::Other"))).toThrow();
        expect(()=>emit(source.replace("Arch::Other","Arch::AArch64"))).toThrow();
        expect(()=>emit(source.replace("CfgAbi::SoftFloat","CfgAbi::Missing"))).toThrow();
        expect(()=>emit(source.replace("!matches!(arch","let arch = os; !matches!(arch"))).toThrow();
        expect(()=>emit(source.replace("!matches!(arch","use crate::spec as matches; !matches!(arch"))).toThrow();
        const ts=emit(source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        expect(ts).toContain("!matches(arch, "+(kind==="alias"?"spec.":"")+"Arch.Other)");
        await Bun.write(target,ts);
        await m.writePaths(new Map([[file,ts]]));
        const api=await import(target);
        const spec=await import(join(dest,"rustc_target/src/spec/mod.enums.ts"));
        for (const [name,fn] of [["Arch","builtin_target_architecture"],["Os","builtin_operating_system"],
          ["CfgAbi","supported_configuration_abi"],["LlvmAbi","builtin_llvm_abi"]]) {
          const cfg=name==="CfgAbi";
          for (const [id,value] of Object.entries(spec[name])) {
            if (typeof value==="number") expect(api[fn](value)).toBe(!cfg || ["SoftFloat","Unspecified"].includes(id));
          }
          for (const s of ["","外部🧑‍💻","新🦀"]) expect(api[fn](spec[name].Other(s))).toBe(cfg);
        }
      }
    }
  });
},120000);

test("linker matches! resolves reexported unit enums and renamed imports",async()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/link.rs");
  const patterns=readFileSync(file,"utf8").match(/matches!\(crate_type, CrateType::\w+ \| CrateType::\w+\)/g)!;
  expect(patterns).toHaveLength(2);
  const body=`pub fn links_static_library(crate_type: CrateType) -> bool {
    ${patterns[0]}
}
pub fn links_dynamic_rust_library(crate_type: CrateType) -> bool {
    ${patterns[1]}
}`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      for (const [binding,name] of [["::CrateType","CrateType"],["::CrateType as Kind","Kind"],[" as s","s::CrateType"]]) {
        const dest=join(out,arch,name.replaceAll("::",".")),m=moduleIndex("compiler",dest,hostCfg(arch)),target=m.target(file);
        const source="use rustc_structures"+binding+";\n"+body.replaceAll("CrateType",name);
        const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
        expect(()=>emit(source.replace("::Rlib","::Missing"))).toThrow("未知的列舉成員");
        expect(()=>emit(source.replace("::Rlib","::Rlib(_)"))).toThrow();
        expect(()=>emit(source.replace(name+"::Rlib","NativeLibKind::Rlib"))).toThrow("模式不屬於");
        const ts=emit(source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
        const owner=name.replaceAll("::",".");
        expect(ts).toContain(`matches(crate_type, ${owner}.Rlib, ${owner}.StaticLib)`);
        await Bun.write(target,ts);
        await m.writePaths(new Map([[file,ts]]));
        const api=await import(target);
        const {CrateType}=await import(join(dest,"rustc_structures/src/crate_type.CrateType.enum.ts"));
        for (const [id,value] of Object.entries(CrateType)) {
          if (typeof value!=="number") continue;
          expect(api.links_static_library(value)).toBe(["Rlib","StaticLib"].includes(id));
          expect(api.links_dynamic_rust_library(value)).toBe(["Dylib","ProcMacro"].includes(id));
        }
      }
    }
  });
},120000);

test("matches! resolves MIR enum names from the active module globs only",async()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_transform/src/known_panics_lint.rs");
  const lint=readFileSync(file,"utf8"),num=readFileSync("compiler/rustc_codegen_cranelift/src/num.rs","utf8");
  const source=`use rustc_middle::mir::*;
pub fn check_shift_overflow(op: BinOp) -> bool {
    ${lint.match(/matches!\(op, BinOp::Shr \| BinOp::Shl\)/)![0]}
}
pub fn binary_op_requires_same_layout(bin_op: BinOp) -> bool {
    ${num.match(/!matches!\(bin_op, BinOp::Shl [^)]+\)/)![0]}
}
`;
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch),m=moduleIndex("compiler",dest,hostCfg(arch)),target=m.target(file);
      const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
      expect(()=>emit("use rustc_public::mir::*;\n"+source)).toThrow("無法確認標準 matches 巨集");
      expect(()=>emit(source.replace("rustc_middle::mir","rustc_middle::thir"))).toThrow();
      expect(()=>emit(source.replace("BinOp::Shr","BinOp::Missing"))).toThrow("未知的列舉成員");
      expect(()=>emit(source.replace("BinOp::Shr","UnOp::Not"))).toThrow("模式不屬於");
      const ts=emit(source);
      expect(ts).toContain('import { BinOp } from "rustc_middle/mir";');
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
      await Bun.write(target,ts);
      await m.writePaths(new Map([[file,ts]]));
      const api=await import(target);
      const {BinOp}=await import(join(dest,"rustc_middle/src/mir/mod.enums.ts"));
      const variants=Object.entries(BinOp).filter(([,v])=>typeof v==="number");
      expect(variants.length).toBe(26);
      for (const [id,value] of variants) {
        expect(api.check_shift_overflow(value)).toBe(["Shr","Shl"].includes(id));
        expect(api.binary_op_requires_same_layout(value)).toBe(!["Shr","Shl","ShrUnchecked","ShlUnchecked"].includes(id));
      }
    }
  });
},120000);

test("matches! rejects ambiguous glob origins even if both enums have the same variants",async()=>{
  const source="use renamed::left::*; use renamed::right::*; pub fn shift(op: BinOp) -> bool { matches!(op, BinOp::Shr | BinOp::Shl) }";
  await fixture({
    "demo/Cargo.toml":client,"demo/src/lib.rs":source,
    "library/Cargo.toml":library,"library/src/lib.rs":"pub mod left; pub mod right;",
    "library/src/left.rs":"pub enum BinOp { Shr, Shl }",
    "library/src/right.rs":"pub enum BinOp { Shl, Shr }",
  },async(src,out)=>{
    const file=join(src,"demo/src/lib.rs"),m=moduleIndex(src,out),target=m.target(file);
    expect(()=>translate(source,target,m.resolver(file,target,()=>undefined,true))).toThrow("萬用匯入名稱衝突 BinOp");
  });
});

test("rustc_middle lifetime aliases share type IR namespaces, imported defaults and applied slots",async()=>{
  const root=join(process.cwd(),"compiler/rustc_middle/src");
  const sty=join(root,"ty/sty.rs"),solve=join(root,"traits/solve.rs");
  function aliases(file:string,until:string) {
    const rs=readFileSync(file,"utf8");
    return rs.slice(rs.indexOf("pub type "),rs.indexOf(until));
  }
  const types="use rustc_type_ir::{self as ir, MayBeErased};\nuse crate::ty::{TyCtxt};\n"+aliases(sty,"pub trait Article");
  const goals="use rustc_type_ir as ir;\nuse crate::ty::{self, Ty, TyCtxt};\n"+aliases(solve,"// Interning CanonicalInput");
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch),m=moduleIndex("compiler",dest,hostCfg(arch));
      const emit=(file:string,rs:string)=>translate(rs,m.target(file),m.resolver(file,m.target(file),()=>undefined,true));
      const outputs=new Map<string,string>();
      for (const [file,source] of [[sty,types],[solve,goals]]) {
        const ts=emit(file,source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        expect(ts.match(/^export type /gm)).toHaveLength(file===sty ? 26 : 7);
        expect(ts).toContain('import type * as ir from "types/rustc_type_ir";');
        outputs.set(file,ts);
        await Bun.write(m.target(file),ts);
      }
      expect(outputs.get(sty)).toContain("TypingMode<$tcx, S = MayBeErased> = ir.TypingMode<TyCtxt<$tcx>, S>");
      expect(outputs.get(sty)).toContain('import("type:rustc_middle::ty::sty::TyKind::applied").TyKind<$tcx>');
      expect(outputs.get(solve)).toContain("Goal<$tcx, P> = ir.solve.Goal<TyCtxt<$tcx>, P>");
      expect(outputs.get(solve)).toContain("ty.List<readonly [ty.OpaqueTypeKey<$tcx>, Ty<$tcx>]>");
      const consumer=join(root,"ty/generics.rs");
      const body=`use crate::ty;
use rustc_span::Symbol;
use rustc_hir::def_id::DefId;
pub fn named_for_printing(name: Symbol) -> ty::BoundRegionKind<'static> { ty::BoundRegionKind::NamedForPrinting(name) }
pub fn named_region(id: DefId) -> ty::BoundRegionKind<'static> { ty::BoundRegionKind::Named(id) }
pub fn anonymous_type() -> ty::BoundTyKind<'static> { ty::BoundTyKind::Anon }
pub fn parameter_type(id: DefId) -> ty::BoundTyKind<'static> { ty::BoundTyKind::Param(id) }
pub fn anonymous_region() -> ty::BoundRegionKind<'static> { ty::BoundRegionKind::Anon }
pub fn closure_environment() -> ty::BoundRegionKind<'static> { ty::BoundRegionKind::ClosureEnv }`;
      const js=emit(consumer,body);
      expect(similarity(body,js)).toBeGreaterThanOrEqual(.6);
      outputs.set(consumer,js);
      await Bun.write(m.target(consumer),js);
      await m.writePaths(outputs);
      const applied=readFileSync(join(dest,"rustc_middle/src/ty/sty.TyKind.applied.d.ts"),"utf8");
      expect(applied.match(/readonly /g)).toHaveLength(13);
      expect(applied).toContain('readonly Ty: import("type:rustc_middle::ty::Ty").Ty<$tcx>');
      const paths=JSON.parse(readFileSync(join(dest,"tsconfig.json"),"utf8")).compilerOptions.paths;
      expect(paths["enum:rustc_type_ir::solve::CandidateSource"]).toBeUndefined();
      for (const file of [sty,solve]) expect(Object.keys(await import(m.target(file)))).toEqual([]);
      const binder=readFileSync(join(process.cwd(),"compiler/rustc_type_ir/src/binder.rs"),"utf8");
      const enums=binder.match(/pub enum Bound(?:Region|Ty)Kind<[^]*?\n}/g)!;
      expect(enums).toHaveLength(2);
      const dir=join(dest,"rustc_type_ir/src/binder.BoundRegionKind");
      const shared=readFileSync(join(dest,"rustc_type_ir/src/binder.Interner.fields/fields.ts"),"utf8");
      expect(similarity(enums.join("\n"),shared)).toBeGreaterThanOrEqual(.6);
      expect(shared.match(/import type/g)).toHaveLength(1);
      const api=await import(m.target(consumer));
      const {BoundRegionKind}=await import(join(dir,"binder.BoundRegionKind.enum.ts"));
      const {BoundTyKind}=await import(join(dest,"rustc_type_ir/src/binder.BoundTyKind/binder.BoundTyKind.enum.ts"));
      expect(api.anonymous_type()).toBe(0);
      expect(api.parameter_type(123)).toEqual({v1:123});
      expect((await import(join(dest,"rustc_middle/src/ty/mod.crate.enums.ts"))).BoundTyKind).toBe(BoundTyKind);
      expect(BoundTyKind).not.toBe(BoundRegionKind);
      expect(api.anonymous_region()).toBe(0);
      expect(api.closure_environment()).toBe(3);
      expect(api.named_for_printing("符號🦀")).toEqual({v1:"符號🦀"});
      expect(api.named_region(321)).toEqual({v2:321});
      expect((await import(join(dest,"rustc_middle/src/ty/mod.crate.enums.ts"))).BoundRegionKind).toBe(BoundRegionKind);
      expect(()=>emit(solve,goals.replace("TyCtxt<'tcx>","TyCtxt<'other>"))).toThrow("未宣告的生命週期");
      expect(()=>emit(solve,goals.replace("&'tcx","&'other"))).toThrow("未宣告的生命週期");
      expect(()=>emit(solve,goals.replace("Goal<'tcx, P>","Goal<P, 'tcx>"))).toThrow("無效的生命週期");
      expect(()=>emit(solve,goals.replace("Goal<'tcx, P>","Goal<'tcx, 'tcx, P>"))).toThrow("無效的生命週期");
      expect(()=>emit(sty,types.replace("S = MayBeErased","S = Missing"))).toThrow("無法確認預設型別");
      expect(()=>emit(sty,types.replace("S = MayBeErased","S = MayBeErased, T"))).toThrow("預設型別參數必須在最後");
      expect(()=>emit(solve,goals.replace("solve::Goal","solve::Missing"))).toThrow();
    }
  });
},60000);

test("sharing binder declarations does not load sibling constructors",async()=>{
  const file=join(process.cwd(),"compiler/rustc_middle/src/ty/sty.rs");
  const rs=readFileSync(file,"utf8");
  const source="use rustc_type_ir::{self as ir, MayBeErased};\nuse crate::ty::{TyCtxt};\n"+
    rs.slice(rs.indexOf("pub type "),rs.indexOf("pub type BoundTyKind<"));
  await fixture({},async(_,out)=>{
    const m=moduleIndex("compiler",out),target=m.target(file);
    const ts=translate(source,target,m.resolver(file,target,()=>undefined,true));
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const paths=JSON.parse(readFileSync(join(out,"tsconfig.json"),"utf8")).compilerOptions.paths;
    expect(paths["enum:rustc_type_ir::binder::BoundRegionKind"]).toBeDefined();
    expect(paths["enum:rustc_type_ir::binder::BoundTyKind"]).toBeUndefined();
    expect(await Bun.file(join(out,"rustc_type_ir/src/binder.BoundTyKind/types.ts")).exists()).toBe(false);
  });
});

test("local lifetime aliases and type namespace reexports share the emitted Binder",async()=>{
  const root=join(process.cwd(),"compiler/rustc_middle/src/ty");
  const sty=join(root,"sty.rs"),predicate=join(root,"predicate.rs");
  const sig=readFileSync(sty,"utf8").split("\n").filter(line=>/^pub type (FnSig|Binder|PolyFnSig|CanonicalPolyFnSig)</.test(line));
  const imports="use rustc_type_ir::{self as ir};\nuse crate::infer::canonical::Canonical;\nuse crate::ty::{TyCtxt};\n";
  const provider=imports+sig.join("\n");
  const consumer="use rustc_type_ir as ir;\nuse crate::ty::{self, Ty, TyCtxt};\n"+
    readFileSync(predicate,"utf8").split("\n").filter(line=>/^pub type (Poly)?(Arg|Type|Region)?OutlivesClause</.test(line)).join("\n");
  const key="type:rustc_middle::ty::sty::Binder";
  const stub="./rustc_middle/src/ty/sty.types.d.ts",implementation="./rustc_middle/src/ty/sty.ts";
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch);
      const build=async(entries:string[][],incremental:boolean)=>{
        const m=moduleIndex("compiler",dest,hostCfg(arch)),outputs=new Map<string,string>();
        for (const [file,source] of entries) {
          const target=m.target(file);
          const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,dep=>outputs.get(dep),true));
          const ts=emit(source);
          if (source===provider || source===consumer) expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
          if (source===provider) {
            expect(ts).toContain("Canonical<$tcx, Binder<$tcx, FnSig<$tcx>>>");
            expect(emit(imports+sig.toReversed().join("\n"))).toContain("PolyFnSig<$tcx> = Binder<$tcx, FnSig<$tcx>>");
            expect(()=>emit(source.replace("Binder<'tcx, FnSig<'tcx>>","Binder<'tcx>"))).toThrow("別名泛型參數數量不符");
            expect(()=>emit(source.replace("FnSig<'tcx>>","FnSig<'other>>"))).toThrow("未宣告的生命週期");
          }
          if (source===consumer) expect(ts).toContain("ty.Binder<$tcx, TypeOutlivesClause<$tcx>>");
          outputs.set(file,ts);
          await Bun.write(target,ts);
        }
        await m.writePaths(outputs,incremental);
        return (await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths[key]?.[0];
      };
      expect(await build([[predicate,consumer]],false)).toBe(stub);
      expect(await build([[sty,provider]],true)).toBe(implementation);
      expect(await build([[predicate,consumer]],true)).toBe(implementation);
      expect(await build([[sty,"pub type Binder<T> = T;"]],true)).toBe(stub);
      expect(await build([[sty,"pub type Other = bool;"]],true)).toBe(stub);
      expect(await build([[sty,provider],[predicate,consumer]],false)).toBe(implementation);
    }
  });
},60000);

test("predicate constructors share generic payloads through crate::ty across build orders",async()=>{
  const root=join(process.cwd(),"compiler/rustc_middle/src/ty");
  const predicate=join(root,"predicate.rs"),consumer=join(root,"generics.rs");
  const aliases=readFileSync(predicate,"utf8").split("\n").filter(line=>
    /^pub type (Existential|RegionConstraint|RegionEqPredicate|OutlivesClause|ArgOutlivesClause)/.test(line));
  expect(aliases).toHaveLength(7);
  const provider="use rustc_type_ir as ir;\nuse crate::ty::{self, TyCtxt};\n"+aliases.join("\n");
  const calls=`use crate::ty;
use rustc_hir::def_id::DefId;
pub fn region_equal(value: ty::RegionEqPredicate<'_>) -> ty::RegionConstraint<'_> { ty::RegionConstraint::Eq(value) }
pub fn region_outlives(value: ty::ArgOutlivesClause<'_>) -> ty::RegionConstraint<'_> { ty::RegionConstraint::Outlives(value) }
pub fn existential_trait(value: ty::ExistentialTraitRef<'_>) -> ty::ExistentialPredicate<'_> { ty::ExistentialPredicate::Trait(value) }
pub fn existential_projection(value: ty::ExistentialProjection<'_>) -> ty::ExistentialPredicate<'_> { ty::ExistentialPredicate::Projection(value) }
pub fn existential_auto_trait(id: DefId) -> ty::ExistentialPredicate<'static> { ty::ExistentialPredicate::AutoTrait(id) }`;
  const ir=readFileSync("compiler/rustc_type_ir/src/predicate.rs","utf8");
  await fixture({},async(_,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch);
      const build=async(entries:string[][],incremental=false)=>{
        const m=moduleIndex("compiler",dest,hostCfg(arch)),outputs=new Map<string,string>();
        for (const [file,source] of entries) {
          const target=m.target(file);
          const ts=translate(source,target,m.resolver(file,target,dep=>outputs.get(dep),true));
          expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
          outputs.set(file,ts);
          await Bun.write(target,ts);
        }
        await m.writePaths(outputs,incremental);
        return readFileSync(join(dest,"@deps/compiler/crate-types/rustc_middle/ty.exports.d.ts"),"utf8");
      };
      const forwarding='import("rustc_middle::ty::RegionEqPredicate").RegionEqPredicate<$L0>';
      expect(await build([[consumer,calls]])).not.toContain(forwarding);
      expect(await build([[predicate,provider]],true)).toContain(forwarding);
      const source=readFileSync(predicate,"utf8");
      const full="use rustc_type_ir as ir;\nuse crate::ty::{self, Ty, TyCtxt};\n"+
        source.slice(source.indexOf("pub type "),source.indexOf("/// A statement"));
      expect(full.match(/^pub type /gm)).toHaveLength(26);
      expect(await build([[predicate,full],[consumer,calls]])).toContain(forwarding);
      const candidate=readFileSync(join(dest,"rustc_type_ir/src/predicate.SelectAssocCandidate.types.d.ts"),"utf8");
      expect(candidate).toContain('K = import("type:rustc_type_ir::term_kind::AliasTermKind").AliasTermKind<I>');
      for (const name of ["RegionConstraint","ExistentialPredicate"]) {
        const source=ir.match(new RegExp("pub enum "+name+"<[^]*?\\n}"))![0];
        const fields=readFileSync(join(dest,"rustc_type_ir/src/predicate."+name,"fields.ts"),"utf8");
        expect(similarity(source,fields)).toBeGreaterThanOrEqual(.6);
      }
      const api=await import(join(dest,"rustc_middle/src/ty/generics.ts"));
      expect(api.region_equal("a")).toEqual({v1:"a"});
      expect(api.region_outlives("b")).toEqual({v0:"b"});
      expect(api.existential_trait("c")).toEqual({v0:"c"});
      expect(api.existential_projection("d")).toEqual({v1:"d"});
      expect(api.existential_auto_trait("🦀")).toEqual({v2:"🦀"});
    }
  });
},60000);

test("qualified defaults bind earlier parameters through the defining crate's reexports",async()=>{
  const src=`use renamed as ir;
use renamed::Candidate;
pub type Inferred<T, U> = ir::Candidate<T, U>;
pub type Explicit<T, U> = Candidate<T, U, ir::Kind<U, T>>;`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod origin; mod value; pub use origin::Pair as Kind; pub use value::*;",
    "library/src/origin.rs":"pub struct Pair<A, B>(A, B);",
    "library/src/value.rs":`use crate as ty;
pub struct Candidate<I, J, K = ty::Kind<J, I>> { field: K }
pub struct Missing<I, K = ty::Other<I>> { field: K }
pub struct Wrong<I, K = ty::Kind<I>> { field: K }
pub struct Unknown<I, K = ty::Kind<I, X>> { field: K }
pub struct Shadow<ty, K = ty::Kind<ty, ty>> { field: K }`,
    "client/Cargo.toml":client,
    "client/src/lib.rs":src+"\nmod ty { pub struct Kind<A,B>(B,A); }",
  },async(root,out)=>{
    const file=join(root,"client/src/lib.rs"),m=moduleIndex(root,out),target=m.target(file);
    const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=run(src);
    expect(ts).toContain("ir.Candidate<T, U>");
    expect(ts).toContain("Candidate<T, U, ir.Kind<U, T>>");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const config=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const decl=readFileSync(join(out,config["type:library::value::Candidate"][0]),"utf8");
    expect(decl).toContain('K = import("type:library::origin::Pair").Pair<J, I>');
    expect(()=>run(src.replace("ir::Candidate<T, U>","ir::Candidate<T>"))).toThrow("型別參數");
    for (const name of ["Missing","Wrong","Unknown","Shadow"])
      expect(()=>run("use renamed as ir; pub type Result<T> = ir::"+name+"<T>;")).toThrow();
  });
});

test("external Entry aliases retain lifetime identity on qualified and renamed imports",async()=>{
  const aliases=readFileSync("compiler/rustc_data_structures/src/fx.rs","utf8").split("\n")
    .filter(line=>line.startsWith("pub type Index") && line.includes("Entry<")).join("\n");
  const src="use indexmap::map::Entry as Named;\n"+aliases+"\npub type Borrowed<'a, K, V> = Named<'a, K, V>;";
  await fixture({
    "demo/Cargo.toml":manifest+'\n[dependencies]\nindexmap="=2.14.2"',
    "demo/src/lib.rs":src,
    "../indexmap/Cargo.toml":manifest.replace("demo","indexmap")+'\nversion="2.14.2"',
    "../indexmap/src/lib.rs":"pub mod map;",
    "../indexmap/src/map.rs":"pub enum Entry<'a,K,V> { Occupied(OccupiedEntry<'a,K,V>) } pub struct OccupiedEntry<'a,K,V>(&'a K, V);",
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    const m=moduleIndex(root,out,hostCfg(),new Map(),undefined,[join(root,"../indexmap")]);
    const target=m.target(file);
    const run=(s:string)=>translate(s,target,m.resolver(file,target,()=>undefined,true));
    const ts=run(src);
    expect(ts).toContain('import("indexmap/map").Entry<$a, K, V>');
    expect(ts).toContain('import("indexmap/map").OccupiedEntry<$a, K, V>');
    expect(ts).toContain('Named<$a, K, V>');
    expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const decl=readFileSync(join(out,paths["type:indexmap-2.14.2::map::Entry"][0]),"utf8");
    expect(decl).toContain('Entry<$L0, K, V>');
    expect(decl).toContain('readonly ["indexmap-2.14.2::map::Entry", $L0, K, V]');
    expect(()=>run(src.replace("::Entry<'a, K, V>","::Entry<K, V>"))).toThrow("生命週期");
    expect(()=>run(src.replace("Named<'a, K, V>","Named<'b, K, V>"))).toThrow("未宣告的生命週期");
  });
});

test("grouped generic lifetime imports follow individual definitions in either build order",async()=>{
  const provider=`pub type IndexEntry<'a, K, V> = indexmap::map::Entry<'a, K, V>;
pub type IndexOccupiedEntry<'a, K, V> = indexmap::map::OccupiedEntry<'a, K, V>;`;
  const consumer=`use library::fx::{IndexEntry, IndexOccupiedEntry};
pub type Current<'a, K, V> = IndexEntry<'a, K, V>;
pub type Occupied<'a, K, V> = IndexOccupiedEntry<'a, K, V>;`;
  await fixture({
    "library/Cargo.toml":library+'\n[dependencies]\nindexmap="=2.14.2"',
    "library/src/lib.rs":"pub mod fx;",
    "library/src/fx.rs":provider,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nlibrary={path="../library"}',
    "demo/src/lib.rs":consumer,
    "../indexmap/Cargo.toml":manifest.replace("demo","indexmap")+'\nversion="2.14.2"',
    "../indexmap/src/lib.rs":"pub mod map;",
    "../indexmap/src/map.rs":"pub enum Entry<'a,K,V> { Occupied(OccupiedEntry<'a,K,V>) } pub struct OccupiedEntry<'a,K,V>(&'a K, V);",
  },async(root,out)=>{
    const fx=join(root,"library/src/fx.rs"),demo=join(root,"demo/src/lib.rs");
    const build=async(entries:string[][],incremental=false)=>{
      const m=moduleIndex(root,out,hostCfg(),new Map(),undefined,[join(root,"../indexmap")]);
      const outputs=new Map<string,string>();
      for (const [file,source] of entries) {
        const target=m.target(file);
        const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,dep=>outputs.get(dep),true));
        const ts=emit(source);
        if (file===demo) {
          expect(ts).toContain("IndexEntry<$a, K, V>");
          expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
          expect(()=>emit(source.replace("IndexEntry<'a, K, V>","IndexEntry<'a, K>"))).toThrow("型別參數");
        }
        await Bun.write(target,ts);
        outputs.set(file,ts);
      }
      await m.writePaths(outputs,incremental);
      return (await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    };
    const key="type:library::fx::IndexEntry",other="type:library::fx::IndexOccupiedEntry";
    const stub=["./library/src/fx.types.d.ts"],actual=["./library/src/fx.ts"];
    expect((await build([[demo,consumer]]))[key]).toEqual(stub);
    const partial=await build([[fx,provider.split("\n")[0]]],true);
    expect(partial[key]).toEqual(actual);
    expect(partial[other]).toEqual(stub);
    expect((await build([[fx,provider]],true))[other]).toEqual(actual);
    await build([[fx,provider],[demo,consumer]]);
  });
});

test("inherent functions resolve through type reexports without becoming use targets",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod inner; pub use inner::Pool as Threads;",
    "library/src/inner.rs":`pub struct Pool {}
impl Pool {
  pub(super) fn count() -> usize { 1 }
  fn private() {}
  pub fn instance(&self) {}
  pub fn edit<'a>(&'a mut self, value: bool) {}
  pub fn take(mut self) {}
  fn hidden(&mut self) {}
  pub fn available() {}
  #[cfg(any())] pub fn disabled() {}
}
impl Trait for Pool { fn other() {} }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"use renamed::Threads as Local;",
  },async(root,out)=>{
    const m=moduleIndex(root,out),lib=join(root,"library/src/lib.rs"),demo=join(root,"demo/src/lib.rs");
    expect(m.resolvePath(lib,["Threads","count"])?.kind).toBe("fn");
    expect(m.resolvePath(demo,["Local","available"])?.file).toBe(join(root,"library/src/inner.rs"));
    expect(()=>m.resolvePath(demo,["Local","count"])).toThrow("不可見");
    expect(()=>m.resolvePath(lib,["Threads","private"])).toThrow("不可見");
    expect(m.resolvePath(lib,["Threads","instance"])?.kind).toBe("fn");
    for (const name of ["other","disabled"]) expect(m.resolvePath(lib,["Threads",name])).toBeUndefined();
    const path=m.target(demo);
    for (const method of ["instance","edit","take"]) {
      expect(m.resolvePath(demo,["Local",method])?.file).toBe(join(root,"library/src/inner.rs"));
      expect(()=>translate("use renamed::Threads::"+method+"; pub enum Marker { Item }",
        path,m.resolver(demo,path,()=>undefined,true))).toThrow("尚未解析");
    }
    expect(()=>m.resolvePath(demo,["Local","hidden"])).toThrow("不可見");
    expect(()=>translate("use renamed::Threads::available; pub enum Marker { Item }",
      path,m.resolver(demo,path,()=>undefined,true))).toThrow("尚未解析");
    for (const arch of ["arm64","x64"]) {
      const index=moduleIndex("compiler",join(out,arch),hostCfg(arch));
      const file=join(process.cwd(),"compiler/rustc_thread_pool/src/lib.rs");
      const direct=index.resolvePath(file,["crate","registry","Registry","current_num_threads"]);
      expect(direct?.file).toBe(join(process.cwd(),"compiler/rustc_thread_pool/src/registry.rs"));
      expect(direct?.kind).toBe("fn");
      expect(index.resolvePath(file,["crate","Registry","current_num_threads"])).toEqual(direct);
      const target=index.target(file);
      const body=readFileSync(file,"utf8").match(/pub fn current_num_threads\(\)[^]*?\n}/)![0];
      expect(()=>translate(body,target,index.resolver(file,target,()=>undefined,true))).toThrow("依賴未翻譯");
    }
  });
});

test("generic inherent function paths respect receiver bindings and nested parameter lists",async()=>{
  const calls=`use renamed::Handle;
pub fn combine_inputs(left: bool, right: bool) -> bool { Handle::combine(left, right) }
pub fn combine_three_inputs(left: bool, middle: bool, right: bool) -> bool {
    Handle::combine(Handle::combine(left, middle), right)
}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod inner; pub use inner::Pool as Handle; mod operations;",
    "library/src/operations.rs":`use crate::Handle as Local;
impl<T> Local<T> where T: Copy {
    pub fn combine<U: Into<T>>(a: T, b: U) -> T { b.into() }
}`,
    "library/src/inner.rs":`pub struct Pool<T>(T);
impl<T> Pool<T> {
    pub fn borrowed<U>(&self, arg: U) {}
    pub fn typed(self: Box<Self>) {}
}
impl Pool<u8> { pub fn special() {} }
impl<T> Trait<T> for Pool<T> { fn other() {} }
pub struct Buffer<'a, T, const N: usize>(&'a [T; N]);
impl<'a, T: Clone, const N: usize> Buffer<'a, T, N> {
    pub fn visit<F: Fn(T, T) -> Result<T, T>>(a: (T,T), b: Result<T,T>, f: F) -> bool { true }
}`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":calls,
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),lib=join(root,"library/src/lib.rs"),inner=join(root,"library/src/inner.rs");
    const m=moduleIndex(root,out),target=m.target(file);
    expect(m.resolvePath(file,["Handle","combine"])?.file).toBe(join(root,"library/src/operations.rs"));
    expect(m.resolvePath(inner,["Buffer","visit"])?.kind).toBe("fn");
    for (const name of ["borrowed","typed"]) expect(m.resolvePath(file,["Handle",name])?.file).toBe(inner);
    for (const name of ["special","other"])
      expect(m.resolvePath(file,["Handle",name])).toBeUndefined();
    const provider="export class Pool<T> { static combine<A, B extends A>(a: A, b: B): A { return b; } }";
    const facade='export { Pool as Handle } from "./inner";';
    const emit=(ts:string,via=facade)=>translate(calls,target,m.resolver(file,target,
      dep=>dep===lib ? via : dep===inner ? ts : undefined,true));
    const code=emit(provider);
    expect(similarity(calls,code)).toBeGreaterThanOrEqual(.6);
    expect(code).toContain("Handle.combine(left, right)");
    expect(code).toContain("import { Handle }");
    const outputs=new Map([[file,code],[inner,provider],[lib,facade]]);
    for (const [source,ts] of outputs) await Bun.write(m.target(source),ts);
    await m.writePaths(outputs);
    const api=await import(target);
    expect(api.combine_inputs(true,false)).toBe(false);
    expect(api.combine_inputs(false,true)).toBe(true);
    expect(api.combine_three_inputs(false,false,true)).toBe(true);
    expect(()=>emit(provider.replace(", b: B",""))).toThrow("缺少靜態方法");
    expect(()=>emit(provider,facade.replace("export {","export type {"))).toThrow("結構轉送");
    expect(()=>emit(provider,facade.replace("Pool","Other"))).toThrow("結構轉送");
    for (const arch of ["arm64","x64"]) {
      const index=moduleIndex("compiler",join(out,arch),hostCfg(arch));
      for (const [path,owner,method] of [
        ["rustc_ast/src/tokenstream.rs","WithTokens","new"],
        ["rustc_data_structures/src/graph/scc/mod.rs","Sccs","new_with_annotation"],
        ["rustc_data_structures/src/sync/worker_local.rs","WorkerLocal","new"],
      ]) {
        const source=join(process.cwd(),"compiler",path);
        expect(index.resolvePath(source,[owner,method])?.file).toBe(source);
      }
      const compiler=join(process.cwd(),"compiler");
      expect(index.resolvePath(join(compiler,"rustc_data_structures/src/lib.rs"),
        ["crate","sync","WorkerLocal","new"])?.file).toBe(join(compiler,"rustc_data_structures/src/sync/worker_local.rs"));
      const args=["crate","spec","TargetOptions","link_args"];
      expect(index.resolvePath(join(compiler,"rustc_target/src/spec/base/msvc.rs"),args)?.kind).toBe("fn");
      expect(()=>index.resolvePath(join(compiler,"rustc_target/src/lib.rs"),args)).toThrow("不可見");
    }
  });
});

test("inherent impl paths resolve in the defining impl scope with where clauses and reexports",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod model; pub use model::Pool as Handle; mod operations; mod unrelated;",
    "library/src/model.rs":"pub struct Pool<T>(pub T);",
    "library/src/operations/mod.rs":`use crate::Handle as Local;
mod nested;
impl<T> Local<T> where T: Clone + Into<Result<T,T>> {
    pub fn make(value: T) -> Self { Self(value) }
}
impl<T> crate::model::Pool<T> where T: for<'a> Fn(&'a T) -> T {
    pub fn from_fn(value: T) -> Self { Self(value) }
}
impl<T> Trait for Local<T> where T: Clone { fn trait_only() {} }`,
    "library/src/operations/nested.rs":`impl<T> super::Local<T> where T: Copy {
    pub(super) fn limited(value: T) -> Self { Self(value) }
    #[cfg(target_arch="x86_64")] pub fn platform() {}
}
#[cfg(target_arch="aarch64")]
impl<T> crate::Handle<T> { pub fn platform() {} }`,
    "library/src/unrelated.rs":"pub struct Pool<T>(T); impl<T> Pool<T> { pub fn make(value:T)->Self { Self(value) } pub fn different() {} }",
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"use renamed::Handle as Imported;",
  },async(root,out)=>{
    const demo=join(root,"demo/src/lib.rs"),lib=join(root,"library/src/lib.rs");
    const ops=join(root,"library/src/operations/mod.rs"),nested=join(root,"library/src/operations/nested.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(root,join(out,arch),hostCfg(arch));
      // The first query starts outside the provider crate, before loading its private siblings.
      expect(m.resolvePath(demo,["Imported","make"])?.file).toBe(ops);
      expect(m.resolvePath(demo,["renamed","Handle","from_fn"])?.file).toBe(ops);
      expect(m.resolvePath(ops,["Local","limited"])?.file).toBe(nested);
      expect(()=>m.resolvePath(lib,["Handle","limited"])).toThrow("不可見");
      expect(()=>m.resolvePath(demo,["Imported","limited"])).toThrow("不可見");
      expect(m.resolvePath(demo,["Imported","platform"])?.file).toBe(nested);
      for (const method of ["different","trait_only"])
        expect(m.resolvePath(demo,["Imported",method])).toBeUndefined();
      expect(m.resolvePath(lib,["unrelated","Pool","make"])?.file).toBe(join(root,"library/src/unrelated.rs"));
      const compiler=join(process.cwd(),"compiler");
      const index=moduleIndex(compiler,join(out,arch,"rust"),hostCfg(arch));
      const ast=join(compiler,"rustc_ast/src/ast.rs");
      for (const [caller,method,provider] of [
        ["rustc_ast/src/ast.rs","to","lib.rs"],
        ["rustc_resolve/src/diagnostics/impls.rs","to","lib.rs"],
        ["rustc_hir_typeck/src/writeback.rs","lo_hi","lib.rs"],
        ["rustc_trait_selection/src/error_reporting/infer/need_type_info.rs","from_expansion","span_encoding.rs"],
      ]) {
        const source=join(compiler,caller);
        expect(readFileSync(source,"utf8")).toContain("Span::"+method);
        expect(index.resolvePath(source,["Span",method])?.file).toBe(join(compiler,"rustc_span/src",provider));
      }
      expect(index.resolvePath(ast,["rustc_span","Span","with_root_ctxt"])?.file).toBe(join(compiler,"rustc_span/src/lib.rs"));
      expect(index.resolvePath(ast,["rustc_span","Span","new"])?.file).toBe(join(compiler,"rustc_span/src/span_encoding.rs"));
      const data=join(compiler,"rustc_data_structures/src/lib.rs");
      for (const [mod,name] of [["range_set","RangeSet"],["tagged_ptr","TaggedRef"]])
        expect(index.resolvePath(data,["crate",mod,name,"new"])?.file).toBe(join(compiler,"rustc_data_structures/src",mod+".rs"));
    }
  });
},30000);

test("separate Rust factory impls supply both the record type and its runtime namespace",async()=>{
  const record=readFileSync("compiler/rustc_public/src/abi.rs","utf8").match(/pub struct ArgAttributeFlags \{[^}]*}/)![0];
  const params=record.split("{")[1].split("}")[0].replaceAll("pub ","");
  const fields=params.replaceAll(": bool","");
  const ops=`use crate::ArgAttributeFlags;
impl ArgAttributeFlags {
    pub fn from_flags(${params}) -> Self { Self { ${fields} } }
    pub fn new(${params}) -> Self { Self { ${fields} } }
}`;
  const source="mod ops;\n"+record;
  const calls=`use library::ArgAttributeFlags;
pub fn empty_argument_attributes() -> ArgAttributeFlags {
    ArgAttributeFlags::new(false, false, false, false, false, false, false, false, false, false)
}
pub fn read_only_argument_attributes() -> ArgAttributeFlags {
    ArgAttributeFlags::from_flags(false, false, false, true, true, true, false, false, false, false)
}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":source,
    "library/src/ops.rs":ops,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nlibrary={path="../library"}',
    "demo/src/lib.rs":calls,
  },async(root,out)=>{
    const model=join(root,"library/src/lib.rs"),impl=join(root,"library/src/ops.rs"),consumer=join(root,"demo/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch);
      expect(await translateTree(root,dest,arch)).toEqual({written:3,errors:[]});
      const m=moduleIndex(root,dest,hostCfg(arch));
      const generated=(file:string)=>readFileSync(m.target(file),"utf8");
      for (const file of [model,impl,consumer])
        expect(similarity(readFileSync(file,"utf8"),generated(file))).toBeGreaterThanOrEqual(.6);
      expect(generated(model)).toContain('export * as ArgAttributeFlags from "./ops";');
      expect(generated(impl)).toContain("export { $new as new };");
      const api=await import(m.target(consumer));
      const empty=api.empty_argument_attributes(),flags=api.read_only_argument_attributes();
      expect(Object.values(empty)).toEqual(Array(10).fill(false));
      expect(flags).toEqual({...empty,no_alias:true,non_null:true,read_only:true});
      const emit=(file:string,rs:string,code:string)=>translate(rs,m.target(file),
        m.resolver(file,m.target(file),dep=>dep===impl ? code : generated(dep),true));
      expect(emit(consumer,calls,generated(impl))).toContain("ArgAttributeFlags.new(");
      expect(()=>emit(consumer,calls.replace("new(false, ","new("),generated(impl))).toThrow("引數數量");
      const stale=generated(impl).replace("return {","return { deleted: true,");
      expect(()=>emit(consumer,calls,stale)).toThrow("與來源不符");
      expect(()=>emit(model,source,stale)).toThrow("與來源不符");
    }
    for (const bad of [ops.replace("no_alias: bool","no_alias: u32"),ops.replace("Self { "+fields,"Self { no_alias, "+fields),
        ops.replace("Self { "+fields,"Self { "+fields.replace("no_alias,",""))]) {
      await Bun.write(impl,bad);
      const m=moduleIndex(root,out);
      expect(()=>translate(bad,m.target(impl),m.resolver(impl,m.target(impl),()=>undefined,true))).toThrow();
    }
  });
});

test("multiple impl blocks and sibling modules share one verified record namespace",async()=>{
  const record=readFileSync("compiler/rustc_public/src/abi.rs","utf8").match(/pub struct ArgAttributeFlags \{[^}]*}/)![0];
  const params=record.split("{")[1].split("}")[0].replaceAll("pub ","");
  const fields=params.replaceAll(": bool","");
  const block=(name:string)=>`impl ArgAttributeFlags {
    pub fn ${name}(${params}) -> Self { Self { ${fields} } }
}`;
  const head="use crate::ArgAttributeFlags;\n";
  const api=head+block("new");
  const ops=head+block("from_flags")+"\n"+block("from_fields");
  const calls=`use library::ArgAttributeFlags;
pub fn empty_argument_attributes() -> ArgAttributeFlags {
    ArgAttributeFlags::new(false, false, false, false, false, false, false, false, false, false)
}
pub fn read_only_argument_attributes() -> ArgAttributeFlags {
    ArgAttributeFlags::from_flags(false, false, false, true, true, true, false, false, false, false)
}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod ops; mod api;\n"+record,
    "library/src/api.rs":api,
    "library/src/ops.rs":ops,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nlibrary={path="../library"}',
    "demo/src/lib.rs":calls,
  },async(root,out)=>{
    const entry=join(root,"library/src/api.rs"),other=join(root,"library/src/ops.rs"),consumer=join(root,"demo/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const dest=join(out,arch);
      expect(await translateTree(root,dest,arch)).toEqual({written:4,errors:[]});
      const m=moduleIndex(root,dest,hostCfg(arch));
      const generated=(file:string)=>readFileSync(m.target(file),"utf8");
      expect(generated(entry)).toContain('export { from_flags, from_fields } from "./ops";');
      const lib=await import(m.target(consumer));
      expect(lib.empty_argument_attributes().read_only).toBe(false);
      expect(lib.read_only_argument_attributes().read_only).toBe(true);
      for (const [file,source] of [[entry,api],[consumer,calls]]) {
        const load=(dep:string)=>dep===other ? generated(dep).replace("from_flags","old_name") : generated(dep);
        expect(()=>translate(source,m.target(file),m.resolver(file,m.target(file),load,true))).toThrow("與來源不符");
      }
    }
    await Bun.write(other,head+block("new"));
    const result=await translateTree(root,out);
    expect(result.errors.some(e=>e.includes("關聯函式定義不明確 ArgAttributeFlags::new"))).toBe(true);
  });
});

test("method paths follow generic type aliases in their defining module only",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod data;
use data as local;
pub type View<'a,T> = local::Value<Context<'a>,T>;
pub type Handle<'a,T> = View<'a,T>;
pub type CycleA = CycleB;
pub type CycleB = CycleA;
pub type Shadow<local> = local::Value;
pub struct Context<'a>(&'a ());`,
    "library/src/data.rs":`pub struct Value<I,T>(I,T);
impl<I,T> Value<I,T> {
    pub fn take(self) -> T { self.1 }
    pub fn make(i:I,t:T) -> Self { Self(i,t) }
    fn private(&self) {}
}`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"use renamed::Handle as Imported; mod local { pub struct Value; }",
  },async(root,out)=>{
    const caller=join(root,"demo/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(root,join(out,arch),hostCfg(arch));
      for (const name of ["take","make"])
        expect(m.resolvePath(caller,["Imported",name])?.file).toBe(join(root,"library/src/data.rs"));
      expect(()=>m.resolvePath(caller,["Imported","private"])).toThrow("不可見");
      for (const alias of ["CycleA","Shadow"]) expect(m.resolvePath(caller,["renamed",alias,"take"])).toBeUndefined();
      expect(()=>translate("use renamed::Handle::take; pub enum Marker { Item }",
        m.target(caller),m.resolver(caller,m.target(caller),()=>undefined,true))).toThrow("尚未解析");
      const compiler=join(process.cwd(),"compiler");
      const index=moduleIndex(compiler,join(out,arch,"rust"),hostCfg(arch));
      for (const file of ["rustc_ty_walk/src/lib.rs","rustc_ty_utils/src/implied_bounds.rs"]) {
        const source=join(compiler,file);
        expect(index.resolvePath(source,["Unnormalized"])?.kind).toBe("type");
        expect(index.resolvePath(source,["Unnormalized","skip_norm_wip"])?.file)
          .toBe(join(compiler,"rustc_type_ir/src/unnormalized.rs"));
      }
    }
  });
},30000);

test("late newtype_index expansion updates a previously queried crate's inherent methods",()=>{
  const root=join(process.cwd(),"compiler");
  const ty=join(root,"rustc_trait_selection/src/error_reporting/traits/suggestions.rs");
  const local=join(root,"rustc_mir_transform/src/prettify.rs");
  for (const arch of ["arm64","x64"] as const) {
    for (const early of [true,false]) {
      const index=moduleIndex(root,"output",hostCfg(arch));
      const checkTy=()=>expect(index.resolvePath(ty,["Ty","kind"])?.file).toBe(join(root,"rustc_middle/src/ty/sty.rs"));
      if (early) checkTy();
      for (const method of ["from_usize","from_u32","index"])
        expect(index.resolvePath(local,["Local",method])?.file).toBe(join(root,"rustc_middle/src/mir/mod.rs"));
      expect(index.resolvePath(local,["Local","new"])).toBeUndefined();
      checkTy();
    }
  }
},30000);

test("trait function paths follow the trait binding without importing members or nested helpers",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod inner; pub use inner::Visit as Traverse;",
    "library/src/inner.rs":`pub trait Visit<T>: Sized where T: Clone {
      type Value;
      const TAG: usize;
      fn required(self) -> T;
      fn provided<F: Fn(T)>(self, f:F) { fn local() {} f(self.required()) }
      #[cfg(target_arch="x86_64")] unsafe fn only_x64();
    }
    trait Hidden { fn hidden(); }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"use renamed::Traverse as Walk;",
  },async(root,out)=>{
    for (const arch of ["arm64","x64"] as const) {
      const index=moduleIndex(root,out,hostCfg(arch));
      const file=join(root,"demo/src/lib.rs"),inner=join(root,"library/src/inner.rs");
      for (const method of ["required","provided"])
        expect(index.resolvePath(file,["Walk",method])?.file).toBe(inner);
      expect(index.resolvePath(file,["Walk","only_x64"])?.kind).toBe(arch==="x64" ? "fn" : undefined);
      expect(index.resolvePath(file,["Walk","TAG"])).toMatchObject({file:inner,kind:"const",traitDeclaration:"Visit"});
      expect(()=>translate("use renamed::Traverse::TAG; pub enum Marker { Item }",
        index.target(file),index.resolver(file,index.target(file),()=>undefined,true))).toThrow("尚未解析");
      for (const id of ["Value","local","hidden"])
        expect(index.resolvePath(file,["Walk",id])).toBeUndefined();
      expect(index.resolvePath(inner,["Hidden","hidden"])?.kind).toBe("fn");
      expect(()=>translate("use renamed::Traverse::required; pub enum Marker { Item }",
        index.target(file),index.resolver(file,index.target(file),()=>undefined,true))).toThrow("尚未解析");
      const compiler=join(process.cwd(),"compiler");
      const m=moduleIndex(compiler,out,hostCfg(arch));
      for (const caller of ["eval_context","stack"]) {
        const src=join(compiler,"rustc_const_eval/src/interpret",caller+".rs");
        expect(m.resolvePath(src,["Provenance","get_alloc_id"])?.file)
          .toBe(join(compiler,"rustc_middle/src/mir/interpret/pointer.rs"));
      }
    }
  });
},30000);

test("ordinary paths fall back to edition preludes for types, variants and trait functions",async()=>{
  const pkg=(name:string,edition="2024")=>'[package]\nname="'+name+'"\nedition="'+edition+'"';
  await fixture({
    "app/Cargo.toml":pkg("app"),
    "app/src/lib.rs":"mod shadow; mod off; mod renamed;",
    "app/src/shadow.rs":"pub struct Into; pub enum Option { Local }",
    "app/src/renamed.rs":"use crate::shadow::Into;",
    "app/src/off.rs":"#![no_implicit_prelude]",
    "bare/Cargo.toml":pkg("bare"),
    "bare/src/lib.rs":"#![no_std] mod child;",
    "bare/src/child.rs":"",
    "old/Cargo.toml":pkg("old","2018"),
    "old/src/lib.rs":"",
    "../sys/core/Cargo.toml":pkg("core"),
    "../sys/core/src/lib.rs":`pub enum Option<T> { None, Some(T) }
      impl<T> Option<T> { pub fn is_some(&self) -> bool { true } }
      pub trait Into<T> { fn into(self) -> T; }
      pub mod prelude { pub mod rust_2024 { pub use crate::{Into, Option}; } }`,
    "../sys/std/Cargo.toml":pkg("std"),
    "../sys/std/src/lib.rs":`pub struct String;
      pub mod prelude {
        pub mod rust_2018 { pub use core::Option; }
        pub mod rust_2024 { pub use core::{Into, Option}; pub use crate::String; }
      }`,
  },async(root,out)=>{
    const m=moduleIndex(root,out,hostCfg(),undefined,join(root,"../sys"));
    const query=(file:string,...path:string[])=>m.resolvePath(join(root,file+".rs"),path);
    for (const f of ["app/src/lib","bare/src/child"]) {
      expect(query(f,"Into","into")?.file).toBe(join(root,"../sys/core/src/lib.rs"));
      expect(query(f,"Option","Some")?.variant).toBe("Some");
      expect(query(f,"Option","is_some")?.kind).toBe("fn");
    }
    expect(query("app/src/lib","String")?.kind).toBe("struct");
    expect(query("bare/src/child","String")).toBeUndefined();
    expect(query("old/src/lib","Into","into")).toBeUndefined();
    expect(query("old/src/lib","Option","is_some")?.kind).toBe("fn");
    for (const f of ["shadow","renamed","off"])
      expect(query("app/src/"+f,"Into","into")).toBeUndefined();
    expect(query("app/src/shadow","Option","Some")).toBeUndefined();
    expect(query("app/src/lib","self","Into")).toBeUndefined();
    expect(query("app/src/lib","crate","Into")).toBeUndefined();
  });
});

test("concrete trait impl paths require the same trait in scope and prefer inherent methods",async()=>{
  const ids=["alias","blank","glob","reexport","shadow","wrong","ambiguous","absent"];
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod api; pub mod model; mod ops;
      pub mod bridge { pub use crate::api::Build as Factory; }`,
    "library/src/api.rs":`pub trait Build { fn build() -> Self; fn priority(self); }
      pub trait Other { fn build() -> Self; }`,
    "library/src/model.rs":"pub struct Item; impl Item { pub fn priority(self) {} }",
    "library/src/ops.rs":`use crate::model::Item as Local;
      impl crate::api::Build for Local { fn build() -> Self { Local } fn priority(self) {} }
      impl crate::api::Other for Local { fn build() -> Self { Local } }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":ids.map(id=>"mod "+id+";").join("\n"),
    ...Object.fromEntries([
      ["alias","use renamed::api::Build as Factory;"],
      ["blank","use renamed::api::Build as _;"],
      ["glob","use renamed::api::*; struct Other;"],
      ["reexport","use renamed::bridge::*;"],
      ["shadow","use renamed::bridge::*; struct Factory;"],
      ["wrong","trait Build { fn build(); }"],
      ["ambiguous","use renamed::api::*;"],
      ["absent",""],
    ].map(([id,code])=>["demo/src/"+id+".rs","use renamed::model::Item; "+code])),
  },async(root,out)=>{
    const index=moduleIndex(root,out);
    const method=(id:string,name="build")=>index.resolvePath(join(root,"demo/src/"+id+".rs"),["Item",name]);
    for (const id of ["alias","blank","glob","reexport"])
      expect(method(id)?.file).toBe(join(root,"library/src/ops.rs"));
    for (const id of ["shadow","wrong","absent"]) expect(method(id)).toBeUndefined();
    expect(()=>method("ambiguous")).toThrow("trait 方法不明確");
    expect(method("alias","priority")?.file).toBe(join(root,"library/src/model.rs"));
    const compiler=join(process.cwd(),"compiler"),mir=join(compiler,"rustc_middle/src/mir/mod.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(compiler,out,hostCfg(arch));
      expect(m.resolvePath(mir,["Local","new"])?.file).toBe(mir);
      expect(m.resolvePath(join(compiler,"rustc_mir_transform/src/simplify.rs"),["BasicBlock","new"])?.file).toBe(mir);
      expect(m.resolvePath(join(compiler,"rustc_mir_transform/src/prettify.rs"),["Local","new"])).toBeUndefined();
    }
  });
},30000);

test("positioned Self paths stay inside the active impl, trait and inline module",async()=>{
  const source=`// 🦀 這是註解 Self::first
pub struct First;
impl First {
    fn first() {}
    fn pick() {
        let _ = "Self::first";
        let _ = || Some(1).map(Self::first);
        fn inside() { Self::first(); }
        quote! { Self::first() }
    }
}
pub trait Visit {
    fn step(&self);
    fn visit(&self) { let _ = Self::step; }
}
mod inner {
    pub enum Next { One }
    impl Next {
        #[cfg(target_arch="aarch64")] fn active() { Self::One; }
        #[cfg(target_arch="x86_64")] fn other() { Self::One; }
        fn missing() { Self::first(); }
    }
}
fn outside() { Self::first(); }`;
  await fixture({"library/Cargo.toml":library,"library/src/lib.rs":source},async(root,out)=>{
    const file=join(root,"library/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const index=moduleIndex(root,out,hostCfg(arch));
      const at=(prefix:string)=>index.resolvePathAt(file,source.indexOf(prefix+"Self::")+prefix.length);
      expect(at("註解 ")).toBeUndefined();
      expect(at('let _ = "')).toBeUndefined();
      expect(at(".map(")?.name).toBe("first");
      expect(at("inside() { ")).toBeUndefined();
      expect(at("quote! { ")).toBeUndefined();
      expect(at("visit(&self) { let _ = ")?.name).toBe("step");
      expect(at("active() { ")?.variant).toBe(arch==="arm64" ? "One" : undefined);
      expect(at("other() { ")?.variant).toBe(arch==="x64" ? "One" : undefined);
      expect(at(arch==="arm64" ? "active() { " : "other() { ")?.inline).toEqual(["inner"]);
      expect(at("missing() { ")).toBeUndefined();
      expect(at("outside() { ")).toBeUndefined();
      expect(index.resolvePath(file,["Self","first"])).toBeUndefined();
    }
  });
});

test("compiler Self callbacks resolve methods and variants but leave quote templates unbound",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"] as const) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,expr] of [
      ["rustc_transmute/src/layout/dfa.rs","map(Self::from_tree)"],
      ["rustc_transmute/src/layout/tree.rs","map(Self::Byte)"],
      ["rustc_middle/src/ty/util.rs","all(Self::is_trivially_unpin)"],
      ["rustc_abi/src/lib.rs","map(Self::from_bytes)"],
      ["rustc_index_macros/src/newtype.rs","map(Self::from_usize)"],
    ]) {
      const file=join(root,path),source=readFileSync(file,"utf8");
      const at=source.indexOf(expr);
      expect(at).toBeGreaterThanOrEqual(0);
      const item=index.resolvePathAt(file,at+expr.indexOf("Self"));
      if (expr.includes("from_usize")) expect(item).toBeUndefined();
      else {
        expect(item?.file).toBe(file);
        if (expr.includes("Byte")) expect(item?.variant).toBe("Byte");
        else expect(item?.kind).toBe("fn");
      }
    }
  }
},30000);

test("positioned generic method paths resolve only the parameter's declared trait bounds",async()=>{
  const source=`use crate::api::Build as Make;
mod api {
    pub trait Build<A> { fn new() -> Self; }
    pub trait Also { fn new() -> Self; }
}
struct T;
impl T { fn new() -> Self { T } }
struct Holder<I>(I);
impl<I> Holder<I> where I: Make<Result<u8,u8>> {
    fn direct() { let _ = I::new; }
    fn nested() { fn free() { let _ = I::new; } }
}
impl<J> Holder<J> {
    fn conditional() where J: crate::api::Also { let _ = J::new; }
    fn unbound() { let _ = J::new; }
}
fn bounded<T: Copy + Make<Option<u8>>>() { let _ = T::new; }
fn unbounded<T>() { let _ = T::new; }
fn local() { let _ = T::new; }
fn ambiguous<X: Make<u8> + api::Also>() { let _ = X::new; }`;
  await fixture({"library/Cargo.toml":library,"library/src/lib.rs":source},async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"library/src/lib.rs");
    const method=(name:string)=>{
      const start=source.search(new RegExp("fn "+name+"[(<]"));
      expect(start).toBeGreaterThanOrEqual(0);
      const call=source.indexOf("let _ = ",start);
      return index.resolvePathAt(file,call+"let _ = ".length);
    };
    for (const id of ["direct","conditional","bounded"]) expect(method(id)?.inline).toEqual(["api"]);
    for (const id of ["free","unbound","unbounded"]) expect(method(id)).toBeUndefined();
    expect(method("local")?.inline).toEqual([]);
    expect(()=>method("ambiguous")).toThrow("trait 方法不明確");
  });
});

test("compiler index callbacks point to the imported Idx trait across impl and where bounds",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"] as const) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,param] of [
      ["rustc_index/src/slice.rs","I"],["rustc_index/src/vec.rs","I"],
      ["rustc_index/src/bit_set.rs","R"],["rustc_data_structures/src/graph/scc/mod.rs","S"],
      ["rustc_mir_dataflow/src/framework/fmt.rs","T"],
    ]) {
      const file=join(root,path),source=readFileSync(file,"utf8");
      const matches=[...source.matchAll(new RegExp("map\\("+param+"::new\\)","g"))];
      expect(matches.length).toBe(param==="T" ? 2 : 1);
      for (const match of matches)
        expect(index.resolvePathAt(file,match.index+4)?.file).toBe(join(root,"rustc_index/src/idx.rs"));
    }
  }
},30000);

test("positioned queries resolve late, grouped and shadowed block imports in their lexical frame",async()=>{
  const source=`pub mod model {
    pub enum Item { First }
    impl Item { pub fn value() {} }
    pub trait Build { fn make(); }
    impl Build for Item { fn make() {} }
}
pub mod other { pub enum Item { Second } }
pub mod bridge { pub use crate::model::Build as Factory; }
impl model::Item {
    fn test() {
        use crate::other as model;
        use crate::bridge::*;
        let via_self = Self::make;
    }
}
use crate::other::Item as Kind;
fn pick() {
    let before = Kind::First;
    use crate::model::{self as m, Item as Kind};
    let method = Kind::value;
    let grouped = m::Item::First;
    let absent = Kind::make;
    {
        let active = Kind::make;
        use m::Build as _;
    }
    {
        use crate::other::*;
        let inner = Item::Second;
    }
    {
        use crate::other::Item as Kind;
        let renamed = Kind::Second;
        let hidden = Kind::First;
    }
    let after = Kind::First;
    let outside = Kind::make;
}
fn sibling() { let sibling = Kind::Second; }
fn ambiguous() {
    use crate::model::*;
    use crate::other::*;
    let conflict = Item::First;
}`;
  await fixture({"library/Cargo.toml":library,"library/src/lib.rs":source},async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"library/src/lib.rs");
    const at=(name:string)=>{
      const prefix="let "+name+" = ";
      return index.resolvePathAt(file,source.indexOf(prefix)+prefix.length);
    };
    for (const id of ["before","grouped","after"]) expect(at(id)?.variant).toBe("First");
    for (const id of ["inner","renamed","sibling"]) expect(at(id)?.variant).toBe("Second");
    for (const id of ["hidden","absent","outside"]) expect(at(id)).toBeUndefined();
    for (const id of ["method","active","via_self"]) expect(at(id)?.inline).toEqual(["model"]);
    expect(()=>at("conflict")).toThrow("萬用匯入名稱衝突");
  });
});

test("compiler block imports locate aliases and enum globs at the use site",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"] as const) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [caller,expr,variant,provider] of [
      ["rustc_mir_build/src/builder/scope.rs","Reason::ConstantParameter","ConstantParameter","rustc_mir_build/src/diagnostics.rs"],
      ["rustc_codegen_llvm/src/llvm/diagnostic.rs","Dk::InlineAsm","InlineAsm","rustc_codegen_llvm/src/llvm/ffi.rs"],
      ["rustc_ast/src/util/parser.rs","Some(Assign)","Assign","rustc_ast/src/util/parser.rs"],
    ]) {
      const file=join(root,caller),source=readFileSync(file,"utf8");
      const offset=source.indexOf(expr);
      expect(offset).toBeGreaterThanOrEqual(0);
      const found=index.resolvePathAt(file,offset+(expr.startsWith("Some(") ? 5 : 0));
      expect(found?.file).toBe(join(root,provider));
      expect(found?.variant).toBe(variant);
    }
  }
},30000);

test("parameterized trait implementations identify the declaration without selecting an overload",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod traits; pub mod model; mod conversions;`,
    "library/src/traits.rs":`pub trait Convert<T> { fn convert(v:T)->Self; }
      pub trait Other<T> { fn convert(v:T)->Self; }
      pub trait CopyValue { fn copy_value(&self)->Self; }`,
    "library/src/model.rs":`pub struct Buffer; pub struct Container<T>(T); pub struct Only<T>(T);`,
    "library/src/conversions.rs":`use crate::traits::{Convert, CopyValue};
      use crate::model::{Buffer, Container, Only};
      impl Convert<u8> for Buffer { fn convert(v:u8)->Self { Buffer } }
      impl<T: Clone> Convert<&T> for Buffer { fn convert(v:&T)->Self { Buffer } }
      impl CopyValue for Buffer { fn copy_value(&self)->Self { Buffer } }
      impl<T> Convert<Option<T>> for Container<T> where T: Copy { fn convert(v:Option<T>)->Self { todo!() } }
      impl Convert<bool> for Only<u8> { fn convert(v:bool)->Self { todo!() } }
      impl crate::traits::Other<bool> for Buffer { fn convert(v:bool)->Self { Buffer } }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::model::{Buffer,Container,Only};
      use renamed::traits::CopyValue;
      fn test() { use renamed::traits::Convert as _;
        let call=Buffer::convert;
        let generic=Container::convert;
        let specialized=Only::convert;
      }
      fn ambiguous() { use renamed::traits::*; let both=Buffer::convert; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const text=readFileSync(file,"utf8");
    const at=(name:string)=>index.resolvePathAt(file,text.indexOf(name+"=")+name.length+1);
    for (const id of ["call","generic"]) {
      expect(at(id)?.file).toBe(join(root,"library/src/traits.rs"));
      expect(at(id)?.traitDeclaration).toBe("Convert");
    }
    expect(at("specialized")).toBeUndefined();
    expect(()=>at("both")).toThrow("trait 方法不明確");
    expect(index.resolvePath(file,["Buffer","convert"])).toBeUndefined();
    const direct=index.resolvePath(file,["Buffer","copy_value"]);
    expect(direct?.file).toBe(join(root,"library/src/conversions.rs"));
    expect(direct?.traitDeclaration).toBeUndefined();
  });
});

test("extension methods follow imported trait owners across three crates",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub struct Item; mod helper {} mod values { pub fn helper() {} } pub use values::helper;",
    "ext/Cargo.toml":client.replace('name="demo"','name="ext"'),
    "ext/src/lib.rs":`pub trait Attach { fn attach(self); }
      mod methods;
      pub mod prelude { pub use crate::Attach as Tools; }`,
    "ext/src/methods.rs":"use renamed::Item; impl crate::Attach for Item { fn attach(self) {} }",
    "demo/Cargo.toml":client+'\next={path="../ext"}',
    "demo/src/lib.rs":`use renamed::{Item,helper};
      fn absent() { let a = Item::attach; }
      fn direct() { use ext::Attach as _; let b = Item::attach; }
      fn star() { use ext::prelude::*; let c = Item::attach; }
      fn hidden() { use ext::prelude::*; use renamed::Item as Tools; let d = Item::attach; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = Item::")+4);
    for (const id of ["a","d"]) expect(at(id)).toBeUndefined();
    for (const id of ["b","c"]) expect(at(id)?.file).toBe(join(root,"ext/src/methods.rs"));
    const compiler=join(process.cwd(),"compiler");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(compiler,out,hostCfg(arch));
      const caller=join(compiler,"rustc_mir_build/src/builder/scope.rs");
      expect(m.resolvePath(caller,["BasicBlock","unit"])?.file).toBe(join(compiler,"rustc_mir_build/src/builder/mod.rs"));
    }
  });
},30000);

test("macro-generated type aliases and methods retain their receiver and trait identity",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Number<T>(T);
      pub trait Float { fn from_bits(bits: u32) -> Self; }
      macro_rules! kinds { ($($name:ident),*) => { $(pub type $name = Number<u32>;)* } }
      kinds!(Small, Large);
      macro_rules! methods { ($ty:ident) => {
        impl<T> Float for $ty<T> { fn from_bits(bits:u32) -> Self { todo!() } }
        impl<T> $ty<T> {
          pub fn bits(self) -> u32 { 0 }
          #[cfg(target_arch="x86_64")] pub fn platform() {}
        }
      } }
      methods!(Number);
      pub struct Index;
      impl<'a, 'b> Index { pub fn from_index(i:usize) -> Self { Index } }
      impl<T> Index { pub fn unbound() {} }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Float as _, Small, Large, Index};`,
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),lib=join(root,"library/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(root,out,hostCfg(arch));
      for (const id of ["Small","Large"]) {
        expect(m.resolvePath(file,[id])?.kind).toBe("type");
        expect(m.resolvePath(file,[id,"bits"])?.file).toBe(lib);
        expect(m.resolvePath(file,[id,"from_bits"])?.traitDeclaration).toBe("Float");
        expect(m.resolvePath(file,[id,"platform"])?.kind).toBe(arch==="x64" ? "fn" : undefined);
      }
      expect(m.resolvePath(file,["Index","from_index"])?.file).toBe(lib);
      expect(m.resolvePath(file,["Index","unbound"])).toBeUndefined();
    }
  });
});

test("compiler callbacks resolve generated target and feature methods and unused impl lifetimes",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"] as const) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,expr,provider] of [
      ["rustc_codegen_ssa/src/base.rs","VirtualIndex::from_index","rustc_codegen_ssa/src/meth.rs"],
      ["rustc_attr_parsing/src/attributes/cfg.rs","Features::cfg_version","rustc_feature/src/unstable.rs"],
      ["rustc_codegen_llvm/src/back/llvm_backend.rs","RelocModel::desc","rustc_target/src/spec/mod.rs"],
      ["rustc_codegen_llvm/src/back/llvm_backend.rs","TlsModel::desc","rustc_target/src/spec/mod.rs"],
    ]) {
      const file=join(root,path),source=readFileSync(file,"utf8");
      const offset=source.indexOf(expr+")");
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(index.resolvePathAt(file,offset)?.file).toBe(join(root,provider));
    }
  }
},30000);

test("local enum paths and glob imports stay within their declaring block",async()=>{
  const source=`enum Arg { Outer }
fn test() {
    let before = Arg::Input;
    enum Arg<'a> {
        Input(&'a str), Pair { x: u8, y: u8 },
        #[cfg(target_arch="x86_64")] Platform,
    }
    use Arg::{Input as First, Pair};
    let named = First;
    let record = Pair;
    let missing = Arg::Outer;
    let platform = Arg::Platform;
    {
        enum Arg { Nested }
        use Arg::*;
        let glob = Nested;
    }
    let after = Arg::Input;
}
fn other() { let outside = Arg::Outer; let unavailable = Arg::Input; }`;
  await fixture({"library/Cargo.toml":library,"library/src/lib.rs":source},async(root,out)=>{
    const file=join(root,"library/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(root,out,hostCfg(arch));
      const at=(id:string)=>{
        const prefix="let "+id+" = ";
        return m.resolvePathAt(file,source.indexOf(prefix)+prefix.length);
      };
      for (const id of ["before","named","after"]) expect(at(id)?.variant).toBe("Input");
      expect(at("record")?.variant).toBe("Pair");
      expect(at("glob")?.variant).toBe("Nested");
      expect(at("platform")?.variant).toBe(arch==="x64" ? "Platform" : undefined);
      expect(at("outside")?.variant).toBe("Outer");
      for (const id of ["missing","unavailable"]) expect(at(id)).toBeUndefined();
      const compiler=join(process.cwd(),"compiler");
      const src=join(compiler,"rustc_ast_pretty/src/pprust/state.rs");
      const index=moduleIndex(compiler,out,hostCfg(arch));
      const pos=readFileSync(src,"utf8").indexOf("AsmArg::Operand)");
      expect(index.resolvePathAt(src,pos)?.variant).toBe("Operand");
      expect(index.resolvePath(src,["AsmArg","Operand"])).toBeUndefined();
    }
  });
});

test("generic enum variants are selected before qualified and glob lookup",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub enum Mode<T, const N: usize = { 1 + 1 }> where T: Copy {
      #[cfg(target_arch="x86_64")] Intel([T; N]),
      #[cfg(target_arch="aarch64")] Arm([T; N]),
      Common,
    }
    pub struct Next;`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"use renamed::Mode::*;",
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    for (const arch of ["arm64","x64"] as const) {
      const m=moduleIndex(root,out,hostCfg(arch));
      for (const id of ["Intel","Arm","Common"]) {
        const variant=id==="Common" || id===(arch==="arm64" ? "Arm" : "Intel") ? id : undefined;
        expect(m.resolvePath(file,["renamed","Mode",id])?.variant).toBe(variant);
        expect(m.resolvePath(file,[id])?.variant).toBe(variant);
      }
      expect(m.resolvePath(file,["renamed","Next"])?.kind).toBe("struct");
    }
  });
});

test("blanket methods require a visible trait and matching source bounds",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Good;
      pub struct Bad;
      pub trait Mark {}
      impl Mark for Good {}
      pub trait Label { fn label(&self); }
      impl<T: Mark + ?Sized> Label for T { fn label(&self) {} }
      pub trait Convert<T> { fn convert(x:T)->Self; }
      impl<T> Convert<T> for T { fn convert(x:T)->Self { x } }
      pub trait Move<T> { fn send(self)->T; }
      impl<T,U> Move<U> for T where U: Convert<T> { fn send(self)->U { U::convert(self) } }
      pub trait Required<T> { fn required(self); }
      pub trait Pending<T> { fn pending(self); }
      impl<T,U> Pending<U> for T where U: Required<T> { fn pending(self) {} }
      pub trait Other { fn label(&self); }
      mod nested { impl<T> super::Other for T { fn label(&self) {} } }
      pub trait Special<T> { fn special(self); }
      impl<T> Special<u8> for T { fn special(self) {} }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Good,Bad,Convert,Move,Special,Pending};
      fn absent() { let a = Good::label; }
      fn local() { use renamed::Label as _; let b = Good::label; let c = Bad::label; }
      fn hidden() { use renamed::*; use renamed::{Bad as Label,Bad as Other}; let d = Good::label; }
      fn conflict() { use renamed::*; let e = Good::label; }
      fn sibling() { use renamed::Other; let f = Good::label; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    for (const id of ["a","c","d"]) expect(at(id)).toBeUndefined();
    expect(at("b")?.traitDeclaration).toBe("Label");
    expect(()=>at("e")).toThrow("trait 方法不明確");
    expect(at("f")?.traitDeclaration).toBe("Other");
    expect(index.resolvePath(file,["Good","pending"])).toBeUndefined();
    expect(index.resolvePath(file,["Bad","convert"])?.traitDeclaration).toBe("Convert");
    expect(index.resolvePath(file,["Bad","send"])?.traitDeclaration).toBe("Move");
    expect(index.resolvePath(file,["Bad","special"])).toBeUndefined();
  });
});

test("positioned paths keep imported receivers through nested turbofish arguments",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Pool<T>(T);
      impl<T> Pool<T> { pub fn make<U>() {} }
      impl Pool<u8> { pub fn special() {} }
      pub enum Choice<T> { Some(T), None }
      pub trait Encode<E> { fn encode(&self, e:E); }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Pool,Choice};
      fn sample() {
        use renamed::Encode as Write;
        let a = Pool::<fn() -> Vec<Vec<u8>>>::make::<[u8; 2]>;
        let b = Choice::<&'static str>::None;
        let c = Write::<[u8; { 8 >> 2 }]>::encode;
        let d = Pool::<u16>::special;
        let e = Pool::<u8>::<u16>::make;
        let f = Pool::make::<u8>;
        let g = renamed::Choice::<Vec<u8>>::Some;
      }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    expect(at("a")?.name).toBe("make");
    expect(at("b")?.variant).toBe("None");
    expect(at("c")?.traitDeclaration).toBe("Encode");
    expect(at("d")).toBeUndefined();
    expect(at("e")).toBeUndefined();
    expect(at("f")?.name).toBe("make");
    expect(at("g")?.variant).toBe("Some");
  });
});

test("trait impl receivers use the defining module's prelude across crates",async()=>{
  await fixture({
    "../sys/std/Cargo.toml":library.replace('name="library"','name="std"'),
    "../sys/std/src/lib.rs":`pub struct Buffer<T>(T);
      pub mod prelude { pub mod rust_2021 { pub use crate::Buffer; } }`,
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub trait Read { fn read(); }
      impl<T> Read for Buffer<T> { default fn read() {} }
      pub struct Item;
      pub trait Mixed { fn fallback(); fn direct(); }
      impl Mixed for Item { default fn fallback() {} fn direct() {} }
      pub mod hidden {
        pub struct Buffer<T>(T);
        pub trait Local { fn local(); }
        impl<T> Local for Buffer<T> { fn local() {} }
      }
      pub mod off {
        #![no_implicit_prelude]
        pub trait Off { fn off(); }
        impl<T> Off for Buffer<T> { fn off() {} }
      }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Read,Item,Mixed,hidden::{Buffer,Local},off::Off};
      use std::Buffer as Shared;
      fn run() { Shared::<u8>::read(); }`,
  },async(root,out)=>{
    const m=moduleIndex(root,out,hostCfg(),undefined,join(root,"../sys"));
    const file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    expect(m.resolvePathAt(file,source.indexOf("Shared::<"))?.traitDeclaration).toBe("Read");
    expect(m.resolvePath(file,["Buffer","read"])).toBeUndefined();
    expect(m.resolvePath(file,["Buffer","local"])?.traitDeclaration).toBe("Local");
    expect(m.resolvePath(file,["Shared","local"])).toBeUndefined();
    expect(m.resolvePath(file,["Shared","off"])).toBeUndefined();
    expect(m.resolvePath(file,["Item","fallback"])?.traitDeclaration).toBe("Mixed");
    const direct=m.resolvePath(file,["Item","direct"]);
    expect(direct?.kind).toBe("fn");
    expect(direct?.traitDeclaration).toBeUndefined();
  });
});

test("nested inherent receivers require matching imported constructors or slices",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Handle<T: ?Sized>(T);
      pub enum Wrap<T> { Value(T) }
      pub struct Other<T>(T);
      impl<T> Handle<Wrap<T>> { pub fn get() {} }
      impl<T> Handle<Other<T>> { pub fn get() {} }
      impl<T> Handle<[T]> { pub fn slice() {} }
      impl<T> Handle<Wrap<Other<T>>> { pub fn nested() {} }
      impl<T> Handle<(T,T)> { pub fn repeated() {} }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Handle,Other,Wrap as Imported};
      struct Wrap<T>(T);
      type Alias<T> = Handle<Other<T>>;
      fn run() {
        use renamed::Wrap as Local;
        let a = Handle::<Imported<u8>>::get;
        let b = Handle::<Wrap<u8>>::get;
        let c = Handle::<Local<Other<u8>>>::nested::<u16>;
        let d = Handle::<Local<Wrap<u8>>>::nested;
        let e = Handle::<[u8]>::slice;
        let f = Handle::<[u8; 4]>::slice;
        let g = Handle::<_>::get;
        let h = Handle::<(u8,u16)>::repeated;
        let i = Alias::<Imported<u8>>::get;
        let j = Handle::<renamed::Wrap<u8>>::get;
        let k = Handle::<Other<u8>>::get;
        let l = Handle::get::<Imported<u8>>;
      }
      fn shadow<Imported>() { let m = Handle::<Imported<u8>>::get; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    for (const id of ["a","c","e","j","k"]) expect(at(id)?.file).toBe(join(root,"library/src/lib.rs"));
    for (const id of ["b","d","f","g","h","i","l","m"]) expect(at(id)).toBeUndefined();
    expect(index.resolvePath(file,["Handle","get"])).toBeUndefined();
  });
});

test("associated constants use trait visibility and prefer inherent values",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub trait Limit { const MAX: u8; fn value(); }
      pub trait Other { const MAX: u8; }
      pub struct Size<T>(T);
      pub struct Native;
      impl<T> Limit for Size<T> { const MAX: u8 = 1; fn value() {} }
      impl<T> Other for Size<T> { const MAX: u8 = 2; }
      impl Limit for Native { const MAX: u8 = 3; fn value() {} }
      impl Native { pub const MAX: u8 = 4; pub const fn read() -> u8 { Self::MAX } }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Size,Native};
      fn absent() { let a = Size::<u8>::MAX; }
      fn local() {
        use renamed::Limit as Bound;
        let b = Size::<u8>::MAX;
        let c = Bound::MAX;
        let d = Native::MAX;
        let e = Native::read;
        let f = Size::<u8>::value;
      }
      fn both() { use renamed::{Limit,Other}; let g = Size::<u8>::MAX; }
      fn generic<T: renamed::Limit>() { let h = T::MAX; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    expect(at("a")).toBeUndefined();
    for (const id of ["b","c","h"]) {
      expect(at(id)?.kind).toBe("const");
      expect(at(id)?.traitDeclaration).toBe("Limit");
    }
    expect(at("d")?.kind).toBe("const");
    expect(at("d")?.traitDeclaration).toBeUndefined();
    expect(at("e")?.kind).toBe("fn");
    expect(at("f")?.kind).toBe("fn");
    expect(()=>at("g")).toThrow("trait 關聯常數不明確");
  });
});

test("inherent impls can bind omitted parameters through associated type equalities",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub trait Link { type Next; }
      pub trait Input<T> {}
      pub struct Graph<D>(D);
      impl<D: Link<Next = X>, X> Graph<D> { pub fn direct() {} }
      impl<D, X> Graph<D> where D: crate::Link<Next = X> { pub fn clause() {} }
      impl<D, X: Link<Next = Y>, Y> Graph<D> where D: Link<Next = X> { pub fn chain() {} }
      impl<D: Input<X>, X> Graph<D> { pub fn loose() {} }
      impl<D, X: Link<Next = Y>, Y: Link<Next = X>> Graph<D> { pub fn cycle() {} }
      impl<D, X> Graph<D> where X: Link<Next = D> { pub fn reverse() {} }
      impl<D: Link<Next = X>, X, Y> Graph<D> { pub fn incomplete() {} }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::Graph as Network;
      fn run<D: renamed::Link>() { Network::<D>::direct(); }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    expect(index.resolvePathAt(file,source.indexOf("Network::<"))?.name).toBe("direct");
    for (const name of ["direct","clause","chain"])
      expect(index.resolvePath(file,["Network",name])?.file).toBe(join(root,"library/src/lib.rs"));
    for (const name of ["loose","cycle","reverse","incomplete"])
      expect(index.resolvePath(file,["Network",name])).toBeUndefined();
  });
});

test("provided trait items need a matching impl and an in-scope trait",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Header<T>(T);
      pub struct Custom;
      pub struct Other;
      pub mod read {
        pub trait Read {
          fn parse() -> u8 { 1 }
          fn required();
          const WORD: u8 = 4;
          const MISSING: u8;
        }
        impl<T> Read for super::Header<T> {}
        pub trait Another { fn parse() {} }
        impl<T> Another for super::Header<T> {}
      }
      mod overrides {
        impl crate::read::Read for crate::Custom {
          fn parse() -> u8 { 2 }
          fn required() {}
          const MISSING: u8 = 0;
        }
      }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Header,Custom,Other};
      fn absent() { let a = Header::<u8>::parse; }
      fn visible() {
        use renamed::read::Read as _;
        let b = Header::<u8>::parse;
        let c = Header::<u8>::required;
        let d = Header::<u8>::WORD;
        let e = Header::<u8>::MISSING;
        let f = Custom::parse;
        let g = Other::parse;
      }
      fn both() { use renamed::read::*; let h = Header::<u8>::parse; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    for (const id of ["a","c","e","g"]) expect(at(id)).toBeUndefined();
    expect(at("b")?.traitDeclaration).toBe("Read");
    expect(at("d")?.kind).toBe("const");
    expect(at("d")?.traitDeclaration).toBe("Read");
    expect(at("f")?.inline).toEqual(["overrides"]);
    expect(at("f")?.traitDeclaration).toBeUndefined();
    expect(()=>at("h")).toThrow("trait 方法不明確");
  });
});

test("explicit prelude imports survive stacked attributes and stay out of use paths",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`#![no_core]
      mod defaults {
        pub trait Create { fn create() -> Self; }
        pub struct Value;
        struct Private;
      }
      #[prelude_import]
      #[allow(unused)]
      use crate::defaults::*;
      mod child;
      mod disabled;
      mod local;
      mod other { pub struct Value; }
      mod imported;`,
    "library/src/child.rs":`pub struct Item<T>(T);
      impl<T> Create for Item<T> { fn create() -> Self { loop {} } }
      fn run() { Item::<u8>::create(); }`,
    "library/src/disabled.rs":"#![no_implicit_prelude]",
    "library/src/local.rs":"pub struct Value;",
    "library/src/imported.rs":"use crate::other::Value;",
  },async(root,out)=>{
    const m=moduleIndex(root,out);
    const file=(id:string)=>join(root,"library/src/"+id+".rs");
    const query=(id:string,...path:string[])=>m.resolvePath(file(id),path);
    expect(query("child","Value")?.inline).toEqual(["defaults"]);
    expect(query("child","Private")).toBeUndefined();
    expect(query("child","crate","Value")).toBeUndefined();
    expect(query("child","self","Value")).toBeUndefined();
    expect(query("disabled","Value")).toBeUndefined();
    expect(query("local","Value")?.file).toBe(file("local"));
    expect(query("imported","Value")?.inline).toEqual(["other"]);
    const pos=readFileSync(file("child"),"utf8").indexOf("Item::<");
    expect(m.resolvePathAt(file("child"),pos)?.traitDeclaration).toBe("Create");
  });
});

test("omitted receiver arguments use declaration defaults and preserve type identity",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Alloc;
      pub struct Table<T, A = Alloc>(T,A);
      pub struct Pair<T, A = T>(T,A);
      mod methods {
        use super::{Alloc as Backing, Pair, Table};
        impl<T> Table<T, Backing> { pub fn create() {} }
        impl<T> Table<T, crate::Alloc> { pub fn qualified() {} }
        impl<T> Pair<T, T> { pub fn repeated() {} }
      }
      mod wrong {
        use super::Table;
        struct Alloc;
        impl<T> Table<T, Alloc> { pub fn other() {} }
      }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::Table;
      struct Alloc;
      fn run() {
        use renamed::Alloc as Backing;
        let a = Table::<u8>::create;
        let b = Table::<u8, Backing>::create;
        let c = Table::<u8, renamed::Alloc>::create;
        let d = Table::<u8, Alloc>::create;
        let e = Table::<u8>::other;
        let f = Table::<u8, _>::create;
        let g = renamed::Pair::<u8>::repeated;
        let h = Table::create;
        let i = Table::<u8>::qualified;
      }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    for (const id of ["a","b","c","i"]) expect(at(id)?.inline).toEqual(["methods"]);
    for (const id of ["d","e","f","g","h"]) expect(at(id)).toBeUndefined();
  });
});

test("an inactive optional dependency does not mask an explicit sysroot extern",async()=>{
  const pkg=(name:string)=>manifest.replace("demo",name);
  const dep='\n[dependencies]\nalloc={package="workspace-alloc",path="../shim",optional=true}';
  await fixture({
    "../sys/alloc/Cargo.toml":pkg("alloc"),
    "../sys/alloc/src/lib.rs":"pub struct Global;",
    "shim/Cargo.toml":pkg("workspace-alloc"),
    "shim/src/lib.rs":"pub struct Global;",
    "bare/Cargo.toml":pkg("bare")+dep,
    "bare/src/lib.rs":"#![no_std] extern crate alloc as heap; mod child;",
    "bare/src/child.rs":"use heap::Global;",
    "enabled/Cargo.toml":pkg("enabled")+dep+'\n[features]\ndefault=["dep:alloc"]',
    "enabled/src/lib.rs":"extern crate alloc as heap; use heap::Global;",
  },async(root,out)=>{
    const index=moduleIndex(root,out,hostCfg(),undefined,join(root,"../sys"));
    const child=join(root,"bare/src/child.rs");
    expect(index.resolvePath(child,["Global"])?.file).toBe(join(root,"../sys/alloc/src/lib.rs"));
    expect(index.resolvePath(child,["alloc","Global"])).toBeUndefined();
    expect(index.resolvePath(join(root,"enabled/src/lib.rs"),["Global"])?.file).toBe(join(root,"shim/src/lib.rs"));
  });
});

test("builtin derives follow the macro namespace independently of trait aliases",async()=>{
  const pkg=(name:string)=>library.replace("library",name);
  await fixture({
    "../sys/core/Cargo.toml":pkg("core"),
    "../sys/core/src/lib.rs":`pub mod make {
        pub trait Make { fn make() -> Self; }
        #[rustc_builtin_macro(Make)]
        pub macro Make($item:item) {}
      }
      pub mod prelude { pub mod rust_2021 { pub use crate::make::Make; } }`,
    "app/Cargo.toml":pkg("app"),
    "app/src/lib.rs":`#![no_std]
      #[derive(Other,Make)] #[allow(unused)] pub struct Auto<T>(T);
      pub struct Bare;
      pub mod alias {
        use core::make::Make as Build;
        #[derive(Build)] pub struct Named;
      }
      pub mod shadow {
        pub macro Make($item:item) {}
        #[derive(Make)] pub struct Custom;
      }
      pub mod off {
        #![no_implicit_prelude]
        use ::core::make::Make as Bound;
        #[derive(Make)] pub struct Missing;
        #[derive(::core::make::Make)] pub struct Qualified;
      }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out,hostCfg(),undefined,join(root,"../sys"));
    const file=join(root,"app/src/lib.rs");
    const query=(...path:string[])=>index.resolvePath(file,[...path,"make"]);
    expect(query("Auto")?.traitDeclaration).toBe("Make");
    expect(query("alias","Named")?.traitDeclaration).toBe("Make");
    expect(query("Bare")).toBeUndefined();
    expect(query("shadow","Custom")).toBeUndefined();
    expect(query("off","Missing")).toBeUndefined();
    expect(query("off","Qualified")?.traitDeclaration).toBe("Make");
  });
});

test("block types keep same-block impls separate from module and sibling definitions",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`struct Slot;
      impl Slot { fn outer() {} }
      union Raw<T: Copy> { value:T }
      impl<T: Copy> Raw<T> { pub fn create() {} }
      fn run() {
        let a = Slot::outer;
        {
          let b = Slot::<u8>::new;
          let c = Slot::<u8>::outer;
          struct Slot<T>(T);
          impl<T> Slot<T> {
            fn new() {}
            fn inner() { use crate::Slot; let d = Self::new; }
          }
          { let e = Slot::<u8>::new; }
        }
        { struct Slot; let f = Slot::new; }
        let g = Slot::new;
        let h = Raw::<u32>::create;
        { union Raw { byte:u8 } let i = Raw::create; }
      }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    for (const id of ["a","b","d","e","h"]) expect(at(id)?.kind).toBe("fn");
    for (const id of ["c","f","g","i"]) expect(at(id)).toBeUndefined();
  });
});

test("macro path queries preserve call-site aliases, arm selection and repeated source locations",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`mod left { pub struct Parser<T>(T); impl<T> Parser<T> { pub fn read() {} } }
      mod right { pub struct Parser<T>(T); impl<T> Parser<T> { pub fn read() {} } }
      fn earlier() { invoke!(u8); }
      macro_rules! invoke {
        (skip) => {};
        ($($t:ty),+) => {{ $(let _ = Tool::<$t>::read;)+ }};
      }
      fn run() {
        use left::Parser as Tool;
        invoke!(skip);
        invoke!(u8,u16);
        { use right::Parser as Tool; invoke!(Vec<u8>); }
        { macro_rules! invoke { ($t:ty) => {}; } invoke!(u32); }
        #[cfg(target_arch="x86_64")] invoke!(u64);
        quote! { invoke!(i8); }
      }
      fn unbound() { invoke!(i16); }
      macro_rules! invoke { ($t:ty) => {}; }
      fn later() { invoke!(i32); }`,
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const pos=source.indexOf("Tool::<");
    for (const arch of ["arm64","x64"] as const) {
      const index=moduleIndex(root,out,hostCfg(arch));
      expect(index.resolvePathAt(file,pos)).toBeUndefined();
      const sites=index.resolveMacroPathsAt(file,pos);
      const expected=["u8,u16","u8,u16","Vec<u8>",...(arch==="x64" ? ["u64"] : []),"i16"];
      expect(sites.map(x=>x.callOffset)).toEqual(expected.map(arg=>source.indexOf("invoke!("+arg+")")));
      expect(sites.map(x=>x.occurrence)).toEqual(expected.map((_,i)=>Number(i===1)));
      expect(sites.map(x=>x.item?.inline)).toEqual(expected.map(arg=>arg==="i16" ? undefined : [arg==="Vec<u8>" ? "right" : "left"]));
      expect(index.resolveMacroPathsAt(file,source.indexOf("Parser<T>"))).toEqual([]);
    }
  });
});

test("macro path queries resolve imports emitted by the selected expansion",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`mod api { pub enum Value { First, Last } }
      macro_rules! select {
        ($module:ident, $($v:ident),*) => {{
          use $crate::$module::Value as Choice;
          $(let _ = Choice::$v;)*
        }};
      }
      fn run() { select!(api, First, Last); }
      fn outside() { let _ = Choice::First; }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const results=index.resolveMacroPathsAt(file,source.indexOf("Choice::$v"));
    expect(results.map(x=>x.item?.variant)).toEqual(["First","Last"]);
    expect(results.map(x=>x.item?.inline)).toEqual([["api"],["api"]]);
    expect(index.resolvePathAt(file,source.indexOf("Choice::First"))).toBeUndefined();
    expect(index.resolvePath(file,["Choice","First"])).toBeUndefined();
  });
});

test("macro path queries keep ambiguity local to the invoking block",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`mod a { pub enum Kind { A } }
      mod b { pub enum Kind { A } }
      macro_rules! value { () => { Kind::A } }
      fn first() { use a::*; use b::*; let _ = value!(); }
      fn second() { use a::Kind; let _ = value!(); }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const sites=index.resolveMacroPathsAt(file,source.indexOf("Kind::A"));
    expect(sites).toHaveLength(2);
    expect(sites[0].error).toContain("萬用匯入名稱衝突");
    expect(sites[1].item?.variant).toBe("A");
  });
});

test("macOS imports select Apple ABI flags, Darwin manifest sections and the profiling branch",async()=>{
  const os=sourceOptions(["--target-os=macos"]).targets.targetOS;
  const profile=readFileSync("compiler/rustc_data_structures/src/profiling.rs","utf8");
  const start=profile.indexOf('target_os = "macos" =>');
  const offset=profile.indexOf("proc_pidinfo,",start);
  expect(offset).toBeGreaterThan(0);
  await fixture({
    "demo/Cargo.toml":manifest+`
[target.'cfg(all(unix, target_vendor = "apple", target_env = ""))'.dependencies]
apple="1"
[target.'cfg(target_env = "gnu")'.dependencies]
gnu="1"
[target.aarch64-apple-darwin.dependencies]
arm_sdk="1"
[target.x86_64-apple-darwin.dependencies]
x64_sdk="1"`,
    "demo/src/lib.rs":`#[cfg(target_os="macos")] use apple::Task;
      #[cfg(target_env="gnu")] use gnu::Task;`,
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    for (const arch of ["arm64","x64"]) {
      const flags=hostCfg(arch,os);
      expect(targetTriple(flags)).toBe((arch==="x64" ? "x86_64" : "aarch64")+"-apple-darwin");
      for (const flag of ["target_os=macos","unix","target_family=unix","target_vendor=apple","target_env=",
        "target_has_atomic=128","target_c_char=i8","target_c_long=i64"]) expect(flags.has(flag)).toBeTrue();
      expect(flags.has("target_feature=cmpxchg16b")).toBe(arch==="x64");
      const index=moduleIndex(root,out,flags);
      const query=(name:string)=>index.resolvePath(file,[name]);
      expect(query("Task")?.external).toEqual(["apple","Task"]);
      expect(query("gnu")).toBeUndefined();
      expect(query("arm_sdk")?.kind).toBe(arch==="arm64" ? "external" : undefined);
      expect(query("x64_sdk")?.kind).toBe(arch==="x64" ? "external" : undefined);
      const cfgIndex=(target:string)=>moduleIndex("compiler","output",hostCfg(arch,target));
      const name="compiler/rustc_data_structures/src/profiling.rs";
      expect(cfgIndex("macos").resolveImportAt(name,offset)?.path).toEqual(["libc","proc_pidinfo"]);
      for (const target of ["linux","windows"]) expect(cfgIndex(target).resolveImportAt(name,offset)).toBeUndefined();
    }
  });
});

test("Windows MSVC targets select the correct ABI, cfg imports and per-architecture dependencies",async()=>{
  expect(isSourceOption("--target-os=windows")).toBe(true);
  expect(()=>sourceOptions(["--target-os=windows","--target-os=linux"])).toThrow("一個目標作業系統");
  expect(()=>hostCfg("arm64","invalid")).toThrow("不支援");
  const windows=sourceOptions(["--target-os=windows"]).targets.targetOS;
  await fixture({
    "demo/Cargo.toml":manifest+`
[target.'cfg(windows)'.dependencies]
winapi="1"
[target.'cfg(unix)'.dependencies]
posix="1"
[target.aarch64-pc-windows-msvc.dependencies]
arm_sdk="1"
[target.x86_64-pc-windows-msvc.dependencies]
x64_sdk="1"`,
    "demo/src/lib.rs":`#[cfg(windows)] mod win { pub struct Name; }
      #[cfg(unix)] mod unix { pub struct Name; }
      #[cfg(target_env="msvc")] use win::Name;
      #[cfg(not(windows))] use unix::Name;`,
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    for (const arch of ["x64","arm64"]) {
      const flags=hostCfg(arch,windows),linux=hostCfg(arch,"linux");
      expect(targetTriple(flags)).toBe((arch==="x64" ? "x86_64" : "aarch64")+"-pc-windows-msvc");
      for (const name of ["target_family=windows","target_vendor=pc","target_c_char=i8","target_c_long=i32","target_has_atomic=128"])
        expect(flags.has(name)).toBe(true);
      expect(flags.has("unix")).toBe(false);
      expect(linux.has("windows")).toBe(false);
      expect(linux.has("target_c_long=i64")).toBe(true);
      const query=(id:string)=>index.resolvePath(file,[id]);
      const index=moduleIndex(root,out,flags);
      expect(query("Name")?.inline).toEqual(["win"]);
      expect(query("winapi")?.kind).toBe("external");
      expect(query("posix")).toBeUndefined();
      expect(query("arm_sdk")?.kind).toBe(arch==="arm64" ? "external" : undefined);
      expect(query("x64_sdk")?.kind).toBe(arch==="x64" ? "external" : undefined);
      expect(moduleIndex(root,out,linux).resolvePath(file,["Name"])?.inline).toEqual(["unix"]);
    }
  });
});

test("included mod declarations use their own source directory without changing the caller",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`pub struct Root;
      include!("generated/index.rs");
      pub mod after;
      pub mod wrapper { include!("more/extra.rs"); }`,
    "demo/src/generated/index.rs":`pub mod plain;
      #[path="selected.rs"] pub mod renamed;
      pub mod inline { pub mod nested; include!("../more/new.rs"); }
      include!("deep/group.rs");`,
    "demo/src/generated/plain.rs":"pub use super::Root; pub mod child;",
    "demo/src/generated/plain/child.rs":"pub struct Item;",
    "demo/src/generated/selected.rs":"pub struct Value;",
    "demo/src/generated/inline/nested.rs":"pub struct Value;",
    "demo/src/generated/deep/group.rs":"pub mod extra;",
    "demo/src/generated/deep/extra/mod.rs":"pub struct Value;",
    "demo/src/more/extra.rs":"pub mod inside;",
    "demo/src/more/inside.rs":"pub struct Value;",
    "demo/src/more/new.rs":"pub mod other;",
    "demo/src/more/other.rs":"pub struct Value;",
    "demo/src/plain.rs":"pub struct Wrong;",
    "demo/src/after.rs":"pub struct Value;",
  },async(root,out)=>{
    const index=moduleIndex(root,out),base=join(root,"demo/src"),file=join(base,"lib.rs");
    const at=(path:string)=>index.resolvePath(file,path.split("::"))?.file;
    expect(at("plain::Root")).toBe(file);
    expect(at("plain::Wrong")).toBeUndefined();
    expect(at("plain::child::Item")).toBe(join(base,"generated/plain/child.rs"));
    expect(at("renamed::Value")).toBe(join(base,"generated/selected.rs"));
    expect(at("inline::nested::Value")).toBe(join(base,"generated/inline/nested.rs"));
    expect(at("inline::other::Value")).toBe(join(base,"more/other.rs"));
    expect(at("extra::Value")).toBe(join(base,"generated/deep/extra/mod.rs"));
    expect(at("wrapper::inside::Value")).toBe(join(base,"more/inside.rs"));
    expect(at("after::Value")).toBe(join(base,"after.rs"));
  });
});

test("cfg selects a single union declaration and its enabled fields for each Windows architecture",async()=>{
  const body=`#[repr(C)] #[cfg(any(target_arch="arm64ec",target_arch="x86_64"))] #[derive(Clone, Copy)]
    pub union Context { pub x64:u64 }
    #[repr(C)] #[cfg(target_arch="aarch64")] #[derive(Clone, Copy)]
    pub union Context { pub arm:u64 }
    pub union Flags {
      #[cfg(target_arch="aarch64")] pub arm_only: u32,
      #[cfg(target_arch="x86_64")] pub x64_only: u32,
      pub common:u64,
    }`;
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":'include!("platform/mod.rs"); pub use bindings::Context;',
    "demo/src/platform/mod.rs":'#[cfg(windows)] pub mod bindings;',
    "demo/src/platform/bindings.rs":body,
  },async(root,out)=>{
    for (const arch of ["arm64","x64"]) {
      const cfg=hostCfg(arch,"windows"),index=moduleIndex(root,out,cfg);
      const def=index.resolvePath(join(root,"demo/src/lib.rs"),["Context"]);
      expect(def?.kind).toBe("union");
      expect(def?.file).toBe(join(root,"demo/src/platform/bindings.rs"));
      const tokens=configure(rustTokens(body),cfg,true);
      expect(tokens.filter(id=>id==="Context")).toHaveLength(1);
      expect(tokens.includes("arm")).toBe(arch==="arm64");
      expect(tokens.includes("arm_only")).toBe(arch==="arm64");
      expect(tokens.includes("x64_only")).toBe(arch==="x64");
      expect(tokens).toContain("common");
    }
  });
});

test("quote paths bind Self in the caller only for emitted branches",()=>{
  const base=join(process.cwd(),"compiler"),file=join(base,"rustc_index_macros/src/newtype.rs");
  const source=readFileSync(file,"utf8");
  const sites=[...source.matchAll(/\.map\(Self::from_usize\)/g)];
  expect(sites).toHaveLength(2);
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(base,join(process.cwd(),"output"),hostCfg(arch));
    const hygiene=join(base,"rustc_span/src/hygiene.rs"),span=join(base,"rustc_span/src/lib.rs");
    for (const site of sites) {
      const offset=site.index+5;
      expect(index.resolvePathAt(file,offset)).toBeUndefined();
      for (const [caller,name] of [[hygiene,"ExpnIndex"],[span,"AttrId"]]) {
        const paths=index.resolveQuotePathsAt(file,offset,caller);
        expect(paths.map(p=>p.receiver)).toEqual([name]);
        expect(paths[0].item).toMatchObject({file:caller,kind:"fn",name:"from_usize"});
        expect(paths[0].occurrence).toBe(0);
      }
      expect(index.resolveQuotePathsAt(file,offset+6,span)).toEqual([]);
    }
    expect(index.resolveQuotePathsAt(file,source.indexOf("ParseStream"),span)).toEqual([]);
  }
});

test("block quote expansions provide local constants and imported trait methods",()=>{
  const base=join(process.cwd(),"compiler");
  const file=join(base,"rustc_mir_dataflow/src/framework/mod.rs");
  const template=join(base,"rustc_index_macros/src/newtype.rs");
  const source=readFileSync(file,"utf8"),quoted=readFileSync(template,"utf8");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(base,join(process.cwd(),"output"),hostCfg(arch));
    const paths=index.resolveQuotePathsAt(template,quoted.indexOf(".map(Self::from_usize")+5,file);
    expect(paths.map(p=>p.receiver)).toEqual(["BasicBlockRank"]);
    expect(paths[0].item).toMatchObject({file,kind:"fn",name:"from_usize"});
    for (const [name,kind] of [["ZERO","const"],["new","fn"]])
      expect(index.resolvePathAt(file,source.indexOf("BasicBlockRank::"+name))).toMatchObject({file,kind,name});
    expect(index.resolvePath(file,["BasicBlockRank"])).toBeUndefined();
  }
});

test("a block trait impl uses its defining frame and stays local",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`mod traits { pub trait Build { fn make() -> Self; } }
      fn run() {
        use crate::traits::Build as Construct;
        struct Local;
        impl Construct for Local { fn make() -> Self { Local } }
        { let a = Local::make; }
      }
      fn other() {
        use crate::traits::Build as Construct;
        struct Local;
        let b = Local::make;
      }
      fn hidden() {
        struct Local;
        impl crate::traits::Build for Local { fn make() -> Self { Local } }
        let c = Local::make;
        { use crate::traits::Build as _; let d = Local::make; }
      }`,
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8"),index=moduleIndex(root,out);
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf(id+" = ")+4);
    for (const id of ["a","d"]) expect(at(id)).toMatchObject({file,name:"make",kind:"fn"});
    for (const id of ["b","c"]) expect(at(id)).toBeUndefined();
  });
});

test("map callback receivers track variant parameter positions and constructor identity",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub enum Outcome<E,T> { Pass(T), Fail(E) }
      pub enum Maybe<T> { Full(T), Empty }
      impl<E,T> Outcome<E,Maybe<T>> {
        pub fn unpack(self) {}
        pub fn other(self, n: usize) {}
        pub fn static_fn(value: Self) {}
      }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::{Outcome as Response, Maybe::Full as Found};
      enum Maybe<T> { Full(T), Empty }
      fn run() {
        use renamed::Outcome::{Pass, Fail};
        use renamed::Maybe::Empty;
        let a = xs.map(|x| Pass(Found(x))).map(Response::unpack);
        let b = xs.map(move |x| match x {
          A(y) if good(y) => { Pass(Found(y)) }
          B => Pass(Empty),
          C(e) => { Fail(e) }
        }).flat_map(Response::unpack);
        let c = xs.map(|x| Pass(Maybe::Full(x))).map(Response::unpack);
        let d = xs.map(|x| match x { A => Pass(Empty), B => Pass(Maybe::Empty) }).map(Response::unpack);
        let e = xs.map(|x| Fail(Found(x))).map(Response::unpack);
        let f = xs.map(|x| Pass(Found(x))).enumerate().map(Response::unpack);
        let g = xs.map(|x| Pass(Found(x).unwrap())).map(Response::unpack);
        let h = xs.map(|x| Pass(Found(x))).map(Response::other);
        let i = xs.map(|x| Pass(Found(x))).map(Response::static_fn);
        let j = xs.map(|x| Response::Pass(renamed::Maybe::Full(x))).filter_map(Response::unpack);
        let k = xs.map(|x| Pass(Found(x))).map(Response::unpack(x));
        let l = xs.map(|_| Pass(Found)).map(Response::unpack);
        let m = xs.map(|x| Pass(Empty(x))).map(Response::unpack);
      }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),source=readFileSync(file,"utf8");
    const at=(id:string)=>index.resolvePathAt(file,source.indexOf("(Response::",source.indexOf("let "+id+" ="))+1);
    for (const id of ["a","b","j"]) expect(at(id)).toMatchObject({file:join(root,"library/src/lib.rs"),name:"unpack"});
    for (const id of ["c","d","e","f","g","h","i","k","l","m"]) expect(at(id)).toBeUndefined();
  });
});

test.skipIf(!existsSync("../rust/library/core/src/result.rs"))("compiler mapped Result callback resolves the specialized core impl",()=>{
  const root=join(process.cwd(),"compiler"),lib=join(root,"../../rust/library");
  const file=join(root,"rustc_trait_selection/src/traits/select/mod.rs");
  const at=readFileSync(file,"utf8").indexOf("Result::transpose");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,join(process.cwd(),"output"),hostCfg(arch),undefined,lib);
    expect(index.resolvePathAt(file,at)).toMatchObject({file:join(lib,"core/src/result.rs"),name:"transpose",kind:"fn"});
    expect(index.resolvePath(file,["Result","transpose"])).toBeUndefined();
  }
});

test("derive quote trait references use the caller's absolute paths and active fields",async()=>{
  const visitor=`#[proc_macro_derive(Walk)]
    pub fn entry(input: TokenStream) -> TokenStream {
      helper::MacroResult::into_stream(visit(input))
    }
    fn visit(mut shape: Structure) -> TokenStream {
      shape.each(|field| { quote! { ::api::Walk::<V>::walk(#field, v); } })
    }
    #[cfg(any())]
    fn visit(mut shape: Structure) -> TokenStream {
      shape.each(|field| { quote! { ::api::Walk::<Disabled>::walk(#field, v); } })
    }`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":visitor,
    "provider/Cargo.toml":manifest.replace("demo","provider"),
    "provider/src/lib.rs":"pub trait Walk<V> { fn walk(&self, v: V); }",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\napi={path="../provider",package="provider"}',
    "demo/src/lib.rs":`use macros::Walk as Traverse;
      mod api { pub trait Walk<V> { fn walk(&self, v: V); } }
      #[derive(Traverse)] struct Data<T> {
        entry: Map<T, Vec<(u8, u8)>>,
        #[cfg(any())] inactive: T,
        another: T,
      }
      #[derive(macros::Walk)] enum Message {
        Unit, Tuple(u8, u8), Named { a: u8 }, #[cfg(any())] Disabled(u8)
      }
      #[derive(Traverse)] struct Empty;
      struct Plain(u8);
      #[derive(Traverse)] struct Tuple(#[cfg(any())] u8, u32);`,
    "missing/Cargo.toml":manifest.replace("demo","missing")+'\n[dependencies]\nmacros={path="../macros"}',
    "missing/src/lib.rs":"#[derive(macros::Walk)] struct Missing(u8);",
  },async(root,out)=>{
    const index=moduleIndex(root,out),source=join(root,"macros/src/lib.rs"),offset=visitor.indexOf("api::");
    const caller=join(root,"demo/src/lib.rs");
    const paths=index.resolveQuotePathsAt(source,offset,caller);
    expect(paths.map(p=>[p.receiver,p.occurrence])).toEqual([
      ["Data",0],["Data",1],["Message",0],["Message",1],["Message",2],["Tuple",0],
    ]);
    for (const p of paths)
      expect(p.item).toMatchObject({file:join(root,"provider/src/lib.rs"),name:"walk",traitDeclaration:"Walk"});
    const missing=index.resolveQuotePathsAt(source,offset,join(root,"missing/src/lib.rs"));
    expect(missing.map(p=>p.receiver)).toEqual(["Missing"]);
    expect(missing[0].item).toBeUndefined();
    expect(index.resolveQuotePathsAt(source,visitor.indexOf("Walk::<"),caller)).toEqual([]);
    expect(index.resolveQuotePathsAt(source,visitor.lastIndexOf("api::"),caller)).toEqual([]);
    expect(index.resolvePathAt(source,offset)).toBeUndefined();
  });
});

test("compiler synstructure field templates separate single and multiple variants",async()=>{
  const source=readFileSync("compiler/rustc_macros/src/serialize.rs","utf8");
  const sites=[...source.matchAll(/::rustc_serialize::Encodable::<#encoder_ty>::encode/g)];
  expect(sites).toHaveLength(2);
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`mod body;
      #[proc_macro_derive(Binary)]
      pub fn entry(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(body::encodable_derive(input))
      }`,
    "macros/src/body.rs":source,
    "api/Cargo.toml":manifest.replace("demo","rustc_serialize"),
    "api/src/lib.rs":"pub trait Encodable<T> { fn encode(&self, t: T); }",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\nrustc_serialize={path="../api"}',
    "demo/src/lib.rs":`use macros::Binary;
      #[derive(Binary)] struct Record(u8, u8);
      #[derive(Binary)] enum Single { Only(u8) }
      #[derive(Binary)] enum Mixed { Skip, One(u8), Two(u8, u8) }
      #[derive(Binary)] enum Units { First, Second }`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"macros/src/body.rs");
    const paths=sites.map(m=>index.resolveQuotePathsAt(file,m.index+2,join(root,"demo/src/lib.rs")));
    expect(paths.map(group=>group.map(p=>p.receiver))).toEqual([["Record","Record","Single"],["Mixed","Mixed","Mixed"]]);
    for (const site of paths.flat()) expect(site.item?.traitDeclaration).toBe("Encodable");
  });
});

test("target comparison reports a verified provider without resolving an unavailable import",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`use std::os as platform;
      use platform::posix::link;
      use platform::native::launch;
      use platform::posix::missing;
      fn run() { use platform::posix::Process as Worker; }`,
    "../sys/std/Cargo.toml":manifest.replace("demo","std"),
    "../sys/std/src/lib.rs":"pub mod os;",
    "../sys/std/src/os/mod.rs":`cfg_select! {
      target_family="unix" => { pub mod posix; }
      target_family="windows" => { pub mod native; }
    }`,
    "../sys/std/src/os/posix.rs":"pub fn link() {} pub trait Process {}",
    "../sys/std/src/os/native.rs":"pub fn launch() {}",
  },async(root,out)=>{
    const lib=join(root,"../sys");
    for (const arch of ["arm64","x64"]) {
      const audit=(targetOS:string)=>auditTree(root,undefined,lib,[],[],undefined,undefined,{arch,targetOS});
      const win=await audit("windows");
      expect(win.graph.counts.unresolved).toBe(3);
      const missing=win.records.filter(r=>r.status==="unresolved");
      expect(missing.map(r=>r.path)).toEqual(["platform::posix::link","platform::posix::missing","platform::posix::Process"]);
      expect(missing[1].otherTarget).toBeUndefined();
      for (const r of [missing[0],missing[2]]) expect(r.otherTarget).toEqual({
        targetOS:"linux",arch:win.arch,provider:"library/std/src/os/posix.rs",
      });
      const linux=await audit("linux");
      expect(linux.graph.counts.unresolved).toBe(2);
      expect(linux.records.filter(r=>r.otherTarget).map(r=>r.otherTarget)).toEqual([
        {targetOS:"windows",arch:linux.arch,provider:"library/std/src/os/native.rs"},
      ]);
      const index=moduleIndex(root,out,hostCfg(arch,"windows"),undefined,lib);
      expect(index.resolvePath(join(root,"demo/src/lib.rs"),["platform","posix","link"])).toBeUndefined();
    }
  });
});

test("target comparison keeps architectures, test targets and aliases separate",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":`mod api {
        #[cfg(all(unix,test,target_arch="aarch64"))] pub struct Only;
        #[cfg(unix)] pub struct Rename;
        #[cfg(unix)] pub struct Repeated;
      }
      use api::Only;
      #[cfg(unix)] use api::Rename as Linux;
      #[cfg(windows)] use api::Rename as Windows;
      fn a() { use api::Repeated; }
      fn b() { use api::Repeated; }`,
  },async(root)=>{
    for (const arch of ["arm64","x64"]) {
      const report=await auditTargets(root,{arch,targetOS:"windows",tests:true});
      expect(report.graph.counts.unresolved).toBe(8);
      const found=report.records.filter(r=>r.otherTarget);
      expect(found.map(r=>[r.path,r.target,r.otherTarget?.provider])).toEqual(arch==="arm64"
        ? [["api::Only","unit:demo/src/lib.rs","demo/src/lib.rs"]] : []);
    }
  });
});

test("target comparison errors do not replace the selected target's import diagnostics",async()=>{
  await fixture({
    "demo/Cargo.toml":manifest,
    "demo/src/lib.rs":"use crate::missing;",
    "rules.rs":`#[macro_export] macro_rules! demo { () => { pub struct Active; } }
      #[cfg(unix)] #[macro_export] macro_rules! demo { () => { pub struct Active; } }`,
  },async(root)=>{
    const report=await auditTree(root,new Map([["helper",{file:join(root,"rules.rs")}]]),
      undefined,[],[],undefined,undefined,{targetOS:"windows"});
    expect(report.comparisonError?.targetOS).toBe("linux");
    expect(report.comparisonError?.reason).toContain("重複匯出巨集");
    expect(report.records.map(r=>[r.status,r.path])).toEqual([["unresolved","crate::missing"]]);
  });
});

test("local use macros lower a glob before enum layout and preserve executable phase values",async()=>{
  const rust=`macro_rules! variants { ($ty:ident) => { use $ty::*; }; }
variants!(CompilationPhase);
pub enum CompilationPhase {
    Parsing, Expansion, NameResolution, TypeChecking, BorrowChecking,
    Monomorphization, CodeGeneration, Linking, Finished,
}
pub fn initial_phase() -> CompilationPhase { Parsing }
pub fn final_phase() -> CompilationPhase { Finished }`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":rust},async(src,out)=>{
    for (const arch of ["arm64","x64"]) {
      const dest=join(out,arch),file=join(dest,"src/lib.ts");
      expect(await translateTree(src,dest,arch)).toEqual({written:1,errors:[]});
      const ts=readFileSync(file,"utf8");
      expect(similarity(rust,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("return CompilationPhase.Parsing;");
      expect(ts).not.toContain("macro_rules");
      const m=await import(file);
      expect(m.initial_phase()).toBe(m.CompilationPhase.Parsing);
      expect(m.final_phase()).toBe(m.CompilationPhase.Finished);
    }
  });
});

test("local use macros feed aliases and reexports to the ordinary module resolver",async()=>{
  const original=`macro_rules! expose {
    ($($name:ident as $local:ident),+) => { $(pub use $crate::source::$name as $local;)+ }
  }
  pub mod source;
  expose! { Left as First, Right as Second }
  expose!(Third as Last);`;
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":original,
    "src/source.rs":"pub enum Left { A, B } pub enum Right { C, D } pub enum Third { E, F }",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),index=moduleIndex(src,out);
    const target=index.target(file);
    const ts=translate(original,target,index.resolver(file,target,dep=>translate(readFileSync(dep,"utf8"))));
    for (const [name,local] of [["Left","First"],["Right","Second"],["Third","Last"]]) {
      expect(ts).toContain(name+" as "+local);
      expect(index.resolvePath(file,[local])?.name).toBe(name);
    }
  });
});

test("unexpanded macro inputs cannot supply block globs or bypass item checks",()=>{
  for (const file of ["rustc_query_impl/src/query_vtables.rs","rustc_middle/src/query/query_api.rs","rustc_metadata/src/rmeta/table.rs"]) {
    const rust=readFileSync(join("compiler",file),"utf8");
    expect(()=>translate(rust)).toThrow(/預期 fn|預期公開項目|需要同模組已宣告的 struct|需要匯入父 trait/);
  }
  const macro="macro_rules! imports { () => { use Direction::*; pub fn side_effect() {} }; }";
  expect(()=>translate(macro+" imports!(); pub enum Direction { East, West }")).toThrow();
  expect(()=>translate("pub enum Direction { East, West } imports!(); "+macro)).toThrow();
  expect(()=>translate("#[macro_export] "+macro+" imports!();")).toThrow();
});

test("marker impls resolve the compiler trait and reexported context on both targets", async()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-marker-"));
  const path="rustc_middle/src/hir/nested_filter";
  const input=join("compiler",path+".rs");
  try {
    for (const arch of ["arm64","x64"]) {
      const dest=join(root,arch);
      await translateFile(input,undefined,{source:"compiler",dest},arch);
      const ts=await Bun.file(join(dest,path+".ts")).text();
      expect(similarity(await Bun.file(input).text(),ts)).toBeGreaterThanOrEqual(0.6);
      expect(ts).toContain("export type MaybeTyCtxt<$tcx> = TyCtxt<$tcx>");
      expect(ts).toContain("/// Visits all nested things");
      const paths=(await Bun.file(join(dest,"tsconfig.json")).json()).compilerOptions.paths;
      expect(paths["type:rustc_middle::ty::context::TyCtxt"]).toEqual(["./rustc_middle/src/ty/context.types.d.ts"]);
      expect(paths["type:rustc_hir::intravisit::NestedFilter"]).toEqual(["./rustc_hir/src/intravisit.NestedFilter.trait.d.ts"]);
      const run=Bun.spawnSync([process.execPath,"-e",`import {OnlyBodies,All} from "./${path}";
        console.log(OnlyBodies.INTER,OnlyBodies.INTRA,All.INTER,All.INTRA)`],{cwd:dest});
      expect(run.stdout.toString().trim()).toBe("false true true true");
    }
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("marker impls check associated constants and the context lifetime against the provider",async()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-marker-bound-"));
  const source=join(root,"src"),dest=join(root,"out"),lib=join(source,"demo/src/lib.rs");
  const input=join(source,"demo/src/flags.rs");
  try {
    await Bun.write(join(source,"demo/Cargo.toml"),'[package]\nname="demo"\nedition="2024"');
    const provider=`pub mod flags;
      pub trait Bound<'a> {}
      pub trait Filter<'a> { type Env: Bound<'a>; const ACTIVE: bool; }
      pub struct State<'a> { value: &'a str }
      impl<'a> Bound<'a> for State<'a> {}`;
    await Bun.write(input,`use crate::{Filter,State};
      pub struct Enabled(());
      impl<'x> Filter<'x> for Enabled { type Env = State<'x>; const ACTIVE: bool = true; }`);
    for (const [text,error] of [
      [provider.replace("ACTIVE","OTHER"),"標記 trait 項目不符"],
      [provider.replace("Bound<'a> for","Bound<'static> for"),"找不到關聯型別"],
      [provider.replace("pub struct State","pub enum State"),"無法解析標記型別"]
    ]) {
      await Bun.write(lib,text);
      await expect(translateFile(input,undefined,{source,dest})).rejects.toThrow(error);
      expect(existsSync(join(dest,"demo/src/flags.ts"))).toBe(false);
    }
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("associated type paths use the trait's imports and the impl's concrete binding",async()=>{
  const source=`use renamed::api::Visitor;
    trait Bound { fn output(); }
    trait Extra { type Result; }
    trait Ambiguous {
      type Item: Bound + renamed::api::Bound;
      fn call() { Self::Item::output(); }
    }
    fn run<T: Visitor>() { T::Result::output(); }
    fn conflict<U: Visitor + Extra>() { U::Result::output(); }
    struct Local;
    struct Wrong;
    impl Wrong { pub fn new() {} }
    use renamed::Item as Concrete;
    impl Visitor for Local {
      fn call() { use crate::Wrong as Concrete; Self::Result::new(); }
      type Result = Concrete;
    }
    trait Defaulted {
      type Item = Wrong;
      fn run() { Self::Item::new(); }
    }
    fn outside() { Self::Result::new(); }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod api; pub struct Item; impl Item { pub fn new() {} }`,
    "library/src/api.rs":`pub trait Bound { fn output(); }
      use self::Bound as Output;
      pub trait Visitor { type Result: Output; fn call(); }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>index.resolvePathAt(file,source.indexOf(text));
    expect(at("T::Result::output")).toMatchObject({traitDeclaration:"Bound",file:join(root,"library/src/api.rs")});
    expect(()=>at("U::Result::output")).toThrow("關聯型別不明確");
    expect(()=>at("Self::Item::output")).toThrow("trait 方法不明確");
    expect(at("Self::Result::new")?.file).toBe(join(root,"library/src/lib.rs"));
    expect(at("Self::Item::new")).toBeUndefined();
    expect(index.resolvePathAt(file,source.lastIndexOf("Self::Result::new"))).toBeUndefined();
  });
});

test("compiler projections resolve visitor and dataflow bounds, macro output and concrete receivers",async()=>{
  for (const arch of ["arm64","x64"]) {
    const root=join(process.cwd(),"compiler"),index=moduleIndex(root,"output",hostCfg(arch));
    for (const [file,path,provider,trait] of [
      ["rustc_hir/src/intravisit.rs","Self::NestedFilter::INTER","rustc_hir/src/intravisit.rs","NestedFilter"],
      ["rustc_hir/src/intravisit.rs","Self::Result::output","rustc_ast_ir/src/visit.rs","VisitorResult"],
      ["rustc_mir_dataflow/src/framework/mod.rs","Self::Direction::IS_FORWARD","rustc_mir_dataflow/src/framework/direction.rs","Direction"],
      ["rustc_expand/src/proc_macro_server.rs","Self::TokenStream::new","rustc_ast/src/tokenstream.rs"]
    ]) {
      const src=join(root,file),offset=(await Bun.file(src).text()).indexOf(path);
      const item=index.resolvePathAt(src,offset);
      expect(item?.file).toBe(join(root,provider));
      expect(item?.traitDeclaration).toBe(trait);
    }
    const file=join(root,"rustc_ast/src/visit.rs");
    const sites=[...(await Bun.file(file).text()).matchAll(/Self::Result::output/g)];
    expect(sites.length).toBe(2);
    for (const site of sites) {
      expect(index.resolvePathAt(file,site.index)).toBeUndefined();
      const calls=index.resolveMacroPathsAt(file,site.index);
      expect(calls.map(s=>[s.caller ?? file,s.item?.traitDeclaration])).toEqual([
        [file,"VisitorResult"],[join(root,"rustc_ast/src/mut_visit.rs"),"VisitorResult"]
      ]);
    }
  }
});

test("explicit trait paths select declarations across aliases, lexical scopes and nested arguments",async()=>{
  const source=`use renamed::api::Build as Maker;
    trait Other { fn make(); }
    struct Local;
    impl Local { fn make() {} }
    fn f<T>() {
      let _ = <Local as Maker<Vec<(u8, T)>>>::make;
      let _ = <Local as ::renamed::api::Build<T>>::OK;
      let _ = <Local as Local>::make;
      let _ = <Local as Maker<T>>::missing;
      type Alias = <<T as Maker<T>>::Output as Maker<T>>::Output;
      { use crate::Other as Maker; let _ = <T as Maker>::make; }
    }
    fn shadow<Maker>() { let _ = <T as Maker>::make; }
    #[cfg(any())] type Disabled = <u8 as Maker<u8>>::Output;
    macro_rules! table {
      ($($id:ident: Table<$ty:ty>,)+) => {
        $(type $id = <$ty as Maker<u8>>::Output;)+
      }
    }
    table!(A: Table<Vec<(u8,T)>>, B: Table<[u16; 2]>,);`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod api;",
    "library/src/api.rs":"pub trait Build<T> { type Output; const OK: bool; fn make(); }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>index.resolvePathAt(file,source.indexOf(text));
    const provider={file:join(root,"library/src/api.rs"),traitDeclaration:"Build"};
    expect(at("<Local as Maker<Vec")).toMatchObject({...provider,kind:"fn",name:"make"});
    expect(at("<Local as ::renamed")).toMatchObject({...provider,kind:"const",name:"OK"});
    for (const text of ["<<T as Maker","<T as Maker<T>"]) expect(at(text)).toMatchObject({...provider,kind:"type",name:"Output"});
    expect(at("<T as Maker>::make")).toMatchObject({file,traitDeclaration:"Other"});
    expect(index.resolvePathAt(file,source.lastIndexOf("<T as Maker>::make"))).toBeUndefined();
    for (const text of ["<Local as Local","<Local as Maker<T>","<u8 as Maker"]) expect(at(text)).toBeUndefined();
    const sites=index.resolveMacroPathsAt(file,source.indexOf("<$ty as"));
    expect(sites.length).toBe(2);
    for (const site of sites) expect(site.item).toMatchObject({...provider,name:"Output"});
  });
});

test("synstructure final impl quotes refer to one declaration per derived type, including empty structs",async()=>{
  const source=`#[proc_macro_derive(Walk)]
    pub fn entry(input: TokenStream) -> TokenStream {
      helper::MacroResult::into_stream(visit(input))
    }
    fn visit(input: synstructure::Structure<'_>) -> TokenStream { implement(input, Mode::Standard) }
    fn implement(mut shape: synstructure::Structure<'_>, mode: Mode) -> TokenStream {
      let unrelated=quote! { <A as ::api::Factory>::make() };
      shape.bound_impl(quote!(::api::Walk<::api::Context>),quote! {
        fn walk(input: &::api::Value) { <B as ::api::Factory>::make() }
      })
    }`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":source,
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub trait Factory { fn make(); } pub trait Walk<T> {} pub struct Context; pub struct Value;",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\napi={path="../library",package="library"}',
    "demo/src/lib.rs":`use macros::Walk as Walkable;
      #[derive(Walkable)] struct Empty;
      #[derive(Walkable)] struct Pair(u8,u8);
      #[derive(Walkable)] enum Either { Left, Right(u8) }
      struct Other;`,
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"macros/src/lib.rs");
    const paths=(needle:string)=>index.resolveQuotePathsAt(file,source.indexOf(needle),join(root,"demo/src/lib.rs"));
    expect(paths("<A as")).toEqual([]);
    expect(paths("::api::Factory")).toEqual([]);
    for (const name of ["Walk","Context","Value"]) {
      const direct=paths("::api::"+name);
      expect(direct.map(x=>x.receiver)).toEqual(["Empty","Pair","Either"]);
      for (const result of direct) expect(result.item).toMatchObject({name,file:join(root,"library/src/lib.rs")});
    }
    const calls=paths("<B as");
    expect(calls.map(x=>x.receiver)).toEqual(["Empty","Pair","Either"]);
    for (const call of calls) expect(call.item).toMatchObject({file:join(root,"library/src/lib.rs"),traitDeclaration:"Factory"});
  });
});

test("SSA qualified paths identify the original associated type declarations",async()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,expr,provider,trait,name] of [
      ["back/write","<B as WriteBackendMethods>::TargetMachine","write","WriteBackendMethods","TargetMachine"],
      ["mir/intrinsic","<Bx as BackendTypes>::Value","backend","BackendTypes","Value"]
    ]) {
      const file=join(root,"rustc_codegen_ssa/src",path+".rs");
      const offset=(await Bun.file(file).text()).indexOf(expr);
      expect(index.resolvePathAt(file,offset)).toMatchObject({
        name,kind:"type",traitDeclaration:trait,file:join(root,"rustc_codegen_ssa/src/traits",provider+".rs")
      });
    }
  }
});

test("qualified macro receivers follow the defining crate through cross-crate imports",async()=>{
  const source=`pub trait Factory { fn make(); }
    #[macro_export] macro_rules! construct {
      (skip) => { () };
      ($ty:ty) => { <$ty as $crate::Factory>::make() };
    }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":`use renamed::construct as build;
      pub trait Factory { fn make(); }
      fn run() { build!(u8); build!(skip); #[cfg(any())] build!(i32); }
      mod child;`,
    "demo/src/child.rs":"fn run() { renamed::construct!(u16); }"
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"library/src/lib.rs"),pos=source.indexOf("<$ty");
    for (const name of ["lib","child"]) {
      const caller=join(root,"demo/src/"+name+".rs");
      const paths=index.resolveMacroPathsAt(file,pos,caller);
      expect(paths.length).toBe(1);
      expect(paths[0].caller).toBe(caller);
      expect(paths[0].item).toMatchObject({file,traitDeclaration:"Factory",name:"make"});
    }
    expect(index.resolveMacroPathsAt(file,pos)).toEqual([]);
  });
});

test("query callback paths retain the producer, selected modifiers and generated module imports",()=>{
  const root=join(process.cwd(),"compiler");
  const file=join(root,"rustc_middle/src/query/query_api.rs");
  const source=readFileSync(file,"utf8");
  const queries=join(root,"rustc_middle/src/queries.rs");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    const expansion=index.resolvePath(queries,["Providers"])!.expansion!.tokens;
    const flags=(name:string)=>expansion.filter((token,i)=>token==="cfg" && expansion[i+2]==="true" &&
      expansion.slice(i+4,i+13).includes(name)).length;
    const total=expansion.filter((t,i)=>t==="mod" && expansion[i-1]==="pub").length;
    const arena=flags("ProvidedValue"),local=flags("LocalKey");
    expect(total).toBeGreaterThan(0);
    expect(arena).toBeGreaterThan(0);
    expect(arena).toBeLessThan(total);
    expect(local).toBeGreaterThan(0);
    for (const [path,name,count,provider] of [
      ["<Key<'tcx> as $crate::query::QueryKey>::LocalQueryKey","LocalQueryKey",local,"keys"],
      ["<Key<'tcx> as $crate::query::QueryKey>::Cache","Cache",total,"keys"],
      ["<Value<'tcx> as $crate::query::arena_cached::ArenaCached","Provided",arena,"arena_cached"],
      ["<$V as $crate::query::arena_cached::ArenaCached","Allocated",arena,"arena_cached"],
      ["<Value<'tcx> as ArenaCached>::alloc_in_arena","alloc_in_arena",arena,"arena_cached"]
    ] as const) {
      const calls=index.resolveMacroPathsAt(file,source.indexOf(path));
      expect(calls.length).toBe(count);
      expect(calls.every((call,i)=>call.producer==="rustc_with_all_queries" && call.occurrence===i &&
        call.caller===queries && call.item?.name===name &&
        call.item.file===join(root,"rustc_middle/src/query",provider+".rs"))).toBe(true);
    }
  }
});

test("nested item macro paths use the active inner binding and skip discarded calls",async()=>{
  const source=`pub trait Origin { type Output; }
    macro_rules! inner {
      ($id:ident) => { type $id = <u8 as Origin>::Output; };
    }
    macro_rules! outer {
      (skip) => {};
      ($id:ident) => { inner!($id); };
    }
    inner!(Direct);
    outer!(Nested);
    outer!(skip);
    #[cfg(any())] outer!(Inactive);
    mod child;`;
  await fixture({
    "demo/Cargo.toml":manifest,"demo/src/lib.rs":source,
    "demo/src/child.rs":`trait Origin { type Output; }
      outer!(Forwarded);
      macro_rules! inner { ($id:ident) => { type $id = (); }; }
      outer!(Shadowed);`
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const pos=source.indexOf("<u8 as"),child=join(root,"demo/src/child.rs");
    const sites=index.resolveMacroPathsAt(file,pos);
    expect(sites.map(s=>s.item?.file)).toEqual([file,file,child]);
    expect(sites[0].callOffset).toBe(source.indexOf("inner!(Direct)"));
    expect(sites.slice(1).map(s=>s.caller)).toEqual([file,child]);
    expect(index.resolveMacroPathsAt(file,pos,child).map(s=>s.item?.file)).toEqual([child]);
  });
});

test("compiler forwarded visitor macros resolve both AST variants and type traversal",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [module,trait] of [["visit","Visitable"],["mut_visit","MutVisitable"]]) {
      const file=join(root,"rustc_ast/src",module+".rs");
      const paths=index.resolveMacroPathsAt(file,readFileSync(file,"utf8").indexOf("<T as "+trait+"<"));
      expect(paths.length).toBeGreaterThan(0);
      expect(paths.every(s=>s.item?.file===file && s.item.traitDeclaration===trait && s.item.name==="Extra")).toBe(true);
    }
    const file=join(root,"rustc_middle/src/macros.rs");
    const sites=index.resolveMacroPathsAt(file,readFileSync(file,"utf8").indexOf("<F::Result as"));
    expect(new Set(sites.map(s=>s.caller))).toEqual(new Set(["mir/basic_blocks","ty/structural_impls"]
      .map(name=>join(root,"rustc_middle/src",name+".rs"))));
    expect(sites.every(s=>s.item?.traitDeclaration==="VisitorResult" && s.item.name==="output")).toBe(true);
  }
});

test("derive parse_quote follows ordinary self type arguments through the emitted associated type",async()=>{
  const original=readFileSync("compiler/rustc_type_ir_macros/src/lib.rs","utf8");
  const source=original.replaceAll("lift_derive","convert_derive").replace("fn convert_derive(", "pub(super) fn convert_derive(")
    .replaceAll('"I"','"Context"').replaceAll("::rustc_type_ir::lift::Lift<","::api::Convert<")
    .replaceAll("Lifted","Converted");
  const provider="pub trait Convert<J> { type Converted; }";
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`mod body;
      #[proc_macro_derive(Transform)]
      pub fn entry(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(body::convert_derive(input))
      }`,
    "macros/src/body.rs":source,
    "library/Cargo.toml":library,"library/src/lib.rs":provider,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\napi={path="../library",package="library"}',
    "demo/src/lib.rs":`use macros::Transform as Derive;
      mod api { pub trait Convert<J> { type Converted; } }
      #[derive(Derive)] struct Input<'a, I, Context, const N: usize, U = Vec<(I, Context)>> {
        field: &'a [I; N], nested: Option<U>, again: U, context: Context
      }
      #[derive(Derive)] enum Maybe<Context, Value> { Some(Context,Value), None }
      #[derive(Derive)] struct Plain<Context>(Context);
      #[cfg(any())] #[derive(Derive)] struct Disabled<T>(T);
      struct Unrelated<T>(T);`,
  },async(root,out)=>{
    const file=join(root,"macros/src/body.rs"),caller=join(root,"demo/src/lib.rs");
    const paths=(text:string)=>moduleIndex(root,out).resolveQuotePathsAt(file,text.indexOf("<#param as"),caller);
    const calls=paths(source);
    const trait=moduleIndex(root,out).resolveQuotePathsAt(file,source.indexOf("<#param as ::api")+"<#param as ".length,caller);
    expect(trait.map(c=>[c.receiver,c.parameter])).toEqual([["Input","I"],["Input","U"],["Maybe","Value"]]);
    for (const c of trait) expect(c.item).toMatchObject({file:join(root,"library/src/lib.rs"),kind:"trait",name:"Convert"});
    expect(calls.map(c=>[c.receiver,c.parameter,c.occurrence])).toEqual([
      ["Input","I",0],["Input","U",1],["Maybe","Value",0],
    ]);
    for (const c of calls) expect(c.item).toMatchObject({
      file:join(root,"library/src/lib.rs"),traitDeclaration:"Convert",kind:"type",name:"Converted"
    });
    for (const changed of [
      source.replace("type Converted = #lifted_ty;", "type Converted = Self;"),
      source.replace("lift(self_ty, &generic_parameters)","lift(other, &generic_parameters)"),
      source.replace("GenericParameter(param) =>", "GenericParameter(other) =>"),
      source.replace("self.generic_parameters.contains(&first.ident)", "true"),
      source.replace("transform_type_parameters(ty, generic_parameters, |path, ty,", "transform_type_parameters(ty, other, |path, ty,"),
      source.replace("visitor.visit_type_mut(&mut ty);", "visitor.visit_type_mut(&mut other);")
    ]) {
      expect(changed).not.toBe(source);
      await Bun.write(file,changed);
      expect(paths(changed)).toEqual([]);
    }
  });
});

test("associated bindings follow imported supertraits and aliases without confusing generic defaults",async()=>{
  const source=`use renamed::api::{Combined as Join,Other,Conflict,Root};
    trait RootHere { type Output; }
    struct Local<Output = u8>(Output);
    type Defaulted<Output = u32> = Local<Output>;
    trait LocalBound { type Item; fn get(self) -> Self::Item; }
    fn f<T: Join<Local<(u8,u16)>, Output = u32>>(x: T) -> T::Output { loop {} }
    fn wrong<T: Join<u8, Missing = u32>>() {}
    fn shadow<Join, T: Join<Output = bool>>() {}
    fn ambiguous<T: Conflict<Output = usize>>() {}
    fn run() {
      use crate::RootHere as Join;
      fn nested<T: Join<Output = ()>>() {}
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod api; mod base;",
    "library/src/base.rs":"pub trait Root { type Output; }",
    "library/src/api.rs":`pub use crate::base::Root;
      pub trait Left: Root {}
      pub trait Right: crate::base::Root {}
      pub trait Combined<X> = Left + Right;
      pub trait Other { type Output; }
      pub trait Conflict: Other + Left {}`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    const expected={file:join(root,"library/src/base.rs"),name:"Output",traitDeclaration:"Root",kind:"type"};
    expect(idx.resolvePathAt(file,source.lastIndexOf("Output = u32"))).toMatchObject(expected);
    expect(at("T::Output")).toMatchObject(expected);
    expect(at("Self::Item")).toMatchObject({file,name:"Item",traitDeclaration:"LocalBound"});
    expect(at("Output = ()")).toMatchObject({file,name:"Output",traitDeclaration:"RootHere"});
    for (const text of ["Output = u8","Output = u32","Missing = u32","Output = bool"]) expect(at(text)).toBeUndefined();
    expect(()=>at("Output = usize")).toThrow("關聯型別不明確");
  });
});

test("compiler Interned and CodegenMethods bindings reach their original trait declarations",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for (const [file,query,provider,trait,name] of [
      ["rustc_type_ir/src/interner.rs","Value = RegionKind","rustc_type_ir/src/intern/mod.rs","Interned","Value"],
      ["rustc_type_ir/src/interner.rs","Value = WithCachedTypeInfo","rustc_type_ir/src/intern/mod.rs","Interned","Value"],
      ["rustc_type_ir/src/intern/mod.rs","Self::Value","rustc_type_ir/src/intern/mod.rs","Interned","Value"],
      ["rustc_codegen_ssa/src/traits/builder.rs","FunctionSignature =","rustc_codegen_ssa/src/traits/backend.rs","BackendTypes","FunctionSignature"],
    ]) {
      const path=join(root,file);
      expect(idx.resolvePathAt(path,readFileSync(path,"utf8").indexOf(query))).toMatchObject({
        file:join(root,provider),traitDeclaration:trait,name,kind:"type"
      });
    }
  }
});

test("named item macros resolve associated bindings in their actual callers",async()=>{
  const source=`pub macro make($t:ty) { fn f(_: impl Bound<Item = $t>) {} }
    pub macro other { () => { fn g(_: impl Bound<Item = bool>) {} } }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,
    "demo/Cargo.toml":client,"demo/src/lib.rs":`
      trait Bound { type Item; }
      renamed::make!(u8);
      renamed::other!();
      macro_rules! make { () => { struct Local; } }
      make!();`
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"library/src/lib.rs"),caller=join(root,"demo/src/lib.rs");
    for (const query of ["Item = $t","Item = bool"]) {
      const at=source.indexOf(query);
      const sites=idx.resolveMacroPathsAt(file,at);
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({caller,item:{file:caller,name:"Item",traitDeclaration:"Bound"}});
      expect(idx.resolveMacroPathsAt(file,at,file)).toEqual([]);
    }
  });
});

test("visitor result binding is emitted only by the mutable visitor invocation",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_ast/src/visit.rs");
  const caller=join(root,"rustc_ast/src/mut_visit.rs");
  const idx=moduleIndex(root,"output");
  const sites=idx.resolveMacroPathsAt(file,readFileSync(file,"utf8").indexOf("Result = ()"));
  expect(sites).toHaveLength(1);
  expect(sites[0]).toMatchObject({caller,item:{file:caller,name:"Result",traitDeclaration:"MutVisitorResult"}});
});

test("associated bounds resolve nested constraints and ignore generic parameter declarations",async()=>{
  const source=`trait Source<T> { type Entry; }
    trait Inner { type Output; }
    fn f(x: impl Source<(u8, u16), Entry: Inner<Output = u8> + Clone>) {}`;
  await fixture({"demo/Cargo.toml":manifest,"demo/src/lib.rs":source},async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const [query,traitDeclaration] of [["Entry:","Source"],["Output =","Inner"]]) {
      expect(idx.resolvePathAt(file,source.indexOf(query))).toMatchObject({file,traitDeclaration,kind:"type"});
    }
  });
  for (const decl of ["impl<V: Clone>", "fn $walk<'a, V: Visitor<'a>>", "pub trait $name<V: Bridge>", "struct S<V: Bound>"]) {
    const t=rustTokens(decl);
    expect(associatedBinding(t,t.indexOf("V"))).toBeUndefined();
  }
});

test("compiler associated bounds locate declared output types across modules",()=>{
  const root=join(process.cwd(),"compiler"),idx=moduleIndex(root,"output");
  const file=join(root,"rustc_index/src/slice.rs");
  expect(idx.resolvePathAt(file,readFileSync(file,"utf8").indexOf("Output: RangeBounds"))).toMatchObject({
    file:join(root,"rustc_index/src/idx.rs"),name:"Output",traitDeclaration:"IntoSliceIdx"
  });
});

test("unseparated macro type repetitions keep paths, groups, and dyn bounds intact",()=>{
  const rules=importRules(rustTokens("($($T:ty)*) => { $(impl Marker for $T {})* }"),true);
  const types=["::pkg::Wrapper<Vec<(u8, u16)>>","u8","u16","&'a mut [u8; 4]","(u32, bool)","*const T","dyn Linker + Send + '_"];
  expect(expandImports(rules,rustTokens(types.join(" ")))).toEqual(rustTokens(types.map(t=>"impl Marker for "+t+" {}").join(" ")));
  for (const invalid of ["T<U","T, U","dyn Linker +"]) expect(expandImports(rules,rustTokens(invalid))).toBeUndefined();
  const single=importRules(rustTokens("($T:ty) => { type Alias = $T; }"));
  expect(expandImports(single,rustTokens("fn(u32) -> Result<(), Error>"))).toEqual(rustTokens("type Alias = fn(u32) -> Result<(), Error>;"));
});

test("linker macro expands every associated bound once per receiver",()=>{
  const file=join(process.cwd(),"compiler/rustc_codegen_ssa/src/back/linker.rs");
  const source=readFileSync(file,"utf8"),idx=moduleIndex("compiler","output");
  const body=source.slice(source.indexOf("macro_rules! generate_arg_methods"),source.indexOf("generate_arg_methods!"));
  const matches=[...body.matchAll(/Item: AsRef/g)];
  expect(matches).toHaveLength(4);
  for (const match of matches) {
    const sites=idx.resolveMacroPathsAt(file,source.indexOf(body)+match.index);
    expect(sites.map(site=>site.occurrence)).toEqual([0,1,2,3,4,5,6,7]);
  }
});

test("macro binding names are substituted in order before trait lookup across crates",async()=>{
  const source=`pub trait Source { type Left; type Right; }
    pub macro bind($($slot:ident),*) { fn f(_: impl $crate::Source<$($slot: Clone,)*>) {} }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,
    "demo/Cargo.toml":client,"demo/src/lib.rs":`
      trait Source { type Missing; }
      renamed::bind!(Right, Missing, Left);
      #[cfg(any())] renamed::bind!(Left);`
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"library/src/lib.rs");
    const sites=idx.resolveMacroPathsAt(file,source.indexOf("$slot: Clone"));
    expect(sites.map(s=>s.item?.name)).toEqual(["Right",undefined,"Left"]);
    expect(sites.map(s=>s.item?.file)).toEqual([file,undefined,file]);
  });
});

test("both lift interner templates resolve each of their actual associated types",()=>{
  const file=join(process.cwd(),"compiler/rustc_type_ir/src/interner.rs");
  const source=readFileSync(file,"utf8"),idx=moduleIndex("compiler","output");
  const expected=source.match(/declare_lift_into!\s*\{([^}]*)\}/)![1].match(/\w+/g)!;
  const sites=[...source.matchAll(/\$assoc: crate::lift::Lift/g)];
  expect(sites).toHaveLength(2);
  for (const site of sites) {
    const results=idx.resolveMacroPathsAt(file,site.index);
    expect(results.map(s=>s.item?.name)).toEqual(expected);
    expect(results.every(s=>s.item?.file===file && s.item.traitDeclaration==="Interner")).toBeTrue();
  }
});

test("macro fragment declarations inside type arguments are not associated bounds",()=>{
  const t=rustTokens("macro_rules! tables { (Table<$T:ty>) => {}; ($id:ident) => { fn f(_: impl Set<$id: Clone>) {} } }");
  expect(associatedBinding(t,t.indexOf("$"))).toBeUndefined();
  expect(associatedBinding(t,t.lastIndexOf("$"))).toMatchObject({trait:["Set"],name:"$id"});
});

test("anonymous trait imports propagate through visible globs without introducing a name",async()=>{
  const source=`mod check; use renamed::Item;
    fn via_block() { use renamed::bridge::*; let a = Item::make; }
    fn missing() { let b = Item::make; }
    mod parent {
      use renamed::Item;
      use renamed::Build as _;
      use renamed::Extra as Alias;
      mod child { use super::*; fn f() { let c = Item::make; let d = Item::extra; } }
    }
    mod outside { use super::parent::*; use renamed::Item; fn f() { let e = Item::make; } }
    mod bridge { pub use renamed::bridge::*; }
    mod consumer {
      use super::bridge::*; use renamed::Item;
      struct Build;
      fn f() { let f = Item::make; let g = Item::extra; }
    }
    mod denied { use renamed::limited::*; use renamed::Item; fn f() { let h = Item::make; } }
    mod private { use renamed::hidden::*; use renamed::Item; fn f() { let i = Item::make; } }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct Item;
      pub trait Build { fn make() -> Self; }
      pub trait Extra { fn extra(self); }
      impl Build for Item { fn make() -> Self { Item } }
      impl Extra for Item { fn extra(self) {} }
      pub mod api {
        pub use crate::bridge::*;
        pub use crate::{Build as _, Extra as _};
      }
      pub mod bridge { pub use crate::api::*; pub use crate::Build as _; }
      mod restricted { pub(crate) use crate::Build as _; }
      pub mod limited { pub use crate::restricted::*; }
      pub mod hidden { use crate::Build as _; }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source,
    "demo/src/check.rs":"use renamed::api::*;"
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const method=(id:string)=>idx.resolvePathAt(file,source.indexOf("let "+id+" = Item::")+8);
    const check=join(root,"demo/src/check.rs");
    for (const id of ["Build","Extra","_"]) expect(idx.resolvePath(check,[id])).toBeUndefined();
    for (const id of ["a","c","d","f","g"]) expect(method(id)?.file).toBe(join(root,"library/src/lib.rs"));
    for (const id of ["b","e","h","i"]) expect(method(id)).toBeUndefined();
  });
});

test("anonymous trait globs respect private intermediate edges and custom preludes",async()=>{
  const source=`mod origin { pub use crate::api::Build as _; }
    mod outer {
      use crate::origin::*;
      pub mod child {
        use crate::api::Item;
        use crate::relay::*;
        fn f() { let blocked = Item::make; }
      }
    }
    mod relay { pub use crate::outer::*; }
    mod api { pub struct Item; pub trait Build { fn make() -> Self; }
      impl Build for Item { fn make() -> Self { Item } }
    }`;
  await fixture({
    "demo/Cargo.toml":manifest,"demo/src/lib.rs":source,
    "library/Cargo.toml":library,"library/src/lib.rs":`
      #[prelude_import] use crate::custom::*;
      mod custom { pub use crate::ops::Make as _; }
      mod ops { pub trait Make { fn build() -> Self; } }
      pub struct Item;
      impl ops::Make for Item { fn build() -> Self { Item } }
      mod on; mod off;`,
    "library/src/on.rs":"use crate::Item;",
    "library/src/off.rs":"#![no_implicit_prelude] use crate::Item;"
  },async(root,out)=>{
    const idx=moduleIndex(root,out);
    expect(idx.resolvePathAt(join(root,"demo/src/lib.rs"),source.indexOf("Item::make"))).toBeUndefined();
    const query=(id:string)=>idx.resolvePath(join(root,"library/src/"+id+".rs"),["Item","build"]);
    expect(query("on")?.file).toBe(join(root,"library/src/lib.rs"));
    expect(query("off")).toBeUndefined();
  });
});

test("import queries select individual leaves, globs and aliases in the active scope",async()=>{
  const source=`// 🦀
    extern crate renamed as dep;
    mod inside {
      pub use dep::api::{self as api_alias, Build as _, nested::{Flag as F, *}};
      #[cfg(any())] use dep::api::Build as Disabled;
      fn run() {
        use local::Flag as LocalFlag;
        use dep::api::nested as local;
        { use dep::other as local; use local::Flag as OtherFlag; }
      }
      macro_rules! definition { () => { use dep::api::Build as Template; } }
      ignored! { use dep::api::Build as Input; }
      fn literal() { let s = "use dep::api::Build as Text;"; }
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod api; pub mod other { pub struct Flag; }",
    "library/src/api.rs":"pub trait Build {} pub mod nested { pub struct Flag; }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolveImportAt(file,source.indexOf(text));
    const api=join(root,"library/src/api.rs");
    expect(at("dep;")).toMatchObject({kind:"mod",local:"dep",file:join(root,"library/src/lib.rs")});
    for (const text of ["self as","api_alias"]) expect(at(text)).toMatchObject({file:api,kind:"mod",path:["dep","api"],local:"api_alias"});
    for (const text of ["Build as _","_, nested"]) expect(at(text)).toMatchObject({file:api,name:"Build",local:"_",kind:"trait"});
    for (const text of ["Flag as F","F, *","LocalFlag"]) expect(at(text)).toMatchObject({file:api,inline:["nested"],name:"Flag"});
    expect(at("*}")).toMatchObject({file:api,inline:["nested"],kind:"mod",glob:true});
    expect(at("OtherFlag")).toMatchObject({inline:["other"],name:"Flag"});
    for (const text of ["api::{","Disabled","Template","Input","Text"]) expect(at(text)).toBeUndefined();
  });
});

test("compiler import queries trace anonymous reexports and block-level extension traits",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_ty_utils/src/layout.rs");
  const source=readFileSync(file,"utf8");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    expect(idx.resolveImportAt(file,source.indexOf("_, IndexVec"))).toMatchObject({
      name:"Idx",local:"_",file:join(root,"rustc_index/src/idx.rs")
    });
    expect(idx.resolveImportAt(file,source.indexOf("PrimitiveExt as _"))).toMatchObject({
      name:"PrimitiveExt",local:"_",kind:"trait",expansion:{origin:"rustc_macros::extension"}
    });
  }
});

test("anonymous imports generated by declare_passes follow each module and pass",()=>{
  const file=join(process.cwd(),"compiler/rustc_mir_transform/src/lib.rs");
  const source=readFileSync(file,"utf8"),idx=moduleIndex("compiler","output");
  const start=source.indexOf("use $mod_name::$pass_name as _;");
  const at=source.indexOf("as _;",start)+3;
  expect(idx.resolveImportAt(file,at)).toBeUndefined();
  const calls=idx.resolveMacroPathsAt(file,at);
  expect(calls).toHaveLength(68);
  expect(calls.every(c=>c.macro==="declare_passes" && c.item?.file && !c.error)).toBeTrue();
  expect(calls[0].item).toMatchObject({name:"AbortUnwindingCalls",local:"_",path:["abort_unwinding_calls","AbortUnwindingCalls"]});
  expect(calls.filter(c=>c.item?.file?.endsWith("/check_call_recursion.rs")).map(c=>c.item?.name))
    .toEqual(["CheckCallRecursion","CheckDropRecursion"]);
  const prefixes=idx.resolveMacroPathsAt(file,source.indexOf("$mod_name",start));
  expect(prefixes).toHaveLength(68);
  for (const [i,row] of prefixes.entries()) {
    expect(row.item).toMatchObject({prefix:true,kind:"mod",file:calls[i].item?.file});
    expect(row.occurrence).toBe(calls[i].occurrence);
  }
  const names=idx.resolveMacroPathsAt(file,source.indexOf("$pass_name",start));
  expect(names.map(c=>c.item?.name)).toEqual(calls.map(c=>c.item?.name));
});

test("reexported macro imports select the defining crate through grouped self and globs",async()=>{
  const source=`pub mod api { pub struct Tag; pub mod extras { pub struct More; } }
    #[macro_export] macro_rules! provide { ($alias:ident) => {
      use $crate::api::{self as original, Tag as $alias, extras::*};
    } }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,
    "facade/Cargo.toml":client.replace('name="demo"','name="facade"'),
    "facade/src/lib.rs":"pub use renamed::provide as export_items;",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nfacade={path="../facade"}',
    "demo/src/lib.rs":"mod api { pub struct Tag; } facade::export_items!(Alias);"
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"library/src/lib.rs");
    for (const [text,inline] of [["$crate::api",[]],["api::{",["api"]],["extras::*",["api","extras"]]] as const) {
      const prefixes=idx.resolveMacroPathsAt(file,source.indexOf(text));
      expect(prefixes).toHaveLength(1);
      expect(prefixes[0].item).toMatchObject({file,kind:"mod",inline:[...inline],prefix:true});
    }
    for (const [text,local,kind] of [["self as","original","mod"],["$alias,","Alias","struct"],["*}","","mod"]]) {
      const sites=idx.resolveMacroPathsAt(file,source.indexOf(text));
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({caller:join(root,"demo/src/lib.rs"),item:{file,local,kind}});
    }
  });
});

test("import leaves preserve a visible macro alongside a trait or module across renamed reexports",async()=>{
  const source=`use renamed::facade::{Named as Alias, TypeOnly, Private, Shared};
    use renamed::definition::{self as module_only};
    use renamed::definition::*;
    fn f() { use renamed::definition as local; }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":`
      pub mod definition;
      mod helpers;
      pub mod facade {
        pub use crate::definition::Debug as Named;
        pub use crate::definition::Debug::{self as TypeOnly};
        pub use crate::definition::Hidden as Private;
        pub use crate::definition as Shared;
      }`,
    "library/src/definition.rs":`
      pub trait Debug {}
      pub use crate::derive_debug as Debug;
      pub trait Hidden {}
      macro Hidden() {}`,
    "library/src/helpers.rs":`
      #[macro_export] macro_rules! derive_debug { () => {} }
      #[macro_export] macro_rules! definition { () => {} }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>index.resolveImportAt(file,source.indexOf(text));
    const helper=join(root,"library/src/helpers.rs");
    expect(at("Alias")).toMatchObject({kind:"trait",name:"Debug",macro:{name:"derive_debug",file:helper,kind:"macro"}});
    for (const text of ["Shared","local;"]) expect(at(text)).toMatchObject({kind:"mod",macro:{name:"definition",file:helper}});
    for (const text of ["module_only","*;","TypeOnly","Private"]) {
      expect(at(text)).toBeDefined();
      expect(at(text)?.macro).toBeUndefined();
    }
    const rows=index.audit().records.filter(r=>r.file==="demo/src/lib.rs" && r.namespace==="macro");
    expect(rows.map(r=>r.path).sort()).toEqual(["renamed::definition","renamed::facade::Named","renamed::facade::Shared"]);
    expect(rows.every(r=>r.detail==="library/src/helpers.rs")).toBeTrue();
  });
});

test("type and value declarations coexist with same-named item macros in either order",async()=>{
  const source="use renamed::{First, Second, Third, Fourth};";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub struct First;
      pub macro First() { 1 }
      pub macro Second() { 2 }
      pub enum Second { A }
      pub macro Third() { 3 }
      pub const Third: u8 = 3;
      pub type Fourth = First;
      pub macro Fourth() { 4 }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const [name,kind] of [["First","struct"],["Second","enum"],["Third","const"],["Fourth","type"]]) {
      expect(idx.resolveImportAt(file,source.indexOf(name))).toMatchObject({name,kind,macro:{name,kind:"macro"}});
      expect(idx.resolvePath(file,[name],"macro")?.kind).toBe("macro");
    }
  });
});

test("compiler print helpers import both a generated function and its macro",()=>{
  const root=join(process.cwd(),"compiler");
  const file=join(root,"rustc_trait_selection/src/traits/select/mod.rs");
  const offset=readFileSync(file,"utf8").indexOf("with_no_trimmed_paths");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    const provider=join(root,"rustc_middle/src/ty/print/pretty.rs");
    const call=readFileSync(file,"utf8").indexOf("with_no_trimmed_paths!");
    expect(index.resolvePathAt(file,call)).toMatchObject({file:provider,name:"with_no_trimmed_paths",kind:"macro"});
    expect(index.resolveImportAt(file,offset)).toMatchObject({
      file:provider,name:"with_no_trimmed_paths",kind:"fn",
      macro:{file:provider,name:"with_no_trimmed_paths",kind:"macro"}
    });
  }
});

test("positioned bang calls select imported macros independently of ordinary functions",async()=>{
  const source=`use renamed::api::work;
    fn f() {
      work();
      work!(first);
      { use renamed::api::work as local; local!(renamed); }
      { use renamed::api as module; module::work!(qualified); }
      { use renamed::api::*; work!(glob); }
      { use renamed::api::Tag::{self as absent}; absent!(bad); }
      { macro_rules! work { () => {} } work!(local); }
      work!(after);
    }
    macro_rules! work { () => {} }
    mod child { fn f() { work!(inherited); } }
    mod external;`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub mod api; mod provider;",
    "library/src/api.rs":"pub fn work() {} pub use crate::perform as work; pub struct Tag; pub macro Tag() {}",
    "library/src/provider.rs":"#[macro_export] macro_rules! perform { ($x:ident) => {{ use $crate::api::work as hidden; }} }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source,
    "demo/src/external.rs":"fn f() { work!(); }"
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    expect(at("work();")).toMatchObject({kind:"fn",file:join(root,"library/src/api.rs")});
    for (const text of ["work!(first)","local!(renamed)","module::work!","work!(glob)","work!(after)"])
      expect(at(text)).toMatchObject({kind:"macro",name:"perform",file:join(root,"library/src/provider.rs")});
    expect(at("absent!(bad)")).toBeUndefined();
    for (const text of ["work!(local)","work!(inherited)"]) expect(at(text)).toMatchObject({kind:"macro",file,inline:[]});
    expect(idx.resolvePathAt(join(root,"demo/src/external.rs"),9)).toMatchObject({kind:"macro",file});
  });
});

test("forwarded macro paths use the defining crate even through a renamed facade",async()=>{
  const source=`pub mod api {
      pub fn invoke() {}
      pub macro invoke($value:expr) { $value }
    }
    #[macro_export]
    macro_rules! forward {
      ($value:expr) => {{ $crate::api::invoke!($value) }};
      () => { 0 };
    }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,
    "facade/Cargo.toml":client.replace('name="demo"','name="facade"'),
    "facade/src/lib.rs":"pub use renamed::forward as wrapper;",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nfacade={path="../facade"}',
    "demo/src/lib.rs":`pub mod api { pub macro invoke($value:expr) { $value } }
      fn f() { use facade::wrapper as call; call!(1); call!(); }
      #[cfg(any())] fn off() { facade::wrapper!(2); }`
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"library/src/lib.rs");
    const calls=idx.resolveMacroPathsAt(file,source.indexOf("$crate"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({caller:join(root,"demo/src/lib.rs"),item:{file,inline:["api"],name:"invoke",kind:"macro"}});
  });
});

test("compiler with_no_queries forwards four nested macro calls to the print module",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_middle/src/ty/print/pretty.rs");
  const source=readFileSync(file,"utf8"),caller=join(root,"rustc_interface/src/interface.rs");
  const idx=moduleIndex(root,"output"),start=source.indexOf("pub macro with_no_queries");
  const sites=[...source.slice(start,source.indexOf("\n}}",start)).matchAll(/\$crate::ty::print::(\w+)!/g)];
  expect(sites).toHaveLength(4);
  for (const site of sites) {
    const results=idx.resolveMacroPathsAt(file,start+site.index,caller);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({caller,item:{file,name:site[1],kind:"macro"}});
  }
});

test("block aliases of a module and function keep independent call and prefix bindings",async()=>{
  const source=`fn first() {
      use renamed::facade::parser as p;
      p();
      let _ = p::Kind::First;
    }
    fn second() {
      use renamed::parse as p;
      use p::Kind;
      let _ = p::Kind::Second;
      p();
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod parse; pub fn parse() {} pub mod facade { pub use crate::parse as parser; }",
    "library/src/parse.rs":"pub enum Kind { First, Second }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const primary=join(root,"library/src/lib.rs"),sub=join(root,"library/src/parse.rs");
    const at=(offset:number)=>idx.resolvePathAt(file,offset);
    for (const reverse of [false,true]) {
      const checks=[...source.matchAll(/p\(\)|p::Kind::(First|Second)/g)];
      for (const site of reverse ? checks.reverse() : checks) {
        expect(at(site.index)).toMatchObject(site[1] ? {file:sub,kind:"enum",variant:site[1]} : {file:primary,kind:"fn"});
      }
    }
    expect(idx.resolveImportAt(file,source.indexOf("Kind;"))).toMatchObject({file:sub,name:"Kind"});
  });
});

test("a named import reports a function, module and macro across reexports without leaking private modules",async()=>{
  const source=`use renamed::facade::parser as p;
    use renamed::hidden;
    use renamed::parse::{self as reader};
    fn f() { use renamed::parse as local; }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod parse; pub fn parse() {}
      #[macro_export] macro_rules! parse { () => {} }
      mod hidden {} pub fn hidden() {}
      pub mod facade { pub use crate::parse as parser; }`,
    "library/src/parse.rs":"pub struct Kind;",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolveImportAt(file,source.indexOf(text));
    for (const name of ["p;","local;"]) {
      expect(at(name)).toMatchObject({kind:"fn",name:"parse",
        typeBinding:{kind:"mod",file:join(root,"library/src/parse.rs")},
        macro:{kind:"macro",name:"parse"}});
    }
    expect(at("hidden")).toMatchObject({kind:"fn"});
    expect(at("hidden")?.typeBinding).toBeUndefined();
    expect(at("reader")).toMatchObject({kind:"mod"});
    expect(at("reader")?.typeBinding).toBeUndefined();
    expect(at("reader")?.macro).toBeUndefined();
    const rows=idx.audit().records.filter(r=>r.file==="demo/src/lib.rs" && r.namespace==="type");
    expect(rows.map(r=>r.path).sort()).toEqual(["renamed::facade::parser","renamed::parse"]);
    expect(rows.every(r=>r.detail==="library/src/parse.rs")).toBeTrue();
  });
});

test("calls and tuple patterns select glob values across compiler reexports",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [consumer,needle,name,provider] of [
      ["rustc_type_ir/src/walk.rs","ty::Alias(","Alias","ty_kind"],
      ["rustc_middle/src/ty/util.rs","ty::Placeholder(","Placeholder","ty_kind"],
      ["rustc_infer/src/infer/outlives/verify.rs","ty::OutlivesClause(","OutlivesClause","predicate"],
      ["rustc_infer/src/infer/outlives/verify.rs","OutlivesClause(p, r)","OutlivesClause","predicate"],
      ["rustc_middle/src/ty/mod.rs","TypingModeEqWrapper(typing_mode)","TypingModeEqWrapper","infer_ctxt"]
    ]) {
      const file=join(root,consumer),rs=readFileSync(file,"utf8");
      const item=index.resolvePathAt(file,rs.indexOf(needle));
      expect(item).toMatchObject({file:join(root,"rustc_type_ir/src",provider+".rs"),
        ...(provider==="ty_kind" ? {name:"TyKind",kind:"enum",variant:name} : {name,kind:"struct"})});
    }
    const file=join(root,"rustc_public/src/unstable/convert/stable/ty.rs"),rs=readFileSync(file,"utf8");
    for (const [call,provider] of [["ty::OutlivesClause::<_, _>(","rustc_type_ir/src/predicate.rs"],
      ["crate::ty::OutlivesClause(","rustc_public/src/ty/tys.rs"]]) {
      expect(index.resolvePathAt(file,rs.indexOf(call))).toMatchObject({
        name:"OutlivesClause",kind:"struct",file:join(root,provider)
      });
    }
  }
});

test("rustc_type_ir imports a named struct and the same-named TyKind variant",()=>{
  const base=join(process.cwd(),"compiler/rustc_type_ir/src");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex("compiler","output",hostCfg(arch));
    for (const [name,consumer,provider] of [["Alias","predicate.rs","ty/alias.rs"],["Placeholder","ir_print.rs","binder.rs"]]) {
      const file=join(base,consumer),source=readFileSync(file,"utf8");
      expect(idx.resolveImportAt(file,source.indexOf(name+","))).toMatchObject({
        name,kind:"struct",file:join(base,provider),
        valueBinding:{kind:"enum",name:"TyKind",variant:name,file:join(base,"ty_kind.rs")}
      });
    }
  }
});

test("rustc_middle imports preserve both a type alias and a glob-exported tuple constructor",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for (const [name,consumer,alias,ctor] of [
      ["OutlivesClause","rustc_infer/src/infer/outlives/verify.rs","predicate","predicate"],
      ["TypingModeEqWrapper","rustc_infer/src/infer/canonical/canonicalizer.rs","sty","infer_ctxt"],
      ["Const","rustc_infer/src/infer/at.rs","consts","sty/consts"],
      ["Region","rustc_transmute/src/layout/mod.rs","region","sty/mod"]
    ]) {
      const file=join(root,consumer),source=readFileSync(file,"utf8");
      const offset=source.indexOf(name+",",source.indexOf("use rustc_middle::ty"));
      expect(idx.resolveImportAt(file,offset)).toMatchObject({
        name,kind:"type",file:join(root,"rustc_middle/src/ty",alias+".rs"),
        valueBinding:{kind:"struct",name,file:join(root,"rustc_type_ir/src",ctor+".rs")}
      });
    }
  }
});

test("named types can also import a value through a glob without leaking it through grouped self",async()=>{
  const source=`use renamed::api::Tag as T;
    use renamed::api::Tag::{self as TypeOnly};
    use renamed::api::Private;
    fn f() {
      use renamed::forward::Label as Local;
      use renamed::api::Tag::{self as BlockType};
      let _: Local = 0;
      let _ = Local(1);
      let _ = T(1);
      let _ = TypeOnly(1);
      let _ = BlockType(1);
    }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":`
      pub enum Kind { Tag(u8) }
      pub enum Other { Private }
      pub mod api {
        pub type Tag = u8;
        pub struct Private { n: u8 }
        pub use crate::Kind::*;
        use crate::Other::*;
      }
      pub mod forward { pub use crate::api::Tag as Label; }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(id:string)=>idx.resolveImportAt(file,source.indexOf(id));
    for (const name of ["T;","Local"]) expect(at(name)).toMatchObject({
      name:"Tag",kind:"type",valueBinding:{kind:"enum",name:"Kind",variant:"Tag"}
    });
    for (const name of ["TypeOnly","Private"]) {
      expect(at(name)).toBeDefined();
      expect(at(name)?.valueBinding).toBeUndefined();
    }
    const rows=idx.audit().records.filter(r=>r.file==="demo/src/lib.rs" && r.namespace==="value");
    expect(rows.map(r=>r.path)).toEqual(["renamed::api::Tag","renamed::forward::Label"]);
    const query=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    expect(query("Local =")?.kind).toBe("type");
    for (const call of ["Local(1)","T(1)"]) expect(query(call)?.variant).toBe("Tag");
    for (const call of ["TypeOnly(1)","BlockType(1)"]) expect(query(call)).toBeUndefined();
  });
});

test("rustc_public imports ThreadLocalIndex as both a constant and a braced struct",()=>{
  const base=join(process.cwd(),"compiler/rustc_public/src");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex("compiler","output",hostCfg(arch));
    for (const file of ["compiler_interface.rs","crate_def.rs","abi.rs","ty/tys.rs","mir/alloc.rs","mir/mono.rs"]) {
      const path=join(base,file),rs=readFileSync(path,"utf8");
      const at=rs.indexOf("ThreadLocalIndex");
      const provider={name:"ThreadLocalIndex",file:join(base,"lib.rs")};
      expect(index.resolveImportAt(path,at)).toMatchObject({...provider,kind:"const",typeBinding:{...provider,kind:"struct"}});
      const use=rs.indexOf("ThreadLocalIndex",at+1);
      expect(index.resolvePathAt(path,use)).toMatchObject({...provider,kind:file==="compiler_interface.rs" ? "const" : "struct"});
    }
  }
});

test("type, value and macro declarations survive renaming in either declaration order",async()=>{
  for (const reverse of [false,true]) {
    const pair=["pub struct Tag { n: u8 }","pub const Tag: Tag = Tag { n: 1 };"];
    const source=`use renamed::api::Marker as M;
      use renamed::Tag::{self as TypeOnly};
      use renamed::{Hidden, Visible};
      fn f() { let m: M = M; M!(); }
      fn block() { use renamed as dep; use dep::Hidden as Local; }
      mod glob { use renamed::*; use self::Hidden as Other; }`;
    await fixture({
      "library/Cargo.toml":library,"library/src/lib.rs":`
        ${reverse ? pair[1] : pair[0]} pub macro Tag() {} ${reverse ? pair[0] : pair[1]}
        pub mod api { pub use crate::Tag as Marker; }
        pub type Hidden = u8; const Hidden: u8 = 3;
        pub fn Visible() {} type Visible = u8;`,
      "demo/Cargo.toml":client,"demo/src/lib.rs":source
    },async(root,out)=>{
      const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
      const at=(s:string)=>idx.resolveImportAt(file,source.indexOf(s));
      expect(at("Marker")).toMatchObject({kind:"const",typeBinding:{kind:"struct"},macro:{kind:"macro"}});
      expect(at("TypeOnly")?.kind).toBe("struct");
      expect(at("Hidden")?.kind).toBe("type");
      expect(at("Local")?.kind).toBe("type");
      expect(at("Other")?.kind).toBe("type");
      expect(at("Visible")?.kind).toBe("fn");
      expect(at("Visible")?.typeBinding).toBeUndefined();
      for (const [site,kind] of [["M =","struct"],["M; M","const"],["M!","macro"]])
        expect(idx.resolvePathAt(file,source.indexOf(site))?.kind).toBe(kind);
    });
  }
});

test("macro-generated lookahead functions retain their namesake enum and struct",async()=>{
  const source=`use renamed::{Lit, LitStr};
    struct Field { value: LitStr }
    fn parse() { peek(LitStr); peek(Lit); let x = Lit::Str; }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":`
      pub struct LitStr { repr: u8 }
      pub enum Lit { Str }
      macro_rules! lookahead { ($ty:ident) => { pub fn $ty() -> $ty { loop {} } } }
      lookahead!(Lit);
      lookahead!(LitStr);`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const [name,kind] of [["Lit","enum"],["LitStr","struct"]]) {
      expect(idx.resolveImportAt(file,source.indexOf(name))).toMatchObject({kind:"fn",typeBinding:{kind}});
      expect(idx.resolvePathAt(file,source.indexOf(name+")"))?.kind).toBe("fn");
    }
    expect(idx.resolvePathAt(file,source.indexOf("LitStr }"))?.kind).toBe("struct");
    expect(idx.resolvePathAt(file,source.indexOf("Lit::"))?.variant).toBe("Str");
  });
});

test("separate imports may share an alias across disjoint namespaces in either order",async()=>{
  for (const reverse of [false,true]) {
    const pair=["use renamed::call as p;","use renamed::tools as p;"];
    const aliases=(reverse ? pair.reverse() : pair).join("\n");
    const source=`${aliases}
    fn run() { p(); let _ = p::Kind::First; }
    mod nested { fn other() { ${aliases} p(); let _ = p::Kind::First; } }`;
    await fixture({
      "library/Cargo.toml":library,"library/src/lib.rs":"pub fn call() {} pub mod tools;",
      "library/src/tools.rs":"pub enum Kind { First }",
      "demo/Cargo.toml":client,"demo/src/lib.rs":source
    },async(root,out)=>{
      const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
      for (const site of source.matchAll(/p\(\)|p::Kind::First/g)) {
        expect(idx.resolvePathAt(file,site.index)).toMatchObject(site[0]==="p()" ?
          {kind:"fn",name:"call"} : {kind:"enum",variant:"First"});
      }
    });
  }
});

test("explicit imports still conflict within a namespace including tuple constructors",async()=>{
  for (const other of ["other","Tuple","Unit"]) {
    const aliases=`use renamed::call as p; use renamed::${other} as p;`;
    const source=`${aliases} fn run() { p(); }
      mod nested { fn run() { ${aliases} p(); } }`;
    await fixture({
      "library/Cargo.toml":library,
      "library/src/lib.rs":"pub fn call() {} pub fn other() {} pub struct Tuple(pub u8); pub struct Unit;",
      "demo/Cargo.toml":client,"demo/src/lib.rs":source
    },async(root,out)=>{
      const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
      for (const site of source.matchAll(/p\(\)/g)) {
        expect(()=>idx.resolvePathAt(file,site.index)).toThrow("重複名稱 p");
      }
    });
  }
});

test("private modules behind public function reexports are absent only from the optional type lookup",async()=>{
  const source="use renamed::iter::once; use renamed::iter::once::Secret;";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod iter {
      mod sources {
        mod once { pub fn once() {} pub struct Secret; }
        pub use self::once::once;
      }
      pub use self::sources::once;
    }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const once=idx.resolveImportAt(file,source.indexOf("once;"));
    expect(once?.kind).toBe("fn");
    expect(once?.typeBinding).toBeUndefined();
    expect(()=>idx.resolveImportAt(file,source.indexOf("Secret"))).toThrow("項目不可見");
    expect(idx.audit().records.filter(r=>r.file==="demo/src/lib.rs").map(r=>r.status))
      .toEqual(["resolved","resolution-error"]);
  });
});

test("compiler find_anon_type imports the module and calls its reexported function",()=>{
  const root=join(process.cwd(),"compiler");
  const dir=join(root,"rustc_trait_selection/src/error_reporting/infer");
  const file=join(dir,"region.rs"),source=readFileSync(file,"utf8");
  const provider=join(dir,"nice_region_error/find_anon_type.rs");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    expect(idx.resolveImportAt(file,source.indexOf("find_anon_type;"))).toMatchObject({
      kind:"fn",file:provider,typeBinding:{kind:"mod",file:provider}
    });
    expect(idx.resolvePathAt(file,source.indexOf("find_anon_type("))).toMatchObject({kind:"fn",file:provider});
  }
});

test("shared registry reexports retain each consumer's transitive lockfile version",async()=>{
  const pkg=(name:string,version="1.0.0")=>`[package]\nname="${name}"\nversion="${version}"\nedition="2024"`;
  const lock=(name:string,version:string)=>`[[package]]
name="${name}"
version="1.0.0"
dependencies=["wrapper"]
[[package]]
name="wrapper"
version="1.0.0"
dependencies=["leaf"]
[[package]]
name="leaf"
version="${version}"`;
  const source="use wrapper::Ident;";
  await fixture({
    "foo/Cargo.toml":pkg("foo")+'\n[dependencies]\nwrapper={version="1",features=["custom"]}',
    "bar/Cargo.toml":pkg("bar")+'\n[dependencies]\nwrapper="1"',
    "foo/src/lib.rs":source,"bar/src/lib.rs":source,
    "../wrapper/Cargo.toml":pkg("wrapper")+'\n[dependencies]\nleaf="1"\n[features]\ncustom=[]',
    "../wrapper/src/lib.rs":'pub use leaf::Ident; pub fn Ident() {} #[cfg(feature="custom")] pub const CUSTOM:u8=1;',
    "../a/Cargo.toml":pkg("leaf","1.1.0"),"../a/src/lib.rs":"pub struct Ident { x: u8 }",
    "../b/Cargo.toml":pkg("leaf","1.2.0"),"../b/src/lib.rs":"pub struct Ident { x: u8 }",
    "foo/Cargo.lock":lock("foo","1.1.0"),"bar/Cargo.lock":lock("bar","1.2.0")
  },async(src,out)=>{
    for (const order of [["foo","bar"],["bar","foo"]]) {
      const pins=lockedDependencies(order.map(n=>join(src,n,"Cargo.lock")));
      const m=moduleIndex(src,out,undefined,undefined,undefined,["wrapper","a","b"].map(n=>join(src,"..",n)),pins);
      const records=m.audit().records;
      expect(m.resolvePath(join(src,"foo/src/lib.rs"),["wrapper","CUSTOM"])?.kind).toBe("const");
      expect(m.resolvePath(join(src,"bar/src/lib.rs"),["wrapper","CUSTOM"])).toBeUndefined();
      for (const [name,version] of [["foo","1.1.0"],["bar","1.2.0"]]) {
        expect(records.find(r=>r.file===name+"/src/lib.rs" && r.namespace==="type"))
          .toMatchObject({status:"dependency",detail:"leaf-"+version+"/src/lib.rs"});
      }
      const partial=moduleIndex(src,out,undefined,undefined,undefined,["wrapper","a"].map(n=>join(src,"..",n)),pins);
      const missing=partial.audit().records.find(r=>r.file==="bar/src/lib.rs" && r.namespace==="type");
      expect(missing).toMatchObject({status:"external",detail:"leaf::Ident"});
    }
  });
});

test("type annotations select an imported struct alongside a function even through block aliases",async()=>{
  const source=`use renamed::Ident;
    type Alias = Ident;
    struct Nested { nested: Option<Ident>, other: Result<Option<u8>, &'static Ident> }
    struct Holder { field: Ident }
    fn show<'a>(x: &'a mut Ident) -> Ident {
      let _ = Holder { field: Ident() };
      let _: Ident = Ident();
      Ident()
    }
    fn local() { use renamed::Ident as Id; let _: &Id = &Id(); }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod leaf { pub struct Ident { pub x: u8 } } pub use leaf::Ident; pub fn Ident() -> Ident { Ident { x: 0 } }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const part of ["= Ident;","Option<Ident>","'static Ident>","field: Ident }","mut Ident)","-> Ident","_: Ident","&Id ="]) {
      const at=source.indexOf(part)+part.indexOf("Id");
      expect(index.resolvePathAt(file,at)?.kind).toBe("struct");
    }
    for (const call of source.matchAll(/\bId(?:ent)?\(\)/g))
      expect(index.resolvePathAt(file,call.index)?.kind).toBe("fn");
  });
});

test("generic arguments and casts select types while lookahead and const expressions keep values",async()=>{
  const source=`use renamed::Token;
    fn f() {
      use renamed::Token as Local;
      input.peek(Token);
      input.parse::<Token>();
      let _ = Parser::<Option<Local>, &renamed::Token>::new();
      let _ = read::<(u8, Token), Vec<Local>>();
      let _ = ptr as *const Token;
      let _ = parse!(input as Local);
      let _ = size::<{ Token() }>();
      let _ = size::<[Local; Token()]>();
      let _ = n < Token();
      input.peek(Local);
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub struct Token { n: u8 } pub const fn Token() -> usize { 1 }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const sites=[...source.matchAll(/\b(?:renamed::)?(?:Token|Local)\b/g)].filter(s=>s.index>source.indexOf("input.peek"));
    expect(sites.map(s=>idx.resolvePathAt(file,s.index)?.kind)).toEqual([
      "fn","struct","struct","struct","struct","struct","struct","struct","fn","struct","fn","fn","fn"
    ]);
    expect(idx.resolveImportAt(file,source.indexOf("Local;"))).toMatchObject({local:"Local",kind:"fn",typeBinding:{kind:"struct"}});
  });
});

test("rustc_transmute imports inside mod r#ref resolve at both the declaration and use",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_transmute/src/maybe_transmutable/tests.rs");
  const rs=readFileSync(file,"utf8"),start=rs.indexOf("mod r#ref"),leaf=rs.indexOf("Reference;",start);
  expect(start).toBeGreaterThan(0);
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch).add("test"));
    const provider={name:"Reference",kind:"struct",file:join(root,"rustc_transmute/src/layout/mod.rs")};
    expect(idx.resolveImportAt(file,leaf)).toMatchObject(provider);
    expect(idx.resolvePathAt(file,rs.indexOf("Reference {",leaf))).toMatchObject(provider);
    expect(idx.resolveImportAt(file,rs.indexOf("*;",start))).toMatchObject({glob:true,file,inline:[]});
  }
});

test("raw names preserve their source spelling while lookup compares identifier names",async()=>{
  const source=`use renamed::r#mod::{self as r#use, r#type as r#match, 選項};
    use renamed::r#mod::選項::r#fn as 項目;
    use renamed::r#mod::r#read as r#讀;
    fn f() {
      let text = r#"r#use::r#type()"#;
      r#match();
      r#use::r#type();
      r#讀();
      let _ = 選項::r#fn;
      let _ = 項目;
      let 讀 = 3;
      let _ = r#讀;
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod r#mod;",
    "library/src/mod.rs":"pub fn r#type() {} pub fn read() {} pub enum 選項 { r#fn }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(s:string)=>idx.resolvePathAt(file,source.lastIndexOf(s));
    expect(idx.resolveImportAt(file,source.indexOf("r#match"))).toMatchObject({
      name:"type",path:["renamed","mod","type"],local:"match",file:join(root,"library/src/mod.rs")
    });
    for (const s of ["r#match()","r#use::r#type()"]) expect(at(s)).toMatchObject({name:"type",kind:"fn"});
    for (const s of ["選項::r#fn;","項目;"]) expect(at(s)).toMatchObject({name:"選項",variant:"fn"});
    expect(at("r#讀()")).toMatchObject({name:"read"});
    expect(at("r#讀;")).toBeUndefined();
    expect(idx.resolvePathAt(file,source.indexOf("r#use::r#type"))).toBeUndefined();
    expect(idx.resolvePath(file,["r#use","r#read"])).toMatchObject({name:"read"});
    expect(idx.audit().records.every(r=>r.status==="resolved")).toBeTrue();
  });
  for (const word of ["self","Self","super","crate","_"])
    expect(()=>readDirective(rustTokens("use r#"+word+" as alias;"),0,{uses:[],modules:[]})).toThrow("原始識別字");
});

test("looking up an imported macro first never consumes its pending use expansion",async()=>{
  const source=`use renamed::export_item as expose;
    expose!();
    fn run() { call(); }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub fn original() {}
      #[macro_export] macro_rules! export_item { () => { use $crate::original as call; } }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    for (const first of ["expose!","call()","audit"]) {
      const idx=moduleIndex(root,out);
      const at=(name:string)=>idx.resolvePathAt(file,source.indexOf(name));
      if (first==="audit") idx.audit();
      else expect(at(first)).toBeDefined();
      expect(at("expose!")).toMatchObject({name:"export_item",kind:"macro"});
      expect(at("call()")).toMatchObject({name:"original",kind:"fn"});
      const records=idx.audit().records.filter(r=>r.file==="demo/src/lib.rs");
      expect(records.map(r=>r.status)).toEqual(["resolved","resolved"]);
      expect(idx.audit().records.filter(r=>r.file==="demo/src/lib.rs")).toEqual(records);
    }
  });
});

test("raw trait and macro names resolve through aliases and generated use items",async()=>{
  const source=`use renamed::r#trait as r#impl;
    use renamed::r#macro as r#match;
    r#match!(renamed::r#async, r#loop);
    fn f<T: r#impl<r#type = u8>>() {
      <T as r#impl>::r#fn();
      r#loop();
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub trait r#trait { type r#type; fn r#fn(); }
      pub fn r#async() {}
      #[macro_export] macro_rules! r#macro { ($path:path, $alias:ident) => { use $path as $alias; } }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(name:string)=>idx.resolvePathAt(file,source.indexOf(name));
    expect(at("r#match!")).toMatchObject({name:"macro",kind:"macro"});
    expect(at("r#loop()")).toMatchObject({name:"async",kind:"fn"});
    expect(at("r#type =")).toMatchObject({name:"type",traitDeclaration:"trait"});
    expect(at("<T as")).toMatchObject({name:"fn",traitDeclaration:"trait"});
  });
});

test("bare generic arguments prefer types and fall back to imported or block constants",async()=>{
  const source=`use renamed::_api::*;
    fn f() {
      use renamed::_api::_N as _Count;
      load::<_N>();
      load::<u8, _Count>();
      load::<Both>();
      load::<_Local>();
      const _Local: usize = 2;
      { use renamed::_api::_N as _Local; load::<_Local>(); }
      let _ = renamed::_api::_N;
      let _ = _Count;
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod _api { pub const _N: usize = 4; pub type Both = u8; pub const Both: usize = 2; }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),provider=join(root,"library/src/lib.rs");
    for (const site of ["_N>","_Count>","renamed::_api::_N;","_Count;\n    }"]) {
      expect(idx.resolvePathAt(file,source.indexOf(site))).toMatchObject({kind:"const",name:"_N",file:provider});
    }
    expect(idx.resolvePathAt(file,source.indexOf("Both>"))?.kind).toBe("type");
    expect(idx.resolvePathAt(file,source.indexOf("_Local>"))).toMatchObject({kind:"const",name:"_Local",file});
    expect(idx.resolvePathAt(file,source.lastIndexOf("_Local>"))).toMatchObject({kind:"const",name:"_N",file:provider});
    expect(idx.resolvePathAt(file,source.indexOf("_ ="))).toBeUndefined();
  });
});

test("compiler chunk size constants follow the active target and lexical block",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const flags=hostCfg(arch),idx=moduleIndex(root,"output",flags);
    const bit=join(root,"rustc_index/src/bit_set.rs"),span=join(root,"rustc_span/src/analyze_source_file.rs");
    for (const [file,name] of [[bit,"SUBCHUNK_LEN"],[span,"CHUNK_SIZE"]]) {
      const rs=readFileSync(file,"utf8"),sites=[...rs.matchAll(new RegExp("::<"+name+">","g"))];
      expect(sites).toHaveLength(2);
      for (const [i,site] of sites.entries()) {
        const result=idx.resolvePathAt(file,site.index+3);
        if (file===bit || arch==="x64" && i===0) expect(result).toMatchObject({file,name,kind:"const"});
        else expect(result).toBeUndefined();
      }
    }
    const example=readFileSync(join(root,"rustc_codegen_cranelift/example/std_example.rs"),"utf8");
    for (const name of ["_SIDD_CMP_EQUAL_ORDERED","_MM_FROUND_CUR_DIRECTION"]) {
      const context=pathContext(example,example.indexOf(name),flags);
      if (arch==="x64") expect(context).toMatchObject({path:[name],constArgument:true});
      else expect(context).toBeUndefined();
    }
  }
});

test("rustc_macros selects the syn literal type for parsing and the function for lookahead",()=>{
  for (const arch of ["arm64","x64"]) {
    const flags=hostCfg(arch);
    for (const name of ["diagnostic_builder","utils","msg_macro"]) {
      const file=join(process.cwd(),"compiler/rustc_macros/src/diagnostics",name+".rs");
      const source=readFileSync(file,"utf8");
      const sites=[...source.matchAll(/\bLitStr\b/g)].slice(1);
      expect(sites.length).toBeGreaterThan(0);
      for (const site of sites) {
        const peek=source.slice(0,site.index).endsWith(".peek(");
        expect(pathContext(source,site.index,flags)).toMatchObject({path:["LitStr"],typePosition:!peek});
      }
    }
  }
});

test("qualified type paths in variants, callbacks, arrays and tuples select types without capturing expressions",async()=>{
  const source=`enum Entry {
      Pair(u8, renamed::Ident),
      Record { field: renamed::Ident },
    }
    struct Wrapped(renamed::Ident);
    type Visitor = fn(u8, &mut Vec<renamed::Ident>);
    type Map = Result<(u8, bool), (&'static renamed::Ident, bool)>;
    fn read(xs: &[renamed::Ident], ys: [renamed::Ident; 1]) {
      let _: (u8, renamed::Ident) = (1, renamed::Ident());
      let _: Result<(), (renamed::Ident, u8)> = Err((renamed::Ident(), 1));
      let _ = [renamed::Ident(); 1];
      let _ = Entry::Record { field: renamed::Ident() };
      let _ = Entry::Pair(1, renamed::Ident());
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"mod leaf { pub struct Ident { pub x: u8 } } pub use leaf::Ident; pub fn Ident() -> Ident { Ident { x: 0 } }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const index=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const kinds=[...source.matchAll(/renamed::Ident/g)].map(site=>index.resolvePathAt(file,site.index)?.kind);
    expect(kinds).toEqual(["struct","struct","struct","struct","struct","struct","struct",
      "struct","fn","struct","fn","fn","fn","fn"]);
  });
});

test("compiler qualified syn::Ident sites in type IR and diagnostic macros are type positions",()=>{
  const paths=[
    "rustc_type_ir_macros/src/lib.rs",
    ...["message","subdiagnostic","utils"].map(name=>"rustc_macros/src/diagnostics/"+name+".rs")
  ];
  for (const arch of ["arm64","x64"]) {
    const flags=hostCfg(arch);
    for (const path of paths) {
      const source=readFileSync(join(process.cwd(),"compiler",path),"utf8");
      const sites=[...source.matchAll(/\bsyn::Ident\b/g)];
      expect(sites.length).toBeGreaterThan(0);
      for (const site of sites)
        expect(pathContext(source,site.index,flags)).toMatchObject({path:["syn","Ident"],typePosition:true});
    }
  }
});

test("glob imports keep disjoint function and module names through reexports and local scopes",async()=>{
  for (const reverse of [false,true]) {
    const globs=["use renamed::values::*;","use renamed::types::*;"];
    const imports=(reverse ? globs.reverse() : globs).join("\n");
    const source=`mod facade { ${imports.replaceAll("use ","pub use ")} }
      use facade::parse as p;
      fn read() { p(); let _ = p::Kind::First; }
      mod nested { fn read() { ${imports} parse(); let _ = parse::Kind::First; } }`;
    await fixture({
      "library/Cargo.toml":library,
      "library/src/lib.rs":`pub mod values { pub fn parse() {} }
        pub mod types { pub mod parse { pub enum Kind { First } } }`,
      "demo/Cargo.toml":client,"demo/src/lib.rs":source
    },async(root,out)=>{
      const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
      expect(idx.resolveImportAt(file,source.indexOf("p;"))).toMatchObject({
        kind:"fn",inline:["values"],typeBinding:{kind:"mod",inline:["types","parse"]}
      });
      for (const site of source.matchAll(/\b(?:parse|p)(\(\)|::Kind::First)/g)) {
        expect(idx.resolvePathAt(file,site.index)).toMatchObject(site[1]==="()" ?
          {kind:"fn",inline:["values"]} : {kind:"enum",variant:"First",inline:["types","parse"]});
      }
    });
  }
});

test("ambiguous glob functions do not block a unique module prefix in either scope",async()=>{
  const imports="use renamed::left::*; use renamed::right::*; use renamed::types::*;";
  const source=`${imports}
    fn read() { parse(); let _ = parse::Kind::First; }
    mod nested { fn other() { ${imports} parse(); let _ = parse::Kind::First; } }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod left { pub fn parse() {} }
      pub mod right { pub fn parse() {} }
      pub mod types { pub mod parse { pub enum Kind { First } } }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const site of source.matchAll(/parse\(\)|parse::Kind::First/g)) {
      if (site[0]==="parse()") expect(()=>idx.resolvePathAt(file,site.index)).toThrow("萬用匯入名稱衝突 parse");
      else expect(idx.resolvePathAt(file,site.index)).toMatchObject({kind:"enum",variant:"First"});
    }
  });
});

test("ambiguous glob modules do not block a unique function in either scope",async()=>{
  const imports="use renamed::left::*; use renamed::right::*; use renamed::values::*;";
  const source=`${imports}
    fn read() { parse(); let _ = parse::VALUE; }
    mod nested { fn other() { ${imports} parse(); let _ = parse::VALUE; } }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub mod left { pub mod parse { pub const VALUE:u8=1; } }
      pub mod right { pub mod parse { pub const VALUE:u8=2; } }
      pub mod values { pub fn parse() {} }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const site of source.matchAll(/parse\(\)|parse::VALUE/g)) {
      if (site[0]==="parse()") expect(idx.resolvePathAt(file,site.index)).toMatchObject({kind:"fn",inline:["values"]});
      else expect(()=>idx.resolvePathAt(file,site.index)).toThrow("萬用匯入名稱衝突 parse");
    }
  });
});

test("named macro imports traverse a module even when a function shares its spelling",async()=>{
  const source=`use renamed::facade::parser::make as direct;
    use renamed::facade::build;
    fn run() { direct!(); build!(); renamed::facade::parser::make!(); }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub fn parse() {} pub mod parse { pub macro make() { 1 } }
      pub mod facade {
        pub use crate::parse as parser;
        pub use parser::make as build;
      }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const call of ["direct!","build!","renamed::facade::parser::make!"]) {
      expect(idx.resolvePathAt(file,source.indexOf(call))).toMatchObject({kind:"macro",name:"make",inline:["parse"]});
    }
  });
});

test("compiler thread pool and borrow checker resolve calls and prefixes of dual imports",()=>{
  const root=join(process.cwd(),"compiler");
  const cases=[
    ["rustc_thread_pool/src/thread_pool/mod.rs","join(oper_a, oper_b)","join","fn"],
    ["rustc_thread_pool/src/thread_pool/mod.rs","scope(op)","scope","fn"],
    ["rustc_thread_pool/src/thread_pool/mod.rs","spawn::spawn_in(","spawn_in","fn"],
    ["rustc_borrowck/src/path_utils.rs","places_conflict::borrow_conflicts_with_place(","borrow_conflicts_with_place","fn"],
    ["rustc_mir_dataflow/src/impls/precise_liveness.rs","borrowed_locals(body)","borrowed_locals","fn"]
  ];
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,text,name,kind] of cases) {
      const file=join(root,path),offset=readFileSync(file,"utf8").indexOf(text);
      expect(idx.resolvePathAt(file,offset)).toMatchObject({name,kind});
    }
  }
});

test("independent matcher repetitions zip imported names with aliases and scalar visibility",()=>{
  const rules=importRules(rustTokens(`($v:vis mod $m:ident ($($n:ident)*) ($($a:ident)*)) => {
    $($v use crate::$m::$n as $a;)*
  }`));
  expect(expandImports(rules,rustTokens("mod lib (A B) (X Y)"))).toEqual(rustTokens("use crate::lib::A as X; use crate::lib::B as Y;"));
  expect(expandImports(rules,rustTokens("pub mod lib (A) (X)"))).toEqual(rustTokens("pub use crate::lib::A as X;"));
  expect(expandImports(rules,rustTokens("mod lib () ()"))).toEqual([]);
  for (const input of ["mod lib (A B) (X)","mod lib (A) (X Y)","mod lib () (X)"])
    expect(()=>expandImports(rules,rustTokens(input))).toThrow("巨集重複次數不一致");
});

test("nested repeated name and alias lists emit each use in its original group",async()=>{
  const source=`macro_rules! aliases {
      ($( $module:ident ($($name:ident)*) ($($alias:ident)*) );*) => {
        $($(use renamed::$module::$name as $alias;)*)*
      }
    }
    aliases!(left (First Second) (A B); right (Third) (C));
    fn read(_: A, _: B, _: C) {}`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod left { pub struct First; pub struct Second; } pub mod right { pub struct Third; }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const [alias,module,name] of [["A","left","First"],["B","left","Second"],["C","right","Third"]]) {
      expect(idx.resolvePathAt(file,source.lastIndexOf(alias))).toMatchObject({kind:"struct",inline:[module],name});
    }
    expect(idx.audit().records.filter(r=>r.file==="demo/src/lib.rs").map(r=>r.path))
      .toEqual(["renamed::left::First","renamed::left::Second","renamed::right::Third"]);
  });
});

test("optional groups beginning with a colon are not matcher variables",()=>{
  const rules=importRules(rustTokens(`($( $module:ident $(: $name:ident $(as $alias:ident)?)?; )*) => {
    $(use crate::$module $(::$name $(as $alias)?)?;)*
  }`));
  expect(expandImports(rules,rustTokens("one; two: Item; three: Other as Alias;")))
    .toEqual(rustTokens("use crate::one; use crate::two::Item; use crate::three::Other as Alias;"));
});

test("positioned imports yield to let bindings only after initialization and inside their scope",async()=>{
  const source=`use renamed::parse;
    fn read() {
      parse();
      {
        let mut parse = { let _ = parse(); parse() };
        consume(parse);
        parse::helper();
        parse!();
        { use renamed::other as parse; parse(); }
        consume(parse);
      }
      parse();
    }
    fn param(parse: usize) { consume(parse); parse::helper(); }
    fn tuple() {
      let (parse, _) = (parse(), 0);
      consume(parse);
      fn inner() { parse(); }
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub fn parse() {} pub fn other() {}
      pub mod parse { pub fn helper() {} }
      #[macro_export] macro_rules! parse { () => {} }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(offset:number)=>idx.resolvePathAt(file,offset);
    for (const site of source.matchAll(/parse\(\)/g)) {
      const alternate=source.slice(0,site.index).endsWith("as parse; ");
      expect(at(site.index)).toMatchObject({kind:"fn",name:alternate ? "other" : "parse"});
    }
    for (const site of source.matchAll(/parse::helper/g)) expect(at(site.index)?.name).toBe("helper");
    expect(at(source.indexOf("parse!"))?.kind).toBe("macro");
    for (const site of source.matchAll(/consume\(parse\)/g)) expect(at(site.index+8)).toBeUndefined();
    for (const site of ["parse =","parse: usize","parse, _"]) expect(at(source.indexOf(site))).toBeUndefined();
  });
});

test("compiler same-named locals preserve initializer calls and module prefixes",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,call,local] of [
      ["rustc_mir_dataflow/src/pretty.rs","borrowed_locals(body)","borrowed_locals, &debuginfo_locals"],
      ["rustc_mir_dataflow/src/pretty.rs","debuginfo_locals(body)","debuginfo_locals)"],
      ["rustc_mir_dataflow/src/impls/precise_liveness.rs","borrowed_locals(body)","borrowed_locals.clone()"],
      ["rustc_borrowck/src/polonius/legacy/loan_kills.rs","places_conflict::places_conflict(","places_conflict {"]
    ]) {
      const file=join(root,path),text=readFileSync(file,"utf8");
      const offset=text.indexOf(call),later=text.indexOf(local,offset+call.length);
      expect(later).toBeGreaterThan(offset);
      expect(index.resolvePathAt(file,offset)?.kind).toBe("fn");
      expect(index.resolvePathAt(file,later)).toBeUndefined();
    }
  }
});

test("let-else bindings leave the initializer, else branch and unrelated pattern fields visible",async()=>{
  const source=`use renamed::{parse, key, LIMIT};
    fn read() {
      let Some(Record { key: ref mut parse }) = parse() else { parse(); return };
      consume(parse);
      key();
      let LIMIT = 3 else { return };
      let _ = LIMIT;
    }
    fn off() { #[cfg(disabled)] let parse = 0; parse(); }
    fn typed<T>(parse: impl FnOnce(T)) { consume(parse); }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub fn parse() {} pub fn key() {} pub const LIMIT: usize = 3;",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const site of source.matchAll(/parse\(\)|key\(\)/g))
      expect(idx.resolvePathAt(file,site.index)?.kind).toBe("fn");
    for (const site of source.matchAll(/consume\(parse\)/g))
      expect(idx.resolvePathAt(file,site.index+8)).toBeUndefined();
    for (const site of source.matchAll(/LIMIT/g)) {
      if (site.index>source.indexOf("fn read")) expect(idx.resolvePathAt(file,site.index)?.kind).toBe("const");
    }
  });
});

test("conditional bindings shadow imports in later chain operands and the success block only",async()=>{
  const source=`use renamed::parse;
    fn read() {
      if let Some(parse) = parse() && check(parse) && let Ok(x) = try_it(parse) {
        consume(parse);
        { use renamed::other as parse; parse(); }
      } else { parse(); }
      while let Some(parse) = parse() && check(parse) { consume(parse); }
      for (parse, _) in parse() { consume(parse); }
      let _ = if let Some(parse) = parse() && check(parse) {
        consume(parse)
      } else if let Some(parse) = parse() { consume(parse) } else { parse() };
      if let Some(_) = check(parse()) { parse(); }
      parse();
    }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub fn parse() {} pub fn other() {}",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const site of source.matchAll(/parse\(\)/g)) {
      const inner=source.slice(0,site.index).endsWith("as parse; ");
      expect(idx.resolvePathAt(file,site.index)?.name).toBe(inner ? "other" : "parse");
    }
    for (const site of source.matchAll(/\bparse(?=\)|, _)/g))
      expect(idx.resolvePathAt(file,site.index)).toBeUndefined();
  });
});

test("driver ice_path let chain keeps the function call and uses the binding in open",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_driver_impl/src/lib.rs");
  const source=readFileSync(file,"utf8"),start=source.indexOf("if let Some(ice_path) = ice_path()");
  expect(start).toBeGreaterThan(0);
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    const at=(text:string)=>{
      const pos=source.indexOf(text,start);
      expect(pos).toBeGreaterThan(start);
      return idx.resolvePathAt(file,pos);
    };
    expect(at("ice_path) =")).toBeUndefined();
    expect(at("ice_path()")).toMatchObject({kind:"fn",name:"ice_path",file});
    expect(at("ice_path)\n")).toBeUndefined();
  }
});

test("closure patterns hide imported values only within the selected argument and body",async()=>{
  const source=`use renamed::parse;
    fn read() {
      send(|parse| consume(parse), parse());
      send(parse(), |(ref parse, _)| { consume(parse); parse::helper(); });
      let _ = move |x: Result<u8, u8>, mut parse: usize| -> usize {
        { use renamed::other as parse; parse(); }
        consume(parse)
      };
      let _ = || parse();
      let _ = |other| other | parse() | other;
      let _ = |parse| move |a, b| consume(parse);
      let _ = Callbacks { callback: |parse| consume(parse), fallback: parse() };
      send(&|parse| consume(parse), parse());
      parse();
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub fn parse() {} pub mod parse { pub fn helper() {} } pub fn other() {}",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const site of source.matchAll(/parse\(\)/g)) {
      const inner=source.slice(0,site.index).endsWith("as parse; ");
      expect(idx.resolvePathAt(file,site.index)?.name).toBe(inner ? "other" : "parse");
    }
    expect(idx.resolvePathAt(file,source.indexOf("parse::helper"))?.name).toBe("helper");
    for (const site of source.matchAll(/consume\(parse\)/g)) expect(idx.resolvePathAt(file,site.index+8)).toBeUndefined();
    for (const site of ["parse|", "parse, _", "parse: usize"]) expect(idx.resolvePathAt(file,source.indexOf(site))).toBeUndefined();
  });
});

test("compiler closure parameters named ty hide the imported module inside expressions and blocks",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,opening,body] of [
      ["rustc_hir_typeck/src/pat.rs","|ty| {","ty);"],
      ["rustc_mir_build/src/thir/constant.rs","|ty| ty.kind()","ty.kind()"]
    ]) {
      const file=join(root,path),source=readFileSync(file,"utf8");
      const start=source.indexOf(opening),read=source.indexOf(body,start+4);
      expect(start).toBeGreaterThan(0);
      expect(read).toBeGreaterThan(start);
      expect(idx.resolvePath(file,["ty"])?.kind).toBe("mod");
      expect(idx.resolvePathAt(file,start+1)).toBeUndefined();
      expect(idx.resolvePathAt(file,read)).toBeUndefined();
    }
  }
});

test("match bindings shadow imports in guards and arm bodies without leaking to sibling arms",async()=>{
  const source=`use renamed::parse;
    fn read(x: Input) {
      match parse() {
        Some(parse) if check(parse) => consume(parse),
        None => parse(),
        A(ref parse) | B(ref parse) => {
          consume(parse);
          { use renamed::other as parse; parse(); }
          parse::helper();
        }
        Record { key: parse } => consume(parse),
        Record { parse: other } => parse(),
        C(parse) => if check(parse) { consume(parse) } else { consume(parse) }
        D => parse(),
        E(parse) => match x { _ => consume(parse) }
        F => parse(),
        G if let Some(parse) = parse() && check(parse) => consume(parse),
        H => parse(),
        _ => { parse(); }
      }
      parse();
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub fn parse() {} pub mod parse { pub fn helper() {} } pub fn other() {}",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(pos:number)=>idx.resolvePathAt(file,pos);
    for (const site of source.matchAll(/parse\(\)/g)) {
      const inner=source.slice(0,site.index).endsWith("as parse; ");
      expect(at(site.index)?.name).toBe(inner ? "other" : "parse");
    }
    expect(at(source.indexOf("parse::helper"))?.name).toBe("helper");
    for (const site of source.matchAll(/\bparse(?=\)| \})/g)) expect(at(site.index)).toBeUndefined();
  });
});

test("compiler match arm ty bindings hide modules in guarded, unbraced and block arms",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,pattern,body] of [
      ["rustc_mir_build/src/thir/cx/place.rs","Some(ty) => tcx.mk_args","ty.into()"],
      ["rustc_mir_build/src/thir/cx/place.rs","Some(ty) => {","ty,"],
      ["rustc_trait_selection/src/error_reporting/infer/mod.rs","Some(ty) if expected","ty =>"]
    ]) {
      const file=join(root,path),source=readFileSync(file,"utf8");
      const start=source.indexOf(pattern),read=source.indexOf(body,start+8);
      expect(start).toBeGreaterThan(0);
      expect(read).toBeGreaterThan(start);
      expect(idx.resolvePath(file,["ty"])?.kind).toBe("mod");
      expect(idx.resolvePathAt(file,start+5)).toBeUndefined();
      expect(idx.resolvePathAt(file,read)).toBeUndefined();
    }
  }
});

test("member access and field labels do not resolve as same-named imports",async()=>{
  const source=`use renamed::{parse, end, Record};
    struct Holder { pub parse: usize }
    fn read(obj: Holder) {
      obj.parse();
      let _ = obj.parse;
      let _ = Record { parse: parse() };
      let Record { parse: other } = make();
      let _ = Record { parse };
      let _ = 0..end;
      let _ = parse();
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub fn parse() {} pub const end:usize=2; pub struct Record { pub parse: fn() }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    for (const site of source.matchAll(/\bparse\b/g)) {
      if (site.index<source.indexOf("struct Holder")) continue;
      const member=source[site.index-1]==="." || source[site.index+5]===":";
      expect(idx.resolvePathAt(file,site.index)?.kind).toBe(member ? undefined : "fn");
    }
    expect(idx.resolvePathAt(file,source.indexOf("..end")+2)?.kind).toBe("const");
  });
});

test("compiler THIR field access and destructuring labels do not refer to rustc_middle::ty",()=>{
  const root=join(process.cwd(),"compiler");
  for (const arch of ["arm64","x64"]) {
    const index=moduleIndex(root,"output",hostCfg(arch));
    for (const [path,text] of [
      ["cx/expr","trace!(?expr.ty);"],["cx/expr","ty: expr.ty,"],
      ["cx/place","ty: fun_ty"],["constant","ty: expected_ty"]
    ]) {
      const file=join(root,"rustc_mir_build/src/thir",path+".rs"),s=readFileSync(file,"utf8");
      const start=s.indexOf(text);
      expect(start).toBeGreaterThan(0);
      expect(index.resolvePath(file,["ty"])?.kind).toBe("mod");
      for (const m of text.matchAll(/\bty\b/g)) expect(index.resolvePathAt(file,start+m.index)).toBeUndefined();
    }
  }
});

test("absolute positioned paths bypass local aliases and preserve macro and type namespaces",async()=>{
  const source=`mod local { pub fn run() {} }
    fn read() -> ::renamed::Kind {
      use crate::local as renamed;
      renamed::run();
      ::renamed::run();
      ::renamed::emit!();
      return ::renamed::Kind::First;
    }
    impl<T> ::renamed::Visit<T> for Holder<T> {}
    struct Holder<T>(T);`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub fn run() {} pub enum Kind { First } pub trait Visit<T> {} #[macro_export] macro_rules! emit { () => {} }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),provider=join(root,"library/src/lib.rs");
    const at=(offset:number)=>idx.resolvePathAt(file,offset);
    expect(at(source.indexOf("renamed::run()"))).toMatchObject({kind:"fn",file,inline:["local"]});
    for (const [text,kind] of [["::renamed::run","fn"],["::renamed::emit","macro"],["::renamed::Visit","trait"],
      ["::renamed::Kind {","enum"],["::renamed::Kind::First","enum"]]) {
      const off=source.indexOf(text);
      expect(at(off)).toMatchObject({kind,file:provider});
      expect(at(off+2)).toEqual(at(off));
      expect(at(off+9)).toBeUndefined();
      expect(at(off+11)).toBeUndefined();
    }
    expect(at(source.indexOf("::renamed::Kind::First"))?.variant).toBe("First");
  });
});

test("absolute path positions honor Rust 2015 crate roots and reject interior separators",async()=>{
  const source=`pub mod local { pub fn run() {} }
    mod child {
      mod local { pub fn run() {} }
      fn read() { ::local::run(); self::local::run(); }
    }`;
  await fixture({"Cargo.toml":'[package]\nname="old"\nedition="2015"',"src/lib.rs":source},async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"src/lib.rs");
    expect(idx.resolvePathAt(file,source.indexOf("::local::run"))).toMatchObject({kind:"fn",inline:["local"]});
    expect(idx.resolvePathAt(file,source.lastIndexOf("::local::run"))).toBeUndefined();
    expect(idx.resolvePathAt(file,source.lastIndexOf("local::run"))).toBeUndefined();
    expect(idx.resolvePathAt(file,source.indexOf("self::local"))).toMatchObject({kind:"fn",inline:["child","local"]});
  });
});

test("compiler absolute paths in calls, conditions and generic impl headers", () => {
  for (const [file, name] of [
    ["rustc_thread_pool/src/unwind.rs", "::std::process::abort"],
    ["rustc_codegen_cranelift/src/lib.rs", "::std::thread::panicking"],
    ["rustc_hir/src/def.rs", "::std::ops::Index"],
  ] as const) {
    const source=readFileSync(join("compiler",file),"utf8");
    const start=source.indexOf(name);
    expect(start).toBeGreaterThanOrEqual(0);
    for (const arch of ["arm64","x64"] as const) {
      for (const offset of [start,start+2]) {
        expect(pathContext(source,offset,hostCfg(arch))?.path).toEqual(name.split("::"));
      }
    }
  }
});

test("absolute macro paths follow the caller's dependencies for item and block calls",async()=>{
  const macros=`#[macro_export] macro_rules! generate { ($n:ident) => { fn $n(){ ::renamed::run(); } }; }
    #[macro_export] macro_rules! value { () => { ::renamed::run() }; }`;
  const source=`mod local { pub fn run() {} }
    use crate::local as renamed;
    ::library_macros::generate!(first);
    fn second(){ use crate::local as library_macros; return ::library_macros::value!(); }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub fn run() {}",
    "macros/Cargo.toml":library.replace('"library"','"library_macros"'),"macros/src/lib.rs":macros,
    "demo/Cargo.toml":client+'\nlibrary_macros={path="../macros"}',"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/lib.rs"),caller=join(root,"demo/src/lib.rs");
    for (const site of macros.matchAll(/::renamed/g)) {
      const paths=idx.resolveMacroPathsAt(file,site.index,caller);
      expect(paths).toHaveLength(1);
      expect(paths[0].item).toMatchObject({file:join(root,"library/src/lib.rs"),kind:"fn",name:"run"});
      expect(idx.resolveMacroPathsAt(file,site.index+2)).toEqual(paths);
      expect(idx.resolveMacroPathsAt(file,site.index+9,caller)).toEqual([]);
    }
  });
});

test("compiler absolute paths replay quote branches and inherited textual macros",async()=>{
  await fixture({
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"',
    "../sys/std/src/lib.rs":"pub mod cmp { pub trait Ord {} } pub mod borrow { pub enum Cow { Borrowed } }",
  },async(root,out)=>{
    const base=join(process.cwd(),"compiler"),file=join(base,"rustc_index_macros/src/newtype.rs");
    const caller=join(base,"rustc_span/src/hygiene.rs"),offset=readFileSync(file,"utf8").indexOf("::std::cmp::Ord");
    const idx=moduleIndex(base,out,hostCfg("arm64"),new Map(),join(root,"../sys"));
    const paths=idx.resolveQuotePathsAt(file,offset,caller);
    expect(paths).toHaveLength(1);
    expect(paths[0].item).toMatchObject({kind:"trait",name:"Ord",inline:["cmp"]});
    expect(idx.resolveQuotePathsAt(file,offset+2,caller)).toEqual(paths);
    expect(idx.resolveQuotePathsAt(file,offset+5,caller)).toEqual([]);
    const spec=join(base,"rustc_target/src/spec/mod.rs"),wasm=join(base,"rustc_target/src/spec/base/wasm.rs");
    const sites=[...readFileSync(spec,"utf8").matchAll(/::std::borrow::Cow::Borrowed/g)];
    const emitted=sites.map(site=>idx.resolveMacroPathsAt(spec,site.index,wasm));
    expect(emitted.map(rows=>rows.length)).toEqual([1,3,4]);
    for (const row of emitted.flat()) expect(row.item).toMatchObject({kind:"enum",name:"Cow",variant:"Borrowed"});
  });
});

test("block calls see named module macros before declaration and alongside a function",async()=>{
  const source=`fn build(){ emit!(); emit(); }
    fn emit() {}
    macro emit() { let _ = ::renamed::run(); }
    fn after(){ emit!(); }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub fn run() {}",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    const calls=moduleIndex(root,out).resolveMacroPathsAt(file,source.indexOf("::renamed"),file);
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.item).toMatchObject({name:"run",kind:"fn",file:join(root,"library/src/lib.rs")});
  });
});

test("derive generic bounds follow only the handler adding them before delegation",async()=>{
  const source=`#[proc_macro_derive(Read)]
    pub fn read(i: TokenStream) -> TokenStream { helper::MacroResult::into_stream(first(i)) }
    #[proc_macro_derive(Write)]
    pub fn write(i: TokenStream) -> TokenStream { helper::MacroResult::into_stream(second(i)) }
    fn first(mut s: synstructure::Structure<'_>) -> TokenStream {
      let unused=parse_quote! { X: ::api::Unused };
      s.add_impl_generic(parse_quote! { #ty: ::api::Reader });
      common(s, ty)
    }
    fn second(mut input: synstructure::Structure<'_>) -> TokenStream {
      input.add_impl_generic(parse_quote!(T: ::api::Writer));
      common(input, ty)
    }
    fn common(s: synstructure::Structure<'_>, ty: TokenStream) -> TokenStream {
      s.bound_impl(quote!(Trait<#ty>),quote! {})
    }`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":source,
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub trait Reader {} pub trait Writer {} pub trait Unused {}",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\napi={path="../library",package="library"}',
    "demo/src/lib.rs":`use macros::{Read as Load, Write};
      #[derive(Load)] struct Empty;
      #[derive(Write)] struct Pair(u8,u8);
      #[derive(Load,Write)] enum Both { Left, Right(u8) }`,
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/lib.rs");
    const paths=(name:string)=>idx.resolveQuotePathsAt(file,source.indexOf("::api::"+name),join(root,"demo/src/lib.rs"));
    expect(paths("Unused")).toEqual([]);
    for (const [name,receiver] of [["Reader","Empty"],["Writer","Pair"]]) {
      const rows=paths(name);
      expect(rows.map(x=>x.receiver)).toEqual([receiver,"Both"]);
      for (const row of rows) expect(row.item).toMatchObject({name,kind:"trait",file:join(root,"library/src/lib.rs")});
    }
  });
});

test("compiler derive tag paths select the actual variant count including the u8 boundary",async()=>{
  const source=readFileSync("compiler/rustc_macros/src/serialize.rs","utf8");
  const entry=(name:string,handler:string)=>`#[proc_macro_derive(${name})]
    pub fn derive_${name}(input: TokenStream) -> TokenStream {
      helper::MacroResult::into_stream(serialize::${handler}(input))
    }`;
  const variants=(n:number)=>Array.from({length:n},(_,i)=>"V"+i).join(",");
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"mod serialize;"+entry("Read","decodable_derive")+entry("Write","encodable_derive"),
    "macros/src/serialize.rs":source,
    "library/Cargo.toml":library.replace("library","rustc_serialize"),
    "library/src/lib.rs":`pub trait Decoder { fn read_u8(); fn read_usize(); }
      pub trait Encoder { fn emit_u8(); fn emit_usize(); }`,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\nrustc_serialize={path="../library"}',
    "demo/src/lib.rs":`use macros::{Read,Write};
      #[derive(Read,Write)] struct Unit;
      #[derive(Read,Write)] enum Never {}
      #[derive(Read,Write)] enum One { A(u8) }
      #[derive(Read,Write)] enum Two { A,B }
      #[derive(Read,Write)] enum Small { ${variants(254)}, #[cfg(any())] Disabled }
      #[derive(Read,Write)] enum Large { ${variants(255)} }`,
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/serialize.rs");
    for (const [trait,method] of [["Decoder","read"],["Encoder","emit"]]) {
      for (const width of ["u8","usize"]) {
        const name=method+"_"+width;
        const offset=source.indexOf("::rustc_serialize::"+trait+"::"+name);
        const calls=idx.resolveQuotePathsAt(file,offset,join(root,"demo/src/lib.rs"));
        expect(calls.map(x=>x.receiver)).toEqual(width==="u8" ? ["Two","Small"] : ["Large"]);
        for (const call of calls) expect(call.item).toMatchObject({name,traitDeclaration:trait,file:join(root,"library/src/lib.rs")});
      }
    }
  });
});

test("derive field paths distinguish outer references from tuples and nested types",async()=>{
  const source=readFileSync("compiler/rustc_macros/src/serialize.rs","utf8");
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`mod serialize; #[proc_macro_derive(Read)]
      pub fn read(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(serialize::type_decodable_derive(input))
      }`,
    "macros/src/serialize.rs":source,
    "library/Cargo.toml":library.replace("library","rustc_serialize"),
    "library/src/lib.rs":"pub trait Decodable { fn decode(); }",
    "middle/Cargo.toml":library.replace("library","rustc_middle"),
    "middle/src/lib.rs":"pub mod ty { pub mod codec { pub trait RefDecodable { fn decode(); } } }",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\nrustc_serialize={path="../library"}\nrustc_middle={path="../middle"}',
    "demo/src/lib.rs":`use macros::Read;
      #[derive(Read)] struct Named<'a> { pub(crate) first: &'a str, second: Option<&'a str>, #[cfg(any())] third: &'a str }
      #[derive(Read)] struct Tuple<'a>(pub (&'a str,u8), pub &'a mut u8);
      #[derive(Read)] enum Mixed<'a> { Empty, A(&'a str, u8), B { value: &'a str } }`,
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/serialize.rs");
    for (const [path,trait,expected] of [
      ["::rustc_middle::ty::codec::RefDecodable::decode","RefDecodable",["Named","Tuple","Mixed","Mixed"]],
      ["::rustc_serialize::Decodable::decode","Decodable",["Named","Tuple","Mixed"]]
    ] as const) {
      const calls=idx.resolveQuotePathsAt(file,source.indexOf(path),join(root,"demo/src/lib.rs"));
      expect(calls.map(x=>x.receiver)).toEqual([...expected]);
      for (const call of calls) expect(call.item).toMatchObject({name:"decode",traitDeclaration:trait});
    }
  });
});

test("folding and visiting count only fields selected by each derive's attribute predicate",async()=>{
  const templates=["type_foldable","type_visitable"].map(name=>readFileSync("compiler/rustc_macros/src/"+name+".rs","utf8")
    .replaceAll("type_foldable","fold_marker").replaceAll("type_visitable","visit_marker"));
  const derive=(name:string,mod:string)=>`#[proc_macro_derive(${name},attributes(${mod}))]
    pub fn entry_${mod}(input: TokenStream) -> TokenStream {
      helper::MacroResult::into_stream(${mod}::${mod}_derive(input))
    }`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"mod fold_marker; mod visit_marker;"+derive("Fold","fold_marker")+derive("Visit","visit_marker"),
    "macros/src/fold_marker.rs":templates[0],
    "macros/src/visit_marker.rs":templates[1],
    "library/Cargo.toml":library.replace("library","rustc_middle"),
    "library/src/lib.rs":`pub mod ty {
      pub trait TypeFoldable { fn fold_with(); fn try_fold_with(); }
      pub trait TypeVisitable { fn visit_with(); }
    }`,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\nrustc_middle={path="../library"}',
    "demo/src/lib.rs":`use macros::{Fold,Visit};
      #[derive(Fold,Visit)] struct Record {
        plain: u8,
        #[fold_marker(identity)] #[fold_marker(identity)] kept: u8,
        #[cfg_attr(all(),visit_marker(ignore))] hidden: u8,
        #[fold_marker(identity)] #[visit_marker(ignore)] both: u8,
        #[cfg(any())] disabled: u8,
      }
      #[derive(Fold,Visit)] enum Choice { A(#[fold_marker(identity)] u8), B { x: u8 } }
      #[derive(Fold,Visit)] struct Tuple(#[visit_marker(ignore)] u8);
      #[derive(Fold,Visit)] struct None(#[fold_marker(identity)] #[visit_marker(ignore)] u8);`,
  },async(root,out)=>{
    const idx=moduleIndex(root,out),caller=join(root,"demo/src/lib.rs");
    for (const method of ["fold_with","try_fold_with","visit_with"]) {
      const visit=method==="visit_with",trait=visit?"TypeVisitable":"TypeFoldable";
      const file=join(root,"macros/src",visit?"visit_marker.rs":"fold_marker.rs");
      const offset=templates[Number(visit)].indexOf("::rustc_middle::ty::"+trait+"::"+method);
      const calls=idx.resolveQuotePathsAt(file,offset,caller);
      expect(calls.map(x=>x.receiver)).toEqual(["Record","Record","Choice",visit?"Choice":"Tuple"]);
      for (const row of calls) expect(row.item).toMatchObject({traitDeclaration:trait,name:method});
    }
  });
});

test("unsafe derive impls and default field predicates respect empty and explicit bound overrides",async()=>{
  const template=readFileSync("compiler/rustc_type_ir_macros/src/lib.rs","utf8")
    .replace("fn customizable_type_visitable_derive(", "pub(super) fn customizable_type_visitable_derive(")
    .replace("fn lift_derive(", "pub(super) fn lift_derive(")
    .replaceAll("generic_type_visitable","visit_option").replaceAll("::rustc_type_ir::","::api::");
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`mod body;
      #[proc_macro_derive(Walk,attributes(visit_option))]
      pub fn walk(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(body::customizable_type_visitable_derive(input))
      }
      #[proc_macro_derive(Lift)]
      pub fn lift(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(body::lift_derive(input))
      }`,
    "macros/src/body.rs":template,
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub unsafe trait GenericTypeVisitable<V> { fn generic_visit_with(); } pub trait LiftInto<J> {}",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\napi={path="../library",package="library"}',
    "demo/src/lib.rs":`use macros::{Walk,Lift};
      #[derive(Walk,Lift)] struct Plain;
      #[derive(Walk,Lift)] struct Recursive {
        item: u8,
        #[visit_option(bounds())] next: Box<Self>,
        #[visit_option(bounds(T: Visitor))] other: (T,Box<Self>),
      }`,
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/body.rs"),caller=join(root,"demo/src/lib.rs");
    const paths=(needle:string)=>idx.resolveQuotePathsAt(file,template.indexOf(needle),caller);
    const defaults=paths("::api::GenericTypeVisitable::<__V> }");
    expect(defaults.map(x=>x.receiver)).toEqual(["Recursive"]);
    expect(defaults[0].item).toMatchObject({kind:"trait",name:"GenericTypeVisitable"});
    for (const name of ["GenericTypeVisitable","LiftInto"]) {
      const pathsByType=paths("::api::"+name+"<");
      expect(pathsByType.map(x=>x.receiver)).toEqual(["Plain","Recursive"]);
      for (const row of pathsByType) expect(row.item).toMatchObject({kind:"trait",name});
    }
    expect(paths("::api::GenericTypeVisitable::<__V>::generic_visit_with").map(x=>x.receiver))
      .toEqual(["Recursive","Recursive","Recursive"]);
  });
});

test("declarative derive arms match active enum rows separately from bang invocations",async()=>{
  const definition=`#[macro_export] macro_rules! convert {
    ($item:item) => { pub fn ordinary() {} };
    derive() (#[repr(u8)] $vis:vis enum $name:ident {
      $($(#[$meta:meta])* $variant:ident $(= $value:expr)?),* $(,)?
    }) => {
      impl $crate::Convert for $name {
        fn check() { $( ::renamed::accept($name::$variant); )* }
      }
    };
  }`;
  const input=`use renamed::convert as Check;
    #[repr(u8)] #[derive(Check)] pub enum Selected {
      Zero = 0, #[deprecated] One, Two = f(1,2), #[cfg(any())] Disabled, Last = 7,
    }
    #[derive(Check)] enum NoRepr { X }
    #[cfg(any())] #[repr(u8)] #[derive(Check)] enum Gone { X }
    renamed::convert!(enum Ordinary { Plain });`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":definition+" pub trait Convert {} pub fn accept<T>(_:T) {}",
    "demo/Cargo.toml":client,"demo/src/lib.rs":input
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"library/src/lib.rs"),caller=join(root,"demo/src/lib.rs");
    const paths=idx.resolveMacroPathsAt(file,definition.indexOf("::renamed"));
    expect(paths.map(x=>[x.receiver,x.occurrence])).toEqual([0,1,2,3].map(i=>["Selected",i]));
    for (const row of paths) expect(row.item).toMatchObject({file,name:"accept",kind:"fn"});
    const trait=idx.resolveMacroPathsAt(file,definition.indexOf("$crate"),caller);
    expect(trait).toHaveLength(1);
    expect(trait[0].item).toMatchObject({file,name:"Convert",kind:"trait"});
    expect(idx.resolvePath(caller,["ordinary"])).toMatchObject({kind:"fn"});
  });
});

test("compiler derive rules trace TryFromU32 and the reexported AllVariants macro",async()=>{
  await fixture({
    "../sys/core/Cargo.toml":'[package]\nname="core"\nedition="2024"',
    "../sys/core/src/lib.rs":"pub mod convert { pub trait TryFrom<T> {} } pub mod result { pub enum Result<T,E> {} }"
  },async(root,out)=>{
    const base=join(process.cwd(),"compiler"),idx=moduleIndex(base,out,hostCfg("arm64"),new Map(),join(root,"../sys"));
    const llvm=join(base,"rustc_codegen_llvm/src/macros.rs"),session=join(base,"rustc_session/src/macros.rs");
    for (const [path,name] of [["::core::convert","TryFrom"],["::core::result","Result"]]) {
      const rows=idx.resolveMacroPathsAt(llvm,readFileSync(llvm,"utf8").indexOf(path));
      expect(rows.map(r=>r.receiver).sort()).toEqual(["CallConv","CovmapVersion","Linkage","TypeKind","Visibility"]);
      for (const row of rows) expect(row.item).toMatchObject({name,file:join(root,"../sys/core/src/lib.rs")});
    }
    const rows=idx.resolveMacroPathsAt(session,readFileSync(session,"utf8").indexOf("$crate::macros"));
    expect(rows.map(r=>r.receiver)).toEqual(["PrintKind","PrintCategory"]);
    for (const row of rows) expect(row.item).toMatchObject({file:session,name:"AllVariants",kind:"trait"});
  });
});

test("derive bounds deduplicate nested generic parameters per field or per type as emitted",async()=>{
  const template=readFileSync("compiler/rustc_type_ir_macros/src/lib.rs","utf8")
    .replace("fn type_foldable_derive(", "pub(super) fn type_foldable_derive(")
    .replace("fn lift_derive(", "pub(super) fn lift_derive(")
    .replaceAll('"I"','"Context"').replaceAll("::rustc_type_ir::","::api::");
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`mod body;
      #[proc_macro_derive(Fold,attributes(type_foldable))]
      pub fn fold(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(body::type_foldable_derive(input))
      }
      #[proc_macro_derive(Lift,attributes(lift))]
      pub fn lift(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream(body::lift_derive(input))
      }`,
    "macros/src/body.rs":template,
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub trait TypeFoldable<I> {} pub mod lift { pub trait Lift<J> {} }",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}\napi={path="../library",package="library"}',
    "demo/src/lib.rs":`use macros::{Fold,Lift};
      #[derive(Fold,Lift)] struct Record<'a, T, Context, U, V, W, X, const N: usize> {
        first: (&'a U, Option<T>, T, Context),
        second: [T; N],
        #[lift(identity)] skip_lift: V,
        #[type_foldable(identity)] skip_fold: PhantomData<W>,
        path: X::Item,
        #[cfg(any())] disabled: X,
      }
      #[derive(Fold,Lift)] enum Choice<T> { A(T), B { named: T } }`,
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/body.rs"),caller=join(root,"demo/src/lib.rs");
    for (const [trait,expected] of [
      ["TypeFoldable",["U","T","V","T"]],
      ["lift::Lift",["U","T","T","W","T","T"]]
    ] as const) {
      const offset=template.indexOf("#param: ::api::"+trait)+"#param: ".length;
      const calls=idx.resolveQuotePathsAt(file,offset,caller);
      expect(calls.map(c=>c.parameter)).toEqual([...expected]);
      for (const row of calls) expect(row.item).toMatchObject({file:join(root,"library/src/lib.rs"),kind:"trait",name:trait.split("::").at(-1)});
    }
  });
});

test("use prefix queries follow the type namespace without reexporting the prefix",async()=>{
  const source=`// 🦀
    mod hidden { pub mod inner { pub enum Kind { A, B } } }
    fn hidden() {}
    pub use crate::hidden::{inner::{Kind::{A, B}}};
    pub use ::renamed::api::{Build, Flag};
    #[cfg(any())] use crate::hidden::inner as Disabled;
    fn run() {
      use local::{Kind::{A as First, B as Second}};
      use crate::hidden::inner as local;
      { use ::renamed::api as local; use local::Flag as Other; }
    }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub mod api;",
    "library/src/api.rs":"pub trait Build {} pub struct Flag;",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs"),api=join(root,"library/src/api.rs");
    const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    expect(at("crate::hidden")).toMatchObject({kind:"mod",file,inline:[]});
    expect(at("hidden::{")).toMatchObject({kind:"mod",file,inline:["hidden"]});
    expect(at("inner::{")).toMatchObject({kind:"mod",file,inline:["hidden","inner"]});
    for (const site of ["Kind::{A,","Kind::{A as"]) expect(at(site)).toMatchObject({kind:"enum",name:"Kind",inline:["hidden","inner"]});
    expect(at("local::{")).toMatchObject({kind:"mod",file,inline:["hidden","inner"]});
    expect(at("local::Flag")).toMatchObject({kind:"mod",file:api});
    for (const site of ["::renamed::api","renamed::api"]) expect(at(site)).toMatchObject({kind:"mod",file:join(root,"library/src/lib.rs")});
    expect(at("api::{")).toMatchObject({kind:"mod",file:api});
    expect(idx.resolveImportAt(file,source.indexOf("Build, Flag"))).toMatchObject({kind:"trait",file:api,path:["","renamed","api","Build"]});
    expect(at("::hidden::{")).toBeUndefined();
    expect(at("hidden::inner as Disabled")).toBeUndefined();
    expect(idx.resolveImportAt(file,source.indexOf("inner::{"))).toBeUndefined();
    expect(idx.resolveImportAt(file,source.indexOf("First"))).toMatchObject({variant:"A",local:"First"});
  });
});

test("compiler use prefixes locate the MIR module independently of its imported members",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_codegen_ssa/src/mir/retag.rs");
  const source=readFileSync(file,"utf8");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    expect(idx.resolvePathAt(file,source.indexOf("rustc_middle::mir"))).toMatchObject({file:join(root,"rustc_middle/src/lib.rs"),kind:"mod"});
    expect(idx.resolvePathAt(file,source.indexOf("mir::{Rvalue"))).toMatchObject({file:join(root,"rustc_middle/src/mir/mod.rs"),kind:"mod"});
    for (const symbol of ["Rvalue","WithRetag"])
      expect(idx.resolveImportAt(file,source.indexOf(symbol))).toMatchObject({name:symbol,file:join(root,"rustc_middle/src/mir/syntax.rs"),kind:"enum"});
  }
});

test("one macro variable can name either an import leaf or a module prefix",async()=>{
  const source=`macro_rules! select {
    ($( $module:ident $(: $name:ident)?; )*) => {
      $(use renamed::$module $(::$name)?;)*
    };
  }
  select!(left; right: Item;);`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod left {} pub mod right { pub struct Item; }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const rows=idx.resolveMacroPathsAt(file,source.indexOf("$module $("));
    expect(rows).toHaveLength(2);
    expect(rows[0].item).toMatchObject({kind:"mod",local:"left",path:["renamed","left"]});
    expect(rows[0].item).not.toHaveProperty("prefix");
    expect(rows[1].item).toMatchObject({kind:"mod",local:"",path:["renamed","right"],prefix:true});
  });
});

test("cfg wrappers forward complete item streams through nested macro_use modules",async()=>{
  const flags=`
    #[macro_use]
    mod selected {
      #[macro_export]
      macro_rules! enabled { ($($stream:tt)*) => { $($stream)* }; }
      #[macro_export]
      macro_rules! disabled { ($($stream:tt)*) => {}; }
    }`;
  const source=`
    #[macro_use] mod flags;
    macro_rules! documented {
      ($description:expr, $($body:tt)*) => { #[doc = $description] $($body)* };
    }
    macro_rules! integer {
      ($name:ident) => { documented!(concat!("Type ",stringify!($name)), pub struct $name {}); };
    }
    enabled! {
      integer!(Signed);
      integer!(Unsigned);
      #[cfg(any())] integer!(Hidden);
      pub use self::Unsigned as Counter;
    }
    disabled! { integer!(Skipped); }
    enabled! {}`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":source,"library/src/flags.rs":flags,
    "demo/Cargo.toml":client,"demo/src/lib.rs":"use renamed::{Signed,Unsigned,Counter};"
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const path=(name:string)=>idx.resolvePath(file,["renamed",name]);
    for (const name of ["Signed","Unsigned","Counter"]) expect(path(name)?.kind).toBe("struct");
    expect(path("Counter")?.name).toBe("Unsigned");
    for (const name of ["Hidden","Skipped"]) expect(path(name)).toBeUndefined();
  });
});

test("crate cfg selects manifest dependencies and local imports without leaking into dependencies",async()=>{
  const flag="--cfg=demo:miri",value="--cfg=demo:mode=read";
  expect(isSourceOption(flag)).toBe(true);
  await fixture({
    "demo/Cargo.toml":manifest+`
[target.'cfg(all(miri,mode="read"))'.dependencies]
renamed={package="library",path="../library"}`,
    "demo/src/lib.rs":`#[cfg(all(miri, mode="read"))] fn load() { use renamed::Read; }`,
    "library/Cargo.toml":library,
    "library/src/lib.rs":'#[cfg(not(any(miri,mode="read")))] pub trait Read {}'
  },async(src)=>{
    const audit=(...args:string[])=>auditTargets(src,sourceOptions(["--crate-root=demo",...args]).targets);
    for (const args of [[],[flag],[value]]) expect((await audit(...args)).records).toEqual([]);
    const report=await audit(flag,value);
    expect(report.records.map(r=>[r.path,r.status,r.detail])).toEqual([["renamed::Read","resolved","library/src/lib.rs"]]);
    await expect(audit(flag,"--without-cfg=demo:miri")).rejects.toThrow("cfg 設定衝突");
    for (const arg of ["--cfg=absent:miri","--cfg=demo:","--cfg=demo:bad:flag","--without-cfg=absent:unix"])
      await expect(audit(arg)).rejects.toThrow("未知 cfg 目標");
  });
});

test("sysroot path dependencies expose generated macros only through declared reexports",async()=>{
  const pkg=(name:string)=>library.replace('"library"',JSON.stringify(name));
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"use std::arch::{detected,Available};",
    "../sys/std/Cargo.toml":pkg("std")+`
[dependencies]
bridge={path="../bridge"}
[target.'cfg(windows)'.dependencies]
inactive={path="../inactive"}
`,
    "../sys/std/src/lib.rs":"pub mod arch { pub use bridge::{detected,Available}; }",
    "../sys/bridge/Cargo.toml":pkg("bridge")+'\n[dependencies]\nalias={package="detector",path="../detector"}',
    "../sys/bridge/src/lib.rs":"pub use alias::{detected,Available};",
    "../sys/detector/Cargo.toml":pkg("detector")+'\n[dependencies]\nstd={path="../std"}',
    "../sys/detector/src/lib.rs":"mod nested; pub struct Available;",
    "../sys/detector/src/nested.rs":`
      macro_rules! generate {
        ($condition:meta; $name:ident) => {
          #[cfg($condition)] #[macro_export] macro_rules! $name { () => { true }; }
        }
      }
      generate!(any(unix,windows); detected);`,
    "../sys/inactive/Cargo.toml":"[malformed",
  },async(src,out)=>{
    const m=moduleIndex(src,out,hostCfg("arm64","linux"),undefined,join(src,"../sys"));
    const file=join(src,"src/lib.rs");
    expect(m.resolvePath(file,["std","arch","detected"])?.kind).toBe("macro");
    expect(m.resolvePath(file,["detector","Available"])).toBeUndefined();
    expect(m.resolvePath(file,["bridge","Available"])).toBeUndefined();
    expect(m.audit().records.map(r=>[r.status,r.detail])).toEqual([
      ["dependency","library/detector/src/nested.rs"],["dependency","library/detector/src/lib.rs"]]);
  });
});

test.skipIf(!existsSync("../rust/library/std_detect/src/lib.rs"))("compiler platform-specific imports reach std_detect, core_arch and WASI reexports",()=>{
  const root=join(process.cwd(),"compiler"),lib=join(root,"../../rust/library");
  // Exercise specific import predicates. These flags do not model a complete CPU.
  for (const arch of ["x86","loongarch64","wasm32"]) {
    const wasm=arch==="wasm32",pkg=wasm?"rustc_fs_util":"rustc_span";
    const flags=new Set(["target_arch="+arch,"target_endian=little","target_pointer_width="+(arch==="loongarch64"?"64":"32"),
      ...(wasm ? ["target_os=wasi","target_env=p1","target_family=wasm"] :
        ["unix","target_family=unix","target_os=linux","target_env=gnu"])]);
    const idx=moduleIndex(root,join(process.cwd(),"output"),flags,undefined,lib,[],undefined,undefined,undefined,{crateRoots:[pkg]});
    const source=wasm?"rustc_fs_util/src/lib.rs":"rustc_span/src/analyze_source_file.rs";
    const records=idx.audit().records.filter(r=>r.file===source && (r.path.startsWith("std::arch::") || r.path.endsWith("::OsStrExt")));
    const paths=records.map(r=>[r.path,r.status,r.detail]);
    const core="library/stdarch/crates/core_arch/src/mod.rs";
    expect(paths).toEqual(wasm ? [["std::os::wasi::ffi::OsStrExt","dependency","library/std/src/os/unix/ffi/os_str.rs"]] :
      arch==="x86" ? [["std::arch::x86::*","dependency",core]] :
      [["std::arch::is_loongarch_feature_detected","dependency","library/std_detect/src/detect/arch/loongarch.rs"],
        ["std::arch::loongarch64::*","dependency",core]]);
  }
},60000);

test.skipIf(!existsSync("../rust/library/std_detect/src/lib.rs"))("ARM64 and x64 resolve std feature detection through the matching exported macros",()=>{
  const root=join(process.cwd(),"compiler"),lib=join(root,"../../rust/library");
  const file=join(root,"rustc_span/src/analyze_source_file.rs");
  for (const [arch,name] of [["arm64","aarch64"],["x64","x86"]]) {
    const idx=moduleIndex(root,join(process.cwd(),"output"),hostCfg(arch,"linux"),undefined,lib);
    const macro="is_"+name+"_feature_detected";
    expect(idx.resolvePath(file,["std","arch",macro])).toMatchObject({
      kind:"macro",name:macro,file:join(lib,"std_detect/src/detect/arch",name+".rs")});
    expect(idx.resolvePath(file,["std_detect",macro])).toBeUndefined();
  }
},60000);

test("reexported trait globs supply local impl types while retaining the public API",async()=>{
  for (const vis of ["pub","pub(crate)"]) await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub trait Api { fn call(&self); } pub trait Other { fn next(&self); }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":vis+" use renamed::*; pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }",
  },async(src,out)=>{
    const idx=moduleIndex(src,out),outputs=new Map<string,string>();
    const base=join(src,"library/src/lib.rs"),file=join(src,"app/src/lib.rs");
    function render(f:string) {
      return translate(readFileSync(f,"utf8"),idx.target(f),idx.resolver(f,idx.target(f),p=>outputs.get(p),true));
    }
    outputs.set(base,render(base));
    const ts=render(file);
    expect(ts).toContain("ThisType<Target>");
    expect(ts).toContain('import { type Api } from "library::Api";');
    expect(ts).toContain("export { type Api, type Other };");
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    outputs.set(base,outputs.get(base)!.replace("call(","wrong("));
    expect(()=>render(file)).toThrow("實作與 trait 方法不符");
  });
});

test("competing public glob types need an explicit binding for local impls",async()=>{
  const body="pub enum Target { One, Two } impl Api for Target { fn call(&self) {} }";
  const globs="pub use renamed::left::*; pub use renamed::right::*; ";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod left; pub mod right;",
    "library/src/left.rs":"pub trait Api { fn call(&self); }",
    "library/src/right.rs":"pub trait Api { fn wrong(&self); }",
    "app/Cargo.toml":client,
    "app/src/lib.rs":globs+body,
  },async(src,out)=>{
    const idx=moduleIndex(src,out),outputs=new Map<string,string>();
    const file=join(src,"app/src/lib.rs");
    function render(f:string,source=readFileSync(f,"utf8")) {
      return translate(source,idx.target(f),idx.resolver(f,idx.target(f),p=>outputs.get(p),true));
    }
    for (const side of ["left","right"]) {
      const f=join(src,"library/src",side+".rs");
      outputs.set(f,render(f));
    }
    expect(()=>render(file)).toThrow("萬用匯入名稱衝突 Api");
    const ts=render(file,globs+"pub use renamed::left::Api; "+body);
    expect(ts).toContain('from "library::left::Api"');
    expect(ts).not.toContain("right::Api");
  });
});

test("glob lifetime aliases inspect the provider while the consumer is compiling",async()=>{
  const source="use renamed::*; pub struct Request<'a> { pub obligation: Obligation<'a> }";
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub struct Data<'a> { pub label: &'a str } pub type Obligation<'a> = Data<'a>;",
    "app/Cargo.toml":client,
    "app/src/lib.rs":source,
  },async(src,out)=>{
    const index=moduleIndex(src,out),file=join(src,"app/src/lib.rs");
    const render=(body:string)=>translate(body,index.target(file),index.resolver(file,index.target(file),p=>p===file?"":undefined,true));
    const ts=render(source);
    expect(ts).toContain('import type { Obligation } from "library::Obligation";');
    await index.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(await Bun.file(join(out,paths["library::Obligation"][0])).text()).toContain("export type Obligation<$L0 = unknown>");
    expect(()=>render(source.replace("Obligation<'a>","Obligation<'a,'a>"))).toThrow("型別參數");
    expect(ts).toContain("Obligation<$a>");
  });
});

test("a local trait can implement methods on an imported receiver without importing itself",async()=>{
  const source=`use renamed::Target;
pub trait Action { fn call(&self); fn clear(&mut self); }
impl Action for Target { fn call(&self) {} fn clear(&mut self) {} }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub struct Target { pub id: u32 }",
    "app/Cargo.toml":client,"app/src/lib.rs":source,
  },async(src,out)=>{
    const idx=moduleIndex(src,out),file=join(src,"app/src/lib.rs");
    const render=(body:string)=>translate(body,idx.target(file),idx.resolver(file,idx.target(file),()=>undefined,true));
    const ts=render(source);
    expect(ts.match(/^import .* from .*;$/gm)).toEqual(['import type { Target } from "library::Target";']);
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    const [imports,trait,impl]=source.split("\n");
    expect(render([imports,impl,trait].join("\n"))).toContain("Action & ThisType<Target>");
    expect(()=>render(source.replace("fn clear(&mut self) {}","fn clear(&self) {}"))).toThrow("實作與 trait 方法不符");
    expect(ts).toContain("Action & ThisType<Target>");
    expect(()=>render(source.replace("fn clear(&mut self) {}",""))).toThrow("實作與 trait 方法不符");
    expect(()=>render(source.replace("fn call(&self) {}","fn wrong(&self) {}"))).toThrow("實作與 trait 方法不符");
  });
});

test("generic inherent impls distinguish local receivers, imports and trait objects",async()=>{
  const source="pub struct Wrapper<'a> { pub left: &'a str, pub right: &'a str }";
  await fixture({
    "Cargo.toml":manifest,"src/lib.rs":"pub mod base; pub mod child;",
    "src/base.rs":source,"src/child.rs":"use crate::base::Wrapper;",
  },async(src,out)=>{
    const idx=moduleIndex(src,out);
    function render(mod:string,header:string) {
      const f=join(src,"src",mod+".rs");
      return translate(readFileSync(f,"utf8")+" impl<'a> "+header+" {}",idx.target(f),idx.resolver(f,idx.target(f),()=>undefined,true));
    }
    expect(()=>render("base","Wrapper<'a>")).toThrow("本地泛型固有實作 Wrapper");
    expect(()=>render("child","Wrapper<'a>")).toThrow("跨模組固有實作 Wrapper");
    expect(()=>render("child","Missing<'a>")).toThrow("無法解析實作路徑 Missing");
    expect(()=>render("child","dyn Action<'a> + '_")).toThrow("動態 trait 固有實作");
  });
});

test("impl trait lookup uses the edition prelude only for implicit names",async()=>{
  const body="pub enum Target { A, B } impl Action for Target { fn call(&self) {} }";
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"pub mod auto; pub mod disabled; pub mod explicit; pub mod wrong;",
    "src/auto.rs":body,
    "src/disabled.rs":"#![no_implicit_prelude] "+body,
    "src/explicit.rs":"use Action;",
    "src/wrong.rs":"pub struct Action;",
    "../sys/std/Cargo.toml":'[package]\nname="std"\nedition="2024"',
    "../sys/std/src/lib.rs":"pub mod prelude { pub mod rust_2024 { pub trait Action { fn call(&self); } } }",
  },async(src,out)=>{
    const idx=moduleIndex(src,out,hostCfg("arm64"),undefined,join(src,"../sys"));
    const resolver=(mod:string)=>{
      const file=join(src,"src",mod+".rs");
      return idx.resolver(file,idx.target(file),()=>undefined,true);
    };
    expect(resolver("auto").implicitType!("Action",[],true)?.path).toEqual(["","std","prelude","rust_2024","Action"]);
    expect(resolver("auto").implicitType!("Action",[])).toBeUndefined();
    for (const mod of ["disabled","wrong"]) expect(resolver(mod).implicitType!("Action",[],true)).toBeUndefined();
    expect(idx.audit().records.find(r=>r.file.endsWith("explicit.rs"))?.status).toBe("unresolved");
  });
});

test("a custom prelude supplies a local trait to an impl in another module",async()=>{
  const body="pub enum Target { A, B } impl Action for Target { fn call(&self) {} }";
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"pub mod api; #[prelude_import] use crate::api::*; pub mod consumer;",
    "src/api.rs":"pub trait Action { fn call(&self); }",
    "src/consumer.rs":body,
  },async(src,out)=>{
    const idx=moduleIndex(src,out),api=join(src,"src/api.rs"),file=join(src,"src/consumer.rs");
    const ts=translate(readFileSync(api,"utf8"),idx.target(api),idx.resolver(api,idx.target(api),()=>undefined,true));
    const impl=translate(body,idx.target(file),idx.resolver(file,idx.target(file),p=>p===api?ts:undefined,true));
    expect(impl).toContain("Action & ThisType<Target>");
    expect(impl).toContain("type Action");
  });
});

test.skipIf(!existsSync("../rust/library/std/src/prelude/mod.rs"))("compiler impls select From and PartialEq from the Rust 2024 prelude",()=>{
  const root=join(process.cwd(),"compiler"),lib=join(root,"../../rust/library");
  for (const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,join(process.cwd(),"output"),hostCfg(arch,"linux"),undefined,lib);
    for (const [path,name] of [["rustc_infer/src/infer/unify_key.rs","From"],
        ["rustc_target/src/spec/tuple.rs","PartialEq"],["rustc_codegen_llvm/src/debuginfo/metadata.rs","PartialEq"]]) {
      const file=join(root,path),resolve=idx.resolver(file,idx.target(file),()=>undefined,true);
      const binding=resolve.implicitType!(name,[],true);
      expect(binding?.path).toEqual(["","std","prelude","rust_2024",name]);
      expect(idx.resolvePath(file,binding!.path)).toMatchObject({kind:"trait",name});
    }
  }
},60000);

test("unit, borrowed and tuple impl receivers import only their component types",async()=>{
  const trait="pub trait Action { fn call(&self); }";
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub struct Item { pub id: u32 }",
    "app/Cargo.toml":client,"app/src/lib.rs":"pub mod borrowed; pub mod unit; pub mod pairs; "+trait,
    "app/src/borrowed.rs":"impl<'a> super::Action for &'a str { fn call(&self) {} }",
    "app/src/unit.rs":"use super::*; impl Action for () { fn call(&self) {} }",
    "app/src/pairs.rs":"use renamed::Item as Entry; "+trait+" impl Action for (Entry, bool) { fn call(&self) {} }",
  },async(src,out)=>{
    const index=moduleIndex(src,out),root=join(src,"app/src/lib.rs");
    const provider=translate(trait,index.target(root),index.resolver(root,index.target(root),()=>undefined,true));
    const render=(mod:string,change=(s:string)=>s)=>{
      const file=join(src,"app/src",mod+".rs");
      return translate(change(readFileSync(file,"utf8")),index.target(file),index.resolver(file,index.target(file),p=>p===root?provider:undefined,true));
    };
    const borrowed=render("borrowed"),unit=render("unit"),pairs=render("pairs");
    expect(borrowed).toContain("ThisType<str<$a>>");
    expect(unit).toContain("ThisType<undefined>");
    expect(pairs).toContain("ThisType<readonly [Entry, bool]>");
    expect(pairs).toContain("import type { Item as Entry }");
    expect(()=>render("borrowed",s=>s.replace("&'a","&'b"))).toThrow("未宣告的生命週期 b");
    expect(()=>render("pairs",s=>s.replace("(Entry,","(Missing,"))).toThrow("無法解析型別 Missing");
  });
});

test("inline reexports of named-field package structs preserve aliases without a runtime constructor",async()=>{
  const source="pub mod bridge { pub(crate) use dep::{Config as Settings, Record}; }";
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\ndep={package="support",version="1"}',
    "src/lib.rs":source,
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\nedition="2021"',
    "../support/src/lib.rs":`mod data { pub struct Config { id: u32 } pub struct Record<'a,T> { value: &'a T } }
      pub use crate::data::{Config,Record};
      pub struct Constructor(pub u32);
      pub struct Unit;`,
  },async(src,out)=>{
    const idx=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../support")]);
    const file=join(src,"src/lib.rs"),target=idx.target(file);
    const render=(rs:string)=>translate(rs,target,idx.resolver(file,target,()=>undefined,true));
    const ts=render(source);
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    expect(ts).toContain('export type Settings = import("support").Config;');
    expect(ts).toContain('export type Record<$T0, $T1> = import("support").Record<$T0, $T1>;');
    for (const id of ["Unit","Constructor"]) expect(()=>render(source.replace("{Config as Settings, Record}",id))).toThrow();
    expect(()=>render(source.replace("; }","; pub fn construct() -> Settings { Settings::new() } }"))).toThrow();
    await idx.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    const surface=readFileSync(join(out,paths.support[0]),"utf8");
    for (const id of ["Config","Record"]) {
      const key="type:support-1.0.0::data::"+id;
      expect(surface).toContain(key);
      expect(readFileSync(join(out,paths[key][0]),"utf8")).toContain("export type "+id);
    }
    expect(paths["demo::bridge::Settings"]).toBeUndefined();
  });
});

test("package type paths retain reserved and Unicode module segments without unescaping bindings",async()=>{
  const source="pub mod bridge { pub(crate) use dep::編譯::function::Function as function; }";
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\ndep={package="support",version="1"}',
    "src/lib.rs":source,
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\nedition="2021"',
    "../support/src/lib.rs":"pub mod 編譯 { pub mod function { pub struct Function { id: u32 } } }",
  },async(src,out)=>{
    const idx=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../support")]);
    const file=join(src,"src/lib.rs"),target=idx.target(file);
    const ts=translate(source,target,idx.resolver(file,target,()=>undefined,true));
    expect(ts).toContain('export type $function = import("support/編譯/function").Function;');
    await idx.writePaths(new Map([[file,ts]]));
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(paths["support/編譯/function"]).toEqual(["./@deps/support-1.0.0/support/編譯/function.exports.d.ts"]);
    expect(readFileSync(join(out,paths["support/編譯/function"][0]),"utf8")).toContain("type:support-1.0.0::編譯::function::Function");
  });
});

test("private tuple fields limit constructor visibility across dependency reexports",async()=>{
  const source="mod api { pub(crate) use dep::{Id, Pair, Restricted}; }";
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\ndep={package="support",version="1"}',
    "src/lib.rs":source,
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\nedition="2021"',
    "../support/src/lib.rs":`mod data {
      pub struct Id(u32);
      pub struct Pair<T>(pub Result<T, u32>, u8);
      pub struct Restricted(pub(crate) u32);
      pub struct Public(pub (u32, u32));
      pub struct Empty();
      pub struct AllPublic<T>(pub Result<T, u32>, pub u8);
    }
    pub use data::*;`,
  },async(src,out)=>{
    const idx=moduleIndex(src,out,undefined,undefined,undefined,[join(src,"../support")]);
    const file=join(src,"src/lib.rs"),target=idx.target(file);
    const render=(rs:string)=>translate(rs,target,idx.resolver(file,target,()=>undefined,true));
    const ts=render(source);
    expect(ts).toContain('export type Id = import("support").Id;');
    expect(ts).toContain('export type Pair<$T0> = import("support").Pair<$T0>;');
    expect(ts).toContain('export type Restricted = import("support").Restricted;');
    for (const id of ["Public","Empty","AllPublic"]) expect(()=>render(source.replace("{Id, Pair, Restricted}",id))).toThrow("需要來源樹外的實作");
  });
});

test("explicit OUT_DIR declarations supply type-only package imports to both translation modes",async()=>{
  const source=`use support::GeneratedContext;
pub fn borrowed_compilation_context(compilation_context: &GeneratedContext) -> &GeneratedContext {
    compilation_context
}`;
  await fixture({
    "Cargo.toml":manifest+'\n[dependencies]\nsupport="1"',
    "src/lib.rs":source,
    "../support/Cargo.toml":'[package]\nname="support"\nversion="1.0.0"\nedition="2021"',
    "../support/src/lib.rs":'include!(concat!(env!("OUT_DIR"), "/context.rs"));',
    "../generated=one/context.rs":"pub struct GeneratedContext { id: u32 }",
  },async(src,out)=>{
    const file=join(src,"src/lib.rs"),dest=join(out,"src/lib.ts");
    const args=["--crate-source="+join(src,"../support"),"--out-dir=support-1.0.0="+join(src,"../generated=one"),"--macro-env=VERSION=a=b"];
    for (const arg of args) expect(isSourceOption(arg)).toBe(true);
    const sources=sourceOptions(args);
    expect(sources.macroEnv.get("VERSION")).toBe("a=b");
    for (const arg of ["--out-dir==bad","--out-dir=support=","--macro-env=VERSION"]) expect(()=>sourceOptions([arg])).toThrow();
    await translateFile(file,undefined,{source:src,dest:out},"arm64",sources);
    const ts=readFileSync(dest,"utf8");
    expect(ts).toContain('import type { GeneratedContext } from "support";');
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    const tree=await translateTree(src,out,"x64",sources);
    expect(tree.errors).toEqual([]);
    expect(readFileSync(dest,"utf8")).toBe(ts);
    const paths=(await Bun.file(join(out,"tsconfig.json")).json()).compilerOptions.paths;
    expect(readFileSync(join(out,paths.support[0]),"utf8")).toContain("type:support-1.0.0::GeneratedContext");
    await expect(translateFile(file,undefined,{source:src,dest:out},"arm64",sourceOptions([args[0]]))).rejects.toThrow();
  });
});

test("OUT_DIR imports and associated declarations retain the generating source across aliases",async()=>{
  const source="use crate::api::Builder as Operations; fn probe<T: Operations>() { let _: <T as Operations>::Inst; Operations::add(); }";
  await fixture({
    "Cargo.toml":manifest,
    "src/lib.rs":"mod api; mod client;",
    "src/api.rs":'include!(concat!(env!("OUT_DIR"), "/builder.rs")); pub trait Normal { fn add(); }',
    "src/client.rs":source,
    "../generated/builder.rs":"pub trait Builder { type Inst; fn add(); }",
  },async(src,out)=>{
    const generated=join(src,"../generated");
    const idx=moduleIndex(src,out,undefined,undefined,undefined,[],undefined,new Map([["demo",generated]]));
    const file=join(src,"src/client.rs"),owner=join(src,"src/api.rs");
    const generatedSource={kind:"out-dir",filename:"builder.rs",location:join(generated,"builder.rs")};
    expect(idx.resolveImportAt(file,source.indexOf("Builder"))).toMatchObject({file:owner,generatedSource});
    expect(idx.resolvePathAt(file,source.indexOf("Operations::"))).toMatchObject({file:owner,name:"add",traitDeclaration:"Builder",generatedSource});
    expect(idx.resolvePathAt(file,source.indexOf("<T as Operations>::Inst"))).toMatchObject({file:owner,name:"Inst",traitDeclaration:"Builder",generatedSource});
    const normal=idx.resolvePath(file,["crate","api","Normal","add"]);
    expect(normal?.traitDeclaration).toBe("Normal");
    expect(normal?.generatedSource).toBeUndefined();
  });
});

test("generic trait members follow supertraits in their defining scopes and nested function imports",async()=>{
  const source=`use renamed::api::{Child as Bound, Other, Parent};
    trait Holder { type Item: Bound; fn defaulted() { Self::Item::make(); } }
    trait Derived: Bound { fn other() { Self::SIZE; } }
    fn f<T: Bound>() { use renamed::api::Other as Bound; T::make(); T::SIZE; }
    fn ambiguous<A: Bound + Other>() { A::make(); A::SIZE; }
    fn qualified<Q: Bound>() { <Q as Bound>::make(); }
    fn outer() {
      use renamed::api::Child as Local;
      fn nested<N>() where N: Local { use renamed::api::Other as Local; N::make(); N::SIZE; }
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":"pub mod api; mod base;",
    "library/src/base.rs":"pub trait Origin { fn make(); const SIZE: usize; }",
    "library/src/api.rs":`pub use crate::base::Origin as Parent;
      pub trait Left: Parent {}
      pub trait Right: crate::base::Origin {}
      pub trait Child: Left + Right {}
      pub trait Other { fn make(); const SIZE: usize; }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    const base={file:join(root,"library/src/base.rs"),traitDeclaration:"Origin"};
    for(const expr of ["T::make","N::make","Self::Item::make"])
      expect(at(expr)).toMatchObject({...base,name:"make",kind:"fn"});
    for(const expr of ["T::SIZE","N::SIZE","Self::SIZE"])
      expect(at(expr)).toMatchObject({...base,name:"SIZE",kind:"const"});
    expect(()=>at("A::make")).toThrow("trait 方法不明確");
    expect(()=>at("A::SIZE")).toThrow("trait 關聯常數不明確");
    expect(at("<Q as Bound>")).toBeUndefined();
  });
});

test("rustc generic members trace imported supertraits and trait aliases on both architectures",async()=>{
  const root=join(process.cwd(),"compiler");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for(const [client,expr,kind,traitDeclaration,provider] of [
      ["rustc_trait_selection/src/traits/query/type_op/custom.rs","E::try_report_errors","fn","EngineError","rustc_infer/src/traits/engine.rs"],
      ["rustc_parse/src/parser/attr_wrapper.rs","R::SUPPORTS_CUSTOM_INNER_ATTRS","const","HasAttrs","rustc_ast/src/ast_traits.rs"],
      ["rustc_public_bridge/src/lib.rs","V::to_val","fn","IndexedVal","rustc_public_bridge/src/lib.rs"]
    ]) {
      const file=join(root,client),offset=(await Bun.file(file).text()).indexOf(expr);
      expect(idx.resolvePathAt(file,offset)).toMatchObject({
        name:expr.split("::")[1],kind,traitDeclaration,file:join(root,provider)
      });
    }
  }
});

test("associated where clauses use the signature imports and match the projected receiver",async()=>{
  const source=`use renamed::{Slot,Decode as Reader,Other};
    struct Wrapper<T>(T);
    impl<T: Slot> Wrapper<T> where T::Plain: Reader {
      fn run<'a>() where T::Item<'a>: Reader {
        use renamed::Other as Reader;
        T::Item::read();
        T::Plain::read();
        T::Missing::read();
      }
    }
    fn conflict<A: Slot>() where A::Plain: Reader + Other { A::Plain::read(); }
    fn unrelated<B: Slot,C: Slot>() where B::Plain: Reader { C::Plain::read(); }
    fn multiple<'a,'b,D: Slot>() where D::Item<'a>: Reader, D::Item<'b>: Other {
      D::Item::read(); D::Item::<'a>::read();
    }
    fn typed<E: Slot>() where E::Typed<u8>: Reader { E::Typed::read(); E::Typed::<u16>::read(); E::Typed::<u8>::read(); }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub trait Slot { type Plain; type Item<'a>; type Typed<T>; }
      pub trait Decode { fn read(); } pub trait Other { fn read(); }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    for(const expr of ["T::Item::read","T::Plain::read","D::Item::<'a>","E::Typed::<u8>"])
      expect(at(expr),expr).toMatchObject({file:join(root,"library/src/lib.rs"),traitDeclaration:"Decode",name:"read"});
    for(const expr of ["T::Missing","C::Plain","D::Item::read","E::Typed::read","E::Typed::<u16>"])
      expect(at(expr),expr).toBeUndefined();
    expect(()=>at("A::Plain::read")).toThrow("trait 方法不明確");
  });
});

test("rustc metadata resolves a lifetime-dependent Value decoder through the method where clause",async()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_metadata/src/rmeta/decoder.rs");
  const offset=(await Bun.file(file).text()).indexOf("T::Value::decode");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    expect(idx.resolvePathAt(file,offset)).toMatchObject({
      name:"decode",kind:"fn",traitDeclaration:"Decodable",file:join(root,"rustc_serialize/src/serialize.rs")
    });
  }
});

test("projected blanket methods require every bound, implicit Sized and a visible extension trait",async()=>{
  const source=`use renamed::Cache;
    fn hidden<A: Cache>() { A::Key::recover(); }
    fn check<B: Cache>() {
      use renamed::Recover as _;
      B::Key::recover();
      B::Partial::recover();
      B::Wrong::recover();
      B::Unsized::recover();
      B::Key::unproven();
    }
    fn conflict<C: Cache>() {
      use renamed::{Recover as R,Another};
      C::Key::recover();
    }`;
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`pub trait Debug {} pub trait Hash {}
      mod other { pub trait Hash {} }
      pub trait Combined = Debug + Hash;
      pub trait Key: Combined {}
      pub trait Cache {
        type Key: Key;
        type Partial: Debug;
        type Wrong: Debug + other::Hash;
        type Unsized: ?Sized + Combined;
      }
      pub trait Recover<'a> { fn recover(); fn unproven(); }
      pub trait Another { fn recover(); }
      mod rules {
        use crate::{Hash as H, Debug as D, Recover, Another};
        impl<'a, T> Recover<'a> for T where T: H + D, { default fn recover() {} }
        impl<T> Another for T where T: D { fn recover() {} }
      }`,
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
    const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
    expect(at("B::Key::recover")).toMatchObject({file:join(root,"library/src/lib.rs"),traitDeclaration:"Recover",name:"recover"});
    for(const expr of ["A::Key","B::Partial","B::Wrong","B::Unsized","B::Key::unproven"])
      expect(at(expr),expr).toBeUndefined();
    expect(()=>at("C::Key")).toThrow("trait 方法不明確");
  });
});

test.skipIf(!existsSync("../rust/library/std/src/prelude/mod.rs"))("rustc query keys satisfy both blanket bounds on DepNodeKey",async()=>{
  const root=join(process.cwd(),"compiler"),lib=join(root,"../../rust/library");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch,"linux"),undefined,lib);
    for(const module of ["execution","incremental"]) {
      const file=join(root,"rustc_query_impl/src/"+module+".rs");
      const offset=(await Bun.file(file).text()).indexOf("C::Key::try_recover_key");
      expect(idx.resolvePathAt(file,offset)).toMatchObject({
        name:"try_recover_key",kind:"fn",traitDeclaration:"DepNodeKey",file:join(root,"rustc_middle/src/dep_graph/dep_node_key.rs")
      });
    }
  }
});

test("positioned attribute and derive imports check macro kinds, cfg, aliases and lexical scope",async()=>{
  const source=`use renamed::{observe as trace,Build};
    #[trace(fields(value = T::call()))] fn run<T>() {}
    #[derive(Clone, renamed::Build, Build)] struct Record;
    #[derive_const(::renamed::Build)] struct Constant;
    #[cfg_attr(target_arch="x86_64", trace(x64))] fn on_x64() {}
    #[cfg(target_arch="aarch64")] #[renamed::observe(arm)] fn on_arm() {}
    #[Build] fn wrong_kind() {}
    #[derive(trace)] struct Wrong;
    #[renamed::ordinary] fn wrong_call() {}
    fn outer() { use renamed::observe as local; #[local] fn inner() {} }
    #[local] fn outside() {}`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`#[proc_macro_attribute] pub fn observe(args: TokenStream, item: TokenStream) -> TokenStream { item }
      #[proc_macro_derive(Build)] pub fn build(input: TokenStream) -> TokenStream { input }
      #[proc_macro] pub fn ordinary(input: TokenStream) -> TokenStream { input }`,
    "library/Cargo.toml":library+'\n[dependencies]\nmacros={path="../macros"}',
    "library/src/lib.rs":"pub use macros::{observe,Build,ordinary};",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    for(const arch of ["arm64","x64"]) {
      const idx=moduleIndex(root,out,hostCfg(arch)),file=join(root,"demo/src/lib.rs");
      const at=(text:string)=>idx.resolvePathAt(file,source.indexOf(text));
      const provider={file:join(root,"macros/src/lib.rs"),kind:"macro"};
      for(const expr of ["trace(fields","local] fn inner",arch==="arm64"?"renamed::observe(arm":"trace(x64"])
        expect(at(expr),expr).toMatchObject({...provider,name:"observe"});
      for(const expr of ["renamed::Build","Build)]","::renamed::Build"])
        expect(at(expr),expr).toMatchObject({...provider,name:"Build"});
      for(const expr of ["T::call","Build] fn","trace)]","renamed::ordinary","local] fn outside",arch==="x64"?"renamed::observe(arm":"trace(x64"])
        expect(at(expr),expr).toBeUndefined();
    }
  });
});

test("LLVM declarative derives and SSA proc derives resolve in the macro namespace",async()=>{
  const root=join(process.cwd(),"compiler");
  await fixture({"../syn.rs":`#[macro_export] macro_rules! decl_derive {
    ([$name:ident $($extra:tt)*] => $(#[$attr:meta])* $inner:path) => {
      #[proc_macro_derive($name $($extra)*)] pub fn $name() {}
    };
  }`},async(_,out)=>{
    const macros=new Map([["synstructure",{file:join(out,"../syn.rs")}]]);
    for (const arch of ["arm64","x64"]) {
      const idx=moduleIndex(root,out,hostCfg(arch),macros);
      for (const [path,name,provider] of [
        ["rustc_codegen_llvm/src/coverageinfo/mapgen.rs","TryFromU32","rustc_codegen_llvm/src/macros.rs"],
        ["rustc_codegen_ssa/src/diagnostics.rs","Diagnostic","rustc_macros/src/lib.rs"]
      ]) {
        const file=join(root,path),offset=(await Bun.file(file).text()).indexOf(name+")");
        expect(idx.resolvePathAt(file,offset)).toMatchObject({file:join(root,provider),name,kind:"macro"});
      }
    }
  });
});

test("builtin attribute and derive macros follow the active registry, prelude and import shadows",async()=>{
  const source=`#![no_std]
    use core::Build as Make;
    #[derive(Build, Make, Mark, Unknown)] struct Item;
    #[Mark] fn marked() {}
    #[Build] fn invalid() {}
    mod hidden {
      #![no_implicit_prelude]
      #[derive(Build)] struct Hidden;
    }
    mod shadow {
      use crate::ordinary as Build;
      #[derive(Build)] struct Shadow;
    }
    pub macro ordinary() {}`;
  await fixture({
    "app/Cargo.toml":manifest,"app/src/lib.rs":source,
    "registry/Cargo.toml":manifest.replace("demo","rustc_builtin_macros"),
    "registry/src/lib.rs":`fn unrelated() { register_derive! { Unknown: other, } }
      fn register_builtin_macros() {
        register_attr! { Mark: handler::Attr { flag: true, other: false }, }
        register_derive! { Build: handler::build, }
      }`,
    "../sys/core/Cargo.toml":manifest.replace("demo","core"),
    "../sys/core/src/lib.rs":`pub mod prelude { pub mod rust_2024 { pub use crate::{Build, Mark, Unknown}; } }
      #[rustc_builtin_macro] pub macro Build($item:item) {}
      #[rustc_builtin_macro] pub macro Mark($item:item) {}
      #[rustc_builtin_macro] pub macro Unknown($item:item) {}`
  },async(root,out)=>{
    const file=join(root,"app/src/lib.rs"),lib=join(root,"../sys");
    const index=moduleIndex(root,out,hostCfg("arm64"),undefined,lib);
    const at=(text:string)=>index.resolvePathAt(file,source.indexOf(text));
    for (const expr of ["Build, Make","Make, Mark"])
      expect(at(expr),expr).toMatchObject({name:"Build",kind:"macro",file:join(lib,"core/src/lib.rs")});
    expect(at("Mark] fn")).toMatchObject({name:"Mark",kind:"macro"});
    for(const expr of ["Mark, Unknown","Unknown)]","Build] fn","Build)] struct Hidden","Build)] struct Shadow"])
      expect(at(expr),expr).toBeUndefined();
  });
});

test.skipIf(!existsSync("../rust/library/core/src/clone.rs"))("LLVM mixed derive list resolves standard and local macros on ARM64 and x64",async()=>{
  const root=join(process.cwd(),"compiler"),lib=join(root,"../../rust/library");
  const file=join(root,"rustc_codegen_llvm/src/coverageinfo/mapgen.rs"),source=readFileSync(file,"utf8");
  const start=source.indexOf("#[derive(");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch,"linux"),undefined,lib);
    for(const [name,provider] of Object.entries({derive:"macros/mod.rs",Clone:"clone.rs",Copy:"marker.rs",Debug:"fmt/mod.rs",PartialEq:"cmp.rs",Eq:"cmp.rs",PartialOrd:"cmp.rs",Ord:"cmp.rs",TryFromU32:""})) {
      const offset=start+source.slice(start).search(new RegExp("\\b"+name+"\\b"));
      expect(idx.resolvePathAt(file,offset),name).toMatchObject({name,kind:"macro",
        file:provider ? realpathSync(join(lib,"core/src",provider)) : join(root,"rustc_codegen_llvm/src/macros.rs")});
    }
  }
});

test("attribute input candidates keep proc macro and declaration evidence separate from expansion",async()=>{
  const source=`use macros::observe as audit;
    use crate::api::Read as Bound;
    mod api { pub trait Read { fn describe(); } pub trait Other { fn describe(); } }
    #[audit(fields(name = %T::describe()))]
    pub(crate) fn direct<T: Bound>() { use crate::api::Other as Bound; }
    #[cfg_attr(target_arch="x86_64", macros::observe(value=U::describe()))]
    fn gated<U>() where U: Bound {}
    fn outer() {
      use crate::api::Other as Local;
      use macros::observe as inner;
      #[inner(value = V::describe())] fn nested<V: Local>() {}
    }
    #[macros::ordinary(W::describe())] fn wrong<W: Bound>() {}
    #[absent(A::describe())] fn missing<A: Bound>() {}
    #[audit(B::missing())] fn unknown<B: Bound>() {}
    #[audit(C::describe())] struct Record<C: Bound>(C);
    fn plain<D: Bound>() { D::describe(); }`;
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":`#[proc_macro_attribute] pub fn observe(args: TokenStream, item: TokenStream) -> TokenStream { item }
      #[proc_macro] pub fn ordinary(input: TokenStream) -> TokenStream { input }`,
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}',
    "demo/src/lib.rs":source
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs");
    for(const arch of ["arm64","x64"]) {
      const idx=moduleIndex(root,out,hostCfg(arch));
      const at=(s:string)=>idx.resolveAttributeInputAt(file,source.indexOf(s));
      const attribute={file:join(root,"macros/src/lib.rs"),name:"observe"};
      const candidate={file,traitDeclaration:"Read",name:"describe"};
      expect(at("T::describe")).toMatchObject({fn:"direct",path:["T","describe"],attribute,candidate});
      expect(idx.resolvePathAt(file,source.indexOf("T::describe"))).toBeUndefined();
      if (arch==="x64") expect(at("U::describe")).toMatchObject({fn:"gated",attribute,candidate});
      else expect(at("U::describe")).toBeUndefined();
      expect(at("V::describe")).toMatchObject({fn:"nested",attribute,candidate:{...candidate,traitDeclaration:"Other"}});
      for(const expr of ["W::describe","A::describe","B::missing","C::describe","D::describe"])
        expect(at(expr),expr).toBeUndefined();
    }
  });
});

test("generic member audit collects declared type parameters without lifetimes, constants or nested arguments",()=>{
  const names=genericParameterNames(rustTokens(`
    struct Context<'a, Backend: Pair<One, Two>, const SIZE: usize>(&'a Backend);
    trait Work<#[cfg(unix)] Worker> {}
    impl<Engine> Work<Engine> for Context<'_, Engine, 2> {}
    fn visit<α, r#type, Node: Fn(Item, usize) -> Value>() {}
    type View<Output = usize> = Option<Output>;
  `));
  expect([...names]).toEqual(["Backend","Worker","Engine","α","type","Node","Output"]);
});

test("nested item macros replay a forwarded block under its call-site helper and respect discarded inputs",async()=>{
  const source=`trait First { fn run(); }
    trait Second { fn run(); }
    macro_rules! helper { ($block:block) => { fn one<V: First>() $block }; }
    macro_rules! outer { () => { helper!({ V::run() }); }; }
    outer!();
    macro_rules! helper { ($block:block) => { fn two<V: Second>() $block }; }
    outer!();
    macro_rules! helper { ($block:block) => { fn ignored() {} }; }
    outer!();`;
  await fixture({"Cargo.toml":manifest,"src/lib.rs":source},async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"src/lib.rs");
    const rows=idx.resolveMacroPathsAt(file,source.indexOf("V::run"));
    expect(rows.map(row=>row.item?.traitDeclaration)).toEqual(["First","Second"]);
    expect(rows.map(row=>row.callOffset)).toEqual([source.indexOf("outer!()"),source.indexOf("outer!()",source.indexOf("fn two"))]);
  });
});

test("nested AST visitor macros retain the immutable and mutable caller's VisitorResult bounds",()=>{
  const root=join(process.cwd(),"compiler"),file=join(root,"rustc_ast/src/visit.rs");
  const source=readFileSync(file,"utf8");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    for(const [prefix,count] of [["macro_rules! impl_visitable_noop",23],["macro_rules! generate_list_visit_fns",13],["self: MethodCall,",2]] as const) {
      const offset=source.indexOf("V::Result::output()",source.indexOf(prefix));
      const rows=idx.resolveMacroPathsAt(file,offset);
      expect(rows.length,prefix).toBe(count);
      expect(rows.every(row=>row.item?.traitDeclaration==="VisitorResult" && row.item.name==="output"),prefix).toBe(true);
      if (count===2) expect(new Set(rows.map(row=>row.callOffset!==undefined ? file : row.caller))).toEqual(new Set([file,join(root,"rustc_ast/src/mut_visit.rs")]));
    }
  }
});

test("generic declaration headers resolve imported projections before the body begins",async()=>{
  const source=`use renamed::Source as Input;
    trait Parent { type Kind; }
    trait Child<F: Input>: Parent<Kind=F::Item> {}
    struct Tuple<T: Input>(T::Item);
    struct Named<U> where U: Input { member: U::Item }
    enum Either<V: Input> { One(V::Item), None }
    struct W;
    impl<X> Parent for Wrapper<X> where X: Input, X::Item: Clone {
      type Kind = X::Item;
    }
    struct Wrapper<X>(X);
    struct Y;
    impl Y { fn make() {} }
    struct Shadow<Y> { field: Y::make }
    fn nested() {
      use renamed::Source as Here;
      trait Inner<A: Here>: Parent<Kind=A::Item> {}
    }`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub trait Source { type Item; }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),idx=moduleIndex(root,out);
    for(const expr of ["F::Item","T::Item","U::Item","V::Item","X::Item","A::Item"])
      expect(idx.resolvePathAt(file,source.indexOf(expr)),expr).toMatchObject({
        file:join(root,"library/src/lib.rs"),name:"Item",kind:"type",traitDeclaration:"Source"
      });
    expect(idx.resolvePathAt(file,source.indexOf("Y::make"))).toBeUndefined();
  });
});

test("compiler trait arguments and higher-ranked impl predicates retain generic receivers",()=>{
  const root=join(process.cwd(),"compiler");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch,"linux"),undefined,undefined,[],undefined,undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
    for(const [path,expr,traitDeclaration,name] of [
      ["rustc_codegen_cranelift/example/issue-59326.rs","F::F","Framing","F"],
      ["rustc_public/src/unstable/convert/internal.rs","T::T<'tcx>:","RustcInternal","T"]
    ]) {
      const file=join(root,path),offset=readFileSync(file,"utf8").indexOf(expr);
      expect(idx.resolvePathAt(file,offset),path).toMatchObject({name,kind:"type",traitDeclaration});
    }
  }
});

test("bounds survive destructured arguments and absolute trait paths in forwarded item macros",async()=>{
  const source=`mod renamed { pub trait Read { type Value; } }
    struct Pair { a: u8, b: u8 }
    fn inspect<T: ::renamed::Read>(Pair { a, b }: Pair, x: T::Value) {}
    fn length<U: ::renamed::Read>(values: [u8; U::SIZE]) {}
    mod helpers;
    crate::helpers::emit!(Vec<(u8,u16)> : decode);`;
  const helpers=`macro_rules! emit {
    ($ty:ty : $method:ident) => {
      impl $ty {
        fn $method<D>() -> D::Value where D: ::renamed::Read { loop {} }
      }
    };
  }
  pub(crate) use emit;`;
  await fixture({
    "library/Cargo.toml":library,"library/src/lib.rs":"pub trait Read { type Value; const SIZE: usize; }",
    "demo/Cargo.toml":client,"demo/src/lib.rs":source,"demo/src/helpers.rs":helpers
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),idx=moduleIndex(root,out);
    const provider={file:join(root,"library/src/lib.rs"),traitDeclaration:"Read"};
    expect(idx.resolvePathAt(file,source.indexOf("T::Value"))).toMatchObject({...provider,name:"Value"});
    expect(idx.resolvePathAt(file,source.indexOf("U::SIZE"))).toMatchObject({...provider,name:"SIZE"});
    const rows=idx.resolveMacroPathsAt(join(root,"demo/src/helpers.rs"),helpers.indexOf("D::Value"));
    expect(rows.length).toBe(1);
    expect(rows[0].item).toMatchObject({...provider,name:"Value"});
  });
});

test("compiler generic projections retain solver parameters and list_fold type captures",()=>{
  const root=join(process.cwd(),"compiler");
  for(const arch of ["arm64","x64"]) {
    const idx=moduleIndex(root,"output",hostCfg(arch));
    const solver=join(root,"rustc_next_trait_solver/src/solve/eval_ctxt/mod.rs");
    const input=readFileSync(solver,"utf8");
    const offset=input.indexOf("I::Ty",input.indexOf("fn should_rerun_after_erased_canonicalization"));
    expect(idx.resolvePathAt(solver,offset)).toMatchObject({name:"Ty",traitDeclaration:"Interner"});
    const fold=join(root,"rustc_middle/src/ty/structural_impls.rs"),s=readFileSync(fold,"utf8");
    const rows=idx.resolveMacroPathsAt(fold,s.indexOf("F::Error",s.indexOf("macro_rules! list_fold")));
    expect(rows.length).toBe(6);
    expect(rows.every(row=>row.item?.name==="Error" && row.item.traitDeclaration==="FallibleTypeFolder")).toBe(true);
  }
});

test("derive quote generic projections resolve bound_impl and gen_impl in the receiving crate",async()=>{
  const source=`#[proc_macro_derive(Walk)]
    pub fn entry(input: TokenStream) -> TokenStream {
      helper::MacroResult::into_stream(visit(input))
    }
    #[proc_macro_derive(Render)]
    pub fn render_entry(input: TokenStream) -> TokenStream {
      helper::MacroResult::into_stream(render(input))
    }
    fn visit(s: synstructure::Structure<'_>) -> TokenStream {
      let unrelated=quote! { fn skip<A: crate::Provider>() -> A::Value {} };
      s.bound_impl(quote!(crate::Walk), quote! {
        fn run<V: crate::Provider>(&self) -> V::Value { loop {} }
        fn skip<X: #unknown>(&self) -> X::Value { loop {} }
      })
    }
    fn render(s: synstructure::Structure<'_>) -> TokenStream {
      s.gen_impl(quote! {
        gen impl<W> crate::Render<W> for @Self where W: crate::Provider {
          fn run(&self) -> W::Value { loop {} }
        }
      })
    }`;
  const files:Record<string,string>={
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":source
  };
  for (const name of ["First","Second"]) {
    files[name+"/Cargo.toml"]=manifest.replace("demo",name.toLowerCase())+'\n[dependencies]\nmacros={path="../macros"}';
    files[name+"/src/lib.rs"]=`use macros::{Walk,Render}; pub trait ${name} { type Value; }
      pub use ${name} as Provider;
      #[derive(Walk,Render)] struct Example;`;
  }
  await fixture(files,async(root,out)=>{
    const idx=moduleIndex(root,out),file=join(root,"macros/src/lib.rs");
    const at=(expr:string,caller?:string)=>idx.resolveQuotePathsAt(file,source.indexOf(expr),caller);
    for(const expr of ["V::Value","W::Value"]) {
      expect(at(expr).map(x=>x.item?.traitDeclaration).sort()).toEqual(["First","Second"]);
      const caller=join(root,"First/src/lib.rs"),rows=at(expr,caller);
      expect(rows.length).toBe(1);
      expect(rows[0]).toMatchObject({caller,receiver:"Example",item:{file:caller,name:"Value",kind:"type",traitDeclaration:"First"}});
    }
    expect(at("A::Value")).toEqual([]);
    expect(at("X::Value")).toEqual([]);
  });
});

test("generic member reports keep partial template failures and attribute candidates out of confirmed counts",async()=>{
  await fixture({
    "macros/Cargo.toml":manifest.replace("demo","macros")+'\n[lib]\nproc-macro=true',
    "macros/src/lib.rs":"#[proc_macro_attribute] pub fn audit(args: TokenStream, item: TokenStream) -> TokenStream { item }",
    "demo/Cargo.toml":manifest+'\n[dependencies]\nmacros={path="../macros"}',
    "demo/src/lib.rs":`trait Work { fn go(); } trait Missing {}
      #[macros::audit(T::go())] fn direct<T: Work>() { T::go(); }
      macro_rules! partial {
        ($method:ident, $bound:ident) => { fn $method<T: $bound>() { T::go(); } };
      }
      partial!(first, Work);
      partial!(second, Missing);
      macro_rules! full {
        ($method:ident) => { fn $method<T: Work>() { T::go(); } };
      }
      full!(third);
      full!(fourth);`
  },async(root)=>{
    const run=Bun.spawnSync([process.execPath,join(import.meta.dir,"callback-audit.ts"),"--generic-members","--expansions","--json"],
      {cwd:join(root,"..")});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    const report=JSON.parse(run.stdout.toString());
    expect(report).toMatchObject({total:4,located:1,missing:3,
      genericCoverage:{direct:1,expanded:1,attributeCandidates:1,unresolved:1},
      expansions:{templates:2,total:4,located:3}});
    expect(report.attributeInputs[0]).toMatchObject({attribute:"audit",fn:"direct",traitDeclaration:"Work"});
  });
});

test("attribute field evidence follows the parsed option and resolves the quoted macro in the consuming crate",async()=>{
  const source=`use attrs::record as log;
    trait Query { fn label(); }
    #[log(tags(other = "🦀", display = %T::label()))] fn inspect<T: Query>() {}
    #[log(tags(display = wrap(U::label())))] fn nested<U: Query>() {}`;
  const parser=`pub struct Options { pub tags: Option<Tags> }
    impl Parse for Options {
      fn parse(input: ParseStream) -> Result<Self> {
        let mut data = Self::default();
        data.tags = Some(input.parse()?);
        Ok(data)
      }
    }
    pub struct Tags(Punctuated<Tag, Token![,]>);
    impl Parse for Tags {
      fn parse(input: ParseStream) -> Result<Self> {
        let _ = input.parse::<kw::tags>();
        let content;
        syn::parenthesized!(content in input);
        let entries = content.parse_terminated(Tag::parse, Token![,])?;
        Ok(Self(entries))
      }
    }
    impl ToTokens for Tags { fn to_tokens(&self, tokens: &mut TokenStream) { self.0.to_tokens(tokens) } }
    struct Tag { name: Ident, expr: Option<Expr>, mode: Kind }
    impl Parse for Tag {
      fn parse(input: ParseStream) -> Result<Self> {
        let name=input.parse()?;
        let expr=if input.peek(Token![=]) {
          input.parse::<Token![=]>()?;
          if input.peek(Token![%]) { input.parse::<Token![%]>()?; }
          Some(input.parse()?)
        } else { None };
        Ok(Self { name, expr, mode: Kind::Display })
      }
    }
    impl ToTokens for Tag {
      fn to_tokens(&self, tokens: &mut TokenStream) {
        if let Some(ref v)=self.expr {
          let key=&self.name;
          let mode=&self.mode;
          tokens.extend(quote! { #key = #mode #v })
        }
      }
    }`;
  const emitter=`use crate::options::Options;
    pub fn emit(data: Options) -> TokenStream {
      let meta=&data.tags;
      quote!(::runtime::capture!(#meta))
    }`;
  for(const change of ["original","discard","other","ordinary","wrong-key","wrong-type"]) {
    await fixture({
      "attrs/Cargo.toml":manifest.replace("demo","attrs")+'\n[lib]\nproc-macro=true',
      "attrs/src/lib.rs":`mod options; mod render;
        #[proc_macro_attribute] pub fn record(data: TokenStream, item: TokenStream) -> TokenStream {
          let data=syn::parse_macro_input!(data as options::Options);
          render::emit(data)
        }`,
      "attrs/src/options.rs":change==="discard" ? parser.replace("#v }","0 }") : parser,
      "attrs/src/render.rs":change==="other" ? emitter.replace("#meta","#unused") :
        change==="wrong-key" ? emitter.replace("data.tags","data.unknown") :
        change==="wrong-type" ? emitter.replace("use crate::options::Options;","struct Options;") : emitter,
      "library/Cargo.toml":library,
      "library/src/lib.rs":change==="ordinary" ? "pub fn capture() {}" : "#[macro_export] macro_rules! capture { ($($t:tt)*) => {} }",
      "demo/Cargo.toml":manifest+'\n[dependencies]\nattrs={path="../attrs"}\nruntime={package="library",path="../library"}',
      "demo/src/lib.rs":source
    },async(root,out)=>{
      const idx=moduleIndex(root,out),file=join(root,"demo/src/lib.rs");
      const at=(name:string)=>idx.resolveAttributeInputAt(file,source.indexOf(name));
      const input=at("T::label");
      expect(input?.candidate.traitDeclaration).toBe("Query");
      expect(at("U::label")?.forwarding).toBeUndefined();
      if(change==="original") expect(input?.forwarding).toMatchObject({
        parser:join(root,"attrs/src/options.rs"),emitter:join(root,"attrs/src/render.rs"),
        group:"tags",key:"display",sigil:"%",expression:["T","::","label","(",")"],
        list:"Tags",entry:"Tag",slot:"expr",path:["","runtime","capture"],chain:["record","emit"],
        consumer:{file:join(root,"library/src/lib.rs"),name:"capture",kind:"macro"}
      });
      else expect(input?.forwarding,change).toBeUndefined();
    });
  }
});

test("macro rule imports follow defining crates and forwarded tokens without selecting sibling arms",async()=>{
  await fixture({
    "library/Cargo.toml":library,
    "library/src/lib.rs":`
      pub mod inner { pub trait Action {} pub struct Kind; pub fn log() {} struct Secret; }
      #[macro_export] macro_rules! outer {
        () => {{ use $crate::inner::{Kind as Alias, log}; }};
        ($($args:tt)+) => {{
          use $crate::inner::Action as _;
          #[cfg(target_arch="aarch64")] use $crate::inner::Kind;
          quote! { use $crate::inner::Ignored; }
          $crate::helper!($($args)*);
        }};
      }
      #[macro_export] macro_rules! helper {
        ($($args:tt)*) => {{ use $crate::inner::Secret; $crate::outer!($($args)*); }};
      }`,
    "demo/Cargo.toml":client,
    "demo/src/lib.rs":"pub mod inner { pub struct Action; pub struct Secret; } use renamed::outer as imported;"
  },async(root,out)=>{
    const file=join(root,"demo/src/lib.rs"),provider=join(root,"library/src/lib.rs");
    for(const arch of ["aarch64","x86_64"]) {
      const idx=moduleIndex(root,out,new Set([`target_arch=${arch}`]));
      const rows=idx.resolveMacroRuleImports(file,["imported"]);
      expect(rows).toEqual(idx.resolveMacroRuleImports(file,["renamed","outer"]));
      expect(rows?.map(r=>[r.rule,r.local])).toEqual([[1,"Alias"],[1,"log"],[2,"_"],
        ...(arch==="aarch64"?[[2,"Kind"]]:[]),[1,"Secret"]]);
      expect(rows?.[2]).toMatchObject({provider,kind:"trait",path:["$crate","inner","Action"]});
      expect(rows?.at(-1)?.provider).toBeUndefined();
      expect(rows?.at(-1)?.error).toBeDefined();
    }
  });
});
