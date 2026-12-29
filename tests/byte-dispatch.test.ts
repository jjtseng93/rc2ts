import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {as_bytes} from "../src/source";
import {as_chunks,_mm_loadu_si128,_mm_cmplt_epi8,_mm_cmpeq_epi8,trailing_zeros} from "../src/host-byte-lanes";
import {buildProbe} from "./native-audit";
const root=resolve(import.meta.dir,"..");
const read=(file:string)=>readFileSync(join(root,file),"utf8");
const rs=read("compiler/rustc_span/src/analyze_source_file.rs");
const notes=(text:string)=>text.split("\n").map(l=>l.trim()).filter(l=>l.startsWith("//")&&!l.startsWith("// Generated"));

function reference(text:string){
  let pos=0;
  const lines:number[]=[0],chars:{pos:number;bytes:number}[]=[];
  for(const c of text){
    const bytes=Buffer.byteLength(c);
    if(bytes>1)chars.push({pos,bytes});
    pos+=bytes;
    if(c==="\n")lines.push(pos);
  }
  if(lines.at(-1)===pos)lines.pop();
  return {_0:lines,_1:chars};
}
const inputs=["","a","\n","\n\n","é中🦀\ne\u0301","👨‍👩‍👧‍👦\n😀\n","\n".repeat(64),"abc\n".repeat(25)];
for(let i=0;i<32;i++)for(const c of ["β","識","🌸"])for(const rest of ["","\n"+"\n123456789abcde".repeat(2)])
  inputs.push("a".repeat(i)+c+rest);
const expected=inputs.map(t=>JSON.stringify(reference(t))).join("\n")+"\n";

test("fixed-size byte views retain the original offsets and leave a short tail",()=>{
  const whole=as_bytes("0𠮷abcdefg\nhijkX23456789ABCDEF\nZ🦀").split_at(1)[1];
  const [blocks,tail]=as_chunks(whole,16);
  const rows=[...blocks.iter().enumerate()];
  expect(rows.length).toBe(2);
  for(const {chunk_index:i,chunk:b} of rows){
    expect(b.data).toBe(whole.data);
    expect(b.byteStart).toBe(1+16*i);
    expect(_mm_loadu_si128(b)).toBe(b);
    for(const n of [-128,-1,0,10,127]){
      let lt=0,eq=0;
      for(let j=0;j<16;j++){
        const v=b.at(j),s=v<128?v:v-256;
        if(s<n)lt+=2**j;
        if(s===n)eq+=2**j;
      }
      expect(_mm_cmplt_epi8(b,n)).toBe(lt);
      expect(_mm_cmpeq_epi8(b,n)).toBe(eq);
    }
  }
  expect(tail.len()).toBe(whole.len()%16);
  expect(()=>as_chunks(whole,0)).toThrow();
  expect(()=>_mm_loadu_si128(tail)).toThrow();
  expect(trailing_zeros(0)).toBe(32);
  for(let i=0;i<16;i++)expect(trailing_zeros(1<<i)).toBe(i);
});

test("cfg_select, SSE2, LSX and the scalar path give equal byte offsets in JIT and Native",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lanes-"));
  try{
    const src=join(dir,"src"),out=join(dir,"out"),file=join(src,"sample/src/inspect.rs");
    const lib=read("compiler/rustc_span/src/lib.rs");
    const types=lib.slice(lib.indexOf("macro_rules! impl_pos"),lib.indexOf("\nimpl<S: Encoder> Encodable<S> for BytePos"))+
      lib.slice(lib.indexOf("pub struct MultiByteChar"),lib.indexOf("\n}",lib.indexOf("pub struct MultiByteChar"))+2);
    await Bun.write(join(src,"sample/Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    await Bun.write(join(src,"sample/src/lib.rs"),types+"\nmod inspect;");
    await Bun.write(file,rs);
    for(const arch of ["arm64","x64","loongarch64","x64-no-sse2"]){
      const cfg=hostCfg(arch==="arm64"?"arm64":"x64");
      if(arch==="loongarch64"){
        cfg.delete("target_arch=x86_64");cfg.delete("target_feature=sse2");
        cfg.add("target_arch=loongarch64");cfg.add("target_feature=lsx");
      }else if(arch==="x64-no-sse2")cfg.delete("target_feature=sse2");
      const index=moduleIndex(src,out,cfg),target=index.target(file);
      const emit=(input:string)=>translate(input,target,index.resolver(file,target,()=>undefined,true));
      const ts=emit(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(notes(ts)).toEqual(notes(rs));
      expect(ts).toContain("chunks.iter().enumerate()");
      expect(emit(rs.replaceAll("chunk_index","slot").replaceAll(/\bchunk\b/g,"window")))
        .toContain("{chunk_index: slot, chunk: window}");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const caller=join(out,"caller.ts");
      await Bun.write(caller,read("tests/byte-dispatch-aot.ts").replace("../output/rustc_span/src/analyze_source_file","./sample/src/inspect"));
      const {probe,causes,log}=buildProbe(dir,caller,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,caller],[probe]]){
        const result=Bun.spawnSync([...cmd,...inputs],{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(expected);
      }
      rmSync(probe);
      if(arch==="x64"||arch==="loongarch64"){
        // A caller retaining the arrays through SourceFile exercises a
        // different AOT path from immediately serializing the scan result.
        await Bun.write(join(out,"file.ts"),read("output/rustc_span/src/lib.partial.ts")
          .replace('"./analyze_source_file"','"./sample/src/inspect"')
          .replace('"../../../src/source"',JSON.stringify(join(root,"src/source"))));
        const retained=join(out,"retained.ts");
        await Bun.write(retained,`import {SourceFile} from "./file";
          const file=SourceFile.new("測試🦀.rs","123456789\\n123456\\n甲🦀");
          console.log(JSON.stringify([file.lines.Lines,file.multibyte_chars]));`);
        const hold=buildProbe(dir,retained,join(out,"tsconfig.json"));
        expect(hold.causes,hold.log).toBe(0);
        const rec=reference("123456789\n123456\n甲🦀");
        for(const cmd of [[process.execPath,retained],[hold.probe]]){
          const r=Bun.spawnSync(cmd,{cwd:out});
          expect(r.exitCode,r.stderr.toString()).toBe(0);
          expect(r.stdout.toString()).toBe(JSON.stringify([rec._0,rec._1])+"\n");
        }
        rmSync(hold.probe);
      }
      if(arch==="arm64"){
        expect(emit(rs.replaceAll("intra_chunk_offset","overflow"))).toContain("let overflow = 0;");
        for(const [a,b] of [["CHUNK_SIZE: usize = 16","CHUNK_SIZE: usize = 32"],[".enumerate()",".rev()"],
          ["_mm_set1_epi8","_mm_bad"],["target_feature(enable = \"lsx\")","target_feature(enable = \"sse2\")"],
          ["lsx_vld::<0>","lsx_vld::<1>"],[".as_ptr()",".missing()"],["byte >= 128","byte >= 127"],
          ["lines.push(RelativeBytePos(index)","lines.push(RelativeBytePos(chunk)"]]){
          expect(rs).toContain(a);expect(()=>emit(rs.replace(a,b)),a).toThrow();
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
