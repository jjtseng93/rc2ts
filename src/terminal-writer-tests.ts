// Snapshot and line-wrapping tests. Bind the parent writer by its exported
// ABI and the two inherent methods by their source signature and dispatch.
import {existsSync,readFileSync} from "node:fs";
import {dirname,join,relative,resolve,sep} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {ensure} from "./sequence-expr";
import {streamMethods} from "./terminal-module";
import {fromLibrary} from "./terminal-parser";
import {byteText} from "./terminal-parser-items";
import {decodeRustString} from "./unescape";
import type {ResolveUse} from "./use";

function manifest(ctx:RecordIndex){
  const s=ctx.scope;
  let root=s,parent=root.parent?.();
  while(parent){root=parent;parent=root.parent?.();}
  let dir=dirname(root.file);
  while(!existsSync(join(dir,"Cargo.toml"))){
    const next=dirname(dir);ensure(next!==dir);dir=next;
  }
  const source=readFileSync(join(dir,"Cargo.toml"));
  const cargo=Bun.TOML.parse(source.toString("utf8")) as
    {package?:{name:string};lib?:{name?:string;path?:string}};
  ensure(cargo.package&&(cargo.lib?.name??cargo.package.name.replaceAll("-","_"))===root.id&&
    resolve(dir,cargo.lib?.path??"src/lib.rs")===resolve(root.file)&&!relative(dir,s.file).startsWith("../"));
  const path=ctx.sourcePath;ensure(path);
  let base=resolve(s.file);
  for(const _ of path.split("/"))base=dirname(base);
  ensure(resolve(base,path)===resolve(s.file)&&dirname(base)!==base);
  const components=relative(dirname(base),dir).split(sep);
  ensure(components.length&&components.every(t=>/^[\w.-]+$/.test(t)&&t!=="."&&t!==".."));
  return {dir,location:components.join("/"),digest:Bun.SHA256.hash(source,"hex")};
}

function literal(row:Row){
  const text=stringToken(row[0]);ensure(row.length===1&&text!==undefined);return text;
}
function natural(row:Row){
  ensure(row.length===1&&/^(0|[1-9]\d*)$/.test(row[0])&&Number.isSafeInteger(+row[0]));return row[0];
}
function replace(row:Row){
  const c=new MethodSyntax(row),chain:Row=[];
  while(c.peek()){
    c.need(".","replace");
    const args=parts(c.group("("));ensure(args.length===2&&args[0].length===1);
    const arg=args[0][0],char=arg.startsWith("'")&&arg.endsWith("'");
    const from=char?decodeRustString(arg.slice(1,-1)):literal(args[0]),to=literal(args[1]);
    ensure(from.length&&(!char||[...from].length===1));
    chain.push(".replaceAll("+JSON.stringify(from)+", "+(to.includes("$")?"() => ":"")+JSON.stringify(to)+")");
  }
  return chain.join("");
}

export function writerTests(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!r.cfg?.has("test")||!["include_str","PathBuf","env","write_all","assert_eq","var_os"].every(k=>tokens.includes(k)))return;
  const ctx=r.recordIndex(),scope=ctx.scope,owner=scope.parent?.(),module=owner?.parent?.(),uses=scope.source().uses;
  if(!owner?.local||!module?.local||uses.length!==2||
     !uses.some(t=>bind(t,"use std::path::PathBuf;"))||!uses.some(t=>bind(t,"use super::*;")))return;
  const program=implementationItems(tokens,["const","fn"],false);
  ensure(program&&program.groups.length===2&&r.cfg.has("unix")&&
    ["test","assert","assert_eq","env","include_str","eprintln","panic","Vec","None","Some","String"].every(k=>scope.prelude(k)));
  for(const name of ["std::env::var_os","std::fs::write","std::fs::read"])fromLibrary(scope,name,name);
  fromLibrary(scope,"PathBuf","std::path::PathBuf","struct");
  fromLibrary(scope,"std::io::stdout","std::io::stdio::stdout");
  fromLibrary(scope,"Write","core::io::write::Write","trait");

  const host=["Vec","u8","usize","str","Some","None","io","env","fs","bytes","eprintln","equal_bytes","PathBuf",
    "lines","assert","assert_eq","utf8","unwrap","test_thread","manifestDir"];
  const names=new Set([...host,"Buffer","Error"]);
  const imports=new Set<string>(),streams=new Set<string>(),types=new Map<string,string>();
  function local(t:string){const id=typeName(t);ensure(!names.has(id));names.add(id);return id;}
  function variables(a:Captures,ids:string[]){
    const seen=new Set(names);
    for(const key of ids){
      const id=typeName(a[key][0]);ensure(!seen.has(id));seen.add(id);
    }
  }
  function reference(row:Row,kind:string){
    ensure(row.length===1&&types.get(row[0])===kind);return row[0];
  }
  function parent(row:Row,width:boolean){
    const id=typeName(row[0]),b=scope.find(row);
    ensure(b?.kind===(width?"const":"fn")&&b.name===id&&b.owner===owner);
    let header="export const "+id+" = new Cell(";
    if(!width){
      const d=owner!.source().items.get(id);ensure(d);
      const a=read(d.row,"fn @fn(@buf:&mut Vec<u8>,@text:&str,@indent:usize,@link:Option<&str>,@style:Option<Style>,)->io::Result<()> @@body",{fn:row});
      header=print(a,"export function @fn(@buf:Vec<u8>,@text:str,@indent:usize,@link:Option<str>,@style:Option<Style>):io.Result{");
    }
    ensure(ctx.testExport(owner!,id,header));
    if(!imports.has(id))imports.add(local(id));
    return id;
  }
  function constant(row:Row){
    const included=bind(row,"const @name:&str=include_str!(@@path);");
    if(included){
      const name=local(included.name[0]);types.set(name,"str");
      return "import "+name+" from "+JSON.stringify(ctx.includeText(literal(included.path)))+";";
    }
    const path=bind(row,"const @name:&[&str]=&@@values;");
    if(path){
      const name=local(path.name[0]);types.set(name,"path");
      const [prefix,...rest]=parts(inside(path.values,"["));
      read(prefix,'env!("CARGO_MANIFEST_DIR")');
      const pieces=rest.map(literal);
      ensure(pieces.length&&pieces.every(t=>/^[\w.-]+$/.test(t)&&t!=="."&&t!==".."));
      const {dir,location,digest}=manifest(ctx);
      ensure(!ctx.env.has("CARGO_MANIFEST_DIR")||ctx.env.get("CARGO_MANIFEST_DIR")===dir);
      const target=resolve(dir,...pieces);
      ensure(dirname(target)===dirname(resolve(scope.file))&&!target.endsWith(".rs"));
      const args=[location,digest].map(t=>JSON.stringify(t)).join(", ");
      return "const "+name+" = (): readonly str[] => [manifestDir(__dirname, "+args+"), "+
        pieces.map(t=>JSON.stringify(t)).join(", ")+"];";
    }
    const n=bind(row,"const @name:usize=@@number;");
    if(n){
      const name=local(n.name[0]);types.set(name,"usize");
      return "const "+name+": usize = "+natural(n.number)+";";
    }
    const a=read(row,"const @name:&str=@@value;"),name=local(a.name[0]);
    types.set(name,"str");return "const "+name+": str = "+JSON.stringify(literal(a.value))+";";
  }
  const constants=new Map<Row,string>();
  for(const e of program.items)if(e.kind==="const")constants.set(e.d.row,constant(e.d.row));

  function wrapping(row:Row){
    const a=read(row,"@width.with(|@w|@w.set(@limit));let mut @buf=Vec::new();let @txt=@source @@@replace;@@@rest");
    parent(a.width,true);reference(a.limit,"usize");reference(a.source,"str");
    const out=[print(a,"@width.set(@limit);\nconst @buf = new Vec<u8>();\nconst @txt = @source")+replace(a.replace)+";"];
    let pos=0;
    while(a.rest[pos]!=="let"){
      const end=top(a.rest,";",pos);ensure(end<a.rest.length);
      const call=read(a.rest.slice(pos,end),"@wrap @@args.unwrap()");pos=end+1;
      const w=parent(call.wrap,false);
      const args=parts(inside(call.args,"("));ensure(args.length===5);
      read(args[0],"&mut @buf",a);read(args[4],"None");
      const txt=bind(args[1],"&@txt",a)?a.txt[0]:JSON.stringify(literal(args[1]));
      const link=bind(args[3],"Some(@@url)");
      if(!link)read(args[3],"None");
      const url=link?"Some("+JSON.stringify(literal(link.url))+")":"None";
      out.push("unwrap("+w+"("+[a.buf[0],txt,natural(args[2]),url,"None"].join(", ")+"));");
    }
    const end=read(a.rest.slice(pos),
      "let @out=String::from_utf8(@buf).unwrap();let @out=@out @@@remove;"+
      "for @line in @out.lines(){assert!(@line.len()<=@limit,@@msg)} assert_eq!(@out,@expected);",a);
    reference(end.expected,"str");variables(end,["buf","txt","out","line"]);
    const msg=literal(end.msg).split("{"+end.line[0]+"}");
    ensure(msg.every(t=>!/[{}]/.test(t)));
    out.push(print(end,"let @out = utf8(@buf.data);\n@out = @out")+replace(end.remove)+";",
      print(end,"for (const @line of lines(@out)) ")+braces(print(end,"assert(Buffer.byteLength(@line) <= @limit, ")+
      msg.map(t=>JSON.stringify(t)).join(" + "+end.line[0]+" + ")+");"),print(end,"assert_eq(@out, @expected);"));
    return out.join("\n");
  }

  function output(row:Row){
    const a=read(row,
      "let @bless=std::env::var_os(@@env).is_some_and(|@v|@v!=@@exclude);"+
      "let @ast=@stream::@parse(@input);let mut @buffer=Vec::new();@ast.@write(&mut @buffer,None).unwrap();"+
      "let mut @path=PathBuf::new();@path.extend(@file);if @bless{std::fs::write(&@path,@buffer.as_slice()).unwrap();"+
      "eprintln!(@@msg,@path.display());}else{let @output=@buffer.as_slice();if std::fs::read(@path).unwrap()!=@output{"+
      "let mut @out=std::io::stdout();@out.write_all(@@prefix).unwrap();@out.write_all(&@output).unwrap();"+
      "@out.write_all(@@suffix).unwrap();panic!(@@fail);}}");
    reference(a.input,"str");reference(a.file,"path");
    const stream=typeName(a.stream[0]),b=scope.find(a.stream);
    ensure(b?.kind==="struct"&&b.name===stream&&b.owner===module);
    const methods=streamMethods(module!,stream);
    ensure(ctx.testExport(module!,stream,print(methods,"export class @stream<$@a> extends Stream<@tree<$@a>> {")));
    ensure(methods.parse[0]===a.parse[0]&&methods.write[0]===a.write[0]);
    if(!streams.has(stream))streams.add(local(stream));
    variables(a,["bless","v","ast","buffer","path","output","out"]);
    const env=literal(a.env),msg=literal(a.msg),fail=literal(a.fail);
    ensure(env==="RUSTC_BLESS"&&literal(a.exclude)==="0"&&/^[^{}]*\{\}[^{}]*$/.test(msg)&&!/[{}]/.test(fail));
    const p=(s:string)=>print(a,s),q=JSON.stringify;
    return [
      p("const @bless = env.var_os(")+q(env)+p(").is_some_and(@v => @v !== ")+q(literal(a.exclude))+");",
      p("const @ast = @stream.@parse(@input);"),
      p("const @buffer = new Vec<u8>();"),
      p("unwrap(@ast.@write(@buffer, None));"),
      p("const @path = PathBuf.new();"),
      p("@path.extend(@file());"),
      p("if (@bless) {"),
      p("    fs.write(@path, @buffer.data);"),
      "    eprintln("+q(msg)+p(", @path.display());"),
      "} else {",
      p("    const @output = @buffer.data;"),
      p("    if (!equal_bytes(fs.read(@path), @output)) {"),
      p("        const @out = io.stdout();"),
      p("        @out.write_all(bytes(")+q(byteText(a.prefix[0]))+")).unwrap();",
      p("        @out.write_all(@output).unwrap();"),
      p("        @out.write_all(bytes(")+q(byteText(a.suffix[0]))+")).unwrap();",
      "        throw Error("+q(fail)+");",
      "    }",
      "}"
    ].join("\n");
  }

  const lines:Row=[],tests:Row=[];
  for(const {kind,d,at} of program.items){
    lines.push(...program.notes(at+d.row.length));
    if(kind==="const")lines.push(constants.get(d.row)!,"");
    else{
      const a=read(d.row,"#[test]fn @name() @@body"),name=local(a.name[0]),body=inside(a.body);
      const code=body.includes("var_os")?output(body):wrapping(body);
      lines.push("export function "+name+"() "+braces("const $restore = test_thread();\ntry "+braces(code)+" finally { $restore(); }"),"");
      tests.push(name+"();");
    }
  }
  ensure(imports.size&&streams.size);
  return ["import { "+host.join(", ")+' } from "@rc2ts/term";',
    "import { "+[...imports].join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";",
    "import { "+[...streams].join(", ")+" } from "+JSON.stringify(ctx.relative(module))+";","",
    ...lines,...program.notes(Infinity),"if (import.meta.main) {",indent(tests.join("\n")),"}",""].join("\n");
}
