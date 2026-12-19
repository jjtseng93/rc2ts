import {resolve} from "node:path";
import {groups,item,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的符號語法 "+t.slice(0,30).join(" "));
}

const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
export async function editionFragment(input?:string) {
  const file=resolve(root,"rustc_span/src/edition.rs"),target=resolve(output,"rustc_span/src/edition.partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const def=item(t,"enum","Edition"),impl=item(t,"impl","Edition");
  const source=[def.tokens.join(" ")],out=[unitEnum("Edition",parts(def.body).map(p=>{
    check(p.length===1,p);
    return {name:p[0],docs:[]};
  })),""];
  for(const name of ["ALL_EDITIONS","EDITION_NAME_LIST","EDITION_NAME_LIST_STABLE","DEFAULT_EDITION","LATEST_STABLE_EDITION"]) {
    const pos=top(t,name),decl=t.slice(pos-2,top(t,";",pos)+1);
    check(decl.slice(0,3).join("")==="pubconst"+name,decl);
    source.push(decl.join(" "));
    out.push("export const "+name+": "+decl.slice(4,top(decl,"=")).join("").replace("&[Edition]","readonly Edition[]").replace("&str","string")+
      " = "+decl.slice(top(decl,"=")+1).join("").replace(/^&/,"").replaceAll("::",".").replaceAll(",",", "));
  }
  source.push("impl Edition {");
  for(const name of ["is_rust_2015","at_least_rust_2018","at_least_rust_2021","at_least_rust_2024","at_least_edition_future"]) {
    const m=item(impl.body,"fn",name);
    check(/^self(==|>=)Edition::\w+$/.test(m.body.join("")),m.body);
    source.push(m.tokens.join(" "));
    out.push("","export function "+name+"(self: Edition): boolean {",
      "    return "+m.body.join("").replace("::",".").replace("=="," === ").replace(">="," >= ")+";","}");
  }
  source.push("}");
  const ts=out.join("\n")+"\n";
  const report=checkSimilarity("rustc_span/src/edition.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

function predicate(owner:string,body:Tokens) {
  check(body.every(v=>/^(?:\w+|\.|::|==|[<>=]|&&|\|\||\(|\))$/.test(v)),body);
  let text=body.join("").replaceAll("::",".");
  if(owner==="Ident") return text.replaceAll("self.name.","new Symbol(this.name).")
    .replaceAll("||self.span.edition()","Span.edition(this.span)").replaceAll("||"," || ");
  return text.replace(/self([<>]=)(kw\.\w+)/g,"this.index $1 rank($2)")
    .replaceAll("self==","this.text === ").replaceAll("self.","this.")
    .replaceAll("edition().at_least_rust_2018()","at_least_rust_2018(edition)")
    .replaceAll("edition().at_least_rust_2024()","at_least_rust_2024(edition)")
    .replaceAll("edition()>=","edition >= ").replaceAll("||"," || ").replaceAll("&&"," && ");
}

export async function symbolFragment(input?:string) {
  const file=resolve(root,"rustc_span/src/symbol.rs"),target=resolve(output,"rustc_span/src/symbol.partial.ts");
  const index=moduleIndex(root,output),edition=index.resolvePath(file,["Edition"]);
  check(edition?.file,["Edition"]);
  const t=rustTokens(input??await Bun.file(file).text());
  const table=item(t,"symbols","!").body,open=top(table,"Keywords")+1;
  const entries=table.slice(open+1,groupEnd(table,open)-1);
  const sym=top(table,"Symbols")+1;
  const primitives=parts(table.slice(sym+1,groupEnd(table,sym)-1)).filter(p=>/^(?:bool|char|str|[iu](?:size|8|16|32|64|128)|f(?:16|32|64|128))$/.test(p[0]));
  const source=["use crate::{Edition,Span};symbols! { Keywords { "+entries.join(" ")+" } Symbols { "+primitives.map(p=>p.join(" ")).join(",")+" } }"];
  const out=[
    'import { Edition, at_least_rust_2018, at_least_rust_2024 } from "'+
      modulePath(target,index.target(edition.file).replace(/\.ts$/,".partial.ts"))+'";',
    'import { Span } from "'+modulePath(target,resolve(import.meta.dir,"token-compat"))+'";',"",
    "export const kw = {",
  ];
  for(const entry of parts(entries)) {
    check(entry.length===3 && entry[1]===":" && entry[2].startsWith('"'),entry);
    out.push("    "+entry[0]+": "+entry[2]+",");
  }
  out.push("} as const;","","export const sym = {");
  for(const p of primitives){
    check(p.length===1,p);
    out.push("    "+p[0]+": "+JSON.stringify(p[0])+",");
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
        "    public static new(name: string, span: Span): Ident {",
        '        if (name === "") throw Error("called `Ident::new` with empty symbol");',
        "        return new Ident(name, span);","    }");
      const pos=item(impls[0].body,"fn","with_span_pos");
      check(pos.body.join("")==="Ident::new(self.name,span.with_ctxt(self.span.ctxt()))",pos.body);
      source.push(pos.tokens.join(" "));
      out.push("    public with_span_pos(span: Span): Ident {",
        "        return Ident.new(this.name, Span.with_ctxt(span, Span.ctxt(this.span)));","    }");
    } else {
      source.push("impl Symbol {");
      out.push("class Symbol {","    readonly index: number;",
        "    constructor(readonly text: string) { this.index = rank(text); }");
    }
    for(const method of methods) {
      const defs=impls.flatMap(impl=>groups(impl.body,"fn",method));
      check(defs.length===1,[owner,method]);
      const {head,body,tokens}=defs[0];
      source.push(tokens.join(" "));
      out.push("    "+(head[0]==="pub"?"public ":"")+method+"("+(head.includes("edition")?"edition: Edition":"")+"): boolean {",
        "        return "+predicate(owner,body)+";","    }");
    }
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
  for(const {target,ts,report} of [await editionFragment(),await symbolFragment()]) {
    console.log(report);
    await Bun.write(target,ts);
  }
}
