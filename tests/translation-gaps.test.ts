import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {translationGaps} from "./translation-gaps";

test("failed modules expose multiple item and method blockers without promoting isolated output",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-gaps-test-"));
  try{
    const input=join(dir,"source"),stale=join(dir,"output/broken.ts");
    await Bun.write(stale,"// previous run");
    await Bun.write(join(input,"short.rs"),"pub struct Short;");
    await Bun.write(join(input,"inactive.rs"),'#[cfg(target_arch="aarch64")] pub fn arm() {}');
    await Bun.write(join(input,"accepted.rs"),'fn main() { println!("fully independent executable 🦀"); }');
    await Bun.write(join(input,"broken.rs"),`
      pub struct Number<T>(pub T);
      pub fn first<T>(input:Number<T>)->T { input.0 }
      #[cfg(target_arch="aarch64")] fn disabled() {}
      pub struct Problem(Missing);
      impl<X> BadTrait for Number<X> {
          type Output = Missing;
          fn work(&self) -> Missing { unreachable!() }
      }
      unknown_macro!();
    `);
    await Bun.write(join(input,"bytes.rs"),new Uint8Array([47,47,255]));
    const r=await translationGaps(input,"x64");
    expect(r.counts).toEqual({total:5,emitted:1,inactive:1,similarity:1,unsupported:2,scanErrors:1});
    expect(r.files.map(f=>f.file)).toEqual(["broken.rs","bytes.rs"]);
    expect(r.files[1].scanError).toContain("invalid UTF-8");
    const probes=r.files[0].items;
    expect(probes.map(p=>p.kind)).toEqual(["struct","fn","struct","impl Trait","macro"]);
    expect(probes[0].error).toBeUndefined();
    expect(probes[1].error).toBeUndefined();
    expect(probes[2].error).toContain("Missing");
    expect(probes[3].members?.map(p=>p.name)).toEqual(["Output","work"]);
    expect(r.items.total).toBe(5);
    expect(r.items.multiple).toBe(1);
    expect(r.members.total).toBe(2);
    expect(r.items.ranked.every(g=>g.files===1&&g.only===0)).toBeTrue();
    expect(await Bun.file(stale).text()).toBe("// previous run");
    expect(existsSync(join(input,"accepted.ts"))).toBeFalse();
  }finally{rmSync(dir,{recursive:true,force:true});}
},20_000);
test("a second probe isolates unused names without hiding a failed full-group import",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-gap-imports-"));
  try{
    await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="demo"\nversion="0.1.0"\nedition="2024"');
    await Bun.write(join(dir,"src/lib.rs"),"pub mod codes; pub mod data;");
    await Bun.write(join(dir,"src/codes.rs"),"pub enum Status { Pending, Complete, Disconnected, WrongInput }");
    await Bun.write(join(dir,"src/data.rs"),`use crate::codes::{Status as State, Unavailable};
      pub struct Request { pub state:State }
      pub struct Process { pub handle:Unavailable }
    `);
    const r=await translationGaps(dir,"arm64");
    const file=r.files.find(row=>row.file==="src/data.rs")!;
    expect(file.error).toBeTruthy();
    const [request,process]=file.items;
    expect(request.error).toBeTruthy();
    expect(request.focused).toEqual({error:undefined});
    expect(process.error).toBeTruthy();
    expect(process.focused?.error).toBeTruthy();
    expect(r.items.imports).toEqual({compared:2,unblocked:1,regressed:0});
  }finally{rmSync(dir,{recursive:true,force:true});}
},20_000);
