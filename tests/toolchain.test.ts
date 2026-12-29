import {flagSources,implFlagRules} from "./bitflags-fixture";
import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {deriveRegistration} from "./derivation";
import {sourceOptions} from "../src/source-options";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Driver,run} from "./toolchain-aot";
import {LinkerFlavor as F,LinkerFlavorCli as Cli,Cc,Lld,LldFlavor} from "../output/rustc_target/src/spec/index";
import {PathBuf,Features,LinkerFeatures} from "../output/rustc_codegen_ssa/src/back/link.api";
import {get_toolchain_binary} from "../output/rustc_codegen_cranelift/src/toolchain";
import {linker_and_flavor} from "../output/rustc_codegen_ssa/src/back/link.toolchain";
import {with_cli_hints,with_linker_hints} from "../output/rustc_target/src/spec/mod.hints";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),id="rustc_codegen_cranelift/src/toolchain";
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");

test("tool discovery uses the selected cfg and the actual Target records",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-toolchain-"));
    try{
        const flags=join(dir,"flags");
        const rules=implFlagRules.replace("bits: u8","bits: u16").replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
        for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64","windows"]){
            const cfg=arch==="windows"?hostCfg("x64","windows"):hostCfg(arch,"linux");
            const db=moduleIndex(compiler,output,cfg,await deriveRegistration(dir),"../rust/library",[flags],undefined,undefined,new Map(),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(arch==="windows"){
                expect(()=>gen(src)).toThrow("Unix");
                continue;
            }
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("get_toolchain_binary","查詢").replace('"gcc"','"新工具🐈"'));
            expect(changed).toContain('function 查詢(');
            expect(changed).toContain('.replaceAll("新工具🐈"');
            expect(()=>gen(src.replace(".replace(", ".replace_once("))).toThrow();
            expect(()=>gen(src.replace("linker.file_name()", "linker.file_stem()"))).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},210_000);

test("ordered linker patterns and command line precedence",()=>{
    const s=new Driver(),cg=s.opts.cg;
    const cases:[F,string][]=[
        [F.Gnu(Cc.Yes,Lld.Yes),"cc"],[F.Gnu(Cc.No,Lld.Yes),"lld"],[F.Gnu(Cc.No,Lld.No),"ld"],
        [F.Darwin(Cc.Yes,Lld.No),"cc"],[F.Darwin(Cc.No,Lld.Yes),"lld"],[F.Darwin(Cc.No,Lld.No),"ld"],
        [F.Msvc(Lld.No),"link.exe"],[F.Msvc(Lld.Yes),"lld"],[F.EmCc,"emcc"],[F.Bpf,"bpf-linker"],
        [F.WasmLld(Cc.Yes),"cc"],[F.WasmLld(Cc.No),"lld"],[F.Unix(Cc.Yes),"cc"],[F.Unix(Cc.No),"ld"],
        [F.Llbc,"llvm-bitcode-linker"],
    ];
    for(const [flavor,name] of cases){
        s.target.linker_flavor=flavor;
        const [path,chosen]=linker_and_flavor(s);
        expect(path.text).toBe(name);
        expect(chosen).toEqual(flavor);
    }
    s.target.linker="/bin/target-gcc";
    s.target.linker_flavor=F.Gnu(Cc.No,Lld.No);
    expect(linker_and_flavor(s)[0].text).toBe(s.target.linker);
    cg.linker_flavor=Cli.Llbc;
    expect(linker_and_flavor(s)[0].text).toBe("llvm-bitcode-linker");
    cg.linker_flavor=Cli.Ld;
    expect(linker_and_flavor(s)[0].text).toBe("ld");
    cg.linker_features.enabled=new Features(LinkerFeatures.LLD);
    expect(linker_and_flavor(s)[0].text).toBe("lld");
    cg.linker=PathBuf.from("not-lld");
    expect(linker_and_flavor(s)[0].text).toBe("not-lld");
    cg.linker_flavor=null;
    cg.linker_features.enabled=new Features(0);
    cg.linker_features.disabled=new Features(LinkerFeatures.LLD);
    cg.linker=PathBuf.from("rust-lld");
    expect(linker_and_flavor(s)[1]).toEqual(F.Gnu(Cc.No,Lld.No));
    cg.linker=PathBuf.from("..");
    expect(()=>linker_and_flavor(s)).toThrow("couldn't extract file stem");
});

test("CLI hints, lexical Unix operations and Unicode version suffixes",()=>{
    const base=F.Gnu(Cc.Yes,Lld.No);
    expect(with_cli_hints(base,Cli.Lld(LldFlavor.Ld64))).toEqual(F.Gnu(Cc.No,Lld.Yes));
    expect(with_cli_hints(base,Cli.Msvc(Lld.No))).toEqual(F.Gnu(Cc.No,Lld.No));
    expect(with_cli_hints(base,Cli.Em)).toEqual(F.Gnu(Cc.Yes,Lld.Yes));
    expect(with_linker_hints(base,"wasm-ld-１２")).toEqual(F.Gnu(Cc.No,Lld.Yes));
    expect(with_linker_hints(base,"wasm-ld-Ⅱ")).toEqual(F.Gnu(Cc.No,Lld.Yes));
    expect(with_linker_hints(base,"wasm-ld-♤")).toEqual(base);
    expect(with_linker_hints(base,"llvm-bitcode-linker")).toEqual(F.Llbc);
    const s=new Driver();
    for(const [path,name,out] of [
        ["ld.lld","ld","ld.lld"],["/ld.lld","objcopy","/objcopy"],
        ["a//b/../gcc/.","nm","a//b/../nm"],["/a/./b/ld","/bin/tool","/bin/tool"],
        ["猫🐈/山-clang-12","ar","猫🐈/山-ar-12"],["gcc-gcc","$&","$&-$&"],
        ["gcc","ld-cc","ld-ld-cc"],["./cc","ranlib","./ranlib"],["/foo/.ld","tool","/foo/.tool"]
    ]){
        s.opts.cg.linker=PathBuf.from(path);
        expect(get_toolchain_binary(s,name).text).toBe(out);
        expect(s.opts.cg.linker.text).toBe(path);
    }
    expect(()=>PathBuf.from("\ud800")).toThrow("UTF-8");
});

test("toolchain, linker options and flavor hints share a Native caller",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-linker-"));
    try{
        for(const f of [target,...["rustc_codegen_ssa/src/back/link.toolchain.ts","rustc_codegen_ssa/src/back/link.api.ts",
            "rustc_target/src/spec/mod.tags.ts","rustc_target/src/spec/mod.hints.ts"].map(n=>join(output,n))]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"toolchain-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        expect(run()).toBe("ar /tmp/猫/arm-ld-18 lld");
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},200_000);
