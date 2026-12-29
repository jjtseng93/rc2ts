import {bind,inside,read} from "./choice-head";
import {top} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";

export type Methods={arity:Map<string,number>;symbols:Set<string>;items:Set<string>};
export type Locals=Map<string,string>;
const calls=new Map<string,number>([
  ["Some",1],["Arc::clone",1],["rustc_span::Ident::new",2],["rustc_hir::ExprKind::If",3],["rustc_hir::ExprKind::Ret",1],
  ["self.arena.alloc",1],["self.arena.alloc_from_iter",1],["self.tcx.sess.contract_checks",0],
  ["self.lower_stmts",1],["self.lower_span",1],["self.pat_ident_binding_mode_mut",3],["self.stmt_let_pat",5],
  ["self.stmt_expr",2],["self.block_all",3],["self.block_expr",1],["self.mark_span_with_reason",3],
  ["self.lower_expr_mut",1],["self.expr_enum_variant_lang_item",3],["self.block_expr_block",1],["self.expr_ident",3],
  ["self.expr_unit",1],["self.expr_bool_literal",2],["self.expr",2],["self.expr_block",1],
  ["self.expr_call_lang_item_fn",3],["self.expr_call_lang_item_fn_mut",3],
]);

export function declare(names:Locals,name:string){
  const key=typeName(name);
  need(!["self","Some","None","sym","rustc_hir","rustc_span","rustc_ast","Arc","Ident","contract_ensures","crate","LangItem"].includes(key),"shadowed binding "+key);
  let local=names.has(name)?names.get(name)!+"_":key;
  const used=new Set([...names.keys(),...names.values()]);
  while(used.has(local))local+="_";
  names.set(name,local);
  return local;
}

// Compile borrowed arena records as references. The only copied HIR
// payloads in these expressions are immutable for the life of the arena.
function expression(row:Row,names:Locals,m:Methods):string{
  const text=row.join(""),emit=(arg:Row)=>expression(arg,names,m);
  if(row[0]==="&"||row[0]==="*")return emit(row.slice(1));
  if(text==="None")return text;
  if(text==="Default::default()")return "[]";
  if(row.length===1){
    const local=names.get(row[0]);
    need(local,"missing binding "+text);
    return local;
  }
  if(row[0]==="sym"||row[0]==="LangItem"){
    const key=typeName(read(row,row[0]+"::@key").key[0]);
    (row[0]==="sym"?m.symbols:m.items).add(key);
    return row[0]+"."+key;
  }
  if(["rustc_hir::BindingMode::NONE","rustc_hir::LocalSource::Contract","crate::ALLOW_CONTRACTS","rustc_span::DesugaringKind::Contract"].includes(text))
    return text.replaceAll("::",".");
  if(row.length===3&&row[1]==="."&&["span","declarations"].includes(row[2]))
    return emit([row[0]])+"."+row[2];
  if(row[0]==="match"){
    const b=read(row,"match @opt {Some(@a)=>@a.span,None=>@b.span,}");
    const opt=emit(b.opt);
    return opt+"!==None?"+opt+".span:"+emit(b.b)+".span";
  }
  if(row[0]==="arena_vec"){
    const fields=read(row,"arena_vec![self;@@@items]").items;
    return "self.arena.alloc_from_iter(["+parts(fields).map(emit).join(", ")+"])";
  }
  if(row[0]==="["&&text.endsWith(".into_iter()")){
    read(row.slice(-4),".into_iter()");
    return "["+parts(inside(row.slice(0,-4),"[")).map(emit).join(", ")+"]";
  }
  if(row[1]==="."&&row[2]==="into_iter"){
    const r=read(row,"@xs.into_iter().map(|@id|*@id).chain(@@@tail)");
    const option=bind(r.tail,"@v.into_iter()");
    if(!option)return "[..."+emit(r.xs)+", ..."+emit(r.tail)+"]";
    const opt=emit(option.v);
    return "[..."+emit(r.xs)+", ...("+opt+"===None?[]:["+opt+"])]";
  }
  if(row[1]==="."&&row[2]==="unwrap_or_else"){
    const b=read(row,"@opt.unwrap_or_else(||@@@body)");
    return emit(b.opt)+"??"+emit(b.body);
  }
  const at=row.indexOf("("),path=row.slice(0,at).join("");
  need(at>0,"expected lowering call "+text);
  const params=parts(inside(row.slice(at),"(")),arity=calls.get(path)??m.arity.get(path);
  need(arity===params.length,"unsupported call or arity "+path);
  const fn=path==="rustc_span::Ident::new"?"Ident.new":names.get(path)??path.replaceAll("::",".");
  return fn+"("+params.map(emit).join(", ")+")";
}

// The nested pair block produces a HIR id and statement from a binding
// pattern. Keep the paired return fields named, including in the outer slot.
function pattern(row:Row,rhs:Row,names:Locals,m:Methods):string{
  const {x,y}=read(row,"(@x,@y)");
  if(rhs[0]==="{"){
    const p=read(rhs,"{let (@pat,@id)=self.pat_ident_binding_mode_mut@@args;(@id,@@@stmt,)}");
    const pair=pattern(["(",p.pat[0],",",p.id[0],")"],["self",".","pat_ident_binding_mode_mut",...p.args],names,m);
    const code=expression(p.stmt,names,m),id=names.get(p.id[0])!;
    const first=x[0]===p.id[0]?"":"\nlet "+declare(names,x[0])+"="+id;
    return pair+first+"\nlet "+declare(names,y[0])+"="+code;
  }
  const result=expression(rhs,names,m);
  const [first,second]=rhs[2]==="lower_stmts"?["stmts","expr"]:["pat","id"];
  need(rhs[0]==="self"&&["lower_stmts","pat_ident_binding_mode_mut"].includes(rhs[2]),"tuple source");
  return "let {"+first+":"+declare(names,x[0])+", "+second+":"+declare(names,y[0])+"}="+result;
}

function cases(row:Row,names:Locals,m:Methods){
  const a=read(row,"match (&@c.requires,&@c.ensures)@@arms");
  const input=expression(a.c,names,m),arms=matchRows(["match",...a.arms],1);
  need(arms?.length===4,"pair match");
  const seen=new Set<string>();
  return arms.map(({pattern,expr},index)=>{
    const arm=new Map(names),bindings:Row=[],tests:Row=[];
    const tuple=parts(inside(pattern,"("));
    need(tuple.length===2,"option pair");
    for(const [i,arg] of tuple.entries()){
      const local=bind(arg,"Some(@id)"),field=input+"."+(i===0?"requires":"ensures");
      if(local)bindings.push("let "+declare(arm,local.id[0])+"="+field);
      else read(arg,"None");
      tests.push(field+(local?"!==":"===")+"None");
    }
    const test=tests.join("&&");
    need(!seen.has(test),"duplicate tuple arm");seen.add(test);
    const out=lowerCalls(expr,arm,m);
    return (index?"else ":"")+(index===3&&!bindings.length?"":"if("+test+")")+"{\n"+indent([...bindings,out].join("\n"))+"\n}";
  }).join("");
}

export function lowerCalls(row:Row,names:Locals,m:Methods):string{
  const lines:Row=[];
  let i=0;
  while(row[i]==="let"||row[i]==="self"&&row[i+2]==="contract_ensures"){
    const eq=top(row,"=",i),semi=top(row,";",eq),rhs=row.slice(eq+1,semi);
    need(semi<row.length,"let initializer");
    if(row[i]==="self"){
      read(row.slice(i,eq),"self.contract_ensures");
      const x=read(rhs,"Some((@span,@ident,@id))"),value=(key:string)=>expression(x[key],names,m);
      lines.push("self.contract_ensures=Some({span:"+value("span")+",ident:"+value("ident")+",id:"+value("id")+"})");
    }else if(row[i+1]==="("){
      lines.push(pattern(row.slice(i+1,eq),rhs,names,m));
    }else if(rhs[0]==="if"){
      const {span,ident,id,body,other}=read(rhs,"if let Some((@span,@ident,@id))=self.contract_ensures @@body else @@other");
      const arm=new Map(names),binding="let {span:"+declare(arm,span[0])+",ident:"+declare(arm,ident[0])+",id:"+declare(arm,id[0])+"}=self.contract_ensures";
      const main=inside(body),end=top(main,";");
      read(main.slice(0,3),"let @v =");
      const raw=expression(main.slice(3,end),arm,m),varName=declare(arm,main[1]);
      const found=expression(main.slice(end+1),arm,m),absent=expression(inside(other),names,m);
      const key=declare(names,read(row.slice(i+1,eq),"@key").key[0]);
      lines.push("let "+key+":Option<rustc_hir.Expr<hir>>\nif(self.contract_ensures!==None){\n"+
        indent(binding+"\nlet "+varName+"="+raw+"\n"+key+"="+found)+"\n}else{\n    "+key+"="+absent+"\n}");
    }else{
      const lhs=row.slice(i+1,eq),ty=lhs.slice(2).join("");
      need(lhs.length===1||lhs[1]===":"&&["rustc_span::Ident","rustc_hir::Expr<'_>"].includes(ty),"let type");
      const result=expression(rhs,names,m);
      lines.push("let "+declare(names,lhs[0])+(ty==="rustc_span::Ident"?":rustc_span.Ident":ty?":rustc_hir.Expr<hir>":"")+"="+result);
    }
    i=semi+1;
  }
  const tail=row.slice(i);
  if(tail[0]==="match"){
    lines.push(cases(tail,names,m));
  }else if(tail[0]==="if"){
    const x=read(tail,"if let Some(@e)=@tail@@yes else @@no"),arm=new Map(names);
    const expr=expression(x.tail,names,m),id=declare(arm,x.e[0]);
    lines.push("if("+expr+"!==None){\n"+indent("let "+id+"="+expr+"\n"+lowerCalls(inside(x.yes),arm,m))+
        "\n}else{\n"+indent(lowerCalls(inside(x.no),new Map(names),m))+"\n}");
  }else lines.push("return "+expression(tail,names,m));
  return lines.join("\n");
}
