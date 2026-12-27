import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {IdentKind,TokenKind} from "../output/rustc_ast/src/token.partial";
import {parts} from "../src/item-syntax";
import {lexerTables} from "../src/lexer-tables";
import {moduleIndex} from "../src/modules";
import {configuredItems,groupEnd,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {decodeRustString} from "../src/unescape";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"..");
const client=`
import {Lexer} from ${JSON.stringify(join(root,"output/rustc_parse/src/lexer/mod.partial"))};
import {ParseSess} from ${JSON.stringify(join(root,"src/parse-compat"))};
import {Cursor,FrontmatterAllowed} from ${JSON.stringify(join(root,"output/rustc_lexer/src/lib.partial"))};
import {check_for_substitution,UNICODE_ARRAY} from "./rustc_parse/src/lexer/unicode_chars";
function run(src:string,ch:string,count:number){
    const text="🎁"+src;
    const lexer=new Lexer(new ParseSess(),42,42,text,Cursor.new(text,FrontmatterAllowed.No),null);
    console.log(JSON.stringify(check_for_substitution(lexer,46,ch,count)));
}
for(const [ch] of UNICODE_ARRAY)run(ch.repeat(3),ch,3);
run("“測試💡”extra”","“",1);
run("“”","“",1);
run("“😸","“",1);
run("🎁","🎁",1);
`;

// Compute expected suggestions independently from every upstream table
// entry, including duplicate keys. Lookups must select the first match.
function expected(source:string){
  const tokens=rustTokens(source);
  function array(name:string){
    const open=tokens.indexOf("=",tokens.indexOf(name))+2;
    return parts(tokens.slice(open+1,groupEnd(tokens,open)-1),true)
      .map(row=>parts(row.slice(1,-1),true).map(v=>v.join("")));
  }
  const text=(s:string)=>decodeRustString(s.slice(1,-1));
  const labels=array("ASCII_ARRAY"),rows=array("UNICODE_ARRAY");
  expect(rows.length).toBeGreaterThan(250);
  const tag=(s:string)=>{
    if(s==="None")return null;
    if(s==="Some(token::Ident(kw::Underscore,token::IdentKind::Normal))")return {tag:TokenKind.Ident,first:"_",second:IdentKind.Normal};
    const name=/^Some\(token::(\w+)\)$/.exec(s)?.[1] as keyof typeof TokenKind;
    const n=TokenKind[name];
    expect(typeof n).toBe("number");
    return n;
  };
  const span=(s:string)=>({lo:46,hi:46+Buffer.byteLength(s)});
  function suggestion(ch:string,count:number){
    const [,name,s]=rows.find(r=>text(r[0])===ch)!;
    const [ascii,label,token]=labels.find(r=>r[0]===s)!;
    return [tag(token),{tag:"Other",span:span(ch.repeat(count)),suggestion:text(s).repeat(count),
      ch,u_name:text(name),ascii_str:text(ascii),ascii_name:text(label)}];
  }
  const result:unknown[]=rows.map(r=>suggestion(text(r[0]),3));
  for(const s of ["測試💡",""])result.push([null,{tag:"DirectedQuotes",span:span("“"+s+"”"),
    suggestion:'"'+s+'"',ascii_str:'"',ascii_name:"Quotation Mark"}]);
  result.push(suggestion("“",1),[null,null]);
  return result;
}

test("translated Unicode substitutions preserve token payloads, source offsets and diagnostic fields",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-unicode-"));
  try{
    const compiler=join(root,"compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(compiler,"rustc_parse/src/lexer/unicode_chars.rs"),src=readFileSync(file,"utf8");
    const raw=readFileSync(join(compiler,"rustc_parse/src/diagnostics.rs"),"utf8");
    const declaration=raw.match(/pub\(crate\) enum TokenSubstitution[^]*?\n}/)![0];
    const results=expected(src);
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(compiler,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(src,target,r);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),types=join(out,"rustc_parse/src/diagnostics.data.TokenSubstitution.ts");
      const data=readFileSync(types,"utf8");
      expect(similarity(declaration,data)).toBeGreaterThanOrEqual(.6);
      expect(data).toContain("#[primary_span]");
      expect(data).toContain("maybe-incorrect");
      expect(data).not.toContain("export const");
      for(const entry of [target,types]){
        const {causes,log}=auditProbe(dir,entry,config);
        expect(causes,log).toBe(0);
      }
      const app=join(out,"client.ts");
      await Bun.write(app,client);
      const {probe,causes,log}=buildProbe(dir,app,config);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,app],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd().split("\n").map(row=>JSON.parse(row))).toEqual(results);
      }
      const render=(s:string)=>lexerTables(configuredItems(rustTokens(s,"docs"),cfg).tokens,r.recordIndex!());
      const renamed=src.replaceAll("UNICODE_ARRAY","字元表").replaceAll("check_for_substitution","substitute")
        .replaceAll("peek_delimited","inside").replace("('⩵',","('😸',");
      const alt=render(renamed);
      expect(alt).toContain("字元表.find");
      expect(alt).toContain("function substitute(");
      expect(alt).toContain("['😸',");
      expect(alt).toContain("inside(utf8(");
      for(const [a,b] of [
        ["(*token, sugg)","sugg.add_to_diagnostic(lexer.dcx()); (*token, sugg)"],
        ["Some(token::Lt)","Some(token::Ident)"],["chars.next()?","chars.next_back()?"],
        ["c == ch","c != ch"],[".repeat(count)",".repeat(1)"],["ch.len_utf8()","ch.len_utf16()"],
        ["span_bug(span, msg)","span_bug(span, other)"],["suggestion,\n            ch:","other,\n            ch:"]
      ]){
        expect(src).toContain(a);
        expect(()=>render(src.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
