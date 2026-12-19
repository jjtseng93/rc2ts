import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {modulePath} from "./modules";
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

function argumentKind(t:Tokens,body:Tokens){
  const name="FormatArgumentKind",method=item(item(t,"impl",name).body,"fn","ident");
  const arms=matchArms(method.body.slice(3,-1));
  const lines=["export class "+name+" {",'    private constructor(readonly tag: string, private id: Option<Ident>) {}'];
  for(const v of parts(body)){
    const arm=arms.find(a=>a.pattern[3]===v[0]);
    check(arm && arm.pattern.slice(0,3).join("")==="&Self::",v);
    const ctor="new this("+JSON.stringify(v[0])+", ";
    if(v.length===1 && arm.value.join("")==="None")lines.push("    static get "+v[0]+"() { return "+ctor+"null); }");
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
    '    if (arg.kind.tag !== "Captured") {',"        if (self.num_explicit_args !== self.arguments.length) throw Error("+msg+");",
    "        self.num_explicit_args += 1;","    }","    self.arguments.push(arg);","    return index;","}"];
}

function formatArguments(t:Tokens,body:Tokens){
  const impl=item(t,"impl","FormatArguments"),init=item(impl.body,"fn","new").body;
  const values=new Map(parts(init.slice(2,-1)).map(p=>[p[0],p.slice(2).join("")]));
  const lines=["export class FormatArguments {"];
  for(const field of fields(body)){
    const key=field.split(":")[0],v=values.get(key);
    check(v && /^(Vec::new\(\)|FxHashMap::default\(\)|\d+)$/.test(v),init);
    lines.push("    private "+field+";");
  }
  lines.push("    public static new(): FormatArguments { return new this(); }","    private constructor() {");
  for(const [key,value] of values)lines.push("        this."+key+" = "+value.replace("::",".")+";");
  lines.push("    }");
  for(let i=top(impl.body,"fn");i<impl.body.length;i=top(impl.body,"fn",i+2)){
    const name=impl.body[i+1];
    if(name==="new")continue;
    lines.push(...method(name,item(impl.body,"fn",name).body).map((l,i)=>(i===0?"    public ":"    ")+l));
  }
  return [...lines,"}"];
}

export async function formatAstFragment(input?:string){
  const path="rustc_ast/src/format",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const source=input??await Bun.file(file).text(),t=rustTokens(source);
  const out=['import { FxHashMap, Ident, Span, Symbol, Expr, LitKind, Option, Result, Vec, Box, usize, u16, char, bool, Variant, variant, literal, placeholder } from "'+modulePath(target,resolve(import.meta.dir,"format-ast"))+'";',""];
  for(let i=0;i<t.length;){
    if(t[i]==="use"){i=top(t,";",i)+1;continue;}
    if(t[i]==="#"){i=groupEnd(t,i+1);continue;}
    if(t[i]==="impl"){
      check(["FormatArguments","FormatArgumentKind"].includes(t[i+1]),t.slice(i));
      i=groupEnd(t,top(t,"{",i));
      continue;
    }
    const [pub,kind,name]=t.slice(i,i+3);
    check(pub==="pub" && ["struct","enum"].includes(kind),t.slice(i));
    const {body,tokens}=item(t,kind,name);
    i+=tokens.length;
    if(name==="FormatArguments")out.push(...formatArguments(t,body));
    else if(name==="FormatArgumentKind")out.push(...argumentKind(t,body));
    else if(kind==="struct")out.push("export interface "+name+" {",...fields(body).map(f=>"    "+f+","),"}");
    else if(!body.includes("("))out.push(unitEnum(name,parts(body).map(p=>({name:p[0],docs:[]}))));
    else out.push("export const "+name+" = {",...parts(body).map(p=>{
      check(p.length===4 && p[1]==="(" && p[3]===")",p);
      if(p[0]==="Placeholder")return "    Placeholder: placeholder<"+p[2]+">(),";
      if(p[0]==="Literal")return "    Literal: literal<"+p[2]+">(),";
      return "    "+p[0]+": variant<"+p[2]+">()("+JSON.stringify(p[0])+"),";
    }),"};","export type "+name+" = Variant<typeof "+name+">;");
    out.push("");
  }
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs",source,ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await formatAstFragment();
  console.log(report);
  await Bun.write(target,ts);
}
