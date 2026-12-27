import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {internProjection} from "../src/intern-projection";
import {internTests} from "../src/intern-tests";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {deriveRegistration} from "./derivation";

const root=join(import.meta.dir,"../compiler"),dir="rustc_span/src";
const file=join(root,dir,"symbol/tests.rs"),source=readFileSync(file,"utf8");
const caller=`import {Interner,Symbol,ByteSymbol,Ident,kw,PREDEFINED_SYMBOLS_COUNT} from "rustc_span/symbol/@interner";
import {create_default_session_globals_then} from "rustc_span/@session-intern";
const i=Interner.prefill(["a","🦀💫"], ["雲"]);
const s=Uint8Array.of(255,0,128);
const b=i.intern_byte_str(s);
s[0]=1;
const copy=i.get_byte_str(b);copy[0]=2;
console.log(i.get_byte_str(b)[0],i.intern_byte_str(Buffer.from("🦀💫")).as_u32());
console.log(i.get_str(i.intern_str("\\ufeff💠")),i.intern_str("é").as_u32()!==i.intern_str("é").as_u32());
const a=Interner.with_extra_symbols(["🦀💫"]);
console.log(a.intern_str("🦀💫").as_u32()===PREDEFINED_SYMBOLS_COUNT);
console.log(a.intern_str("A").as_u32()-a.intern_str("0").as_u32(),a.intern_str("z").as_u32()-a.intern_str("a").as_u32());
try{Interner.with_extra_symbols(["break"])}catch(e){console.log(String(e))}
create_default_session_globals_then(()=>{
    const v=Symbol.intern("🐈💠");
    const y=ByteSymbol.intern(Buffer.from("🐈💠"));
    console.log(v.as_str(),v.as_u32()===y.as_u32(),Ident.from_str("'break").without_first_quote().name.as_u32()===kw.Break.as_u32());
});
try{Symbol.intern("🐈💠")}catch(e){console.log(String(e))}
`;

test("cross-kind symbol indexes preserve bytes and session-local decoding in both target configurations",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-intern-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const counts:number[]=[];
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch);
      const env=new Map([["CFG_RELEASE",arch==="arm64"?"release💠":"break"]]);
      const m=moduleIndex(root,out,hostCfg(arch),await deriveRegistration(temp),undefined,[],undefined,undefined,env,targets);
      const files=new Map<string,string>();
      for(const f of [join(root,dir,"edition.rs"),file]){
        const target=m.target(f),r=m.resolver(f,target,dep=>files.get(dep),true);
        const text=readFileSync(f,"utf8"),code=translate(text,target,r);
        expect(similarity(text,code)).toBeGreaterThanOrEqual(.6);
        files.set(f,code);await Bun.write(target,code);
      }
      await m.writePaths(files,true);
      const tsconfig=join(out,"tsconfig.json"),tests=m.target(file);
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const model=join(out,dir,"symbol.interner.ts"),globals=join(out,dir,"lib.session-intern.ts");
      const prefill=readFileSync(model,"utf8").split("const PREFILL = [")[1].split("\n];")[0];
      const entries=prefill.split("\n").filter(s=>s.trim()).map(s=>JSON.parse(s.trim().slice(0,-1)));
      expect(entries.length).toBeGreaterThan(2000);
      counts.push(entries.length);
      expect(entries.filter(s=>s===env.get("CFG_RELEASE")).length).toBe(1);
      for(const target of [globals,model]){
        const {causes,log}=auditProbe(temp,target,tsconfig);
        expect(causes,log).toBe(0);
      }
      for(const f of [tests,entry]){
        const {causes,probe,log}=buildProbe(temp,f,tsconfig);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,f],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          const expected="255 1\n\ufeff💠 true\ntrue\n10 25\n"+
            "Error: duplicate symbols in the rustc symbol list and the extra symbols added by the driver: [[98, 114, 101, 97, 107]]\n"+
            "🐈💠 true true\nError: missing session globals\n";
          expect(run.stdout.toString()).toBe(f===tests?"":expected);
        }
      }
      const resolver=m.resolver(file,tests,dep=>files.get(dep),true);
      const ctx=resolver.recordIndex!(),owner=ctx.scope.find(["Interner"])!.owner;
      const incompatible={...owner,source(){
        const original=owner.source();
        return {...original,tokens:original.tokens.map(t=>t==="alloc_slice"?"retain_reference":t)};
      }};
      expect(()=>internProjection(ctx,incompatible,resolver.compatPath!,true,new Set(["Break"]))).toThrow();
      for(const [from,to] of [['"cat"), Symbol::new','"cat"), ByteSymbol::new'],
        ["kw::Break","kw::UnknownKeyword"],["without_first_quote()","other()"],["i.intern_str","i.intern_byte_str"]]){
        expect(source).toContain(from);
        expect(()=>internTests(rustTokens(source.replace(from,to),true),resolver,resolver.compatPath!)).toThrow();
      }
    }
    expect(counts[0]).toBe(counts[1]+1);
    const missing=moduleIndex(root,join(temp,"missing"),hostCfg("arm64"),undefined,undefined,[],undefined,undefined,new Map(),targets);
    const r=missing.resolver(file,missing.target(file),()=>undefined,true);
    const ctx=r.recordIndex!(),owner=ctx.scope.find(["Interner"])!.owner;
    expect(()=>internProjection(ctx,owner,r.compatPath!,true,new Set(["Break"]))).toThrow(/unresolved symbol expansion/);
  }finally{rmSync(temp,{recursive:true,force:true});}
},150_000);
