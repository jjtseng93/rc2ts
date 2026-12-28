import * as t from "../output/rustc_hir/src/target_impls";
import {Target} from "../output/rustc_hir/src/target_impls.ctors";
import * as hir from "../output/rustc_hir/src/target_impls.inputs";
import {ItemKind,TraitItemKind,DefKind} from "../output/rustc_hir/src/target_impls.inputs";

function equal(found:Target,expected:Target){
  if(JSON.stringify(found)!==JSON.stringify(expected))throw Error("target "+JSON.stringify(found));
}

export function verify(){
  for(const of_trait of [true,false]){
    equal(t.FromDefKindForTarget.from({tag:DefKind.Impl,of_trait}),Target.Impl({of_trait}));
    const kind=new hir.ItemKindValue(ItemKind.Impl,of_trait?{}:null);
    equal(t.FromItemForTarget.from(new hir.Item(kind)),Target.Impl({of_trait}));
  }
  equal(t.FromDefKindForTarget.from({tag:DefKind.Macro,of_trait:null}),Target.MacroDef);
  equal(t.FromItemForTarget.from(new hir.Item(new hir.ItemKindValue(ItemKind.TestBinderConstraints,null))),Target.MacroCall);
  for(const v1 of [hir.TraitFn.Provided,hir.TraitFn.Required]){
    equal(t.FromTraitItemForTarget.from(new hir.TraitItem(new hir.TraitItemKindValue(TraitItemKind.Fn,v1))),
      Target.Method({Trait:{body:v1===hir.TraitFn.Provided}}));
  }
  equal(t.FromTraitItemForTarget.from(new hir.TraitItem(new hir.TraitItemKindValue(TraitItemKind.Const))),Target.AssocConst("Trait"));
  equal(t.FromTraitItemForTarget.from(new hir.TraitItem(new hir.TraitItemKindValue(TraitItemKind.Type))),Target.AssocTy("Trait"));
  equal(t.FromGenericParamForTarget.from({kind:{tag:hir.GenericParamKind.Type}}),Target.TypeParam);
  equal(t.FromForeignItemForTarget.from({kind:{tag:hir.ForeignItemKind.Type}}),Target.ForeignTy);
  let failed=false;
  try{ t.FromDefKindForTarget.from({tag:DefKind.Closure,of_trait:null}); }
  catch(error){failed=String(error)==="Error: impossible case reached";}
  if(!failed)throw Error("unexpected fallback");
}
if(import.meta.main)verify();
