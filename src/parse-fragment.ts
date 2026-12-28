import {lexerEntry} from "./lexer-entry";
import { resolve } from "node:path";
import { item, matchArms, parts, top } from "./fragment";
import { groupEnd, rustTokens } from "./rust";
import { moduleIndex, modulePath } from "./modules";
import { checkSimilarity } from "./similarity";
import { readDirective, type Directives } from "./use";
import { tokenFragment } from "./token-fragment";
import { lexerFragment } from "./lexer-fragment";
import { renderCursor } from "./cursor-methods";

function block(t:string[],at:number) {
  return t.slice(at+1,groupEnd(t,at)-1);
}

function selectedArms(t:string[],select:(pattern:string[],value:string[])=>string[]|undefined) {
  const at=top(t,"{");
  const arms=matchArms(block(t,at)).flatMap(({pattern,value})=>{
    const result=select(pattern,value);
    if (!result) return [];
    return [...pattern,"=>",...result,...(result[0]==="{"?[]:[","])];
  });
  return [...t.slice(0,at+1),...arms,"}"];
}

// Project away the diagnostic-only branch for an underscore suffix and
// the lint call. Keep the successful suffix expression from the source.
function literal(value:string[]) {
  const body=block(value,0);
  const start=top(body,"if"),open=top(body,"{",start);
  const suffix=block(body,open);
  const diagnostic=top(suffix,"if"),after=groupEnd(suffix,top(suffix,"{",diagnostic));
  if (suffix.slice(diagnostic,diagnostic+4).join("")!=='ifstring=="_"' || suffix[after]!=="else")
    throw new SyntaxError("字串後綴判斷已變更");
  const lint=top(body,"lint_literal_unicode_text_flow");
  if (body.slice(lint-2,lint).join("")!=="self.") throw new SyntaxError("找不到文字方向檢查");
  return ["{",...body.slice(0,open+1),...suffix.slice(0,diagnostic),...block(suffix,after+1),
    ...body.slice(groupEnd(body,open)-1,lint-2),...body.slice(top(body,";",lint)+1),"}"];
}

// Preserve the let-else, termination check and content boundaries. The two
// lint callbacks require rustc's lint store, which is outside this projection.
function comment(value:string[]) {
  const result=value.slice();
  for(const name of ["lint_unicode_text_flow","lint_doc_comment_unicode_text_flow"]) {
    const i=result.indexOf(name);
    if (i<2 || result.slice(i-2,i).join("")!=="self." || result[i+1]!=="(")
      throw new SyntaxError("找不到註解檢查 "+name);
    const end=groupEnd(result,i+1);
    if (result[end]!==";") throw new SyntaxError("註解檢查呼叫已變更");
    result.splice(i-2,end-i+3);
  }
  return result;
}

function nextToken(body:string[]) {
  const loop=top(body,"loop"),inner=block(body,loop+1);
  const cursor=top(inner,"advance_token"),match=top(inner,"match");
  const head=inner.lastIndexOf("let",cursor);
  if (head<0 || cursor===inner.length || top(inner,"debug")>match || inner[match-3]!=="let") throw new SyntaxError("游標讀取方式已變更");
  const end=groupEnd(inner,top(inner,"{",match));
  const arms=selectedArms(inner.slice(match,end),(p,v)=>{
    if (p.length===5 && (["Ident","Whitespace"].includes(p[4]) ||
        (v.length===3 && v[0]==="token" && v[1]==="::"))) return v;
    if (p.slice(4).join("")==="Literal{kind,suffix_start}") return literal(v);
    if (p[4]==="LineComment" || p[4]==="BlockComment") return comment(v);
  });
  return [...body.slice(0,top(body,";")+1),"loop","{",...inner.slice(head,top(inner,"debug")),
    ...inner.slice(match-3,match),...arms,...inner.slice(end),"}"];
}

function quoted(body:string[]) {
  const check=top(body,"check_for_errors");
  if (check===body.length) throw new SyntaxError("找不到跳脫檢查");
  return [...body.slice(0,check),...body.slice(top(body,";",check)+1)];
}

// ParseSess currently stops at the first emitted error. Select diagnostics
// through emit_err and omit only the recovery token built after the failure.
function numberArm(value:string[]){
  const arm=value.slice();
  for(let i=0;i<arm.length;i++){
    if(arm[i]!=="emit_err")continue;
    const end=groupEnd(arm,i+1);
    if(arm.slice(i-9,i).join("")!=="letguar=self.dcx()." ||
       arm.slice(end,end+9).join("")!==";kind=token::Err(guar)")
      throw SyntaxError("無法確認數字錯誤的恢復分支");
    arm.splice(end+1,8+(arm[end+9]===";"?1:0));
    arm.splice(i-9,3);
    i-=3;
  }
  return arm;
}

export function parseSource(tokens:string[]) {
  const record=item(tokens,"struct","Lexer"),impl=item(tokens,"impl","Lexer");
  const fields=new Set(["psess","start_pos","pos","src","cursor","override_span"]);
  const members=parts(record.body).filter(f=>fields.delete(f[0])).flatMap(f=>[...f,","]);
  if (fields.size) throw new SyntaxError("缺少游標欄位 "+[...fields].join(", "));
  const methods=["dcx","mk_sp","next_token_from_cursor","ident","cook_doc_comment","report_unterminated_block_comment","cook_lexer_literal","src_index",
    "str_from","symbol_from_to","str_from_to","str_from_to_end","cook_quoted"];
  const functions=methods.flatMap(name=>{
    const method=item(impl.body,"fn",name);
    let body=method.body;
    if (name==="next_token_from_cursor") body=nextToken(body);
    if (name==="report_unterminated_block_comment") {
      // Emit the fatal error without the optional nested-delimiter labels.
      const labels=top(body,"let",top(body,"code")),fatal=top(body,"emit_fatal",labels);
      if (labels>=fatal || body.slice(fatal-2).join("")!=="err.emit_fatal();")
        throw new SyntaxError("未結束的註解診斷已變更");
      body=[...body.slice(0,labels),...body.slice(fatal-2)];
    }
    if (name==="cook_lexer_literal") body=selectedArms(body,(p,v)=>p[4]==="Str"?v:["Int","Float"].includes(p[4])?numberArm(v):undefined);
    if (name==="cook_quoted") body=quoted(body);
    return [...method.head,"{",...body,"}"];
  });
  return [...record.head,"{",...members,"}",...impl.head,"{",...functions,"}",
    ...item(tokens,"fn","nfc_normalize").tokens];
}

// Reconstruct the subset of use trees from the original groups, preserving
// the upstream order. Name resolution still runs against the entire module.
function imports(tokens:string[]) {
  const wanted=new Set(["token","IdentKind","Token","TokenKind","Cursor","FrontmatterAllowed","Mode","ParseSess","BytePos","Pos","Span","Symbol","AttrStyle","CommentKind","DocStyle","DiagCtxtHandle","Base"]);
  const use:Directives={uses:[],modules:[]};
  for(let i=0;i<tokens.length && tokens[i]==="use";) i=readDirective(tokens,i,use);
  const groups=new Map<string,string[]>();
  for(const binding of use.uses) {
    if (binding.glob || !wanted.delete(binding.local)) continue;
    const path=binding.path.slice(),leaf=binding.selfImport?"self":path.pop()!;
    const prefix=path.join("::");
    const list=groups.get(prefix) ?? [];
    list.push(leaf);
    groups.set(prefix,list);
  }
  if (wanted.size) throw new SyntaxError("缺少匯入 "+[...wanted].join(", "));
  return [...groups].map(([p,ids])=>"use "+p+"::"+(ids.length===1?ids[0]:"{"+ids.join(",")+"}")+";").join("\n");
}

export async function parseFragment() {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/lexer/mod.rs"),target=resolve(output,"rustc_parse/src/lexer/mod.partial.ts");
  const index=moduleIndex(root,output);
  const tokens=rustTokens(await Bun.file(file).text());
  const source=parseSource(tokens);
  const path=(name:string,partial=true)=>{
    const def=index.resolvePath(file,[name]);
    if (!def?.file) throw new SyntaxError("無法定位 "+name);
    const dep=index.target(def.file);
    return modulePath(target,partial?dep.replace(/\.ts$/,".partial.ts"):dep);
  };
  const astFile=index.resolvePath(file,["Token"])?.file;
  const entry=lexerEntry(tokens);
  const cursor=renderCursor(source,{
    ast:path("Token"),astTypes:path("AttrStyle"),lexer:path("Cursor",false),compat:modulePath(target,resolve(import.meta.dir,"parse-compat")),
    variant:segments=>{
      const def=index.resolvePath(file,segments);
      if (!def?.variant || def.file!==astFile)
        throw new SyntaxError("無法確認列舉變體 "+segments.join("::"));
      return def.name;
    },
  });
  const ts=cursor.replace("export class Lexer {",entry.decl+"\n\nexport class Lexer {\n"+entry.method+"\n");
  const report=checkSimilarity("rustc_parse/src/lexer/mod.rs 片段",imports(tokens)+"\n"+entry.rs+"\n"+source.join(" "),ts);
  return {target,report,ts:"// Partial translation by rc2ts. Identifiers, comments, punctuation, numbers and quoted strings.\n"+ts};
}

if (import.meta.main) {
  // Validate the whole set before replacing any of the partial modules.
  const fragments=[await lexerFragment(),await tokenFragment(),await parseFragment()];
  for (const {target,report,ts} of fragments) {
    console.log(report);
    await Bun.write(target,ts);
  }
}
