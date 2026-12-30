import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const source=`
pub fn split<'a>(input:&'a [&'a str])->(&'a str, &'a [&'a str]) {
    match input {
        [] => panic!("empty line"),
        [first, remaining @ ..] => (*first, remaining),
    }
}
pub fn head_size(input:&[&str])->usize{
    let (head, tail) = match input {
        [] => panic!("empty command"),
        [part, rest @ ..] => (part, rest),
    };
    head.len()+tail.len()
}
pub fn lengths(words:&[i32])->usize{
    match words {
        [_, _, rest @ ..] => rest.len(),
        [] | [_] => 0,
    }
}
pub fn guard(words:&[i32])->i32{
    match words {
        [first, ..] if *first == 1 => 32,
        [first, ..] => *first,
        [] => 0,
    }
}
pub fn last(words:&[i32])->i32{
    match words {
        [] => 0,
        [.., value] => *value,
    }
}
fn make()->Vec<i32>{vec![1,2,3]}
pub fn pop()->Option<i32>{make().pop()}
pub fn choice(input:&[i32])->(bool,usize) {
    let (empty, count) = match input {
        [] => (true, 0usize),
        [_, rest @ ..] => (false, rest.len()+1),
    };
    (empty,count)
}
`;
async function fixture(dir:string,arch:string,code:string){
  const base=join(dir,"sample"),out=join(dir,"out",arch),file=join(base,"src/lib.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(file,code);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux")),target=idx.target(file);
  function emit(){
    const r=idx.resolver(file,target,()=>undefined,true);
    return bodyModule(rustTokens(code,true),r.recordIndex!(),r);
  }
  return {idx,target,file,out,emit};
}
test("slice length coverage, borrowed heads and tails, typed tuple results and owned temporary receivers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-slice-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,target,file,out,emit}=await fixture(dir,arch,source);
      const ts=emit();
      expect(ts).toContain("const [head, ...tail] = input;");
      expect(ts).toContain("(): [bool, usize] =>");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(entry,`
import {split,head_size,lengths,guard,last,pop,choice} from "./src/lib";
const [head,tail]=split(["δ","data"]);
console.log(head,tail.length,head_size(["🦀","rest"]));
console.log(lengths([]),lengths([1]),lengths([1,2]),lengths([1,2,3,4]));
console.log(guard([]),guard([1]),guard([2]),last([]),last([5,4]),pop());
try{split([])}catch{console.log("empty")}
const [yes,none]=choice([]),[no,one]=choice([3]);
console.log(yes,none,no,one);
`);
      const a=auditProbe(dir,target,cfg);
      expect(a.causes,a.log).toBe(0);
      const build=buildProbe(dir,entry,cfg);
      expect(build.causes,build.log).toBe(0);
      for(const args of [[process.execPath,entry],[build.probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("δ 1 5\n0 0 0 2\n0 32 2 0 4 3\nempty\ntrue 0 false 1\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("guards, holes, refutable items and nested lengths do not prove exhaustiveness",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-partial-slice-"));
  try{
    for(const code of [
      "fn f(v:&[i32])->i32{match v{ []=>0, [_,_,..]=>1 }}",
      "fn f(v:&[i32])->i32{match v{ []=>0, [0,..]=>1 }}",
      "fn f(v:&[i32])->i32{match v{ []=>0, [_,..] if true=>1 }}",
      "fn f(v:&[i32])->i32{match v{ [] if true=>0, [_,..]=>1 }}",
      "fn f(v:&[i32])->i32{match v{ []|[_,_]=>0, [_,_,_,..]=>1 }}",
      "fn f(v:&[&[i32]])->i32{match v{ []=>0, [[_,..],..]=>1 }}",
      "fn f(v:Vec<i32>)->i32{match v{ []=>0, [_,..]=>1 }}",
      "fn get(v:&Vec<i32>)->&Vec<i32>{v} fn f(v:&Vec<i32>){get(v).pop();}",
      "fn f(v:Vec<i32>){v.pop();}",
    ]){
      const {emit}=await fixture(dir,"arm64",code);
      expect(emit,code).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
