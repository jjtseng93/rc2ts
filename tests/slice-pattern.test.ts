import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {sliceItems} from "../src/slice-pattern";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {_,__,bind,rest,ref,$ref,$let,struct,array,u8,assert_eq} from "../src/host-slice";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const files=["gcc","cranelift"].map(b=>"rustc_codegen_"+b+"/example/subslice-patterns-const-eval");
const read=(file:string)=>readFileSync(join(root,file),"utf8");
const emit=(s:string)=>sliceItems(rustTokens(s,true));

test("slice transcribers validate nested repetitions, types, lengths and captures",()=>{
  const source=read("compiler/"+files[0]+".rs");
  const other=emit(source.replaceAll("compare_evaluation","both").replaceAll("CONST_EVAL","FIRST")
    .replaceAll(/\bx\b/g,"selected").replaceAll("1, 2, 3, 4","6, 8, 10, 12").replaceAll("zed","empty")
    .replaceAll("$arr","$make").replace("run-pass","測試切片 🦀"));
  for(const part of ["both($let(","const FIRST","selected_","empty($e)","$make(6, 8, 10, 12)","測試切片 🦀"])
    expect(other).toContain(part);
  for(const [a,b] of [
    ["z, Z:","z, N:"],["$($test)*","$($values)*"],["$e:expr","$e:ty"],["N($e)","N(1)"],
    ["assert_eq!(CONST_EVAL,","assert_eq!(CONST_EVAL2,"],["[$Ty; 2]","[$Ty; 3]"],
    ["&'static [$Ty; 2]","[$Ty; 2]"],["1, 2, 3, 4","1, 2, 256, 4"],
    ["x @ .., _","x @ .., .."],["x }, u8","x }, N"],["N(ref x)","Z(ref x)"],
  ]){
    expect(source).toContain(a);
    expect(()=>emit(source.replace(a,b))).toThrow();
  }
});

test("constant and runtime reads agree for scalar, rest, empty and borrowed values",()=>{
  const N=struct(u8),Z=struct(),a=array(N)(0,13,255),z=array(Z)(1,2);
  for(const [fn,expected,result] of [
    [$let([_,rest,_],a,bind),[N,1],[N(13)]],
    [$let([_,rest,_],$ref(z),bind),[Z,0,true],[]],
    [$let([ref(rest)],z,bind),[Z,2,true],[Z(),Z()]],
    [$let([bind,__],a,bind),[N],[N(0)]],
    [$let([__,N(ref(bind))],a,bind),[u8,undefined,true],[255]],
    [$let([__,N(bind)],$ref(a),bind),[u8,undefined,true],[255]],
  ] as const){
    expect(fn([...expected])).toEqual([...result]);
    expect(fn()).toEqual([...result]);
  }
  expect(()=>$let([__,bind,__],a,bind)).toThrow();
  expect(()=>$let([__,bind],a,bind)([N,1])).toThrow();
  expect(()=>$let([__,bind],a,bind)([N,undefined,true])).toThrow();
  expect(()=>assert_eq([0],[1])).toThrow();
});

test("both generated programs pass the source gate and run under Bun and native AOT",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"slice-patterns-"));
  try{
    for(const file of files){
      const source=read("compiler/"+file+".rs"),entry="output/"+file+".ts",ts=read(entry);
      expect(ts).toContain(emit(source).trim());
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      const {probe,causes}=buildProbe(cwd,entry);
      expect(causes).toBe(0);
      for(const argv of [[process.execPath,join(root,entry)],[probe]]){
        const child=Bun.spawnSync(argv,{cwd});
        expect(child.stderr.toString()).toBe("");
        expect(child.exitCode).toBe(0);
      }
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);
