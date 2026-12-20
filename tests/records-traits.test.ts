import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {constantImplementation} from "../src/trait-constants";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

async function project<T>(modules:Record<string,string>,run:(index:ReturnType<typeof moduleIndex>,dir:string,file:(id:string)=>string)=>Promise<T>){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-traits-")),src=join(dir,"src"),out=join(dir,"out");
  const file=(name:string)=>join(src,"spec/src",name+".rs");
  try{
    await Bun.write(join(src,"spec/Cargo.toml"),'[package]\nname="spec"\nedition="2024"\n');
    for(const [name,body] of Object.entries(modules))await Bun.write(file(name),body);
    return await run(moduleIndex(src,out),dir,file);
  }finally{rmSync(dir,{recursive:true,force:true});}
}

test("associated constants use actual trait and enum identities across reexports, aliases and globs",async()=>{
  const modules={
    lib:"mod catalog; mod prelude; mod app;",
    catalog:`pub enum Flavor { Plain, Fruit(u32) }
      pub trait Selection: 'static {
        type Input;
        const ITEMS: &[Flavor];
        const ACTIVE: bool = true;
        const CREATE: fn(u32) -> Flavor;
        fn check() {}
      }`,
    prelude:`pub(super) use crate::catalog::{Flavor as Choice, Selection as Spec};
      pub(super) use crate::catalog::Flavor::Fruit as Pick;`,
    app:`use crate::prelude::*; pub(crate) struct Menu;
      impl Spec for Menu {
        type Input = Choice;
        const ITEMS: &'static [Choice] = &[Choice::Plain];
        const CREATE: fn(index:u32) -> Choice = Pick;
      }`,
  };
  const attempt=(app:string)=>project({...modules,app},async(index,_,file)=>{
    const id=file("app"),scope=index.resolver(id,index.target(id),()=>undefined,true).recordIndex!().scope;
    const value=scope.variant(["Pick"]);
    expect(value?.name).toBe("Flavor");
    expect(value?.variant).toBe("Fruit");
    expect(scope.find(["Pick"])).toBeUndefined();
    const decoded=constantImplementation(scope,scope.source().implementations[0])!;
    expect(decoded.trait.binding.name).toBe("Selection");
    expect(decoded.trait.constants.get("ACTIVE")?.value).toEqual(["true"]);
    expect(decoded.types.get("Input")).toEqual(["Choice"]);
    expect(decoded.values.get("ITEMS")?.type.args[0].binding?.owner).toBe(value!.owner);
  });
  await attempt(modules.app);
  await expect(attempt("enum Local {Plain,Fruit(u32)}"+modules.app.replace("[Choice]","[Local]"))).rejects.toThrow("incompatible");
  await expect(attempt(modules.app.replace("type Input = Choice;",""))).rejects.toThrow("missing associated type");
  await expect(attempt(modules.app.replace("fn(index:u32)","fn(index:Choice)"))).rejects.toThrow("incompatible");
  await expect(attempt(modules.app.replace("const CREATE","const UNKNOWN"))).rejects.toThrow("incompatible");
});

const traffic=`
//! 交通號誌 🚦
pub enum Signal { Stop(u32), Movement(u32), Waiting(u32), Closed }
pub trait TrafficController {
    const MINIMUM_TRANSITION_SECONDS: u32;
    const MAXIMUM_TRANSITION_SECONDS: u32;
    const EMERGENCY_VEHICLE_PRIORITY: bool = true;
    const OPERATING_WEEKDAYS: &[u32] = &[1,2,3,4,5];
    const NEXT_SIGNAL: fn(u32)->Signal;
}

pub struct MorningCommute;
impl TrafficController for MorningCommute {
    const MINIMUM_TRANSITION_SECONDS: u32 = 30;
    const MAXIMUM_TRANSITION_SECONDS: u32 = 120;
    const NEXT_SIGNAL: fn(seconds:u32)->Signal = Signal::Movement;
}
pub struct EveningCommute;
impl TrafficController for EveningCommute {
    const MINIMUM_TRANSITION_SECONDS: u32 = 45;
    const MAXIMUM_TRANSITION_SECONDS: u32 = 150;
    const OPERATING_WEEKDAYS: &'static [u32] = &[1,2,3,4,5,6];
    const NEXT_SIGNAL: fn(seconds:u32)->Signal = Signal::Stop;
}
pub struct WeekendMaintenance;
impl TrafficController for WeekendMaintenance {
    const MINIMUM_TRANSITION_SECONDS: u32 = 0;
    const MAXIMUM_TRANSITION_SECONDS: u32 = 0;
    const EMERGENCY_VEHICLE_PRIORITY: bool = false;
    const OPERATING_WEEKDAYS: &[u32] = &[7];
    const NEXT_SIGNAL: fn(u32)->Signal = |_| Signal::Closed;
}
`;
test("unit implementors inherit defaults, override constants and keep function item identity",async()=>{
  const emit=(rs:string,run=false)=>project({lib:rs},async(index,dir,path)=>{
    const file=path("lib"),dest=index.target(file);
    const ts=translate(rs,dest,index.resolver(file,dest,()=>undefined,true));
    if(!run)return;
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("交通號誌 🚦");
    expect(ts).toContain("new class MorningCommute extends TrafficController");
    await Bun.write(dest,ts);
    await index.writePaths(new Map([[file,ts]]));
    const entry=join(dir,"read.ts");
    await Bun.write(entry,`
      import {MorningCommute as a,EveningCommute as b,WeekendMaintenance as c,Signal} from "./out/spec/src/lib";
      console.log(a.EMERGENCY_VEHICLE_PRIORITY,c.EMERGENCY_VEHICLE_PRIORITY);
      console.log(a.OPERATING_WEEKDAYS.length,b.OPERATING_WEEKDAYS.length,c.OPERATING_WEEKDAYS[0]);
      const next=b.NEXT_SIGNAL(10);
      console.log(a.NEXT_SIGNAL===Signal.Movement,typeof next==="object"&&next.v0,c.NEXT_SIGNAL(20)===Signal.Closed);
    `);
    const config=join(dir,"out","tsconfig.json"),jit=Bun.spawnSync([process.execPath,"--tsconfig-override="+config,entry]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(jit.stdout.toString()).toBe("true false\n5 6 7\ntrue 10 true\n");
    const {probe,causes,log}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    const aot=Bun.spawnSync([probe]);
    expect(aot.exitCode,aot.stderr.toString()).toBe(0);
    expect(aot.stdout.toString()).toBe(jit.stdout.toString());
  });
  await emit(traffic,true);
  await expect(emit(traffic.replace("const MINIMUM_TRANSITION_SECONDS: u32 = 30;",""))).rejects.toThrow("missing associated");
  await expect(emit(traffic.replace("= Signal::Stop;","= Signal::Closed;"))).rejects.toThrow("wrong constructor");
  await expect(emit(traffic.replace("= |_| Signal::Closed;","= |_| Signal::Waiting;"))).rejects.toThrow("wrong constructor");
  await expect(emit(traffic.replace("fn(seconds:u32)","fn(seconds:bool)"))).rejects.toThrow("incompatible");
  await expect(emit(traffic.replace("= 30;","= 30; const MINIMUM_TRANSITION_SECONDS: u32 = 45;"))).rejects.toThrow("duplicate");
},60_000);

test("upstream unit implementations resolve inherited constants and function pointer types",async()=>{
  const out=mkdtempSync(join(tmpdir(),"rc2ts-constant-index-"));
  try{
    const src=join(import.meta.dir,"../compiler"),base=join(src,"rustc_attr_parsing/src/attributes");
    const index=moduleIndex(src,out);
    const totals=new Map<string,number>();
    for(const file of new Bun.Glob("**/*.rs").scanSync({cwd:base,absolute:true})){
      const scope=index.resolver(file,index.target(file),()=>undefined,true).recordIndex?.().scope;
      if(!scope?.local)continue;
      for(const impl of scope.source().implementations){
        const parsed=constantImplementation(scope,impl);
        if(!parsed)continue;
        const name=parsed.trait.binding.name;
        totals.set(name,(totals.get(name)??0)+1);
        if(name==="NoArgsAttributeParser"){
          expect(parsed.values.get("CREATE")?.type.name).toBe("fn");
          const duplicate=parsed.values.get("ON_DUPLICATE")??parsed.trait.constants.get("ON_DUPLICATE")!;
          expect(duplicate.scope.variant(duplicate.value!.filter(token=>token!=="::"))?.name).toBe("OnDuplicate");
        }
      }
    }
    for(const name of ["NoArgsAttributeParser","SingleAttributeParser","CombineAttributeParser"])
      expect(totals.get(name)).toBeGreaterThan(0);
  }finally{rmSync(out,{recursive:true,force:true});}
},60_000);
