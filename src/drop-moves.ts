import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {dropInputs} from "./drop-inputs";

function parse(row:Row){
  const a=read(row,`
pub(super) struct @AddMovesForPackedDrops;

impl<'@life> crate::MirPass<'@life> for @AddMovesForPackedDrops {
    fn run_pass(&self, tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        debug!(@@trace, body.source, body.span);
        let mut @patch = MirPatch::new(body);
        let @typing_env = body.typing_env(tcx);

        for (@bb, @data) in body.basic_blocks.iter_enumerated() {
            let @loc = Location { block: @bb, statement_index: @data.statements.len() };
            let @terminator = &@data.terminator;

            match @terminator.kind {
                TerminatorKind::Drop { place, .. }
                    if util::place_unalignment(tcx, body, @typing_env, place).is_some() =>
                {
                    @add_move_for_packed_drop(
                        tcx,
                        body,
                        &mut @patch,
                        @terminator,
                        @loc,
                        @data.is_cleanup,
                    );
                }
                _ => {}
            }
        }

        @patch.apply(body);
    }

    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
}

fn @add_move_for_packed_drop<'@life>(
    tcx: TyCtxt<'@life>,
    body: &Body<'@life>,
    @patch: &mut MirPatch<'@life>,
    @terminator: &Terminator<'@life>,
    @loc: Location,
    is_cleanup: bool,
) {
    debug!(@@detail, @terminator, @loc);
    let TerminatorKind::Drop { ref place, target, unwind, replace, drop } = @terminator.kind else {
        unreachable!();
    };

    let source_info = @terminator.source_info;
    let ty = place.ty(body, tcx).ty;
    let @temp = @patch.new_temp(ty, source_info.span);

    let @storage_dead_block = @patch.new_block(BasicBlockData::new_stmts(
        thin_vec![Statement::new(source_info, StatementKind::StorageDead(@temp))],
        Terminator { source_info, kind: TerminatorKind::goto(target) },
        is_cleanup,
    ));

    @patch.add_statement(@loc, StatementKind::StorageLive(@temp));
    @patch.add_assign(@loc, Place::from(@temp), Rvalue::Use(Operand::Move(*place), WithRetag::Yes));
    @patch.patch_terminator(
        @loc.block,
        TerminatorKind::Drop {
            place: Place::from(@temp),
            target: @storage_dead_block,
            unwind,
            replace,
            drop,
        },
    );
}
`);
  const seen=new Set("m debug crate ty MirPatch tcx body PassPolicy place target source_info unwind replace drop is_cleanup".split(" "));
  for(const key of Object.keys(a)){
    const k=a[key][0];
    if(key==="trace"||key==="detail"){
      need(/^"[^"{}]*[{]:[?][}][^"{}]*[{]:[?][}][^"{}]*"$/.test(k),"debug format");
    }else if(key==="life")need(typeName(k)===k,"pass lifetime");
    else{
      need(!seen.has(typeName(k)),"shadowed pass local "+k);
      seen.add(k);
    }
  }
  return {a};
}

export function dropMoves(tokens:Row,get:()=>RecordIndex){
  if(!["MirPatch","place_unalignment","StorageDead","StorageLive","Drop"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const {api,patch,util}=dropInputs(get(),d,a.trace[0],a.detail[0],a.terminator[0],a.loc[0]);
  const host="@rc2ts/host";
  return notes(0,"use")+emit`import * as m from "${api}";
import {debug} from "${host}";
import {MirPatch} from "${patch}";
import * as crate from ".";
import {PassPolicy} from ".";
import * as util from "${util}";

${notes(0,"pub","(")}export class @AddMovesForPackedDrops<@life> extends crate.MirPass<@life,m.Body<@life>>{
    readonly type_name="@AddMovesForPackedDrops";
    run_pass(tcx:m.TyCtxt<@life>,body:m.Body<@life>){
        debug(${a.trace[0]})?.([body.source,body.span]);
        let @patch=MirPatch.new(body);
        let @typing_env=body.typing_env(tcx);
        for(let {bb:@bb,block:@data} of body.basic_blocks.iter_enumerated()){
            let @loc={block:@bb,statement_index:@data.statements.length};
            let @terminator=@data.terminator;
            switch(@terminator.kind.tag){
                case "Drop":{
                    let {place}=@terminator.kind;
                    if(util.place_unalignment(tcx,body,@typing_env,place)!==null){
                        @add_move_for_packed_drop(tcx,body,@patch,@terminator,@loc,@data.is_cleanup);
                    }
                }
            }
        }
        @patch.apply(body);
    }
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required;
    }
}
function @add_move_for_packed_drop<@life>(
    tcx:m.TyCtxt<@life>,body:m.Body<@life>,@patch:MirPatch<@life>,
    @terminator:m.Terminator<@life>,@loc:m.Location,is_cleanup:m.bool
){
    debug(${a.detail[0]})?.([@terminator,@loc]);
    if(@terminator.kind.tag!=="Drop")m.unreachable();
    let {place,target,unwind,replace,drop}=@terminator.kind;
    let source_info=@terminator.source_info;
    let ty=place.ty(body,tcx).ty;
    let @temp=@patch.new_temp(ty,source_info.span);
    let @storage_dead_block=@patch.new_block(m.BasicBlockData.new_stmts(
        [m.Statement.new(source_info,m.StatementKind.StorageDead(@temp))],
        {source_info,kind:m.TerminatorKind.goto(target)},is_cleanup
    ));
    @patch.add_statement(@loc,m.StatementKind.StorageLive(@temp));
    @patch.add_assign(@loc,m.Place.from(@temp),m.Rvalue.Use(m.Operand.Move(place),m.WithRetag.Yes));
    @patch.patch_terminator(@loc.block,m.TerminatorKind.Drop({
        place:m.Place.from(@temp),target:@storage_dead_block,unwind,replace,drop
    }));
}
`+notes(0);
}
