import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";
import {compiler,checkTool} from "./tool-outputs";

const units=`#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    File, Directory, Socket, Device,
}
fn main() {
    let kind = Kind::Socket;
    let name = match kind {
        Kind::File => "file",
        Kind::Directory => "directory",
        Kind::Socket => "socket",
        Kind::Device => "device",
    };
    println!("kind: {}", name);
}
`;
const mixed=`#[derive(Copy, Clone)]
enum Segment {
    Empty, Count(i32), Extent { start: i32, end: i32 }, Pair(i32, i32)
}
fn main() {
    let segment = Segment::Extent { start: 3, end: 41 };
    let length = match segment {
        Segment::Empty => 0,
        Segment::Count(n) => n,
        Segment::Extent {start, end} => end - start,
        Segment::Pair(x, y) => x + y,
    };
    println!("length {}", length);
}
`;

test("unit, tuple and named variants retain constructor and pattern shape",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-variants-"));
  try{
    const native=compiler(dir);
    expect(translate(units)).toContain("enum Kind {");
    await checkTool(dir,native,"kind",units,[{args:[],out:"kind: socket\n"}]);
    const ctor="Extent { start: 3, end: 41 }";
    for(const [name,value,length] of [
      ["empty","Empty",0],["count","Count(0)",0],["pair","Pair(10, 32)",42],["named",ctor,38]
    ] as const){
      const source=mixed.replace(ctor,value);
      await checkTool(dir,native,name,source,[{args:[],out:"length "+length+"\n"}]);
    }
    for(const bad of [
      units.replace("Kind::Socket;","Kind::Socket();"),
      units.replace("Kind::Socket =>","Kind::Socket() =>"),
      units.replace("Directory,","File,"),
      mixed.replace(ctor,"Pair(12)"),
      mixed.replace(ctor,"Extent { start: 4 }"),
      mixed.replace("Count(n)","Count"),
      mixed.replace("Pair(x, y)","Pair(x, x)"),
      mixed.replace("Segment::Empty => 0,","")
    ]){
      expect(()=>translate(bad),bad).toThrow();
      const file=join(dir,"invalid.rs");
      await Bun.write(file,bad);
      await expect(compileRust(file)).rejects.toThrow();
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
});
