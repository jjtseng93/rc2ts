import {includes} from "./clock-inputs";
import {ident,literal} from "./byte-scans";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringArg} from "./option-helpers";
import {indent,stringToken} from "./record-code";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";
import {resultEquality,snapshotDebug} from "./snapshot-debug";
import type {ResolveUse} from "./use";

// expect-test's indented literal form strips one initial newline and the
// common indentation. Only accept ASCII space indentation in this subset.
function snapshot(scope:RecordScope,macro:string,token:string){
  const expanded=scope.expand(["expect_test",macro],["[",token,"]"]);
  const value=stringToken(token);ensure(value!==undefined&&expanded);
  const root=expanded[0];
  ensure(root.startsWith("$crate:expect-test-")&&
    expanded.join("")===root+"::Expect{position:"+root+"::Position{file:file!(),line:line!(),column:column!(),},data:"+token+",indent:true,}");
  if(!value.includes("\n"))return JSON.stringify(value);
  const lines=value.replace(/^\n/,"").split("\n");
  ensure(!lines.some(line=>/^ *[^\S ]/u.test(line)));
  let min=Infinity;
  for(const line of lines)if(line.trim())min=Math.min(min,line.length-line.trimStart().length);
  ensure(Number.isFinite(min));
  return JSON.stringify(lines.map(line=>line.slice(min)).join("\n"));
}

function number(c:MethodSyntax,max:number){
  const n=c.take();
  ensure(/^\d+$/.test(n)&&Number(n)<=max);return String(Number(n));
}

function result(c:MethodSyntax,scope:RecordScope,bindings:Map<string,string>){
  if(c.accept("Ok","(")){
    const n=number(c,255);c.need(")");return "Ok("+n+")";
  }
  c.need("Err","(","RawStrError","::");
  const name=ident(c);
  const variant=scope.variant(["RawStrError",name]);
  ensure(variant&&variant.name==="RawStrError"&&variant.variant===name);
  const decl=variant.owner.source().items.get(variant.name);ensure(decl);
  const body=parts(decl.row.slice(decl.start+3,-1)).find(row=>row[0]===name);ensure(body);
  const fields=new Map(parts(body.slice(2,-1)).map(row=>[row[0],row.slice(2).join("")]));
  const items=["tag: RawStrError."+name];
  c.need("{");
  while(!c.accept("}")){
    const key=ident(c),type=fields.get(key);fields.delete(key);
    c.need(":");
    let code:string;
    if(type==="Option<u32>"){
      if(c.accept("None"))code="null";
      else {c.need("Some","(");code=number(c,0xffffffff);c.need(")");}
    }else if(type==="u32"){
      if(c.accept("u32","::","from","(")){
        const local=ident(c);ensure(bindings.get(local)==="u8");
        c.need(")","+");code=local+" + "+number(c,0xffffff00);
      }else code=number(c,0xffffffff);
    }else{ensure(type==="char");code=literal(c.take());}
    items.push(key+": "+code);if(!c.accept(",")){c.need("}");break;}
  }
  ensure(!fields.size);c.need(")");
  return "Err({ "+items.join(", ")+" })";
}

function stringExpr(c:MethodSyntax,bindings:Map<string,string>){
  if(c.accept("[")){
    const list:Row=[];
    do{
      c.accept("&");const id=ident(c);ensure(bindings.get(id)==="str");list.push(id);
    }while(c.accept(","));
    c.need("]",".","join","(");const sep=stringArg(c);c.need(")");
    return "["+list.join(", ")+"].join("+sep+")";
  }
  const value=stringArg(c);
  if(!c.accept("."))return value;
  c.need("repeat","(");const count=ident(c);ensure(bindings.get(count)==="u8");
  c.need("as","usize");const extra=c.accept("+")?" + "+number(c,65535):"";c.need(")");
  return value+".repeat("+count+extra+")";
}

export function snapshotTests(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.recordIndex||!tokens.includes("expect_test")||!tokens.includes("assert_eq")||!tokens.includes("collect"))return;
  const ctx=resolver.recordIndex(),scope=ctx.scope;
  const c=new MethodSyntax(tokens);
  if(!c.accept("use","expect_test","::","{","Expect",",","expect","}",";","use","super","::","*",";"))return;
  const expected=scope.find(["Expect"]),macro=scope.find(["expect"]);
  ensure(expected?.kind==="struct"&&macro?.kind==="macro"&&macro.owner===expected.owner&&macro.owner.registry?.startsWith("expect-test-"));
  const packageTokens=expected.owner.packageTokens?.();
  ensure(packageTokens&&includes(packageTokens,"pub fn assert_eq(&self, actual:&str)")&&
    includes(packageTokens,"fn trimmed(&self)->String")&&includes(packageTokens,"fn trim_indent(mut text: &str) -> String"));
  const owner=scope.parent?.();ensure(owner?.local);
  const loaded=ctx.load(owner);
  ensure(loaded&&ctx.testExport(owner,"Cursor","export class Cursor {")&&!loaded.includes("untranslated:")&&resolver.standardPrelude?.([],["test","assert_eq","format","Result","Ok","Err","Option","Some","None","String"],[]));
  const imports=new Set<string>();
  function parent(id:string,kind:string){
    const b=scope.find([id]);ensure(b&&b.owner===owner&&b.name===id&&b.kind===kind);
    imports.add(id);return id;
  }
  const fns:Row=[],tests:Row=[],names=new Set<string>();
  let raw="",lex="";
  while(c.peek()){
    if(c.peek().startsWith("//")){fns.push(c.take());continue;}
    const test=c.accept("#","[","test","]");
    c.need("fn");const name=ident(c);ensure(!names.has(name));names.add(name);
    const params=c.group("("),body=c.group("{");
    if(!test){
      const pattern=shape(params,"@s:&str,@expected:Result<u8,RawStrError>");
      if(pattern){
        const v=shape(body,'let @s=&format!("r{}",@s);let mut @cursor=Cursor::new(@s,FrontmatterAllowed::@mode);@cursor.bump();let @res=@cursor.@method(0);assert_eq!(@res,@expected);',pattern);
        ensure(v&&!raw&&scope.variant(["FrontmatterAllowed",v.mode])&&
          loaded.includes("public "+v.method+"(")&&new Set([v.s,v.expected,v.cursor,v.res]).size===4);raw=name;
        for(const id of ["Cursor","FrontmatterAllowed","RawStrError"])parent(id,id==="Cursor"?"struct":"enum");
        imports.add("type RawStrErrorValue");
        fns.push("function "+name+"("+v.s+":str,"+v.expected+":Result<u8,RawStrErrorValue>) {",
          "    "+v.s+' = "r" + '+v.s+";", "    const "+v.cursor+" = Cursor.new("+v.s+", FrontmatterAllowed."+v.mode+");",
          "    "+v.cursor+".bump();","    const "+v.res+" = "+v.cursor+"."+v.method+"(0).result;",
          indent(resultEquality(owner,"RawStrError",v.res,v.expected)),"}","");
      }else{
        const p=shape(params,"@src:&str,@flag:FrontmatterAllowed,@expect:Expect");ensure(p&&!lex&&new Set([p.src,p.flag,p.expect]).size===3);lex=name;
        const v=shape(body,String.raw`let @actual:String=@tokens(@src,@flag).map(|@item|format!("{:?}\n",@item)).collect();@expect.assert_eq(&@actual)`,p);ensure(v);
        parent(v.tokens,"fn");parent("FrontmatterAllowed","enum");
        const provider=owner.source().items.get(v.tokens);ensure(provider);
        const row=provider.row.slice(provider.start);
        const signature=shape(row.slice(0,row.indexOf("{")),"fn @id(@text:&str,@flag:FrontmatterAllowed,)->impl Iterator<Item=@record>");
        ensure(signature);
        const debug=snapshotDebug(owner,imports,signature.record);
        fns.push(debug,"","function "+name+"("+v.src+":str,"+v.flag+":FrontmatterAllowed,"+v.expect+":string) {",
          "    let "+v.actual+' = "";',"    const it = "+v.tokens+"("+v.src+", "+v.flag+");",
          "    for(let "+v.item+"=it.next(); "+v.item+"!==null; "+v.item+"=it.next()) {",
          "        "+v.actual+" += $"+signature.record+"("+v.item+') + "\\n";',"    }",
          "    assert_eq("+v.actual+", "+v.expect+");","}","");
      }
      continue;
    }
    ensure(!params.length);tests.push(name);
    const b=new MethodSyntax(body),bindings=new Map<string,string>(),lines:Row=[];
    while(b.peek()){
      if(b.peek().startsWith("//")){lines.push(b.take());continue;}
      if(b.accept("let")){
        const id=ident(b),old=bindings.get(id);b.need("=");
        const max=b.accept("u8","::","MAX"),kind=max?"u8":"str";
        ensure(!old||old===kind);
        const code=max?"255":stringExpr(b,bindings);
        b.need(";");bindings.set(id,kind);lines.push((old?"":"let ")+id+" = "+code+";");continue;
      }
      if(raw&&b.accept(raw,"(")){
        let text:string;
        if(b.accept("&")){text=ident(b);ensure(bindings.get(text)==="str");}else text=stringArg(b);
        b.need(",");
        lines.push(raw+"("+text+", "+result(b,scope,bindings)+");");
      }else if(lex&&b.accept(lex,"(")){
        const text=stringArg(b);b.need(",","FrontmatterAllowed","::");const mode=ident(b);
        ensure(scope.variant(["FrontmatterAllowed",mode]));
        b.need(",","expect","!","[","[");const data=snapshot(scope,"expect",b.take());b.need("]","]");
        lines.push(lex+"("+text+", FrontmatterAllowed."+mode+", "+data+");");
      }else{
        b.need("assert_eq","!","(");const fn=parent(ident(b),"fn");
        const declaration=owner.source().items.get(fn);ensure(declaration);
        const row=declaration.row.slice(declaration.start);
        ensure(shape(row.slice(0,row.indexOf("{")),"fn @id(@s:&str)->Option<usize>"));
        b.need("(");const input=ident(b);ensure(bindings.get(input)==="str");
        b.need(")",",");let code:string;
        if(b.accept("None"))code="null";
        else{
          b.need("Some","(");
          if(b.accept(input)){b.need(".","len","(",")");code="Buffer.byteLength("+input+")";}
          else code=number(b,Number.MAX_SAFE_INTEGER);
          b.need(")");
        }
        lines.push("assert_eq("+fn+"("+input+"), "+code+");");
      }
      b.accept(",");b.need(")");if(b.peek())b.need(";");
    }
    fns.push("export function "+name+"() {",indent(lines.join("\n")),"}","");
  }
  ensure(tests.length&&raw&&lex);
  return ["import { type str, type Result, type u8, Ok, Err, assert_eq } from "+JSON.stringify(compat)+";",
    "import { "+[...imports].join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";","",...fns,
    "if (import.meta.main) {",indent(tests.map(id=>id+"();").join("\n")),"}",""].join("\n");
}
