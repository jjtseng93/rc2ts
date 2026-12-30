import {test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkTool,compiler} from "./tool-outputs";

const shares=String.raw`use std::env;
use std::error::Error;

fn half(amount: f64) -> f64 {
    amount / 2.0
}

fn main() -> Result<(), Box<dyn Error>> {
    let amount: f64 = env::args().nth(2).ok_or("missing \"amount\"")?.parse()?;
    let share = half(amount);
    if share < 0.0 {
        print!("negative ");
    }
    println!("value={:7.2} half={:.3}", amount, share);
    Ok(())
}`;

test("f64 arguments preserve Result errors, signed zero and round-to-even precision",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-float-"));
  try{
    const invalid="Error: ParseFloatError { kind: Invalid }\n";
    await checkTool(dir,compiler(dir),"shares",shares,[
      {args:["split"],status:1,out:"",err:'Error: "missing \\"amount\\""\n'},
      {args:["split",""],status:1,out:"",err:"Error: ParseFloatError { kind: Empty }\n"},
      ...[" 2","3tail","0x1.8p1","NaN(x)","1_0"].map(input=>({args:["split",input],status:1,out:"",err:invalid})),
      {args:["split","2.625"],out:"value=   2.62 half=1.312\n"},
      {args:["split","3.375"],out:"value=   3.38 half=1.688\n"},
      {args:["split","-2.625"],out:"negative value=  -2.62 half=-1.312\n"},
      {args:["split","-0.0"],out:"value=  -0.00 half=-0.000\n"},
      {args:["split","+.25e1"],out:"value=   2.50 half=1.250\n"},
      {args:["split","1e21"],out:"value=1000000000000000000000.00 half=500000000000000000000.000\n"},
      {args:["split","1e309"],out:"value=    inf half=inf\n"},
      {args:["split","-NaN"],out:"value=    NaN half=NaN\n"},
    ]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
