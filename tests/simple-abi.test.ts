import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {LayoutData} from "../output/rustc_abi/src/layout/simple";
import {Niche} from "../output/rustc_abi/src/lib.layout";
import {Align,Size,Variants,FieldsShape,TagEncoding,BackendRepr} from "../output/rustc_abi/src/lib.data";
import {WrappingRange} from "../output/rustc_abi/src/wrapping_range";
import {Primitive,Integer,Signedness} from "../output/rustc_abi/src/lib.scalars";
import {Index} from "../src/compat";
import {chain,rotate_right} from "../src/niche-range";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_abi/src/layout/simple",file=join(compiler,id+".rs");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("layout methods resolve hash and scalar dependencies and keep source names",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-simple-"));
  try{
    const provider=join(compiler,"rustc_abi/src/wrapping_range.rs"),hash=join(compiler,"rustc_hashes/src/lib.rs");
    const range=read(join(output,"rustc_abi/src/wrapping_range.ts")),word=read(join(output,"rustc_hashes/src/lib.ts"));
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string)=>translate(s,to,db.resolver(file,to,f=>f===provider?range:f===hash?word:undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(join(output,id+".ts"))).toEndWith(ts);
      if(arch==="x64")continue;
      expect(render(source.replace("fn unit(","fn 單位("))).toContain("單位(sized:");
      expect(render(source.replace("trivial_abi: sized","trivial_abi: true"))).toContain("trivial_abi: true");
      for(const [from,to] of [["rotate_right(16)","rotate_right(8)"],["b_offset, b)","b_offset, a)"],
        ["Hash64::new(0)","Hash64::new(2)"],["FieldsShape::Primitive","FieldsShape::Union(2)"]]){
        expect(source).toContain(from);
        expect(()=>render(source.replace(from,to))).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},240_000);

test("aliased records, independent niche copies, bounds and 64-bit rotation",()=>{
  const keys=new Index<number>(8),impl=new LayoutData(keys,keys);
  const a={raw:Primitive.Int(Integer.I8,Signedness.Unsigned),size(){return Size.from_bytes(1n)}};
  const b={raw:Primitive.Int(Integer.I32,Signedness.Signed),size(){return Size.from_bytes(4n)}};
  const n=new Niche(Size.ZERO,a,new WrappingRange(1n,255n));
  const tag={tag:"Initialized" as const,value:a,valid_range:n.valid_range,primitive(){return a},
    size:a.size,default_align(){return Align.ONE},valid_range_of(){return this.valid_range}};
  const parent=impl.unit(true);
  expect(()=>impl.for_variant(parent,0)).toThrow("Expected multi-variant");
  const variant={field_offsets:[Size.ZERO],fields_in_memory_order:[0],size:Size.ZERO,backend_repr:{tag:BackendRepr.Memory as const,sized:true},largest_niche:n,uninhabited:false};
  parent.variants={kind:Variants.Multiple,tag,tag_encoding:{tag:TagEncoding.Direct},tag_field:0,variants:[variant]};
  expect(()=>impl.for_variant(parent,1)).toThrow();
  const copy=impl.for_variant(parent,0);
  n.value=b;
  n.valid_range.start=4n;
  expect(n.value).toBe(b);
  expect(copy.largest_niche?.value).toBe(a);
  expect(copy.largest_niche?.valid_range.start).toBe(1n);
  const fields=copy.fields;
  if(fields.tag!==FieldsShape.Arbitrary)throw Error();
  expect(fields.offsets).not.toBe(variant.field_offsets);
  expect(fields.in_memory_order).not.toBe(variant.fields_in_memory_order);
  expect(rotate_right((1n<<80n)+1n,16n)).toBe(1n<<48n);
  const seen:string[]=[];
  expect(chain("B","A").max_by_key(x=>{seen.push(x);return 1n;})).toBe("A");
  expect(seen).toEqual(["B","A"]);
  expect(chain("B",null).max_by_key(x=>{seen.push(x);return 1n;})).toBe("B");
  expect(seen).toEqual(["B","A","B"]);
  if(false){
    // @ts-expect-error a scalar payload without a width query cannot back a niche
    n.value={raw:Primitive.Bool};
    // @ts-expect-error variant indices must match the source key
    impl.for_variant(parent,"0");
  }
});

test("typed index and mixed primitive receivers run all six constructors natively",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-layout-"));
  try{
    for(const f of [id,"rustc_abi/src/lib.layout"])expect(auditProbe(work,join(output,f+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"simple-abi-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(jit.stdout.toString().trim().split("\n")).toEqual([
      "false false true","seed 72057602627862529n 1n","pair 1n 2n 0n 2n","seed 4295032835n 1n",
      "pair 4n 8n 0n 5n","seed 281479271743491n 2n","pair 4n 8n 4n 5n",
      "seed 18446462603027873795n undefined","pair 4n 8n 0n 5n","empty true","union true","cloned true","variant 4n 0n",
    ]);
  }finally{rmSync(work,{recursive:true,force:true});}
},240_000);
