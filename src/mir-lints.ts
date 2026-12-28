// MirLint and MirPass use the same default name. Publish one trait API
// with both declarations, no matter which type of pass is read
// first. The two type parameters allow the lint to borrow a stronger view of
// the same MIR (for example, places with layout queries).
import {binding} from "./flow-bindings";
import {ensure} from "./body-inputs";
import {publishPortions} from "./collection-graph";
import {flowTrait,unitImpl} from "./flow-traits";
import {visitorLoop} from "./filter-visitors";
import type {RecordIndex,RecordBinding} from "./record-index";
import type {Capture} from "./record-repetitions";
import {same} from "./query-contract";

export function lintTrait(ctx:RecordIndex,b:RecordBinding,a:Capture){
  const root=b.via;
  ensure(b.name==="MirLint"&&a.run==="run_lint","expected lint trait");
  for(const k of [a.cxTy,a.bodyType])same(b.owner,k,binding(ctx.scope,k));
  const pass=binding(root,"MirPass","trait");
  ensure(pass.owner===b.owner,"different pass manager");
  for(const scope of root.children()){
    for(const d of scope.source().implementations){
      if(!d.row.includes(pass.name))continue;
      const model=(()=>{
        try{
          const impl=unitImpl(scope,d);
          if(impl.trait.name!==pass.name||impl.trait.owner!==pass.owner||impl.trait.via!==root)return;
          visitorLoop(scope,impl);
          return flowTrait({...ctx,scope},impl,visitorLoop);
        }catch(e){if(!(e instanceof SyntaxError))throw e;}
      })();
      if(!model)continue;
      ensure(model.portions.some(v=>v.scope===root&&v.ts.includes("export abstract class "+b.name+"<")),"invalid lint trait");
      publishPortions(ctx,model.portions);
      return ctx.relative(root,"api",true);
    }
  }
  throw SyntaxError("missing shared pass contract");
}
