// Entry providers scan all free items, including non-root candidates used
// in diagnostics, then defer ordinary name resolution to the resolver.
import {read} from "./choice-head";
import {entryQueryInputs} from "./entry-query-inputs";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
struct @context<'tcx> {
    @cx: TyCtxt<'tcx>,
    @main: Option<(LocalDefId, Span)>,
    @others: Vec<Span>,
}
fn @entry(@cx: TyCtxt<'_>, (): ()) -> Option<(DefId, EntryFnType)> {
    let @exe = @cx.crate_types().contains(&CrateType::Executable);
    if !@exe {
        return None;
    }
    if find_attr!@@noMain {
        return None;
    }
    let mut @state = @context { @cx, @main: None, @others: Vec::new() };
    for @id in @cx.hir_free_items() {
        @visit(@id, &mut @state);
    }
    @configure(@cx, &@state)
}
fn @visit(@id: ItemId, @state: &mut @context<'_>) {
    let @root = @state.@cx.opt_local_parent(@id.owner_id.def_id) == Some(CRATE_DEF_ID);
    let @attrs = @state.@cx.hir_attrs(@id.hir_id());
    let @role = rustc_ast::entry::entry_point_type(
        find_attr!@@rustcMain,
        @root,
        @state.@cx.opt_item_name(@id.owner_id.to_def_id()),
    );
    match @role {
        EntryPointType::None => {}
        EntryPointType::MainNamed => {}
        EntryPointType::OtherMain => {
            @state.@others.push(@state.@cx.def_span(@id.owner_id));
        }
        EntryPointType::RustcMainAttr => {
            if @state.@main.is_none() {
                @state.@main = Some((@id.owner_id.def_id, @state.@cx.def_span(@id.owner_id)));
            } else {
                @state.@cx.dcx().emit_err(MultipleRustcMain {
                    span: @state.@cx.def_span(@id.owner_id.to_def_id()),
                    first: @state.@main.unwrap().1,
                    additional: @state.@cx.def_span(@id.owner_id.to_def_id()),
                });
            }
        }
    }
}
fn @configure(@cx: TyCtxt<'_>, @visitor: &@context<'_>) -> Option<(DefId, EntryFnType)> {
    if let Some((@selected, _)) = @visitor.@main {
        let @def = @selected.to_def_id();
        Some((@def, EntryFnType::Main { sigpipe: @pipe(@cx) }))
    } else {
        if let Some(@mainDef) = @cx.resolutions(()).main_def
            && let Some(@def) = @mainDef.opt_fn_def_id()
        {
            if let Some(@def) = @def.as_local()
                && matches!(@cx.hir_node_by_def_id(@def), Node::ForeignItem(_))
            {
                @cx.dcx().emit_err(ExternMain { span: @cx.def_span(@def) });
                return None;
            }
            return Some((@def, EntryFnType::Main { sigpipe: @pipe(@cx) }));
        }
        @missing(@cx, @visitor);
        None
    }
}
fn @pipe(@cx: TyCtxt<'_>) -> u8 {
    match @cx.sess.opts.unstable_opts.on_broken_pipe {
        rustc_target::spec::OnBrokenPipe::Default => sigpipe::DEFAULT,
        rustc_target::spec::OnBrokenPipe::Kill => sigpipe::SIG_DFL,
        rustc_target::spec::OnBrokenPipe::Error => sigpipe::SIG_IGN,
        rustc_target::spec::OnBrokenPipe::Inherit => sigpipe::INHERIT,
    }
}
fn @missing(@cx: TyCtxt<'_>, @visitor: &@context<'_>) {
    let @span = @cx.def_span(CRATE_DEF_ID);
    let mut @hasFile = true;
    let @file = @cx
        .sess
        .local_crate_source_file()
        .map(|@src| @src.path(RemapPathScopeComponents::DIAGNOSTICS).to_path_buf())
        .unwrap_or_else(|| {
            @hasFile = false;
            Default::default()
        });
    let @candidate = @cx.resolutions(()).main_def;
    let @code = E0601;
    let @teach = @cx.sess.teach(@code);
    let @empty = @cx.sess.source_map().lookup_line(@span.hi()).is_err();
    @cx.dcx().emit_err(NoMainErr {
        @span,
        crate_name: @cx.crate_name(LOCAL_CRATE),
        @hasFile,
        @file,
        @empty,
        @others: @visitor.@others.clone(),
        @candidate,
        @teach,
    });
}
pub fn @provide(@providers: &mut Providers) {
    *@providers = Providers { @entry, ..*@providers };
}`);
  const reserved=new Set(["EntryPointType","CRATE_OWNER_ID","CRATE_DEF_ID","LOCAL_CRATE","RustcMain","NoMain",
    "RemapPathScopeComponents","ItemId","DefId","LocalDefId","Span","OnBrokenPipe","EntryFnType","CrateType",
    "Option","classify","find_attr","find_crate_attr","NoMainErr","TyCtxt","Providers","E0601","u8","local"]);
  for(const [k,[word]] of Object.entries(a)){
    if(k==="noMain"||k==="rustcMain")continue;
    const name=typeName(word);
    need(!reserved.has(name)&&(name!=="tcx"||k==="cx")&&(name!=="sigpipe"||k==="pipe"),"entry provider shadowing");
    reserved.add(name);
  }
  return {a};
}
export function entryQuery(tokens:Row,get:()=>RecordIndex){
  if(!["EntryPointType","NoMainErr","EntryFnType","find_attr","hir_free_items","on_broken_pipe"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const m=entryQueryInputs(get(),d,a);
  const pipes=a.pipe[0]==="sigpipe"?"sigpipe_config":"sigpipe";
  need(!Object.values(a).some(r=>r[0]===pipes),"entry pipe import shadowing");
  return `import { EntryPointType, entry_point_type as classify } from "${m.entry}";
import { find_crate_attr, has_list_attr as find_attr, Option, u8 } from "@rc2ts/compat";
import { CRATE_OWNER_ID } from "@rc2ts/collections";
import { E0601 } from "${m.constants}";
import type { DefId, LocalDefId, ItemId, Providers, TyCtxt, EntryFnType, Span } from "${m.spec}";
import * as ${pipes} from "${m.pipe}";
import { CrateType } from "${m.types}";
import { OnBrokenPipe } from "${m.policy}";
import { NoMainErr } from "${m.errors}";

const CRATE_DEF_ID = CRATE_OWNER_ID.def_id, LOCAL_CRATE = 0;
const RustcMain = ${m.rustcMain}, NoMain = ${m.noMain};
const RemapPathScopeComponents = { DIAGNOSTICS: 1 << 1 };

`+emit`interface @context<tcx> {
    @cx: TyCtxt<tcx>,
${notes(4,"main",":")}    @main: Option<[LocalDefId, Span]>,
${notes(4,"others",":")}    @others: Span[],
}

function @entry(@cx: TyCtxt<unknown>): Option<[DefId, EntryFnType]> {
    let @exe = @cx.crate_types().includes(CrateType.Executable);
    if (!@exe) {
${notes(8,"return")}        return null;
    }
${notes(4,"if","find_attr")}    if (find_crate_attr(@cx, "crate", NoMain)) {
        return null;
    }
    let @state: @context<unknown> = { @cx, @main: null, @others: [] };
    for (let @id of @cx.hir_free_items()) {
        @visit(@id, @state);
    }
    return @configure(@cx, @state)
}

function @visit(@id: ItemId, @state: @context<unknown>) {
    let @root = @state.@cx.opt_local_parent(@id.owner_id.def_id)?.local_def_index === CRATE_DEF_ID.local_def_index;
    let @attrs = @state.@cx.hir_attrs(@id.hir_id());
    let @role = classify(
        find_attr(@attrs, RustcMain),
        @root,
        @state.@cx.opt_item_name(@id.owner_id.to_def_id()),
    );
    switch (@role) {
        case EntryPointType.None: break;
        case EntryPointType.MainNamed: break;
        case EntryPointType.OtherMain: {
            @state.@others.push(@state.@cx.def_span(@id.owner_id));
            break;
        }
        case EntryPointType.RustcMainAttr: {
            if (@state.@main === null) {
                @state.@main = [@id.owner_id.def_id, @state.@cx.def_span(@id.owner_id)];
            } else {
                @state.@cx.dcx().emit_err({
                    template: @state.@cx.diagnostics.MultipleRustcMain,
                    span: @state.@cx.def_span(@id.owner_id.to_def_id()),
                    first: @state.@main[1],
                    additional: @state.@cx.def_span(@id.owner_id.to_def_id()),
                });
            }
        }
    }
}

function @configure(@cx: TyCtxt<unknown>, @visitor: @context<unknown>): Option<[DefId, EntryFnType]> {
    if (@visitor.@main !== null) {
        let [@selected] = @visitor.@main;
        let @def = @selected.to_def_id();
        return [@def, {tag: "Main", sigpipe: @pipe(@cx)}]
    } else {
${notes(8,"if","let","Some")}        let @mainDef = @cx.resolutions().main_def;
        let @def = @mainDef?.opt_fn_def_id();
        if (@def != null) {
${notes(12,"if","let","Some")}            let local = @def.as_local();
            if (local !== null && @cx.hir_node_by_def_id(local).tag === "ForeignItem") {
                @cx.dcx().emit_err({template: @cx.diagnostics.ExternMain, span: @cx.def_span(local)});
                return null;
            }
            return [@def, {tag: "Main", sigpipe: @pipe(@cx)}];
        }
        @missing(@cx, @visitor);
        return null
    }
}

function @pipe(@cx: TyCtxt<unknown>): u8 {
    switch (@cx.sess.opts.unstable_opts.on_broken_pipe) {
        case OnBrokenPipe.Default: return ${pipes}.DEFAULT;
        case OnBrokenPipe.Kill: return ${pipes}.SIG_DFL;
        case OnBrokenPipe.Error: return ${pipes}.SIG_IGN;
        case OnBrokenPipe.Inherit: return ${pipes}.INHERIT;
    }
}

function @missing(@cx: TyCtxt<unknown>, @visitor: @context<unknown>) {
    let @span = @cx.def_span(CRATE_DEF_ID);
${notes(4,"let","mut","hasFile")}    let @hasFile = true;
    let @src = @cx.sess.local_crate_source_file();
    let @file = @src?.path(RemapPathScopeComponents.DIAGNOSTICS).to_path_buf();
    if (@file == null) {
        @hasFile = false;
        @file = @cx.pathBuf("");
    }
    let @candidate = @cx.resolutions().main_def;
    let @code = E0601;
    let @teach = @cx.sess.teach(@code);
${notes(4,"let","empty")}    let @empty = @cx.sess.source_map().lookup_line(@span.hi()).is_err();
    @cx.dcx().emit_err(new NoMainErr(
        @span,
        @cx.crate_name(LOCAL_CRATE),
        @hasFile,
        @file,
        @empty,
        @visitor.@others.slice(),
        @candidate,
        @teach,
    ));
}

export function @provide(@providers: Providers) {
    @providers.@entry = @entry;
}
${notes(0)}`;
}
