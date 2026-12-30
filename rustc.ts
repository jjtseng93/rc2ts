#!/usr/bin/env bun
import {packageLibrary} from "./src/package-library";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join, parse, resolve, sep} from "node:path";
import {parseArgs} from "node:util";
import pkg from "./package.json";
import {demoDescription} from "./src/demos";
import {hostCfg,targetTriple} from "./src/rust";

import {EarlyDiagCtxt, extensions} from "./src/session";
import {build_session_options,opt_levels} from "./output/rustc_session/src/config.partial";

const errorCodes="output/rustc_error_codes/src/error_codes";
const docs=new Map([
  ["--docs","README.md"],
  ["--docs-dev","DEVELOPMENT.md"],
  ["--docs-trans","TRANSPILE.md"],
  ["--docs-roadmap","ROADMAP.md"],
  ["--docs-license","LICENSE"],
  ["--docs-notice","NOTICE.md"],
]);
const help=`Usage: rustc [OPTIONS] INPUT

Options:
    -h, --help                  Display this message
    -V, --version               Print version, runtime, platform and tool availability
        --demo-list             Show bundled examples, arguments and expected output
        --demo, --demo-<name>   Print examples/<name>.rs to stdout (default: hello)
        --readme, --docs        Render README.md in the terminal and exit
        --docs-dev              Show the development guide
        --docs-trans            Show the translation log
        --docs-roadmap          Show milestones and release criteria
        --docs-license          Show project and bundled upstream licenses
        --docs-notice           Show third-party notices and sources
${Bun.isStandaloneExecutable?"":`        --build-aot             Build a native rustc executable in the current directory
        --demo-check            Run every demo via JIT and Native AOT, TS and LLVM IR
`}    -v, --verbose               Use verbose output
        --explain CODE          Explain a Rust error code
        --emit KIND[=PATH],...  ${[...extensions.keys()].join(", ")} (default: link)
    -o FILENAME                 Write output to FILENAME
        --out-dir DIR           Write compiler-named files to DIR
        --keep-going            Continue after failed scores in --emit=ts directory mode
        --crate-name NAME       Specify the crate name
        --crate-type bin        Build an executable crate
        --edition YEAR          2015, 2018, 2021 or 2024
        --target TARGET         Select a supported target tuple
        --print INFO            crate-name, file-names, host-tuple, target-list or cfg
    -O                          Equivalent to -C opt-level=3
    -C, --codegen OPT[=VALUE]   Use -C help to list options

Use - for standard input. Use --emit=llvm-ir=- to print IR.
Only --emit=ts uses the Rust-to-TypeScript translator.`;
const host=targetTriple(hostCfg())??process.arch+"-"+process.platform;
const targets=["aarch64","x86_64"].flatMap(a=>["gnu","musl"].map(e=>a+"-unknown-linux-"+e));
if(process.platform==="darwin")targets.push("aarch64-apple-darwin","x86_64-apple-darwin");

function cfg(target:string,debug_assertions:boolean){
  const [arch,vendor,os,env=""]=target.split("-");
  const values=[...hostCfg(arch,os==="apple"?"macos":os)].filter(x=>
    !x.startsWith("target_c_") && !x.startsWith("target_has_atomic_load_store") &&
    x!=="target_has_atomic" && !x.startsWith("target_vendor=") && !x.startsWith("target_env=") &&
    (debug_assertions || x!=="debug_assertions"));
  values.push("target_abi=","target_vendor="+vendor,"target_env="+env);
  return values.map(x=>x.replace(/=(.*)$/,'="$1"')).sort().join("\n");
}

async function translate(input:string,dest:string|undefined,outDir:string|undefined,options:string[],target?:string,keepGoing=false){
  const {translateTree,translateFile}=await import("./src/main");
  const {sourceOptions}=await import("./src/source-options");
  const sources=sourceOptions(options);
  const arches=options.filter(x=>x.startsWith("--arch="));
  if(arches.length>1 || (target && arches.length))throw Error("specify only one target architecture");
  const arch=arches[0]?.slice(7)??target?.split("-")[0];
  if(target)sources.targets.targetOS=target.includes("apple")?"macos":"linux";
  if(statSync(input).isDirectory()){
    if(dest)throw Error("use --out-dir for a source tree");
    const root=resolve(input),out=resolve(outDir??"output");
    if(root===out || out.startsWith(root+sep) || root.startsWith(out+sep))throw Error("source and output trees must be separate");
    const {written,errors}=await translateTree(root,out,arch,sources,{keepGoing});
    for(const error of errors)console.error(error);
    console.log(input+" → "+out+" 成功 "+written+"，未支援 "+errors.length);
    if(errors.length)process.exitCode=1;
  }else{
    await translateFile(input,dest,undefined,arch,sources);
  }
}

function demoFiles(){
  return readdirSync(join(import.meta.dir,"examples"),{withFileTypes:true})
    .filter(entry=>entry.isFile() && entry.name.endsWith(".rs"))
    .map(entry=>entry.name).sort();
}

async function printDemo(option:string){
  const files=demoFiles();
  if(option==="--demo-list"){
    for(const file of files)console.log(demoDescription(file,await Bun.file(join(import.meta.dir,"examples",file)).text()));
    return;
  }
  if(option==="--demo-check"){
    if(Bun.isStandaloneExecutable)throw Error("SKIP --demo-check needs the Bun source CLI. Run bunx "+pkg.name+" --demo-check");
    const {checkDemos}=await import("./src/demo-check");
    if(!checkDemos(join(import.meta.dir,"rustc.ts"),files,findClang(),aotUnavailable()))process.exitCode=1;
    return;
  }
  const name=option==="--demo"?"hello":option.slice("--demo-".length);
  const file=files.find(file=>file===name+".rs");
  if(!file)throw Error("unknown demo: "+name+" (use --demo-list)");
  await Bun.write(Bun.stdout,await Bun.file(join(import.meta.dir,"examples",file)).bytes());
}

function findClang(){
  return Bun.which("clang")??Bun.which("clang-19");
}

function printVersion(verbose:boolean){
  if(verbose){
    console.log("rustc "+pkg.version+" ("+pkg.name+")\nbinary: rustc\nhost: "+host+"\nrelease: "+pkg.version);
  }else{
    console.log(pkg.name+": "+pkg.description);
    console.log("Version:",pkg.version);
  }
  console.log("Runtime: Bun "+Bun.version);
  console.log("Platform: "+process.platform+"/"+process.arch);
  console.log("Compiler:",Bun.isStandaloneExecutable?"Native AOT":"Bun JIT");
  console.log("Built-in outputs: TypeScript, MIR, LLVM IR (default target, opt-level=0)");
  const clang=findClang();
  console.log("Clang:",clang??"not found in PATH");
  console.log("Native linking:",clang?"requires a working system linker and libraries":"unavailable without Clang");
}

function licenseFiles(dir:string):string[]{
  const files:string[]=[];
  for(const entry of readdirSync(join(import.meta.dir,dir),{withFileTypes:true})){
    const relative=dir+"/"+entry.name;
    if(entry.isDirectory())files.push(...licenseFiles(relative));
    else if(entry.isFile())files.push(relative);
  }
  return files.sort();
}

// Documentation always carries ANSI styling, including when piped to less -R.
function docHeading(text:string){return "\x1b[1;35m"+text+"\x1b[0m\n";}

async function printDocs(option:string){
  const path=docs.get(option);
  if(!path)throw Error("unknown document: "+option+" (use --help)");
  if(path==="LICENSE"){
    for(const file of [path,...licenseFiles("LICENSE-RUST")]){
      const text=await Bun.file(join(import.meta.dir,file)).text();
      await Bun.write(Bun.stdout,docHeading("=== "+file+" ===")+text.trimEnd()+"\n\n");
    }
    return;
  }
  const markdown=await Bun.file(join(import.meta.dir,path)).text();
  const rendered=Bun.markdown?.ansi?.(markdown,{hyperlinks:true})??(docHeading(path)+markdown);
  await Bun.write(Bun.stdout,rendered.endsWith("\n")?rendered:rendered+"\n");
}

const executable=process.platform==="win32"?"rustc.exe":"rustc";

function aotUnavailable(){
  if(Bun.isStandaloneExecutable)return "requires the Bun source CLI";
  // Canary releases have shipped --aot before the corresponding stable version.
  const help=Bun.spawnSync([process.execPath,"compile","--help"],{cwd:import.meta.dir});
  const flags=help.stdout.toString()+"\n"+help.stderr.toString();
  if(help.exitCode!==0 || !/^\s*--aot\s/m.test(flags) || !/^\s*--asset[=\s]/m.test(flags))
    return "requires Bun with native 'bun compile --aot' and --asset (running "+Bun.version+
      "). Upgrade Bun to a build that supports both options, e.g. Bun 1.5.0 Canary. Check 'bun compile --help'.";
}

function buildAot(){
  const reason=aotUnavailable();
  if(reason)throw Error("--build-aot "+reason);
  const dest=resolve(executable);
  if(existsSync(dest))console.error("warning: a successful build will replace "+dest);
  // Stage on the same filesystem so a failed build leaves any prior binary intact.
  const tmp=mkdtempSync(resolve(".rustc-aot-"));
  try{
    const file=join(tmp,executable);
    const result=Bun.spawnSync([process.execPath,"compile","--no-script","--aot",
      "--tsconfig-override=output/tsconfig.json",
      ...[...docs.values(),"LICENSE-RUST"].flatMap(path=>["--asset",path]),
      "--asset",errorCodes,...demoFiles().flatMap(file=>["--asset","examples/"+file]),
      "./rustc.ts","--outfile",file],
      {cwd:import.meta.dir,stdout:"inherit",stderr:"inherit"});
    if(result.exitCode!==0)throw Error("Native AOT build failed");
    renameSync(file,dest);
    console.log(dest);
  }finally{rmSync(tmp,{recursive:true,force:true});}
}

async function cli(argv:string[]){
  if(argv[0]?.startsWith("--docs-")){
    if(argv.length!==1)throw Error("use "+argv[0]+" alone");
    return printDocs(argv[0]);
  }
  if(argv[0]==="--demo" || argv[0]?.startsWith("--demo-")){
    if(argv.length!==1)throw Error("use "+argv[0]+" alone");
    return printDemo(argv[0]);
  }
  const options:string[]=[];
  const wantsTS=argv.some((arg,i)=>arg.startsWith("--emit=") ? /(^|,)ts(=|,|$)/.test(arg.slice(7)) :
    arg==="--emit" && /(^|,)ts(=|,|$)/.test(argv[i+1]??""));
  const isSourceOption=wantsTS?(await import("./src/source-options")).isSourceOption:undefined;
  const args=argv.filter(arg=>{
    if(arg.startsWith("--arch=") || (isSourceOption?.(arg) && !/^--edition=\d+$/.test(arg) &&
       (!arg.startsWith("--out-dir=") || /^--out-dir=[\w.-]+=/.test(arg)))){
      options.push(arg);return false;
    }
    return true;
  });
  const {values:v,positionals,tokens}=parseArgs({args,allowPositionals:true,tokens:true,options:{
    help:{type:"boolean",short:"h"},version:{type:"boolean",short:"V"},verbose:{type:"boolean",short:"v"},
    readme:{type:"boolean"},docs:{type:"boolean"},"build-aot":{type:"boolean"},"keep-going":{type:"boolean"},
    explain:{type:"string"},emit:{type:"string",multiple:true},o:{type:"string"},"out-dir":{type:"string"},
    "crate-name":{type:"string"},"crate-type":{type:"string"},edition:{type:"string"},target:{type:"string"},
    print:{type:"string",multiple:true},O:{type:"boolean"},codegen:{type:"string",multiple:true,short:"C"},
  }});
  if(!argv.length || v.help){console.log(help);return;}
  if(v["build-aot"]){
    if(argv.length!==1)throw Error("use --build-aot alone");
    return buildAot();
  }
  if(v.version)return printVersion(!!v.verbose);
  if(v.readme || v.docs)return printDocs("--docs");
  if(v.explain!==undefined){
    const code=String(v.explain).replace(/^E/,"");
    if(!/^\d{1,4}$/.test(code))throw Error("invalid error code");
    const file=Bun.file(join(import.meta.dir,errorCodes,"E"+code.padStart(4,"0")+".md"));
    if(!await file.exists())throw Error("unknown error code: "+v.explain);
    console.log((await file.text()).trimEnd());return;
  }
  const emit=v.emit??[];
  const tsOnly=emit.length>0 && emit.every(list=>list.split(",").every(arg=>arg.split("=")[0]==="ts"));
  if(v["keep-going"]&&(!tsOnly||v.print))throw Error("--keep-going requires --emit=ts with a source directory");
  if(!tsOnly && options.length)throw Error(options[0]+" requires --emit=ts");
  const seen=new Set<string>();
  for(const token of tokens){
    if(token.kind!=="option")continue;
    if(token.value==="")throw Error("missing argument for "+token.rawName);
    if(!["emit","print","codegen","O"].includes(token.name) && seen.has(token.name))throw Error("option given more than once: "+token.rawName);
    seen.add(token.name);
  }
  if(v.o && v["out-dir"])console.error("warning: ignoring --out-dir flag due to -o flag");
  const dir=v.o?undefined:v["out-dir"];
  if(v.codegen?.includes("help")){
    console.log("-C opt-level=0|1|2|3|s|z\n-C extra-filename=SUFFIX\n-C debug-assertions=yes|no\n-C overflow-checks=yes|no");
    return;
  }
  if(v["crate-type"] && v["crate-type"]!=="bin")throw Error("only --crate-type=bin is supported");
  const target=v.target??host;
  if(v.target && !targets.includes(v.target))throw Error("unsupported target: "+target);
  if(positionals.length>1)throw Error("multiple input filenames provided");
  const input=positionals[0];
  // Older Bun releases must reach the build diagnostics without parsing
  // every generated compiler module first.
  const {invoke,Invocation}=await import("./src/driver-interface");
  const {depInfo,emitMir}=await import("./src/rustc-output");
  const request=new Invocation(emit,input,v.edition,v["crate-name"],v.o,dir);
  if(input&&input!=="-"&&!tsOnly){
    request.loadLibrary=packageLibrary;
    const {toolModules}=await import("./src/tool-modules");
    request.loadModules=(file,source)=>toolModules(file,source,hostCfg(target.split("-")[0],target.includes("apple")?"macos":"linux"));
  }
  if(v.target){
    request.targetOS=v.target.includes("apple")?"darwin":"linux";
    request.targetArch=v.target.startsWith("x86_64")?"x64":"arm64";
  }
  for(const token of tokens){
    if(token.kind!=="option")continue;
    if(token.name==="O")request.opt_positions("O").push(token.index);
    if(token.name==="codegen" && token.value!==undefined)request.opt_strs_pos("C").push(token.index,token.value);
  }
  request.warn_unspecified_edition=argv.length===1 && !!input && !input.startsWith("-");
  if(tsOnly || v.print){
    request.options=build_session_options(new EarlyDiagCtxt(),request,!!input);
  }else{
    request.trace=process.env.RC2TS_TRACE==="1";
    const rustc=await import("./output/rustc/src/main.partial");
    const status=await invoke(request,rustc.main);
    if(request.trace){
      console.error("rustc::main",request.entry?.stack?.split("\n").slice(1).join("\n")??"");
      console.error(request.events.join(" -> "),"exit",status);
    }
    if(status!==0){process.exitCode=status;return;}
  }
  const session=request.options;
  if(!session)throw Error("driver did not create a session");
  const level=opt_levels[session.optimize],extra=session.cg.extra_filename;
  const emits=session.output_types.paths;
  const stem=input && input!=="-"?parse(input).name:"rust_out";
  const name=session.crate_name??stem.replaceAll("-","_");
  const base=(session.crate_name??stem)+extra;
  if((tsOnly || v.print) && session.crate_name && !/^[\p{L}\p{N}_]+$/u.test(name))throw Error("invalid crate name: "+name);
  if(v.print){
    for(const what of v.print){
      if(what==="host-tuple")console.log(host);
      else if(what==="target-list")console.log(targets.slice().sort().join("\n"));
      else if(what==="cfg")console.log(cfg(target,session.debug_assertions));
      else if(!input)throw Error("no input filename given");
      else if(what==="crate-name")console.log(name);
      else if(what==="file-names")console.log(v.o?basename(v.o):base+extensions.get("link"));
      else throw Error("unsupported print request: "+what);
    }
    return;
  }
  if(!input)throw Error("no input filename given");
  const tree=tsOnly && input!=="-" && statSync(input).isDirectory();
  if(v["keep-going"]&&!tree)throw Error("--keep-going requires a source directory");
  if(tree)return translate(input,emits.get("ts")??v.o,dir,options,v.target,v["keep-going"]);
  const adapt=v.o && [...emits.values()].filter(x=>x===undefined).length>1;
  if(adapt)console.error("warning: output file name will be adapted for each output type");
  const paths=new Map<string,string>();
  const used=new Set<string>();
  const defaultTS=emits.has("ts") && !emits.get("ts") && !dir && !v.o && input!=="-" && !session.crate_name && !extra;
  const inputStat=input==="-"?undefined:statSync(input);
  for(const [kind,path] of emits){
    let dest=path;
    if(dest===undefined && v.o && !adapt)dest=v.o;
    if(defaultTS && kind==="ts"){
      dest=input.replace(/\.rs$/,".ts");
    }
    const prefix=v.o?parse(v.o).name:kind==="metadata"?name+extra:base;
    dest??=join(v.o?dirname(v.o):dir??".",(kind==="metadata"?"lib":"")+prefix+extensions.get(kind));
    if(dest!=="-" && inputStat && existsSync(dest)){
      const stat=statSync(dest);
      if(stat.dev===inputStat.dev && stat.ino===inputStat.ino)throw Error("output would overwrite input");
      for(const dependency of request.dependencies){
        const dep=statSync(dependency);
        if(dep.dev===stat.dev&&dep.ino===stat.ino)throw Error("output would overwrite dependency "+dependency);
      }
    }
    const key=resolve(dest);
    if(used.has(key))throw Error("multiple outputs share path "+dest);
    used.add(key);
    paths.set(kind,dest);
  }
  const linkStdout=paths.get("link")==="-";
  const translateStdin=input==="-" && paths.has("ts");
  const tmp=translateStdin || linkStdout?mkdtempSync(join(tmpdir(),"rustc-")):undefined;
  try{
    const source=translateStdin?join(tmp!,"rust_out.rs"):input;
    if(translateStdin)await Bun.write(source,request.stdin??await Bun.stdin.arrayBuffer());
    if(dir)mkdirSync(dir,{recursive:true});
    if(paths.has("ts")){
      const dest=paths.get("ts")!;
      await translate(source,defaultTS?undefined:dest,dir,options,v.target);
      paths.delete("ts");
    }
    if(!paths.size)return;
    const {mir,ir}=request;
    for(const [kind,path] of paths){
      const out=path==="-"?Bun.stdout:path;
      if(kind==="mir" && mir){await Bun.write(out,emitMir(mir));continue;}
      if(kind==="dep-info" && request.depInfo){await Bun.write(out,depInfo(input,[...paths.values()],request.dependencies));continue;}
      // rustc writes an empty metadata file for a bin crate.
      if(kind==="metadata" && request.metadata){await Bun.write(out,"");continue;}
      if(!ir)throw Error("driver did not emit "+kind);
      if(kind==="llvm-ir" && level==="0" && !v.target){await Bun.write(out,ir+"\n");continue;}
      const flags=kind==="llvm-ir"?["-S","-emit-llvm"]:kind==="llvm-bc"?["-c","-emit-llvm"]:
        kind==="obj"?["-c"]:kind==="asm"?["-S"]:[];
      const clang=findClang();
      if(!clang)throw Error("clang is required for this output");
      const dest=kind==="link" && linkStdout?join(tmp!,"bin"):path;
      const result=Bun.spawnSync([clang,"-x","ir","-","-Wno-override-module","-O"+level,
        ...(v.target?["--target="+target]:[]),...flags,
        ...(kind==="link" && ir.includes(" frem ")?["-lm"]:[]),"-o",dest==="-"?"-":resolve(dest)],
        {stdin:Buffer.from(ir),stdout:"inherit",stderr:"inherit"});
      if(result.exitCode!==0)throw Error("clang failed");
      if(dest!==path)await Bun.write(Bun.stdout,Bun.file(dest));
    }
  }finally{if(tmp)rmSync(tmp,{recursive:true,force:true});}
}

if(import.meta.main){
  try{await cli(Bun.argv.slice(2));}
  catch(error){console.error("error:",error instanceof Error?error.message:error);process.exitCode=1;}
}
