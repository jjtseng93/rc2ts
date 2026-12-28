import {groups,item,matchArms,parts,top} from "./fragment";

function check(ok:unknown,t:string[]):asserts ok {
  if(!ok) throw SyntaxError("不支援的識別字規則 "+t.join(" "));
}

export function identifierMethods(t:string[]) {
  const impls=groups(t,"impl","Token");
  const source=["impl Token {"],lines:string[]=[];
  for(const name of ["dummy","from_ast_ident","ident","lifetime","is_ident","is_lifetime","is_ident_named","non_raw_ident","is_keyword","is_forced_keyword",
    "is_path_segment_keyword","is_special_ident","is_used_keyword","is_unused_keyword","is_reserved_ident",
    "is_qpath_start","is_path_start","is_non_reserved_ident","non_reserved_ident"]) {
    const methods=impls.flatMap(impl=>groups(impl.body,"fn",name));
    check(methods.length===1,[name]);
    const {head,body,tokens}=methods[0];
    if(name==="is_path_start") {
      const conditions=parts(body,"||");
      check(conditions[2].join("")==="matches!(self.is_metavar_seq(),Some(MetaVarKind::Path))",body);
      conditions.splice(2,1);
      const projected=conditions.map(c=>c.join(" ")).join(" || ");
      source.push(head.join(" ")+" { "+projected+" }");
      const tests=conditions.map(c=>{
        const value=c.join("");
        if(c[0]==="self" && c[2]==="kind" && c[3]==="==") return "this.kind === K."+c[4];
        check(/^self\.\w+\(\)$/.test(value),c);
        return value.replace("self.","this.");
      });
      lines.push("public "+name+"(): bool {","    return "+tests.join(" || ")+";","}");
      continue;
    }
    source.push(tokens.join(" "));
    const open=top(body,"{");
    const code=body.join("");
    if(name==="from_ast_ident"){
      check(head.join("")==="pubfnfrom_ast_ident(ident:sp::Ident)->Self"&&
        code==="letkind=ifident.is_raw_guess(){IdentKind::Raw}else{IdentKind::Normal};Token::new(Ident(ident.name,kind),ident.span)",body);
      lines.push("public static from_ast_ident(ident: Ident): Token {",
        "    let kind = ident.is_raw_guess() ? IdentKind.Raw : IdentKind.Normal;",
        "    return Token.new(new TokenPair(TokenKind.Ident, ident.name, kind), ident.span);","}");
      continue;
    }
    if(head.includes("const")) {
      check(/^Token::new\(TokenKind::\w+,DUMMY_SP\)$/.test(code),body);
      lines.push("public static "+name+"() { return "+code.replaceAll("::",".").replace(",",", ")+" }");
      continue;
    }
    const ret=head.slice(head.indexOf("->")+1).join("").replace("sp::","")
      .replace("(Ident,IdentKind)","{id: Ident, kind: IdentKind}");
    const input=head.includes("Symbol")?head[head.indexOf("Symbol")-2]+": Symbol":"";
    lines.push("public "+name+"("+input+"): "+ret+" {");
    if(body[0]==="matches") {
      const [key,options]=parts(body.slice(3,-1));
      check(key.join("")==="self.kind",body);
      lines.push("    return "+parts(options,"|").map(p=>"this.kind === K."+p[0]).join(" || ")+";");
    } else if(body.includes("filter")) {
      const test=/^self\.ident\(\)\.filter\(\|&\(id,kind\)\|!(\w+)\(id,kind\)\)\.map\(\|\(id,_\)\|id\)$/.exec(code);
      check(test,body);
      lines.push("    let id = this.ident();","    return id && !"+test[1]+"(id.id, id.kind) ? Some(id.id) : None;");
    } else if(body[0]==="match") {
      const arms=matchArms(body.slice(open+1,-1));
      check(arms.pop()?.tokens.join("")==="_=>None,",body);
      const subject=body.slice(1,open).join("").replace("self.","this.");
      if(subject==="this.kind") {
        check(arms.length===2,body);
        const [a,b]=arms;
        check(a.pattern.slice(1).join("")==="(name,kind)" && b.pattern.slice(1).join("")==="(ident,kind)" &&
          a.value.join("")==="Some((sp::Ident::new(name,self.span),kind))" && b.value.join("")==="Some((ident,kind))",body);
        lines.push("    return "+(name==="ident"?"id":"lt")+"("+subject+",",
          "        K."+a.pattern[0]+", (name, kind) => Some({ id: Ident.new(name, this.span), kind }),",
          "        K."+b.pattern[0]+", (ident, kind) => Some({ id: ident, kind }), None);");
      } else {
        const [a]=arms;
        check(arms.length===1 && subject==="this.ident()" && a.value.join("")==="Some(id)" &&
          a.pattern.slice(0,5).join("")==="Some((id,",body);
        const kinds=parts(a.pattern.slice(5,-2),"|").map(p=>"pair.kind === "+p.join("").replace("::","."));
        lines.push("    let pair = "+subject+";","    return pair && ("+kinds.join(" || ")+") ? Some(pair.id) : None;");
      }
    } else if(code.includes(".is_some_and(sp::Ident::")) {
      const call=/^(self\.\w+\(\))\.is_some_and\(sp::Ident::(\w+)\)$/.exec(code);
      check(call,body);
      lines.push("    return is_some_and("+call[1].replace("self.","this.")+", Ident."+call[2]+");");
    } else if(code.endsWith(".is_some()")) {
      lines.push("    return is_some("+code.slice(0,-10).replace("self.","this.")+");");
    } else {
      const i=body.indexOf("is_some_and");
      check(i>0 && body[i-1]==="." && body[i+2]==="|",body);
      const j=body.indexOf("|",i+3);
      const args=body.slice(i+3,j).join("").replace("(id,kind)","({ id, kind })").replace("(ident,_)","({ id: ident })");
      const pred=body.slice(j+1,-1).join("").replaceAll("::",".").replaceAll("=="," === ").replaceAll("&&"," && ");
      const predicate=args.startsWith("({")?"test":"is_some_and";
      lines.push("    return "+predicate+"("+body.slice(0,i-1).join("").replace("self.","this.")+", "+args+" => "+pred+");");
    }
    lines.push("}");
  }
  const reserved=item(t,"fn","ident_of_kind_is_reserved");
  check(reserved.body.slice(0,3).join("")==="matchkind{",reserved.body);
  const arms=matchArms(reserved.body.slice(3,-1));
  const cases=arms.map(({pattern,value})=>{
    check(pattern[0]==="IdentKind" && pattern[1]==="::" && pattern.length===3,pattern);
    check(["true","false","id.is_reserved()"].includes(value.join("")),value);
    return "        case "+pattern.join("").replace("::",".")+": return "+value.join("")+";";
  });
  source.push("}",reserved.tokens.join(" "));
  const fn=["export function "+reserved.head[2]+"(id: Ident, kind: IdentKind): bool {",
    "    switch (kind) {",...cases,"    }","}"].join("\n");
  return {source:source.join("\n"),ts:lines.map(l=>"    "+l).join("\n"),fn};
}
