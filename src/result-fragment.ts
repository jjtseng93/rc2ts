import {groups,item,parts,top} from "./fragment";
import {groupEnd} from "./rust";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的巨集回傳 "+t.slice(0,32).join(" "));
}

function atom(t:Tokens):string{
  const raw=t.join("");
  if(["guar","span","sp","None","self.span","self.guar","ast::DUMMY_NODE_ID","PatKind::Wild"].includes(raw))
    return raw.replaceAll("::",".").replace(/^self\./,"this.");
  if(["SmallVec::new()","ThinVec::new()","ast::AttrVec::new()"].includes(raw))return "[]";
  if(raw==="smallvec!["+t.slice(3,-1).join("")+"]")return "["+atom(t.slice(3,-1))+"]";
  if(raw.startsWith("ifletSome(guar)=guar{")){
    const open=top(t,"{"),end=groupEnd(t,open);
    check(t[end]==="else"&&t[end+1]==="{"&&groupEnd(t,end+1)===t.length,t);
    return "guar !== None ? "+atom(t.slice(open+1,end-1))+" : "+atom(t.slice(end+2,-1));
  }
  const open=Math.min(top(t,"("),top(t,"{"));
  const path=t.slice(0,open).join("");
  check(open<t.length&&groupEnd(t,open)===t.length,t);
  const args=parts(t.slice(open+1,-1));
  if(t[open]==="("){
    check(["Box::new","Some","DummyResult::raw_expr","ast::ExprKind::Err","ast::ExprKind::Tup",
      "ast::StmtKind::Expr","ast::TyKind::Tup"].includes(path),t);
    return path.replaceAll("::",".")+"("+args.map(atom).join(", ")+")";
  }
  const fields=args.map(p=>{
    if(p.length===1)return [p[0],atom(p)];
    check(p[1]===":",p);
    if(p.slice(2).join("")==="Default::default()"&&path==="ast::Crate"){
      const value=new Map([["attrs","[]"],["items","[]"],["is_placeholder","false"],
        ["spans","{ inner_span: DUMMY_SP, inject_use_span: DUMMY_SP }"]]).get(p[0]);
      check(value,p);
      return [p[0],value];
    }
    return [p[0],atom(p.slice(2))];
  });
  const members=fields.map(([name])=>name).join(",");
  if(path==="ast::Crate"){
    check(members==="attrs,items,spans,id,is_placeholder",t);
    return "new ast.Crate({ "+fields.map(([key,value])=>key+": "+value).join(", ")+" })";
  }
  check(new Map([["DummyResult","guar,span"],["ast::Expr","id,kind,span,attrs,tokens"],
    ["ast::Stmt","id,kind,span"],["ast::Pat","id,kind,span"],["ast::Ty","id,kind,span"]]).get(path)===members,t);
  return "new "+path.replaceAll("::",".")+"("+fields.map(p=>p[1]).join(", ")+")";
}

export function resultFragment(t:Tokens,source:string[],out:string[]){
  const result=item(t,"enum","ExpandResult");
  check(result.tokens.join("")==="pubenumExpandResult<T,U>{Ready(T),Retry(U),}",result.tokens);
  const alias=t.findIndex((v,i)=>v==="type"&&t[i+1]==="MacroExpanderResult");
  const ty=t.slice(alias-1,top(t,";",alias)+1);
  check(ty.join("")==="pubtypeMacroExpanderResult<'cx>=ExpandResult<Box<dynMacResult+'cx>,()>;",ty);
  source.push(result.tokens.join(" "),ty.join(" "));
  out.push("export type ExpandResult<T, U> = { Ready: T } | { Retry: U };",
    "export const ExpandResult = {","    Ready<T>(Ready: T) { return { Ready } },",
    "    Retry<U>(Retry: U) { return { Retry } },","};",
    "export type MacroExpanderResult<$cx = unknown> = ExpandResult<Box<MacResult>, void>;","");
  const def=item(t,"struct","DummyResult"),impl=item(t,"impl","DummyResult");
  const trait=groups(t,"impl","MacResult").find(m=>m.head.join("")==="implMacResultforDummyResult");
  check(def.body.join("")==="guar:Option<ErrorGuaranteed>,span:Span,"&&trait,def.body);
  source.push(def.tokens.join(" "),impl.tokens.join(" "),trait.tokens.join(" "));
  out.push("export class DummyResult extends MacResult {",
    "    private constructor(readonly guar: Option<ErrorGuaranteed>, readonly span: Span) { super(); }");
  for(const group of [impl,trait]){
    for(let i=0;i<group.body.length;){
      const factory=group===impl;
      const name=group.body[i+(factory?2:1)],method=item(group.body,"fn",name);
      const {head,body,tokens}=method;
      check(group.body.slice(i,i+tokens.length).join("")===tokens.join("")&&
        (factory?head[0]==="pub"&&["any","any_valid","raw_expr"].includes(name):name.startsWith("make_")),head);
      i+=tokens.length;
      const start=top(head,"("),end=groupEnd(head,start);
      const args=parts(head.slice(start+1,end-1)).map(p=>p.join("").replace(/^self:/,"this:").replace(":",": "));
      const ret=head.slice(end+1).join("").replaceAll("::",".").replace(";1]",", 1]").replace("Box<dynMacResult+'static>","Box<MacResult>");
      out.push("    "+(factory?"static ":"")+name+"("+args.join(", ")+"): "+ret+" {",
        "        return "+atom(body)+";","    }");
    }
  }
  out.push("}","");
}
