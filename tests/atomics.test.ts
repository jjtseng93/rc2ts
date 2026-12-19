import {expect,test} from "bun:test";
import {AtomicU32,AtomicU64,Ordering} from "../src/compat";

test("AtomicU32 returns the previous word and wraps without signed conversion",()=>{
  const counter=AtomicU32.new(0xffff_ffff);
  expect(counter.fetch_add(1,Ordering.Relaxed)).toBe(0xffff_ffff);
  expect(counter.fetch_add(1,Ordering.Relaxed)).toBe(0);
  for(const invalid of [-1,1.5,NaN,0x1_0000_0000]){
    expect(()=>AtomicU32.new(invalid)).toThrow(RangeError);
    expect(()=>counter.fetch_add(invalid,Ordering.Relaxed)).toThrow(RangeError);
  }
  expect(counter.fetch_add(0,Ordering.Relaxed)).toBe(1);
});

test("AtomicU64 keeps all bits and returns the pre-increment value across overflow",()=>{
  const max=0xffff_ffff_ffff_ffffn;
  const counter=AtomicU64.from(max);
  expect(counter.fetch_add(1,Ordering.Relaxed)).toBe(max);
  expect(counter.load(Ordering.Acquire)).toBe(0n);
  counter.store(0x8000_0000_0000_0001n,Ordering.Release);
  expect(counter.fetch_add(5n,Ordering.AcqRel)).toBe(0x8000_0000_0000_0001n);
  expect(counter.load(Ordering.SeqCst)).toBe(0x8000_0000_0000_0006n);
  for (const invalid of [-1,1.5,Number.MAX_SAFE_INTEGER+1,-1n,max+1n])
    expect(()=>AtomicU64.new(invalid)).toThrow(RangeError);
  expect(()=>counter.store(0,Ordering.Acquire)).toThrow(RangeError);
  expect(()=>counter.load(Ordering.Release)).toThrow(RangeError);
  expect(()=>AtomicU64.fromShared(new SharedArrayBuffer(4))).toThrow(RangeError);
});

test("GCC atomic_extremum unsigned cases compare all 64 bits",()=>{
  const value=AtomicU64.new(0);
  const max=0xffff_ffff_ffff_ffffn;
  expect(value.fetch_max(max,Ordering.SeqCst)).toBe(0n);
  expect(value.fetch_max(1,Ordering.SeqCst)).toBe(max);
  expect(value.load(Ordering.SeqCst)).toBe(max);
  expect(value.fetch_min(0,Ordering.SeqCst)).toBe(max);
  expect(value.fetch_min(max,Ordering.SeqCst)).toBe(0n);
  expect(value.load(Ordering.SeqCst)).toBe(0n);
});
