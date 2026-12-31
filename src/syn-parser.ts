// Procedural macro handlers built from syn::Parse. Discover tuple owners
// and impls before traversing bodies, so declaration order is immaterial.
import {bodyDeclaration,bodyDeclarations,type FnItem,type ImplItem,type StructItem} from "./body-declarations";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {decl} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {identifierToken} from "./rust";
import {SynApi} from "./syn-parser-api";
import {ParserBody,parserName} from "./syn-parser-body";
import {SynSource} from "./syn-source";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function argumentsOf(f:FnItem){
  need(!f.params.length&&!f.predicates.length&&!f.modifiers.length&&!f.receiver&&!f.variadic&&f.body&&f.result,
    "unexpected handler signature");
  const names=new Map<string,string>();
  for(const a of f.args){
    const p=a.pattern;
    need(!a.attrs.length&&p.kind==="binding"&&!p.mutable&&!p.pinned&&!p.sub&&!p.byRef&&!names.has(p.name),
      "unsupported syntax argument");
    names.set(p.name,parserName(p.name));
  }
  return names;
}
function streamHandler(f:FnItem,api:SynApi){
  const args=argumentsOf(f);
  const stream=(t:Row)=>{
    need(t.join("")==="proc_macro::TokenStream"||t.join("")==="TokenStream","unsupported macro parameter");
    api.stream(t.filter(x=>x!=="::"));
  };
  for(const a of f.args)stream(a.type.row);
  stream(f.result!.row);
  const name=typeName(f.name);
  const header=(f.vis?"export ":"")+"function "+name+"("+[...args.values()].map(s=>s+": TokenStream").join(", ")+"): TokenStream";
  return {args,header};
}
function parseMethod(i:ImplItem,api:SynApi){
  need(!i.attrs.length&&!i.modifiers.length&&!i.params.length&&!i.predicates.length&&!i.vis&&!i.negative&&
    i.trait?.row.join("")==="Parse"&&i.self.row.length===1&&i.items.length===1,"unsupported Parse impl");
  api.check("Parse");
  const f=i.items[0];
  need(f.kind==="fn"&&f.name==="parse"&&!f.vis&&f.attrs.every(a=>metadataAttribute(a,"member")),"unsupported Parse member");
  const args=argumentsOf(f),ty=f.args[0]?.type.row.join("");
  need(args.size===1&&(ty==="ParseStream<'_>"||ty==="ParseStream")&&
    ["Result<Self>","syn::Result<Self>"].includes(f.result!.row.join("")),"incorrect parse signature");
  api.check("ParseStream");
  api.check(f.result!.row[0]==="syn"?"syn::Result":"Result");
  api.use("ParseStream");api.use("Result");api.use("parse");
  return {name:typeName(i.self.row[0]),args,f};
}
function outerAttribute(a:Row){
  if(metadataAttribute(a)||a.join("")==="proc_macro")return true;
  if(a[0]!=="allow_internal_unstable"||a[1]!=="("||a.at(-1)!==")")return false;
  const features=a.slice(2,-1);
  return features.length&&features.every((t,i)=>i%2?t===",":identifierToken(t));
}
function withoutTemplates(comments:Row,source:SynSource){
  return comments.filter(line=>{
    const i=source.quotedNotes.indexOf(line);
    if(i<0)return true;
    source.quotedNotes.splice(i,1);
    return false;
  });
}
export function syntaxParsers(source:string,tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("TokenStream")||
      !(tokens.includes("ParseStream")&&tokens.includes("parse_macro_input")&&tokens.includes("quote")||
        tokens.includes("proc_macro")&&tokens.includes("mod")&&!tokens.includes("macro_rules")))return;
  const items=bodyDeclarations(tokens);
  const procedural=items.some(x=>x.kind==="fn"&&x.attrs.some(a=>a.join("")==="proc_macro"));
  if(!procedural&&!items.some(x=>x.kind==="impl"&&x.trait?.row.join("")==="Parse"))return;
  const ctx=resolver.recordIndex(),scope=ctx.scope,view=new SynSource(source);
  const api=new SynApi(scope,items.flatMap(x=>x.kind==="use"?x.uses:[]));
  const structs=new Map<string,StructItem>(),parsers=new Map<string,ReturnType<typeof parseMethod>>();
  const helpers=new Map<string,ReturnType<typeof streamHandler>>(),modules=new Map<string,RecordScope>();
  const uses=new Map<RecordScope,Set<string>>(),notes:Row=[];
  for(const x of items){
    if(x.kind==="use"){
      need(!x.attrs.length&&!x.modifiers.length,"unsupported syntax import metadata");
      notes.push(...x.notes);
    }else if(x.kind==="struct"){
      const id=typeName(x.name);
      need(!x.attrs.length&&!x.modifiers.length&&!x.vis&&!x.params.length&&!x.predicates.length&&
        x.form==="tuple"&&x.fields.length===1&&!x.fields[0].attrs.length&&!x.fields[0].vis&&
        x.fields[0].type.row.join("")==="TokenStream"&&!structs.has(id),"expected a tuple token wrapper");
      api.check("TokenStream");api.use("proc_macro2");
      structs.set(id,x);
    }else if(x.kind==="impl"){
      const parsed=parseMethod(x,api);
      need(!parsers.has(parsed.name),"duplicate Parse impl");
      parsers.set(parsed.name,parsed);
    }else if(x.kind==="mod"){
      const child=scope.child(x.name);
      need(child&&child.local&&!x.body&&!x.vis&&!x.attrs.length&&!x.modifiers.length&&!modules.has(x.name),"invalid parser module");
      modules.set(x.name,child);
      uses.set(child,new Set());
      notes.push(...x.notes);
    }else{
      need(x.kind==="fn"&&!helpers.has(x.name)&&x.attrs.every(outerAttribute),"unsupported procedural macro declaration");
      if(x.attrs.some(a=>a[0]==="proc_macro"))need(x.vis==="pub"&&x.args.length===1,"invalid proc_macro entry");
      helpers.set(x.name,streamHandler(x,api));
    }
  }
  need(parsers.size===structs.size&&[...parsers.keys()].every(x=>structs.has(x))&&helpers.size,
    "incomplete parser declarations");
  const children=new Set<string>();
  const compiler=new ParserBody(api,view,new Set(parsers.keys()),(path,args)=>{
    need(args.every(x=>x.kind==="TokenStream"),"expected macro input");
    const name=typeName(path.at(-1)!);
    if(path.length===1){
      need(helpers.get(name)?.args.size===args.length,"unverified syntax helper "+name);
    }else{
      const child=modules.get(path[0]),b=scope.find(path);
      need(path.length===2&&child&&b?.kind==="fn"&&b.name===name&&b.owner===child&&sameBinding(child.find([name]),b),
        "unverified child handler");
      const fn=bodyDeclaration(decl(b));
      need(fn.kind==="fn"&&scope.accessible(child,fn.vis)&&fn.args.length===args.length&&fn.attrs.every(outerAttribute),
        "inaccessible child handler");
      const signature=streamHandler(fn,new SynApi(child,[]));
      const provider=ctx.load(child);
      const scan=provider&&new Bun.Transpiler({loader:"ts"}).scan(provider);
      need(provider&&scan&&scan.exports.includes(name)&&scan.exports.includes("TokenStream")&&
        scan.imports.some(i=>i.path==="@rc2ts/syn-parse")&&provider.split("\n").includes(signature.header+" {")&&
        provider.split("\n").includes("export { TokenStream };"),"untranslated syntax handler");
      const selected=uses.get(child)!;
      need(!helpers.has(name)&&(!children.has(name)||selected.has(name)),"conflicting child handler");
      children.add(name);selected.add(name);
    }
    return name+"("+args.map(x=>x.code).join(", ")+")";
  });
  const code:Row=[];
  for(const x of items){
    if(x.kind==="fn"){
      const {args,header}=helpers.get(x.name)!;
      const text=compiler.body(x,args);
      code.push([...withoutTemplates(x.notes,view),...x.attrs.map(a=>"// #["+a.join(" ")+"]"),header+" {",indent(text),"}"].join("\n"));
    }else if(x.kind==="struct"){
      const {args,name,f}=parsers.get(x.name)!;
      const [arg]=args.values();
      const text=compiler.body(f,args,name);
      code.push([...x.notes,"class "+name+" {","    constructor(readonly tokens: proc_macro2.TokenStream) {}","",
        ...withoutTemplates(f.notes,view).map(line=>indent(line)),
        "    static parse("+arg+": ParseStream): Result<"+name+"> {",
        "        return parse("+arg+", () => {",indent(indent(indent(text))),"        });","    }","}"].join("\n"));
    }else if(x.kind==="impl")notes.push(...x.notes);
  }
  const names=api.imports;
  for(const name of names)need(!helpers.has(name)&&!parsers.has(name)&&!children.has(name),"syntax binding collision");
  const imports:Row=[];
  for(const [child,selected] of uses){
    need(selected.size,"unused parser module");
    // The provider exports the concrete TokenStream it consumes. Group its
    // API and calls, including the runtime type, in the same checked import.
    const group=names.delete("TokenStream")?["TokenStream",...selected]:[...selected];
    imports.push("import { "+group.join(", ")+" } from "+JSON.stringify(ctx.relative(child))+";");
  }
  if(names.size)imports.push('import { '+[...names].join(", ")+' } from "@rc2ts/syn-parse";');
  if(!procedural)imports.push("export { TokenStream };");
  return [...notes,...imports,"",code.join("\n\n"),""].join("\n");
}
