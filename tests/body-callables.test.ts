import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const source=`
pub fn once(f:impl FnOnce(i32)->i32, input:i32)->i32 { f(input) }
pub fn repeat(mut f:impl FnMut(i32)->i32, input:i32)->i32 { f(input) + f(input) }
pub fn borrowed(f:&dyn Fn(i32)->i32,x:i32)->i32 { f(x) }
pub fn mut_ref(f:&mut dyn FnMut(i32)->i32,x:i32)->i32 { f(x) }
pub fn with_fn<T,F: FnOnce(T)->bool>(value:T, confirm:F)->bool { confirm(value) }
pub fn through<T,U>(arg:T,f:impl FnOnce(T)->U)->U { f(arg) }
pub fn project<T,U,F>(arg:T, transform:F)->U where F: FnOnce(T)->U { transform(arg) }
pub fn pick<F>(n:i32, mut f:F)->i32 where F: FnMut(i32)->i32 { f(fix(n)) }
fn fix(n:i32)->i32 { n + 1 }
pub fn exercise(n:i32)->i32 {
  let mut count=0;
  let a = once(|x| x+5, n);
  let b = repeat(|x| {count += 1; x + count},n);
  let c = if with_fn(n, |x| x>0) { through(n, |x| x + 7) } else { 0 };
  let d = project(n, |x| x * 2);
  let e = pick(n, |x| x - 3);
  a+b+c+d+e+count
}
pub fn shifted(offset:i32) -> impl Fn(i32)->i32 { move |x| x+offset }

pub fn captured(mut start:i32) -> impl FnMut(i32)->i32 {
    move |x| { start += x; start }
}
pub fn preserve(mut n:i32)->i32 {
    let use_once = move || n;
    n += 1;
    use_once() + n
}
`;
const runner=`
import {exercise,borrowed,mut_ref,shifted,captured,preserve} from "./lib";
console.log(exercise(4),exercise(-2),borrowed(x=>x+4,5));
let current=10;
console.log(mut_ref(x=>current+=x,5),current,shifted(5)(8));
const first=captured(7),second=captured(4);
console.log(first(2),first(4),second(6),preserve(5));
`;

function fixture(dir:string,rs:string,arch="arm64"){
  const root=join(dir,"root"),out=join(dir,arch),file=join(root,"lib.rs");
  writeFileSync(join(root,"Cargo.toml"),'[package]\nname="test_calls"\nedition="2024"\n[lib]\npath="lib.rs"\n');
  writeFileSync(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),dest=index.target(file);
  const resolve=index.resolver(file,dest,()=>undefined,true);
  return {ts:bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve),dest,index,file,out};
}
test("callback bounds retain generic returns, move captures and per-closure state",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-callbacks-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const arch of ["arm64","x64"]){
      const {ts,dest,index,file,out}=fixture(dir,source,arch);
      expect(ts).toContain("F extends (a0: T) => U");
      expect(ts).toContain("transform: F & ((a0: T) => U)");
      expect(ts).toContain("project(n, x => x * 2)");
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const entry=join(out,"main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("43 -4 9\n15 15 13\n9 13 10 11\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("callback kinds, arity, output and named where predicates are checked",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-callback-errors-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const bad of [
      "fn twice(f:impl FnOnce(i32)->i32)->i32 { f(0)+f(1) }",
      "fn locked(f:impl FnMut()->bool)->bool { f() }",
      "fn shared(f:&dyn FnMut()->i32)->i32 { f() }",
      "fn bad(f:impl FnOnce(i32)->bool)->bool { f() }",
      "fn bad<F>(f:F) -> i32 where F: FnOnce(i32)->bool { f(0) }",
      "fn bad<F>(f:F) -> i32 where F: FnOnce(i32)->i32 + Missing { f(0) }",
      "fn bad<F>(f:F) -> i32 where F: FnOnce(i32)->i32, F: Missing { f(0) }",
      "fn bad<F>(f:F) -> i32 where F: FnOnce(i32)->i32 { f(false) }",
      "struct FnOnce; fn bad(f:impl FnOnce()->i32)->i32{ f() }",
      "fn take(f:impl Fn()->i32)->i32{ f() } fn bad(f:impl FnOnce()->i32)->i32{take(f)}",
      "fn take(f:impl Fn()->i32)->i32{ f() } fn bad(mut n:i32)->i32{take(||{n+=1;n})}",
      "fn test<F:FnOnce(i32)->i32>(f:F)->i32{f(7)} fn caller()->i32 {test(|v| false)}"
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("boxed function aliases preserve dynamic iterator arguments and callable fields",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-boxed-callbacks-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    const input=`
      type NextFn<T> = Box<dyn Fn(&mut T,&mut dyn Iterator<Item=String>)->bool>;
      type Next<T> = NextFn<T>;
      pub struct Receiver<T>{pub handler:Next<T>}
      pub struct Fields { pub value:String }
      pub fn create()->Receiver<Fields>{
        Receiver {handler: Box::new(move |fields,args|{
          if let Some(arg)=args.next() {fields.value=arg;true} else {false}
        })}
      }
      pub fn accept<F: Fn(&mut Fields,&mut dyn Iterator<Item=String>)->bool+'static>(callback:F)->Next<Fields>{
        Box::new(callback)
      }
      pub fn apply(r:&Receiver<Fields>,out:&mut Fields, data:&mut dyn Iterator<Item=String>)->bool{
        (r.handler)(out,data)
      }
      pub fn invoke(f:&Next<Fields>,out:&mut Fields,args:&mut dyn Iterator<Item=String>)->bool{
        f(out,args)
      }
      pub fn init(values:Vec<String>)->Fields{
        let mut out = Fields { value:String::new() };
        let mut args=values.into_iter();
        let decoder=create();
        apply(&decoder,&mut out,&mut args);
        out
      }
    `;
    for(const bad of [
      input.replace("Item=String","Item=bool"),
      input.replace("move |fields,args|","move |fields|"),
      input.replace("callback:F","callback:bool"),
      input.replace("Fn(&mut Fields","FnOnce(&mut Fields"),
      input.replace("(r.handler)(out,data)","(r.handler)(out,out)"),
      input.replace("out:&mut Fields","out:&Fields"),
      input.replace("args.next()","args.no_such_method()"),
      input.replace("dyn Iterator","dyn IntoIterator"),
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
    for(const arch of ["arm64","x64"]){
      const {ts,dest,index,file,out}=fixture(dir,input,arch);
      expect(ts).toContain("(r.handler)(out, data)");
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(entry,`import {create,accept,apply,invoke,init} from "./lib";
import {Iter} from "@rc2ts/std-iter";
const out=init(["甲🦀","未使用"]);
console.log(out.value);
const it=new Iter(["乙","丙"]);
console.log(apply(create(),out,it),out.value);
const f=accept((fields,args)=>{fields.value+=args.next()??"?";return true;});
console.log(invoke(f,out,it),out.value,apply(create(),out,it));`);
      const report=auditProbe(dir,dest,config);
      expect(report.causes,report.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("甲🦀\ntrue 乙\ntrue 乙丙 false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
