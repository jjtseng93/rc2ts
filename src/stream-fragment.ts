import { nextToken, enclosing } from "./linear-cursor";
import { resolve } from "node:path";
import { groups, item, parts, top } from "./fragment";
import { moduleIndex, modulePath } from "./modules";
import { groupEnd, rustTokens, tsName } from "./rust";
import { checkSimilarity } from "./similarity";
import { tupleFields } from "./tuple-enum";
import { unitEnum } from "./unit-enum";

function ensure(ok:unknown,t:string[]):asserts ok {
  if (!ok) throw new SyntaxError("不支援的串流宣告 "+t.slice(0,18).join(" "));
}

function params(fields:string[]) {
  return parts(fields).map(field=>{
    if (field[0]==="pub") field=field.slice(1);
    ensure(field[1]===":" && tsName(field[0])===field[0],field);
    return {name:field[0],type:field.slice(2).join("")};
  });
}

type Method=ReturnType<typeof item>;
function methodHead({head}:Method) {
  const i=head.indexOf("fn"),name=head[i+1],end=groupEnd(head,i+2);
  const input=head.slice(i+3,end-1);
  const receiver=["self","&self","&mutself"].includes(input.slice(0,top(input,",")).join(""));
  const args=params(receiver?input.slice(top(input,",")+1):input);
  const result=head.slice(end+1).filter(t=>t!=="&").join("");
  return {name,receiver,result:result==="bool"?"boolean":result,signature:name+"("+args.map(a=>a.name+": "+a.type).join(", ")+")"};
}

// Expression subset shared by constructors, tuple projections, and cursor
// operations. Keep Rust method names on the read-only vector view.
function expression(tokens:string[],receiver:string):string {
  let s="";
  for (let i=0;i<tokens.length;i++) {
    const t=tokens[i];
    if (t==="vec" && tokens[i+1]==="!" && tokens[i+2]==="[") {
      const end=groupEnd(tokens,i+2);
      if(end===i+4) { s+="Stack.new()";i=end-1;continue; }
      ensure(parts(tokens.slice(i+3,end-1)).length===1,tokens);
      s+="Vec.of("+expression(tokens.slice(i+3,end-1),receiver)+")";
      i=end-1;
    } else if (t==="self") s+=receiver;
    else if (t==="::") s+=".";
    else if (t==="0" && tokens[i-1]===".") s+="_0";
    else if (t==="!" && ["debug_assert","assert_ne"].includes(tokens[i-1])) continue;
    else if (t===",") s+=", ";
    else if (t==="+" && tokens[i+1]==="=") { s+=" += "; i++; }
    else if (["=","+","-",">"].includes(t)) s+=" "+t+" ";
    else {
      ensure(/^(?:\w+|[.()])$/.test(t),tokens);
      s+=t;
    }
  }
  return s;
}

function record(name:string,body:string[],methods:Method[],stack=false) {
  const fields=params(body);
  if(stack) for(const f of fields) f.type=f.type.replace(/^Vec</,"Stack<");
  const lines=["export class "+name+" {","    constructor("+fields.map(f=>"public "+f.name+": "+f.type).join(", ")+") {}"];
  for (const method of methods) {
    const {signature,receiver,result}=methodHead(method);
    const t=method.body;
    const prefix=method.head[0]==="pub"?"public ":"";
    const type=result==="(Token,Spacing)"?"Pair<Token, Spacing>":
      result==="Option<(Delimiter,DelimSpan)>"?"Option<{ delim: Delimiter, span: DelimSpan }>":result;
    const header="    "+prefix+signature+(type?": "+type:"")+" {";
    if(!receiver && t[0]==="Self" && t[1]==="::") {
      lines.push("    public static "+signature+" { return this."+expression(t.slice(2),"this")+" }");
    } else if (!receiver) {
      ensure(t[0]===name && t[1]==="{" && groupEnd(t,1)===t.length,t);
      const init=new Map(parts(t.slice(2,-1)).map(f=>[f[0],f.length===1?f[0]:expression(f.slice(2),"this")]));
      ensure(init.size===fields.length && fields.every(f=>init.has(f.name)),t);
      const args=fields.map(f=>init.get(f.name)).join(", ");
      lines.push("    public static "+signature+(result==="Self"?"":": "+result)+" {",
        "        return new "+name+"("+args+")","    }");
    } else if (t.join("")==="self.open.with_hi(self.close.hi())") {
      lines.push(header,"        let self = this;","        return Span.with_hi(self.open, self.close.hi);","    }");
    } else if(t[0]==="loop" || t[0]==="if") {
      const body=t[0]==="loop"?nextToken(t):enclosing(t);
      lines.push(header,"        let self = this;",body.replace(/^./gm,c=>"        "+c),"    }");
    } else if(stack && result && (t[2]!=="stack" || t.includes("unwrap"))) {
      const value=expression(t,"this").replace(".curr().unwrap()",".curr()!");
      lines.push(header,"        return "+value,"    }");
    } else {
      lines.push(header,"        let self = this;");
      const stmts=parts(t,";");
      for (const [index,part] of stmts.entries()) {
        const tail=index===stmts.length-1;
        lines.push("        "+(tail && result?"return ":"")+expression(part,"self")+(tail && t.at(-1)!==";"?"":";"));
      }
      lines.push("    }");
    }
  }
  return [...lines,"}"].join("\n");
}

function dataEnum(name:string,body:string[],methods:Method[]) {
  const members=tupleFields(body);
  ensure(members,body);
  const arities=new Set<number>();
  const lines=["export const "+name+" = {"];
  for (const [variant,fields] of members) {
    const factory=fields.length===2?"pair":fields.length===4?"quad":undefined;
    ensure(factory && !arities.has(fields.length) && fields.every(f=>f.length===1),body);
    arities.add(fields.length);
    lines.push("    "+variant+": "+factory+"<"+fields.map(f=>f[0]).join(", ")+">(),");
  }
  for (const method of methods) {
    const {signature,result,receiver}=methodHead(method);
    ensure(result===name && !receiver,method.head);
    lines.push("    "+signature+" { return "+expression(method.body,"this")+" },");
  }
  return [...lines,"}","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
}

function sharedVector(name:string,field:string,methods:Method[]) {
  const lines=["export class "+name+" {","    clone() { return this }","    constructor(readonly _0: "+field+") {}"];
  for (const method of methods) {
    const {signature,result,receiver}=methodHead(method);
    const t=method.body;
    let value:string;
    if (t[0]==="if") {
      const open=top(t,"{"),end=groupEnd(t,open);
      ensure(t[end]==="else" && t[end+2]===name,t);
      value=expression(t.slice(1,open),"this")+" ? "+expression(t.slice(open+1,end-1),"this")+
        " : new "+expression(t.slice(end+2,-1),"this");
    } else value=expression(t,"this");
    const prefix=receiver?"public ":"public static ";
    lines.push("    "+prefix+signature+": "+result+" {","        return "+value,"    }");
  }
  return [...lines,"}"].join("\n");
}

export async function streamFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_ast/src/tokenstream.rs"),target=resolve(output,"rustc_ast/src/tokenstream.partial.ts");
  const index=moduleIndex(root,output);
  const t=rustTokens(input??await Bun.file(file).text());
  const token=index.resolvePath(file,["Token"]);
  ensure(token?.file && ["Delimiter","TokenKind"].every(id=>index.resolvePath(file,[id])?.file===token.file),["Token"]);
  const compat=modulePath(target,resolve(import.meta.dir,"stream"));
  return {target,...renderStream(t,compat)};
}

export function renderStream(t:string[],compat:string) {
  const source=["use std::sync::{Arc,LazyLock};use rustc_span::{DUMMY_SP,Span};use std::mem;use crate::token::{self,Delimiter,Token,TokenKind};"];
  const out=[
    'import { Arc, Stack, std, LazyLock, DUMMY_SP, Span, Pair, Quad, Some, None, Option, usize, debug_assert, assert_ne, Variant, Vec, pair, quad, token, Delimiter, Token, TokenKind } from "'+compat+'";',
  ];
  function select(name:string,methods:string[],keyword="struct") {
    const def=item(t,keyword,name);
    source.push(def.tokens.join(" "));
    return {body:def.body,methods:selectImpl(name,methods)};
  }
  function selectImpl(name:string,methods:string[]) {
    const impls=groups(t,"impl",name);
    const selected=methods.map(method=>{
      const found=impls.flatMap(impl=>groups(impl.body,"fn",method));
      ensure(found.length===1,[name,method]);
      return found[0];
    });
    source.push("impl "+name+" { "+selected.map(m=>m.tokens.join(" ")).join(" ")+" }");
    return selected;
  }
  const tree=select("TokenTree",["token_alone","token_joint","token_joint_hidden"],"enum");
  out.push(dataEnum("TokenTree",tree.body,tree.methods));
  const spacing=item(t,"enum","Spacing");
  source.push(spacing.tokens.join(" "));
  out.push(unitEnum("Spacing",parts(spacing.body).map(p=>{
    ensure(p.length===1,p);
    return {name:p[0],docs:[]};
  })));

  const start=t.findIndex((s,i)=>s==="static" && t[i+1]==="EMPTY_TOKEN_STREAM");
  ensure(start>=0,["EMPTY_TOKEN_STREAM"]);
  const init=t.slice(start,top(t,";",start)+1);
  ensure(init.slice(7,14).join("")==="=LazyLock::new(||TokenStream",init);
  source.push(init.join(" "));
  out.push("const "+init.slice(1,7).join("")+" = LazyLock.new(() => new "+expression(init.slice(13,-1),"this"));
  const at=t.findIndex((s,i)=>s==="TokenStream" && t[i-1]==="struct");
  const tuple=t.slice(at-2,top(t,";",at)+1);
  ensure(tuple.slice(0,4).join("")==="pubstructTokenStream(" && tuple.at(-2)===")",tuple);
  source.push(tuple.join(" "));
  const methods=selectImpl("TokenStream",["new","is_empty","len","get","iter","token_alone"]);
  const iter=methods.find(m=>m.head.includes("iter"))!;
  ensure(iter.head.join("")==="pubfniter(&self)->TokenStreamIter<'_>"&&iter.body.join("")==="TokenStreamIter::new(self)",iter.tokens);
  const defaults=groups(t,"impl","Default").filter(d=>d.head.join("")==="implDefaultforTokenStream");
  ensure(defaults.length===1,["Default"]);
  source.push(defaults[0].tokens.join(" "));
  methods.push(item(defaults[0].body,"fn","default"));
  out.push(sharedVector("TokenStream",tuple.slice(4,-2).join(""),methods).replace("TokenStreamIter<'_>","TokenStreamIter"));

  const it=t.findIndex((s,i)=>s==="TokenStreamIter"&&t[i-1]==="struct");
  const tupleIter=t.slice(it-2,top(t,";",it)+1),inherent=item(t,"impl","TokenStreamIter");
  const iterImpl=groups(t,"impl","Iterator").filter(x=>x.head.includes("TokenStreamIter"));
  ensure(tupleIter.join("")==="pubstructTokenStreamIter<'t>(std::slice::Iter<'t,TokenTree>);"&&iterImpl.length===1,tupleIter);
  ensure(inherent.head.join("")==="impl<'t>TokenStreamIter<'t>"&&
    iterImpl[0].head.join("")==="impl<'t>IteratorforTokenStreamIter<'t>"&&
    iterImpl[0].body.slice(0,8).join("")==="typeItem=&'tTokenTree;",iterImpl[0].head);
  source.push(tupleIter.join(" "),inherent.tokens.join(" "),iterImpl[0].tokens.join(" "));
  const lines=["export class TokenStreamIter implements std.Iterator<TokenTree> {","    constructor(readonly _0: std.slice.Iter<TokenTree>) {}"];
  for(const [impl,signatures] of [
    [inherent,["fnnew(stream:&'tTokenStream)->Self","pubfnpeek(&self)->Option<&'tTokenTree>"]],
    [iterImpl[0],["fnnext(&mutself)->Option<&'tTokenTree>","fnsize_hint(&self)->(usize,Option<usize>)"]]
  ] as const){
    let at=impl===inherent?0:8;
    for(const sig of signatures){
      const method=item(impl.body,"fn",sig.match(/fn(\w+)\(/)![1]);
      ensure(method.head.join("")===sig&&impl.body.slice(at,at+method.tokens.length).join("")===method.tokens.join(""),method.tokens);
      const {signature,receiver,result}=methodHead(method);
      const arg=method.body.join("");
      const construct=!receiver&&arg==="TokenStreamIter(stream.0.as_slice().iter())";
      ensure(construct||receiver&&arg==="self.0."+(method.head.includes("peek")?"as_slice().first()":signature),method.body);
      const type=result.replace("Self","TokenStreamIter").replace("'t","").replace("(","[").replace(")","]");
      const prefix=construct?"static ":method.head[0]==="pub"?"public ":"";
      const header=signature.replace("&'t","").replace("next()","next(this: TokenStreamIter)");
      lines.push("    "+prefix+header+(construct?"":": "+type)+" { return "+
        (construct?"new ":"")+expression(method.body,"this")+" }");
      at+=method.tokens.length;
    }
    ensure(at===impl.body.length,impl.body.slice(at));
  }
  out.push([...lines,"}"].join("\n"));

  for (const [name,methods] of [
    ["TokenTreeCursor",["new","curr","next","look_ahead","bump","bump_to_end"]],
    ["DelimSpan",["from_single","from_pair","dummy","entire"]],
    ["DelimSpacing",["new"]],
  ] as const) {
    const selected=select(name,[...methods]);
    out.push(record(name,selected.body,selected.methods));
  }
  const cursor=select("TokenCursor",["new","next_and_bump","look_ahead","look_ahead_past_close_delim",
    "clone_enclosing_delim","bump_to_end","depth","parent_delim_and_span","inlined_next_and_bump"]);
  out.push(record("TokenCursor",cursor.body,cursor.methods,true));
  const ts=out.join("\n\n")+"\n";
  const report=checkSimilarity("rustc_ast/src/tokenstream.rs 片段",source.join("\n"),ts);
  return {report,ts:"// Partial translation by rc2ts. Token streams and tree cursor.\n"+ts};
}
if (import.meta.main) {
  const {target,report,ts}=await streamFragment();
  console.log(report);
  await Bun.write(target,ts);
}
