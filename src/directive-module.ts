// Complete a directive family only after every declared child has been
// translated. The children can be built beforehand against a projection.
import {choiceFamily} from "./choice-data";
import {bind,inside,print,read} from "./choice-head";
import {attributeDiagnostics} from "./directive-diagnostic";
import {directiveProvider} from "./directive-provider";
import {binding} from "./flow-bindings";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function directiveModule(input:Row,ctx:RecordIndex,source:string){
  const owner=ctx.scope,{tokens,modules,items,uses,implementations}=owner.source();
  need(tokens.join(" ")===input.filter(t=>!t.startsWith("//")).join(" "),"changed parser module");
  const mode=items.get("Mode"),[impl,methods]=implementations;
  need(mode&&implementations.length===2&&modules.size&&!!source,"expected attribute parser and mode");
  const idx=tokens.indexOf("macro");
  need(idx>6&&tokens[idx+1]==="gate_diagnostic_attr","missing gate");
  const end=groupEnd(tokens,groupEnd(tokens,idx+2));
  const rows=[...uses,...[...modules.values()].map(d=>d.row),impl.row,tokens.slice(idx-6,end),mode.row,methods.row,
    ...[...items].filter(([id])=>id!=="Mode").map(([,d])=>d.row)];
  need(rows.flat().join(" ")===tokens.join(" "),"unexpected diagnostic item");
  const dirs:Directives={uses:[],modules:[]};
  for(const u of uses)need(readDirective(u,0,dirs)===u.length,"invalid import");
  need(dirs.uses.every(u=>!u.glob&&!u.vis&&!u.extern&&!u.selfImport),"unexpected directive import");
  const exports:Row=[];
  for(const [id,d] of modules){
    const child=owner.child(id);
    read(d.row,"pub(crate) mod @name;",{name:[id]});
    need(child&&child.local&&ctx.load(child),"missing directive child "+id);
    exports.push("export * as "+id+" from "+JSON.stringify(ctx.relative(child))+";");
  }
  const parser=owner.find(["crate","AttributeParser"]);
  need(parser?.kind==="struct"&&parser.owner.local,"expected attribute parser");
  const a=read(impl.row,`impl<'@life> crate::AttributeParser<'@life>{
    pub(crate) fn @method(&self,@segment:&PathSegment,mut @emit:impl FnMut(LintId,MultiSpan,EmitAttribute),){
      const @table:[(Symbol,Option<Symbol>,);@@size]=@@entries;
      let Some(@features)=self.features else{return};
      let @span=@segment.span();
      let @candidates=@table.iter().filter_map(|(@attr,@feature)|{
        @feature.is_none_or(|@f|@features.enabled(@f)).then_some(*@attr)
      }).collect::<Vec<_>>();
      let @typo=find_best_match_for_name(&@candidates,@segment.ident.name,None)
        .map(|@replacement| diagnostics::@suggestion{@span,@replacement});
      @emit(LintId::of(UNKNOWN_DIAGNOSTIC_ATTRIBUTES),@span.into(),
        EmitAttribute(Box::new(move|@dcx,@level,_|{
          diagnostics::@diagnostic{@typo}.into_diag(@dcx,@level)
        })),)
    }
  }`);
  const entries=parts(inside(a.entries,"[")).map(row=>{
    const plain=bind(row,"(sym::@id,None)");
    if(plain)return print(plain,"[sym.@id, None]");
    return print(read(row,"(sym::@id,Some(sym::@feature))"),"[sym.@id, Some(sym.@feature)]");
  });
  need(String(entries.length)===a.size[0],"invalid candidate count");
  const data=binding(owner,"Directive","struct"),family=choiceFamily(ctx,data);
  checkSimilarity(family.spec,family.source,family.ts);
  ctx.provide(family.scope,family.key,family.ts,family.spec);
  const p=directiveProvider(ctx,owner,data.owner,family.spec,tokens[idx+1]);
  const expected=new Set([...p.names,"PathSegment","Diagnostic","MultiSpan","LintId","find_best_match_for_name","EmitAttribute","diagnostics"]);
  need(dirs.uses.length===expected.size&&dirs.uses.every(u=>expected.delete(u.local)),"unexpected module dependencies");
  attributeDiagnostics(ctx,source,parser.owner,a);
  const body=print(a,`export class AttributeParser {
    constructor(readonly features: Features | null) {}
    @method(@segment: PathSegment, @emit: (id: LintId, span: MultiSpan, attr: EmitAttribute) => void) {
        const @table: [Symbol, Option<Symbol>][] = [
            ${entries.join(",\n            ")},
        ];
        let @features = this.features;
        if (@features === None) return;
        let @span = @segment.span();
        let @candidates: Symbol[] = [];
        for (let [@attr, @feature] of @table) {
            if (@feature === None || @features.enabled(@feature)) @candidates.push(@attr);
        }
        let @replacement = find_best_match_for_name(@candidates, @segment.ident.name, None);
        let @typo = @replacement === None ? None : diagnostics.@suggestion({ @span, @replacement });
        @emit(LintId.of(UNKNOWN_DIAGNOSTIC_ATTRIBUTES), MultiSpan.from(@span),
            EmitAttribute(Box.new((@dcx, @level, _) => diagnostics.@diagnostic({ @typo }).into_diag(@dcx, @level))));
    }
}`);
  const mid=['import { PathSegment, Features, EmitAttribute, LintId, MultiSpan, diagnostics, find_best_match_for_name } from '+JSON.stringify(ctx.relative(owner,"unknown"))+';',
    ...exports,"",...input.filter(t=>t.startsWith("//")),body,"",""].join("\n");
  return p.ts.slice(0,p.split)+mid+p.ts.slice(p.split);
}
