import {dirname,relative,resolve,sep} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {layoutRecord} from "./layout-query-records";
import {memberName,typeName} from "./record-fields";
import {members} from "./receiver-types";
import type {ResolveUse} from "./use";
import {attributeComment} from "./item-attributes";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的格式參數 "+t.slice(0,36).join(" "));
}

function fields(body:Tokens){
  const result:string[]=[];
  for(let i=0;i<body.length;){
    if(body[i]==="#"){
      const end=groupEnd(body,i+1);
      check(body.slice(i,end).join("")==="#[visitable(ignore)]",body.slice(i));
      i=end;
    }
    if(body[i]==="pub")i++;
    const name=body[i++];
    check(body[i++]===":",body.slice(i-2));
    let depth=0,ty="";
    while(i<body.length){
      const v=body[i++];
      if(v==="," && !depth)break;
      if(v==="<" || v==="(")depth++;
      if(v===">" || v===")")depth--;
      check(/^(?:\w+|[<>,()])$/.test(v) && depth>=0,body.slice(i-1));
      ty+=v==="("? "[":v===")"?"]":v===","?", ":v;
    }
    check(!depth && ty,body);
    result.push(name+": "+ty);
  }
  return result;
}

function argumentKind(t:Tokens,body:Tokens,docs:string[][]){
  const name="FormatArgumentKind",method=item(item(t,"impl",name).body,"fn","ident");
  check(method.head.join("")==="pubfnident(&self)->Option<Ident>"&&method.body.slice(0,3).join("")==="matchself{"&&
    method.tokens.length===item(t,"impl",name).body.length,method.head);
  const arms=matchArms(method.body.slice(3,-1));
  const lines=["export class "+name+" {",'    private constructor(readonly tag: string, private id: Option<Ident>) {}'];
  const variants=parts(body);
  check(arms.length===variants.length&&variants.some(v=>v[0]==="Captured"&&v.length===4),body);
  for(const [i,v] of variants.entries()){
    lines.push(...docs[i].map(c=>"    "+c));
    const arm=arms.find(a=>a.pattern[3]===v[0]);
    check(arm && arm.pattern.slice(0,3).join("")==="&Self::",v);
    const ctor="new this("+JSON.stringify(v[0])+", ";
    if(v.length===1 && arm.pattern.length===4 && arm.value.join("")==="None")lines.push("    static get "+v[0]+"() { return "+ctor+"null); }");
    else {
      check(v.join("")===v[0]+"(Ident)" && arm.value.join("")==="Some(id)" && arm.pattern.slice(4).join("")==="(id)",v);
      lines.push("    static "+v[0]+"(id: Ident) { return "+ctor+"id); }");
    }
  }
  return [...lines,"    public ident(): Option<Ident> { return this.id; }","}"];
}

function method(name:string,b:Tokens){
  const raw=b.join("");
  const range=/^&self\.arguments\[(self\.\w+)?\.\.(self\.\w+)?\]$/.exec(raw);
  if(range){
    check(range.slice(1).every(n=>!n||n==="self.num_unnamed_args"||n==="self.num_explicit_args"),b);
    const args=[range[1]??"0",range[2]].filter(Boolean).join(", ");
    const slice=range[1]||range[2]?".slice("+args+")":"";
    return [name+"(): readonly FormatArgument[] {","    let self = this;","    return self.arguments"+slice+";","}"];
  }
  if(raw==="&mutself.arguments")return [name+"(): Vec<FormatArgument> { return this.arguments; }"];
  if(raw==="leti=*self.names.get(&name)?;Some((i,&self.arguments[i]))")
    return [name+"(name: Symbol): Option<[usize, FormatArgument]> {","    let self = this;",
      "    let i = self.names.get(name);","    return i === undefined ? null : [i, self.arguments.at(i)!];","}"];
  if(raw==="(i<self.num_explicit_args).then(||&self.arguments[i])")
    return [name+"(i: usize): Option<FormatArgument> {","    let self = this;",
      "    return i < self.num_explicit_args ? self.arguments[i] ?? null : null;","}"];
  const start=b.lastIndexOf("if"),open=top(b,"{",start);
  const msg=b.find(v=>v.startsWith('"'));
  check(name==="add" && msg && b.slice(0,start).join("")==="letindex=self.arguments.len();ifletSome(name)=arg.kind.ident(){self.names.insert(name.name,index);}elseifself.names.is_empty(){self.num_unnamed_args+=1;}" &&
    b.slice(start,open).join("")==="if!matches!(arg.kind,FormatArgumentKind::Captured(..))" &&
    b.slice(open+1).join("")==='assert_eq!(self.num_explicit_args,self.arguments.len(),'+msg+');self.num_explicit_args+=1;}self.arguments.push(arg);index',b);
  return ["add(arg: FormatArgument): usize {","    let self = this;","    let index = self.arguments.length;",
    "    let name = arg.kind.ident();","    if (name) self.names.set(name.name, index);",
    "    else if (!self.names.size) self.num_unnamed_args += 1;",
    '    if (arg.kind.tag !== "Captured") {',"        assert_eq(self.num_explicit_args, self.arguments.length, "+msg+");",
    "        self.num_explicit_args += 1;","    }","    self.arguments.push(arg);","    return index;","}"];
}

function formatArguments(t:Tokens,body:Tokens,base:number,notes:(n:number)=>Tokens){
  const impl=item(t,"impl","FormatArguments"),init=item(impl.body,"fn","new").body;
  check(init.slice(0,2).join("")==="Self{"&&init.at(-1)==="}",init);
  const properties=parts(init.slice(2,-1));
  const values=new Map(properties.map(p=>[p[0],p.slice(2).join("")]));
  check(properties.length===4&&values.size===4&&properties.every(p=>p[1]===":")&&
    values.get("arguments")==="Vec::new()"&&values.get("names")==="FxHashMap::default()"&&
    body.every(v=>v!=="pub")&&fields(body).join(";")==="arguments: Vec<FormatArgument>;num_unnamed_args: usize;num_explicit_args: usize;names: FxHashMap<Symbol, usize>",body);
  const lines=["export class FormatArguments {"];
  for(const field of fields(body)){
    const key=field.split(":")[0],v=values.get(key);
    check(v && /^(Vec::new\(\)|FxHashMap::default\(\)|\d+)$/.test(v),init);
    lines.push("    private "+field+";");
  }
  lines.push(...notes(base+3),"    public static new(): FormatArguments { return new this(); }","    private constructor() {");
  for(const [key,value] of values)lines.push("        this."+key+" = "+value.replace("::",".")+";");
  lines.push("    }");
  let at=base+3;
  for(const d of members(t,2)){
    const row=d.row,name=memberName(row[2]);
    const m=item(impl.body,"fn",name),head=m.head.join(""),raw=m.body.join("");
    const sig=name==="new"?"()->Self":raw.startsWith("&self.arguments[")?"(&self)->&[FormatArgument]":
      raw==="&mutself.arguments"?"(&mutself)->&mutVec<FormatArgument>":
      raw.startsWith("leti=")?"(&self,name:Symbol)->Option<(usize,&FormatArgument)>":
      raw.startsWith("(i<")?"(&self,i:usize)->Option<&FormatArgument>":"(&mutself,arg:FormatArgument)->usize";
    check(head==="pubfn"+name+sig&&m.tokens.length===row.length,row);
    at+=row.length;
    const comments=notes(at).map(c=>"    "+c);
    if(name==="new"){lines.push(...comments);continue;}
    const code=method(name,m.body).map((l,i)=>(i===0?"    public ":"    ")+l);
    // Keep notes within the method even when its match is expressed by a tag comparison.
    if(comments.length&&code.length>1)code.splice(1,0,...comments.map(c=>"    "+c));
    else lines.push(...comments);
    lines.push(...code);
  }
  return [...lines,"}"];
}

type Plan=NonNullable<ReturnType<typeof implementationItems>>;
const imports=["rustc_data_structures::fx::FxHashMap","rustc_macros::Decodable","rustc_macros::Encodable","rustc_macros::Walkable",
  "rustc_span::Ident","rustc_span::Span","rustc_span::Symbol","crate::Expr","crate::token::LitKind"];
function validate(tokens:Tokens){
  const plan=implementationItems(tokens,["struct","enum","impl"]);
  check(plan,tokens);
  const uses=plan.groups.flat();
  check(uses.length===imports.length&&uses.every((u,i)=>!u.glob&&u.path.join("::")===imports[i]&&u.local===u.path.at(-1)),tokens);
  return plan;
}

function render({notes,items}:Plan,runtime:string,macros:string){
  const out=[`import type {Decodable, Encodable, Walkable} from "${macros}"`,
    `import {FxHashMap, Ident, Span, Symbol, Expr, LitKind, Option, Result, Vec, Box, usize, u16, char, bool, Variant, variant, literal, placeholder, assert_eq} from "${runtime}";`,""];
  const env=new Map<string,number>(["Ident","Span","Symbol","Expr","LitKind","usize","u16","char","bool"].map(k=>[k,0]));
  for(const k of ["Vec","Box","Option"])env.set(k,1);
  env.set("Result",2);
  const impls=new Map<string,Entry>();
  for(const entry of items){
    const d=entry.d,row=d.row;
    if(entry.kind==="impl"){
      check(row[0]==="impl"&&row[2]==="{"&&!impls.has(row[1]),row);
      impls.set(row[1],entry);
      continue;
    }
    const name=typeName(row[d.start+1]);
    check(d.vis==="pub"&&row[d.start+2]==="{"&&!env.has(name),row);
    env.set(name,0);
    check(!row.includes("visitable")||d.attrs.some(a=>a.includes("Walkable")),row);
    check(d.attrs.every(a=>a[0]==="derive"&&a[1]==="("&&a.at(-1)===")"&&
      parts(a.slice(2,-1)).every(trait=>trait.length===1&&
        ["Clone","Copy","Debug","Eq","PartialEq","Hash","Encodable","Decodable","Walkable","Default"].includes(trait[0]))),row);
  }
  check(env.has("FormatArgument")&&impls.size===2&&impls.has("FormatArguments")&&impls.has("FormatArgumentKind"),[]);
  check([...impls.keys()].every(k=>env.has(k)),[]);
  for(const [i,e] of items.entries()){
    if(e.kind==="impl")continue;
    const {d,at}=e,row=d.row,name=row[d.start+1],body=row.slice(d.start+3,-1);
    if(e.kind==="struct"&&!impls.has(name)){
      const record=layoutRecord(e,env,notes);
      if(name==="FormatArgument")check(record.members.get("kind")==="FormatArgumentKind",row);
      out.push(record.code,"");
      continue;
    }
    check(!d.attrs.some(a=>a.includes("Default")),row);
    out.push(...notes(at+1),...d.attrs.map(a=>attributeComment(["#","[",...a,"]"])));
    const imp=impls.get(name);
    if(imp)check(imp===items[i+1],row);
    if(imp&&e.kind==="struct"){
      check(name==="FormatArguments",row);
      out.push(...formatArguments(imp.d.row,body,imp.at,notes),"");
      continue;
    }
    check(e.kind==="enum",row);
    const variants=parts(body),keys=variants.map(p=>typeName(p[0]));
    check(new Set(keys).size===keys.length,row);
    let offset=at+d.start+3;
    const docs=variants.map(part=>{
      const comment=notes(offset+1);
      offset+=part.length+1;
      return comment;
    });
    if(imp){
      check(name==="FormatArgumentKind",row);
      out.push(...argumentKind(imp.d.row,body,docs));
    }else if(variants.every(p=>p.length===1)){
      out.push(unitEnum(name,keys.map((key,i)=>({name:key,docs:docs[i]}))));
    }else{
      out.push("export const "+name+" = {");
      for(const [j,p] of variants.entries()){
        check(p.length===4&&p[1]==="("&&p[3]===")"&&env.get(p[2])===0,p);
        out.push(...docs[j].map(c=>"    "+c));
        const fn=p[0]==="Placeholder"?"placeholder":p[0]==="Literal"?"literal":"variant";
        out.push("    "+p[0]+": "+fn+"<"+p[2]+">()"+(fn==="variant"?"("+JSON.stringify(p[0])+")":"")+",");
      }
      out.push("};","export type "+name+" = Variant<typeof "+name+">;");
    }
    out.push("");
  }
  return [...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}

export function formatRecords(tokens:Tokens,resolve:ResolveUse){
  if(!resolve.recordIndex||!["FxHashMap","Walkable","num_explicit_args","num_unnamed_args","matches","assert_eq"].every(k=>tokens.includes(k)))return;
  const plan=validate(tokens),ctx=resolve.recordIndex(),s=ctx.scope;
  const specs=plan.groups.flat().map((u,i)=>{
    const b=s.find(u.path);
    if(!i){
      check(b?.external==="rustc_hash::FxHashMap"||b?.owner.id==="rustc_hash"&&b.name==="FxHashMap"&&b.kind==="type",u.path);
      return;
    }
    check(b?.name===u.local&&b.owner.id===["rustc_macros","rustc_macros","rustc_macros",
      "rustc_span::symbol","rustc_span::span_encoding","rustc_span::symbol","rustc_ast::ast","rustc_ast::token"][i-1],u.path);
    if(b.owner.id!=="rustc_macros")return;
    const d=resolve.deriveType?.(u);
    check(d?.name===u.local&&!d.attribute&&resolve.isDerive?.(u.local,[]),u.path);
    return d.spec;
  }).slice(1,4);
  check(specs[0]&&new Set(specs).size===1&&["usize","u16","char","bool"].every(k=>s.primitive(k))&&
    ["Vec","Box","Option","Result","Some","None","matches","assert_eq"].every(k=>s.prelude(k)),tokens);
  return render(plan,ctx.runtimePath?.(s,"format-ast")??"@rc2ts/format-ast",specs[0]);
}

// The bootstrap generator and the regular compiler-tree traversal share the
// renderer and the same module identity. Older parser imports use a re-export.
export async function formatAstFragment(input?:string){
  const path="rustc_ast/src/format",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".ts");
  const source=input??await Bun.file(file).text();
  const pathToRuntime=relative(dirname(target),resolve(import.meta.dir,"format-ast")).split(sep).join("/");
  const ts="// Generated by rc2ts.\n"+render(validate(rustTokens(source,true)),pathToRuntime,"rustc_macros");
  const report=checkSimilarity(path+".rs",source,ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await formatAstFragment();
  console.log(report);
  await Bun.write(target,ts);
  await Bun.write(target.slice(0,-3)+".partial.ts",'export * from "./format";\n');
}
