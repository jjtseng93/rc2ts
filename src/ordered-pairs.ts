// Group indexed observations by a scoped key, then consume each complete
// pair through its borrowed ancestor iterator. Keep the source arm order.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import {orderedInputs} from "./ordered-pair-inputs";
import type {RecordIndex} from "./record-index";
import {matchRows,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {substitute} from "./visitor-walker";

function ancestor(pattern:Row,expr:Row,a:Capture){
  const b={...a};
  const head="hir::ExprKind::";
  let condition="",tail="";
  if(shape(pattern,head+"Unary(UnOp::Not,@arg) if @arg.hir_id==@key",b)&&
    shape(expr,"@key=@expr.hir_id;mem::swap(&mut @yes,&mut @no);",b)){
    condition="\"not_arg\" in kind && kind.op === UnOp.Not && eq(kind.not_arg.hir_id, @key)";
    tail="\n            [@yes, @no] = mem.swap(@yes, @no);";
  }else if(shape(pattern,head+"Cast(@cast,@ty) if @cast.hir_id==@key",b)&&
    shape(expr,"@key=@expr.hir_id;",b)){
    condition="\"cast_arg\" in kind && eq(kind.cast_arg.hir_id, @key)";
  }else if(shape(pattern,head+"Let(@let) if @let.init.hir_id==@key",b)&&
    shape(expr,"@key=@expr.hir_id;break;",b)){
    condition="\"let_expr\" in kind && eq(kind.let_expr.init.hir_id, @key)";
    tail="\n            break;";
  }else return;
  return substitute("if ("+condition+") {\n            @key = @expr.hir_id;"+tail+"\n        }",b);
}

export function orderedPairs(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("peekable")||!tokens.includes("or_default")||!tokens.includes("filter_map"))return;
  const plan=implementationItems(tokens,["struct","fn"],false);
  if(!plan||plan.items.length!==4)return;
  const [record,pair,collect,filter]=plan.items,a:Capture=Object.create(null);
  if(!shape(record.d.row,`#[derive(Debug)] pub(crate) struct @out{
    pub(crate) @span:Span,pub(crate) @yes:BasicCoverageBlock,pub(crate) @no:BasicCoverageBlock,
  }`,a)||!shape(pair.d.row,`#[derive(Default)] struct @pair{
    @yes:Option<BasicCoverageBlock>,@no:Option<BasicCoverageBlock>,
  }`,a))return;
  const first=collect.d.row,second=filter.d.row,open=second.indexOf("match");
  if(open<0||second[open+4]!=="{")return;
  const end=groupEnd(second,open+4);
  if(!shape(first,`pub(crate) fn @collect<'@lt>(@tcx:TyCtxt<'@lt>,@body:&mir::Body<'@lt>,@graph:&CoverageGraph,)->Vec<@out>{
    let mut @map=FxIndexMap::<HirId,@pair>::default();
    for (@block,@node) in @graph.iter_enumerated(){
      for &@bb in &@node.basic_blocks{
        for @stmt in &@body[@bb].statements{
          if let mir::StatementKind::@mark(@cov)=&@stmt.kind
            && let &CoverageKind::@inner{@pt,@key}=@cov
            && let PointKind::@case{@outcome}=@pt{
            let @branch=@map.entry(@key).or_default();
            if @outcome{@branch.@yes=Some(@block)}else{@branch.@no=Some(@block)}
          }
        }
      }
    }
    @map.into_iter().filter_map(|(@key,@entry)|@filter(@tcx,@key,@entry)).collect::<Vec<_>>()
  }`,a)||!shape(second.slice(0,open+4),`fn @filter<'@lt>(@tcx:TyCtxt<'@lt>,mut @key:HirId,@entry:@pair,)->Option<@out>{
    let @pair{@yes,@no}=@entry;
    let mut @yes=@yes?;
    let mut @no=@no?;
    if !matches!(@tcx.hir_node(@key),hir::Node::Expr(_)){return None;}
    let mut @parents=@tcx.hir_parent_iter(@key).peekable();
    if let Some(&(_,@parent))=@parents.peek()
      && let hir::Node::LetStmt(@binding)=@parent && @binding.els.is_some()
      && let Some(@init)=@binding.init && @init.hir_id==@key{
      let @span=@binding.pat.span.to(@init.span);
      return Some(@out{@span,@yes,@no});
    }
    while let Some((_,@parent))=@parents.next() && let hir::Node::Expr(@expr)=@parent{
      match @expr.kind`,a)||!shape(second.slice(end),`}
    let @span=@tcx.hir_span(@key);
    Some(@out{@span,@yes,@no})
  }`,a))return;
  const arms=matchRows(second.slice(open,end),4),fallback=arms?.pop();
  if(!arms?.length||fallback?.pattern.join()!=="_"||fallback.expr.join()!=="break")return;
  const lines=arms.map(({pattern,expr})=>ancestor(pattern,expr,a));
  if(lines.some(line=>!line)||new Set(lines).size!==lines.length)return;
  const imports=new Set(["mem","UnOp","FxIndexMap","hir","HirId","mir","BasicCoverageBlock","CoverageKind","PointKind","TyCtxt","Span","CoverageGraph"]);
  if(!plan.groups.flat().every(u=>!u.glob&&imports.delete(u.local))||imports.size)return;
  const ctx=get();
  const source=implementationItems(ctx.scope.source().tokens,["struct","fn"],false);
  // The resolver is built from the crate. A replaced excerpt cannot
  // silently reuse bindings for an unrelated path with the same alias.
  const bound=new Map(source?.groups.flat().map(u=>[u.local,u.path.join("::")]));
  if(!plan.groups.flat().every(u=>bound.get(u.local)===u.path.join("::")))return;
  if(!["Option","None","Some","Vec","matches"].every(k=>ctx.scope.prelude(k)))return;
  const input=orderedInputs(ctx,a),api="./"+basename(ctx.scope.file,".rs")+".api";
  const notes=(pos:number,width=0)=>plan.notes(pos).map(s=>" ".repeat(width)+s);
  const code=(text:string)=>substitute(text,a);
  const before=(word:string)=>filter.at+second.indexOf(word)+1;
  const out=[
    'import { mem, UnOp, FxIndexMap, hir, HirId, mir, TyCtxt, Span, CoverageGraph, Vec, Option, Some, None, eq } from '+JSON.stringify(api)+';',
    'import { BasicCoverageBlock, CoverageKind, PointKind } from '+JSON.stringify(input)+';',"",
    ...notes(record.at+1),code("export interface @out {"),
    ...notes(pair.at-1,4),code(`    @span: Span,
    @yes: BasicCoverageBlock,
    @no: BasicCoverageBlock,
}`),"",
    ...notes(pair.at+1),code(`class @pair {
    @yes: Option<BasicCoverageBlock> = None;
    @no: Option<BasicCoverageBlock> = None;
}`),"",
    ...notes(collect.at+1),code(`export function @collect<$@lt>(
    @tcx: TyCtxt<$@lt>,
    @body: mir.Body<$@lt>,
    @graph: CoverageGraph,
): Vec<@out> {
    let @map = FxIndexMap.default<HirId, @pair>(@pair);`),"",
    ...notes(collect.at+first.indexOf("for")+1,4),code(`    for (let [@block, @node] of @graph.iter_enumerated()) {
        for (let @bb of @node.basic_blocks) {
            for (let @stmt of @body.basic_blocks[@bb >>> 0].statements.as_slice()) {
                let { @mark: @cov } = @stmt.kind;
                if (@cov) {
                    if (@cov.tag === CoverageKind.@inner) {
                        let { @pt, @key } = @cov.@inner;
                        if (@pt.tag === PointKind.@case) {
                            let { @outcome } = @pt.@case;
                            let @branch = @map.entry(@key).or_default();
                            if (@outcome) { @branch.@yes = Some(@block); } else { @branch.@no = Some(@block); }
                        }
                    }
                }
            }
        }
    }`),"",
    ...notes(filter.at-1,4),code(`    return @map.into_iter()
        .filter_map((@key, @entry) => @filter(@tcx, @key, @entry))
        .collect();
}`),"",
    ...notes(filter.at+1),code(`function @filter<$@lt>(
    @tcx: TyCtxt<$@lt>,
    @key: HirId,
    @entry: @pair,
): Option<@out> {
    let @yes = @entry.@yes;
    let @no = @entry.@no;
    if (@yes === None || @no === None) return None;`),
    ...notes(before("matches"),4),code(`    if (@tcx.hir_node(@key).tag !== hir.Node.Expr) return None;
    let @parents = @tcx.hir_parent_iter(@key).peekable();`),"",
    ...notes(before("peek"),4),code(`    let @parent = @parents.peek()?.[1];
    if (@parent && "LetStmt" in @parent) {
        let @binding = @parent.LetStmt;
        if (@binding.els !== None) {
            let @init = @binding.init;
            if (@init && eq(@init.hir_id, @key)) {`),
    ...notes(before("to"),16),code(`                let @span = @binding.pat.span.to(@init.span);
                return Some({ @span, @yes, @no });
            }
        }
    }`),"",
    ...notes(before("while"),4),code(`    while ((@parent = @parents.next()?.[1]) && "Expr" in @parent) {
        let @expr = @parent.Expr;
        let kind = @expr.kind;`)
  ];
  lines.forEach((line,i)=>out.push(...notes(before(arms[i].pattern[4]),8),"        "+(i?"else ":"")+line));
  out.push("        else break;","    }","",...notes(Infinity,4),code(`    let @span = @tcx.hir_span(@key);
    return Some({ @span, @yes, @no });
}`),"");
  return out.join("\n");
}
