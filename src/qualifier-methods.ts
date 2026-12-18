import {item,parts,top} from "./fragment";
import {groupEnd,tsName} from "./rust";

type Tokens=string[];
function check(ok:unknown,b:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的函式修飾語 "+b.slice(0,32).join(" "));
}

function expression(t:Tokens):string {
  const raw=t.join("");
  if(raw==="None")return "null";
  if(raw==="self.token_uninterpolated_span().at_least_rust_2024()")
    return "Span.at_least_rust_2024(self.token_uninterpolated_span())";
  if(raw==="(self.check_const_closure()==is_closure)")return "self.check_const_closure() === is_closure";
  if(raw==="!self.look_ahead(1,|t|*t==token::OpenBrace)")return "!self.look_ahead(1, looks(K.OpenBrace))";
  if(t[0]==="Some" && t[2]==="(" && t.at(-2)===")") {
    const [kind,span]=parts(t.slice(3,-2));
    return "CoroutineMarker.new("+expression(kind)+", "+expression(span)+")";
  }
  if(raw==="span.to(gen_span)")return "Span.to(span, gen_span)";
  if(t[0]==="exp" && t[1]==="!")return "exp."+t[3];
  const open=top(t,"(");
  if(open<t.length && groupEnd(t,open)===t.length)
    return expression(t.slice(0,open))+"("+parts(t.slice(open+1,-1)).map(expression).join(", ")+")";
  check(/^[\w.:]+$/.test(raw),t);
  return tsName(raw.replaceAll("::","."));
}

function branch(b:Tokens):string[] {
  if(!b.length)return ["return unexpected_any();"];
  if(b[0]==="let") {
    const end=top(b,";");
    check(b[2]==="=",b);
    return ["let "+b[1]+" = "+expression(b.slice(3,end))+";",...branch(b.slice(end+1))];
  }
  if(b[0]!=="if")return ["return "+expression(b)+";"];
  const open=top(b,"{"),end=groupEnd(b,open);
  check(b[end]==="else",b);
  const cond=parts(b.slice(1,open),"&&").map(expression).join(" && ");
  const other=b[end+1]==="{"?b.slice(end+2,-1):b.slice(end+1);
  return ["if ("+cond+") {",...branch(b.slice(open+1,end-1)).map(l=>"    "+l),"}",...branch(other)];
}

export function qualifierMethods(impl:Tokens,source:string[]) {
  const lines:string[]=[];
  for(const name of ["check_keyword_case","eat_keyword_case","token_uninterpolated_span","prev_token_uninterpolated_span","check_const_closure",
    "parse_constness","parse_constness_","parse_coroutine_marker","parse_safety","parse_extern"]) {
    const {head,body}=item(impl,"fn",name);
    const open=top(head,"("),end=groupEnd(head,open);
    const args=parts(head.slice(open+1,end-1));
    check(["&self","&mutself"].includes(args.shift()?.join("")??""),head);
    const input=args.map(p=>tsName(p[0])+": "+p.slice(2).join("").replace(/^bool$/,"boolean"));
    const ty=head.slice(end+1).join("").replace(/^bool$/,"boolean");
    let b=body.slice(),code:string[]|undefined;
    if(name==="eat_keyword_case" || name==="check_keyword_case") {
      const first=top(b,"{"),after=groupEnd(b,first),second=top(b,"{",after);
      check(b.slice(after,second).join("")==="elseifcase==Case::Insensitive&&letSome(ident)=self.token.non_raw_ident()&&ident.as_str().eq_ignore_ascii_case(exp.kw.as_str())" &&
        b.slice(-4).join("")==="else{false}",b);
      code=["if ("+expression(b.slice(1,first))+") return true;",
        "if ($case === Case.Insensitive) {","    let ident = self.token.non_raw_ident();",
        "    if (ident && eq_ignore_ascii_case(ident.name, exp.kw)) {"];
      if(name==="eat_keyword_case") {
        const start=top(b,"self",second+1);
        check(b.slice(start,start+7).join("")==="self.dcx().emit_err",b.slice(start));
        b.splice(second+1,start-second-1);
        code.push("        self.psess.bad_case(self.token.span, exp.kw);","        self.bump();");
      }
      code.push("        return true;","    }","}","return false;");
    } else if(name.endsWith("uninterpolated_span")) {
      // No interpolated tokens in the unexpanded file.
      const start=b.lastIndexOf("_");
      check(start>0 && b[start+1]==="=>",b);
      code=branch(b.slice(start+2,-2));
      b=[...b.slice(0,top(b,"{")+1),...b.slice(start)];
    } else if(name==="check_const_closure") {
      const match=/^self\.is_keyword_ahead\(0,&\[kw::(\w+)\]\)&&self\.look_ahead\(1,\|t\|matcht\.uninterpolate\(\)\.kind\{token::Ident\((kw::\w+(?:\|kw::\w+)*),IdentKind::Normal\|IdentKind::ForcedKeyword,\)\|(token::\w+(?:\|token::\w+)*)=>true,_=>false,\}\)$/.exec(b.join(""));
      check(match,b);
      const kinds=match[3].split("|").map(k=>k.replace("token::","K."));
      const keywords=match[2].split("|").map(k=>k.replace("kw::","exp.")+".kw");
      code=["return self.token.is_keyword(exp."+match[1]+".kw) &&",
        "    self.look_ahead(1, looks("+[...kinds,...keywords].join(", ")+"));"];
    } else if(name==="parse_constness_") {
      const or=b.indexOf("||");
      check(or>=0 && b.slice(or,or+6).join("")==="||t.is_metavar_block()",b);
      b.splice(or,6);
    } else if(name==="parse_coroutine_marker") {
      const map=top(b,"map")-1;
      check(b.slice(map).join("")===".map(|(kind,span)|CoroutineMarker::new(kind,span))",b);
      code=branch(b.slice(0,map));
    } else if(name==="parse_extern") {
      const start=top(b,"{");
      b.splice(start+1,groupEnd(b,start)-start-2);
    }
    source.push(head.join(" ")+" { "+b.join(" ")+" }");
    lines.push("", "    "+(head[0]==="pub"?"public ":"")+name+"("+input.join(", ")+"): "+ty+" {",
      "        let self = this;",...(code??branch(b)).map(l=>"        "+l),"    }");
  }
  return lines;
}
