import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,relative} from "node:path";
import {tmpdir} from "node:os";
import {boundImpl} from "../src/associated-impl-bound";
import {moduleIndex} from "../src/modules";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const read=(file:string)=>readFileSync(file,"utf8");
const root=join(import.meta.dir,"../compiler");
const file=join(root,"rustc_type_ir/src/upcast.rs");

test("a blanket impl obtains a checked operation from its where clause",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-"));
  try{
    const out=join(dir,"output"),index=moduleIndex(root,out),entry=index.target(file);
    const r=index.resolver(file,entry,()=>undefined,true);
    const run=(source:string)=>boundImpl(rustTokens(source,true),r.recordIndex!);
    const rs=read(file),ts=translate(rs,entry,r);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(read(join(import.meta.dir,"../output",relative(out,entry)))).toEndWith(ts);
    expect(ts).toContain("function Upcast<I, T, U>(U: UpcastFrom<I, T, U>)");
    expect(ts).toContain("return this.U.upcast_from(self, interner);");
    expect(ts.indexOf("/// An `Into`")).toBeLessThan(ts.indexOf("/// A `From`"));
    await Bun.write(entry,ts);
    const {causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    const {Upcast,UpcastFrom}=await import(entry);
    const identity=Upcast(UpcastFrom());
    for(const value of [{name:"🌲"},null,false,0])expect(identity.upcast(value,1)).toBe(value);
    const converted=Upcast({upcast_from(from:{name:string},context:string){return context+from.name;}});
    expect(converted.upcast({name:"🦀"},"轉換 ")).toBe("轉換 🦀");
    const impl=rs.slice(rs.lastIndexOf("impl<"));
    expect(run(rs+"\n"+impl)).toBeUndefined();
    for(const [before,after] of [
      ["Upcast<I, U> for T","Upcast<I, U> for U"],["impl<I, T, U>","impl<I, T, U, V>"],
      ["Upcast<I, U> for T","Upcast<I> for T"],["U: UpcastFrom<I, T>","U: UpcastFrom<I, I>"],
      ["U: UpcastFrom<I, T>","U: UpcastFrom<I, U>"],["U: UpcastFrom<I, T>","U: UpcastFrom<T, I>"],
      ["U: UpcastFrom<I, T>","U: UpcastFrom<I, T> + Copy"],["U: UpcastFrom<I, T>,",""],
      ["U: UpcastFrom<I, T>","U: Other<I, T>"],["U: UpcastFrom<I, T>","U: UpcastFrom<T>"],
      ["U::upcast_from","T::upcast_from"],["U::upcast_from","U::unknown"],
      ["interner: I) -> U","interner: I) -> T"],["interner: I) -> U","interner: U) -> U"],
      ["upcast(self, interner: I) -> U","upcast(&self, interner: I) -> U"],
      ["upcast(self, interner: I) -> U","other(self, interner: I) -> U"],
      ["U::upcast_from(self, interner)","U::upcast_from(interner, self)"],
      ["U::upcast_from(self, interner)","U::upcast_from(self)"],
      ["U::upcast_from(self, interner)","U::upcast_from(self, interner); print!()"],
      ["upcast_from(from: T, _tcx: I)","upcast_from(from: T, _tcx: T)"],
      ["    from\n","    _tcx\n"],["impl<I, T, U>","#[test] impl<I, T, U>"],
    ]){
      expect(rs).toContain(before);
      expect(run(rs.replace(before,after)),after).toBeUndefined();
    }
    expect(run(rs)).toBe(ts);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("inline bounds, multiple operations and renamed generic arguments keep their Rust calls",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-"));
  try{
    const root=join(dir,"compiler"),base=join(root,"bridge"),file=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="bridge"\nversion="0.1.0"\nedition="2021"\n');
    const rs=`pub trait ConvertValue<Context, Target> {
    fn convert_left(self, context: Context) -> Target;
    fn convert_right(self, context: Context) -> Target;
}
impl<A, Value, Output: CreateValue<A, Value>> ConvertValue<A, Output> for Value {
    fn convert_left(self, context: A) -> Output {
        // 左側 🦉
        Output::create_left(context, self)
    }
    fn convert_right(self, context: A) -> Output {
        Output::create_right(self, context)
    }
}
pub trait CreateValue<K, V> {
    fn create_left(context: K, input: V) -> Self;
    fn create_right(input: V, context: K) -> Self;
}
impl<C, Data> CreateValue<C, Data> for Data {
    fn create_left(_context: C, source: Data) -> Self { source }
    fn create_right(source: Data, _context: C) -> Self { source }
}`;
    await Bun.write(file,rs);
    const index=moduleIndex(root,join(dir,"out")),entry=index.target(file),r=index.resolver(file,entry,()=>undefined,true);
    const ts=translate(rs,entry,r);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("Output: CreateValue<A, Value, Output>");
    expect(ts).toContain("// 左側 🦉");
    expect(ts).toContain("return this.Output.create_left(context, self)");
    expect(ts).toContain("return this.Output.create_right(self, context)");
    await Bun.write(entry,ts);
    const {causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    const {ConvertValue,CreateValue}=await import(entry);
    const value={id:42},direct=ConvertValue(CreateValue());
    expect(direct.convert_left(value,0)).toBe(value);
    expect(direct.convert_right(value,0)).toBe(value);
    const bridge=ConvertValue({
      create_left(n:number,t:string){return {text:n+t};},
      create_right(t:string,n:number){return {text:t+n};},
    });
    expect(bridge.convert_left("葉",1).text).toBe("1葉");
    expect(bridge.convert_right("葉",2).text).toBe("葉2");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("identity, lookup and membership providers agree in JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-"));
  try{
    const entry=join(import.meta.dir,"associated-impl-bound-aot.ts"),{probe,causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(command);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("✓ 轉換 🦀\ntrue");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
