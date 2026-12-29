import {resolve} from "node:path";
import {groups,item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的符號語法 "+t.slice(0,30).join(" "));
}

const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");

function predicate(owner:string,body:Tokens) {
  check(body.every(v=>/^(?:\w+|\.|::|==|[<>=]|&&|\|\||\(|\))$/.test(v)),body);
  let text=body.join("").replaceAll("::",".");
  if(owner==="Ident") return text.replaceAll("self.name.","this.sym.")
    .replaceAll("||self.span.edition()","Span.edition(this.span)").replaceAll("||"," || ");
  return text.replace(/self([<>]=)(kw\.\w+)/g,"this.index $1 rank($2)")
    .replaceAll("self==","this.text === ").replaceAll("self.","this.")
    .replaceAll("edition().at_least_rust_2018()","at_least_rust_2018(edition)")
    .replaceAll("edition().at_least_rust_2024()","at_least_rust_2024(edition)")
    .replaceAll("edition()>=","edition >= ").replaceAll("||"," || ").replaceAll("&&"," && ");
}

function keywordTable(entries:Tokens){
  const names=new Set<string>(),out=["export const kw = {"];
  for(const entry of parts(entries)){
    check(entry.length===3&&entry[1]===":"&&entry[2].startsWith('"')&&!names.has(entry[0])&&entry[0]!=="__proto__",entry);
    names.add(entry[0]);
    out.push("    "+entry[0]+": "+entry[2]+",");
  }
  return [...out,"} as const;"];
}

export function renderKeywords(tokens:Tokens){
  const table=item(tokens,"symbols","!").body,open=top(table,"Keywords")+1;
  const entries=table.slice(open+1,groupEnd(table,open)-1);
  const ts=keywordTable(entries).join("\n")+"\n";
  checkSimilarity("symbol keywords","symbols! { Keywords { "+entries.join(" ")+" } }",ts);
  return ts;
}

export async function symbolFragment(input?:string) {
  const file=resolve(root,"rustc_span/src/symbol.rs"),target=resolve(output,"rustc_span/src/symbol.partial.ts");
  const index=moduleIndex(root,output),edition=index.resolvePath(file,["Edition"]);
  check(edition?.file,["Edition"]);
  const t=rustTokens(input??await Bun.file(file).text());
  const table=item(t,"symbols","!").body,open=top(table,"Keywords")+1;
  const entries=table.slice(open+1,groupEnd(table,open)-1);
  const sym=top(table,"Symbols")+1;
  const symbols=parts(table.slice(sym+1,groupEnd(table,sym)-1));
  // Edition dispatch uses the base symbol, each edition's entry point and
  // the associated allow_internal_unstable feature, all from the same table.
  const entriesByEdition=new Set<string>(),all=new Set(symbols.map(p=>p[0]));
  check(all.has("empty"),["sym","empty"]);
  for(const [name] of symbols){
    const stem=name.match(/^(.+)_20\d{2}$/)?.[1];
    if(stem&&all.has(stem)&&all.has(stem+"_2015")&&all.has(stem+"_2021")){
      entriesByEdition.add(name);
      entriesByEdition.add(stem);
      entriesByEdition.add("edition_"+stem);
    }
  }
  const builtins=new Set(["empty","cfg","cfg_select",...entriesByEdition]);
  const selected=symbols.filter(p=>builtins.has(p[0])||/^(?:bool|char|str|[iu](?:size|8|16|32|64|128)|f(?:16|32|64|128))$/.test(p[0]));
  const source=["use crate::{DUMMY_SP,Edition,Span};symbols! { Keywords { "+entries.join(" ")+" } Symbols { "+selected.map(p=>p.join(" ")).join(",")+" } }"];
  const out=[
    'import { Edition, at_least_rust_2018, at_least_rust_2024 } from "'+
      modulePath(target,index.target(edition.file))+'";',
    'import { DUMMY_SP, Span, bool } from "'+modulePath(target,resolve(import.meta.dir,"token-compat"))+'";',"",
    ...keywordTable(entries),"","export const sym = {",
  ];
  for(const p of selected){
    if(p[0]==="empty"){
      check(p.length===3&&p[1]===":"&&p[2]==='""',p);
      out.push("    "+p[0]+": "+p[2]+",");
    }else{
      check(p.length===1,p);
      out.push("    "+p[0]+": "+JSON.stringify(p[0])+",");
    }
  }
  out.push("} as const;","",
    "const ranks = new Map<string, number>();",
    "for (const name of Object.values(kw)) ranks.set(name, ranks.size);",
    "function rank(text: string) { return ranks.get(text) ?? ranks.size; }","");
  for(const [owner,methods] of [
    ["Symbol",["is_special","is_used_keyword_always","is_unused_keyword_always","is_used_keyword_conditional",
      "is_unused_keyword_conditional","is_reserved","is_weak","is_path_segment_keyword","is_bool_lit"]],
    ["Ident",["is_special","is_used_keyword","is_unused_keyword","is_reserved","is_path_segment_keyword"]],
  ] as const) {
    const impls=groups(t,"impl",owner);
    if(owner==="Ident") {
      const def=item(t,"struct","Ident"),ctor=item(impls[0].body,"fn","new");
      check(def.body.join("")==="pubname:Symbol,pubspan:Span," && ctor.body.join("").startsWith("ifcfg!(debug_assertions)&&name==sym::empty{")
        && ctor.body.slice(-6).join("")==="Ident{name,span}",ctor.body);
      source.push(def.tokens.join(" "),"impl Ident {",ctor.tokens.join(" "));
      out.push("export class Ident {","    constructor(readonly name: string, readonly span: Span) {}",
        "    private get sym() { return new Symbol(this.name); }",
        "    public static new(name: string, span: Span): Ident {",
        '        if (name === sym.empty) throw Error("called `Ident::new` with empty symbol");',
        "        return new Ident(name, span);","    }");
      const dummy=item(impls[0].body,"fn","with_dummy_span");
      check(dummy.head.join("")==="pubfnwith_dummy_span(name:Symbol)->Ident"&&dummy.body.join("")==="Ident::new(name,DUMMY_SP)",dummy.tokens);
      source.push(dummy.tokens.join(" "));
      out.push("    public static with_dummy_span(name: string): Ident {",
        "        return Ident.new(name, DUMMY_SP);","    }");
      const pos=item(impls[0].body,"fn","with_span_pos");
      check(pos.body.join("")==="Ident::new(self.name,span.with_ctxt(self.span.ctxt()))",pos.body);
      source.push(pos.tokens.join(" "));
      out.push("    public with_span_pos(span: Span): Ident {",
        "        return Ident.new(this.name, Span.with_ctxt(span, Span.ctxt(this.span)));","    }");
    } else {
      source.push("impl Symbol {");
      out.push("export class Symbol {","    readonly index: number;",
        "    constructor(readonly text: string) { this.index = rank(text); }");
    }
    for(const method of methods) {
      const defs=impls.flatMap(impl=>groups(impl.body,"fn",method));
      check(defs.length===1,[owner,method]);
      const {head,body,tokens}=defs[0];
      source.push(tokens.join(" "));
      out.push("    "+(head[0]==="pub"?"public ":"")+method+"("+(head.includes("edition")?"edition: Edition":"")+"): bool {",
        "        return "+predicate(owner,body)+";","    }");
    }
    const raw=owner==="Ident"?"is_raw_guess":"can_be_raw";
    const defs=impls.flatMap(impl=>groups(impl.body,"fn",raw));
    check(defs.length===1,[owner,raw]);
    const {head,body,tokens}=defs[0];
    check(head.join("")==="pubfn"+raw+"(self)->bool",head);
    check(body.join("")===(owner==="Ident"?"self.name.can_be_raw()&&self.is_reserved()":
      "self!=sym::empty&&self!=kw::Underscore&&!self.is_path_segment_keyword()"),body);
    source.push(tokens.join(" "));
    out.push("    public "+raw+"(): bool {",
      owner==="Ident"?"        return this.sym.can_be_raw() && this.is_reserved();":
      "        return this.text !== sym.empty && this.text !== kw.Underscore && !this.is_path_segment_keyword();","    }");
    source.push("}");
    if(owner==="Ident") for(const method of methods) if(method!=="is_reserved")
      out.push("    static "+method+"(id: Ident) { return id."+method+"(); }");
    out.push("}","");
  }
  const ts=out.join("\n");
  const report=checkSimilarity("rustc_span/src/symbol.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  const {target,ts,report}=await symbolFragment();
  console.log(report);
  await Bun.write(target,ts);
}
