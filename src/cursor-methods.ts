import { item, matchArms, parts, top } from "./fragment";
import { groupEnd, identifierToken, tsName } from "./rust";

type Context = {
  ast:string;
  astTypes:string;
  lexer:string;
  compat:string;
  variant:(path:string[])=>string;
};
type Bindings = Record<string,string>;

function requireShape(condition:unknown,t:string[]):asserts condition {
  if (!condition) throw new SyntaxError("不支援的片段 "+t.slice(0,18).join(" "));
}

function id(s:string) {
  requireShape(identifierToken(s) && tsName(s)===s,[s]);
  return s;
}

function inner(t:string[],i:number) {
  return t.slice(i+1,groupEnd(t,i)-1);
}

function rustType(tokens:string[]):string {
  const value=tokens.join("").replace(/^&/,"");
  if (tokens[0]==="&" && tokens[1]==="'") return rustType(tokens.slice(3));
  if (tokens[1]==="<" && tokens[2]==="'" && tokens[4]===">") return rustType(tokens.slice(0,1));
  if (value==="Cursor") return "rustc_lexer.Cursor";
  if (value==="TokenKind") return "TokenKindValue";
  if (value==="!") return "never";
  if (value==="token::LitKind") return "LitKindValue";
  if (value==="rustc_lexer::LiteralKind") return "rustc_lexer.LiteralKindValue";
  if (value==="(Token,bool)") return "{ tok: Token, space: boolean }";
  if (value==="(token::LitKind,Symbol)") return "{ kind: LitKindValue, symbol: Symbol }";
  if (value==="Option<Span>" || value==="Option<DocStyle>") return value;
  return id(value);
}

function fields(t:string[]) {
  return parts(t).map(field=>{
    if (field[0]==="mut") field=field.slice(1);
    requireShape(field[1]===":",field);
    return id(field[0])+": "+rustType(field.slice(2));
  });
}

function signature(head:string[]) {
  const start=head.indexOf("fn"),name=id(head[start+1]),open=start+2,end=groupEnd(head,open);
  const params=inner(head,open);
  if (params[0]==="&") {
    const stop=top(params,",");
    requireShape(/^&(?:mut)?self$/.test(params.slice(0,stop).join("")),params);
    params.splice(0,stop+1);
  }
  requireShape(head[end]==="->",head);
  return name+"("+fields(params).join(", ")+"): "+rustType(head.slice(end+1));
}

function indent(lines:string[]) {
  return lines.map(s=>s?"    "+s:s);
}

export function renderCursor(tokens:string[],ctx:Context) {
  const name=id(tokens[1]),record=item(tokens,"struct",name),impl=item(tokens,"impl",name);
  function variant(path:string[]) {
    const owner=ctx.variant(path.filter(t=>t!=="::"));
    return (owner==="TokenKind"?"token":id(owner))+"."+id(path.at(-1)!);
  }

  // Expressions used in a projected impl. Descend into each argument so
  // bindings shadowed by a match pattern don't affect field or method names.
  function expr(t:string[],bindings:Bindings={}):string {
    requireShape(t.length,t);
    if (t[0]==="&") return expr(t.slice(1),bindings);
    if (t[0]==="(" && t.slice(groupEnd(t,0)).join("")===".to_usize()") return expr(inner(t,0),bindings);
    if (t[0]==="(" && groupEnd(t,0)===t.length) return expr(inner(t,0),bindings);
    for (const op of ["+","-","<"]) {
      const i=top(t,op);
      if (i<t.length) return expr(t.slice(0,i),bindings)+" "+op+" "+expr(t.slice(i+1),bindings);
    }
    if (t[0]==="if") {
      const at=top(t,"{"),end=groupEnd(t,at);
      if (at===2 && t[end]==="else" && groupEnd(t,end+1)===t.length)
        return expr([t[1]],bindings)+" ? "+expr(inner(t,at),bindings)+" : "+expr(inner(t,end+1),bindings);
      requireShape(t.slice(1,5).join("")==="!matches!(" && t[end]==="else",t);
      const [subject,pattern]=parts(inner(t,4));
      const x=expr(subject,bindings);
      requireShape(pattern.slice(3).join("")==="(_)",pattern);
      return 'typeof '+x+' === "number" || '+x+'.tag !== '+variant(pattern.slice(0,3))+
        " ? "+expr(inner(t,at),bindings)+" : "+expr(inner(t,end+1),bindings);
    }
    if (t[0]==="token" && t[1]==="::" && t[3]==="{") {
      const entries=parts(inner(t,3)).map(([key,...rest])=>{
        requireShape(!rest.length,t);
        const value=expr([key],bindings);
        return key===value?key:key+": "+value;
      });
      return "{ "+entries.join(", ")+" }";
    }
    let i=1;
    const isVariant=t[0]==="token" && t[1]==="::";
    let result=isVariant ? variant(t.slice(0,3)) :
      Object.hasOwn(bindings,t[0]) ? bindings[t[0]] : t[0];
    if (isVariant) i=3;
    while (i<t.length) {
      if (t[i]==="(") {
        const args=parts(inner(t,i)).map(a=>expr(a,bindings));
        if (isVariant && i===3) {
          requireShape(args.length>0 && args.length<=3,t);
          result=args.length===3 ? "new Triple("+[result,...args].join(", ")+")" :
            args.length===2 ? "new TokenPair("+[result,...args].join(", ")+")" :
            "{ tag: "+result+", value: "+args[0]+" }";
        } else result+="("+args.join(", ")+")";
        i=groupEnd(t,i);
      } else if (t[i]==="[") {
        const range=parts(inner(t,i),"..");
        requireShape(range.length && range.length<=2 && inner(t,i).includes(".."),t);
        const bounds=range.map(a=>expr(a,bindings));
        result=result==="self.src" ? "self.bytes.slice("+bounds.join(", ")+")" :
          "utf8("+[result,...bounds].join(", ")+")";
        i=groupEnd(t,i);
      } else {
        requireShape(t[i]==="." || t[i]==="::",t);
        const field=t[i+1];
        i+=2;
        if (field==="unwrap_or_else" && t[i+1]==="||") {
          result+=" ?? "+expr(inner(t,i).slice(1),bindings);
          i=groupEnd(t,i);
        } else if (field==="to_usize" && t[i]==="(" && t[i+1]===")") {
          i+=2;
        } else result+="."+(field==="insert"?"set":field);
      }
    }
    return result;
  }

  function statement(t:string[],bindings:Bindings={}) {
    if (t[0]==="let") {
      const eq=top(t,"="),mutable=t[1]==="mut";
      requireShape(eq===(mutable?3:2),t);
      return (mutable?"let ":"const ")+id(t[eq-1])+" = "+expr(t.slice(eq+1),bindings)+";";
    }
    if (t[0]==="continue") return "continue;";
    const eq=top(t,"=");
    if (eq<t.length) return expr(t.slice(0,eq),bindings)+" = "+expr(t.slice(eq+1),bindings)+";";
    return expr(t,bindings)+";";
  }

  function payload(pattern:string[],value:string[]) {
    const statements=parts(inner(value,0),";");
    requireShape(statements.length===4,value);
    const [offset,call,optional,tail]=statements;
    const [kind,start]=parts(inner(pattern,5)).map(a=>id(a[0]));
    requireShape(offset[1]===start && call[1]==="(" && optional[3]==="if",value);
    const [local,symbol]=parts(inner(call,1)).map(a=>id(a[0]));
    const out=id(optional[1]),at=top(optional,"{"),end=groupEnd(optional,at);
    requireShape(optional.slice(end).join("")==="else{None}",optional);
    const [binding,some]=parts(inner(optional,at),";");
    requireShape(some[0]==="Some",some);
    return [
      'if (!(t instanceof '+expr(pattern.slice(0,5)).replace(/(\w+)\.(\w+)$/,"$$$1_$2")+')) throw Error("token");',
      statement(offset,{[start]:"t."+start}),
      "const { "+local+": lit, "+symbol+" } = "+expr(call.slice(top(call,"=")+1),{[kind]:"t."+kind})+";",
      "let "+out+" = null;",
      "if ("+expr(optional.slice(4,at))+") {",
      ...indent([statement(binding),out+" = "+expr(inner(some,1))+";"]),
      "}",
      "kind = "+expr(tail,{[local]:"lit"})+";",
    ];
  }

  function commentArm({pattern,value}:{pattern:string[];value:string[]}) {
    const block=pattern[4]==="BlockComment";
    requireShape(pattern.slice(5).join("")===(block?"{doc_style,terminated}":"{doc_style}"),pattern);
    const result:string[]=[];
    let body=inner(value,0);
    if(block){
      requireShape(body.slice(0,4).join("")==="if!terminated{",body);
      result.push("const terminated = t.terminated;",
        "if (!terminated) "+statement(inner(body,3).slice(0,-1)));
      body=body.slice(groupEnd(body,3));
    }
    const [narrow,...fields]=parts(body,";"),tail=fields.pop()!;
    requireShape(narrow.slice(0,9).join("")==="letSome(doc_style)=doc_styleelse{" &&
      tail[2]==="cook_doc_comment",body);
    result.push("if (doc_style === null) {",
      ...indent(parts(inner(narrow,8),";").map(s=>statement(s))),"}",
      ...fields.map(s=>statement(s)),"kind = "+expr(tail)+";");
    return result;
  }

  function cookDoc(body:string[]) {
    const guard=top(body,"{"),after=groupEnd(body,guard);
    const cr=body.slice(0,guard).join("").match(/^ifcontent\.contains\(('\\r')\)$/);
    const check=inner(body,guard).join("");
    requireShape(cr && check.includes("content.char_indices()") && check.includes("CrDocComment{span,block}") &&
      check.includes("matches!(comment_kind,CommentKind::Block)"),body);
    const [style,tail]=parts(body.slice(after),";");
    requireShape(style.slice(0,6).join("")==="letattr_style=matchdoc_style{",style);
    const arms=matchArms(inner(style,5));
    requireShape(arms.length===2 && arms.map(a=>a.pattern.join("")).join()==="DocStyle::Outer,DocStyle::Inner",style);
    return [
      "if (content.includes("+cr[1]+")) {",
      "    let idx = Buffer.byteLength(content.slice(0,content.indexOf("+cr[1]+")));",
      "    let span = self.mk_sp(content_start + BytePos(idx), content_start + BytePos(idx+1));",
      "    let block = comment_kind === CommentKind.Block;",
      "    self.dcx().emit_err(diagnostics.CrDocComment(span,block));",
      "}",
      "let attr_style = doc_style === "+expr(arms[0].pattern)+" ? "+expr(arms[0].value)+" : "+expr(arms[1].value)+";",
      "return "+expr(tail)+";",
    ];
  }

  function unterminated(body:string[]) {
    const [message,last,error,code,fatal]=parts(body,";");
    const arms=matchArms(inner(message,top(message,"{")));
    requireShape(message.slice(0,5).join("")==="letmsg=matchdoc_style" &&
      arms.map(a=>a.pattern.join("")).join()==="Some(_),None" &&
      error.join("")==="letmuterr=self.dcx().struct_span_fatal(self.mk_sp(start,last_bpos),msg)" &&
      /^err\.code\(E\d+\)$/.test(code.join("")) && fatal.join("")==="err.emit_fatal()",body);
    return [
      "let msg = doc_style !== null ? "+expr(arms[0].value)+" : "+expr(arms[1].value)+";",
      statement(last),
      statement(error),
      'err.code("'+code[4]+'");',
      "return "+expr(fatal)+";",
    ];
  }

  function dispatch(body:string[]) {
    const loop=top(body,"loop"),block=inner(body,loop+1);
    const statements=parts(block,";");
    requireShape(statements.length===6,block);
    const [read,start,advance,choose,span,ret]=statements;
    requireShape(choose.slice(0,6).join(" ")==="let kind = match "+read[1]+" ." && ret[0]==="return",block);
    const arms=matchArms(inner(choose,top(choose,"{")));
    const [line,blockComment,skip,plain,data,...remaining]=arms;
    requireShape(line.pattern[4]==="LineComment" && blockComment.pattern[4]==="BlockComment" &&
      skip.pattern.at(-1)==="Whitespace" && skip.value.includes("continue") &&
      plain.pattern.at(-1)==="Ident" && data.pattern[5]==="{" &&
      remaining.some(a=>a.pattern.at(-1)==="Eof"),choose);
    const pairs=remaining.map(({pattern,value})=>{
      requireShape(pattern.length===5 && value.length===3 && value[0]==="token",pattern);
      return expr(pattern)+", "+expr(value)+",";
    });
    const [tok,space]=parts(inner(ret,1));
    const raw=id(read[1])+"0";
    const lines=[
      "const "+raw+" = "+expr(read.slice(3))+";",
      "const t = "+raw+"."+id(choose[6])+";",
      statement(start),statement(advance,{[read[1]]:raw}),
      "if (t === "+expr(skip.pattern)+") {",
      ...indent(parts(inner(skip.value,0),";").map(p=>statement(p))),
      "}",
      "let kind: TokenKindValue;",
      "if (t === "+expr(plain.pattern)+") kind = "+expr(plain.value)+";",
      'else if (typeof t === "object" && "doc_style" in t) {',
      "    const doc_style = t.doc_style;",
      '    if (!("terminated" in t)) {',
      ...indent(indent(commentArm(line))),
      "    } else {",
      ...indent(indent(commentArm(blockComment))),
      "    }",
      "}",
      'else if (typeof t !== "number") {',
      ...indent(payload(data.pattern,data.value)),
      "} else {",
      "    kind = lookup(t, [",
      ...indent(indent(pairs)),
      "    ]);",
      "}",
      statement(span),
      "return { tok: "+expr(tok)+", space: "+expr(space)+" };",
    ];
    return [statement(body.slice(0,loop-1)),"for (;;) {",...indent(lines),"}"];
  }

  // Integer tokens contain only ASCII digits and underscores before the
  // suffix. Each char_indices() offset in that part is also a byte offset.
  function numeric({pattern,value}:ReturnType<typeof matchArms>[number]) {
    const b=inner(value,0),integer=pattern[4]==="Int";
    const empty=id(pattern[8]),flag=integer?"empty_int":"empty_exponent";
    requireShape(pattern.slice(5).join("")==="{base,"+flag+"}" && b.slice(0,5).join("")==="letmutkind=token",pattern);
    const start=top(b,"if"),open=top(b,"{",start),end=groupEnd(b,open);
    const diagnostic=integer?"NoDigitsLiteral":"EmptyExponentFloat";
    requireShape(b[start+1]===empty && inner(b,open).join("")==="letspan=self.mk_sp(start,"+
      (integer?"end":"self.pos")+");self.dcx().emit_err(crate::diagnostics::"+diagnostic+"{span});",b);
    const lines=['if ("'+empty+'" in literal && literal.tag === '+expr(pattern.slice(0,5))+") {",
      "    let { base, "+empty+" } = literal;",
      "    let kind = "+expr(b.slice(4,start-1))+";",
      "    if ("+empty+") {","        let span = "+expr(b.slice(open+4,top(b,";",open+1)))+";",
      "        self.dcx().emit_err(diagnostics."+diagnostic+"(span));","    }"];
    const last=b.lastIndexOf("symbol_from_to")-5;
    requireShape(b.slice(last).join("")==="(kind,self.symbol_from_to(start,end))",b);
    if(integer){
      const condition=b.slice(end,top(b,"{",end)).join("").match(/^elseifmatches!\(base,Base::(\w+)\|Base::(\w+)\)$/);
      const check=b.slice(top(b,"{",end)+1,last-1);
      requireShape(condition && check.join("")==="letbase=baseasu32;lets=self.str_from_to(start+BytePos(2),end);"+
        "for(idx,c)ins.char_indices(){letspan=self.mk_sp(start+BytePos::from_usize(2+idx),start+BytePos::from_usize(2+idx+c.len_utf8()),);"+
        "ifc!='_'&&c.to_digit(base).is_none(){self.dcx().emit_err(crate::diagnostics::InvalidDigitLiteral{span,base});}}",check);
      lines.push("    else if (base === Base."+condition[1]+" || base === Base."+condition[2]+") {",
        "        let s = "+expr(check.slice(top(check,"=",top(check,";"))+1,top(check,";",top(check,";")+1)))+";",
        "        for (let idx = 0; idx < s.length; idx++) {",
        "            let c = s[idx];",
        "            let span = self.mk_sp(start + BytePos(2 + idx), start + BytePos(2 + idx + c.length));",
        "            if (c !== '_' && Number(c) >= base) {",
        "                self.dcx().emit_err(diagnostics.InvalidDigitLiteral(span, base));",
        "            }","        }","    }");
    }else{
      const at=top(b,"{",end),cases=matchArms(inner(b,at));
      requireShape(b.slice(end,at).join("")==="letbase=matchbase" && cases.pop()?.tokens.join("")==="_=>None," &&
        b.slice(groupEnd(b,at),last).join("")===";ifletSome(base)=base{letspan=self.mk_sp(start,end);self.dcx().emit_err(crate::diagnostics::FloatLiteralUnsupportedBase{span,base});}",b);
      const choices=cases.map(arm=>{
        requireShape(arm.value[0]==="Some",arm.tokens);
        return "base === "+expr(arm.pattern)+" ? "+expr(inner(arm.value,1))+" : ";
      });
      lines.push("    let name = "+choices.join("")+"null;","    if (name !== null) {",
        "        let span = self.mk_sp(start, end);","        self.dcx().emit_err(diagnostics.FloatLiteralUnsupportedBase(span, name));","    }");
    }
    return [...lines,"    return { kind, symbol: "+expr(b.slice(last+3,-1))+" };","}"];
  }

  function method(name:string,body:string[]) {
    if (name==="cook_doc_comment") return cookDoc(body);
    if (name==="report_unterminated_block_comment") return unterminated(body);
    if (top(body,"loop")<body.length) return dispatch(body);
    if (body[0]==="match") {
      const arms=matchArms(inner(body,top(body,"{")));
      requireShape(arms.map(a=>a.pattern[4]).join()==="Str,Int,Float",body);
      const {pattern,value}=arms[0],block=inner(value,0);
      const flag=id(pattern[6]),subject=id(body[1]);
      const message=block.find(t=>t.startsWith('"'));
      requireShape(block.slice(0,4).join("")==="if!"+flag+"{" && message,block);
      return [
        'if ("'+flag+'" in '+subject+' && '+subject+'.tag === '+expr(pattern.slice(0,5))+') {',
        "    if (!"+subject+"."+flag+") throw Error("+message+");",
        "    return "+expr(block.slice(groupEnd(block,3)))+";","}",
        'const literal = '+subject+';', ...arms.slice(1).flatMap(numeric),
        'throw Error("literal");',
      ];
    }
    const list=parts(body,";"),tail=list.pop()!;
    const lines=list.filter(t=>t[0]!=="debug" || t[1]!=="!").map(t=>statement(t));
    if (tail[0]==="(" && top(inner(tail,0),",")<inner(tail,0).length) {
      const [kind,symbol]=parts(inner(tail,0));
      lines.push("return { "+expr(kind)+", symbol: "+expr(symbol)+" };");
    } else lines.push("return "+expr(tail)+";");
    return lines;
  }

  const lines=[
    'import { AttrStyle } from "'+ctx.astTypes+'";',
    'import { TokenKind as token, CommentKind, IdentKind, Token, LitKind, type TokenKindValue, type LitKindValue } from "'+ctx.ast+'";',
    'import * as rustc_lexer from "'+ctx.lexer+'";',
    'import { Base, DocStyle } from "'+ctx.lexer+'";',
    'import { lookup, BytePos, Span, Symbol, Mode, utf8, Utf8, diagnostics, TokenPair, Triple, type DiagCtxtHandle, type ParseSess, type str, type usize, type u32, type Option } from "'+ctx.compat+'";',
    "","export class "+name+" {",
    "    private bytes: Utf8;",
    "    constructor("+fields(record.body).map(f=>f==="src: str"?"public readonly "+f:"public "+f).join(", ")+") {",
    "        this.bytes = new Utf8(src);",
    "    }",
  ];
  const methods=impl.body;
  for (let i=0;i<methods.length;) {
    requireShape(methods[i]==="fn",methods.slice(i));
    const start=top(methods,"{",i);
    lines.push("","    "+signature(methods.slice(i,start))+" {","        const self = this;",
      ...indent(indent(method(methods[i+1],inner(methods,start)))),"    }");
    i=groupEnd(methods,start);
  }
  const fn=item(tokens,"fn","nfc_normalize");
  const arms=matchArms(inner(fn.body,top(fn.body,"{",top(fn.body,"match"))));
  const [normalize,result]=parts(inner(arms[1].value,0),";");
  requireShape(normalize.slice(5).join("")==="string.chars().nfc().collect()" && arms[0].pattern.at(-1)==="Yes",normalize);
  const local=id(normalize[1]);
  lines.push("}","","export function "+signature(fn.head)+" {",
    '    const '+local+' = String(string.normalize("NFC"));',
    "    return "+local+" === string ? "+expr(arms[0].value)+" : "+expr(result)+";","}","");
  return lines.join("\n");
}
