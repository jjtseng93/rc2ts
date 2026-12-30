import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const upstream=`
pub struct Payload<V> {pub value:V}
type Inner<T> = Payload<T>;
type Hidden<T> = Inner<T>;
pub struct Inputs<T> {pub entry:Hidden<T>}
impl<T> Inputs<T>{
    pub fn read(&self)->&Hidden<T>{&self.entry}
}
pub struct View<'a,T>{pub item:&'a T}
type RefView<'b,V> = View<'b,V>;
pub struct Wrapped<'a,T>{pub view:RefView<'a,T>}
`;
const consumer=`
use crate::model::{Inputs,Wrapped};
pub fn field(v:&Inputs<i32>)->i32{v.entry.value}
pub fn method(v:&Inputs<i32>)->i32{v.read().value}
pub fn nested<'a>(v:&Wrapped<'a,i32>)->i32{*v.view.item}
`;
function setup(dir:string,model=upstream,source=consumer,arch="arm64"){
  const app=join(dir,"app"),out=join(dir,arch),file=join(app,"src/caller.rs");
  mkdirSync(join(app,"src"),{recursive:true});
  writeFileSync(join(app,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  writeFileSync(join(app,"src/lib.rs"),"pub mod model; pub mod caller;");
  writeFileSync(join(app,"src/model.rs"),model);
  writeFileSync(file,source);
  const index=moduleIndex(app,out,hostCfg(arch,"linux")),target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true);
  return {index,file,out,target,emit:()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)};
}
test("a public receiver projects the visible target of a private source alias",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-private-alias-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,index,out,target,emit}=setup(dir,upstream,consumer,arch);
      const code=emit();
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const contract=await Bun.file(join(out,"src/@caller.d.ts")).text();
      expect(contract).toContain("entry: Payload<T>");
      expect(contract).toContain("read(): Payload<T>");
      expect(contract).toContain("view: View<$a, T>");
      expect(contract).not.toMatch(/Hidden|Inner|RefView/);
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {field,method,nested} from "./src/caller";
class Input {
    readonly entry={value:6};
    read(){return this.entry;}
}
const a=new Input();
console.log(field(a),method(a),nested({view:{item:12}}));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("6 6 12\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("private nominal inputs, fields, direct imports and recursive aliases do not escape",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-private-alias-errors-"));
  try{
    for(const model of [
      upstream.replace("pub struct Payload","struct Payload"),
      upstream.replace("pub entry","entry"),
      upstream.replace("type Inner<T> = Payload<T>","type Inner<T> = Hidden<T>"),
      upstream.replace("type Hidden<T>","type Hidden<T:Copy>"),
      upstream.replace("type Inner<T> = Payload<T>","type Inner<T> = NeverDeclared<T>"),
    ])expect(setup(dir,model).emit).toThrow(SyntaxError);
    const direct="use crate::model::Hidden;pub fn get(v:Hidden<i32>)->i32{v.value}";
    expect(setup(dir,upstream,direct).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
