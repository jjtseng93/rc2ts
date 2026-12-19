import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd} from "./rust";
import {fragmentSource,fragmentResult} from "./session-fragment";
import {expression} from "./stmt-fragment";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的屬性語法 "+t.slice(0,40).join(" "));
}
function paths(path:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,path+".rs"),target=resolve(output,path+".partial.ts");
  const index=moduleIndex(root,output);
  return {
    from(name:string) {
      const def=index.resolvePath(file,name.split("::"));
      check(def?.file,[name]);
      return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
    },
    host(name:string) { return modulePath(target,resolve(import.meta.dir,name)); },
  };
}

// Keep the per-session u32 counter in a typed array. Atomics.add is the
// fetch_add operation and returns the previous value, including zero.
export async function attrFragment(input?:string) {
  const path="rustc_ast/src/attr/mod",t=await fragmentSource(path,input);
  const {from,host}=paths(path);
  const source=macroUses(t,["AtomicU32","Ordering","Span","Symbol","AttrId","AttrKind","AttrStyle","Attribute","CommentKind"]);
  const impl=item(t,"impl","AttrIdGenerator"),init=item(impl.body,"fn","new"),next=item(impl.body,"fn","mk_attr_id");
  const start=top(t,"AttrIdGenerator");
  check(t.slice(start-2,start+5).join("")==="pubstructAttrIdGenerator(AtomicU32);",t.slice(start-2));
  const value=init.body.join("").match(/^AttrIdGenerator\(AtomicU32::new\((\d+)\)\)$/);
  const [increment,guard,id]=parts(next.body,";");
  const add=increment.join("").match(/^letid=self\.0\.fetch_add\((\d+),Ordering::Relaxed\)$/);
  check(value && add && guard.join("")==="assert!(id!=u32::MAX)" &&
    id.join("")==="AttrId::from_u32(id)" && next.head.join("")==="pubfnmk_attr_id(&self)->AttrId",next.tokens);
  const mk=item(t,"fn","mk_doc_comment"),open=top(mk.head,"("),end=groupEnd(mk.head,open);
  const params=parts(mk.head.slice(open+1,end-1)).map(p=>{
    check(p[1]===":" && (p.length===3 || p.length===4 && p[2]==="&"),p);
    return "    "+p[0]+": "+p.at(-1)+",";
  });
  check(mk.head.slice(end).join("")==="->Attribute" && mk.body[0]==="Attribute" &&
    mk.body.includes("DocComment") && mk.body.includes("mk_attr_id"),mk.tokens);
  source.push(t.slice(start-2,start+5).join(" "),impl.tokens.join(" "),mk.tokens.join(" "));
  const out=[
    'import { AtomicU32, Ordering, assert } from "'+host("compat")+'";',
    'import { Span, Symbol, AttrId } from "'+host("ast")+'";',
    'import { AttrKind, AttrStyle, Attribute } from "'+from("AttrKind")+'";',
    'import { CommentKind } from "'+from("CommentKind")+'";',"",
    "export class AttrIdGenerator {",
    "    constructor(private _0: AtomicU32) {}",
    "    static new(): AttrIdGenerator {",
    "        return new AttrIdGenerator(AtomicU32.new("+value[1]+"));",
    "    }",
    "    mk_attr_id(): AttrId {",
    "        let id = this._0.fetch_add("+add[1]+", Ordering.Relaxed);",
    "        assert(id !== 0xffff_ffff);",
    "        return "+expression(id)+";",
    "    }","}","",
    "export function mk_doc_comment(",...params,"): Attribute {",
    "    return "+expression(mk.body)+";","}","",
  ];
  return fragmentResult(path,source.join("\n"),out.join("\n"));
}

// Select the DocComment branch of each attribute loop. The omitted Pound
// branch and lazy token capture need the general attribute parser.
function docLoop(body:Tokens,outer:boolean) {
  const name=outer?"parse_outer_attributes":"parse_inner_attributes";
  const {head,body:b}=item(body,"fn",name);
  const attrs=outer?"outer_attrs":"attrs";
  const init=b.slice(0,top(b,";")+1),loop=top(b,"loop");
  check(init.join("")==="letmut"+attrs+"=ast::AttrVec::new();" && b[loop+1]==="{",b);
  const done=groupEnd(b,loop+1),row=b.slice(loop+2,done-1);
  const decl=top(row,"attr")-1,doc=groupEnd(row,top(row,"{",decl))+1;
  const open=top(row,"{",doc),end=groupEnd(row,open);
  check(row.slice(decl,decl+3).join("")==="letattr=" && row[doc-1]==="else" &&
    row.slice(doc,open).join("")==="iflettoken::DocComment(comment_kind,attr_style,data)=self.token.kind",row);
  const arm=row.slice(open+1,end-1),guard=top(arm,"{"),after=groupEnd(arm,guard);
  check(arm.slice(0,guard).join("")==="ifattr_style"+(outer?"!=ast::AttrStyle::Outer":"==ast::AttrStyle::Inner"),arm);
  const pos=outer?b.slice(top(b,"start_pos")-1,loop):[];
  check(!outer || pos.join("")==="letstart_pos=self.num_bump_calls;",b);
  const selected=[...init,...pos,...b.slice(loop,loop+2),...row.slice(decl,decl+3),...row.slice(doc,open+1)];
  const lines=[
    "    "+(outer?"":"public ")+name+"(): PResult<"+(outer?"AttrWrapper":"ast.AttrVec")+"> {",
    "        let self = this;",
    "        let "+attrs+": ast.AttrVec = [];",
    ...(outer?["        let start_pos = "+expression(pos.slice(3,-1))+";"]:[]),
    "        for (;;) {",
    "            let attr = token.DocComment(self.token.kind, (comment_kind, attr_style, data) => {",
  ];
  if(outer) {
    const annotate=top(arm,"if",guard+1),emit=groupEnd(arm,top(arm,"{",annotate));
    const diagnostic=arm.slice(guard+1,annotate);
    const msg=diagnostic[diagnostic.indexOf("msg")+3],code=diagnostic[diagnostic.indexOf("code")+2];
    check(msg?.startsWith('"') && /^E\d{4}$/.test(code) && diagnostic.join("")===
      "letspan=self.token.span;letmuterr=self.dcx().struct_span_err(span,msg!("+msg+"));err.code("+code+");" &&
      arm.slice(emit,after).join("")==="err.emit();}",arm);
    selected.push(...arm.slice(0,annotate),...arm.slice(emit,after));
    lines.push("                if (attr_style !== ast.AttrStyle.Outer) {",
      "                    let span = self.token.span;",
      "                    let err = self.psess.dcx().struct_span_fatal(span, "+msg+");",
      "                    err.code("+JSON.stringify(code)+");",
      "                    err.emit_fatal();",
      "                }");
  } else {
    check(arm.slice(after).join("")==="else{None}",arm);
    selected.push(...arm.slice(0,guard+1));
    lines.push("                if (attr_style === ast.AttrStyle.Inner) {");
  }
  const consumed=outer?arm.slice(after):arm.slice(guard+1,after-1);
  const bump=top(consumed,";"),some=top(consumed,"Some");
  check(consumed.slice(0,bump).join("")==="self.bump()" &&
    consumed.slice(bump+1,some).join("")===(outer?"just_parsed_doc_comment=true;":"") &&
    consumed.slice(some,some+6).join("")==="Some(attr::mk_doc_comment(",consumed);
  const args=parts(consumed.slice(some+6,-2));
  check(args.length===5 && args[0].join("")==="&self.psess.attr_id_generator" &&
    args[1].join("")==="comment_kind" && args[2].join("")===(outer?"ast::AttrStyle::Outer":"attr_style") &&
    args[3].join("")==="data" && args[4].join("")==="self.prev_token.span",consumed);
  selected.push(...consumed.slice(0,bump+1),...consumed.slice(some));
  if(!outer) selected.push(...arm.slice(after-1));
  const push=top(row,"{",end+5);
  check(row.slice(end-1,push+1).join("")==="}else{None};ifletSome(attr)=attr{",row.slice(end));
  const tail=outer?push+1:groupEnd(row,top(row,"{",push+1));
  const store=outer?"ifattr.style==ast::AttrStyle::Outer{outer_attrs.push(attr);}":"attrs.push(attr);";
  check(row.slice(tail).join("")===store+"}else{break;}" &&
    b.slice(done).join("")===(outer?"Ok(AttrWrapper::new(outer_attrs,start_pos))":"Ok(attrs)"),row.slice(tail));
  selected.push(...row.slice(end-1,push+1),...row.slice(tail),...b.slice(done-1));
  const indent=" ".repeat(outer?16:20);
  lines.push(indent+expression(consumed.slice(0,bump))+";",
    indent+"return Some(mk_doc_comment(",
    ...args.map(a=>indent+"    "+expression(a[0]==="&"?a.slice(1):a)+","),
    indent+"));",
    ...(outer?[]:["                }","                return None;"]),
    "            });",
    "            if (attr !== None) {",
    "                "+(outer?"if (attr.style === ast.AttrStyle.Outer) ":"")+attrs+".push(attr);",
    "            } else {","                break;","            }",
    "        }","        return Ok("+(outer?"{ attrs: outer_attrs, start_pos }":attrs)+");","    }");
  return {source:[...head,"{",...selected,"}"].join(" "),lines};
}

export async function parserAttrFragment(input?:string) {
  const path="rustc_parse/src/parser/attr",t=await fragmentSource(path,input);
  const {from,host}=paths(path);
  check(from("ast::AttrStyle")===from("ast::AttrVec") &&
    from("token::TokenKind")===from("ast::token::TokenKind") &&
    from("attr::mk_doc_comment")===from("ast::attr::mk_doc_comment"),["rustc_ast","attr"]);
  const impl=item(t,"impl","Parser"),outer=docLoop(impl.body,true),inner=docLoop(impl.body,false);
  const source=[...macroUses(t,["ast","self","attr","PResult","msg","AttrWrapper","Parser"]),
    impl.head.join(" ")+" {",outer.source,inner.source,"}"];
  const out=[
    'import { ast, token, mk_doc_comment, PResult, AttrWrapper, Parser as Base, Some, None, Ok } from "'+host("attr")+'";',"",
    "export class Parser extends Base {",...outer.lines,"",...inner.lines,"}","",
  ];
  return fragmentResult(path,source.join("\n"),out.join("\n"));
}

if(import.meta.main) {
  for(const {target,ts,report} of [await attrFragment(),await parserAttrFragment()]) {
    console.log(report);
    await Bun.write(target,ts);
  }
}
