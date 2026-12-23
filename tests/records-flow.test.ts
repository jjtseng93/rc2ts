import {test,expect} from "bun:test";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {char,Vec,match2,trace,onTrace,type TraceEvent} from "../src/flow";
import {buildProbe} from "./native-audit";

test("trace events are lazy and field names survive nested subscriptions",()=>{
  let calls=0;
  const first:TraceEvent[]=[],second:TraceEvent[]=[];
  trace("disabled")?.(++calls);
  expect(calls).toBe(0);
  const a=onTrace(e=>first.push(e)),b=onTrace(e=>second.push(e));
  try{
    trace({who:"🌼"},"{}")?.(++calls);
    a();
    trace("{:?}")?.(++calls);
    b();
    trace("disabled")?.(++calls);
    expect(calls).toBe(2);
    expect(first).toEqual([{pattern:"{}",fields:{who:"🌼"},value:1}]);
    expect(second).toEqual([...first,{pattern:"{:?}",value:2,fields:undefined}]);
  }finally{a();b();}
});

test("find_map consumes from the chosen end and retains a false result",()=>{
  const entries=new Vec<[string,boolean]>([["a",true],["b",true],["a",false],["🌱",false]]);
  const iter=entries.iter().rev(),seen:string[]=[];
  const find=()=>iter.find_map(([key,value])=>{seen.push(key);return key==="a"?value:null;});
  expect(find()).toBe(false);
  expect(seen).toEqual(["🌱","a"]);
  expect(find()).toBe(true);
  expect(find()).toBeNull();
  const front=entries.iter();
  expect(front.find_map(([k])=>k)).toBe("a");
  expect(front.rev().find_map(([k])=>k)).toBe("🌱");
  expect(front.find_map(([k])=>k)).toBe("b");
  expect(char.is_ascii_uppercase("K")).toBe(false);
  expect(char.to_ascii_lowercase("🦀")).toBe("🦀");
  expect(char.to_ascii_lowercase("Ω")).toBe("Ω");
  expect(char.to_ascii_lowercase("A")).toBe("a");
});

test("native match arms evaluate exactly once in both runtimes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-flow-"));
  try{
    expect(()=>match2(4,1,()=>1,2,()=>2)).toThrow("unmatched variant");
    const entry=join(dir,"example.ts");
    await Bun.write(entry,`
import {match,match2,match3,trace,onTrace,select} from ${JSON.stringify(join(import.meta.dir,"../src/flow"))};
let output="";
const dead=():never=>{throw Error("unexpected arm");};
trace("never")?.(dead());
const stop=onTrace(({pattern,value})=>console.log(pattern,value));
for(const k of [1,2,3,4]){
  const n=match(k,1,()=>{output+="A";return 0;},2,()=>{output+="B";return 5;},
      3,()=>{output+="C";return 7;},4,()=>{output+="D";return 9;});
  trace({source:"Rust"},"🦀")?.(n);
}
stop();
trace("never")?.(dead());
console.log(output,match2(2,1,dead,2,()=>8),match3(3,1,dead,2,dead,3,()=>7));
type State="Always"|{When:{enabled:boolean}};
function read(s:State){return select(s,"Always",()=>true,"When",({enabled})=>enabled);}
console.log(read("Always"),read({When:{enabled:false}}));`);
    const {probe,causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("🦀 0\n🦀 5\n🦀 7\n🦀 9\nABCD 8 7\ntrue false\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
