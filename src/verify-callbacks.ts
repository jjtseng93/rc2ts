// A verifier is a function plus two cold exits. The hash callback is
// optional and the formatter must remain lazy, even in the recursive exit.
// A panic in the outer exit intentionally leaves the thread-local flag set.
import {implementationItems} from "./associated-impl-syntax";
import {bind,print} from "./choice-head";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {verifyInputs} from "./verify-inputs";

function family(row:Row){
  return bind(row,`
    use std::cell::Cell;
    use rustc_data_structures::fingerprint::Fingerprint;
    use rustc_hir::def_id::LOCAL_CRATE;
    use rustc_session::utils::@from;
    use tracing::instrument;
    use crate::dep_graph::{DepGraphData,SerializedDepNodeIndex};
    use crate::ich::StableHashState;
    use crate::ty::TyCtxt;
    #[inline]
    #[instrument(skip(@cx,@graph,@result,@hash,@format),level="debug")]
    pub fn @verify<'@lt,@v>(
      @cx:TyCtxt<'@lt>,@graph:&DepGraphData,@result:&@v,@index:SerializedDepNodeIndex,
      @hash:Option<fn(&mut StableHashState<'_>,&@v)->Fingerprint>,@format:fn(&@v)->String,
    ){
      if !@graph.is_index_green(@index){@missing(@cx,@index)}
      let @new=@hash.map_or(Fingerprint::ZERO,|@f|{
        @cx.with_stable_hashing_context(|mut @state|@f(&mut @state,@result))
      });
      let @old=@graph.prev_value_fingerprint_of(@index);
      if @new!=@old{@failed(@cx,@index,&||@format(@result));}
    }
    #[cold]#[inline(never)]fn @missing<'@tl>(@ctx:TyCtxt<'@tl>,@prev:SerializedDepNodeIndex){
      panic!(@@absent,@ctx.dep_graph.data().unwrap().prev_node_of(@prev))
    }
    #[cold]#[inline(never)]
    fn @failed<'@lifetime>(
      @tcx:TyCtxt<'@lifetime>,@idx:SerializedDepNodeIndex,@value:&dyn Fn()->String,
    ){
      thread_local!{static @inside:Cell<bool>=const{Cell::new(false)};};
      let @prior=@inside.replace(true);
      if @prior{
        @tcx.dcx().emit_err(crate::diagnostics::@first);
      }else{
        let @cmd=if @from(){
          format!(@@advice,@tcx.crate_name(LOCAL_CRATE))
        }else{@@clean.to_owned()};
        let @node=@tcx.dep_graph.data().unwrap().prev_node_of(@idx);
        @tcx.dcx().emit_err(crate::diagnostics::@last{
          @cmd,@node:format!(@@debug),
        });
        panic!(@@unstable,@value());
      }
      @inside.set(@prior);
    }`);
}

function literal(row:Row,...fields:string[]){
  const text=stringToken(row[0]);
  need(text!==undefined&&JSON.stringify(text.match(/\{[^{}]*\}|[{}]/g)??[])===JSON.stringify(fields),"format arguments");
  return text;
}

export function verifyCallbacks(tokens:Row,get:()=>RecordIndex){
  if(!["prev_value_fingerprint_of","thread_local","is_index_green","with_stable_hashing_context"].every(n=>tokens.includes(n)))return;
  const a=family(tokens.filter(t=>!t.startsWith("//")));
  if(!a)return;
  const layout=implementationItems(tokens,["fn"],false);
  need(layout&&layout.items.length===3,"callback group");
  const {items,notes}=layout,ctx=get();
  const debug="{"+a.node[0]+":?}",q=JSON.stringify;
  need(literal(a.debug,debug)===debug,"node debug");
  const absent=literal(a.absent,"{:?}"),unstable=literal(a.unstable,debug,"{}");
  const [prefix,suffix]=literal(a.advice,"{}").split("{}"),clean=literal(a.clean);
  const names=["verify","failed","missing","from","inside"].map(k=>typeName(a[k][0]));
  const reserved=["record_ne","Fingerprint","Cell","LOCAL_CRATE","instrument","panic","crate","Option",...names];
  for(const keys of ["cx graph result hash format index new old f state","ctx prev","tcx idx value prior cmd node"]){
    const ids=[...reserved,...keys.split(" ").map(k=>typeName(a[k][0]))];
    need(!ids.includes("exit")&&new Set(ids).size===ids.length,"verifier bindings");
  }
  verifyInputs(ctx,a);
  const render=(parts:TemplateStringsArray,...rest:string[])=>parts.map((s,i)=>print(a,s)+(rest[i]??"")).join("");
  const note=(i:number)=>notes(items[i].at+1).map(t=>t+"\n").join("");
  const head=render`${note(0)}import { record_ne, Cell, LOCAL_CRATE, @from, instrument, DepGraphData, SerializedDepNodeIndex, StableHashState, TyCtxt, Option, String, bool, panic, crate, Fingerprint } from ${q(ctx.relative(ctx.scope,"imports"))};

const Fingerprint: { readonly ZERO: Fingerprint } = { ZERO: [0n, 0n] };
export function @verify<@lt, @v>(
    @cx: TyCtxt<@lt>,
    @graph: DepGraphData,
    @result: @v,
    @index: SerializedDepNodeIndex,
    @hash: Option<(hcx: StableHashState<unknown>, value: @v) => Fingerprint>,
    @format: (value: @v) => String,
) {
    const exit = instrument("@verify", { @index });
    try {
        if (!@graph.is_index_green(@index)) {
            @missing(@cx, @index);
        }
        let @new = Option(@hash).map_or(Fingerprint.ZERO, @f => {
            return @cx.with_stable_hashing_context(@state => @f(@state, @result));
        });
        let @old = @graph.prev_value_fingerprint_of(@index);
        if (record_ne(@new, @old)) {
            @failed(@cx, @index, () => @format(@result));
        }
    } finally {
        exit();
    }
}

${note(1)}function @missing<@tl>(@ctx: TyCtxt<@tl>, @prev: SerializedDepNodeIndex) {
    panic(
        ${q(absent)},
        @ctx.dep_graph.data().unwrap().prev_node_of(@prev)
    );
}

${note(2)}let @inside: Cell<bool>;
function @failed<@lifetime>(
    @tcx: TyCtxt<@lifetime>,
    @idx: SerializedDepNodeIndex,
    @value: () => String,
) {
`;
  return head+notes(Infinity).map(t=>indent(t)+"\n").join("")+render`    @inside ??= Cell.new(false);
    let @prior = @inside.replace(true);
    if (@prior) {
        @tcx.dcx().emit_err(crate.diagnostics.@first);
    } else {
        let @cmd = @from()
            ? ${q(prefix)} + @tcx.crate_name(LOCAL_CRATE) + ${q(suffix)}
            : ${q(clean)};
        let @node = @tcx.dep_graph.data().unwrap().prev_node_of(@idx);
        @tcx.dcx().emit_err(crate.diagnostics.@last({
            @cmd,
            @node: @node.debug(),
        }));
        panic(${q(unstable)}, @node, @value());
    }
    @inside.set(@prior);
}
`;
}
