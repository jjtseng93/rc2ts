// Optional post-parse validation over a shared ADT generic list. Only the
// lifetime discriminant is observed; type and const parameters both count.
import {choiceDiagnostics} from "./choice-diagnostics";
import {inside,print,read} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function cardinality(ctx:RecordIndex,t:Row){
  const a=read(t,`fn @fn(@cx:&mut FinalizeContext<'_,'_>){
    if let @@@choices = @cx.ast_target{
      let @count=generics.params.iter().filter(|@param|!matches!(@param.kind,GenericParamKind::Lifetime)).count();
      if @count!=@@expected{
        @cx.emit_lint(MALFORMED_DIAGNOSTIC_ATTRIBUTES,@diag{count:@count},generics.span,);
      }
    }
  }`);
  need(/^\d+$/.test(a.expected[0])&&Number.isSafeInteger(Number(a.expected[0])),"integer cardinality");
  const choices=parts(a.choices,"|").map(pattern=>read(pattern,"AstTarget::@variant(_,generics,_)").variant[0]);
  need(choices.length===3&&[...choices].sort().join()==="Enum,Struct,Union","expected ADTs");
  const scope=ctx.scope,owner=scope.parent!()!;
  const f=binding(scope,"FinalizeContext","struct").owner;
  signature(f,"impl<'p,'sess:'p> Deref for FinalizeContext<'p,'sess>{type Target=SharedContext<'p,'sess>;fn deref(&self)->&Self::Target{&self.shared}}");
  signature(f,"impl<'p,'sess:'p> DerefMut for FinalizeContext<'p,'sess>{fn deref_mut(&mut self)->&mut Self::Target{&mut self.shared}}");
  for(const name of ["AstTarget","GenericParamKind","MALFORMED_DIAGNOSTIC_ATTRIBUTES"])
    need(binding(scope,name).owner===binding(owner,name).owner,"unverified finalizer input "+name);
  const diag=a.diag[0],source=binding(scope,diag,"struct").owner;
  need(source===binding(owner,"FormatWarning").owner,"mismatched diagnostic");
  const event=choiceDiagnostics(source.source().items,[diag]);
  const tests=choices.map(id=>print(a,"@cx.ast_target.tag === d.AstTarget.")+id);
  return {name:a.fn[0],diag,event,code:print(a,`function @fn(@cx: p.FinalizeContext) {
    if (${tests.join(" || ")}) {
        let generics = @cx.ast_target.generics;
        let @count = 0;
        for (const @param of generics.params) if (@param.kind !== d.GenericParamKind.Lifetime) @count++;
        if (@count !== ${a.expected[0]}) {
            @cx.emit_lint(d.MALFORMED_DIAGNOSTIC_ATTRIBUTES, @diag({ count: @count }), generics.span);
        }
    }
}`)};
}
