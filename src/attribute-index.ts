// Index local declarations first, then join both resolved and foreign
// implementations in insertion order. Resolution errors, including delayed
// diagnostics, stay on their individual match arms.
import {attributeIndexInputs} from "./attribute-index-inputs";
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
    pub(crate)type @encoded=(DefId,(EiiDecl,Vec<(DefId,EiiImpl)>));
    pub(crate)type @index=FxIndexMap<DefId,(EiiDecl,FxIndexMap<DefId,EiiImpl>,),>;
    pub(crate)fn @fn<'tcx>(@cx:TyCtxt<'tcx>,LocalCrate:LocalCrate)->@index{
      let mut @entries=@index::default();
      let @defs:FxIndexMap<DefId,EiiDecl>=@cx.hir_crate_items(()).@items()
        .filter_map(|@key|find_attr!@@select)
        .map(|@decl|(@decl.foreign_item,@decl)).collect();
      for @id in @cx.hir_crate_items(()).@items(){
        if let Some(@decl)=find_attr!@@declCall{
          @entries.entry(@decl.foreign_item).or_insert((@decl,Default::default()));
        }
        if let Some(@i)=find_attr!@@impl{
          let(@foreign,@decl)=match @i.resolution{
            EiiImplResolution::Macro(@mid)=>{
              let Some(@decl)=find_attr!@@fromMacro else{
                @cx.dcx().span_delayed_bug(@i.span,@@delayed);
                continue;
              };
              (@decl.foreign_item,@decl)
            }
            EiiImplResolution::Known(@known)=>{
              let @decl=@defs.get(&@known).unwrap_or_else(||{
                bug!(@@failure,@known)
              });
              (@known,*@decl)
            }
            EiiImplResolution::Error(@ignore)=>continue,
          };
          @entries.entry(@foreign).or_insert_with(||(@decl,Default::default())).1.insert(@id.into(),**@i);
        }
      }
      @entries
    }`);
  const reserved=["EiiDeclaration","EiiImpl","EiiImplResolution","EiiDecl","LocalCrate","DefId",
    "TyCtxt","FxIndexMap","find_attr","bug","Pair","r","d"];
  const locals="encoded index fn cx entries defs decl id i foreign mid known".split(" ").map(k=>typeName(a[k][0]));
  need(a.items[0]==="eiis"&&new Set(locals).size===locals.length&&locals.every(n=>!reserved.includes(n))&&
    a.key[0]!==a.cx[0]&&a.key[0]!=="find_attr"&&a.key[0]!=="EiiDeclaration","attribute index bindings");
  const delayed=stringToken(a.delayed[0]),failure=stringToken(a.failure[0]);
  need(delayed!==undefined&&failure!==undefined&&failure.includes("{:?}")&&!/[{}]/.test(failure.replace("{:?}","")),"diagnostic format");
  return {a,delayed,failure};
}
export function attributeIndex(tokens:Row,get:()=>RecordIndex){
  if(!["FxIndexMap","find_attr","filter_map","or_insert_with","hir_crate_items","span_delayed_bug"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit,delayed,failure}=visitorSource(tokens,parse);
  const {spec,attrs}=attributeIndexInputs(get(),d,a);
  return `import { EiiDecl, EiiImpl, EiiImplResolution, find_attr, EiiDeclaration } from ${JSON.stringify(attrs)};
import { IdIndexMap as FxIndexMap, Pair, bug } from "@rc2ts/host";
import type { DefId, LocalCrate, TyCtxt } from ${JSON.stringify(spec)};

`+emit`${notes(0,"pub")}export type @encoded = [DefId, [EiiDecl, [DefId, EiiImpl][]]];
${notes(0,"pub")}export type @index = FxIndexMap<
    DefId,
${notes(4,"EiiDecl")}    Pair<EiiDecl,
${notes(8,"FxIndexMap")}        FxIndexMap<DefId, EiiImpl>
    >
>;

${notes(0,"pub")}export function @fn<tcx>(@cx: TyCtxt<tcx>, LocalCrate: LocalCrate): @index {
    let @entries: @index = FxIndexMap.default();

${notes(4,"let","defs")}    let @defs: FxIndexMap<DefId, EiiDecl> = @cx
        .hir_crate_items()
        .@items()
        .filter_map(@key => find_attr(@cx, @key, EiiDeclaration))
        .map(@decl => [@decl.foreign_item, @decl])
        .collect();

${notes(4,"for")}    for (let @id of @cx.hir_crate_items().@items()) {
${notes(8,"if")}        let @decl = find_attr(@cx, @id, EiiDeclaration);
        if (@decl !== null) {
            @entries.entry(@decl.foreign_item).or_insert(new Pair(@decl, FxIndexMap.default()));
        }

        let @i = find_attr(@cx, @id, EiiImpl);
        if (@i !== null) {
            let @foreign: DefId;
            let @decl: EiiDecl;
            let r: EiiImplResolution = @i.resolution;
            switch (r.tag) {
                case "Macro": {
                    if (!("id" in r)) throw TypeError();
                    let @mid = r.id;
${notes(20,"let","Some")}                    let d = find_attr(@cx, @mid, EiiDeclaration);
                    if (d === null) {
${notes(24,"cx",".","dcx")}                        @cx.dcx().span_delayed_bug(@i.span, ${JSON.stringify(delayed)});
                        continue;
                    }
                    @foreign = d.foreign_item;
                    @decl = d;
                    break;
                }
${notes(16,"EiiImplResolution","::","Known")}                case "Known": {
                    if (!("id" in r)) throw TypeError();
                    let @known = r.id;
                    @decl = @defs.get(@known) ?? bug(
                        ${JSON.stringify(failure)},
                        @cx.DEF_ID_DEBUG(@known)
                    );
                    @foreign = @known;
                    break;
                }
                case "Error": continue;
            }

            @entries.entry(@foreign)
                .or_insert_with(() => new Pair(@decl, FxIndexMap.default()))
                .second
                .insert(@id.into(), @i);
        }
    }

    return @entries;
}
${notes(0)}`;
}
