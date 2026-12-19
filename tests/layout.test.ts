import {test,expect} from "bun:test";
import {layoutFragments} from "../src/layout-fragment";
import {LayoutCx,LayoutTy,ReprOptions,IntRepr,Integer} from "../src/layout";
import "./layout-aot";

test("layout projections match current vendor",async()=>{
  for(const {target,ts} of await layoutFragments())expect(await Bun.file(target).text()).toBe(ts);
});
const cx=new LayoutCx(),u8=new LayoutTy("Uint",[],1),u32=new LayoutTy("Uint",[],4);
test("field order, tuple tail, packed and aligned stride",()=>{
  const fields=[u8,u32,u8];
  const tuple=cx.layout_of(new LayoutTy("Tuple",fields));
  expect(tuple.fields.offsets.map(x=>x.bytes)).toEqual([4,0,5]);
  const packed=cx.layout_of(new LayoutTy("Adt",fields,0,new ReprOptions(true,0,1)));
  expect(packed.size.bytes).toBe(6);
  const aligned=new LayoutTy("Adt",fields,0,new ReprOptions(true,16));
  const a=cx.layout_of(new LayoutTy("Array",[aligned],3));
  expect([a.size.bytes,a.fields.stride.bytes,a.align]).toEqual([48,16,16]);
  expect(()=>cx.layout_of(new LayoutTy("Array",[u32],Number.MAX_SAFE_INTEGER))).toThrow();
});
test("thin and wide pointers, repeated queries",()=>{
  for(const kind of ["RawPtr","Ref"]){
    for(const target of [u32,new LayoutTy("Slice",[u32]),new LayoutTy("Str")]){
      const ty=new LayoutTy(kind,[target]);
      const layout=cx.layout_of(ty);
      expect(cx.layout_of(ty)).toBe(layout);
      expect([layout.size.bytes,layout.align]).toEqual([target===u32?8:16,8]);
    }
  }
});
test("integer repr prefixes each variant independently",()=>{
  const cases=[new LayoutTy("Adt",[u8]),new LayoutTy("Adt",[u32])];
  const repr=new ReprOptions(false,0,0,new IntRepr(Integer.I8));
  const data=cx.layout_of(new LayoutTy("Adt",[],0,repr,cases));
  expect(data.multiple?.map(v=>v.fields.offsets[0].bytes)).toEqual([1,4]);
  expect(data.size.bytes).toBe(8);
  expect(()=>cx.layout_of(new LayoutTy("Adt",[],0,repr,Array(257).fill(cases[0])))).toThrow();
});
