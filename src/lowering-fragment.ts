import {resolve} from "node:path";
import {groups,item,parts,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的 HIR lowering "+t.slice(0,50).join(" "));
}
function ty(t:Tokens){
  return t.join("").replaceAll("::",".").replaceAll("<'hir>","<hir>")
    .replaceAll(/&'hir(\[?hir\.\w+<hir>\]?)/g,"$hir<$1>").replace("Arc<[Symbol]>","readonly Symbol[]");
}
function expr(t:Tokens){
  check(t.every(v=>/^(?:\w+|::|[&.,:(){}\[\]])$/.test(v)),t);
  return t.join("").replaceAll("::",".").replaceAll("&","").replaceAll(/hir\.(?:ExprField|Expr|Block|Lit|PathSegment|Path|Ty|Stmt)\{/g,"{")
    .replaceAll("segments:self.arena.alloc_from_iter(","segments:self.arena.alloc_from_iter_segments(")
    .replaceAll("args.is_none()","args === None")
    .replaceAll(",",", ").replaceAll(":",": ").replaceAll("{","{ ").replaceAll("}"," }").replaceAll(/, +\}/g," }").replaceAll(/, +\)/g,")");
}
function signature(fn:ReturnType<typeof item>){
  const start=top(fn.head,"("),end=groupEnd(fn.head,start);
  const args=parts(fn.head.slice(start+1,end-1));
  const receiver=args.shift()?.join("");
  check((receiver==="&mutself" || receiver==="&self") && fn.head[end]==="->",fn.head);
  return "    "+fn.head[start-1]+"("+args.map(p=>p[0]+": "+ty(p.slice(2))).join(", ")+"): "+ty(fn.head.slice(end+1))+" {";
}
function method(fn:ReturnType<typeof item>){
  const {body}=fn;
  const out=[signature(fn),"        let self = this;"];
  const statements=parts(body,";");
  for(const stmt of statements.slice(0,-1)){
    check(stmt[0]==="let" && stmt[2]==="=",stmt);
    out.push("        let "+stmt[1]+" = "+expr(stmt.slice(3))+";");
  }
  out.push("        return "+expr(statements.at(-1)!)+";","    }","");
  return out;
}

export async function loweringFragment(kind:"lib"|"expr",input?:string){
  const path="rustc_ast_lowering/src/"+kind,file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),lib=kind==="lib";
  const names=lib?["LangItem","Res","LocalDefId","HirId","TyCtxt","Ident","Span","DesugaringKind","Symbol"]:["LangItem","Res","Ident","Span","Symbol","LoweringContext","hir"];
  const source=macroUses(t,names);
  const imports=lib?"hir, $hir, Span, LocalDefId, HirId, TyCtxt, LangItem, Res, Ident, Option, None, Some, bool, assert_ne, Symbol, DesugaringKind, mark_with_reason, with_parent":"hir, $hir, ast, Span, Symbol, LangItem, Res, Ident, None";
  const out=['import { '+imports+' } from "'+modulePath(target,resolve(import.meta.dir,"lowering"))+'";',""];
  const impl=groups(t,"impl","LoweringContext").find(v=>v.head.join("")==="impl<'hir>LoweringContext<'_,'hir>")!;
  if(lib){
    const lower=item(t,"impl","SpanLowerer"),def=item(t,"struct","SpanLowerer");
    const fn=item(lower.body,"fn","lower");
    check(fn.body.join("")==="ifself.is_incremental{span.with_parent(Some(self.def_id))}else{span}",fn.body);
    const owner=item(t,"impl","PerOwnerLoweringState"),id=item(owner.body,"fn","owner_id"),init=item(owner.body,"fn","new");
    const i=init.body.indexOf("item_local_id_counter"),j=top(init.body,",",i);
    check(id.body.join("")==="hir::OwnerId{def_id:self.owner.def_id}" && init.body.slice(i,j).join("")==="item_local_id_counter:hir::ItemLocalId::new(1)",init.body.slice(i,j));
    // The resolver supplies the current owner. Retain only the fields used by expression lowering.
    const state=item(t,"struct","PerOwnerLoweringState"),context=item(t,"struct","LoweringContext");
    const selected=(body:Tokens,names:string[])=>names.map(name=>{
      const at=top(body,name);
      check(body[at+1]===":",body.slice(at));
      let end=at+2,depth=0;
      while(end<body.length){
        if(body[end]==="<")depth++;
        if(body[end]===">")depth--;
        if(!depth && body[end]===",")break;
        end++;
      }
      return body.slice(at,end+1).join(" ");
    }).join(" ");
    source.push(state.head.join(" ")+" { "+selected(state.body,["owner","item_local_id_counter"])+" }");
    source.push(owner.head.join(" ")+" { "+id.tokens.join(" ")+" }",def.tokens.join(" "),lower.tokens.join(" "),context.head.join(" ")+" { "+selected(context.body,["tcx","curr_owner","arena"])+" }");
    out.push("class PerOwnerLoweringState {","    item_local_id_counter = new hir.ItemLocalId("+init.body[i+8]+");",
      "    constructor(readonly owner: hir.OwnerId) {}","    owner_id(): hir.OwnerId { return { def_id: this.owner.def_id }; }","}","",
      "class SpanLowerer {","    constructor(readonly is_incremental: bool, readonly def_id: LocalDefId) {}",
      "    lower(span: Span): Span {","        return this.is_incremental ? with_parent(span, this.def_id) : span;","    }","}","");
  }else out.push('import { LoweringContext as Base } from "./lib.partial";',"");
  source.push(impl.head.join(" ")+" {");
  out.push("export class LoweringContext<hir>"+(lib?"":" extends Base<hir>")+" {");
  if(lib){
    out.push("    readonly curr_owner: PerOwnerLoweringState;","    readonly arena: hir.Arena;",
      "    constructor(readonly tcx: TyCtxt, owner: hir.OwnerId) {","        this.curr_owner = new PerOwnerLoweringState(owner);","        this.arena = tcx.hir_arena;","    }","");
  }
  const methods=lib?["next_id","make_lang_item_qpath","make_lang_item_path","mark_span_with_reason","span_lowerer","lower_span","lower_ident","ty","ty_tup","stmt","stmt_expr","block_expr","block_all"]
    :["expr_unit","expr_str","expr_call_mut","expr_call","expr_call_lang_item_fn_mut","expr_call_lang_item_fn","expr_lang_item_path","expr_lang_item_type_relative","expr_block","block_expr_block","expr","expr_field"];
  for(const name of methods){
    const fn=item(impl.body,"fn",name),raw=fn.body.join("");
    source.push(fn.tokens.join(" "));
    if(name==="next_id"){
      check(raw==="letowner=self.curr_owner.owner_id();letlocal_id=self.curr_owner.item_local_id_counter;assert_ne!(local_id,hir::ItemLocalId::ZERO);self.curr_owner.item_local_id_counter.increment_by(1);HirId{owner,local_id}",fn.body);
      out.push(signature(fn),"        let self = this;","        let owner = self.curr_owner.owner_id();",
        "        let local_id = self.curr_owner.item_local_id_counter;","        assert_ne(local_id.index(), hir.ItemLocalId.ZERO.index());",
        "        self.curr_owner.item_local_id_counter = new hir.ItemLocalId(local_id.index() + 1);","        return { owner, local_id };","    }","");
    }else if(name==="span_lowerer"){
      check(raw==="SpanLowerer{is_incremental:self.tcx.sess.opts.incremental.is_some(),def_id:self.curr_owner.owner_id().def_id,}",fn.body);
      out.push(signature(fn),"        let self = this;","        return new SpanLowerer(self.tcx.sess.opts.incremental !== null, self.curr_owner.owner_id().def_id);","    }","");
    }else if(name==="mark_span_with_reason"){
      check(raw==="self.tcx.with_stable_hashing_context(|hcx|{span.mark_with_reason(allow_internal_unstable,reason,self.curr_owner.owner_id().def_id,span.edition(),hcx,)})",fn.body);
      out.push(signature(fn),"        let self = this;","        return mark_with_reason(span, reason, self.curr_owner.owner_id().def_id);","    }","");
    }else out.push(...method(fn));
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  for(const kind of ["lib","expr"] as const){
    const {target,report,ts}=await loweringFragment(kind);
    console.log(report);
    await Bun.write(target,ts);
  }
}
