import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Align,AlignFromBytesError,Size,type TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";
import {u64} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {inputShapes} from "../src/receiver-inputs";
import {scalarClasses} from "../src/receiver-scalar";
import {buildProbe} from "./native-audit";

const max=(1n<<64n)-1n;

test("scalar constructors preserve all bits and panic at the Rust conversion boundaries",()=>{
  expect(Size.ZERO.bytes()).toBe(0n);
  expect(Size.from_bytes(13).bits_usize()).toBe(104);
  expect(Size.from_bits(104).bytes_usize()).toBe(13);
  for(const n of [0n,8n,248n,(1n<<53n)+8n,max-7n]){
    expect(Size.from_bits(n).bits()).toBe(n);
    expect(Size.try_from_bits(n)?.bytes()).toBe(n>>3n);
  }
  for(const n of [1n,7n,9n,max]){
    expect(Size.try_from_bits(n)).toBeNull();
    expect(()=>Size.from_bits(n)).toThrow(String(n)+" bits is not a whole number of bytes");
  }
  for(const n of [-1,NaN,Infinity,1.5,2**53,-8n,max+1n]){
    expect(()=>Size.from_bytes(n)).toThrow("invalid u64");
    expect(()=>Size.from_bits(n)).toThrow("invalid u64");
  }
  expect(()=>Size.try_from_bits(-8n)).toThrow();
  expect(()=>Size.try_from_bits(max+1n)).toThrow();
  expect(()=>Size.from_bytes(1n<<61n).bits()).toThrow("Size::bits: 2305843009213693952 bytes in bits doesn't fit in u64");
  expect(Size.from_bytes(Number.MAX_SAFE_INTEGER).bytes_usize()).toBe(Number.MAX_SAFE_INTEGER);
  expect(()=>Size.from_bytes(1n<<53n).bytes_usize()).toThrow("usize");
  expect(()=>Size.from_bytes(1n<<50n).bits_usize()).toThrow("usize");
  expect(u64.checked_mul(max,0n)).toBe(0n);
  expect(u64.checked_add(max,0n)).toBe(max);
  expect(u64.checked_mul(max,2n)).toBeNull();
  expect(u64.checked_add(max,1n)).toBeNull();
});

test("power-of-two alignments and object sizes keep distinct checked failure values",()=>{
  expect(Align.ONE.bytes_usize()).toBe(1);
  expect(Align.FOUR.bits_usize()).toBe(32);
  expect(Align.MAX.bytes()).toBe(1n<<29n);
  expect(Align.from_bits(9n)).toEqual({ok:false,error:AlignFromBytesError.NotWholeNumberOfBytes(9n)});
  for(const n of [0n,3n,5n,9n,(1n<<30n)+1n,max])
    expect(Align.from_bytes(n)).toEqual({ok:false,error:AlignFromBytesError.NotPowerOfTwo(n)});
  for(let i=0n;i<64n;i++){
    const width=1n<<i,a=Align.from_bytes(width);
    if(i>29n){
      expect(a).toEqual({ok:false,error:AlignFromBytesError.TooLarge(width)});
      continue;
    }
    if(!a.ok)throw Error("invalid alignment");
    expect(a.value.bytes()).toBe(width);
    expect(a.value.bits()).toBe(width*8n);
    for(const n of [0n,1n,width-1n,width,width+1n,2n*width-1n,(1n<<54n)+1n]){
      const bytes=Size.from_bytes(n);
      expect(bytes.is_aligned(a.value)).toBe(n%width===0n);
      expect(bytes.align_to(a.value).bytes()).toBe((n+width-1n)/width*width);
    }
  }
  expect(Size.from_bytes(max).align_to(Align.ONE).bytes()).toBe(max);
  expect(()=>Size.from_bytes(max).align_to(Align.FOUR)).toThrow("invalid u64");
});

test("the supplied context chooses an exclusive upper bound after checked u64 arithmetic",()=>{
  const calls:string[]=[];
  let bound=64n;
  const layout={obj_size_bound(){calls.push("bound");return bound;}} as TargetDataLayout;
  const cx={data_layout(){calls.push("context");return layout;}};
  for(bound of [1n,64n,1n<<31n,1n<<61n,max]){
    for(const n of [0n,1n,32n,bound-1n,bound,max]){
      const size=Size.from_bytes(n);
      for(const amount of [0n,1n,2n,max]){
        calls.length=0;
        const sum=n+amount,product=n*amount;
        expect(size.checked_add(Size.from_bytes(amount),cx)?.bytes()).toBe(sum<bound?sum:undefined);
        expect(size.checked_mul(amount,cx)?.bytes()).toBe(product<bound?product:undefined);
        expect(calls).toEqual(["context",...sum<=max?["bound"]:[],"context",...product<=max?["bound"]:[]]);
      }
    }
  }
});

const data=`#[derive(Clone, Copy)] pub struct Ticket { count: u64 }
impl Ticket {
    pub const EMPTY: Ticket = Ticket { count: 0 };
    pub fn from_units(units: impl TryInto<u64>) -> Ticket {
        let units: u64 = units.try_into().ok().unwrap();
        Ticket { count: units }
    }
    pub fn units(self) -> u64 { self.count }
    pub fn expand(self) -> u64 {
        #[cold] fn failure(total: u64) -> ! { panic!("超出範圍 🌐 {total}") }
        self.units().checked_mul(3).unwrap_or_else(|| failure(self.units()))
    }
    pub fn reserve<Zone: Limits>(self, offset: Ticket, cx: &Zone) -> Option<Ticket> {
        let rules = cx.rules();
        let count = self.units().checked_add(offset.units())?;
        if count < rules.limit() { Some(Ticket::from_units(count)) } else { None }
    }
}
pub trait Limits { fn rules(&self) -> &Rules; }
pub struct Rules { pub upper: u64 }
impl Rules { pub fn limit(&self) -> u64 { self.upper } }
`;
test("scalar translation follows new declarations, private fields, Unicode messages and context identities",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-scalar-"));
  async function translate(source:string){
    const file=join(dir,"src/lib.rs");
    await Bun.write(file,source);
    const m=moduleIndex(dir,join(dir,"out")),ctx=m.resolver(file,m.target(file),()=>undefined,true).recordIndex!();
    const inputs=inputShapes(),b=ctx.scope.find(["Ticket"])!;
    inputs.visit(b);
    return scalarClasses(inputs.shapes.values()).get(b.owner)?.get(b.name)?.emit().ts;
  }
  try{
    await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="tickets"\nedition="2024"');
    const ts=await translate(data);
    expect(ts).toContain("public reserve<Zone extends Limits>");
    expect(ts).toContain("let rules = cx.rules()");
    expect(ts).toContain("count < rules.limit()");
    expect(ts).toContain("private readonly count: u64");
    expect(ts).toContain("u64.checked_mul(this.units(), 3n)");
    expect(ts).toContain("超出範圍 🌐 ${total}");
    expect(await translate(data.replace("Clone, Copy","Clone"))).toBeUndefined();
    for(const [from,to] of [
      ["rules.limit()","rules.unknown()"],["self.count","self.contents"],
      ["-> &Rules","-> Rules"],["rules(&self)","rules(&mut self)"],
      ["pub fn limit","fn limit"],["offset.units())?","offset.units())"],
      ["{total}","{missing}"],["let units: u64","let units: u32"],
    ])await expect(translate(data.replace(from,to))).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("nested Result consumers have no AOT causes and execute the same branches in JIT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-size-"));
  try{
    for(const id of ["results","size"]){
      const entry=join(import.meta.dir,"records-"+id+"-aot.ts");
      const {probe,causes,log}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      const jit=Bun.spawnSync([process.execPath,entry]),aot=Bun.spawnSync([probe]);
      for(const run of [jit,aot])expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(aot.stdout).toEqual(jit.stdout);
      if(id==="size"){
        expect(jit.stdout.toString()).toContain("🦀 0 1 536870912");
        expect(jit.stdout.toString()).toContain("18446744073709551608");
        expect(jit.stdout.toString()).toContain("layout,bound,layout\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
