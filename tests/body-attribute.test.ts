import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const attrSource=readFileSync(join(import.meta.dir,"../compiler/rustc_attr_ir/src/lib.rs"),"utf8");
const macro=attrSource.match(/#\[macro_export\]\nmacro_rules! find_attr \{[^]+?\n\}/)![0];
const attributes=`
pub enum AttributeKind { Hidden, Named{ number:u32 }, Flag(u32), Test }
pub enum Attribute { Parsed(AttributeKind), Tool{ name:u32 }, DeriveHelper(u32) }
pub trait HasAttrs<'r,C> { fn get_attrs(self, tcx:&C)->&'r [crate::Attribute]; }
`+macro;
const model=`
use rustc_attr_ir::Attribute;
pub struct Context<'r> { pub items:&'r [Attribute], pub empty:&'r [Attribute] }
pub struct Bundle<'r> { pub key:keys::Key, pub context:Context<'r> }
impl<'q> rustc_attr_ir::HasAttrs<'q,Context<'q>> for keys::Key {
    fn get_attrs(self,tcx:&Context<'q>)->&'q [Attribute] { if self.0==0 { tcx.items } else { tcx.empty } }
}
impl<'r> Context<'r> {
    pub fn hir_krate_attrs(self)->&'r [Attribute] { self.items }
}`;
const source=`
use keys::Key;
use context::{Bundle,Context};
use rustc_attr_ir::{Attribute,find_attr};
pub fn hidden(tcx:Context<'_>,id:Key)->bool { find_attr!(tcx,id,Hidden) }
pub fn named(tcx:Context<'_>,id:Key)->bool { find_attr!(tcx,id,Named { .. }) }
pub fn flag(tcx:Context<'_>,id:Key)->bool { find_attr!(tcx,id,Flag(_)) }
pub fn crate_attr(tcx:Context<'_>)->bool { find_attr!(tcx,crate,Test) }
pub fn has_flag(items:&[Attribute])->bool { find_attr!(items,Flag(..)) }
pub fn has_test(items:&[Attribute])->bool { find_attr!(items,Test) }
pub fn ordered(t:Bundle<'_>,active:bool)->bool { active && find_attr!(t.context,t.key,Hidden) }
`;
function fixture(dir:string,program=source,m=model,api=attributes,arch="arm64"){
  const base=join(dir,"compiler"),out=join(dir,arch);
  function crate(name:string,body:string,deps:string[]){
    const folder=join(base,name);
    mkdirSync(join(folder,"src"),{recursive:true});
    writeFileSync(join(folder,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="0.1.0"\nedition="2024"\n[dependencies]\n'+
      deps.map(d=>d+'={path="../'+d+'"}').join("\n")+"\n");
    const file=join(folder,"src","lib.rs");
    writeFileSync(file,body);
    return file;
  }
  crate("rustc_attr_ir",api,[]);
  crate("keys","pub struct Key(pub u32);",[]);
  crate("context",m,["keys","rustc_attr_ir"]);
  const file=crate("caller",program,["keys","rustc_attr_ir","context"]);
  const index=moduleIndex(base,out,hostCfg(arch,"linux")),target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true);
  return {index,out,file,target,emit:()=>bodyModule(rustTokens(program,true),r.recordIndex!(),r)};
}
test("verified find_attr selects parsed variants via list, crate and third-crate HasAttrs",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attributes-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,target,emit}=fixture(dir,source,model,attributes,arch);
      const code=emit();
      expect(code).toContain("find_attr(tcx, id, Hidden)");
      expect(code).toContain("find_data_attr(tcx, id, a => a.tag === Flag)");
      expect(code).toContain("const Named = 1;");
      expect(code).toContain('find_crate_attr(tcx, "crate", Test)');
      expect(code).toContain("has_list_attr(items, Test)");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const input=await Bun.file(join(out,"caller/src/@lib.d.ts")).text();
      expect(input).toContain("get_attrs<$r>(tcx: Context<$r>): ReadonlyArray<Attribute>;");
      expect(input).toContain('export type Attribute = import("@rc2ts/compat").ParsedAttribute;');
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {hidden,named,flag,crate_attr,has_flag,has_test,ordered} from "./caller/src/lib";
import type {Attribute} from "./caller/src/@lib";
const attrs:Attribute[]=[{tag:1},{tag:2},{tag:0,v0:0},{tag:0,v0:{tag:1}},{tag:0,v0:{tag:2}},{tag:0,v0:3}];
const context={items:attrs,empty:attrs.slice(0,2),hir_krate_attrs(){return this.items;}};
let calls=0;
class Key {
    constructor(private readonly index:number){}
    get_attrs(cx:{hir_krate_attrs():readonly Attribute[]}){
        calls++;
        if(cx!==context)throw Error("identity");
        return this.index===0?context.items:context.empty;
    }
}
const key=new Key(0),empty=new Key(1);
if(!hidden(context,key)||!named(context,key)||!flag(context,key))throw Error("parsed");
if(hidden(context,empty)||named(context,empty)||flag(context,empty))throw Error("unparsed");
if(calls!==6||!crate_attr(context)||!has_flag(attrs)||!has_test(attrs))throw Error("list");
if(has_flag([])||has_test(attrs.slice(0,5)))throw Error("absent");
if(has_flag([{tag:0,v0:2}])||has_test([{tag:0,v0:{tag:3}}]))throw Error("payload mismatch");
let order="";
const bundle={get key(){order+="k";return key;},get context(){order+="c";return context;}};
if(ordered(bundle,false)||!ordered(bundle,true)||order!=="kc"||Number(calls)!==7)throw Error("order");`);
      const a=auditProbe(dir,target,cfg);
      expect(a.causes).toBe(0);
      const built=buildProbe(dir,main,cfg);
      expect(built.causes).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.stderr.toString()).toBe("");
        expect(run.exitCode).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
test("attribute macro resolution follows a local alias and the configured enum order",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attr-alias-"));
  try{
    const api=attributes.replace("Hidden, Named","Before, Hidden, Named");
    const renamed=source.replace("Attribute,find_attr","Attribute,find_attr as lookup").replaceAll("find_attr!","lookup!");
    const code=fixture(dir,renamed,model,api).emit();
    expect(code).toContain("find_attr as lookup");
    expect(code).toContain("lookup(tcx, id, Hidden)");
    expect(code).toContain("const Hidden = 1;");
    expect(code).toContain("const Flag = 3;");
    expect(code).toContain("const Test = 4;");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("attribute lookup requires an exact expansion, source, payload shape and impl",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attr-invalid-"));
  try{
    for(const [part,replacement] of [
      ["id,Hidden","id,Hidden(..)"],["id,Hidden","id,Missing"],["id,Named { .. }","id,Named(_)"],
      ["items,Flag(..)","items,Flag"],["id,Flag(_)","id,Flag(..) if false"],
      ["items:&[Attribute]","items:&[Key]"],["id:Key","id:&Key"],
      ["pub fn hidden","pub const Hidden:u32=0; pub fn hidden"]
    ]){
      expect(fixture(dir,source.replace(part,replacement)).emit).toThrow(SyntaxError);
    }
    for(const [part,replacement] of [
      ["for keys::Key","for u32"],["tcx:&Context<'q>","tcx:&u32"],
      ["->&'q [Attribute]","->&'static [Attribute]"],
      ["hir_krate_attrs(self)","hir_krate_attrs(self, extra:u32)"],
      ["HasAttrs<'q,Context<'q>>","HasAttrs<'q,u32>"]
    ]){
      expect(fixture(dir,source,model.replace(part,replacement)).emit).toThrow(SyntaxError);
    }
    for(const [part,replacement] of [
      ["tcx:&C","tcx:C"],["break 'done Some($e)","return None"],
      ["Tool{ name:u32 }","Tool(u32)"],["Parsed(AttributeKind)","Parsed(u32)"],
      ["Flag(u32)","Flag(u32,u32)"],["$crate::HasAttrs::get_attrs","$crate::Other::get_attrs"]
    ]){
      expect(fixture(dir,source,model,attributes.replace(part,replacement)).emit).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
