import {test,expect} from "bun:test";
import {join,resolve} from "node:path";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {buildProbe,auditProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),caller=`
import {DelimSpan} from "${root}/output/rustc_ast/src/tokenstream.partial";
import {expand_trace_macros} from "./rustc_builtin_macros/src/trace_macros";
import {Session,CompilerInput,new_parser_from_source_str,StripTokens} from "${root}/src/interface";
import {ExtCtxt} from "@rc2ts/expand";
const input="(true) (true false) ((true)) () (false) (/* 文🦀 */ true)";
const sess=new Session({input:CompilerInput.Str("input",input)});
const parser=new_parser_from_source_str(sess.psess,"input",input,StripTokens.Nothing);
const cx=new ExtCtxt(sess,{id:1,lint_node_id:1,is_trailing_mac:false});
for(let i=0;i<6;i++){
  const args=parser.parse_delim_args();
  if(!(args.dspan instanceof DelimSpan))throw Error("delimiter");
  const result=expand_trace_macros(cx,args.dspan.entire(),args.tokens);
  if(!("Ready" in result)||result.Ready.make_expr()?.kind.tag!=="Tup")throw Error("dummy");
  if(cx.trace_macros()!==(i!==4))throw Error("flag");
}
if(sess.dcx().errors.length!==3)throw Error("diagnostics");
console.log(String(sess.dcx().errors[0]));
`;
test("keyword macros consume one token tree and return a valid dummy even after diagnostics",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"token-match-"));
  try{
    const compiler=join(root,"compiler"),file=join(compiler,"rustc_builtin_macros/src/trace_macros.rs");
    const source=await Bun.file(file).text();
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(translate(source.replaceAll("expand_trace_macros","expand_other").replace("kw::True) => true","kw::True) => false"),target,r))
        .toContain("kw.True) ? false");
      for(const altered of [source.replace("token.is_keyword","token.is_ident"),source.replace("err |= ","err = "),
        source.replace("diagnostics::TraceMacros","diagnostics::Alien"),source.replace("any_valid","any")])
        expect(()=>translate(altered,target,r)).toThrow();
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      const paths=(await Bun.file(cfg).json()).compilerOptions.paths;
      expect(paths.rustc_macros).toHaveLength(1);
      expect(paths.rustc_macros).toEqual(paths["@rc2ts/derive/rustc_macros"]);
      await Bun.write(entry,caller);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,log,causes}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("SyntaxError: trace_macros! accepts only `true` or `false` at byte 7\n");
      }
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
},150000);
