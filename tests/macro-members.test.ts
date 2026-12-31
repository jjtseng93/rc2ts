import {expect,test} from "bun:test";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyDeclaration} from "../src/body-declarations";
import {bodyModule} from "../src/body-emitter";
import {memberMacros,TraitMemberMacros} from "../src/macro-members";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {fileSimilarity} from "../src/similarity-review";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const model=String.raw`pub struct CapabilityToken;
macro_rules! declare_capability {
    () => {
        /// The reader must carry a token.
        #[doc(hidden)]
        fn __private_capability__(&self) -> crate::sealed::CapabilityToken;
    };
}
macro_rules! implement_capability {
    () => {
        fn __private_capability__(&self) -> crate::sealed::CapabilityToken {
            crate::sealed::CapabilityToken
        }
    };
}`;
const source=String.raw`pub trait Counting {
    declare_capability! {}
    fn advance(&mut self, n: u32) -> u32;
}
pub struct Counter { pub value: u32 }
impl Counting for Counter {
    implement_capability! {}
    fn advance(&mut self, n: u32) -> u32 {
        self.value += n;
        self.value
    }
}
pub struct Double { pub value: u32 }
impl Counting for Double {
    implement_capability! {}
    fn advance(&mut self, n: u32) -> u32 {
        self.value += n;
        self.value += n;
        self.value
    }
}`;

const parent="#[macro_use] mod sealed; pub mod consumer;";
async function setup(dir:string,arch="arm64",input=source,provider=model,lib=parent){
  const root=join(dir,"app"),out=join(dir,arch),file=join(root,"src/consumer.rs"),seal=join(root,"src/sealed.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="app"\nversion="0.1.0"\nedition="2024"\n');
  await Bun.write(join(root,"src/lib.rs"),lib);
  await Bun.write(seal,provider);
  await Bun.write(file,input);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),target=index.target(file),spec=index.target(seal);
  const define=()=>index.resolver(seal,spec,()=>undefined,true);
  const checked=()=>memberMacros(provider,rustTokens(provider),define().recordIndex);
  const render=()=>translate(provider,spec,define());
  const resolver=(body?:string)=>index.resolver(file,target,dep=>dep===seal?body:undefined,true);
  const emit=(body?:string)=>{
    const r=resolver(body);
    return bodyModule(rustTokens(input,true),r.recordIndex!(),r);
  };
  return {out,index,file,seal,target,spec,checked,render,resolver,emit};
}
function mixed(dir:string,entry:string,cfg:string|null,expected:string){
  const build=buildProbe(dir,entry,cfg);
  expect(build.causes,build.log).toBe(0);
  for(const cmd of [[process.execPath,entry],[build.probe]]){
    const run=Bun.spawnSync(cmd,{cwd:dir});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString().trimEnd()).toBe(expected);
  }
}

test("trait member macros coexist with mutable methods on different Rust classes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-markers-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {out,index,file,seal,target,spec,render,resolver,emit}=await setup(dir,arch);
      const code=render(),ts=translate(source,target,resolver(code));
      expect(fileSimilarity(seal,model,code).rawScore).toBeGreaterThanOrEqual(.6);
      expect(code).toContain("/// The reader must carry a token.");
      expect(code).toContain("// #[doc(hidden)]");
      expect(ts).toContain("interface Counting extends declare_capability");
      expect(emit(code)).toBe(ts);
      expect(ts.match(/\.call\(this\)/g)?.length).toBe(2);
      await Bun.write(spec,code);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[seal,code],[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      expect(auditProbe(dir,spec,cfg).causes).toBe(0);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      await Bun.write(entry,`import { crate$sealed$CapabilityToken } from "./src/sealed";
import { Counter, Double, type Counting } from "./src/consumer";
const counter: Counting=new Counter({value:2}), double: Counting=new Double({value:3});
const a=counter.__private_capability__(), b=double.__private_capability__();
console.log(a instanceof crate$sealed$CapabilityToken,counter.advance(3),counter.__private_capability__()!==a,counter.advance(2));
console.log(b instanceof crate$sealed$CapabilityToken,double.advance(3),double.__private_capability__()!==b,double.advance(2));`);
      mixed(dir,entry,cfg,"true 5 true 7\ntrue 9 true 13");
      const wrong=join(out,"wrong.ts");
      await Bun.write(wrong,`import type { declare_capability } from "./src/sealed";
const fake:declare_capability={__private_capability__(){return {}}};
console.log(fake);`);
      expect(()=>auditProbe(dir,wrong,cfg)).toThrow(/TS2322/);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("private marker paths, macro scope, pair identity and generated implementations must agree",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-markers-negative-"));
  try{
    const positive=await setup(dir),code=positive.render();
    expect(positive.emit(code)).toContain("__private_capability__");
    expect(positive.emit("// Generated by rc2ts.\n"+code)).toBe(positive.emit(code));
    const renamed=await setup(dir,"arm64","pub struct CapabilityToken; pub struct implement_capability;\n"+source);
    expect(renamed.emit(code)).toContain("implement_capability as $implement_capability");
    for(const invalid of [undefined,"",code.replace("new crate$sealed$CapabilityToken","{}"),code+"export const other=1;"]){
      expect(()=>positive.emit(invalid)).toThrow(SyntaxError);
    }
    for(const [from,to] of [
      ["pub struct CapabilityToken;","pub struct CapabilityToken(u32);"],
      ["pub struct CapabilityToken;","struct CapabilityToken;"],
      ["() =>","($x:tt) =>"],
      ["(&self)","(&mut self)"],
      ["fn __private_capability__","fn unrelated"],
      ["-> crate::sealed::CapabilityToken;","-> crate::other::CapabilityToken;"],
      ["crate::sealed::CapabilityToken\n","crate::wrong::CapabilityToken\n"],
      ["crate::sealed::CapabilityToken\n","panic!()\n"],
      ["#[doc(hidden)]","#[unsafe(no_mangle)]"]
    ]){
      expect(model).toContain(from);
      const bad=await setup(dir,"arm64",source,model.replace(from,to));
      expect(bad.checked(),to).toBeUndefined();
      expect(()=>bad.emit(code),to).toThrow(SyntaxError);
    }
    for(const lib of [
      "mod sealed; pub mod consumer;",
      "pub mod consumer; #[macro_use] mod sealed;",
      "#[macro_use] pub mod sealed; pub mod consumer;"
    ]){
      const slots=await setup(dir,"arm64",source,model,lib);
      expect(()=>slots.emit(code),lib).toThrow(SyntaxError);
    }
    for(const [from,to] of [
      ["implement_capability! {}",""],["implement_capability! {}","declare_capability! {}"],
      ["implement_capability! {}","implement_capability! {1}"],
      ["implement_capability! {}","implement_capability! {} implement_capability! {}"],
      ["declare_capability! {}","declare_capability! {} fn __private_capability__(&self);"],
      ["pub trait Counting","macro_rules! declare_capability { () => {} } pub trait Counting"],
      ["fn advance(&mut self, n: u32) -> u32 {","fn advance(&self, n: u32) -> u32 {"]
    ]){
      expect(source).toContain(from);
      const bad=await setup(dir,"arm64",source.replace(from,to));
      expect(()=>bad.emit(code),to).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);


test("the compiler's indexed trait declaration and both actual impl calls use the same private marker",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-thread-macros-"));
  try{
    const root=realpathSync(join(import.meta.dir,"../compiler"));
    const seal=join(root,"rustc_thread_pool/src/private.rs"),file=join(root,"rustc_thread_pool/src/registry.rs");
    const rs=await Bun.file(seal).text();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(root,out,hostCfg(arch,"linux"));
      const target=index.target(seal),resolver=index.resolver(seal,target,()=>undefined,true);
      const code=translate(rs,target,resolver);
      expect(fileSimilarity(seal,rs,code).rawScore).toBeGreaterThanOrEqual(.6);
      expect(code).toContain("/// This trait is private;");
      expect(code).toContain("readonly __rayon_private__: (this: object)");
      await Bun.write(target,code);
      expect(auditProbe(dir,target,null).causes).toBe(0);

      const ctx=index.resolver(file,index.target(file),dep=>dep===seal?code:undefined,true).recordIndex!();
      const scope=ctx.scope,links=new TraitMemberMacros(ctx,new Set());
      const tr=bodyDeclaration(scope.source().items.get("ThreadSpawn")!,{signaturesOnly:true});
      if(tr.kind!=="trait")throw SyntaxError("expected ThreadSpawn");
      const signature=links.declaration(tr,scope);
      expect(links.bases(signature)).toBe(" extends private_decl");
      for(const def of scope.source().implementations.filter(d=>d.row.includes("private_impl"))){
        const impl=bodyDeclaration(def,{signaturesOnly:true});
        if(impl.kind!=="impl")throw SyntaxError("expected an impl");
        links.implementation(signature,impl);
      }
      const local=[...links.generated("DefaultSpawn")],generic=[...links.generated("CustomSpawn")];
      expect(local.length).toBe(1);
      expect(generic.length).toBe(1);
      expect(links.publish()).toEqual(['import { type private_decl, private_impl } from "rustc_thread_pool/private";']);
      // Exercise the indexed mixins without pretending to implement thread
      // creation. Each typed call site has a concrete mutable receiver.
      const entry=join(out,"caller.ts");
      await Bun.write(entry,`import { type private_decl, private_impl, crate$private$PrivateMarker } from "./rustc_thread_pool/src/private";
interface Receiver${links.bases(signature)} { value:number; advance():number; }
class Local implements Receiver {
    value=0;
    advance(){return ++this.value;}
    ${local[0]}
}
class Generic<T> implements Receiver {
    value=0;
    constructor(readonly key:T){}
    advance(){this.value+=2;return this.value;}
    ${generic[0]}
}
const a:Receiver=new Local(), b:Receiver=new Generic("item");
console.log(a.__rayon_private__() instanceof crate$private$PrivateMarker,a.advance(),a.value);
console.log(b.__rayon_private__() instanceof crate$private$PrivateMarker,b.advance(),b.value);`);
      mixed(dir,entry,null,"true 1 1\ntrue 2 2");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
