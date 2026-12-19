import {qualifierMethods} from "./qualifier-methods";
import {lookPredicate} from "./lookahead";
import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function sequenceTypes(t:Tokens,source:string[]) {
  const sep=item(t,"struct","SeqSep"),impl=item(t,"impl","SeqSep");
  const fields=parts(sep.body);
  check(fields.map(f=>f[0]).join()==="sep,trailing_sep_allowed",sep.body);
  source.push(sep.tokens.join(" "),impl.head.join(" ")+" {");
  const lines=["type PResult<T> = T;","type FnMut<P,T> = (p:P) => T;","type ThinVec<T> = T[];","enum Recovered { No }","export class SeqSep {",
    "    constructor("+fields.map(p=>"public "+parameter(p)).join(", ")+") {}"];
  for(const name of ["trailing_allowed","none"]) {
    const fn=item(impl.body,"fn",name),open=top(fn.head,"(");
    const params=parts(fn.head.slice(open+1,groupEnd(fn.head,open)-1));
    const init=parts(fn.body.slice(2,-1));
    check(fn.body[0]==="SeqSep" && init.length===fields.length &&
      init.every((p,i)=>p[0]===fields[i][0] && p[1]===":"),fn.body);
    source.push(fn.tokens.join(" "));
    const args=init.map(p=>expr(p.slice(2)).replace(/^Some\((\w+)\)$/,"$1"));
    lines.push("    static "+name+"("+params.map(parameter).join(", ")+"): SeqSep {",
      "        return new SeqSep("+args.join(", ")+");","    }");
  }
  source.push("}");
  return [...lines,"}",""];
}

function sequenceMethods(impl:Tokens,source:string[]) {
  const lines:string[]=[];
  for(const name of ["expect","expect_one_of","expect_any_with_type","parse_seq_to_before_tokens",
    "parse_seq_to_before_end","parse_seq_to_end","parse_unspanned_seq","parse_delim_comma_seq","parse_paren_comma_seq"]) {
    const {head,body}=item(impl,"fn",name);
    const open=top(head,"("),end=groupEnd(head,open);
    const params=head.slice(open+1,end-1),callback=top(params,"f");
    const args=parts(params.slice(0,params[callback-1]==="mut"?callback-1:callback));
    check(args.shift()?.join("")==="&mutself",params);
    const input=args.map(p=>parameter(p).replace(/: \[(\w+)\]$/,": $1[]"));
    if(callback<params.length) {
      check(params.slice(callback).join("")==="f:implFnMut(&mutParser<'a>)->PResult<'a,T>,",params);
      input.push("f: FnMut<this, PResult<T>>");
    }
    const result=type(head.slice(end+1)).replace("PResult<'a,", "PResult<").replace("(","[").replace(")","]");
    const b=body.slice();
    if(name==="expect_one_of") {
      // Omit diagnostics and recovery after both token sets failed.
      const second=top(b,"{",top(b,"else")+1);
      check(b[groupEnd(b,second)]==="else",b);
      b.length=groupEnd(b,second);
    }
    if(name==="parse_seq_to_before_tokens") {
      const start=b.indexOf("match"),block=top(b,"{",start),success=block+8;
      check(b.slice(start,success+1).join("")==="matchself.expect(exp){Ok(Recovered::No)=>{",b.slice(start));
      b.splice(groupEnd(b,success),groupEnd(b,block)-groupEnd(b,success)-1);
    }
    if(name==="parse_seq_to_end") {
      const start=top(b,"{");
      check(b[start+1]==="self" && b[start+3]==="dcx",b);
      b.splice(start+1,groupEnd(b,start)-start-2);
    }
    source.push(head.join(" ")+" { "+b.join(" ")+" }");
    const split=top(b,"else");
    const code=name==="expect_one_of"?[...statements(b.slice(0,split),true),...statements(b.slice(split+1),true)]:statements(b,true);
    if(name==="parse_seq_to_end")code.splice(code.length-2,0,"    unexpected_any();");
    if(name==="expect_one_of")code.push("return unexpected_any();");
    lines.push("", "    "+(head[0]==="pub"?"public ":"")+name+(callback<params.length?"<T>":"")+
      "("+input.join(", ")+"): "+result+" {","        let self = this;",
      ...code.map(line=>"        "+line),"    }");
  }
  return lines;
}
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的 Parser 語法 "+t.slice(0,30).join(" "));
}

function type(t:Tokens) {
  return t.join("").replace(/&(?:'static|'a)?/g,"").replace(/^bool$/,"boolean")
    .replace(/^\((\w+),(\w+)\)$/,"Pair<$1, $2>");
}

function expr(t:Tokens):string {
  check(t.length,t);
  const raw=t.join("");
  if(raw==="Err(self.unexpected_err(&exp.tok))")return "unexpected_any()";
  if(raw==="self.token==exp.tok")return "self.check_noexpect(exp.tok)";
  if(raw==="self.psess.source_map().start_point(self.token.span)")return "Span.start_point(self.token.span)";
  if(raw==="self.token.span.with_lo(first_span.hi())")return "Span.with_lo(self.token.span, first_span.hi)";
  if(raw==="self.bump_with((Token::new(second,second_span),self.token_spacing))")
    return "self.bump_with(new Pair(Token.new(second, second_span), self.token_spacing))";
  // Box<T> is T in the TS ABI. Avoid sending the delimiter through the
  // shared Box.new call, which also receives statement and type records.
  if(t.slice(0,6).join("")==="Ok(Box::new(" && groupEnd(t,5)===t.length-1)
    return "Ok("+expr(t.slice(6,-2))+")";
  if(raw==="Ok(Recovered::No)")return "Recovered.No";
  if(raw==="self.token.span.shrink_to_lo()")return "Span.shrink_to_lo(self.token.span)";
  if(t.slice(0,4).join("")==="Ok(Visibility{" && t.slice(-2).join("")==="})")
    return "{ "+parts(t.slice(4,-2)).map(p=>p[0]+": "+expr(p.slice(2))).join(", ")+" }";
  if(raw==="ThinVec::new()")return "new Array<T>()";
  if(raw==="self.current_closure.take()")return "self.current_closure = null";
  if(raw==="matches!(recovered,Recovered::No)")return "recovered === Recovered.No";
  if(raw==="letSome(exp)=sep.sep")return "sep.sep !== null";
  if(raw==="(val,trailing,recovered)")return "[val, trailing, recovered]";
  if(raw==="Ok((v,trailing,recovered))")return "[v, trailing, recovered]";
  if(raw==="Ok((val,trailing))")return "[val, trailing]";
  if(raw==="slice::from_ref(&exp)")return "[exp]";
  if(raw==="[]" || raw==="[close]")return raw;
  if(t[0]==="SeqSep" && t[1]==="::" && t[3]==="(")
    return "SeqSep."+t[2]+"("+expr(t.slice(4,-1))+")";
  if(t[0]==="self" && t[1]==="." && /^(expect_|parse_)/.test(t[2]) && t[3]==="(" && groupEnd(t,3)===t.length)
    return "self."+t[2]+"("+parts(t.slice(4,-1)).map(expr).join(", ")+")";
  if(t[1]==="." && t[2]==="iter" && t[6]==="any" && groupEnd(t,7)===t.length) {
    const args=t.slice(9,-1),bar=args.indexOf("|");
    check(t[8]==="|" && bar>0,t);
    const test=args.slice(bar+1);
    return t[0]+".some("+args[bar-1]+" => "+(test.join("")==="exp.tok==self.token.kind"?
      "self.check_noexpect(exp.tok)":expr(test))+")";
  }
  const predicate=lookPredicate(t);
  if(predicate) return predicate;
  if(t.length===1 && raw.startsWith('"')) return raw;
  if(t.at(-1)==="?") return expr(t.slice(0,-1));
  if(raw==="Err(err)") return "Err(err.error)";
  if(raw==="self.expected_ident_found_err()") return "self.psess.expected_ident_found_err(self.token.span)";
  if(raw.startsWith("self.expected_ident_found("))
    return "self.psess.expected_ident_found(self.token.span, "+expr(t.slice(4,-1))+")";
  if(raw.startsWith("token::ident_of_kind_is_reserved(")) return expr(t.slice(2));
  for(const op of ["||","&&","!="]) {
    const index=top(t,op);
    if(index<t.length) return expr(t.slice(0,index))+(op==="!="?" !== ":" "+op+" ")+expr(t.slice(index+1));
  }
  if(t[1]==="(" && t[2]==="&" && groupEnd(t,1)===t.length) return t[0]+"("+parts(t.slice(3,-1)).map(expr).join(", ")+")";
  if(t[0]==="&") return expr(t.slice(1));
  if(t[0]==="|" && t[2]==="|") return t[1]+" => "+expr(t.slice(3));
  if(raw.endsWith(".clone()")) return "clone("+expr(t.slice(0,-4))+")";
  if(t[0]==="token" && t[1]==="::") return "K."+t[2];
  if(t[0]==="exp" && t[1]==="!") return "exp."+t[3];
  if(raw.endsWith(".0")) return expr(t.slice(0,-2))+".first";
  if(raw.startsWith("lettoken::")) {
    const match=/^lettoken::OpenInvisible\(origin\)\|token::CloseInvisible\(origin\)=(\w+\.kind)$/.exec(raw);
    check(match,t);
    return "invisible("+match[1]+")";
  }
  if(raw==="origin.skip()") return "skip(delim)";
  const lt=top(t,"<");
  if(lt<t.length) return expr(t.slice(0,lt))+" < "+expr(t.slice(lt+1));
  if(t[0]==="self" && t[1]==="." && t[3]==="(" && groupEnd(t,3)===t.length &&
    ["look_ahead","check_path_sep_and_look_ahead","check","eat_keyword","break_and_eat"].includes(t[2]))
    return "self."+t[2]+"("+parts(t.slice(4,-1)).map(expr).join(", ")+")";
  if(raw==="Vec::new()") return "Vec.new<TokenTree>()";
  if(raw==="self.token.kind.is_close_delim_or_eof()")
    return "(close_delim(self.token.kind) !== null || self.token.kind === K.Eof)";
  if(raw==="debug_assert_matches!(tree,TokenTree::Delimited(..))") return "debug_assert(tree instanceof Quad)";
  if(raw.startsWith("debug_assert_eq!(")) {
    const args=parts(t.slice(3,-1));
    check(args.length===2,t);
    return "debug_assert("+args.map(expr).join(" === ")+")";
  }
  if(t[0]==="let" && t[2]==="::" && t[4]==="=")
    return expr(t.slice(5))+" === "+expr(t.slice(1,4));
  if(t[0]==="!" && t[1]!=="matches") return "!"+expr(t.slice(1));
  if((t[0]==="assert" || t[0]==="debug_assert") && t[3]!=="matches" && !raw.includes("matches!"))
    return t[0]+"("+parts(t.slice(3,-1)).map(expr).join(", ")+")";
  const delim=/^([.\w]+)\.(open_delim|close_delim)\(\)\.is_some\(\)$/.exec(raw);
  if(delim) return delim[2]+"("+delim[1]+") !== null";
  const minus=top(t,"-");
  if(minus<t.length) return expr(t.slice(0,minus))+" - "+expr(t.slice(minus+1));
  if(t[0]==="debug_assert") {
    const m=/^debug_assert!\(!matches!\((\w+)\.0.kind,token::(\w+)\(origin\)\|token::(\w+)\(origin\)iforigin.skip\(\)\)\)$/.exec(t.join(""));
    check(m,t);
    check(m[2]==="OpenInvisible" && m[3]==="CloseInvisible",t);
    return "if (!("+m[1]+" instanceof Pair) || !("+m[1]+'.first instanceof Token)) throw Error("token");\n'+
      "let kind = "+m[1]+".first.kind;\nlet delim = open_delim(kind) ?? close_delim(kind);\n"+
      "debug_assert(delim === null || !skip(delim))";
  }
  if(t[0]==="matches") {
    check(t.slice(0,3).join("")==="matches!(" && t.at(-1)===")",t);
    const [value,patterns]=parts(t.slice(3,-1));
    return parts(patterns,"|").map(p=>expr(value)+" === "+expr(p)).join(" || ");
  }
  const eq=top(t,"==");
  if(eq<t.length && t.slice(0,eq).join("")==="self.token")
    return "token_eq(self.token.kind, "+expr(t.slice(eq+1))+")";
  if(eq<t.length) return expr(t.slice(0,eq))+" === "+expr(t.slice(eq+1));
  check(t.every(v=>/^(?:\w+|::|[.*!(),])$/.test(v)),t);
  const value=t.join("").replace(/^\*/,"").replaceAll("::",".").replaceAll(",",", ").replaceAll(".0.",".first.");
  if(value==="None") return "null";
  if(value.endsWith(".is_dummy()")) return "Span.is_dummy("+value.slice(0,-11)+")";
  return value;
}

function statements(t:Tokens,tail:boolean,tuple=new Map<string,string>()):string[] {
  const lines:string[]=[];
  for(let i=0;i<t.length;) {
    if(t[i]==="match") {
      const block=top(t,"{",i),end=groupEnd(t,block);
      check(t.slice(block+1,block+9).join("")==="Ok(Recovered::No)=>{" && groupEnd(t,block+8)===end-1,t);
      lines.push(expr(t.slice(i+1,block))+";",...statements(t.slice(block+9,end-2),false));
      i=end;
      continue;
    }
    if(t[i]==="if" || t[i]==="loop" || t[i]==="while") {
      const start=top(t,"{",i),end=groupEnd(t,start);
      const other=t[end]==="else",after=other?groupEnd(t,end+1):end;
      const returns=tail && after===t.length;
      let cond=t[i]==="loop"?"":expr(t.slice(i+1,start));
      if(cond.startsWith("invisible(")) {
        const kind=cond.slice(10,cond.indexOf(")"));
        lines.push("let delim = open_delim("+kind+") ?? close_delim("+kind+");");
        cond=cond.replace("invisible("+kind+")","delim !== null");
      }
      lines.push(t[i]==="loop"?"for (;;) {":t[i]+" ("+cond+") {",
        ...(cond==="sep.sep !== null"?["    let exp = sep.sep;"]:[]),
        ...statements(t.slice(start+1,end-1),returns,tuple).map(l=>"    "+l));
      if(other) lines.push("} else {",...statements(t.slice(end+2,after-1),returns,tuple).map(l=>"    "+l));
      lines.push("}");
      i=after;
      continue;
    }
    const end=top(t,";",i),s=t.slice(i,end);
    i=end+1;
    const at=top(s,"=");
    if(at<s.length) {
      const letBinding=s[0]==="let",add=s[at-1]==="+";
      const lhs=s[1]==="(" && letBinding && s[at+2]==="." && s[at+3]==="ident_or_err"?
        "{ id: "+s[2]+", "+s[4]+" }":expr(s.slice(letBinding?(s[1]==="mut"?2:1):0,at-(add?1:0)));
      const rhs=expr(s.slice(at+1));
      if(rhs==="Trailing.No") { lines.push("let "+lhs+": Trailing = "+rhs+";"); continue; }
      if(rhs.includes(".with_ctxt(")) {
        const dest=lhs.slice(0,-5);
        check(lhs.endsWith(".span") && rhs.endsWith(".with_ctxt("+lhs+".ctxt())"),s);
        // Rust took a token by value. Don't change a token in the shared tree.
        lines.push(dest.replace(".first","")+" = new Pair(Token.new("+dest+".kind, "+
          rhs.split(".")[0]+"), "+dest.replace(".first","")+".second);");
      } else if(tuple.get(rhs)==="Token") {
        lines.push(lhs+" = Token.new("+rhs+".kind, "+rhs+".span);");
      } else if(tuple.get(rhs)==="Spacing") {
        lines.push(lhs+" = Number("+rhs+");");
      } else lines.push((letBinding?"let ":"")+lhs+(add?" += ":" = ")+rhs+";");
      if(rhs.endsWith(".next_and_bump().first"))
        lines.push('if (!('+lhs+' instanceof Token)) throw Error("token");');
      if(rhs.endsWith(".inlined_next_and_bump()"))
        lines.push('if (!('+lhs+'.first instanceof Token)) throw Error("token");');
    } else if(s[0]==="return") lines.push("return "+expr(s.slice(1))+";");
    else lines.push(...((tail && end===t.length?"return ":"")+expr(s)+";").split("\n"));
  }
  return lines;
}

function parameter(p:Tokens) {
  const colon=top(p,":");
  check(colon<p.length,p);
  let binding=p[0];
  if(binding==="(") {
    const names=parts(p.slice(1,colon-1));
    check(names.length===2 && names.every(a=>a.length===1),p);
    binding="{ first: "+names[0][0]+", second: "+names[1][0]+" }";
  } else check(colon===1,p);
  const ty=type(p.slice(colon+1));
  const callback=/^implFn(?:Once)?\((\w+)\)->(\w+)$/.exec(ty);
  return binding+": "+(callback?"(token: "+callback[1]+") => "+type([callback[2]]):ty);
}

// Lower a lazy bool::then closure without allocating a callback. The failed
// destructuring branch is unreachable once the opening token was checked.
function thenBlock(t:Tokens) {
  const end=top(t,";"),guard=t[1];
  check(t[0]==="let" && t[2]==="=" && t.slice(end+1,end+7).join("")===guard+".then(||{" && t.slice(-2).join("")==="})",t);
  const conditions=parts(t.slice(3,end),"||").map(c=>{
    const call=/^(\w+)\.(\w+)\(exp!\((\w+)\)\)$/.exec(c.join(""));
    check(call,c);
    return call[1]+"."+call[2]+"(exp."+call[3]+")";
  });
  const block=t.slice(end+7,-2),otherwise=top(block,"else"),semi=top(block,";");
  check(block.slice(0,5).join("")==="letTokenTree::Delimited(" && block.slice(otherwise,semi).join("")==="else{unreachable!()}",block);
  const close=groupEnd(block,4),names=parts(block.slice(5,close-1)).map(n=>n.join(""));
  check(names.length===4 && names[1]==="_" && block[close]==="=",block);
  const init=block.slice(semi+1);
  check(init[1]==="{" && init.slice(2,-1).join("")===[names[0],names[2],names[3]].join(","),init);
  return ["let "+guard+" = "+conditions.join(" || ")+";",
    "if (!"+guard+") return null;",
    "let { "+["dspan","delim","tokens"].map((field,i)=>{
      const name=names[[0,2,3][i]];
      return name===field?field:field+": "+name;
    }).join(", ")+" } = Delimited("+
      expr(block.slice(close+1,otherwise))+");",
    "return new "+init[0]+"("+init.slice(2,-1).join("").replaceAll(",",", ")+");"];
}

function render(m:ReturnType<typeof item>,source:string[],required:Map<string,string>) {
  const {head,body}=m;
  const fn=head.indexOf("fn"),open=top(head,"(",fn+2),name=head.slice(fn+1,open).join(""),end=groupEnd(head,open);
  const params=parts(head.slice(open+1,end-1));
  const result=type(head.slice(end+1)).replace(/^PResult<'a,(.*)>$/,"$1")
    .replace("(Ident,IdentKind)","{ id: Ident, kind: IdentKind }");
  const code:string[]=[];
  let projection=body;
  if(name==="new") {
    const start=top(body,"{"),close=groupEnd(body,start);
    check(body[start-1]==="Parser" && body[start-2]==="=",body);
    const values=new Map<string,string>(),fields:Tokens=[];
    for(const f of parts(body.slice(start+1,close-1))) {
      if(f[0]==="capture_state") {
        check(f[2]==="CaptureState" && f[3]==="{",f);
        const active=parts(f.slice(4,-1)).find(p=>p[0]==="capturing");
        check(active,f);
        fields.push(...f.slice(0,4),...active,",","}",",");
        values.set(f[0],"{ capturing: "+expr(active.slice(2))+" }");
        continue;
      }
      fields.push(...f,",");
      if(f[0]==="..") continue;
      check(required.has(f[0]),f);
      values.set(f[0],expr(f.length===1?f:f.slice(2)));
    }
    check(values.size===required.size,body);
    projection=[...body.slice(0,start+1),...fields.slice(0,-1),...body.slice(close-1)];
    code.push("let "+body[start-3]+" = new this("+[...required.keys()].map(k=>values.get(k)).join(", ")+");",
      ...statements(body.slice(close+1),true));
  } else {
    check(["&self","&mutself"].includes(params.shift()!.join("")),head);
    code.push("let self = this;");
    const tuple=new Map<string,string>();
    for(const param of params) {
      if(param[0]!=="(") continue;
      const colon=top(param,":");
      const names=parts(param.slice(1,colon-1)),types=parts(param.slice(colon+2,-1));
      check(names.length===types.length,param);
      for(const [i,binding] of names.entries()) {
        tuple.set(binding[0],type(types[i]));
        if(type(types[i])==="Token") code.push('if (!('+binding[0]+' instanceof Token)) throw Error("token");');
      }
    }
    if(name==="parse_visibility") {
      // Unexpanded input, inherited visibility and plain pub. Do not swallow
      // pub(crate) or pub(in path) until restricted paths are translated.
      const start=groupEnd(body,top(body,"{")),first=top(body,"{",start);
      const restricted=top(body,"if",groupEnd(body,first)),open=top(body,"{",restricted);
      check(body.slice(start,first).join("")==="if!self.eat_keyword(exp!(Pub))" &&
        body.slice(restricted,open).join("")==="ifself.check(exp!(OpenParen))",body);
      projection=[...body.slice(start,open+1),...body.slice(groupEnd(body,open)-1)];
      code.push(...statements(body.slice(start,restricted),false),
        "if ("+expr(body.slice(restricted+1,open))+") return unexpected_any();",
        ...statements(body.slice(groupEnd(body,open)),true));
    } else if(name==="break_and_eat") {
      const start=top(body,"match"),open=top(body,"{",start);
      const [yes,no]=matchArms(body.slice(open+1,-1));
      check(body.slice(start+1,open).join("")==="self.token.kind.break_two_token_op(1)" &&
        yes.pattern.join("")==="Some((first,second))iffirst==exp.tok" && no.pattern.join("")==="_",body);
      code.push(...statements(body.slice(0,start),false),
        "let pair = break_two_token_op(self.token.kind, 1);",
        "if (pair !== null && pair[0] === exp.tok) {","    let [first, second] = pair;",
        ...statements(yes.value.slice(1,-1),true).map(line=>"    "+line),"}",
        ...statements(no.value.slice(1,-1),true));
    } else if(name==="eat_lt") {
      const debug=body.indexOf("debug");
      check(debug>0 && body[debug+1]==="!",body);
      projection=[...body.slice(0,debug),...body.slice(top(body,";",debug)+1)];
      code.push(...statements(projection,true));
    } else if(name==="look_ahead<R>") {
      // Keep the general cursor-clone path for every nonzero distance.
      const first=groupEnd(body,top(body,"{"));
      const second=groupEnd(body,top(body,"{",first));
      check(body.slice(first,first+4).join("")==="ifdist==1" && body[second]==="let",body);
      projection=[...body.slice(0,first),...body.slice(second)];
      code.push(...statements(projection,true,tuple));
    } else if(body[0]==="match") {
      const start=top(body,"{"),arms=parts(body.slice(start+1,-1));
      check(arms.length===2 && arms[0].slice(0,5).join("")==="Some(ident)=>" &&
        arms[1].slice(0,2).join("")==="None=>",body);
      code.push("let ident = "+expr(body.slice(1,start))+";",
        "return ident !== null ? "+expr(arms[0].slice(5))+" : "+expr(arms[1].slice(2))+";");
    } else if(body.slice(0,3).join("")==="ifletSome") {
      const open=top(body,"{"),close=groupEnd(body,open);
      check(body[3]==="(" && body[5]===")" && body[6]==="=" &&
        body.slice(close).join("")==="else{self.unexpected_any()}",body);
      code.push("let "+body[4]+" = "+expr(body.slice(7,open))+";",
        "if ("+body[4]+" !== null) {","    return "+expr(body.slice(open+1,close-1))+";",
        '} else { return unexpected_any(); }');
    } else if(body.includes("then")) code.push(...thenBlock(body));
    else code.push(...statements(body,!!result,tuple));
  }
  source.push(head.join(" ")+" { "+projection.join(" ")+" }");
  const signature=(head[0]==="pub"?"public ":"")+(name==="new"?"static ":"")+name+
    (name==="new"?"<P extends Parser>(this: Ctor<typeof Parser, P>, ":"(")+params.map(parameter).join(", ")+")"+(result && result!=="Self"?": "+result:"");
  return ["    "+signature+" {",...code.map(l=>"        "+l),"    }"].join("\n");
}

export async function parserFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/parser/mod.rs"),target=resolve(output,"rustc_parse/src/parser/mod.partial.ts");
  const index=moduleIndex(root,output);
  function path(...names:string[]) {
    const def=index.resolvePath(file,[names[0]]);
    check(def?.file && names.every(n=>index.resolvePath(file,n.split("::"))?.file===def.file),names);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  check(path("Case")===modulePath(target,resolve(output,"rustc_ast/src/util/case.partial.ts")),["Case"]);
  const t=rustTokens(input??await Bun.file(file).text());
  const source=["use rustc_ast::{DelimArgs,Const,Safety,CoroutineMarker,CoroutineKind,Extern,Visibility,VisibilityKind};use rustc_ast::util::case::Case;use rustc_errors::PResult;use crate::exp;","use rustc_ast::token::{self,IdentKind,Token,TokenKind};use rustc_ast::tokenstream::{Spacing,TokenCursor,TokenStream,TokenTree};",
    "use rustc_session::parse::ParseSess;use rustc_span::{ErrorGuaranteed,Ident,Span,Symbol};use token_type::TokenTypeSet;pub use token_type::{ExpKeywordPair,ExpTokenPair,TokenType};"];
  const out=[
    'import { clone, looks } from "'+modulePath(target,resolve(import.meta.dir,"parse-cursor"))+'";',
    'import { DelimArgs, Const, Safety, CoroutineMarker, CoroutineKind, Extern, Visibility, VisibilityKind } from "'+path("DelimArgs","Const","Safety","CoroutineMarker","CoroutineKind","Extern","Visibility","VisibilityKind")+'";',
    'import { IdentKind, Token, TokenKind as K, break_two_token_op, ident_of_kind_is_reserved, open_delim, close_delim, skip, TokenKindValue as TokenKind } from "'+path("Token","TokenKind","IdentKind","token::ident_of_kind_is_reserved")+'";',
    'import { Spacing, TokenCursor, TokenStream, TokenTree } from "'+path("TokenCursor","TokenStream","Spacing","TokenTree")+'";',
    'import { exp, TokenTypeSet, ExpKeywordPair, ExpTokenPair, TokenType } from "'+path("TokenTypeSet","ExpKeywordPair","ExpTokenPair","TokenType")+'";',
    'import { Ident, Span, Symbol, ErrorGuaranteed, u16, u32, str, ParseSess, Ok, Case, token_eq, eq_ignore_ascii_case } from "'+modulePath(target,resolve(import.meta.dir,"parse-compat"))+'";',
    'import { Ctor, usize, Pair, Quad, Vec, Option, Err, debug_assert, assert, Box, Delimited, unexpected_any } from "'+modulePath(target,resolve(import.meta.dir,"stream"))+'";',"",
  ];
  const capturing=item(t,"enum","Capturing"),state=item(t,"struct","CaptureState");
  const active=parts(state.body).find(p=>p[0]==="capturing");
  check(active,state.body);
  source.push(capturing.tokens.join(" "),state.head.join(" ")+" { "+active.join(" ")+", }");
  out.push(unitEnum("Capturing",parts(capturing.body).map(p=>({name:p[0],docs:[]}))),
    "interface CaptureState { "+parameter(active)+", }","");
  for(const name of ["Recovery","ForceCollect","Trailing","AllowConstBlockItems","FollowedByType"]) {
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    out.push(unitEnum(name,parts(def.body).map(p=>{
      check(p.length===1,p);
      return {name:p[0],docs:[]};
    })),"");
  }
  out.push(...sequenceTypes(t,source));
  const def=item(t,"struct","Parser"),impl=item(t,"impl","Parser");
  const fields=new Set(["psess","token","token_spacing","prev_token","capture_cfg","capture_state","expected_token_types",
    "token_cursor","num_bump_calls","break_last_token","subparser_name","recovery","in_fn_body",
    "unmatched_angle_bracket_count","angle_bracket_nesting","parsing_generics","last_unexpected_token_span",
    "current_closure","fn_body_missing_semi_guar"]);
  const required=new Map<string,string>();
  const closure=item(t,"struct","ClosureSpans");
  source.push(closure.tokens.join(" "),def.head.join(" ")+" {");
  out.push("interface ClosureSpans {",...parts(closure.body).map(p=>"    "+parameter(p)+","),"}","","export class Parser {");
  for(const f of parts(def.body)) {
    const name=f[f.indexOf(":")-1];
    if(!fields.delete(name)) continue;
    source.push(f.join(" ")+",");
    const eq=top(f,"="),ty=type(f.slice(f.indexOf(":")+1,eq));
    if(eq===f.length) required.set(name,ty);
    else out.push("    "+(f[0]==="pub"?"public ":"")+name+": "+ty+" = "+expr(f.slice(eq+1))+";");
  }
  check(fields.size===0,[...fields]);
  out.push("    constructor("+Array.from(required,([field,ty])=>"public "+field+": "+ty).join(", ")+") {}");
  source.push("}",impl.head.join(" ")+" {");
  for(const name of ["new","may_recover","parse_ident","parse_ident_common","parse_visibility","ident_or_err","check","check_noexpect","eat_noexpect","eat","break_and_eat","eat_lt","check_keyword",
    "eat_keyword","eat_keyword_noexpect","eat_forced_keyword_noexpect","check_or_expected","check_ident","check_path",
    "bump_with","inlined_bump_with","bump","parse_delim_args","parse_delim_args_inner","parse_token_tree","clone_enclosing_delim","parse_tokens","look_ahead","check_path_sep_and_look_ahead","is_import_coupler","clear_expected_token_types","approx_token_stream_pos"]) {
    const start=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    if(impl.body.slice(start-4,start).join("")==="pub(crate)") source.push("pub(crate)");
    out.push("",render(item(impl.body,"fn",name),source,required));
  }
  out.push(...qualifierMethods(impl.body,source));
  out.push(...sequenceMethods(impl.body,source));
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity("rustc_parse/src/parser/mod.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  const {target,ts,report}=await parserFragment();
  console.log(report);
  await Bun.write(target,ts);
}
