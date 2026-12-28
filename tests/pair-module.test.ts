import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Pairs,partition_point} from "../src/collection-pairs";
import {Integer} from "../src/host-arithmetic";
import {i128,u8} from "../src/host-words";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_data_structures/src/range_set.rs");
const source=readFileSync(file,"utf8");

test("partition probes match the Rust binary search, suffix iteration is lazy and drain is bounded",()=>{
  const trace:number[]=[];
  expect(partition_point([0,1,2,3,4],x=>{trace.push(x);return x<3;})).toBe(3);
  expect(trace).toEqual([2,3,3,2]);
  expect(partition_point([],()=>{throw Error();})).toBe(0);
  const data=Pairs.new<[Integer,Integer]>();
  const pair=(n:bigint):[Integer,Integer]=>[new Integer(i128,n),new Integer(i128,1n)];
  data.push(pair(1n));data.push(pair(2n));
  const it=data.iter(1);data.set(1,pair(9n));
  expect(it.next().value).toEqual(pair(9n));
  expect(it.next().done).toBe(true);
  expect(data.get(2)).toEqual([null,null]);
  expect(()=>data.drain(0,3)).toThrow();
  expect(()=>data.set(2,pair(3n))).toThrow();
  expect(()=>data.insert(-1,pair(4n))).toThrow();
  expect(data.len()).toBe(2);
  expect(()=>new Integer(u8,255n).add(new Integer(u8,1n))).toThrow();
  expect(()=>new Integer(u8,0n).sub(new Integer(u8,1n))).toThrow();
  expect(()=>new Integer(u8,0n).eq(new Integer(i128,0n))).toThrow();
});

const abi=JSON.stringify(join(import.meta.dir,"../output/rustc_abi/src/lib.receivers"));
const bytesClass=`import {RangeSet} from "./rustc_data_structures/src/range_set";
import {Size} from ${abi};
class Bytes {
    constructor(readonly size:Size){}
    static default(){return new Bytes(Size.ZERO);}
    eq(b:Bytes){return this.size.bytes()===b.size.bytes();}
    lt(b:Bytes){return this.size.bytes()<b.size.bytes();}
    gt(b:Bytes){return this.size.bytes()>b.size.bytes();}
    ge(b:Bytes){return this.size.bytes()>=b.size.bytes();}
    le(b:Bytes){return this.size.bytes()<=b.size.bytes();}
    min(b:Bytes){return this.le(b)?this:b;}
    max(b:Bytes){return this.gt(b)?this:b;}
    add(b:Bytes){return new Bytes(Size.from_bytes(this.size.bytes()+b.size.bytes()));}
    sub(b:Bytes){return new Bytes(Size.from_bytes(this.size.bytes()-b.size.bytes()));}
}
`;
const custom=bytesClass+`function n(v:number){return new Bytes(Size.from_bytes(BigInt(v)));}
const left=RangeSet.new(Bytes),right=RangeSet.new(Bytes);
left.add_range(n(17),n(0));
left.add_range(n(40),n(2));left.add_range(n(20),n(3));left.add_range(n(10),n(4));
left.add_range(n(14),n(27));
left.add_range(n(44),n(5));
right.add_range(n(12),n(5));right.add_range(n(22),n(25));
for(const [x,y] of left._0.iter())console.log("left",Number(x.size.bytes()),Number(y.size.bytes()));
for(const [x,y] of left.difference(right)._0.iter())console.log("output",Number(x.size.bytes()),Number(y.size.bytes()));
`;
const ints=`import {RangeSet} from "./rustc_data_structures/src/range_set";
import {Integer} from ${JSON.stringify(join(import.meta.dir,"../src/host-arithmetic"))};
import {u64,i128,u8} from ${JSON.stringify(join(import.meta.dir,"../src/host-words"))};
import {Size} from ${abi};
const bytes=(n:bigint)=>new Integer(u64,Size.from_bytes(n).bytes());
const a=RangeSet.new(bytes(0n)),b=RangeSet.new(bytes(0n));
const high=1n<<61n;
a.add_range(bytes(high+1n),bytes(9n));a.add_range(bytes(high+8n),bytes(4n));
b.add_range(bytes(high+3n),bytes(4n));
for(let [n,s] of a.difference(b)._0.iter()) console.log(Size.from_bytes(n.n).bytes()-high,Size.from_bytes(s.n).bytes()-high);
const x=RangeSet.new(new Integer(i128,0n)),y=RangeSet.new(new Integer(i128,0n));
x.add_range(new Integer(i128,-3n),new Integer(i128,4n));
x.add_range(new Integer(i128,0n),new Integer(i128,4n));
y.add_range(new Integer(i128,1n),new Integer(i128,2n));
for(let [n,s] of x.difference(y)._0.iter())console.log(n.n,s.n);
const small=RangeSet.new(new Integer(u8,0n));
small.add_range(new Integer(u8,255n),new Integer(u8,1n));
try{small.add_range(new Integer(u8,1n),new Integer(u8,1n));}catch(e){console.log("overflow",small._0.len());}
`;

// Both families use the same generated class. They keep different storage,
// bounds and Rust trait implementations even when the two clients alternate.
const mixed=bytesClass+`import {MetricFamily} from "@rc2ts/collections";
import {Integer} from ${JSON.stringify(join(import.meta.dir,"../src/host-arithmetic"))};
import {i128} from ${JSON.stringify(join(import.meta.dir,"../src/host-words"))};
const pair=MetricFamily.of(Bytes,new Integer(i128,0n));
const size=(n:number)=>pair.first(new Bytes(Size.from_bytes(BigInt(n))));
const num=(n:number)=>pair.second(new Integer(i128,BigInt(n)));
const a=RangeSet.new(size(0)),b=RangeSet.new(size(0));
const x=RangeSet.new(num(0)),y=RangeSet.new(num(0));
a.add_range(size(3),size(7));
x.add_range(num(-2),num(4));
a.add_range(size(7),size(5));
x.add_range(num(1),num(3));
b.add_range(size(7),size(4));
y.add_range(num(0),num(1));
for(const [n,s] of a.difference(b)._0.iter())console.log(n.first().size.bytes(),s.first().size.bytes());
for(const [n,s] of x.difference(y)._0.iter())console.log(n.second().n,s.second().n);
`;

test("pair-vector methods preserve lazy merging, generic arithmetic and original endpoint tuples",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-pairs-"));
  try{
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch),index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      const ts=render(source),config=join(out,"tsconfig.json");
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      const comments=(s:string)=>rustTokens(s,true).filter(t=>t.startsWith("//"));
      expect(comments(ts)).toEqual(comments(source));
      await Bun.write(target,ts);await index.writePaths(new Map([[file,ts]]),true);
      expect(auditProbe(temp,target,config).causes).toBe(0);
      for(const [client,expected] of [
        [custom,"left 10 32\nleft 44 5\noutput 10 12\noutput 17 22\noutput 47 49\n"],
        [mixed,"3n 7n\n11n 12n\n-2n 0n\n1n 4n\n"],
        [ints,"1n 3n\n7n 12n\n-3n 1n\n3n 4n\noverflow 1\n"],
      ]){
        const path=join(out,"caller.ts");await Bun.write(path,client);
        const native=buildProbe(temp,path);
        expect(native.causes,native.log).toBe(0);
        for(const cmd of [[process.execPath,path],[native.probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe(expected);
        }
      }
      const wrong=join(out,"wrong.ts");
      await Bun.write(wrong,mixed+"a.add_range(num(0),num(1));\n");
      expect(()=>buildProbe(temp,wrong)).toThrow("TS2345");
      for(const [a,b] of [["Copy + Ord","Ord"],["other_size < offset","other_size < idx"],
        ["scan_right += 1","scan_right += 2"],["k += 1","j += 1"],["v.insert","v.push"],
        ["j += 1;","j += 1; j += 1;"],["drop(v.drain","consume(v.drain"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
      const more=render(source.replaceAll("RangeSet","Segments").replaceAll("add_range","include")
        .replaceAll("other_size","length").replace("cursor, a_end","cursor, a_end - cursor"));
      expect(more).toContain("class Segments");
      expect(more).toContain("public include(");
      expect(more).toContain("out.push([cursor, a_end.sub(cursor)])");
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},150_000);
