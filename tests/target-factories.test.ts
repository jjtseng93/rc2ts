import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {rustTokens} from "../src/rust";
import {decodeRustString} from "../src/unescape";
import {Arch} from "../output/rustc_target/src/spec/index";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const spec="rustc_target/src/spec",targets=join(spec,"targets");

// Compare the fields written directly in this factory. Some targets take
// values from another factory, destructure a tuple or overwrite a field.
function checkLiterals(file:string,values:string[]){
  const tokens=rustTokens(readFileSync(file,"utf8"));
  for(const [index,field] of ["llvm_target","arch","pointer_width","data_layout"].entries()){
    const i=tokens.indexOf(field);
    if(i<0||tokens.lastIndexOf(field)!==i||tokens[i+1]!==":")continue;
    const word=tokens[i+2];
    let expected:string|undefined;
    if(field==="arch"&&word==="Arch"&&tokens[i+3]==="::"){
      const name=tokens[i+4] as keyof typeof Arch;
      expect(Object.hasOwn(Arch,name),file).toBeTrue();
      expected=String(Arch[name]);
    }else if(field==="pointer_width"&&/^\d+$/.test(word)&&tokens[i+3]===","){
      expected=word;
    }else if(word.startsWith('"')&&word.endsWith('"')&&
      (tokens[i+3]===","||tokens.slice(i+3,i+8).join("")===".into(),")){
      expected=decodeRustString(word.slice(1,-1));
    }
    if(expected!==undefined)expect(values[index],file+" "+field).toBe(expected);
  }
}

test("all generated target factories agree with Rust literals and run together in JIT and Native AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-targets-"));
  try{
    const sources=join(root,"compiler",targets),out=join(root,"output",targets);
    const names=readdirSync(sources).filter(f=>f.endsWith(".rs")).map(f=>f.slice(0,-3)).sort();
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter(name=>!existsSync(join(out,name+".ts"))),"missing target factories").toEqual([]);
    // Static imports put unit and payload arguments from different callers
    // into the same AOT analysis. A per-module build cannot catch that.
    const specifier=(path:string)=>JSON.stringify(path.replaceAll("\\","/"));
    const program=[
      'import type {Target} from '+specifier(join(root,"output",spec,"index"))+';',
      'function probe(name:string,t:Target){',
      '  console.log(name,t.llvm_target,t.arch,t.pointer_width,t.data_layout,t.metadata.tier,',
      '    t.metadata.host_tools,t.metadata.std,t.options.os,t.options.env,t.options.cpu,',
      '    t.options.pre_link_args.size,t.options.post_link_args.size);',
      '}',
    ];
    for(const [i,name] of names.entries()){
      program.push("import {target as make"+i+"} from "+specifier(join(out,name+".ts"))+";",
        "probe("+JSON.stringify(name)+",make"+i+"());");
    }
    const entry=join(dir,"all.ts");
    await Bun.write(entry,program.join("\n")+"\n");
    const {probe,causes,log}=buildProbe(dir,entry);
    if(causes)throw Error(log);
    const run=(args:string[])=>{
      const result=Bun.spawnSync(args,{cwd:root,env:{...process.env,NO_COLOR:"1",FORCE_COLOR:"0",QNX_TARGET:"/工具鏈🦀"}});
      if(result.exitCode!==0)throw Error(result.stderr.toString());
      return result.stdout;
    };
    const jit=run([process.execPath,"--tsconfig-override=output/tsconfig.json",entry]);
    expect(run([probe]).equals(jit)).toBeTrue();
    const lines=jit.toString().trimEnd().split(/\r?\n/);
    expect(lines.length).toBe(names.length);
    for(const [i,name] of names.entries()){
      const [actual,...fields]=lines[i].split(" ");
      expect(actual).toBe(name);
      expect(fields[0]).not.toMatch(/^(?:|undefined|null)$/);
      expect(fields[1]).toMatch(/^\d+$/);
      expect(fields[2]).toMatch(/^\d+$/);
      expect(fields[3]).toMatch(/^[eE]-/);
      checkLiterals(join(sources,name+".rs"),fields);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
