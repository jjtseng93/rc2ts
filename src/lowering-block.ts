import {print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {blockInputs} from "./lowering-block-inputs";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";

// An expression without a semicolon is the block result only at the very
// end. Keep even the empty statements when deciding whether a tail exists.
function statementArms(group:Row,names:Captures){
  const arms=matchRows(["match",...group],1,true),seen=new Set<string>();
  need(arms&&arms.length===6,"complete statement dispatch");
  return arms.map(({pattern,expr})=>{
    const tag=pattern[2];
    need(pattern[0]==="StmtKind"&&pattern[1]==="::"&&!seen.has(tag),"statement pattern");
    seen.add(tag);
    const head="case StmtKind."+tag+": ";
    if(tag==="Empty"){
      need(pattern.length===3&&!expr.length,"empty statement");
      return head+"break";
    }
    if(tag==="MacCall"){
      read(pattern,"StmtKind::MacCall(..)");
      const error=stringToken(read(expr,"panic!(@@msg)").msg[0]);
      need(error!==undefined&&!/[{}]/.test(error),"literal panic");
      return head+"throw Error("+JSON.stringify(error)+")";
    }
    const a=read(pattern,"StmtKind::"+tag+"(@arg)",names);
    distinct([a.arg[0],"s","self","stmts","expr","tail","hir_id"]);
    let begin:string,source:string;
    const id="let hir_id=self.lower_node_id(s.id);";
    const alias="self.alias_attrs(hir_id,e.hir_id);";
    if(tag==="Let"){
      source=id+"let local=self.@local(@arg,&s);self.alias_attrs(hir_id,local.hir_id);";
      begin=`let hir_id=self.lower_node_id(s.id)
let local=self.@local(s.kind.local,s)
self.alias_attrs(hir_id,local.hir_id)`;
    }else if(tag==="Item"){
      source="let item_id=self.lower_item_ref(@arg);"+id;
      begin="let item_id=self.lower_item_ref(s.kind.it)\nlet hir_id=self.lower_node_id(s.id)";
    }else{
      need(tag==="Expr"||tag==="Semi","expression statement");
      source=id+alias;
      begin="let hir_id=self.lower_node_id(s.id)\nself.alias_attrs(hir_id,e.hir_id)";
    }
    const v=tag==="Let"?"local":tag==="Item"?"item_id":"e";
    source+="let kind=hir::StmtKind::@kind("+v+");let span=self.lower_span(s.span);stmts.push(hir::Stmt{hir_id,kind,span});";
    let out=begin+"\nlet kind=hir.StmtKind.@kind("+v+")\nlet span=self.lower_span(s.span)\nstmts.push(new hir.Stmt(hir_id,kind,span))";
    if(v==="e"){
      if(tag==="Expr"){
        source="if tail.is_empty(){expr=Some(e);}else{"+source+"}";
        out="if(i+1===ast_stmts.length){\n    expr=Some(e)\n}else{\n"+indent(out)+"\n}";
      }
      source="let e=self.lower_expr(@arg);"+source;
      out="let e=self.lower_expr(s.kind.expr)\n"+out;
    }
    const rendered=read(expr,source,a);
    need(v==="e"?["Expr","Semi"].includes(rendered.kind[0]):rendered.kind[0]===tag,"matching HIR payload");
    return head+"{\n"+indent(print(rendered,out)+"\nbreak")+"\n}";
  }).join("\n");
}

export function blockLowering(t:Row,get:()=>RecordIndex){
  if(!["StmtKind","BlockCheckMode","LocalKind","AstTarget","SmallVec","alloc_from_iter"].every(v=>t.includes(v)))return;
  const m=sections(t);
  read(m.imports,`use rustc_ast::{Block,BlockCheckMode,Local,LocalKind,Stmt,StmtKind};
    use rustc_attr_ir::target::AstTarget;use rustc_hir as hir;use rustc_span::sym;
    use smallvec::SmallVec;use crate::{ImplTraitContext,ImplTraitPosition,LoweringContext};`);
  need(m.items.length===1,"one lowering impl");
  const [item]=m.items;
  const a=read(item.body,`impl<'hir> LoweringContext<'_,'hir>{
    pub(super) fn @block(&mut self,b:&Block,targeted_by_break:bool,)->&'hir hir::Block<'hir>{
        let hir_id=self.lower_node_id(b.id);
        self.arena.alloc(self.@inner(hir_id,b,targeted_by_break))
    }
    pub(super) fn @inner(&mut self,hir_id:hir::HirId,b:&Block,targeted_by_break:bool,)->hir::Block<'hir>{
        let (stmts,expr)=self.@stmts(&b.stmts);
        let rules=self.@mode(&b.rules);
        hir::Block{hir_id,stmts,expr,rules,span:self.lower_span(b.span),targeted_by_break}
    }
    pub(super) fn @stmts(&mut self,mut ast_stmts:&[Stmt],)->(&'hir [hir::Stmt<'hir>],Option<&'hir hir::Expr<'hir>>){
        let mut stmts=SmallVec::<[hir::Stmt<'hir>;@@size]>::new();
        let mut expr=None;
        while let [s,tail @@at ..]=ast_stmts{
            match &s.kind @@arms
            ast_stmts=tail;
        }
        (self.arena.alloc_from_iter(stmts),expr)
    }
    fn @context(&self,position:ImplTraitPosition)->ImplTraitContext{
        if self.tcx.features().@gate(){
            ImplTraitContext::InBinding
        }else{
            ImplTraitContext::FeatureGated(position,sym::@symbol)
        }
    }
    fn @local(&mut self,l:&Local,s:&Stmt)->&'hir hir::LetStmt<'hir>{
        let super_=l.super_.map(|span|self.lower_span(span));
        let ty=l.ty.as_ref().map(|t|{
            self.lower_ty_alloc(t,self.@context(ImplTraitPosition::Variable))
        });
        let init=l.kind.init().map(|init|self.lower_expr(init));
        let hir_id=self.lower_node_id(l.id);
        let pat=self.lower_pat(&l.pat);
        let els=if let LocalKind::InitElse(_,els)=&l.kind{Some(self.@block(els,@@targeted))}else{None};
        let span=self.lower_span(l.span);
        let source=hir::LocalSource::Normal;
        self.lower_attrs(hir_id,&l.attrs,l.span,AstTarget::Statement(s));
        self.arena.alloc(hir::LetStmt{hir_id,super_,ty,pat,init,els,span,source})
    }
    fn @mode(&mut self,b:&BlockCheckMode)->hir::BlockCheckMode{
        match *b{
            BlockCheckMode::Default=>hir::BlockCheckMode::DefaultBlock,
            BlockCheckMode::Unsafe(u)=>{hir::BlockCheckMode::UnsafeBlock(self.lower_unsafe_source(u))}
        }
    }
  }`);
  need(a.at[0]==="@"&&/^\d+$/.test(a.size[0])&&["true","false"].includes(a.targeted[0]),"tail pattern, capacity and break target");
  distinct([a.block[0],a.inner[0],a.stmts[0],a.context[0],a.local[0],a.mode[0],"lower_node_id","lower_span",
    "lower_expr","alias_attrs","lower_item_ref","lower_ty_alloc","lower_pat","lower_attrs","lower_unsafe_source","tcx","arena","constructor"]);
  const arms=statementArms(a.arms,a);
  const ctx=get(),spec=blockInputs(ctx,a.gate[0],a.symbol[0]);
  const documents=new Map<string,string[]>();
  let at=0;
  for(const note of item.comments){
    at=t.indexOf(note,at);
    const fn=t.slice(0,at).lastIndexOf("fn");
    const anchor=note.startsWith("///")?t.indexOf("fn",at):fn;
    const key=anchor>=0?t[anchor+1]:"";
    documents.set(key,[...documents.get(key)??[],note]);
    at++;
  }
  let code=print(a,`export abstract class LoweringContext<hir> extends Base<hir>{
    @block(b:Block,targeted_by_break:bool):hir.Block<hir>{
        const self=this
        let hir_id=self.lower_node_id(b.id)
        return self.arena.alloc(self.@inner(hir_id,b,targeted_by_break))
    }

    @inner(hir_id:hir.HirId,b:Block,targeted_by_break:bool):hir.Block<hir>{
        const self=this
        let {stmts,expr}=self.@stmts(b.stmts)
        let rules=self.@mode(b.rules)
        return {hir_id,stmts,expr,rules,span:self.lower_span(b.span),targeted_by_break}
    }

    @stmts(ast_stmts:readonly Stmt[]):{stmts:readonly hir.Stmt<hir>[];expr:Option<hir.Expr<hir>>}{
        const self=this
        let stmts:SmallVec<hir.Stmt<hir>>=[]
        let expr:Option<hir.Expr<hir>>=None
        for(let i=0;i<ast_stmts.length;i++){
            let s=ast_stmts[i]
            switch(s.kind.tag){
#arms
            }
        }
        return {stmts:self.arena.alloc_from_iter(stmts),expr}
    }

    @context(position:ImplTraitPosition):ImplTraitContext{
        const self=this
        if(FeatureMethods.@gate(self.tcx.features())){
            return ImplTraitContext.InBinding
        }else{
            return ImplTraitContext.FeatureGated(position,sym.@symbol)
        }
    }

    @local(l:Local,s:Stmt):hir.LetStmt<hir>{
        const self=this
        let super_=l.super_===None?None:self.lower_span(l.super_)
        let ty=l.ty===None?None:self.lower_ty_alloc(l.ty,self.@context(ImplTraitPosition.Variable))
        let initial=l.kind.init()
        let init=initial===None?None:self.lower_expr(initial)
        let hir_id=self.lower_node_id(l.id)
        let pat=self.lower_pat(l.pat)
        let els=l.kind.tag===LocalKind.InitElse?Some(self.@block(l.kind.otherwise,${a.targeted[0]})):None
        let span=self.lower_span(l.span)
        let source=hir.LocalSource.Normal
        self.lower_attrs(hir_id,l.attrs,l.span,AstTarget.Statement(s))
        return self.arena.alloc({hir_id,super_,ty,pat,init,els,span,source})
    }

    @mode(b:Rules):hir.BlockCheckMode{
        const self=this
        switch(b.tag){
            case BlockCheckMode.Default:return hir.BlockCheckMode.DefaultBlock
            case BlockCheckMode.Unsafe:return hir.BlockCheckMode.UnsafeBlock(self.lower_unsafe_source(b.field))
        }
    }
}`).replace("#arms",()=>indent(indent(indent(indent(arms)))));
  for(const [name,notes] of documents){
    const prefix="    "+name+"(";
    code=code.includes(prefix)?code.replace(prefix,()=>indent(notes.join("\n"))+"\n"+prefix):notes.join("\n")+"\n"+code;
  }
  return [...m.header,`import {Block,BlockCheckMode,Local,LocalKind,Stmt,StmtKind,AstTarget,hir,sym,SmallVec,ImplTraitContext,ImplTraitPosition,LoweringContext as Base,Option,Some,None,bool,Rules,FeatureMethods} from "${spec}"`,
          ...item.docs,code,...m.footer,""].join("\n");
}
