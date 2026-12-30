import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkPackage,checkTool,compiler,ok} from "./tool-outputs";
import {buildProbe} from "./native-audit";
import {translate} from "../src/translate";
import {lowerAggregates} from "../src/aggregate";
import {orderedOperations} from "../src/ordered-slices";
import {rustTokens} from "../src/rust";

test("only numeric slice signatures and array drivers opt into ordered translation",()=>{
  expect(orderedOperations(rustTokens("use a::b; type B = [u8; 8]; fn write(dst: &mut [u8; 8]) {}"))).toBeFalse();
  expect(orderedOperations(rustTokens("fn reverse(dst: &mut [u8]) {}"))).toBeTrue();
  expect(orderedOperations(rustTokens("use a::b; fn main(){ let mut x = [2, 1]; b(&mut x); }"))).toBeTrue();
});

const library=`fn earlier<Key: Ord>(items: &[Key], left: usize, right: usize) -> bool {
    items[left] < items[right]
}

pub fn arrange<T: Ord>(values: &mut [T]) {
    for first in 0..values.len() {
        let mut smallest = first;
        for candidate in first + 1..values.len() {
            if earlier(values, candidate, smallest) {
                smallest = candidate;
            }
        }
        values.swap(first, smallest);
    }
}

#[cfg(test)]
mod checks {
    use super::*;
    use crate::verification::preserves_values;

    #[test]
    fn repeated_values() {
        let mut samples = vec![4, -2, 7, -2, 4];
        let saved = samples.clone();
        arrange(&mut samples);
        assert!(preserves_values(&samples, &saved));
    }
}`;

const program=`use order_tools::arrange;

fn greater<Value>(left: Value, right: Value) -> bool where Value: Ord {
    left > right
}

fn main() {
    let mut values = vec![10, -4, 3, -4, 0, 2, -8];
    let original = values.clone();
    arrange(&mut values[1..6]);
    println!("{values:?}");
    println!("{original:?}");
    let mut bytes: [u8; 4] = [255, 200, 1, 200];
    arrange(&mut bytes);
    println!("{bytes:?}");
    let mut wide: Vec<u32> = vec![4294967295, 0, 2147483648, 5];
    arrange(&mut wide);
    println!("{wide:?}");
    let mut empty: Vec<usize> = vec![];
    arrange(&mut empty);
    empty.push(17);
    arrange(&mut empty);
    println!("{empty:?}");
    println!("{} {}", greater(-1, 5), greater(4294967295u32, 2u32));
}`;

test("Ord comparisons specialize per call and swaps write through borrowed slices",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-order-"));
  try{
    const src=join(dir,"src");
    await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="order-tools"\nversion="0.0.1"\n');
    await Bun.write(join(src,"lib.rs"),library);
    await Bun.write(join(src,"main.rs"),program);
    const native=compiler(dir);
    checkPackage(dir,native,src,["lib","main"],[{args:[],out:
      "[10, -4, -4, 0, 2, 3, -8]\n[10, -4, 3, -4, 0, 2, -8]\n"+
      "[1, 200, 200, 255]\n[0, 5, 2147483648, 4294967295]\n[17]\nfalse true\n"}]);
    await checkTool(dir,native,"array_debug",`fn main() {
    let mut values = vec![8, -3, 2];
    let saved = values.clone();
    values.swap(1, 2);
    println!("{{{:?}}} {} {saved:?}", values, 7);
    print!("{values:?}");
    eprint!("{:?}", saved);
}`,[{args:[],out:"{[8, 2, -3]} 7 [8, -3, 2]\n[8, 2, -3]",err:"[8, -3, 2]"}]);

    // The test module takes its external predicates from the harness.
    // Ensure a false answer still trips the translated Rust assertion.
    const suite=join(dir,"suite.ts");
    await Bun.write(suite,`import {checks} from "./jit/tree/lib";
let calls=0;
function verify(a:readonly number[],b:readonly number[]){
    calls++;
    return calls===1&&a.join()==="-2,-2,4,4,7"&&b.join()==="4,-2,7,-2,4";
}
checks(verify);
let failed=false;
try{checks(verify);}catch{failed=true;}
if(!failed||calls!==2)throw Error("test predicate did not run");`);
    const {probe,causes,log}=buildProbe(dir,suite,null);
    expect(causes,log).toBe(0);
    expect(ok(dir,[process.execPath,suite])).toBe("");
    expect(ok(dir,[probe])).toBe("");
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);

test("ordered slices check mutability, array lengths and unsupported bounds",()=>{
  const source=`fn reverse<U: Ord>(input: &mut [U]) { input.swap(0, 1); }
fn main() { let mut pair: [i32; 2] = [5, 8]; reverse(&mut pair); }`;
  for(const compile of [(s:string)=>translate(s),(s:string)=>lowerAggregates(s)]){
    expect(()=>compile(source.replace("&mut [U]","&[U]"))).toThrow("E0596");
    expect(()=>compile(source.replace("input: &mut","mut input: &"))).toThrow("E0596");
    expect(()=>compile(source.replace("let mut","let"))).toThrow("E0596");
    expect(()=>compile(source.replace("&mut pair","&pair"))).toThrow("mutable slice");
    expect(()=>compile(source.replace("i32; 2","i32; 3"))).toThrow("array length");
    expect(()=>compile(source.replace("U: Ord","U: Unknown"))).toThrow("Ord");
  }
});
