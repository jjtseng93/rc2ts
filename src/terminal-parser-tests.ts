// Verify parser tests against the active parent. Distinguish a tuple of
// bytes from an extracted node and its remainder, and preserve Rust let
// shadowing by allocating a fresh name only after translating the RHS.
import {implementationItems} from "./associated-impl-syntax";
import {ident} from "./byte-scans";
import {bind,braces,inside,read} from "./choice-head";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {ensure} from "./sequence-expr";
import {fromLibrary,parserImports} from "./terminal-parser";
import {byteText} from "./terminal-parser-items";
import {terminalTree} from "./terminal-tree";
import type {ResolveUse} from "./use";

type Value={kind:string;code:string};
const val=(kind:string,code:string):Value=>({kind,code});
function expect(v:Value|undefined,kind:string){
  ensure(v?.kind===kind);return v.code;
}

function helpers(ctx:RecordIndex,parent:RecordScope,stream:string,flags:string){
  const scope=ctx.scope,items=parent.source().items;
  const code=ctx.load(parent)??"";ensure(code&&!code.includes("untranslated:"));
  const exports=new Set(new Bun.Transpiler({loader:"ts"}).scan(code).exports),imports=new Set<string>();
  const opt=items.get(flags);
  ensure(opt&&bind(opt.row,"#[derive(Clone,Copy,Debug,PartialEq)]enum @opt{TrimNoEsc,None,}",{opt:[flags]}));
  ensure(exports.has(flags)&&code.includes("export enum "+flags+" { TrimNoEsc, None }"));
  const result=[...items].filter(([,d])=>bind(d.row,"type @result<'@a>=Option<@parsed<'@a>>;"));
  ensure(result.length===1);
  const {parsed}=read(result[0][1].row,"type @result<'@a>=Option<@parsed<'@a>>;");
  const ids={result:[result[0][0]],parsed,stream:[stream],opt:[flags]};
  function helper(name:string){
    const b=scope.find([name]),d=items.get(name);
    ensure(b?.owner===parent&&b.kind==="fn"&&b.name===name&&d&&exports.has(name)&&ctx.testExport(parent,name,"export function "+name+"("));
    const forms:[string,Row,string][]=[
      ["(@arg:&str)->@stream<'_>",["str"],"stream"],
      ["(@arg:&[u8])->@parsed<'_>",["bytes"],"parsed"],
      ["(@arg:&[u8])->@result<'_>",["bytes"],"maybe"],
      ["(@arg:&[u8],@flag:bool)->@result<'_>",["bytes","bool"],"maybe"],
      ["(@arg:&[u8])->(&[u8],&[u8])",["bytes"],"split"],
      ["<'@a,@f>(@arg:&'@a [u8],@from:&[u8],@to:&[u8],@flags:@opt,@create:@f,)->@result<'@a> where @f:FnOnce(&'@a str)->@tree<'@a>,",
        ["bytes","bytes","bytes","flags","ctor"],"maybe"]
    ];
    const form=forms.find(([shape])=>bind(d.row.slice(d.start),"fn @name"+shape+" @@body",ids));
    ensure(form);imports.add(name);
    return {params:form[1],kind:form[2]};
  }
  function constant(name:string){
    const b=scope.find([name]);
    ensure(b?.owner===parent&&b.kind==="const"&&b.name===name&&exports.has(name)&&code.includes("const "+name+": Bytes = b("));
    imports.add(name);
    return val("bytes",name);
  }
  return {helper,constant,imports};
}

export function parserTests(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!r.cfg?.has("test")||!["assert_eq","as_bytes","vec","into","super"].every(k=>tokens.includes(k)))return;
  if(!bind(tokens.filter(t=>!t.startsWith("//")).slice(0,10),"use @flags as @alias;use super::*;"))return;
  const ctx=r.recordIndex(),scope=ctx.scope,parent=scope.parent?.(),uses=scope.source().uses;
  const rename=bind(uses[0]??[],"use @flags as @alias;");
  if(!parent?.local||!rename||!bind(uses[1]??[],"use super::*;"))return;
  const names=parserImports(parent);
  if(!names)return;
  const program=implementationItems(tokens,["const","fn"],false);
  ensure(program&&program.groups.length===2&&uses.length===2&&
    ["test","assert_eq","assert","Some","None","vec"].every(k=>scope.prelude(k)));
  const alias=typeName(rename.alias[0]),flags=typeName(rename.flags[0]);
  const option=scope.find([alias]);ensure(option?.owner===parent&&option.name===flags&&option.kind==="enum");
  const stream=typeName(names.stream[0]),tree=typeName(names.tree[0]);
  const api=terminalTree(ctx,names.module[0],stream,tree);
  ensure(api.owner===parent.parent?.());
  fromLibrary(scope,"str::from_utf8","core::str::converts::from_utf8");
  const {helper,constant,imports}=helpers(ctx,parent,stream,flags);
  const constants=new Map<string,Value>();
  function expression(row:Row,locals:Map<string,Value>):Value{
    const sub=(t:Row)=>expression(t,locals);
    if(bind(row,"str::from_utf8(@id).unwrap()")){
      const bytes=expect(sub([row[4]]),"bytes");return val("str","str.from_utf8("+bytes+").unwrap()");
    }
    if(row[0]==="vec"&&row[1]==="!"){
      const c=new MethodSyntax(row.slice(2)),items=parts(c.group("[")).map(t=>expect(sub(t),"tree"));
      c.need(".","into","(",")");c.done();
      return val("stream",stream+".from(["+(items.length<=1?items.join(""):"\n"+indent(items.join(",\n"))+",\n")+"])");
    }
    if(row.length===1){
      const t=row[0],text=stringToken(t);
      if(text!==undefined)return val("str",JSON.stringify(text));
      if(t.startsWith('b"'))return val("bytes","b("+JSON.stringify(byteText(t))+")");
      if(t==="true"||t==="false")return val("bool",t);
      if(t==="None")return val("string|null","None");
      if(/^(0|[1-9]\d*)$/.test(t)&&+t<=65535)return val("number",t);
      return locals.get(t)??constants.get(t)??constant(typeName(t));
    }
    const c=new MethodSyntax(row),id=ident(c);
    if(id===tree&&c.accept("::")){
      const name=ident(c),info=api.vars.get(name);
      ensure(info);
      const ctor=tree+"."+name;
      if(!c.peek()){
        if(!info.keys.length)return val("tree",ctor+"()");
        ensure(info.tuple&&info.types.join()==="string");
        return val("ctor",tree+"Fn."+name+"()");
      }
      const args=parts(c.group(info.tuple?"(":"{"));c.done();
      ensure(args.length===info.keys.length);
      const seen=new Set<string>();
      const fields=args.map((arg,i)=>{
        const key=info.tuple?info.keys[i]:arg[0],index=info.keys.indexOf(key);
        ensure(index>=0&&!seen.has(key)&&(info.tuple||arg[1]===":"));seen.add(key);
        const type=info.types[index],kind=type==="string"?"str":type===stream?"stream":type;
        const value=expect(sub(info.tuple?arg:arg.slice(2)),kind);
        if(kind==="number"&&name==="Heading")ensure(+value<=255);
        return (info.tuple?"":key+": ")+value;
      });
      const content=fields.join(", ");
      return val("tree",ctor+"("+(info.tuple?content:"{ "+content+" }")+")");
    }
    if(id===alias&&c.accept("::")){
      const name=ident(c);ensure(["TrimNoEsc","None"].includes(name));c.done();
      return val("flags",alias+"."+name);
    }
    if(id==="Some"){
      const v=expect(sub(c.group("(")),"str");c.done();return val("string|null","Some("+v+")");
    }
    if(c.accept(".","as_bytes","(",")")){c.done();return val("bytes","b("+expect(sub([id]),"str")+")");}
    if(c.accept(".","is_none","(",")")){c.done();return val("bool",expect(sub([id]),"maybe")+" === None");}
    const {kind,params}=helper(id),args=parts(c.group("("));
    ensure(args.length===params.length);
    const call=id+"("+args.map((arg,i)=>expect(sub(arg),params[i])).join(", ")+")";
    if(c.accept(".","unwrap","(",")")){
      ensure(kind==="maybe");c.done();return val("parsed","unwrapOption("+call+")");
    }
    c.done();return val(kind,call);
  }
  function block(body:Row,locals=new Map<string,Value>()):string{
    const lines:Row=[],allocated=new Set([...locals.values()].map(v=>v.code));
    function define(id:string,kind:string){
      typeName(id);ensure(![tree,alias,"Some","None","str","b","unwrapOption",stream].includes(id));
      let fresh=id;
      while(allocated.has(fresh))fresh+="$";
      allocated.add(fresh);
      locals.set(id,val(kind,fresh));return fresh;
    }
    for(let i=0;i<body.length;){
      if(body[i]==="for"){
        const a=read(body.slice(i),"for (@idx,@check) in @@list.iter().enumerate() @@body");
        const values=parts(inside(a.list,"[")).map(t=>expect(expression(t,locals),"str"));
        const nested=new Map(locals),idx=typeName(a.idx[0]),check=typeName(a.check[0]);
        ensure(idx!==check&&!nested.has(idx)&&!nested.has(check));
        nested.set(idx,val("index",idx));nested.set(check,val("str",check));
        lines.push("for (let "+idx+" = 0; "+idx+" < "+values.length+"; "+idx+"++) "+
          braces("const "+check+" = ["+values.join(", ")+"]["+idx+"];\n"+block(inside(a.body),nested)));
        break;
      }
      const end=top(body,";",i);ensure(end<body.length);
      const row=body.slice(i,end);i=end+1;
      if(row[0]==="let"){
        const a=read(row,"let @@pat=@@@expr");
        const v=expression(a.expr,locals);
        if(a.pat.length===1)lines.push("const "+define(a.pat[0],v.kind)+" = "+v.code+";");
        else{
          const pat=read(a.pat,"(@first,@rest)");ensure(pat.first[0]!==pat.rest[0]&&["split","parsed"].includes(v.kind));
          const l=define(pat.first[0],v.kind==="split"?"bytes":"tree"),r=define(pat.rest[0],"bytes");
          const pair=v.kind==="split"?"["+l+", "+r+"]":"{ tree: "+l+", rest: "+r+" }";
          lines.push("const "+pair+" = "+v.code+";");
        }
        continue;
      }
      const tag=row[0];ensure(row[1]==="!"&&(tag==="assert"||tag==="assert_eq"));
      const args=parts(inside(row.slice(2),"("));
      const left=expression(args[0],locals);
      if(tag==="assert"){
        ensure(args.length===1);lines.push("assert("+expect(left,"bool")+");");continue;
      }
      ensure(args.length===2||args.length===3);
      const right=expect(expression(args[1],locals),left.kind);
      let msg="";
      if(args.length===3){
        const raw=stringToken(args[2][0]);
        ensure(args[2].length===1&&raw!==undefined);
        msg=", "+JSON.stringify(raw).replace(/\{(\w+)\}/g,(_,k)=>'" + '+expect(locals.get(k),"index")+' + "');
        ensure(!/[{}]/.test(msg));
      }
      ensure(["str","tree","stream","bytes"].includes(left.kind));
      const eq=left.kind==="str"?left.code+" === "+right:
        left.kind==="stream"?stream+".eq("+left.code+", "+right+")":left.code+".eq("+right+")";
      lines.push("assert("+eq+msg+");");
    }
    return lines.join("\n");
  }
  const tests:Row=[],lines:Row=[];
  for(const {kind,d,at} of program.items){
    lines.push(...program.notes(at+d.row.length));
    if(kind==="const"){
      const a=read(d.row,"const @name:&str=@@text;"),text=stringToken(a.text[0]),name=typeName(a.name[0]);
      ensure(text!==undefined&&!constants.has(name));constants.set(name,val("str",name));
      lines.push("const "+name+": str = "+JSON.stringify(text)+";","");
    }else{
      const a=read(d.row,"#[test]fn @name() @@body"),name=typeName(a.name[0]);
      ensure(!tests.includes(name));tests.push(name);
      lines.push("export function "+name+"() "+braces(block(inside(a.body))),"");
    }
  }
  ensure(tests.length&&imports.size);
  return ["import { "+flags+" as "+alias+", "+[...imports].join(", ")+" } from "+JSON.stringify(ctx.relative(parent))+";",
    "import { "+tree+", "+tree+"Fn, "+stream+", str, b, Some, None, unwrapOption } from "+JSON.stringify(api.spec)+";",
    'function assert(value: boolean, message = "assertion failed") { if (!value) throw Error(message); }',
    "",...lines,...program.notes(Infinity),"if (import.meta.main) {",indent(tests.map(t=>t+"();").join("\n")),"}",""].join("\n");
}
