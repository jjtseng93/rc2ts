import {renderSource} from "./source-file-fragment";
import {signature} from "./lint-handler";
import {inlineSpans} from "./inline-spans";
import {bind,inside,print,read} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function sourceTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["SourceFile","Hash64","RelativeBytePos","Span"].every(k=>tokens.includes(k)))return;
  const {items,header,imports,footer}=sections(tokens);
  if(!bind(imports,"use super::*;")||!items.length)return;
  const ctx=resolver.recordIndex(),s=ctx.scope,p=s.parent?.();
  need(p&&definition(s,"super::SourceFile","struct","rustc_span")===p&&
    definition(s,"super::SourceFileHashAlgorithm","enum",p.id)===p&&
    definition(s,"super::FileName","enum",p.id)===p,"foreign source input");
  const hash=definition(s,"super::Hash64","struct","rustc_hashes"),syntax=p.find(["SyntaxContext"]);
  need(ctx.load(hash)?.includes("get ZERO(): Hash64")&&syntax&&syntax.owner===p.child("hygiene")&&syntax.indexMax==="0x1FFF_FFFF",
    "source hash or context unavailable");
  signature(p,"Anon(Hash64),");
  signature(p,"pub fn new(name:FileName,mut src:String,hash_kind:SourceFileHashAlgorithm,checksum_hash_kind:Option<SourceFileHashAlgorithm>,)->Result<Self,OffsetOverflowError>");
  signature(p,"pub fn lines(&self)->&[RelativeBytePos]");
  signature(p,"pub fn lookup_line(&self,pos:RelativeBytePos)->Option<usize>");
  signature(p,"fn normalize_newlines(src:&mut String,normalized_pos:&mut Vec<NormalizedPos>)");
  signature(p,"struct BytePos(pub u32);");
  signature(p,"struct RelativeBytePos(pub u32);");
  const scanner=p.child("analyze_source_file");
  need(scanner&&scanner.parent?.()===p,"missing source scanner");
  const bytes=ctx.load(scanner);
  need(bytes&&/export function analyze_source_file\([^:,()\s]+: string\): \{ _0: RelativeBytePos\[\], _1: MultiByteChar\[\] \}/.test(bytes),"source scanner unavailable");
  const fragment=renderSource(p.source(),scanner.source(),p.id,ctx.runtimePath?.(p,"source")??"@rc2ts/source");
  ctx.provide(p,"partial",fragment.ts);
  const trim=inlineSpans(ctx,p);
  const out=[...header,'import {FileName,BytePos,RelativeBytePos,SyntaxContext,SourceVec as Vec,assert_span_eq,assert_bytes as assert_slice_eq,assert_eq,SourceSome as Some,None} from "@rc2ts/host";',
    'import {Hash64} from "'+ctx.link(hash)+'";',
    'import {SourceFile,SourceFileHashAlgorithm,NormalizedPos,normalize_newlines} from "'+ctx.relative(p,"partial")+'";',
    'import {Span} from "'+trim+'";'];
  const names=["SourceFile","SourceFileHashAlgorithm","FileName","Hash64","SyntaxContext","BytePos","RelativeBytePos",
    "Span","Vec","NormalizedPos","normalize_newlines","assert_span_eq","assert_slice_eq","assert_eq","Some","None"];
  for(const test of items){
    const h=read(test.body,"#[test]fn @name()@@block");
    const name=typeName(h.name[0]),body=inside(h.block);
    names.push(name);distinct(names);
    const code=body[0]==="fn"?normalize(body,names):body.includes("Span")?spans(body,names):file(body,names);
    out.push(...test.docs,...test.comments,"export function "+name+"(){",indent(code),"}");
  }
  return [...out,...footer,""].join("\n");
}

function num(t:Row){
  need(t.length===1&&/^\d+$/.test(t[0])&&Number(t[0])<=0xffff_ffff,"expected u32 position");
  return Number(t[0]);
}
function text(t:Row){
  const value=t.length===1?stringToken(t[0]):undefined;
  need(value!==undefined,"expected Rust string");
  return JSON.stringify(value);
}
function stmt(c:MethodSyntax){
  const row:Row=[];
  while(!c.accept(";"))row.push(c.take());
  return row;
}
function normalize(body:Row,names:string[]){
  const c=new MethodSyntax(body);
  c.need("fn");
  const check=typeName(c.take()),a=read(c.group("("),"@before:&str,@after:&str,@expected:&[u32]");
  const h=read(c.group("{"),`
    let mut @actual=@before.to_string();let mut @positions=vec![];
    normalize_newlines(&mut @actual,&mut @positions);
    let @positions:Vec<_>=@positions.into_iter().map(|@nc|@nc.pos.0).collect();
    assert_eq!(@actual.as_str(),@after);assert_eq!(@positions,@expected);
  `,a);
  distinct([...names,check,"offsets",...Object.values(h).map(t=>t[0])]);
  const out=[print(h,`function ${check}(@before:string,@after:string,@expected:number[]){
    let @actual={str:@before};
    let @positions=new Vec<NormalizedPos>();
    normalize_newlines(@actual,@positions);
    let offsets=@positions.map(@nc=>@nc.pos);
    assert_eq(@actual.str,@after);
    assert_slice_eq(offsets,@expected);
}`)];
  while(c.peek()){
    const call=read(stmt(c),check+"(@@a,@@b,&@@list)");
    const offsets=parts(inside(call.list,"["),true).map(num);
    out.push(check+"("+text(call.a)+","+text(call.b)+",["+offsets.join(",")+"]);");
  }
  return out.join("\n");
}
function file(body:Row,names:string[]){
  const c=new MethodSyntax(body),h=read(stmt(c),"let @src=@@input.to_owned()");
  const create=" @sf=SourceFile::new(FileName::Anon(Hash64::ZERO),@src,SourceFileHashAlgorithm::@kind,Some(SourceFileHashAlgorithm::@sum),).unwrap()";
  const call=stmt(c),mut=call[1]==="mut";
  const a=read(call,(mut?"let mut":"let")+create,h);
  distinct([...names,a.sf[0],a.src[0]]);
  need([a.kind,a.sum].every(k=>["Md5","Sha1","Sha256"].includes(k[0])),"unsupported source digest");
  const out=[print(a,"let @src=")+text(h.input)+";",
    print(a,"let @sf=SourceFile.new(FileName.Anon(Hash64.ZERO),@src,SourceFileHashAlgorithm.@kind,Some(SourceFileHashAlgorithm.@sum));")];
  while(c.peek()){
    const stmtRow=stmt(c),start=bind(stmtRow,"@sf.start_pos=BytePos(@@k)",a);
    if(start){
      need(mut,"expected mutable SourceFile");
      out.push(print(a,"@sf.start_pos=BytePos.from_u32(")+num(start.k)+");");
      continue;
    }
    const args=parts(inside(read(stmtRow,"assert_eq!@@group").group,"("),true);
    need(args.length===2,"binary position assertion");
    if(bind(args[0],"@sf.lines()",a)){
      const fields=inside(read(args[1],"&@@list").list,"[");
      const offsets=parts(fields,true).map(r=>"RelativeBytePos.from_u32("+num(read(r,"RelativeBytePos(@@pos)").pos)+")");
      out.push(print(a,"assert_slice_eq(@sf.line_starts(),[")+offsets.join(",")+"]);");
      continue;
    }
    const lookup=bind(args[0],"@sf.lookup_line(RelativeBytePos(@@p))",a);
    if(lookup){
      const result=bind(args[1],"None")?"None":"Some("+num(read(args[1],"Some(@@n)").n)+")";
      out.push(print(a,"assert_eq(@sf.lookup_line(RelativeBytePos.from_u32(")+num(lookup.p)+")),"+result+");");
      continue;
    }
    const field=read(args[0],"@sf.@@@field",a).field.join("");
    need(["normalized_source_len.0","unnormalized_source_len"].includes(field),"expected source length");
    out.push(print(a,"assert_eq(@sf.")+field.split(".")[0]+","+num(args[1])+");");
  }
  return out.join("\n");
}
function spans(body:Row,names:string[]){
  const c=new MethodSyntax(body);
  c.need("let");
  const name=typeName(c.take());
  c.need("=");
  const args:Row=[];
  while(c.peek()!=="{")args.push(c.take());
  const a=read(args,"|@lo:usize,@hi:usize|");
  read(c.group("{"),"Span::new(BytePos::from_usize(@lo),BytePos::from_usize(@hi),SyntaxContext::root(),None)",a);
  c.need(";");
  const positions=new Set<string>(),bounds=new Set<string>();
  distinct([...names,name,a.lo[0],a.hi[0]]);
  const out=[print(a,"let "+name+"=(@lo:number,@hi:number)=>Span.new(BytePos.from_usize(@lo),BytePos.from_usize(@hi),SyntaxContext.root(),None);")];
  function pair(t:Row){
    const p=read(t,name+"(@x,@y)");
    need(positions.has(p.x[0])&&positions.has(p.y[0]),"unknown span endpoint");
    return print(p,name+"(@x,@y)");
  }
  while(c.peek()){
    if(c.accept("let")){
      const id=typeName(c.take());distinct([...names,name,...positions,...bounds,id]);
      c.need("=");
      const expr=stmt(c);
      if(expr.length===1){
        positions.add(id);
        out.push("let "+id+"="+num(expr)+";");
      }else{
        const b=read(expr,"@@@pair.with_ctxt(SyntaxContext::from_u32(@@ctxt))");
        const ctxt=num(b.ctxt);need(ctxt<65536,"expected inline context");
        out.push("let "+id+"="+pair(b.pair)+".with_ctxt(SyntaxContext.from_u32("+ctxt+"));");
        bounds.add(id);
      }
      continue;
    }
    const args=parts(inside(read(stmt(c),"assert_eq!@@group").group,"("),true);
    need(args.length===2,"binary span assertion");
    const lhs=read(args[0],"@@@pair.@op(@other)");
    need(["trim_start","trim_end"].includes(lhs.op[0])&&bounds.has(lhs.other[0]),"expected trimming span");
    const expected=bind(args[1],"None")?"None":"Some("+pair(read(args[1],"Some(@@@pair)").pair)+")";
    out.push("assert_span_eq("+pair(lhs.pair)+print(lhs,".@op(@other),")+expected+");");
  }
  return out.join("\n");
}
