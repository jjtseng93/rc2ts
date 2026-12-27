import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {TokenType,exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {u128} from "../src/compat";
import {moduleIndex} from "../src/modules";
import type {RecordScope} from "../src/record-index";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_parse/src/parser/token_type.rs");
const source=readFileSync(file,"utf8");

test("u128 trailing zeros spans each 32-bit limb and handles zero",()=>{
  expect(u128.trailing_zeros(0n)).toBe(128);
  for(let i=0;i<128;i++)expect(u128.trailing_zeros((1n<<BigInt(i))|(1n<<127n))).toBe(i);
  for(const n of [-1n,1n<<128n])expect(()=>u128.trailing_zeros(n)).toThrow();
});

function client(scope:RecordScope){
  const lines:string[]=[],calls:string[]=[];
  for(const [name,pair] of Object.entries(exp)){
    const [key,value]="kw" in pair&&typeof pair.kw==="string"?["kw",pair.kw]:["tok","tok" in pair?pair.tok:undefined];
    expect(value).toBeDefined();
    lines.push([name,value,pair.token_type].join(" "));
    calls.push(`console.log("${name}", exp.${name}().${key}, exp.${name}().token_type);`);
  }
  expect(calls.length).toBe(107);
  const words=new Map<string,string>(),text=new Map<string,string>();
  for(const [,id,ns,label] of source.matchAll(/TokenType::(\w+) => Some\((kw|sym)::(\w+)\)/g)){
    const word=scope.find([ns,label])?.symbolValue;
    expect(word).toBeDefined();
    words.set(id,word!);
  }
  for(const [,id,literal] of source.matchAll(/TokenType::(\w+) => ("[^"]+")/g))text.set(id,JSON.parse(literal));
  for(let i=0;i<=TokenType.SymSym;i++){
    const id=TokenType[i],kw=words.get(id);
    if(id==="SymPin"||id==="SymBikeshed"){
      lines.push("Error: unhandled value: "+i);
      continue;
    }
    expect(kw!==undefined||text.has(id)).toBe(true);
    lines.push([i,kw??"null",text.get(id)??"`"+kw+"`"].join(" "));
  }
  const ts=`import {exp,TokenType as T,TokenTypeSet,to_string,is_keyword} from "./rustc_parse/src/parser/token_type";
${calls.join("\n")}
if(exp.Pin().token_type!==T.KwMut||exp.Pin().kw!=="pin")throw Error("first matcher");
const a=exp.Pin();
a.token_type=T.Eq;
if(exp.Pin().token_type!==T.KwMut)throw Error("shared pair object");
const s=TokenTypeSet.new();
if(!s.is_empty()||s.iter().next()!==null)throw Error("empty");
for(let i=T.SymSym;i>=0;i--){
    s.insert(i);
    s.insert(i);
    if(!s.contains(i))throw Error("bit missing");
}
const it=s.iter();
s.clear();
if(!s.is_empty()||s.contains(T.SymSym))throw Error("clear");
for(let i=0;i<=T.SymSym;i++){
    try {
        const entry=it.next();
        if(entry===null||entry!==i)throw Error("wrong order");
        console.log(entry,is_keyword(entry),to_string(entry));
    } catch(e){ console.log(String(e)); }
}
if(it.next()!==null||it.next()!==null)throw Error("exhaustion");
for(const item of [T.SymBikeshed,T.SymPin]){
    if(is_keyword(item)!==null)throw Error("unexpected symbol");
    try{to_string(item);}catch(e){console.log(String(e));}
}`;
  const panic="Error: called Option::unwrap() on a None value";
  return {ts,expected:[...lines,panic,panic,""].join("\n")};
}

test("enum, literal expansions and lazy bitset scans agree under JIT and Native",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-mask-"));
  try{
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch),index=moduleIndex(root,out,hostCfg(arch),undefined,undefined,[],undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r),probe=client(r.recordIndex!().scope);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      const comments=(code:string)=>rustTokens(code,true).filter(t=>t.startsWith("//"));
      expect(comments(ts)).toEqual(comments(source));
      const caller=join(out,"client.ts"),config=join(out,"tsconfig.json");
      await Bun.write(target,ts);await index.writePaths(new Map([[file,ts]]),true);
      await Bun.write(caller,probe.ts);
      expect(auditProbe(temp,target,config).causes).toBe(0);
      const native=buildProbe(temp,caller,config);
      expect(native.causes,native.log).toBe(0);
      for(const cmd of [[process.execPath,caller],[native.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(probe.expected);
      }
      const render=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
      for(const [a,b] of [["trailing_zeros","leading_zeros"],["*self)","self)"],[" &= !"," &= "],
        ["t if t ==","t if t !="],["Some(kw::As)","Some(kw::Missing)"],
        ["tok: rustc_ast::token::$tok","tok: rustc_ast::token::Eq"],
        ["exp!(@tok, Eq)","exp!(@tok, Ident)"],["&mut self, token_type","&self, token_type"],
        ["TokenType::Eq =>","TokenType::Unknown =>"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
      const changed=render(source.replaceAll("TokenType","Expected").replaceAll("from_u32_match","decode")
        .replace("unhandled value: {}","錯誤🍐{}").replace("KwAs => Some(kw::As)","KwAs => Some(kw::Async)"));
      expect(changed).toContain("class ExpectedSet");
      expect(changed).toContain("const decode");
      expect(changed).toContain("錯誤🍐");
      expect(changed).toContain("[Expected.KwAs, Some(kw.Async)]");
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},180_000);
