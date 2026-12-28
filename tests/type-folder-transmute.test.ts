import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Answer,Condition,Reason,and,or} from "../output/rustc_type_ir/src/transmute";
import {PatternVec} from "../src/collection-match";
const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_type_ir/src/transmute";

test("tuple matches require declared paths, compatible captures and exhaustiveness",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tuple-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(ts).toContain("// If only one side has a condition, pass it along");
    await index.writePaths(new Map([[file,ts]]),true);
    const support=(base:string)=>readFileSync(join(base,rel+".types.ts"),"utf8");
    expect(support(out)).toEqual(support(dir));
    const paths=JSON.parse(readFileSync(join(dir,"tsconfig.json"),"utf8")).compilerOptions.paths;
    expect(paths["@rc2ts/collections/match"][0]).toEndWith("/src/collection-match.ts");
    expect(paths["@rc2ts/collections"]).toBeUndefined();
    for(const [from,to] of [
      ["Yes,","Yes, Invalid,"],["DstIsBitIncompatible,",""],["IfAny(Vec<Condition<R, T>>),",""],
      ["src_size: usize","src_size: Missing"],["dst_size: usize","src_size: usize"],
      ["Condition::IfAll(mut lhs)","Other::IfAll(mut lhs)"],["Answer::No(reason)","Answer::No(missing)"],
      ["ref mut rhs","mut rhs"],["conds.push(cond)","conds.push(other)"],["rhs: Answer<R, T>","rhs: Answer<T, R>"],
      ["Answer::No(Reason::","Answer::No(Condition::"],["other.or(Answer::Yes)","other.and(Answer::Yes)"],
      ["lhs.append(rhs)","lhs.extend(rhs)"],["vec![lhs, rhs]","vec![lhs, lhs]"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    const changed=source.replaceAll("Condition","Predicate").replaceAll("Reason","Failure")
      .replaceAll("IfAll","Conjunction").replaceAll("src_size","input_length")
      .replace("TypeError,","TypeError, NewCause,").replace("SrcSizeOverflow,","");
    const changedIndex=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const code=translate(changed,dest,changedIndex.resolver(file,dest,()=>undefined,true));
    expect(code).toContain("Predicate.Conjunction(");
    expect(code).toContain("NewCause: null");
    await changedIndex.writePaths(new Map([[file,code]]),true);
    const glue=support(dir);
    expect(glue).toContain("input_length: v.input_length");
    expect(glue).toContain('NewCause: tagged("NewCause", null)');
    expect(glue).not.toContain("SrcSizeOverflow");
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

type Result=Answer<string,string>;
type Cond=Condition<string,string>;
function row(i:number,t:string):Result{
  if(i===0)return Answer.Yes;
  if(i===1)return Answer.No(Reason.DstIsBitIncompatible);
  if(i===2)return Answer.No(Reason.DstRefIsTooBig({src:t,dst:t+"🌐",src_size:32,dst_size:16}));
  const term=Condition.Immutable({ty:t});
  if(i===3)return Answer.If(term);
  const data=PatternVec.from<Cond>(term,Condition.Outlives({long:t,short:"🦀"}));
  return Answer.If(i===4?Condition.IfAll(data):Condition.IfAny(data));
}

test("both operations preserve precedence, ordering, records and moved vectors in all 72 pairs",()=>{
  for(const operation of [and,or]){
    for(let a=0;a<6;a++)for(let b=0;b<6;b++){
      const l=row(a,"左"),r=row(b,"右");
      if(l.kind==="No"&&r.kind==="No"){
        expect(operation(l,r)).toEqual(a===1?r:l);
      }else if(l.kind==="No"||r.kind==="No"){
        const firstError=l.kind==="No";
        expect(operation(l,r)).toEqual(firstError===(operation===and)?l:r);
      }else if(l.kind==="Yes"||r.kind==="Yes"){
        expect(operation(l,r)).toBe(l.kind==="Yes"?r:l);
      }else{
        const tag=operation===and?"IfAll":"IfAny";
        const left=l.value.kind===tag?l.value.list:null,right=r.value.kind===tag?r.value.list:null;
        const expected=left?[...left.iter(),...right?.iter()??[r.value]]:
          right?[...right.iter(),l.value]:[l.value,r.value];
        const v=operation(l,r);
        if(v.kind!=="If"||v.value.kind!==tag)throw Error("expected expression");
        expect(v.value.list.iter()).toEqual(expected);
        const target=left??right;if(target)expect(v.value.list).toBe(target);
        if(left&&right)expect(right.iter()).toEqual([]);
      }
    }
  }
  const record=Reason.DstHasStricterAlignment({src_min_align:1,dst_min_align:8});
  expect(record.data.dst_min_align).toBe(8);
  const vec=new PatternVec<Cond>();
  expect(()=>vec.append(vec)).toThrow();
});

test("Native and JIT exercise nested tuple patterns, payloads and vector draining",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tuple-aot-"));
  try{
    for(const suffix of [".ts",".types.ts"]){
      const r=auditProbe(dir,join(out,rel+suffix));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-transmute-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual([
        "IfAll 🦀αβαβ🦀 4","IfAll  0","TypeError","IfAny 🦀αβ 2","IfAny αβ🦀αβ 3"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
