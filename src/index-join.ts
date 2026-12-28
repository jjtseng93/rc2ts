// Join per-crate declarations in query order. Keep the first declaration,
// overwrite implementations by DefId and defer local selection until all
// duplicate and missing-implementation checks have run for that declaration.
import {read} from "./choice-head";
import {indexJoinInputs} from "./index-join-inputs";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
#[derive(Clone,Copy,Debug)]
enum @mode {
    @duplicates,
    @existence,
}
fn @policy(@cx: TyCtxt<'_>) -> @mode {
    if @cx.crate_types().iter().any(|@i| !matches!(@i, CrateType::Rlib)) {
        @mode::@existence
    } else {
        @mode::@duplicates
    }
}
pub(crate) fn @check<'tcx>(@cx: TyCtxt<'tcx>, (): ()) {
    let @current = @policy(@cx);
    #[derive(Debug)]
    struct @foundType {
        @imp: EiiImpl,
        @implCrate: CrateNum,
    }
    #[derive(Debug)]
    struct @groupType {
        @decl: EiiDecl,
        @declCrate: CrateNum,
        @impls: FxIndexMap<DefId, @foundType>,
    }
    let mut @groups = FxIndexMap::<DefId, @groupType>::default();
    for &@cnum in @cx.crates(()).iter().chain(iter::once(&LOCAL_CRATE)) {
        let @items = @cx.externally_implementable_items(@cnum);
        for (@did, (@decl, @impls)) in @items {
            @groups.entry(*@did)
                .or_insert_with(|| @groupType {
                    @decl: *@decl,
                    @declCrate: @cnum,
                    @impls: Default::default(),
                })
                .@impls
                .extend(
                    @impls
                        .into_iter()
                        .map(|(@did, @i)| (*@did, @foundType { @imp: *@i, @implCrate: @cnum })),
                );
        }
    }
    for (@foreign, @groupType { @decl, @declCrate, @impls }) in @groups {
        let mut @defaults = Vec::new();
        let mut @explicitItems = Vec::new();
        for (@implDid, @foundType { @imp, @implCrate }) in @impls {
            if @imp.is_default {
                @defaults.push((@implDid, @implCrate));
            } else {
                @explicitItems.push((@implDid, @implCrate));
            }
        }
        if @explicitItems.len() > 1 {
            @cx.dcx().emit_err(DuplicateEiiImpls {
                name: @decl.name.name,
                first_span: @cx.def_span(@explicitItems[0].0),
                first_crate: @cx.crate_name(@explicitItems[0].1),
                second_span: @cx.def_span(@explicitItems[1].0),
                second_crate: @cx.crate_name(@explicitItems[1].1),
                help: (),
                additional_crates: (@explicitItems.len() > 2).then_some(()),
                num_additional_crates: @explicitItems.len() - 2,
                additional_crate_names: @explicitItems[2..]
                    .iter()
                    .map(|@i| format!("\`{}\`", @cx.crate_name(@i.1)))
                    .collect::<Vec<_>>()
                    .join(", "),
            });
        }
        if @defaults.len() > 1 {
            let @declSpan = @cx.def_ident_span(@foreign).unwrap();
            @cx.dcx().span_delayed_bug(@declSpan, @@message);
        }
        let (@local, @isDefault) =
            match (@current, @explicitItems.first(), @defaults.first()) {
                (_, Some((@explicit, _)), _) => (@explicit, false),
                (_, _, Some((@deflt, _))) => (@deflt, true),
                (@mode::@duplicates, None, _) => continue,
                (@mode::@existence, None, None) => {
                    @cx.dcx().emit_err(EiiWithoutImpl {
                        current_crate_name: @cx.crate_name(LOCAL_CRATE),
                        decl_crate_name: @cx.crate_name(@declCrate),
                        name: @decl.name.name,
                        kind: @cx.def_kind(@decl.foreign_item).descr(@decl.foreign_item),
                        span: @decl.name.span,
                        help: (),
                    });
                    continue;
                }
            };
        let Some(@chosen) = @local.as_local() else {
            continue;
        };
        tracing::debug!(@@event);
    }
}`);
  const reserved=new Set(["tcx","iter","FxIndexMap","CrateType","EiiDecl","EiiImpl","DefId","LOCAL_CRATE","CrateNum",
    "TyCtxt","debug","pair","found","v","f","TypeError","undefined"]);
  for(const [k,[word]] of Object.entries(a)){
    if(k==="message"||k==="event")continue;
    const name=typeName(word);
    need((k==="cx"&&name==="tcx")||!reserved.has(name),"index join bindings");
    reserved.add(name);
  }
  const message=stringToken(a.message[0]),event=stringToken(a.event[0]);
  const debug="{"+a.chosen[0]+":?}",flag="{"+a.isDefault[0]+"}";
  need(message!==undefined&&event&&event.includes(debug)&&event.indexOf(flag)>event.indexOf(debug)&&
    !/[{}]/.test(event.replace(debug,"").replace(flag,"")),"index diagnostics");
  return {a,message,event};
}

export function indexJoin(tokens:Row,get:()=>RecordIndex){
  if(!["FxIndexMap","externally_implementable_items","or_insert_with","extend","span_delayed_bug"].every(t=>tokens.includes(t)))return;
  const {d,notes,emit,message,event}=visitorSource(tokens,parse);
  const {spec,type}=indexJoinInputs(get(),d);
  return `${notes(0,"use")}import { iter } from "@rc2ts/collections";
import { JoinMap as FxIndexMap, debug } from "@rc2ts/host";
import { CrateType } from ${JSON.stringify(type)};
import type { EiiDecl, EiiImpl, CrateNum, DefId, TyCtxt } from ${JSON.stringify(spec)};

const LOCAL_CRATE = 0;

`+emit`enum @mode {
    @duplicates,
    @existence,
}

function @policy(@cx: TyCtxt<unknown>): @mode {
${notes(4,"if")}    if (@cx.crate_types().some(@i => @i !== CrateType.Rlib)) {
        return @mode.@existence
    } else {
        return @mode.@duplicates
    }
}

${notes(0,"pub")}export function @check<tcx>(@cx: TyCtxt<tcx>) {
    let @current = @policy(@cx);
    type @foundType = {
        @imp: EiiImpl,
        @implCrate: CrateNum
    }
    type @groupType = {
        @decl: EiiDecl,
        @declCrate: CrateNum,
        @impls: FxIndexMap<DefId, @foundType>
    }

    let @groups = FxIndexMap.default<DefId, @groupType>();
${notes(4,"for")}    for (let @cnum of @cx.crates().iter().chain(iter.once(LOCAL_CRATE))) {
${notes(8,"let","items")}        let @items = @cx.externally_implementable_items(@cnum);
${notes(8,"for")}        for (let {id: @did, value: pair} of @items.iter()) {
            let @decl = pair.first, @impls = pair.second;
            let found = @groups.entry(@did)
                .or_insert_with(() => ({@decl: @decl, @declCrate: @cnum, @impls: FxIndexMap.default()}));
            if (!("@impls" in found)) throw TypeError();
            found.@impls
                .extend(
                    @impls
                        .into_iter()
                        .map((@did, @i) => [@did, {@imp: @i, @implCrate: @cnum}]),
                );
        }
    }
${notes(4,"for")}    for (let {id: @foreign, value: v} of @groups.iter()) {
        if (!("@decl" in v)) throw TypeError();
        let {@decl, @declCrate, @impls} = v;
        let @defaults: [DefId, CrateNum][] = [];
        let @explicitItems: [DefId, CrateNum][] = [];
        for (let {id: @implDid, value: f} of @impls.iter()) {
            if (!("@imp" in f)) throw TypeError();
            let {@imp, @implCrate} = f;
            if (!("is_default" in @imp)) throw TypeError();
            if (@imp.is_default) {
                @defaults.push([@implDid, @implCrate]);
            } else {
                @explicitItems.push([@implDid, @implCrate]);
            }
        }
${notes(8,"if","explicitItems")}        if (@explicitItems.length > 1) {
            @cx.dcx().emit_err({
                template: @cx.diagnostics.DuplicateEiiImpls,
                name: @decl.name.name,
                first_span: @cx.def_span(@explicitItems[0][0]),
                first_crate: @cx.crate_name(@explicitItems[0][1]),
                second_span: @cx.def_span(@explicitItems[1][0]),
                second_crate: @cx.crate_name(@explicitItems[1][1]),
                help: undefined,
                additional_crates: @explicitItems.length > 2 ? undefined : null,
                num_additional_crates: @explicitItems.length - 2,
                additional_crate_names: @explicitItems.slice(2)
                    .map(@i => "\`"+@cx.crate_name(@i[1])+"\`")
                    .join(", "),
            });
        }
        if (@defaults.length > 1) {
            let @declSpan = @cx.def_ident_span(@foreign).unwrap();
            @cx.dcx().span_delayed_bug(@declSpan, ${JSON.stringify(message)});
        }

${notes(8,"match")}        let @local: DefId, @isDefault: boolean;
${notes(8,"(","_",",","Some")}        if (@explicitItems.length) {
            let [@explicit] = @explicitItems[0];
            @local = @explicit;
            @isDefault = false;
${notes(8,"(","_",",","_",",","Some")}        } else if (@defaults.length) {
            let [@deflt] = @defaults[0];
            @local = @deflt;
            @isDefault = true;
${notes(8,"(","mode","::","duplicates")}        } else if (@current === @mode.@duplicates) {
            continue;
        } else {
${notes(12,"(","mode","::","existence")}            @cx.dcx().emit_err({
                template: @cx.diagnostics.EiiWithoutImpl,
                current_crate_name: @cx.crate_name(LOCAL_CRATE),
                decl_crate_name: @cx.crate_name(@declCrate),
${notes(16,"name",":","decl")}                name: @decl.name.name,
                kind: @cx.def_kind(@decl.foreign_item).descr(@decl.foreign_item),
                span: @decl.name.span,
                help: undefined,
            });
            continue;
        }
${notes(8,"let","Some")}        let @chosen = @cx.defId(@local).as_local();
        if (@chosen === null) continue;
        debug(${JSON.stringify(event)})?.([@chosen, @isDefault]);
    }
}
${notes(0)}`;
}
