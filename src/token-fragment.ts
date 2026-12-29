import { resolve } from "node:path";
import { groups, item } from "./fragment";
import { moduleIndex, modulePath } from "./modules";
import { rustTokens } from "./rust";
import { checkSimilarity } from "./similarity";
import { translateItems } from "./items";
import { tupleFields } from "./tuple-enum";
import { identifierMethods } from "./identifier-methods";
import { tokenMethods } from "./token-methods";
import { unitEnum } from "./unit-enum";

// The selected public data declarations form a single type graph. Keep
// their discriminants in source order, even for variants not constructed yet.
export function dataFragment(tokens:string[], enums:string[], records:string[], target:string,
                             external:(path:string[])=>string, values:string[]=[], concrete?:ReadonlySet<string>,runtime?:string) {
  const source:string[] = [], output:string[] = [];
  const fields = new Map(enums.map(name => {
    const def = item(tokens, "enum", name);
    const members = tupleFields(def.body);
    if (def.head.join(" ") !== "pub enum "+name || !members)
      throw new SyntaxError("不支援的列舉 "+name);
    source.push(def.tokens.join(" "));
    return [name, members];
  }));
  const imports = new Set<string>();
  const names = new Map([...enums, ...records].map(name => [name,name]));
  for (const [name,members] of fields) {
    if ([...members.values()].some(paths=>paths.length)) {
      if (names.has(name+"Value")) throw new SyntaxError("重複的型別 "+name+"Value");
      names.set(name,name+"Value");
    }
  }
  function field(path:string[]) {
    if (path.length===1 && names.has(path[0])) return names.get(path[0])!;
    const type=external(path);
    imports.add(type);
    return type;
  }
  for (const [name,members] of fields) {
    output.push(unitEnum(name,[...members.keys()].map(name=>({name,docs:[]}))));
    const payloads:string[]=[];
    for (const [variant,paths] of members) {
      if (paths.length>3) throw new SyntaxError("超過三個欄位 "+variant);
      if (paths.length) payloads.push(`    ${variant}: [${paths.map(field).join(", ")}],`);
    }
    if (payloads.length) {
      imports.add("Tuple");
      output.push(`export type ${name}Value = Tuple<typeof ${name}, {\n${payloads.join("\n")}\n}>;`);
    }
  }
  const structs:string[]=[];
  for (const name of records) {
    const record = item(tokens,"struct",name);
    const methods = groups(tokens,"impl",name).flatMap(impl =>
      impl.head.length===2 ? groups(impl.body,"fn","new") : []);
    if (methods.length!==1) throw new SyntaxError("缺少唯一的建構方法 "+name);
    const definition=[...record.tokens,"impl",name,"{",...methods[0].tokens,"}"];
    source.push(definition.join(" "));
    // Only rewrite type references. Field names and constructor expressions
    // must survive even when they share a spelling with an enum.
    structs.push(definition.map((t,i) => {
      if (![":","<"].includes(definition[i-1]) || t==="Option") return t;
      return field([t]);
    }).join(" "));
  }
  if (structs.length) output.push(translateItems(structs.join("\n"),modulePath(target,resolve(import.meta.dir,"compat")),undefined,undefined,undefined,concrete).trimEnd());
  const compat = runtime ?? modulePath(target,resolve(import.meta.dir,"token-compat"));
  const bindings=values.slice();
  for (const type of imports) if (!values.includes(type)) bindings.push("type "+type);
  if (bindings.length) output.unshift(`import { ${bindings.join(", ")} } from "${compat}";`);
  return {source:source.join("\n"),ts:output.join("\n\n")+"\n"};
}

export async function tokenFragment() {
  const root=resolve(import.meta.dir,"../compiler"), output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_ast/src/token.rs"), target=resolve(output,"rustc_ast/src/token.partial.ts");
  const index=moduleIndex(root,output);
  const tokens=rustTokens(await Bun.file(file).text());
  return {target,...renderToken(tokens,target,path=>index.resolvePath(file,path))};
}

type Definition={name:string;file:string|undefined;inline:string[]};
export function renderToken(tokens:string[],target:string,lookup:(path:string[])=>Definition|undefined,runtime?:string){
  const types = new Map(["rustc_span::ErrorGuaranteed","rustc_span::Symbol","rustc_span::Span",
    "rustc_span::Ident","crate::ast::AttrStyle","self::MetaVarKind"].map(path=>{
      const segments=path.split("::");
      return [segments.at(-1)!,lookup(segments)] as const;
    }));
  const fragment=dataFragment(tokens,["CommentKind","LitKind","IdentKind","TokenKind","Delimiter","InvisibleOrigin"],["Lit","Token"],target,path=>{
    const def=lookup(path);
    if (!def && path.join("::")==="u8") return "u8";
    const expected=def && types.get(def.name);
    if (!def?.file || !expected || def.file!==expected.file || def.inline.join("::")!==expected.inline.join("::"))
      throw new SyntaxError("無法確認來源 "+path.join("::"));
    return def.name;
  },["match","matchBool","flag","Some","None","tag","cases","variants","splitRules","pairRules","_","returnNone","Span","Ident","TokenPair","DUMMY_SP","id","lt","is_some","is_some_and","test","type bool"],new Set(["Token"]),runtime);
  const methods=tokenMethods(tokens);
  const ids=identifierMethods(tokens);
  const start=fragment.ts.indexOf("export class Token {");
  const end=fragment.ts.indexOf("\n}",start);
  if(start<0 || end<0) throw SyntaxError("缺少 Token class");
  const ts=fragment.ts.slice(0,end)+"\n"+ids.ts+fragment.ts.slice(end)+"\n"+ids.fn+"\n\n"+methods.ts;
  const report=checkSimilarity("rustc_ast/src/token.rs 片段",fragment.source+"\n"+ids.source+"\n"+methods.source,ts);
  return {report,ts:"// Partial translation by rc2ts. Token data, constructors and token operations.\n"+ts};
}

if (import.meta.main) {
  const {target,report,ts}=await tokenFragment();
  console.log(report);
  await Bun.write(target,ts);
}
